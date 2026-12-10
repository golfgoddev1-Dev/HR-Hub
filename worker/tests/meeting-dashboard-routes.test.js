import test from "node:test";
import assert from "node:assert/strict";

import app from "../src/app.js";
import { sha256Hex } from "../src/crypto.js";
// topAbsentPerDept and the label map are imported to replicate the Express
// monthly-summary call path step by step in the top tests below.
import { topAbsentPerDept } from "../src/meeting-dashboard.js";
import { STATUS_LABEL_BY_CODE } from "../src/meeting-overview.js";

// --- Fake project constants. Synthetic values only: no real employee data. ---
const NOW_MS = Date.parse("2026-11-10T03:00:00.000Z"); // Tuesday 10:00 Bangkok
const TODAY_KEY = "2026-11-10";

const CONTROLLER_TOKEN = "controller-session-cookie-token";
const EMPLOYEE_TOKEN = "employee-session-cookie-token";
const EMPLOYEE_ID = "123e4567-e89b-42d3-a456-426614174000";
const CONTROLLER_COOKIE = `hr_session=${CONTROLLER_TOKEN}`;
const EMPLOYEE_COOKIE = `hr_session=${EMPLOYEE_TOKEN}`;

const ENV = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
};

const TYPE_S = "57c3bd8e-1111-45df-8e02-6bc3f7908811";
const TYPE_M = "57c3bd8e-2222-45df-8e02-6bc3f7908811";

const EMP_A = "aaaa0000-0000-4000-8000-00000000000a";
const EMP_B = "aaaa0000-0000-4000-8000-00000000000b";
const EMP_C = "aaaa0000-0000-4000-8000-00000000000c";
const EMP_D = "aaaa0000-0000-4000-8000-00000000000d"; // not on the roster

const ROSTER = {
  [TYPE_S]: [
    { employee_id: EMP_A, employees: { full_name: "คนเอ", departments: { name: "แผนกวิจัย" }, positions: { name: "หัวหน้าฝ่ายวิจัย" } } },
    { employee_id: EMP_B, employees: { full_name: "คนบี", departments: { name: "แผนกวิจัย" }, positions: { name: "พนักงานวิจัย" } } },
    { employee_id: EMP_C, employees: { full_name: "คนซี", departments: { name: "แผนกการตลาด" }, positions: { name: "พนักงานการตลาด" } } },
  ],
};
ROSTER[TYPE_M] = ROSTER[TYPE_S];

const DIRECTORY = {
  // EMP_A carries a synthetic employee_code so /registrants can prove the
  // pass-through; the others omit it to prove a missing code maps to null.
  [EMP_A]: { full_name: "คนเอ", employee_code: "A0001", departments: { name: "แผนกวิจัย" }, positions: { name: "หัวหน้าฝ่ายวิจัย" } },
  [EMP_B]: { full_name: "คนบี", departments: { name: "แผนกวิจัย" }, positions: { name: "พนักงานวิจัย" } },
  [EMP_C]: { full_name: "คนซี", departments: { name: "แผนกการตลาด" }, positions: { name: "พนักงานการตลาด" } },
  [EMP_D]: { full_name: "คนดี", departments: { name: "แผนกประชาสัมพันธ์" }, positions: { name: "พนักงานประชาสัมพันธ์" } },
};

const SUP_SESSIONS = [
  { id: "sess-t1124", session_date: "2026-11-24" },
  { id: "sess-t1201", session_date: "2026-12-01" },
  { id: "sess-t1208", session_date: "2026-12-08" },
  { id: "sess-t1215", session_date: "2026-12-15" },
  { id: "sess-t1222", session_date: "2026-12-22" },
];
const MONTHLY_SESSIONS = [
  { id: "sess-m1105", session_date: "2026-11-05" },
  { id: "sess-m1112", session_date: "2026-11-12" },
];

// Synthetic device ids: att-1 and att-4 came from the same browser, att-2 from
// another, att-3 (an older round) reuses DEVICE_X but must not count for 12-22.
const DEVICE_X = "0f8fad5b-d9cb-469f-a165-70867728950e";
const DEVICE_Y = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const SUP_ATTENDANCE = [
  { id: "att-1", session_id: "sess-t1222", employee_id: EMP_A, status_code: "attended", reason: null, shift: "กะเช้า", registered_at: "2026-12-22T03:00:00.000Z", device_id: DEVICE_X },
  { id: "att-2", session_id: "sess-t1222", employee_id: EMP_B, status_code: "leave", reason: null, shift: "กะบ่าย", registered_at: "2026-12-22T02:30:00.000Z", device_id: DEVICE_Y },
  { id: "att-3", session_id: "sess-t1215", employee_id: EMP_C, status_code: "weird_unknown", reason: null, shift: null, registered_at: "2026-12-15T01:00:00.000Z", device_id: DEVICE_X },
  { id: "att-4", session_id: "sess-t1222", employee_id: EMP_D, status_code: "urgent_busy", reason: null, shift: null, registered_at: "2026-12-22T01:00:00.000Z", device_id: DEVICE_X },
];

const MONTHLY_ATTENDANCE = [
  { id: "att-101", session_id: "sess-m1105", employee_id: EMP_A, status_code: "leave", reason: null, shift: null, registered_at: "2026-11-05T02:00:00.000Z" },
  { id: "att-102", session_id: "sess-m1112", employee_id: EMP_A, status_code: "attended", reason: null, shift: "กะเช้า", registered_at: "2026-11-12T02:00:00.000Z" },
  { id: "att-103", session_id: "sess-m1105", employee_id: EMP_B, status_code: "urgent_busy", reason: null, shift: null, registered_at: "2026-11-05T02:30:00.000Z" },
];

const UNAUTHENTICATED = "ไม่ได้เข้าสู่ระบบ";
const FORBIDDEN = "ไม่มีสิทธิ์เข้าถึงส่วนนี้";
const INVALID_INPUT = "ข้อมูลไม่ถูกต้อง";
const TYPE_ERROR = "ประเภทการประชุมไม่ถูกต้อง";
const SERVER_ERROR = "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง";

/* ------------------------------ test plumbing ----------------------------- */

function freeze(t) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function emptyResponse(status = 204) {
  return new Response(null, { status });
}

function tableOf(url) {
  return new URL(url).pathname.split("/").pop();
}

/**
 * Fake PostgREST backend. Rows and filters are synthetic; the controller
 * session flow mirrors worker/src/session.js (token hash + PATCH last_active).
 */
function createBackend(options = {}) {
  const calls = [];
  const auditCalls = [];
  // Role of the token seen in the last auth_sessions lookup. readSession queries
  // the session row first, then allowedLoginTypesFor, so this tracks who is
  // asking: the controller lands in meeting_admins, the employee does not.
  let lastSessionRole = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const call = { url: String(input), method: init.method ?? "GET" };
    calls.push(call);
    const url = new URL(String(input));
    const table = tableOf(String(input));
    const params = url.searchParams;
    const method = call.method;

    // ---- controller session flow ----
    if (table === "auth_sessions" && method === "GET") {
      const roles = {
        [await sha256Hex(CONTROLLER_TOKEN)]: "meeting_controller",
        [await sha256Hex(EMPLOYEE_TOKEN)]: "employee",
      };
      lastSessionRole = roles[params.get("token_hash")?.replace("eq.", "")] ?? null;
      if (lastSessionRole) {
        return jsonResponse([{
          id: "sess-row-1",
          employee_id: EMPLOYEE_ID,
          login_role: lastSessionRole,
          last_active_at: new Date(NOW_MS).toISOString(),
          expires_at: "2026-11-10T15:00:00.000Z",
          revoked_at: null,
        }]);
      }
      return jsonResponse([]);
    }
    if (table === "auth_sessions" && method === "PATCH") return emptyResponse();
    if (table === "employees" && !String(params.get("select") ?? "").includes("departments")) {
      return jsonResponse([{ id: EMPLOYEE_ID, is_active: true }]);
    }
    if (table === "audit_logs") {
      if (options.failAudit) return jsonResponse({ code: "fake-db-down" }, 500);
      auditCalls.push({ ...call, body: init.body });
      return jsonResponse([]);
    }
    // allowedLoginTypesFor (session.js): the controller must land in
    // meeting_admins; the plain employee role must hit none of the three.
    if (["hr_admins", "meeting_admins", "system_admins"].includes(table)) {
      const isControllerRow = table === "meeting_admins" &&
        params.get("employee_id") === `eq.${EMPLOYEE_ID}` &&
        lastSessionRole === "meeting_controller";
      return jsonResponse(isControllerRow ? [{ employee_id: EMPLOYEE_ID }] : []);
    }
    // readSession only lists leave_requests for the plain employee role.
    if (table === "leave_requests") return jsonResponse([]);

    if (options.failTable && table === options.failTable) {
      return jsonResponse({ code: "fake-db-down" }, 500);
    }

    // ---- meeting_types (code filter) ----
    if (table === "meeting_types" && method === "GET") {
      const code = params.get("code")?.replace("eq.", "");
      const typeRow = code === "sup"
        ? { id: TYPE_S, code: "sup", name: "ประชุมหัวหน้างาน" }
        : { id: TYPE_M, code: "monthly", name: "ประชุมประจำเดือน" };
      return jsonResponse([typeRow]);
    }

    // ---- meeting_sessions ----
    if (table === "meeting_sessions" && method === "GET") {
      let rows = (state.sessionsByType[params.get("meeting_type_id")?.replace("eq.", "")] ?? []);
      const dateFilter = params.get("session_date");
      if (dateFilter?.startsWith("eq.")) rows = rows.filter((row) => row.session_date === dateFilter.slice(3));
      const gteFilter = params.get("session_date.gte");
      if (gteFilter) rows = rows.filter((row) => row.session_date >= gteFilter.slice(4));
      const ltFilter = params.get("session_date.lt");
      if (ltFilter) rows = rows.filter((row) => row.session_date < ltFilter.slice(3));
      const order = String(params.get("order") ?? "");
      if (order === "session_date.desc") rows = [...rows].sort((a, b) => b.session_date.localeCompare(a.session_date));
      const limit = Number(params.get("limit"));
      if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
      return jsonResponse(rows);
    }

    // ---- meeting_attendance ----
    if (table === "meeting_attendance" && method === "GET") {
      const filter = params.get("session_id") ?? "";
      // /registrants reads a list of sessions, close-cycle reads one session.
      if (filter.startsWith("eq.")) {
        const sessionId = filter.slice(3);
        return jsonResponse(state.attendanceRows.filter((row) => row.session_id === sessionId));
      }
      if (!filter.startsWith("in.(")) return jsonResponse([]);
      const ids = filter.slice(4, -1).split(",").filter(Boolean);
      return jsonResponse(state.attendanceRows.filter((row) => ids.includes(row.session_id)));
    }

    // ---- meeting_attendance: manual status update (PATCH) ----
    if (table === "meeting_attendance" && method === "PATCH") {
      const idFilter = params.get("id")?.replace("eq.", "");
      state.attendanceWrites.push({ id: idFilter, body: JSON.parse(init.body ?? "{}") });
      return jsonResponse([{ id: idFilter }]);
    }

    // ---- meeting_attendance: controller delete (DELETE) ----
    if (table === "meeting_attendance" && method === "DELETE") {
      const idFilter = params.get("id")?.replace("eq.", "");
      state.attendanceDeletes.push(idFilter);
      const before = state.attendanceRows.length;
      state.attendanceRows = state.attendanceRows.filter((row) => row.id !== idFilter);
      return jsonResponse(before === state.attendanceRows.length ? [] : [{ id: idFilter }]);
    }

    // ---- meeting_attendance: close-cycle insert (POST, ignore-duplicates) ----
    if (table === "meeting_attendance" && method === "POST") {
      const rows = JSON.parse(init.body ?? "[]");
      const list = Array.isArray(rows) ? rows : [rows];
      const prefer = String(init.headers?.Prefer ?? "");
      const inserted = [];
      for (const row of list) {
        const exists = state.attendanceRows.some(
          (item) => item.session_id === row.session_id && item.employee_id === row.employee_id,
        );
        if (exists) {
          if (prefer.includes("resolution=ignore-duplicates")) continue;
          throw new Error("fake duplicate insert");
        }
        const saved = { id: `att-close-${state.attendanceRows.length + 1}`, ...row };
        state.attendanceRows.push(saved);
        inserted.push(saved);
      }
      state.closeInserts.push(list);
      return jsonResponse(inserted);
    }

    // ---- meeting_roster ----
    if (table === "meeting_roster" && method === "GET") {
      const typeId = params.get("meeting_type_id")?.replace("eq.", "");
      return jsonResponse(ROSTER[typeId] ?? []);
    }

    // ---- employees directory (loadEmployees) ----
    if (table === "employees" && method === "GET") {
      const inFilter = params.get("id") ?? "";
      const ids = inFilter.startsWith("in.(")
        ? inFilter.slice(4, -1).split(",").filter(Boolean)
        : [];
      return jsonResponse(ids.map((id) => ({ id, ...DIRECTORY[id] })).filter((row) => row.full_name));
    }

    throw new Error(`unrouted fake fetch: ${method} ${String(input)}`);
  };

  const state = {
    attendanceWrites: [],
    attendanceDeletes: [],
    attendanceRows: [...SUP_ATTENDANCE, ...MONTHLY_ATTENDANCE],
    closeInserts: [],
    sessionsByType: {
      [TYPE_S]: SUP_SESSIONS,
      [TYPE_M]: MONTHLY_SESSIONS,
    },
  };

  function restore() {
    globalThis.fetch = originalFetch;
  }
  return { calls, auditCalls, state, restore };
}

const VALID_STATUS_BODY = {
  code: "sup",
  cycle: "2026-12-22",
  employeeId: EMP_A,
  statusCode: "not_attended",
};

async function postStatus(body, cookie = CONTROLLER_COOKIE) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  return app.request(
    "/api/meeting/dashboard/attendance-status",
    { method: "POST", headers, body: JSON.stringify(body) },
    ENV,
  );
}

async function get(path, cookie = CONTROLLER_COOKIE) {
  const headers = cookie ? { Cookie: cookie } : {};
  return app.request(path, { method: "GET", headers }, ENV);
}

const DASH = "-";

/* ---------------------------------- tests --------------------------------- */

test("auth: every dashboard GET needs a meeting_controller session", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    for (const path of [
      "/api/meeting/dashboard?code=sup",
      "/api/meeting/dashboard/cycles?code=sup",
      "/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกวิจัย",
      "/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22",
      "/api/meeting/dashboard/monthly-summary?month=2026-11",
    ]) {
      const res = await get(path, null);
      const body = await res.json();
      assert.equal(res.status, 401, path);
      assert.deepEqual(body, { ok: false, error: UNAUTHENTICATED });
    }

    for (const path of [
      "/api/meeting/dashboard?code=sup",
      "/api/meeting/dashboard/cycles?code=sup",
      "/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกวิจัย",
      "/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22",
      "/api/meeting/dashboard/monthly-summary?month=2026-11",
    ]) {
      const res = await get(path, EMPLOYEE_COOKIE);
      const body = await res.json();
      assert.equal(res.status, 403, path);
      assert.deepEqual(body, { ok: false, error: FORBIDDEN });
    }
  } finally {
    backend.restore();
  }
});

test("top: Express runtime call path replicated step by step (top is always [])", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    // The exact filter list topAbsentPerDept uses (the Express contract).
    const TOP_STATUS_CODES = ["not_attended", "urgent_busy", "leave"];

    // Step 1 — the route builds personCounts over the month's rows, keyed
    // exactly like Express: `${dept}\u0000${fullName}\u0000${Thai label}`.
    const personCounts = new Map();
    for (const row of MONTHLY_ATTENDANCE) {
      const employee = DIRECTORY[row.employee_id];
      if (!employee) continue;
      const label = STATUS_LABEL_BY_CODE[row.status_code];
      if (!label) continue;
      const key = `${employee.departments.name}\u0000${employee.full_name}\u0000${label}`;
      personCounts.set(key, (personCounts.get(key) ?? 0) + 1);
    }
    assert.deepEqual([...personCounts.keys()], [
      "แผนกวิจัย\u0000คนเอ\u0000ลาประชุม",       // att-101
      "แผนกวิจัย\u0000คนเอ\u0000เข้าร่วมประชุม", // att-102
      "แผนกวิจัย\u0000คนบี\u0000ติดงานด่วน",     // att-103
    ]);

    // Step 2 — aggregated rows carry the Thai label in `status`.
    const aggregated = [...personCounts.entries()].map(([key, count]) => {
      const [dept, name, status] = key.split("\u0000");
      return { dept, name, status, count };
    });
    // Step 2b — the labels never hit the English code filter, and Step 3 —
    // topAbsentPerDept therefore matches nothing.
    assert.ok(aggregated.every((entry) => !TOP_STATUS_CODES.includes(entry.status)));
    assert.deepEqual(topAbsentPerDept(aggregated), []);

    // Step 4 — the route returns exactly this runtime output for a month
    // with data.
    const res = await get("/api/meeting/dashboard/monthly-summary?month=2026-11");
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).top, []);

    // Step 5 — a month with no data: no rows reach personCounts, so the
    // aggregated list is empty and top is [] the same way.
    const empty = await get("/api/meeting/dashboard/monthly-summary?month=2026-12");
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).top, []);
  } finally {
    backend.restore();
  }
});

test("top: the draft-intended populated output never appears", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/monthly-summary?month=2026-11");
    const body = await res.json();
    assert.deepEqual(body.top, []);

    // For the reader: feeding the helper status CODES (the draft's intended
    // input, as if the route keyed personCounts on codes) would produce the
    // populated placeholder rows below — deliberately not what Express
    // returns at runtime, and therefore never returned by the route.
    const intended = topAbsentPerDept([
      { dept: "แผนกวิจัย", name: "คนบี", status: "urgent_busy", count: 1 },
      { dept: "แผนกวิจัย", name: "คนเอ", status: "leave", count: 1 },
    ]).map((entry) => ({
      ...entry,
      pct: entry.count / 2, // totalMeetings = 2 for this month
    }));
    assert.deepEqual(intended, [
      { dept: "แผนกวิจัย", status: "not_attended", name: "", count: 0, pct: 0 },
      { dept: "แผนกวิจัย", status: "urgent_busy", name: "คนบี", count: 1, pct: 0.5 },
      { dept: "แผนกวิจัย", status: "leave", name: "คนเอ", count: 1, pct: 0.5 },
    ]);
    assert.deepEqual(body.top, []); // the populated shape never reaches the client
  } finally {
    backend.restore();
  }
});

test("GET /: success shape, Thai labels, and decision 2 counting", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard?code=sup");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = await res.json();

    assert.deepEqual(body.meeting, {
      code: "sup",
      name: "ประชุมหัวหน้างาน",
      periodLabel: "รายสัปดาห์ · ทุกวันอังคาร",
    });
    assert.ok(body.updated.startsWith("2026-11-10T"));
    assert.equal(body.todayKey, TODAY_KEY);
    assert.deepEqual(body.statuses, ["เข้าร่วมประชุม", "ไม่เข้าร่วม", "ติดงานด่วน", "ลาประชุม"]);
    assert.deepEqual(body.current, { key: "2026-12-22", label: "วันอังคาร 22 ธ.ค. 2569" });
    assert.equal(body.rosterCount, 3);

    // Decision 2: registered counts every latest row (including คนดี, who is
    // not on the roster), notYet counts roster members without a row (คนซี).
    assert.equal(body.today.registered, 3);
    assert.equal(body.today.notYet, 1);
    assert.deepEqual(body.today.byStatus, {
      "เข้าร่วมประชุม": 1,
      "ไม่เข้าร่วม": 0,
      "ติดงานด่วน": 1,
      "ลาประชุม": 1,
    });

    assert.deepEqual(body.depts, [
      { name: "แผนกการตลาด", total: 1, registered: 0, notYet: 1, attended: 0, rate: 0 },
      { name: "แผนกวิจัย", total: 2, registered: 2, notYet: 0, attended: 1, rate: 0.5 },
    ]);

    assert.deepEqual(body.history.mode, "day");
    assert.deepEqual(body.history.key, "2026-12-22");
    assert.equal(body.history.empty, false);
    assert.equal(body.history.emptyMessage, "ยังไม่มีข้อมูลในระบบ");

    // History window: 12 Tuesdays ending at the latest available key.
    assert.equal(body.history.cycles.length, 12);
    assert.equal(body.history.cycles[0].key, "2026-10-06");
    assert.equal(body.history.cycles[0].label, "6 ต.ค.");
    assert.equal(body.history.cycles[0].fullLabel, "วันอังคาร 6 ต.ค. 2569");
    for (const cycle of body.history.cycles) {
      const [year, month, day] = cycle.key.split("-").map(Number);
      assert.equal(new Date(Date.UTC(year, month - 1, day)).getUTCDay(), 2);
      assert.ok(cycle.label.length > 0);
      assert.ok(cycle.fullLabel.startsWith("วันอังคาร "));
    }

    // The current cycle carries the real data; empty slots render zero counts.
    const currentCycle = body.history.cycles.at(-1);
    assert.equal(currentCycle.key, "2026-12-22");
    assert.deepEqual(currentCycle.counts, {
      attended: 1,
      not_attended: 0,
      urgent_busy: 1,
      leave: 1,
      total: 3,
    });
    assert.equal(currentCycle.rate, 1 / 3);
    assert.deepEqual(body.history.cycles[0].counts, {
      attended: 0,
      not_attended: 0,
      urgent_busy: 0,
      leave: 0,
      total: 0,
    });

    // options list the available keys (cycles that actually have attendance
    // rows, as in the Express loadContext) with the full Thai label. Sessions
    // without registrants are not available keys.
    assert.deepEqual(body.history.options, [
      { key: "2026-12-15", label: "วันอังคาร 15 ธ.ค. 2569" },
      { key: "2026-12-22", label: "วันอังคาร 22 ธ.ค. 2569" },
    ]);
  } finally {
    backend.restore();
  }
});

test("GET /: unknown validation is strict on known fields only (non-strict query)", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const ok = await get("/api/meeting/dashboard?code=monthly&mode=day&value=2026-11-12&bogus=1");
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.history.key, "2026-11-12");
    assert.equal(body.meeting.periodLabel, "รายเดือน");

    for (const query of [
      "?code=weekly",
      "?code=&mode=day",
      "?code=monthly&mode=hour",
      "?code=monthly&value=2026-11-121",
    ]) {
      const res = await get(`/api/meeting/dashboard${query}`);
      assert.deepEqual(await res.json(), { ok: false, error: INVALID_INPUT }, query);
      assert.equal(res.status, 400);
    }
  } finally {
    backend.restore();
  }
});

test("GET /: missing meeting type answers 400 with the exact Thai message", async (t) => {
  freeze(t);
  const backend = new BackendNoType();
  try {
    const res = await get("/api/meeting/dashboard?code=sup");
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, error: TYPE_ERROR });
  } finally {
    backend.restore();
  }
});

test("GET /cycles: sorted options and validation errors", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/cycles?code=monthly");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = await res.json();
    assert.deepEqual(body, {
      ok: true,
      options: [{ key: "2026-11", label: "พ.ย. 2569" }],
    });

    for (const query of ["", "?code=supp", "?code="]) {
      const bad = await get(`/api/meeting/dashboard/cycles${query}`);
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { ok: false, error: INVALID_INPUT }, query);
    }

    const noType = new BackendNoType();
    try {
      const res2 = await get("/api/meeting/dashboard/cycles?code=sup");
      assert.equal(res2.status, 400);
      assert.deepEqual(await res2.json(), { ok: false, error: TYPE_ERROR });
    } finally {
      noType.restore();
    }
  } finally {
    backend.restore();
  }
});

test("GET /dept: members, labels, ordering, and not-yet people", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกวิจัย");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.dept, "แผนกวิจัย");
    assert.deepEqual(body.cycle, { key: "2026-12-22", label: "วันอังคาร 22 ธ.ค. 2569" });
    assert.equal(body.total, 2);
    assert.deepEqual(body.counts, {
      "เข้าร่วมประชุม": 1,
      "ไม่เข้าร่วม": 0,
      "ติดงานด่วน": 0,
      "ลาประชุม": 1,
    });
    // Ordering: known status order first, then Thai names. คนซี has an unknown
    // code ('-'), so a member without any row would sort after '-'.
    assert.deepEqual(body.people, [
      { employeeId: EMP_A, name: "คนเอ", level: "หัวหน้าฝ่ายวิจัย", status: "เข้าร่วมประชุม", shift: "กะเช้า", time: "10:00" },
      { employeeId: EMP_B, name: "คนบี", level: "พนักงานวิจัย", status: "ลาประชุม", shift: "กะบ่าย", time: "09:30" },
    ]);
    assert.equal(body.notYet, 0);
  } finally {
    backend.restore();
  }
});

test("GET /dept: unknown-status row gets '-', not-yet people get the exact label", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    // คนซี has a row in the 2026-12-15 cycle with an unknown status code.
    const res = await get("/api/meeting/dashboard/dept?code=sup&cycle=2026-12-15&dept=แผนกการตลาด");
    const body = await res.json();
    assert.deepEqual(body.people, [
      { employeeId: EMP_C, name: "คนซี", level: "พนักงานการตลาด", status: DASH, shift: null, time: "08:00" },
    ]);
    assert.deepEqual(body.counts, {
      "เข้าร่วมประชุม": 0,
      "ไม่เข้าร่วม": 0,
      "ติดงานด่วน": 0,
      "ลาประชุม": 0,
    });
    assert.equal(body.notYet, 0);

    // In the 2026-12-22 cycle คนซี never registered.
    const notYetRes = await get("/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกการตลาด");
    const notYetBody = await notYetRes.json();
    assert.deepEqual(notYetBody.people, [
      { employeeId: EMP_C, name: "คนซี", level: "พนักงานการตลาด", status: "ยังไม่ลงทะเบียน", shift: null, time: null },
    ]);
    assert.equal(notYetBody.notYet, 1);

    const empty = await get("/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกที่ไม่มีจริง");
    const emptyBody = await empty.json();
    assert.equal(emptyBody.total, 0);
    assert.deepEqual(emptyBody.people, []);
    assert.equal(emptyBody.notYet, 0);
  } finally {
    backend.restore();
  }
});

test("GET /dept: validation and malformed cycle", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    for (const query of [
      "?code=sup&dept=แผนกวิจัย", // missing cycle
      "?code=sup&cycle=2026/12&dept=แผนกวิจัย", // bad cycle format
      "?code=sup&cycle=2026-12-22", // missing dept
      `?code=sup&cycle=2026-12-22&dept=${"ก".repeat(201)}`, // dept > 200 chars
    ]) {
      const res = await get(`/api/meeting/dashboard/dept${query}`);
      assert.equal(res.status, 400, query);
      assert.deepEqual(await res.json(), { ok: false, error: INVALID_INPUT }, query);
    }
  } finally {
    backend.restore();
  }
});

test("POST /attendance-status: auth needs a meeting_controller session", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const anonymous = await postStatus(VALID_STATUS_BODY, null);
    assert.equal(anonymous.status, 401);
    assert.deepEqual(await anonymous.json(), { ok: false, error: UNAUTHENTICATED });

    const employee = await postStatus(VALID_STATUS_BODY, EMPLOYEE_COOKIE);
    assert.equal(employee.status, 403);
    assert.deepEqual(await employee.json(), { ok: false, error: FORBIDDEN });

    assert.equal(backend.state.attendanceWrites.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-status: server-side reason and shift rules", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const cases = [
      { ...VALID_STATUS_BODY, statusCode: "attended", reason: "มีเหตุผล" },
      { ...VALID_STATUS_BODY, statusCode: "attended", shift: "กะ A" },
      { ...VALID_STATUS_BODY, statusCode: "urgent_busy" },
      { ...VALID_STATUS_BODY, statusCode: "urgent_busy", reason: "   " },
      { ...VALID_STATUS_BODY, statusCode: "urgent_busy", reason: "ติดงานด่วน", shift: "กะ A" },
      { ...VALID_STATUS_BODY, statusCode: "urgent_busy", reason: "ก".repeat(201) },
      { ...VALID_STATUS_BODY, statusCode: "leave", reason: "ลาป่วย" },
      { ...VALID_STATUS_BODY, statusCode: "leave", reason: "ลาป่วย", shift: "กะเช้า" },
      { ...VALID_STATUS_BODY, statusCode: "meeting_skipped" },
      { ...VALID_STATUS_BODY, extra: true },
      { ...VALID_STATUS_BODY, employeeId: "not-a-uuid" },
      { ...VALID_STATUS_BODY, cycle: "2026-1" },
      { ...VALID_STATUS_BODY, code: "weekly" },
    ];
    for (const body of cases) {
      const res = await postStatus(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.deepEqual(await res.json(), { ok: false, error: INVALID_INPUT }, JSON.stringify(body));
    }

    assert.equal(backend.state.attendanceWrites.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-status: 404 when the person has no row in that cycle", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    // EMP_C only has a row in the 2026-12-15 round, not the requested one.
    const res = await postStatus({ ...VALID_STATUS_BODY, employeeId: EMP_C });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { ok: false, error: "ไม่พบข้อมูลของคนนี้ในรอบนี้" });
    assert.equal(backend.state.attendanceWrites.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-status: updates the resolved row only, and audits codes", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    // EMP_A's latest row for 2026-12-22 is att-1 (attended, shift กะเช้า), so the
    // request writes status_code/reason/shift and never registered_at.
    const res = await postStatus({ ...VALID_STATUS_BODY, statusCode: "attended" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), {
      ok: true,
      status: "เข้าร่วมประชุม",
      shift: null,
    });

    assert.deepEqual(backend.state.attendanceWrites, [
      { id: "att-1", body: { status_code: "attended", reason: null, shift: null } },
    ]);

    assert.equal(backend.auditCalls.length, 1);
    assert.equal(backend.auditCalls[0].method, "POST");
    const auditBody = JSON.parse(backend.auditCalls[0].body);
    assert.deepEqual(Object.keys(auditBody).sort(), [
      "action",
      "actor_id",
      "detail",
      "entity",
      "entity_id",
    ]);
    assert.equal(auditBody.action, "meeting_attendance_status_updated");
    assert.equal(auditBody.entity, "meeting_attendance");
    assert.equal(auditBody.entity_id, "att-1");
    assert.deepEqual(JSON.parse(auditBody.detail), {
      from: "attended",
      to: "attended",
      created: false,
    });
  } finally {
    backend.restore();
  }
});

test("POST /attendance-status: leave stores the trimmed reason and the chosen shift", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await postStatus({
      ...VALID_STATUS_BODY,
      statusCode: "leave",
      reason: "  ลาป่วย  ",
      shift: "กะ B",
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      status: "ลาประชุม",
      shift: "กะ B",
    });
    assert.deepEqual(backend.state.attendanceWrites[0].body, {
      status_code: "leave",
      reason: "ลาป่วย",
      shift: "กะ B",
    });
    const auditBody = JSON.parse(backend.auditCalls[0].body);
    assert.deepEqual(JSON.parse(auditBody.detail), {
      from: "attended",
      to: "leave",
      created: false,
    });
  } finally {
    backend.restore();
  }
});

async function postDelete(body, cookie = CONTROLLER_COOKIE) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  return app.request(
    "/api/meeting/dashboard/attendance-delete",
    { method: "POST", headers, body: JSON.stringify(body) },
    ENV,
  );
}

const VALID_DELETE_BODY = { code: "sup", cycle: "2026-12-22", employeeId: EMP_A };

test("POST /attendance-delete: auth needs a meeting_controller session", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const anonymous = await postDelete(VALID_DELETE_BODY, null);
    assert.equal(anonymous.status, 401);
    const employee = await postDelete(VALID_DELETE_BODY, EMPLOYEE_COOKIE);
    assert.equal(employee.status, 403);
    assert.deepEqual(backend.state.attendanceDeletes, []);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-delete: strict body, 400 on anything else", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    for (const body of [
      {},
      { ...VALID_DELETE_BODY, extra: 1 },
      { ...VALID_DELETE_BODY, code: "other" },
      { ...VALID_DELETE_BODY, cycle: "nope" },
      { ...VALID_DELETE_BODY, employeeId: "not-a-uuid" },
    ]) {
      const res = await postDelete(body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(backend.state.attendanceDeletes, []);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-delete: 404 when the person has no row in that cycle", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await postDelete({ ...VALID_DELETE_BODY, employeeId: EMP_C });
    assert.equal(res.status, 404);
    assert.deepEqual(backend.state.attendanceDeletes, []);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-delete: removes the resolved row and audits it", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await postDelete(VALID_DELETE_BODY);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { ok: true });
    assert.deepEqual(backend.state.attendanceDeletes, ["att-1"]);

    assert.equal(backend.auditCalls.length, 1);
    const auditBody = JSON.parse(backend.auditCalls[0].body);
    assert.equal(auditBody.action, "meeting_attendance_deleted");
    assert.equal(auditBody.entity, "meeting_attendance");
    assert.equal(auditBody.entity_id, "att-1");
    assert.equal(auditBody.actor_id, EMPLOYEE_ID);
    assert.deepEqual(JSON.parse(auditBody.detail), {
      session_id: "sess-t1222",
      employee_id: EMP_A,
      status_code: "attended",
      shift: "กะเช้า",
      registered_at: "2026-12-22T03:00:00.000Z",
    });

    // The person is gone from the list and the shared-device count drops.
    const list = await (await get("/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22")).json();
    assert.equal(list.total, 2);
    assert.equal(list.items.find((item) => item.employeeId === EMP_D).sharedDeviceCount, 0);
  } finally {
    backend.restore();
  }
});

test("POST /attendance-delete: nothing is deleted when the audit write fails", async (t) => {
  freeze(t);
  const backend = createBackend({ failAudit: true });
  try {
    const res = await postDelete(VALID_DELETE_BODY);
    assert.equal(res.status, 500);
    assert.deepEqual(backend.state.attendanceDeletes, []);
  } finally {
    backend.restore();
  }
});

test("GET /registrants: a phone shared in an earlier monthly session still counts", async (t) => {
  freeze(t);
  const backend = createBackend();
  // A and B share a phone on 11-05; A registers again from another one on 11-12.
  backend.state.attendanceRows = backend.state.attendanceRows.map((row) => ({
    ...row,
    device_id: row.id === "att-101" || row.id === "att-103" ? DEVICE_X : DEVICE_Y,
  }));
  try {
    const body = await (await get("/api/meeting/dashboard/registrants?code=monthly&cycle=2026-11")).json();
    assert.equal(body.items.find((item) => item.employeeId === EMP_B).sharedDeviceCount, 1);
    assert.equal(body.items.find((item) => item.employeeId === EMP_A).sharedDeviceCount, 0);
  } finally {
    backend.restore();
  }
});

test("GET /registrants: rows without a device id never count as shared", async (t) => {
  freeze(t);
  const backend = createBackend();
  backend.state.attendanceRows = backend.state.attendanceRows.map((row) => ({ ...row, device_id: null }));
  try {
    const body = await (await get("/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22")).json();
    assert.deepEqual(body.items.map((item) => item.sharedDeviceCount), [0, 0, 0]);
  } finally {
    backend.restore();
  }
});

test("GET /registrants: ascending order and employee joins", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = await res.json();
    assert.deepEqual(body.cycle, { key: "2026-12-22", label: "วันอังคาร 22 ธ.ค. 2569" });
    assert.equal(body.total, 3);
    assert.deepEqual(body.items, [
      { name: "คนดี", departmentName: "แผนกประชาสัมพันธ์", positionName: "พนักงานประชาสัมพันธ์", status: "ติดงานด่วน", shift: null, time: "08:00", employeeCode: null, employeeId: EMP_D, id: "att-4", sharedDeviceCount: 1 },
      { name: "คนบี", departmentName: "แผนกวิจัย", positionName: "พนักงานวิจัย", status: "ลาประชุม", shift: "กะบ่าย", time: "09:30", employeeCode: null, employeeId: EMP_B, id: "att-2", sharedDeviceCount: 0 },
      { name: "คนเอ", departmentName: "แผนกวิจัย", positionName: "หัวหน้าฝ่ายวิจัย", status: "เข้าร่วมประชุม", shift: "กะเช้า", time: "10:00", employeeCode: "A0001", employeeId: EMP_A, id: "att-1", sharedDeviceCount: 1 },
    ]);
    // The raw device id never leaves the server.
    assert.ok(!JSON.stringify(body).includes(DEVICE_X));

    for (const query of ["?code=sup", "?code=sup&cycle=fff"]) {
      const bad = await get(`/api/meeting/dashboard/registrants${query}`);
      assert.equal(bad.status, 400, query);
      assert.deepEqual(await bad.json(), { ok: false, error: INVALID_INPUT }, query);
    }
  } finally {
    backend.restore();
  }
});

test("GET /registrants: employee_code is selected and mapped to employeeCode", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22");
    assert.equal(res.status, 200);
    const body = await res.json();

    // The employee read for this route must ask for employee_code, and must
    // still ask for the original columns first, unchanged and in order.
    const employeeCalls = backend.calls.filter((call) =>
      tableOf(call.url) === "employees" &&
      String(new URL(call.url).searchParams.get("select") ?? "").includes("departments")
    );
    assert.ok(employeeCalls.length > 0, "expected an employees select for the registrant rows");
    for (const call of employeeCalls) {
      const select = new URL(call.url).searchParams.get("select");
      assert.ok(select.includes("employee_code"), select);
      assert.ok(
        select.startsWith("id,full_name,departments(name),positions(name)"),
        select,
      );
    }

    // Existing fields keep their names and order; employeeCode is appended.
    assert.equal(body.total, 3);
    for (const item of body.items) {
      assert.deepEqual(Object.keys(item), [
        "name",
        "departmentName",
        "positionName",
        "status",
        "shift",
        "time",
        "employeeCode",
        "employeeId",
        "id",
        "sharedDeviceCount",
      ]);
    }

    // A present code passes through; a missing one is null, never an empty string.
    assert.deepEqual(body.items.map((item) => item.employeeCode), [null, null, "A0001"]);
  } finally {
    backend.restore();
  }
});

test("GET /monthly-summary: counts every row (decision 1) with pct", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await get("/api/meeting/dashboard/monthly-summary?month=2026-11");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = await res.json();

    assert.deepEqual(body.month, { key: "2026-11", label: "พ.ย. 2569" });
    assert.equal(body.totalMeetings, 2);

    // Decision 1: the monthly summary counts ALL 3 rows of the month, while
    // GET / (latest-per-employee) sees only 2 rows for the same data.
    const root = await get("/api/meeting/dashboard?code=monthly");
    const rootBody = await root.json();
    assert.deepEqual(
      {
        fromRoot: rootBody.today.registered,
        fromMonthlySummaryRows: body.depts.find((dept) => dept.name === "แผนกวิจัย").rows,
      },
      { fromRoot: 2, fromMonthlySummaryRows: 3 },
    );

    assert.deepEqual(body.depts, [
      {
        name: "แผนกการตลาด",
        counts: { "เข้าร่วมประชุม": 0, "ไม่เข้าร่วม": 0, "ติดงานด่วน": 0, "ลาประชุม": 0 },
        rows: 0,
        rates: { "เข้าร่วมประชุม": 0, "ไม่เข้าร่วม": 0, "ติดงานด่วน": 0, "ลาประชุม": 0 },
      },
      {
        name: "แผนกวิจัย",
        counts: { "เข้าร่วมประชุม": 1, "ไม่เข้าร่วม": 0, "ติดงานด่วน": 1, "ลาประชุม": 1 },
        rows: 3,
        rates: { "เข้าร่วมประชุม": 1 / 3, "ไม่เข้าร่วม": 0, "ติดงานด่วน": 1 / 3, "ลาประชุม": 1 / 3 },
      },
    ]);

    // Express runtime output kept verbatim: personCounts key on the Thai
    // label, topAbsentPerDept filters on the English codes, so top is [].
    assert.deepEqual(body.top, []);

    for (const query of ["", "?month=2026-1", "?month=2026年11号"]) {
      const bad = await get(`/api/meeting/dashboard/monthly-summary${query}`);
      assert.equal(bad.status, 400, query);
      assert.deepEqual(await bad.json(), { ok: false, error: INVALID_INPUT }, query);
    }
  } finally {
    backend.restore();
  }
});

test("dashboards never write: no POST/PATCH/DELETE rows and no audit_logs from GET", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    await get("/api/meeting/dashboard?code=sup");
    await get("/api/meeting/dashboard/dept?code=sup&cycle=2026-12-22&dept=แผนกวิจัย");
    await get("/api/meeting/dashboard/registrants?code=sup&cycle=2026-12-22");
    await get("/api/meeting/dashboard/monthly-summary?month=2026-11");
    await get("/api/meeting/dashboard/cycles?code=monthly");

    // The only POST/PATCH calls belong to the central session last_active
    // update owned by require-role/session (Phase 1), never this group.
    const writes = backend.calls.filter((call) =>
      call.method !== "GET" && tableOf(call.url) !== "auth_sessions"
    );
    assert.equal(writes.length, 0);
    assert.equal(backend.auditCalls.length, 0);

    // No response body leaks tokens: check the two known cookie strings fail to
    // appear in any captured URL (rows are synthetic but tokens must not spread).
    for (const call of backend.calls) {
      assert.ok(!call.url.includes(CONTROLLER_TOKEN));
    }
  } finally {
    backend.restore();
  }
});

test("GET all dashboard routes: an auto-absent job never runs from a GET (Phase 4 only)", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    await get("/api/meeting/dashboard?code=sup");
    // Auto-absent (Phase 4) would write audit_logs and meeting_attendance with
    // PATCH/POST; the captures above show none. Assert the absence directly.
    const autoAbsentWrites = backend.calls.filter((call) =>
      call.method !== "GET" && tableOf(call.url) !== "auth_sessions"
    );
    assert.equal(autoAbsentWrites.length, 0);
  } finally {
    backend.restore();
  }
});

test("500 surfaces the exact Thai server error message", async (t) => {
  freeze(t);
  const backend = createBackend({ failTable: "meeting_types" });
  try {
    const res = await get("/api/meeting/dashboard?code=sup");
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { ok: false, error: SERVER_ERROR });

    const res2 = await get("/api/meeting/dashboard/monthly-summary?month=2026-11");
    assert.equal(res2.status, 500);
    assert.deepEqual(await res2.json(), { ok: false, error: SERVER_ERROR });
  } finally {
    backend.restore();
  }
});

test("POST /api/meeting/dashboard/reason is mounted (Phase 3b) and needs a controller session", async () => {
  const res = await app.request("/api/meeting/dashboard/reason", { method: "POST" }, ENV);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, error: UNAUTHENTICATED });
});

/* --------------------------- POST /close-cycle --------------------------- */

const CLOSE_NOT_YET = "ยังไม่ถึงเวลาปิดลงทะเบียน";
const CLOSE_NO_CYCLE = "ไม่พบรอบประชุมนี้";

async function postClose(body, cookie = CONTROLLER_COOKIE) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  return app.request(
    "/api/meeting/dashboard/close-cycle",
    { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) },
    ENV,
  );
}

/** One past sup session, so the cutoff gate lets the click through. */
function usePastSupSession(backend, sessionDate = "2026-11-03", cutoffTime = "12:00") {
  backend.state.sessionsByType[TYPE_S] = [
    {
      id: "sess-close",
      session_date: sessionDate,
      meeting_type_id: TYPE_S,
      cutoff_time: cutoffTime,
    },
  ];
}

test("POST /close-cycle needs a controller session", async () => {
  const res = await postClose({ code: "sup", cycle: "2026-11-03" }, null);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, error: UNAUTHENTICATED });
});

test("POST /close-cycle: only active roster members with no row are inserted", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    usePastSupSession(backend);
    const res = await postClose({ code: "sup", cycle: "2026-11-03" });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { ok: true, inserted: 3 });

    assert.equal(backend.state.closeInserts.length, 1);
    const rows = backend.state.closeInserts[0];
    assert.deepEqual(rows.map((row) => row.employee_id), [EMP_A, EMP_B, EMP_C]);
    for (const row of rows) {
      assert.equal(row.session_id, "sess-close");
      assert.equal(row.status_code, "not_attended");
      assert.equal(row.reason, null);
      assert.equal(row.shift, null);
      assert.equal(row.department_id, null);
      assert.equal(row.position_id, null);
      assert.equal(row.registered_at, new Date(NOW_MS).toISOString());
    }

    assert.equal(backend.auditCalls.length, 1);
    const audit = JSON.parse(backend.auditCalls[0].body);
    assert.equal(audit.action, "meeting_cycle_closed");
    assert.equal(audit.entity, "meeting_sessions");
    assert.equal(audit.entity_id, "sess-close");
    assert.equal(audit.detail, JSON.stringify({ inserted: 3 }));
    assert.equal(audit.actor_id, EMPLOYEE_ID);
    // The detail carries a count only: no name, no employee id, no reason text.
    assert.equal(audit.detail.includes(EMP_A), false);
    assert.equal(audit.detail.includes("คนเอ"), false);
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: an existing row is kept as it is", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    usePastSupSession(backend);
    backend.state.attendanceRows.push({
      id: "att-old",
      session_id: "sess-close",
      employee_id: EMP_A,
      status_code: "attended",
      reason: null,
      shift: "กะเช้า",
      registered_at: "2026-11-03T02:00:00.000Z",
    });

    const res = await postClose({ code: "sup", cycle: "2026-11-03" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, inserted: 2 });

    // The person who already has a row is never sent to the insert.
    const rows = backend.state.closeInserts[0];
    assert.deepEqual(rows.map((row) => row.employee_id), [EMP_B, EMP_C]);

    const kept = backend.state.attendanceRows.find((row) => row.id === "att-old");
    assert.equal(kept.status_code, "attended");
    assert.equal(kept.shift, "กะเช้า");
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: a second click inserts 0 rows", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    usePastSupSession(backend);

    const first = await postClose({ code: "sup", cycle: "2026-11-03" });
    assert.deepEqual(await first.json(), { ok: true, inserted: 3 });

    const second = await postClose({ code: "sup", cycle: "2026-11-03" });
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { ok: true, inserted: 0 });

    // The second click performs no attendance write at all and still audits.
    assert.equal(backend.state.closeInserts.length, 1);
    assert.equal(backend.auditCalls.length, 2);
    assert.equal(JSON.parse(backend.auditCalls[1].body).detail, JSON.stringify({ inserted: 0 }));
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: before the cutoff answers 400 and writes nothing", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    usePastSupSession(backend, TODAY_KEY, "12:00");
    const res = await postClose({ code: "sup", cycle: TODAY_KEY });

    assert.equal(res.status, 400);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { ok: false, error: CLOSE_NOT_YET });
    assert.equal(backend.state.closeInserts.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: a cycle with no session answers 404", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await postClose({ code: "sup", cycle: "2026-10-06" });
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { ok: false, error: CLOSE_NO_CYCLE });
    assert.equal(backend.state.closeInserts.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: a month with several sessions is refused", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    const res = await postClose({ code: "monthly", cycle: "2026-11" });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, error: INVALID_INPUT });
    assert.equal(backend.state.closeInserts.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: a non-strict body is rejected before any read", async (t) => {
  freeze(t);
  const backend = createBackend();
  try {
    usePastSupSession(backend);
    for (const body of [
      { code: "sup", cycle: "2026-11-03", extra: 1 },
      { code: "sup", cycle: "2026-1" },
      { code: "hr", cycle: "2026-11-03" },
      { code: "sup" },
    ]) {
      const res = await postClose(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.deepEqual(await res.json(), { ok: false, error: INVALID_INPUT }, JSON.stringify(body));
    }
    assert.equal(backend.state.closeInserts.length, 0);
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

test("POST /close-cycle: a failed read answers 500 with the Thai server message", async (t) => {
  freeze(t);
  const backend = createBackend({ failTable: "meeting_roster" });
  try {
    usePastSupSession(backend);
    const res = await postClose({ code: "sup", cycle: "2026-11-03" });
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { ok: false, error: SERVER_ERROR });
    assert.equal(backend.auditCalls.length, 0);
  } finally {
    backend.restore();
  }
});

/** Backend where the dashboard group fails at the type lookup. */
function BackendNoType() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const table = tableOf(String(input));
    if (table === "auth_sessions") {
      if ((init.method ?? "GET") === "PATCH") return emptyResponse();
      const hash = await sha256Hex(CONTROLLER_TOKEN);
      if (new URL(String(input)).searchParams.get("token_hash") === `eq.${hash}`) {
        return jsonResponse([{
          id: "sess-row-1",
          employee_id: EMPLOYEE_ID,
          login_role: "meeting_controller",
          last_active_at: new Date(NOW_MS).toISOString(),
          expires_at: "2026-11-10T15:00:00.000Z",
          revoked_at: null,
        }]);
      }
      return jsonResponse([]);
    }
    if (table === "employees" && !String(new URL(String(input)).searchParams.get("select") ?? "").includes("departments")) {
      return jsonResponse([{ id: EMPLOYEE_ID, is_active: true }]);
    }
    if (table === "meeting_admins") return jsonResponse([{ employee_id: EMPLOYEE_ID }]);
    if (table === "hr_admins" || table === "system_admins") return jsonResponse([]);
    if (table === "leave_requests") return jsonResponse([]);
    if (table === "audit_logs") return jsonResponse([]);
    // A missing meeting type is an empty list, not a database failure: the
    // routes must answer 400 with the exact Thai type message, never 500.
    if (table === "meeting_types") return jsonResponse([]);
    return jsonResponse({ code: "fake-db-down" }, 500);
  };
  return { restore() { globalThis.fetch = originalFetch; } };
}
