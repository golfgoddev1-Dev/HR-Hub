// Resigned employees are erased by the daily 02:00 run once HR's window has
// passed: storage objects first, then one database function call that
// re-checks eligibility and deletes every row in one transaction. These tests
// cover the Worker side (who is picked, order, caps, budget, retries, logs) and
// the HR setting routes; the SQL itself is checked statically below and must
// be run against a database copy before production (see the report).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import app from "../src/app.js";
import { sha256Hex } from "../src/crypto.js";
import { createDb } from "../src/db.js";
import {
  DEFAULT_EMPLOYEE_PURGE_DAYS,
  MAX_EMPLOYEE_PURGE_DAYS,
  MIN_EMPLOYEE_PURGE_DAYS,
  normalizeEmployeePurgeDays,
  readEmployeePurgeSettings,
} from "../src/leave-settings.js";
import {
  EMPLOYEE_PURGE_MAX_PER_RUN,
  employeePurgeCutoff,
  purgeInactiveEmployees,
} from "../src/maintenance/employee-purge.js";
import { runDataCleanup } from "../src/maintenance/cleanup.js";
import { createBudget } from "../src/subrequest-budget.js";
import { createPostgrestFake } from "./helpers/postgrest-fake.js";

const NOW = new Date("2026-12-21T02:00:00.000Z");
const ENV = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
};
const CERT_URL = (name) =>
  `https://fake-project.supabase.co/storage/v1/object/public/leave-certificates/${name}`;

const daysAgo = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();

function person(id, overrides = {}) {
  return {
    id,
    employee_code: `OLD-${id.slice(0, 5)}`,
    full_name: `ชื่อ ${id}`,
    email: `${id}@example.test`,
    is_active: false,
    deactivated_at: daysAgo(800),
    ...overrides,
  };
}

/**
 * A stand-in for the two SQL functions with the same rules as
 * employee_purge_blocker: it reads the fake's tables, so a test can make
 * someone an admin or approver and see them skipped.
 */
/** employee_purge_window: the longer of HR's window and the current leave retention. */
function windowOf(state, days) {
  return Math.max(days, state.leave_settings?.[0]?.leave_retention_days ?? 730);
}

function blockerOf(state, id, days) {
  const row = (state.employees ?? []).find((item) => item.id === id);
  if (!row) return "not_found";
  if (row.is_active) return "active";
  if (!row.deactivated_at) return "no_deactivation_date";
  if (row.deactivated_at >= employeePurgeCutoff(NOW, windowOf(state, days))) return "within_retention";
  if ((state.hr_admins ?? []).some((item) => item.employee_id === id)) return "hr_admin";
  if ((state.system_admins ?? []).some((item) => item.employee_id === id)) return "system_admin";
  if ((state.meeting_admins ?? []).some((item) => item.employee_id === id)) return "meeting_admin";
  if (
    (state.employee_approvers ?? []).some((item) => item.approver_id === id && item.is_active) ||
    (state.department_approvers ?? []).some((item) => item.employee_id === id && item.is_active)
  ) {
    return "approver";
  }
  return null;
}

function purgeRpc({ failPurgeFor = new Set() } = {}) {
  const purged = [];
  return {
    purged,
    rpc: {
      // Same contract as employee_purge_candidates: eligible ids oldest first,
      // capped, plus blocked counts for everyone past the window.
      employee_purge_candidates: ({ p_retention_days: days, p_limit: limit }, state) => {
        const cutoff = employeePurgeCutoff(NOW, windowOf(state, days));
        const due = (state.employees ?? [])
          .filter((row) => !row.is_active && row.deactivated_at && row.deactivated_at < cutoff)
          .sort((left, right) => left.deactivated_at.localeCompare(right.deactivated_at));
        const blocked = {};
        const ids = [];
        for (const row of due) {
          const reason = blockerOf(state, row.id, days);
          if (reason) blocked[reason] = (blocked[reason] ?? 0) + 1;
          else ids.push(row.id);
        }
        return { ids: ids.slice(0, Math.min(limit, 50)), blocked };
      },
      employee_purge_preflight: ({ p_employee_id: id, p_retention_days: days }, state) => {
        const reason = blockerOf(state, id, days);
        return {
          eligible: reason === null,
          reason,
          certificates:
            reason === null
              ? (state.leave_requests ?? [])
                  .filter((item) => item.employee_id === id && item.medical_certificate_url)
                  .map((item) => item.medical_certificate_url)
              : [],
        };
      },
      purge_inactive_employee: ({ p_employee_id: id, p_retention_days: days }, state) => {
        if (failPurgeFor.has(id)) {
          return new Response(JSON.stringify({ code: "57014" }), { status: 500 });
        }
        const reason = blockerOf(state, id, days);
        if (reason) return { status: "skipped", reason };
        const leaves = (state.leave_requests ?? []).filter((item) => item.employee_id === id);
        state.leave_requests = (state.leave_requests ?? []).filter((item) => item.employee_id !== id);
        state.employees = state.employees.filter((item) => item.id !== id);
        (state.audit_logs ??= []).push({
          actor_id: null,
          action: "employee_purged",
          entity: "employee",
          entity_id: id,
          detail: { retentionDays: days, counts: { leave_requests: leaves.length } },
        });
        purged.push(id);
        return { status: "purged", counts: { leave_requests: leaves.length } };
      },
    },
  };
}

function captureLogs(t) {
  const logs = [];
  const errors = [];
  t.mock.method(console, "log", (...args) => logs.push(args));
  t.mock.method(console, "error", (...args) => errors.push(args));
  return { logs, errors };
}

// --- setting bounds ---------------------------------------------------------------

test("the window is a whole number of days between 30 and 3650, default 365", () => {
  assert.equal(DEFAULT_EMPLOYEE_PURGE_DAYS, 365);
  assert.equal(MIN_EMPLOYEE_PURGE_DAYS, 30);
  assert.equal(MAX_EMPLOYEE_PURGE_DAYS, 3650);
  for (const ok of [30, 365, 3650, "90"]) assert.equal(normalizeEmployeePurgeDays(ok), Number(ok));
  for (const bad of [29, 3651, 0, -1, 30.5, "abc", "", null, undefined, NaN, Infinity, true, [], "12a"]) {
    assert.equal(normalizeEmployeePurgeDays(bad), null, String(bad));
  }
});

test("a missing column means not installed, and the job does nothing", async (t) => {
  const { logs } = captureLogs(t);
  const fake = createPostgrestFake({
    fail: (call) =>
      call.url.includes("/leave_settings")
        ? new Response(JSON.stringify({ code: "42703" }), { status: 400 })
        : null,
  });
  t.after(() => fake.restore());

  const settings = await readEmployeePurgeSettings(createDb(ENV));
  assert.deepEqual(settings, {
    installed: false,
    configured: false,
    days: 365,
    leaveRetentionDays: 730,
    effectiveDays: 730,
  });

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.equal(summary.disabled, "employee purge not installed");
  assert.equal(fake.calls.filter((call) => call.url.includes("/rpc/")).length, 0);
  assert.ok(logs.some((entry) => entry[1]?.disabled === "employee purge not installed"));
});

test("an out-of-range stored value falls back to the default", async (t) => {
  const fake = createPostgrestFake({ tables: { leave_settings: [{ id: 1, employee_purge_days: 5 }] } });
  t.after(() => fake.restore());
  const settings = await readEmployeePurgeSettings(createDb(ENV));
  assert.deepEqual(settings, {
    installed: true,
    configured: true,
    days: 365,
    leaveRetentionDays: 730,
    effectiveDays: 730,
  });
});

// --- the job --------------------------------------------------------------------

test("only inactive people past the window are picked, oldest first, files before rows", async (t) => {
  const { logs, errors } = captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [
        person("old-1", { deactivated_at: daysAgo(900) }),
        person("old-2", { deactivated_at: daysAgo(780) }),
        person("recent", { deactivated_at: daysAgo(100) }),
        person("active", { is_active: true, deactivated_at: null }),
        person("undated", { deactivated_at: null }),
      ],
      leave_requests: [
        { id: "l1", employee_id: "old-1", medical_certificate_url: CERT_URL("a/one.pdf") },
        { id: "l2", employee_id: "old-1", medical_certificate_url: null },
        { id: "l3", employee_id: "active", medical_certificate_url: CERT_URL("b/two.pdf") },
      ],
    },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);

  assert.deepEqual(purged, ["old-1", "old-2"]);
  assert.equal(summary.purged, 2);
  assert.equal(summary.candidates, 2);
  assert.equal(summary.certificates, 1);
  assert.deepEqual(
    fake.state.employees.map((item) => item.id).sort(),
    ["active", "recent", "undated"]
  );
  assert.deepEqual(fake.state.leave_requests.map((item) => item.id), ["l3"]);

  // The shortlist call: the HR window and the per-run cap.
  const list = fake.calls.find((call) => call.url.includes("/rpc/employee_purge_candidates"));
  assert.deepEqual(JSON.parse(list.body), {
    p_retention_days: 365,
    p_limit: EMPLOYEE_PURGE_MAX_PER_RUN,
  });

  // Storage delete happens before that person's purge call.
  const order = fake.calls.map((call) =>
    call.url.includes("/storage/") ? "storage" : call.url.split("/").pop().split("?")[0]
  );
  const storageAt = order.indexOf("storage");
  assert.ok(storageAt > -1);
  assert.ok(storageAt < order.indexOf("purge_inactive_employee"));
  const storageCall = fake.calls.find((call) => call.url.includes("/storage/"));
  assert.equal(storageCall.method, "DELETE");
  assert.deepEqual(JSON.parse(storageCall.body), { prefixes: ["a/one.pdf"] });

  // One audit row per person, no personal data.
  assert.equal(fake.state.audit_logs.length, 2);
  const audit = JSON.stringify(fake.state.audit_logs);
  for (const marker of ["OLD-", "ชื่อ", "@example.test", "one.pdf"]) {
    assert.equal(audit.includes(marker), false, marker);
  }
  // Logs: counts only, never an id.
  const logged = JSON.stringify([...logs, ...errors]);
  for (const marker of ["old-1", "old-2", "OLD-", "@example.test", "ชื่อ"]) {
    assert.equal(logged.includes(marker), false, marker);
  }
  const line = logs.find((entry) => entry[1]?.table === "employees");
  assert.equal(line[1].deleted, 2);
});

test("someone still an admin or approver is skipped with the reason, and kept", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("hr"), person("sys"), person("mtg"), person("appr"), person("dept"), person("free", { deactivated_at: daysAgo(1300) })],
      hr_admins: [{ employee_id: "hr" }],
      system_admins: [{ employee_id: "sys" }],
      meeting_admins: [{ employee_id: "mtg" }],
      employee_approvers: [{ approver_id: "appr", employee_id: "x", is_active: true }],
      department_approvers: [
        { employee_id: "dept", department_id: "d", is_active: true },
        // A switched-off approver row does not block.
        { employee_id: "free", department_id: "d", is_active: false },
      ],
    },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["free"]);
  assert.deepEqual(summary.skipped, {
    hr_admin: 1,
    system_admin: 1,
    meeting_admin: 1,
    approver: 2,
  });
  assert.equal(fake.state.employees.length, 5);
  assert.equal(fake.calls.filter((call) => call.url.includes("purge_inactive_employee")).length, 1);
});

test("blocked people never starve eligible ones behind them", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  // Seven HR admins left long ago and are still listed; one plain leaver after them.
  const admins = Array.from({ length: 7 }, (_, index) => person(`adm${index}`, { deactivated_at: daysAgo(1300 - index) }));
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [...admins, person("later", { deactivated_at: daysAgo(800) })],
      hr_admins: admins.map((row) => ({ employee_id: row.id })),
    },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["later"]);
  assert.deepEqual(summary.skipped, { hr_admin: 7 });
});

test("someone reactivated between the shortlist and the purge is never erased", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("back")],
    },
    rpc: {
      ...rpc,
      // HR reactivates the person right after the preflight passed.
      employee_purge_preflight: (args, state) => {
        const answer = rpc.employee_purge_preflight(args, state);
        state.employees[0].is_active = true;
        state.employees[0].deactivated_at = null;
        return answer;
      },
    },
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, []);
  assert.deepEqual(summary.skipped, { active: 1 });
  assert.equal(fake.state.employees.length, 1);
});

test("a storage failure keeps every row of that person for the next run", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("filed"), person("plain", { deactivated_at: daysAgo(790) })],
      leave_requests: [{ id: "l1", employee_id: "filed", medical_certificate_url: CERT_URL("x.pdf") }],
    },
    rpc,
    storage: () => new Response("{}", { status: 500 }),
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["plain"]);
  assert.deepEqual(summary.skipped, { storage_failed: 1 });
  assert.ok(fake.state.employees.some((item) => item.id === "filed"));
  assert.equal(fake.state.leave_requests.length, 1);
});

test("a purge that fails mid-way is retried whole on the next run (resumable)", async (t) => {
  captureLogs(t);
  const failing = new Set(["p1"]);
  const { rpc, purged } = purgeRpc({ failPurgeFor: failing });
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("p1"), person("p2", { deactivated_at: daysAgo(780) })],
      leave_requests: [{ id: "l1", employee_id: "p1", medical_certificate_url: CERT_URL("p1.pdf") }],
    },
    rpc,
    // The object is already gone the second time: 404 counts as done.
    storage: (() => {
      let seen = 0;
      return () => new Response("{}", { status: seen++ === 0 ? 200 : 404 });
    })(),
  });
  t.after(() => fake.restore());

  const first = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(first.skipped, { purge_failed: 1 });
  assert.deepEqual(purged, ["p2"]);
  // The function failed as a whole: the person and their rows are all still there.
  assert.ok(fake.state.employees.some((item) => item.id === "p1"));
  assert.equal(fake.state.leave_requests.length, 1);

  failing.clear();
  const second = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.equal(second.purged, 1);
  assert.deepEqual(purged, ["p2", "p1"]);
  assert.equal(fake.state.employees.length, 0);

  // A third run finds nobody and changes nothing.
  const third = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.equal(third.candidates, 0);
  assert.equal(third.purged, 0);
});

test("a preflight error skips that person only; a missing function stops the run", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("bad", { deactivated_at: daysAgo(900) }), person("good", { deactivated_at: daysAgo(800) })],
    },
    rpc: {
      ...rpc,
      employee_purge_preflight: (args, state) =>
        args.p_employee_id === "bad"
          ? new Response(JSON.stringify({ code: "57014" }), { status: 500 })
          : rpc.employee_purge_preflight(args, state),
    },
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["good"]);
  assert.deepEqual(summary.skipped, { preflight_failed: 1 });

  fake.restore();
  const missing = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("x", { deactivated_at: daysAgo(900) }), person("y", { deactivated_at: daysAgo(800) })],
    },
    rpc: { employee_purge_candidates: rpc.employee_purge_candidates },
  });
  t.after(() => missing.restore());
  const stopped = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.equal(missing.calls.filter((call) => call.url.includes("employee_purge_preflight")).length, 1);
  assert.equal(stopped.purged, 0);
});

test("at most five people per run, the rest wait for tomorrow", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const employees = Array.from({ length: 12 }, (_, index) =>
    person(`p${String(index).padStart(2, "0")}`, { deactivated_at: daysAgo(800 + index) })
  );
  const fake = createPostgrestFake({
    tables: { leave_settings: [{ id: 1, employee_purge_days: 365 }], employees },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW, { maxPerRun: 50 });
  assert.equal(EMPLOYEE_PURGE_MAX_PER_RUN, 5);
  assert.equal(summary.purged, 5);
  // Oldest first.
  assert.deepEqual(purged, ["p11", "p10", "p09", "p08", "p07"]);
  assert.equal(fake.state.employees.length, 7);
});

test("the shared budget is respected: a stop leaves people whole", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365 }],
      employees: [person("a"), person("b", { deactivated_at: daysAgo(790) })],
    },
    rpc,
  });
  t.after(() => fake.restore());

  // settings + candidates + preflight + purge for one person, then the
  // preflight of the second takes the last unit and its purge cannot be paid for.
  const budget = createBudget(5);
  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW, { budget });
  assert.equal(summary.stopped, true);
  assert.deepEqual(purged, ["a"]);
  assert.equal(fake.calls.length, 5);
  assert.ok(fake.state.employees.some((item) => item.id === "b"));
});

test("HR window shorter than leave retention: waits for the leave retention", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 30, leave_retention_days: 1825 }],
      employees: [
        person("past-both", { deactivated_at: daysAgo(1826) }),
        person("past-hr-only", { deactivated_at: daysAgo(400) }),
      ],
    },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["past-both"]);
  assert.equal(summary.days, 30);
  assert.equal(summary.effectiveDays, 1825);
  assert.equal(summary.cutoff, employeePurgeCutoff(NOW, 1825));
  assert.ok(fake.state.employees.some((row) => row.id === "past-hr-only"));
});

test("HR window longer than leave retention: waits for the HR window", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 3000, leave_retention_days: 730 }],
      employees: [
        person("past-both", { deactivated_at: daysAgo(3001) }),
        person("past-leave-only", { deactivated_at: daysAgo(1000) }),
      ],
    },
    rpc,
  });
  t.after(() => fake.restore());

  const summary = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["past-both"]);
  assert.equal(summary.effectiveDays, 3000);
  assert.ok(fake.state.employees.some((row) => row.id === "past-leave-only"));
});

test("a leave-retention change after someone left applies on the next run", async (t) => {
  captureLogs(t);
  const { rpc, purged } = purgeRpc();
  const fake = createPostgrestFake({
    tables: {
      leave_settings: [{ id: 1, employee_purge_days: 365, leave_retention_days: 730 }],
      employees: [person("left", { deactivated_at: daysAgo(1000) })],
    },
    rpc,
  });
  t.after(() => fake.restore());

  // Raised after they left: 1000 days is no longer enough.
  fake.state.leave_settings[0].leave_retention_days = 1825;
  const raised = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, []);
  assert.equal(raised.effectiveDays, 1825);
  assert.ok(fake.state.employees.some((row) => row.id === "left"));

  // Lowered again: the current value decides, not the one at deactivation.
  fake.state.leave_settings[0].leave_retention_days = 900;
  const lowered = await purgeInactiveEmployees(createDb(ENV), ENV, NOW);
  assert.deepEqual(purged, ["left"]);
  assert.equal(lowered.effectiveDays, 900);
});

test("the purge runs last inside the daily cleanup and reports its summary", async (t) => {
  captureLogs(t);
  const { rpc } = purgeRpc();
  const fake = createPostgrestFake({
    tables: { leave_settings: [{ id: 1, employee_purge_days: 365 }], employees: [person("z")] },
    rpc,
  });
  t.after(() => fake.restore());

  const result = await runDataCleanup(ENV, NOW);
  assert.equal(result.employeePurge.purged, 1);
  const rpcAt = fake.calls.findIndex((call) => call.url.includes("/rpc/employee_purge_candidates"));
  const lastTable = fake.calls.findLastIndex((call) => call.url.includes("/approval_tokens"));
  assert.ok(rpcAt > lastTable);
});

// --- HR setting routes ---------------------------------------------------------

const HR_TOKEN = "h".repeat(43);
const EMP_TOKEN = "e".repeat(43);
const HR_ID = "44444444-4444-4444-8444-444444444444";
const EMP_ID = "66666666-6666-4666-8666-666666666666";

async function settingsFake(settingsRow = { id: 1, certificate_retention_days: 90, leave_retention_enabled: false, leave_retention_days: 730, employee_purge_days: 365 }, options = {}) {
  const now = Date.now();
  const session = async (token, id, role) => ({
    id: `s-${id}`,
    token_hash: await sha256Hex(token),
    employee_id: id,
    login_role: role,
    revoked_at: null,
    last_active_at: new Date(now).toISOString(),
    expires_at: new Date(now + 3600000).toISOString(),
  });
  return createPostgrestFake({
    tables: {
      auth_sessions: [await session(HR_TOKEN, HR_ID, "hr"), await session(EMP_TOKEN, EMP_ID, "employee")],
      employees: [
        { id: HR_ID, is_active: true },
        { id: EMP_ID, is_active: true },
        { id: "gone-1", is_active: false, deactivated_at: daysAgo(800) },
        { id: "gone-2", is_active: false, deactivated_at: daysAgo(40) },
      ],
      hr_admins: [{ employee_id: HR_ID }],
      leave_settings: settingsRow ? [settingsRow] : [],
      audit_logs: [],
    },
    ...options,
  });
}

function call(path, { method = "GET", body, token = HR_TOKEN } = {}) {
  return app.request(
    `https://fake.local/api/leave/hr/settings/employee-purge${path}`,
    {
      method,
      headers: {
        Cookie: `hr_session=${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
    ENV
  );
}

test("HR reads the window with its limits", async (t) => {
  const fake = await settingsFake();
  t.after(() => fake.restore());

  const response = await call("");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    installed: true,
    configured: true,
    days: 365,
    leaveRetentionDays: 730,
    effectiveDays: 730,
    limits: { min: 30, max: 3650, default: 365 },
  });
  assert.equal((await call("", { token: EMP_TOKEN })).status, 403);
});

test("HR saves a new window; only that column changes and one audit row is written", async (t) => {
  const fake = await settingsFake();
  t.after(() => fake.restore());

  const response = await call("", { method: "PUT", body: { days: 730 } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).days, 730);
  const row = fake.state.leave_settings[0];
  assert.equal(row.employee_purge_days, 730);
  assert.equal(row.certificate_retention_days, 90);
  assert.equal(row.leave_retention_days, 730);
  assert.equal(row.leave_retention_enabled, false);
  assert.equal(row.updated_by, HR_ID);
  assert.equal(fake.state.audit_logs.length, 1);
  assert.equal(fake.state.audit_logs[0].action, "employee_purge_settings_updated");
  assert.deepEqual(JSON.parse(fake.state.audit_logs[0].detail), {
    employeePurgeDays: { before: 365, after: 730 },
  });
});

test("out-of-range, fractional, text and extra-key bodies are refused", async (t) => {
  const fake = await settingsFake();
  t.after(() => fake.restore());

  for (const body of [{ days: 29 }, { days: 3651 }, { days: 45.5 }, { days: "400" }, { days: null }]) {
    const response = await call("", { method: "PUT", body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.ok((await response.json()).message.includes("30 ถึง 3650"));
  }
  for (const body of [{}, { days: 400, enabled: true }]) {
    assert.equal((await call("", { method: "PUT", body })).status, 400);
  }
  assert.equal(fake.state.leave_settings[0].employee_purge_days, 365);
  assert.equal(fake.state.audit_logs.length, 0);
});

test("saving before the SQL is installed says so instead of failing silently", async (t) => {
  const fake = await settingsFake(undefined, {
    fail: (request) =>
      request.url.includes("/leave_settings") && request.url.includes("employee_purge_days")
        ? new Response(JSON.stringify({ code: "42703" }), { status: 400 })
        : null,
  });
  t.after(() => fake.restore());

  const read = await (await call("")).json();
  assert.equal(read.installed, false);
  const response = await call("", { method: "PUT", body: { days: 400 } });
  assert.equal(response.status, 409);
  assert.ok((await response.json()).message.includes("employee-deactivation-purge.sql"));
});

test("the preview counts who a window would erase now", async (t) => {
  const fake = await settingsFake();
  t.after(() => fake.restore());

  // Leave retention is 730: a shorter HR window still waits 730 days.
  const narrow = await (await call("/preview?days=30")).json();
  assert.equal(narrow.effectiveDays, 730);
  assert.equal(narrow.leaveRetentionDays, 730);
  assert.equal(narrow.due, 1);
  assert.equal(narrow.inactive, 2);
  // A longer HR window wins: nobody has waited 1000 days.
  const wide = await (await call("/preview?days=1000")).json();
  assert.equal(wide.effectiveDays, 1000);
  assert.equal(wide.due, 0);
  assert.equal((await call("/preview?days=10")).status, 400);
  assert.equal((await call("/preview?days=abc")).status, 400);
});

// --- the SQL file, read as text -------------------------------------------------

const SQL = readFileSync(
  fileURLToPath(new URL("../sql/employee-deactivation-purge.sql", import.meta.url)),
  "utf8"
).replace(/\r\n/g, "\n");

test("the SQL file is idempotent and adds the column, backfill, trigger and setting", () => {
  assert.match(SQL, /add column if not exists deactivated_at timestamptz/);
  assert.match(SQL, /add column if not exists employee_purge_days integer not null default 365/);
  assert.match(SQL, /between 30 and 3650/);
  assert.match(SQL, /drop trigger if exists/);
  assert.match(SQL, /create or replace function public\.purge_inactive_employee/);
  assert.match(SQL, /create or replace function public\.employee_purge_preflight/);
  assert.match(SQL, /create or replace function public\.employee_purge_candidates/);
  assert.match(SQL, /create index if not exists employees_deactivated_at_idx/);
  // Backfill: only rows still undated.
  assert.match(SQL, /set deactivated_at = now\(\)\s+where is_active = false\s+and deactivated_at is null/);
});

test("the purge function re-checks under a lock and audits without personal data", () => {
  const body = SQL.slice(SQL.indexOf("function public.purge_inactive_employee"));
  assert.match(body, /for update/);
  assert.ok(body.indexOf("employee_purge_blocker") < body.indexOf("delete from public.leave_requests"));
  assert.ok(body.indexOf("delete from public.leave_requests") < body.indexOf("delete from public.employees"));
  assert.match(body, /'employee_purged'/);
  // The audit detail is the window and the row counts, nothing else.
  assert.match(
    body,
    /'employee_purged',\s*'employee',\s*p_employee_id,\s*jsonb_build_object\(\s*'retentionDays', p_retention_days,\s*'effectiveDays', public\.employee_purge_window\(p_retention_days\),\s*'counts', v_counts\s*\)/
  );
  // Someone else's mail log keeps its row; only this person's address leaves it.
  assert.match(body, /delete from public\.notification_logs\s+where leave_request_id = any\(v_leave_ids\);/);
  assert.match(body, /set recipient_email = 'erased'\s+where leave_request_id is not null/);
  assert.equal(/where leave_request_id = any\(v_leave_ids\)\s+or \(/.test(body), false);
  // One transaction for the whole file; the trigger exists before the backfill.
  assert.match(SQL, /^begin;$/m);
  assert.match(SQL, /^commit;\s*$/m);
  assert.ok(SQL.indexOf("create trigger employees_track_deactivation") < SQL.indexOf("set deactivated_at = now()"));
  // Both eligibility checks wait for max(HR window, current leave retention).
  assert.match(SQL, /create or replace function public\.employee_purge_window\(p_retention_days integer\)/);
  assert.match(SQL, /greatest\(\s*p_retention_days,\s*coalesce\(\(select s\.leave_retention_days from public\.leave_settings s where s\.id = 1\), 730\)/);
  assert.equal((SQL.match(/make_interval\(days => public\.employee_purge_window\(p_retention_days\)\)/g) ?? []).length, 2);
  assert.equal(/make_interval\(days => p_retention_days\)/.test(SQL), false);
  // Only the service role may run it.
  assert.match(SQL, /revoke all on function public\.purge_inactive_employee\(uuid, integer\) from public/);
  assert.match(SQL, /grant execute on function public\.purge_inactive_employee\(uuid, integer\) to service_role/);
});
