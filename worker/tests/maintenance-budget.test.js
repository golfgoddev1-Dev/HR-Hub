// The daily 02:00 run shares one subrequest budget between the certificate
// sweep and the table purges. On a large backlog it stops cleanly instead of
// failing part-way at the free-plan ceiling (50 subrequests per invocation).

import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { CERT_CLEANUP_CRON, runCertificateCleanup } from "../src/leave-retention.js";
import { runDataCleanup } from "../src/maintenance/cleanup.js";
import { SUBREQUEST_BUDGET, createBudget } from "../src/subrequest-budget.js";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const ENV = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function listedIds(value) {
  if (typeof value !== "string" || value.startsWith("in.(") === false) return [];
  return value
    .slice(4, -1)
    .split(",")
    .map((id) => decodeURIComponent(id))
    .filter(Boolean);
}

function rowMatches(row, params) {
  for (const [column, raw] of params) {
    if (["select", "order", "limit", "on_conflict"].includes(column)) continue;
    const actual = row[column];
    if (raw.startsWith("eq.")) {
      if (String(actual ?? "") !== raw.slice(3)) return false;
      continue;
    }
    if (raw.startsWith("lt.")) {
      if (actual === null || actual === undefined || String(actual) >= raw.slice(3)) {
        return false;
      }
      continue;
    }
    if (raw.startsWith("in.(")) {
      if (listedIds(raw).includes(String(actual))) continue;
      return false;
    }
    if (raw === "not.is.null") {
      if (actual === null || actual === undefined) return false;
      continue;
    }
    throw new Error(`unsupported filter ${column}=${raw}`);
  }
  return true;
}

/**
 * In-memory PostgREST + Storage. Deletes and patches change the state, so a
 * later run sees whatever an earlier run left.
 */
function createBackend({ audits = 0, queueRows = 0, tokens = 0, certificates = 0, leaves = 0 } = {}) {
  const old = "2024-01-01T00:00:00.000Z";
  const state = {
    auth_sessions: [],
    audit_logs: Array.from({ length: audits }, (_, index) => ({
      id: `audit-${index}`,
      created_at: old,
    })),
    notification_queue: Array.from({ length: queueRows }, (_, index) => ({
      id: `queue-${index}`,
      status: "sent",
      created_at: old,
    })),
    approval_tokens: Array.from({ length: tokens }, (_, index) => ({
      id: `token-${index}`,
      created_at: old,
      used_at: old,
      invalidated_at: null,
      expires_at: "2024-01-02T00:00:00.000Z",
    })),
    leave_settings: [
      {
        id: "00000000-0000-0000-0000-000000000000",
        certificate_retention_days: 30,
        leave_retention_enabled: true,
        leave_retention_days: 365,
        updated_at: old,
        updated_by: null,
      },
    ],
    leave_requests: [
      ...Array.from({ length: certificates }, (_, index) => ({
        id: `cert-${index}`,
        medical_certificate_url: `leave-certificates/leave/emp/req-${index}.pdf`,
        created_at: old,
        status: "approved",
        end_date: "2024-01-01",
      })),
      ...Array.from({ length: leaves }, (_, index) => ({
        id: `leaf-${index}`,
        medical_certificate_url: null,
        created_at: old,
        status: "approved",
        end_date: "2024-01-01",
      })),
    ],
  };

  const fetchCalls = [];
  const storageDeletes = [];
  const patches = [];
  const original = globalThis.fetch;

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    fetchCalls.push({ url, method });
    const parsed = new URL(url);

    if (parsed.pathname.startsWith("/storage/v1/object/")) {
      storageDeletes.push(parsed.pathname);
      return new Response(null, { status: 204 });
    }

    const table = parsed.pathname.split("/").pop();
    const rows = state[table] ?? [];

    if (method === "GET") {
      let selected = rows.filter((row) => rowMatches(row, parsed.searchParams));
      const order = parsed.searchParams.get("order");
      if (order) {
        const [column, direction] = order.split(".");
        selected = [...selected].sort(
          (left, right) =>
            String(left[column] ?? "").localeCompare(String(right[column] ?? "")) *
            (direction === "desc" ? -1 : 1)
        );
      }
      const limit = Number(parsed.searchParams.get("limit"));
      if (Number.isFinite(limit)) selected = selected.slice(0, limit);
      return jsonResponse(selected);
    }

    if (method === "DELETE") {
      const ids = listedIds(parsed.searchParams.get("id"));
      const removed = rows.filter((row) => ids.includes(row.id));
      state[table] = rows.filter((row) => ids.includes(row.id) === false);
      return jsonResponse(removed.map((row) => ({ id: row.id })));
    }

    if (method === "PATCH") {
      const rawId = parsed.searchParams.get("id") ?? "";
      const id = rawId.startsWith("eq.") ? rawId.slice(3) : rawId;
      const patch = JSON.parse(init.body ?? "{}");
      patches.push(id);
      state[table] = rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
      return jsonResponse([]);
    }

    return new Response(null, { status: 204 });
  };

  return {
    state,
    fetchCalls,
    storageDeletes,
    patches,
    restore() {
      globalThis.fetch = original;
    },
  };
}

test("a purge stops at the shared budget without an error", async (t) => {
  const logs = [];
  const errors = [];
  t.mock.method(console, "log", (...args) => logs.push(args));
  t.mock.method(console, "error", (...args) => errors.push(args));

  const backend = createBackend({ audits: 5000 });
  t.after(() => backend.restore());

  const summary = await runDataCleanup(ENV, NOW, { budget: createBudget(6) });

  // Two session selects, then two select+delete steps for audit_logs.
  assert.equal(backend.fetchCalls.length, 6);
  assert.equal(summary.auditLogs, 400);
  assert.equal(backend.state.audit_logs.length, 4600);
  assert.equal(errors.length, 0);
  assert.equal(
    logs.some((entry) => entry[1]?.stopped === "subrequest budget"),
    true
  );
});

test("one 02:00 invocation stays under the free-plan ceiling", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});

  const backend = createBackend({
    audits: 5000,
    queueRows: 5000,
    tokens: 5000,
    certificates: 50,
    leaves: 5000,
  });
  t.after(() => backend.restore());

  const pending = [];
  worker.scheduled(
    { cron: CERT_CLEANUP_CRON, scheduledTime: NOW_ISO },
    ENV,
    { waitUntil: (job) => pending.push(job) }
  );

  assert.equal(pending.length, 1);
  await Promise.all(pending);

  assert.equal(backend.fetchCalls.length <= SUBREQUEST_BUDGET, true);
  assert.equal(backend.fetchCalls.length >= 20, true);
  const leftover =
    backend.state.audit_logs.length > 0 ||
    backend.state.notification_queue.length > 0 ||
    backend.state.approval_tokens.length > 0 ||
    backend.state.leave_requests.length > 0;
  assert.equal(leftover, true);
});

test("certificate cleanup stops clearing rows when the budget is spent", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});

  const backend = createBackend({ certificates: 50 });
  t.after(() => backend.restore());

  const summary = await runCertificateCleanup(ENV, NOW, { budget: createBudget(4) });

  assert.equal(summary.stopped, true);
  assert.equal(summary.failed, 0);
  assert.equal(summary.cleared, 1);
  assert.equal(backend.storageDeletes.length, 1);
  assert.equal(backend.patches.length, 1);
  assert.equal(backend.fetchCalls.length, 4);
  assert.equal(
    backend.state.leave_requests.filter((row) => row.medical_certificate_url !== null).length,
    49
  );
});

test("rows left by a spent budget are cleared on the next run", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});

  const backend = createBackend({ certificates: 50 });
  t.after(() => backend.restore());

  await runCertificateCleanup(ENV, NOW, { budget: createBudget(4) });
  const summary = await runCertificateCleanup(ENV, NOW);

  assert.equal(summary.stopped, false);
  assert.equal(summary.cleared, 49);
  assert.equal(
    backend.state.leave_requests.every((row) => row.medical_certificate_url === null),
    true
  );
});
