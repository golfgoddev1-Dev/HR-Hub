// Notification queue: enqueue from the leave routes, then a cron pass sends one
// push per active subscription.
//
// Safety rules:
// - enqueue never breaks the leave action itself (a failed insert is logged);
// - a row is claimed with a conditional update (status pending -> sending), so
//   two overlapping runs cannot send the same row twice;
// - at most NOTIFICATION_BATCH rows per run and SUBREQUEST_BUDGET subrequests,
//   to stay inside the free plan (10 ms CPU per invocation); rows left over
//   stay pending and the every-minute cron takes them;
// - 404/410 from the push service deletes that subscription;
// - the payload never carries a reason or a leave type (see push/payload.js).

import { createDb } from "../db.js";
import { PUSH_SEND_TIMEOUT_MS, timeoutSignal } from "../fetch-timeout.js";
import { isActiveApprover } from "../leave-approvers.js";
import { base64UrlToBytes, utf8 } from "./base64url.js";
import { encryptWebPush } from "./encrypt.js";
import {
  NOTIFICATION_KINDS,
  buildNotificationPayload,
  buildSignedOutPendingPayload,
  payloadFits,
} from "./payload.js";
import { buildVapidAuthorization } from "./vapid.js";

export const NOTIFICATION_QUEUE_TABLE = "notification_queue";
export const PUSH_SUBSCRIPTIONS_TABLE = "push_subscriptions";
export const AUDIT_TABLE = "audit_logs";

export const NOTIFICATION_CRON = "*/5 * * * *";
export const NOTIFICATION_BATCH = 2;
export const MAX_ATTEMPTS = 5;
export const RETRY_DELAY_MINUTES = [1, 5, 15, 60, 240];
export const PUSH_TTL_SECONDS = 3600;
export const MAX_SUBSCRIPTIONS_PER_EMPLOYEE = 10;
export const STALE_CLAIM_MINUTES = 10;
// Workers Free allows 50 subrequests per invocation; keep 2 for the audit row.
// A row starts only if its worst case (claim, subscriptions, update, plus one
// send and one delete per subscription) still fits. The rest wait a minute.
export const SUBREQUEST_BUDGET = 48;
const ROW_WORST_CASE = 3 + 2 * MAX_SUBSCRIPTIONS_PER_EMPLOYEE;
const NOTICE_WORST_CASE = 6 + 2 * MAX_SUBSCRIPTIONS_PER_EMPLOYEE;

function meterDb(db, budget) {
  return new Proxy(db, {
    get(target, key) {
      const value = target[key];
      if (typeof value !== "function") return value;
      return (...args) => {
        budget.left -= 1;
        return value.apply(target, args);
      };
    },
  });
}
export const PENDING_NOTICE_INTERVAL_MINUTES = 60;
const PENDING_NOTICE_INTERVAL_MS = PENDING_NOTICE_INTERVAL_MINUTES * 60 * 1000;

/**
 * The recipient's own pending total. This is the one definition: the approvals
 * count endpoint applies these same two filters, and no leave detail is read.
 */
export async function pendingApprovalTotal(db, employeeId) {
  return db.count("leave_requests", {
    filters: [
      ["approver_id", "eq", employeeId],
      ["status", "eq", "pending"],
    ],
  });
}

/**
 * The badge count for a submitted notice: only an active approver has a queue,
 * so a non-approver payload stays count-free. A failed lookup only costs the
 * icon badge; the notification itself is still queued.
 */
async function approverPendingTotal(db, employeeId, kind) {
  if (kind !== NOTIFICATION_KINDS.SUBMITTED) return null;
  try {
    if (!(await isActiveApprover(db, employeeId))) return null;
    const total = await pendingApprovalTotal(db, employeeId);
    return Number.isInteger(total) && total >= 0 ? total : null;
  } catch {
    return null;
  }
}

/** One generic pending-count notice per approver per hour. */
export function pendingNoticeIsDue(lastNoticeAt, now) {
  if (!lastNoticeAt) return true;
  const last = Date.parse(String(lastNoticeAt));
  if (!Number.isFinite(last)) return true;
  return now.getTime() - last >= PENDING_NOTICE_INTERVAL_MS;
}

/**
 * A row claimed but not finished is a crashed run, not a live one. Anything
 * claimed longer ago than this is handed back to the queue.
 */
export function staleClaimCutoff(now) {
  return new Date(now.getTime() - STALE_CLAIM_MINUTES * 60000).toISOString();
}

const ACTION_RUN = "notifications_run";
const ENTITY_RUN = "notification_run";

/** Delay before the next attempt, indexed by the attempt that just failed. */
export function retryDelayMinutes(attempts) {
  const index = Math.min(Math.max(attempts, 1), RETRY_DELAY_MINUTES.length) - 1;
  return RETRY_DELAY_MINUTES[index];
}

/**
 * Retry plan after a failed attempt. The fifth failure is final: the row becomes
 * 'failed' and is never picked up again.
 */
export function planRetry({ attempts, now }) {
  const previous = Number.isFinite(attempts) ? attempts : 0;
  const nextAttempts = previous + 1;

  if (nextAttempts >= MAX_ATTEMPTS) {
    return { status: "failed", attempts: nextAttempts, nextAttemptAt: null };
  }

  const delay = retryDelayMinutes(nextAttempts);
  return {
    status: "pending",
    attempts: nextAttempts,
    nextAttemptAt: new Date(now.getTime() + delay * 60000).toISOString(),
  };
}

function lastErrorCode(results) {
  const failed = results.filter((result) => !result.ok);
  if (failed.length === 0) return null;
  const status = failed[failed.length - 1]?.status;
  return Number.isFinite(status) && status > 0 ? `http_${status}` : "send_failed";
}

/**
 * Final state of one queue row after trying every subscription.
 * - no subscription at all      -> cancelled (nothing to retry)
 * - at least one delivery       -> sent (a partial failure is recorded, not retried,
 *                                  so the devices that succeeded do not get it twice)
 * - every delivery failed       -> pending with backoff, or failed at the cap
 */
export function planSendOutcome({ results, attempts, now }) {
  const list = Array.isArray(results) ? results : [];
  const deactivated = list
    .filter((result) => result.gone === true && typeof result.endpoint === "string")
    .map((result) => result.endpoint);

  if (list.length === 0) {
    return {
      status: "cancelled",
      attempts: Number.isFinite(attempts) ? attempts : 0,
      nextAttemptAt: null,
      sentAt: null,
      deactivated,
      error: "no_subscription",
    };
  }

  if (list.some((result) => result.ok === true)) {
    const partial = list.some((result) => result.ok !== true);
    return {
      status: "sent",
      attempts: Number.isFinite(attempts) ? attempts : 0,
      nextAttemptAt: null,
      sentAt: now.toISOString(),
      deactivated,
      error: partial ? "partial_failure" : null,
    };
  }

  const retry = planRetry({ attempts, now });
  return {
    ...retry,
    sentAt: null,
    deactivated,
    error: lastErrorCode(list),
  };
}

/** A queue timestamp must always be a valid ISO string, even with no usable time. */
export function queueTimestamp(value, fallback = new Date()) {
  const date = value instanceof Date ? value : new Date(value ?? fallback);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/**
 * Adds one queue row. Returns { ok } or { ok: false, code }; callers that must
 * not fail (a leave submit) use enqueueNotificationSafely instead.
 */
export async function enqueueNotification(
  db,
  { employeeId, leaveRequestId = null, kind, now = new Date() }
) {
  const count = await approverPendingTotal(db, employeeId, kind);
  const payload = buildNotificationPayload(kind, { count });
  if (!payload || !payloadFits(payload)) return { ok: false, code: "invalid_payload" };

  // One value for both columns, so a null or missing `now` cannot reach the
  // NOT NULL next_attempt_at column.
  const queuedAt = queueTimestamp(now);

  const result = await db.insert(
    NOTIFICATION_QUEUE_TABLE,
    {
      employee_id: employeeId,
      leave_request_id: leaveRequestId,
      kind,
      payload,
      status: "pending",
      attempts: 0,
      next_attempt_at: queuedAt,
      created_at: queuedAt,
    },
    { returning: true, columns: "id" }
  );
  if (result?.error) return { ok: false, code: result.error.code };
  return { ok: true, id: result.data?.id ?? null };
}

/**
 * Sends the rows just queued without holding the response: the request's
 * ExecutionContext runs the pass after the response is returned, while the
 * cron trigger stays the retry net. Without a context (a plain fetch call or a
 * test) the pass still runs inside the request, bounded to three seconds.
 */
export async function dispatchQueuedNotifications(env, ctx, ids, now = new Date()) {
  const onlyIds = Array.isArray(ids)
    ? ids.filter((id) => typeof id === "string" && id.length > 0)
    : [];
  if (onlyIds.length === 0) return false;

  const run = runNotificationQueue(env, now, { ids: onlyIds }).catch((error) => {
    console.error("[notification-dispatch-error]", { name: error?.name, code: error?.code });
  });

  if (typeof ctx?.waitUntil === "function") {
    ctx.waitUntil(run);
    return true;
  }

  let timer = null;
  try {
    await Promise.race([
      run,
      new Promise((resolve) => {
        timer = setTimeout(resolve, 3000);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  return true;
}

/** Queueing must never break the leave action it belongs to. */
export async function enqueueNotificationSafely(db, options) {
  try {
    const result = await enqueueNotification(db, options);
    if (result.ok !== true) {
      console.error("[notification-enqueue]", { code: result.code });
    }
    return result;
  } catch (error) {
    console.error("[notification-enqueue-error]", { name: error?.name, code: error?.code });
    return { ok: false, code: "enqueue_failed" };
  }
}

/** Conditional claim: only the run that flips pending -> sending may send. */
async function claimRow(db, id, nowIso) {
  if (!id) return false;
  const claimed = await db.update(
    NOTIFICATION_QUEUE_TABLE,
    // next_attempt_at is stamped with the claim time so the stale window below
    // counts from the claim, not from when the row first became due.
    { status: "sending", next_attempt_at: nowIso },
    [
      ["id", "eq", id],
      ["status", "eq", "pending"],
    ],
    { returning: true, columns: "id" }
  );
  if (claimed.error) return false;
  return Array.isArray(claimed.data) && claimed.data.length > 0;
}

/** A subscription the push service reports as gone is removed, not kept. */
async function deleteSubscriptions(db, endpoints, employeeId) {
  let count = 0;
  for (const endpoint of endpoints) {
    const removed = await db.remove(
      PUSH_SUBSCRIPTIONS_TABLE,
      [
        ["endpoint", "eq", endpoint],
        ["employee_id", "eq", employeeId],
      ],
      { returning: true, columns: "id" }
    );
    if (!removed.error && Array.isArray(removed.data)) count += removed.data.length;
  }
  return count;
}

/**
 * Generic pending-count notices for approvers whose only rows are signed out.
 * A row is eligible only when its employee has notifications enabled, is still an active
 * approver, has at least one pending request where they are the approver, and
 * that employee has not had a notice in the last hour. The count is the
 * recipient's own queue; no other employee's request is read or mentioned.
 * Each employee is claimed on `employees.pending_notice_at` before sending, so
 * overlapping runs cannot send twice. Nothing here is logged with an endpoint
 * or a count.
 */
export async function sendPendingApproverNotices(env, db, now, summary = null, budget = null) {
  let sent = 0;
  const rows = await db.select(PUSH_SUBSCRIPTIONS_TABLE, {
    columns: "id,employee_id,endpoint,p256dh,auth",
    filters: [
      ["signed_out", "eq", true],
      ["is_active", "eq", true],
    ],
    limit: MAX_SUBSCRIPTIONS_PER_EMPLOYEE * 10,
  });

  const byEmployee = new Map();
  for (const row of rows) {
    if (typeof row.employee_id !== "string" || row.employee_id.length === 0) continue;
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(row);
    byEmployee.set(row.employee_id, list);
  }

  const nowIso = now.toISOString();
  for (const [employeeId, subscriptions] of byEmployee) {
    if (budget && budget.left < NOTICE_WORST_CASE) break;
    try {
      const employee = await db.select("employees", {
        columns: "id,notifications_enabled,pending_notice_at",
        filters: [["id", "eq", employeeId]],
        single: true,
      });
      if (!employee || employee.notifications_enabled !== true) continue;
      if (!pendingNoticeIsDue(employee.pending_notice_at, now)) continue;
      if (!(await isActiveApprover(db, employeeId))) continue;

      let pendingCount = 0;
      try {
        pendingCount = await pendingApprovalTotal(db, employeeId);
      } catch (error) {
        console.error("[notification-pending-count-error]", {
          name: error?.name,
          code: error?.code,
        });
        continue;
      }
      if (!Number.isInteger(pendingCount) || pendingCount <= 0) continue;

      const claimFilters = [["id", "eq", employeeId]];
      if (employee.pending_notice_at) {
        claimFilters.push(["pending_notice_at", "eq", employee.pending_notice_at]);
      } else {
        claimFilters.push(["pending_notice_at", "is", null]);
      }
      const claimed = await db.update(
        "employees",
        { pending_notice_at: nowIso },
        claimFilters,
        { returning: true, columns: "id" }
      );
      if (claimed.error || !Array.isArray(claimed.data) || claimed.data.length === 0) continue;

      const payloadText = JSON.stringify(buildSignedOutPendingPayload(pendingCount));
      const results = [];
      for (const subscription of subscriptions) {
        if (budget) budget.left -= 1;
        if (summary) summary.sends += 1;
        try {
          results.push(await sendToSubscription(env, subscription, payloadText, now));
        } catch (error) {
          console.error("[notification-send-error]", { name: error?.name });
          results.push({ ok: false, status: 0, gone: false, endpoint: subscription.endpoint });
        }
      }

      const gone = results
        .filter((result) => result.gone === true && typeof result.endpoint === "string")
        .map((result) => result.endpoint);
      if (gone.length > 0) await deleteSubscriptions(db, gone, employeeId);

      if (results.some((result) => result.ok === true)) {
        sent += 1;
        if (summary) summary.pendingNotices += 1;
      }
    } catch (error) {
      console.error("[notification-pending-notice-error]", {
        name: error?.name,
        code: error?.code,
      });
    }
  }

  return sent;
}

/** One push to one subscription. Throws only on unexpected programming errors. */
export async function sendToSubscription(env, subscription, payloadText, now) {
  const uaPublicKey = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);
  if (!uaPublicKey || !authSecret) {
    return { ok: false, status: 0, gone: false, endpoint: subscription.endpoint };
  }

  const vapid = await buildVapidAuthorization({
    endpoint: subscription.endpoint,
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    now,
  });

  const { body } = await encryptWebPush({
    payload: payloadText,
    uaPublicKey,
    authSecret,
  });

  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapid.authorization,
      TTL: String(PUSH_TTL_SECONDS),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Urgency: "normal",
    },
    body,
    signal: timeoutSignal(PUSH_SEND_TIMEOUT_MS),
  });

  return {
    ok: response.ok,
    status: response.status,
    gone: response.status === 404 || response.status === 410,
    endpoint: subscription.endpoint,
  };
}

async function writeRunAudit(db, summary) {
  try {
    await db.insert(AUDIT_TABLE, {
      actor_id: null,
      action: ACTION_RUN,
      entity: ENTITY_RUN,
      entity_id: null,
      detail: JSON.stringify(summary),
    });
  } catch (error) {
    console.error("[notification-audit-error]", { name: error?.name, code: error?.code });
  }
}

/**
 * One cron pass. Never throws: the summary is returned (and an audit row is
 * written when anything failed) so the scheduler only has to log it.
 */
export async function runNotificationQueue(env, now = new Date(), { ids = null } = {}) {
  const summary = {
    selected: 0,
    recovered: 0,
    sent: 0,
    sends: 0,
    retried: 0,
    failed: 0,
    cancelled: 0,
    deactivated: 0,
    pendingNotices: 0,
    errors: 0,
  };

  if (!env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_KEY || !env?.VAPID_SUBJECT) {
    console.error("[notification-config]", { code: "missing_vapid" });
    return { ...summary, skipped: true };
  }

  try {
    const budget = { left: SUBREQUEST_BUDGET };
    const db = meterDb(createDb(env), budget);
    const nowIso = now.toISOString();

    // A run that died between claim and update leaves a row in 'sending'. Put
    // those back so nothing is stranded; the row keeps its attempts count.
    const recovered = await db.update(
      NOTIFICATION_QUEUE_TABLE,
      { status: "pending" },
      [
        ["status", "eq", "sending"],
        ["next_attempt_at", "lte", staleClaimCutoff(now)],
      ],
      { returning: true, columns: "id" }
    );
    if (!recovered.error && Array.isArray(recovered.data)) {
      summary.recovered = recovered.data.length;
    }

    const filters = [["status", "eq", "pending"]];
    // A request-scoped pass only looks at the rows it just queued and does not
    // re-apply the due-time filter: the request's clock reading can be older
    // than the row's next_attempt_at, which left fresh rows for the cron. The
    // cron pass (no ids) still drains only rows that are due.
    if (Array.isArray(ids) && ids.length > 0) {
      filters.push(["id", "in", ids]);
    } else {
      filters.push(["next_attempt_at", "lte", nowIso]);
    }

    const rows = await db.select(NOTIFICATION_QUEUE_TABLE, {
      columns: "id,employee_id,leave_request_id,kind,payload,attempts,status",
      filters,
      order: "next_attempt_at.asc",
      limit: NOTIFICATION_BATCH,
    });

    for (const row of rows) {
      if (budget.left < ROW_WORST_CASE) break;
      if (!(await claimRow(db, row.id, nowIso))) continue;
      summary.selected += 1;

      let payloadText;
      try {
        payloadText = JSON.stringify(row.payload);
      } catch {
        payloadText = null;
      }

      const subscriptions = await db.select(PUSH_SUBSCRIPTIONS_TABLE, {
        columns: "id,endpoint,p256dh,auth,signed_out",
        filters: [
          ["employee_id", "eq", row.employee_id],
          ["is_active", "eq", true],
        ],
        limit: MAX_SUBSCRIPTIONS_PER_EMPLOYEE,
      });

      const results = [];
      if (payloadText) {
        for (const subscription of subscriptions) {
          budget.left -= 1;
          summary.sends += 1;
          // A signed-out browser only ever receives the generic pending-count
          // notice below, never a request-scoped payload on a shared device.
          if (subscription.signed_out === true) continue;
          try {
            results.push(await sendToSubscription(env, subscription, payloadText, now));
          } catch (error) {
            console.error("[notification-send-error]", { name: error?.name });
            results.push({ ok: false, status: 0, gone: false, endpoint: subscription.endpoint });
          }
        }
      }

      const outcome = planSendOutcome({ results, attempts: row.attempts ?? 0, now });

      const updated = await db.update(
        NOTIFICATION_QUEUE_TABLE,
        {
          status: outcome.status,
          attempts: outcome.attempts,
          // Terminal rows (sent, cancelled, failed) have no retry time. The
          // column is NOT NULL, and their status keeps them out of later
          // passes, so the run time stands in for null without changing any
          // pending row's backoff.
          next_attempt_at: queueTimestamp(outcome.nextAttemptAt, now),
          sent_at: outcome.sentAt,
          last_error: outcome.error,
        },
        [["id", "eq", row.id], ["status", "eq", "sending"]]
      );
      if (updated.error) summary.errors += 1;

      if (outcome.deactivated.length > 0) {
        summary.deactivated += await deleteSubscriptions(
          db,
          outcome.deactivated,
          row.employee_id
        );
      }

      if (outcome.status === "sent") summary.sent += 1;
      else if (outcome.status === "failed") summary.failed += 1;
      else if (outcome.status === "cancelled") summary.cancelled += 1;
      else summary.retried += 1;

      if (outcome.error) summary.errors += 1;
    }

    // Only the cron pass sweeps signed-out approvers. A request-scoped pass
    // sends the row it just queued and leaves this once-a-minute work to the
    // trigger, so a leave submit does not count every signed-out queue.
    if (!Array.isArray(ids) || ids.length === 0) {
      await sendPendingApproverNotices(env, db, now, summary, budget);
    }

    if (summary.selected > 0 || summary.pendingNotices > 0) {
      // Counts only: lets `wrangler tail` show how many sends one invocation made.
      console.log("[notification-run]", {
        selected: summary.selected,
        sends: summary.sends,
        request: Array.isArray(ids) && ids.length > 0,
      });
    }

    if (summary.errors > 0 || summary.failed > 0 || summary.deactivated > 0) {
      await writeRunAudit(db, summary);
    }

    return summary;
  } catch (error) {
    console.error("[notification-run-error]", { name: error?.name, code: error?.code });
    summary.errors += 1;
    return summary;
  }
}
