// GET /api/hr/employees/export — the Excel file behind the HR index page.
//
// The file always carries the three fixed columns; the caller may add the
// optional ones. The tests read the workbook back with the Worker's own parser,
// so the assertion is about what a person opens in Excel, not about the route's
// internal rows.
import test from "node:test";
import { sessionContextFromTables } from "./helpers/session-context.js";
import assert from "node:assert/strict";

import app from "../src/app.js";
import { parseXlsx } from "../src/import/xlsx.js";
import { sha256Hex } from "../src/crypto.js";

const HR_TOKEN = "t".repeat(43);
const EMPLOYEE_TOKEN = "e".repeat(43);
const NOT_HR_TOKEN = "x".repeat(43);
const HR_ID = "44444444-4444-4444-8444-444444444444";
const NOT_HR_ID = "99999999-9999-4999-8999-999999999999";
const EMPLOYEE_ID = "55555555-5555-4555-8555-555555555555";

const ENV = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
  NATIONAL_ID_PEPPER: "fake-national-pepper",
  NATIONAL_ID_ENC_KEY: "fake-encryption-key",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function emptyResponse(status = 204) {
  return new Response(null, { status });
}

function makeLimiter({ success = true } = {}) {
  return {
    idFromName(key) {
      return `id:${key}`;
    },
    get() {
      return {
        async fetch() {
          return Response.json({ success });
        },
      };
    },
  };
}

function searchNeedle(params) {
  const or = params.get("or");
  if (!or) return null;
  const first = or.replace(/^\(|\)$/g, "").split(",")[0];
  const [, , ...rest] = first.split(".");
  return rest.join(".").replace(/^%|%$/g, "").toLowerCase();
}

/** Applies the filters the route sends, the way PostgREST would. */
function matches(params, row) {
  for (const [key, value] of params.entries()) {
    if (["select", "order", "limit", "or"].includes(key)) continue;
    if (value === "is.null") {
      if (row[key] !== null && row[key] !== undefined) return false;
      continue;
    }
    if (value.startsWith("eq.")) {
      if (String(row[key]) !== value.slice(3)) return false;
      continue;
    }
    if (value.startsWith("gt.")) {
      if (!(String(row[key] ?? "") > value.slice(3))) return false;
      continue;
    }
    if (value.startsWith("in.(")) {
      const list = value.slice(4, -1).split(",");
      if (!list.includes(String(row[key]))) return false;
    }
  }
  return true;
}

function matchesSearch(params, row) {
  const needle = searchNeedle(params);
  if (needle === null) return true;
  const name = String(row.full_name ?? "").toLowerCase();
  const code = String(row.employee_code ?? "").toLowerCase();
  return name.includes(needle) || code.includes(needle);
}

function installFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const call = { url: String(input), init, method: init.method ?? "GET" };
    calls.push(call);
    return handler(call);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

const PEOPLE = [
  {
    id: "66666666-6666-4666-8666-666666666666",
    employee_code: "ABC-00102",
    name_prefix: "นาง",
    full_name: "สมหญิง ทดสอบ",
    email: "somying@example.com",
    phone: "0812345678",
    is_active: false,
    created_at: "2026-02-03T04:05:06+00:00",
    departments: { name: "ฝ่ายขาย" },
    positions: { name: "เจ้าหน้าที่ขาย" },
  },
  {
    id: "77777777-7777-4777-8777-777777777777",
    employee_code: "ABC-00101",
    name_prefix: "นาย",
    full_name: "สมชาย ทดสอบ",
    email: null,
    phone: null,
    is_active: true,
    created_at: "2026-01-02T00:00:00+00:00",
    departments: { name: "ฝ่ายบุคคล" },
    positions: null,
  },
  {
    id: "88888888-8888-4888-8888-888888888888",
    employee_code: "ABC-00103",
    name_prefix: null,
    full_name: "นาย สมศักดิ์ ทดสอบ",
    email: "somsak@example.com",
    phone: null,
    is_active: true,
    created_at: null,
    departments: null,
    positions: null,
  },
];

const SESSION_EMPLOYEES = [
  { id: HR_ID, employee_code: "HR001", name_prefix: null, full_name: "เจ้าหน้าที่ ระบบ", is_active: true, departments: null },
  { id: NOT_HR_ID, employee_code: "EMP-99999", name_prefix: null, full_name: "พนักงาน ระบบ", is_active: true, departments: null },
  { id: EMPLOYEE_ID, employee_code: "EMP-00001", name_prefix: null, full_name: "พนักงาน ระบบสอง", is_active: true, departments: null },
];

async function createFake(options = {}) {
  const now = new Date();
  const session = (token, employeeId, role, id) => ({
    id,
    token_hash: null,
    employee_id: employeeId,
    login_role: role,
    revoked_at: null,
    last_active_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString(),
  });

  const hrSession = session(HR_TOKEN, HR_ID, "hr", "session-hr");
  hrSession.token_hash = await sha256Hex(HR_TOKEN);
  const employeeSession = session(EMPLOYEE_TOKEN, EMPLOYEE_ID, "employee", "session-emp");
  employeeSession.token_hash = await sha256Hex(EMPLOYEE_TOKEN);
  const notHrSession = session(NOT_HR_TOKEN, NOT_HR_ID, "hr", "session-not-hr");
  notHrSession.token_hash = await sha256Hex(NOT_HR_TOKEN);

  const state = {
    // The export data only: the three session owners are real employee rows in
    // the same table, so they are served only to the session guard's id lookup.
    employees: [...(options.employees ?? PEOPLE)],
    sessions: SESSION_EMPLOYEES,
    hrAdmins: options.hrAdmins ?? [{ employee_id: HR_ID }],
    audits: [],
  };

  const sessions = [hrSession, employeeSession, notHrSession];

  const fake = installFetch(({ url, method, init }) => {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    const table = parsed.pathname.split("/").pop();

    if (method === "GET") {
      if (table === "auth_sessions") {
        const rows = sessions.filter((row) => matches(params, row));
        return jsonResponse(
          rows.map((row) =>
            sessionContextFromTables(row, {
              employees: state.sessions,
              hr_admins: state.hrAdmins,
            })
          )
        );
      }
      if (table === "hr_admins") {
        return jsonResponse(state.hrAdmins.filter((row) => matches(params, row)));
      }
      if (table === "employees") {
        const limit = Number(params.get("limit"));
        const source = String(params.get("id") ?? "").startsWith("eq.")
          ? [...state.employees, ...state.sessions]
          : state.employees;
        const rows = source
          .filter((row) => matches(params, row))
          .filter((row) => matchesSearch(params, row))
          .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        return jsonResponse(Number.isFinite(limit) ? rows.slice(0, limit) : rows);
      }
      return jsonResponse([]);
    }

    if (method === "POST") {
      if (table === "audit_logs") {
        state.audits.push(JSON.parse(init.body));
      }
      return emptyResponse(201);
    }
    return emptyResponse(201);
  });

  fake.state = state;
  return fake;
}

function employeeCalls(fake) {
  return fake.calls.filter(
    (call) => call.url.includes("/rest/v1/employees") && new URL(call.url).searchParams.has("order")
  );
}

function makeEnv(overrides = {}) {
  return {
    ...ENV,
    RL_CONTEXT_IP: makeLimiter(),
    RL_SUBMIT_IP: makeLimiter(),
    RL_SUBMIT_TOKEN: makeLimiter(),
    ...overrides,
  };
}

function request(input, init = {}, env = makeEnv()) {
  return app.request(input, init, env);
}

const EXPORT_URL = "https://fake.local/api/hr/employees/export";
const HR_COOKIE = { Cookie: `hr_session=${HR_TOKEN}` };

async function sheetOf(response) {
  return parseXlsx(new Uint8Array(await response.arrayBuffer()));
}

test("the file always carries employee code, name and department", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(EXPORT_URL, { headers: HR_COOKIE });
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("Content-Type"),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(
    response.headers.get("Content-Disposition") ?? "",
    /attachment; filename="employees-export-\d{4}-\d{2}-\d{2}\.xlsx"/
  );
  assert.equal(response.headers.get("X-Export-Count"), "3");
  assert.equal(response.headers.get("X-Export-Truncated"), "0");

  const rows = await sheetOf(response);
  assert.deepEqual(rows[0], ["รหัสพนักงาน", "ชื่อ-นามสกุล", "แผนก"]);
  // Sorted by employee code, prefix printed once.
  assert.deepEqual(rows[1], ["ABC-00101", "นาย สมชาย ทดสอบ", "ฝ่ายบุคคล"]);
  assert.deepEqual(rows[2], ["ABC-00102", "นาง สมหญิง ทดสอบ", "ฝ่ายขาย"]);
  assert.deepEqual(rows[3], ["ABC-00103", "นาย สมศักดิ์ ทดสอบ", ""]);
});

test("optional columns are added in the Worker's order, never the caller's", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(`${EXPORT_URL}?columns=email,position`, { headers: HR_COOKIE });
  assert.equal(response.status, 200);

  const rows = await sheetOf(response);
  assert.deepEqual(rows[0], ["รหัสพนักงาน", "ชื่อ-นามสกุล", "แผนก", "ตำแหน่ง", "อีเมล"]);
  assert.deepEqual(rows[1], ["ABC-00101", "นาย สมชาย ทดสอบ", "ฝ่ายบุคคล", "", ""]);
  assert.deepEqual(rows[2], ["ABC-00102", "นาง สมหญิง ทดสอบ", "ฝ่ายขาย", "เจ้าหน้าที่ขาย", "somying@example.com"]);
});

test("the status and joined columns read as text a spreadsheet can filter", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(`${EXPORT_URL}?columns=status,joined`, { headers: HR_COOKIE });
  const rows = await sheetOf(response);

  assert.deepEqual(rows[0], ["รหัสพนักงาน", "ชื่อ-นามสกุล", "แผนก", "สถานะ", "วันที่บันทึกในระบบ"]);
  assert.deepEqual(rows[1], ["ABC-00101", "นาย สมชาย ทดสอบ", "ฝ่ายบุคคล", "ใช้งานอยู่", "02/01/2026"]);
  assert.deepEqual(rows[2], ["ABC-00102", "นาง สมหญิง ทดสอบ", "ฝ่ายขาย", "ปิดการใช้งาน", "03/02/2026"]);
  assert.deepEqual(rows[3][4], "");
});

test("a column key outside the allowlist is refused before any employee read", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  for (const key of ["nationalId", "salary", "position,nope"]) {
    const response = await request(`${EXPORT_URL}?columns=${encodeURIComponent(key)}`, {
      headers: HR_COOKIE,
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.ok, false);
  }

  assert.equal(employeeCalls(fake).length, 0);
});

test("the export follows the search the page sent", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(`${EXPORT_URL}?q=${encodeURIComponent("สมชาย")}`, {
    headers: HR_COOKIE,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Export-Count"), "1");

  const rows = await sheetOf(response);
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0], "ABC-00101");
});

test("a one-character search is refused like the list is", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(`${EXPORT_URL}?q=A`, { headers: HR_COOKIE });
  assert.equal(response.status, 400);
  assert.equal(employeeCalls(fake).length, 0);
});

test("other roles, anonymous callers and a removed hr admin get no file", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const asEmployee = await request(EXPORT_URL, {
    headers: { Cookie: `hr_session=${EMPLOYEE_TOKEN}` },
  });
  assert.equal(asEmployee.status, 403);

  const anonymous = await request(EXPORT_URL);
  assert.equal(anonymous.status, 401);

  assert.equal(employeeCalls(fake).length, 0);

  const removed = await createFake({ hrAdmins: [] });
  t.after(() => removed.restore());
  const denied = await request(EXPORT_URL, { headers: HR_COOKIE });
  assert.equal([401, 403].includes(denied.status), true);
  assert.equal(employeeCalls(removed).length, 0);
});

test("a burst of exports answers 429 before any employee read", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(EXPORT_URL, { headers: HR_COOKIE }, makeEnv({
    RL_CONTEXT_IP: makeLimiter({ success: false }),
  }));

  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.match(body.message, /บ่อยเกินไป/);

  // The limit runs after the role guard and before the query: no row was read,
  // and nothing was audited.
  assert.equal(employeeCalls(fake).length, 0);
  assert.equal(fake.state.audits.length, 0);
});

test("the export is audited with columns and count, never a person", async (t) => {
  const fake = await createFake();
  t.after(() => fake.restore());

  const response = await request(`${EXPORT_URL}?columns=email&q=ABC`, { headers: HR_COOKIE });
  assert.equal(response.status, 200);

  assert.equal(fake.state.audits.length, 1);
  const audit = fake.state.audits[0];
  assert.equal(audit.action, "employees_exported");
  assert.equal(audit.entity, "employee_export");
  assert.equal(audit.actor_id, HR_ID);

  const detail = JSON.parse(audit.detail);
  assert.deepEqual(detail, { columns: ["email"], count: 3, truncated: false });

  const written = JSON.stringify(audit);
  assert.equal(written.includes("สมชาย"), false);
  assert.equal(written.includes("example.com"), false);
  assert.equal(written.includes("0812345678"), false);
});

test("rows past the page size are still all in the file", async (t) => {
  // 1,500 people: one capped request cannot hold them, so the export pages.
  const people = [];
  for (let index = 0; index < 1500; index += 1) {
    people.push({
      id: `90000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      employee_code: `BULK-${String(index).padStart(5, "0")}`,
      name_prefix: null,
      full_name: `พนักงาน ทดสอบ ${index}`,
      is_active: true,
      departments: null,
      positions: null,
    });
  }
  const fake = await createFake({ employees: people });
  t.after(() => fake.restore());

  const response = await request(EXPORT_URL, { headers: HR_COOKIE });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Export-Count"), "1500");
  assert.equal(response.headers.get("X-Export-Truncated"), "0");
  assert.equal(employeeCalls(fake).length, 2);
});

test("the cap is reported instead of dropping people silently", async (t) => {
  const people = [];
  for (let index = 0; index < 5001; index += 1) {
    people.push({
      id: `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      employee_code: `CAP-${String(index).padStart(5, "0")}`,
      name_prefix: null,
      full_name: `พนักงาน เพดาน ${index}`,
      is_active: true,
      departments: null,
      positions: null,
    });
  }
  const fake = await createFake({ employees: people });
  t.after(() => fake.restore());

  const response = await request(EXPORT_URL, { headers: HR_COOKIE });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Export-Count"), "5000");
  assert.equal(response.headers.get("X-Export-Truncated"), "1");
});
