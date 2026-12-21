// Daily erasure of resigned employees, part of the 02:00 UTC maintenance run
// (no cron trigger of its own).
//
// Who: is_active = false AND deactivated_at older than the HR window
// (leave_settings.employee_purge_days, 30..3650, default 365) AND not blocked
// (still an admin or approver, or someone's pending request waits on them).
// The shortlist (employee_purge_candidates) is only a shortlist: the database
// function re-checks every rule under a row lock in the same transaction as the
// delete, so a stale list can never erase someone who was reactivated, given a
// role or made an approver since.
//
// Why an RPC: the Worker reaches Supabase only through PostgREST, where every
// REST call is its own transaction. Erasing one person touches ~20 tables, so
// doing it call by call could stop half way (timeout, subrequest budget,
// a foreign key) and leave a half-deleted person. One function call is one
// transaction: all rows go, or none do. It also costs one subrequest instead of
// ~20 on a run that shares a 48-subrequest budget.
//
// Order per person, each step paid for from the shared budget first:
//   0. once per run: candidates RPC (eligible ids + blocked counts);
//   1. preflight RPC (read-only): eligibility + the person's certificate links;
//   2. Storage delete of those objects (404 counts as already gone);
//   3. purge RPC: re-check, delete every row, write one audit row.
// A failure at 2 leaves the person whole for tomorrow. A failure at 3 rolls the
// transaction back; tomorrow's run deletes the (already missing) objects again
// and completes. Logs carry counts and reason codes only, never a person.

import { certificateStoragePath, deleteStorageObjects } from "../leave-retention.js";
import { readEmployeePurgeSettings } from "../leave-settings.js";
import { spend } from "../subrequest-budget.js";

export const EMPLOYEE_PURGE_MAX_PER_RUN = 5;
export const CANDIDATES_FUNCTION = "employee_purge_candidates";
export const PREFLIGHT_FUNCTION = "employee_purge_preflight";
export const PURGE_FUNCTION = "purge_inactive_employee";

const EMPLOYEES_TABLE = "employees";
const MISSING_FUNCTION_CODES = new Set(["42883", "PGRST202"]);
const LOG_TAG = "[maintenance-cleanup]";

/** ISO instant: deactivated strictly before this is past the window. */
export function employeePurgeCutoff(now, days) {
  const moment = now instanceof Date ? now : new Date(now);
  return new Date(moment.getTime() - days * 86400000).toISOString();
}

function logFailure(step, error) {
  console.error(`[maintenance-cleanup:${EMPLOYEES_TABLE}:error]`, {
    step,
    name: error?.name ?? "Error",
    code: error?.code ?? null,
  });
}

function bump(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * One pass. Never throws. Returns
 * { disabled, days, cutoff, candidates, purged, skipped: {reason: n}, certificates, stopped }.
 */
export async function purgeInactiveEmployees(
  db,
  env,
  now = new Date(),
  { budget = null, maxPerRun = EMPLOYEE_PURGE_MAX_PER_RUN } = {}
) {
  const startedAt = Date.now();
  const summary = {
    disabled: false,
    days: null,
    effectiveDays: null,
    cutoff: null,
    candidates: 0,
    purged: 0,
    certificates: 0,
    skipped: {},
    stopped: false,
  };

  const finish = () => {
    console.log(LOG_TAG, {
      table: EMPLOYEES_TABLE,
      deleted: summary.purged,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(summary.cutoff ? { cutoff: summary.cutoff } : {}),
      ...(Object.keys(summary.skipped).length ? { skipped: summary.skipped } : {}),
      ...(summary.disabled ? { disabled: summary.disabled } : {}),
      ...(summary.stopped ? { stopped: "subrequest budget" } : {}),
    });
    return summary;
  };

  try {
    if (spend(budget, 1) === false) {
      summary.stopped = true;
      return finish();
    }
    const settings = await readEmployeePurgeSettings(db);
    if (!settings.installed) {
      summary.disabled = "employee purge not installed";
      return finish();
    }
    summary.days = settings.days;
    // The SQL applies the same max(HR window, leave retention); this is for the log.
    summary.effectiveDays = settings.effectiveDays;
    summary.cutoff = employeePurgeCutoff(now, settings.effectiveDays);

    if (spend(budget, 1) === false) {
      summary.stopped = true;
      return finish();
    }
    const cap = Math.max(0, Math.min(maxPerRun, EMPLOYEE_PURGE_MAX_PER_RUN));
    // Eligible ids only (oldest first) plus blocked counts by reason, so people
    // who are still an admin or approver never take the slots of those behind.
    const shortlist = await db.rpc(CANDIDATES_FUNCTION, {
      p_retention_days: settings.days,
      p_limit: cap,
    });
    if (shortlist.error) {
      logFailure("candidates", shortlist.error);
      bump(summary.skipped, "candidates_failed");
      return finish();
    }
    const blocked = shortlist.data?.blocked;
    if (blocked && typeof blocked === "object") {
      for (const [reason, total] of Object.entries(blocked)) {
        if (Number.isInteger(total) && total > 0) summary.skipped[reason] = total;
      }
    }
    const ids = (Array.isArray(shortlist.data?.ids) ? shortlist.data.ids : [])
      .filter((id) => typeof id === "string" && id.length > 0)
      .slice(0, cap);
    summary.candidates = ids.length;

    for (const employeeId of ids) {
      const args = { p_employee_id: employeeId, p_retention_days: settings.days };

      if (spend(budget, 1) === false) {
        summary.stopped = true;
        break;
      }
      const preflight = await db.rpc(PREFLIGHT_FUNCTION, args);
      if (preflight.error) {
        logFailure("preflight", preflight.error);
        bump(summary.skipped, "preflight_failed");
        // A missing function (SQL not run) fails for everyone: stop. Anything
        // else is this person only: try the next one.
        if (MISSING_FUNCTION_CODES.has(preflight.error.code)) break;
        continue;
      }
      const check = preflight.data ?? {};
      if (check.eligible !== true) {
        bump(summary.skipped, typeof check.reason === "string" ? check.reason : "not_eligible");
        continue;
      }

      const links = Array.isArray(check.certificates) ? check.certificates : [];
      const paths = [...new Set(links.map((link) => certificateStoragePath(link)).filter(Boolean))];
      if (paths.length > 0) {
        if (spend(budget, 1) === false) {
          summary.stopped = true;
          break;
        }
        let removed = { ok: false };
        try {
          removed = await deleteStorageObjects(env, paths);
        } catch (error) {
          logFailure("storage", error);
        }
        if (removed.ok !== true) {
          // No row is touched while its file may still exist.
          bump(summary.skipped, "storage_failed");
          continue;
        }
        summary.certificates += paths.length;
      }

      if (spend(budget, 1) === false) {
        summary.stopped = true;
        break;
      }
      const result = await db.rpc(PURGE_FUNCTION, args);
      if (result.error) {
        logFailure("purge", result.error);
        bump(summary.skipped, "purge_failed");
        continue;
      }
      if (result.data?.status === "purged") {
        summary.purged += 1;
      } else {
        bump(
          summary.skipped,
          typeof result.data?.reason === "string" ? result.data.reason : "not_eligible"
        );
      }
    }
  } catch (error) {
    logFailure("run", error);
  }

  return finish();
}
