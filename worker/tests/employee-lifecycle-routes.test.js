// HR adds one new hire (POST /api/hr/directory/employees) with the import's
// rules, and resigns someone through the existing PATCH: refused when it would
// lock the organisation out or leave people without an approver, otherwise the
// person is switched off, the erasure clock starts, sessions are revoked and
// their approver rows are switched off. Reactivating cancels the clock.

import test from "node:test";
import assert from "node:assert/strict";

import app from "../src/app.js";
import { sha256Hex } from "../src/crypto.js";
import { nationalIdHash } from "../src/national-id.js";
import { DEACTIVATION_MESSAGES, deactivationBlocker } from "../src/employee-lifecycle.js";
import { createDb } from "../src/db.js";
import { createPostgrestFake } from "./helpers/postgrest-fake.js";

const HR_TOKEN = "h".repeat(43);
const HR2_TOKEN = "k".repeat(43);
const EMPLOYEE_TOKEN = "e".repeat(43);
const CONTROLLER_TOKEN = "c".repeat(43);
const REVOKED_HR_TOKEN = "r".repeat(43);

const HR_ID = "44444444-4444-4444-8444-444444444444";
const HR2_ID = "45454545-4545-4545-8545-454545454545";
const EMPLOYEE_ID = "66666666-6666-4666-8666-666666666666";
const CONTROLLER_ID = "55555555-5555-4555-8555-555555555555";
const REVOKED_HR_ID = "56565656-5656-4656-8656-565656565656";
const TARGET_ID = "88888888-8888-4888-8888-888888888888";
const COLLEAGUE_ID = "99999999-9999-4999-8999-999999999999";
const OTHER_APPROVER_ID = "77777777-7777-4777-8777-777777777777";

const DEPT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEPT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEPT_OFF = "abababab-abab-4bab-8bab-abababababab";
const POS_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const ENV = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
  NATIONAL_ID_PEPPER: "test-national-id-pepper",
  NATIONAL_ID_ENC_KEY: "test-national-id-encryption-key",
};

// Valid Thai IDs (check digit right) and one with a wrong check digit.
const NEW_ID = "1103700001239";
const TAKEN_ID = "1234567890121";
const BAD_CHECK_ID = "1103700001234";

const BASE = "https://fake.local/api/hr/directory";

function limiter(allowed = true) {
  return {
    idFromName: (key) => `id:${key}`,
    get: () => ({ fetch: async () => Response.json({ success: allowed }) }),
  };
}

function makeEnv(overrides = {}) {
  return {
    ...ENV,
    RL_CONTEXT_IP: limiter(),
    RL_SUBMIT_IP: limiter(),
    RL_SUBMIT_TOKEN: limiter(),
    ...overrides,
  };
}

function cookie(token) {
  return { Cookie: `hr_session=${token}` };
}

async function sessionRow(token, employeeId, role, id) {
  const now = Date.now();
  return {
    id,
    token_hash: await sha256Hex(token),
    employee_id: employeeId,
    login_role: role,
    revoked_at: null,
    last_active_at: new Date(now).toISOString(),
    expires_at: new Date(now + 6 * 60 * 60 * 1000).toISOString(),
  };
}

async function baseTables(extra = {}) {
  return {
    auth_sessions: [
      await sessionRow(HR_TOKEN, HR_ID, "hr", "s-hr"),
      await sessionRow(HR2_TOKEN, HR2_ID, "hr", "s-hr2"),
      await sessionRow(EMPLOYEE_TOKEN, EMPLOYEE_ID, "employee", "s-emp"),
      await sessionRow(CONTROLLER_TOKEN, CONTROLLER_ID, "meeting_controller", "s-mc"),
      await sessionRow(REVOKED_HR_TOKEN, REVOKED_HR_ID, "hr", "s-revoked"),
      // Two live sessions and one already revoked for the person who resigns.
      { ...(await sessionRow("t1".repeat(22), TARGET_ID, "employee", "s-t1")) },
      { ...(await sessionRow("t2".repeat(22), TARGET_ID, "employee", "s-t2")) },
      {
        ...(await sessionRow("t3".repeat(22), TARGET_ID, "employee", "s-t3")),
        revoked_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    employees: [
      { id: HR_ID, employee_code: "HRS-00001", full_name: "เจ้าหน้าที่ บุคคล", is_active: true, department_id: DEPT_A },
      { id: HR2_ID, employee_code: "HRS-00002", full_name: "เจ้าหน้าที่ สอง", is_active: true, department_id: DEPT_A },
      { id: EMPLOYEE_ID, employee_code: "EMP-00001", full_name: "พนักงาน ทั่วไป", is_active: true, department_id: DEPT_B },
      { id: CONTROLLER_ID, employee_code: "MTG-00001", full_name: "ผู้คุม ประชุม", is_active: true, department_id: DEPT_B },
      { id: REVOKED_HR_ID, employee_code: "HRS-00009", full_name: "อดีต เจ้าหน้าที่", is_active: true, department_id: DEPT_A },
      {
        id: TARGET_ID,
        employee_code: "ABC-00101",
        name_prefix: "นาย",
        full_name: "นาย สมชาย ทดสอบ",
        email: "somchai@example.test",
        phone: "0811111111",
        is_active: true,
        deactivated_at: null,
        department_id: DEPT_B,
        position_id: POS_A,
      },
      ...(extra.employees ?? []),
    ],
    departments: [
      { id: DEPT_A, name: "ฝ่ายบุคคล", is_active: true },
      { id: DEPT_B, name: "ฝ่ายขาย", is_active: true },
      { id: DEPT_OFF, name: "แผนกเลิกใช้", is_active: false },
    ],
    positions: [{ id: POS_A, name: "เจ้าหน้าที่" }],
    name_prefixes: [{ name: "นาย" }, { name: "นาง" }, { name: "นางสาว" }],
    hr_admins: [{ employee_id: HR_ID }, { employee_id: HR2_ID }, ...(extra.hr_admins ?? [])],
    meeting_admins: [{ employee_id: CONTROLLER_ID }],
    system_admins: extra.system_admins ?? [],
    employee_credentials: [
      {
        employee_id: TARGET_ID,
        national_id_hash: await nationalIdHash(TAKEN_ID, ENV.NATIONAL_ID_PEPPER),
        national_id_enc: "stored",
        pin_hash: "existing-pin",
      },
    ],
    employee_approvers: extra.employee_approvers ?? [],
    department_approvers: extra.department_approvers ?? [],
    audit_logs: [],
  };
}

async function setup(extra = {}, options = {}) {
  const fake = createPostgrestFake({
    tables: await baseTables(extra),
    unique: {
      employees: ["employee_code"],
      employee_credentials: ["employee_id", "national_id_hash"],
    },
    ...options,
  });
  return fake;
}

function post(body, token = HR_TOKEN, env = makeEnv()) {
  return app.request(
    `${BASE}/employees`,
    {
      method: "POST",
      headers: { ...cookie(token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env
  );
}

function patch(id, body, token = HR_TOKEN) {
  return app.request(
    `${BASE}/employees/${id}`,
    {
      method: "PATCH",
      headers: { ...cookie(token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    makeEnv()
  );
}

function newHire(overrides = {}) {
  return {
    employeeCode: "NEW-00001",
    namePrefix: "นางสาว",
    firstName: "มะลิ",
    lastName: "ใจงาม",
    nationalId: NEW_ID,
    email: "mali@example.test",
    phone: "081-234-5678",
    departmentId: DEPT_A,
    positionId: POS_A,
    ...overrides,
  };
}

function targetPayload(overrides = {}) {
  return {
    employeeCode: "ABC-00101",
    firstName: "สมชาย",
    lastName: "ทดสอบ",
    nationalId: "",
    email: "somchai@example.test",
    phone: "0811111111",
    departmentId: DEPT_B,
    positionId: POS_A,
    isActive: true,
    ...overrides,
  };
}

const writes = (fake) => fake.calls.filter((call) => call.method !== "GET" && call.method !== "HEAD");
const writesTo = (fake, table) =>
  writes(fake).filter((call) => new URL(call.url).pathname.endsWith(`/${table}`));

// --- add one employee ---------------------------------------------------------

test("HR adds one new hire with the import's rows: active, hashed and encrypted ID, no PIN", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await post(newHire());
  const text = await response.text();
  const body = JSON.parse(text);

  assert.equal(response.status, 201);
  assert.equal(body.ok, true);
  assert.equal(body.hasPin, false);
  assert.equal(body.employee.employeeCode, "NEW-00001");
  assert.equal(body.employee.isActive, true);
  assert.equal(body.employee.nationalIdMasked, "•••••••••1239");
  assert.equal(body.employee.departmentName, "ฝ่ายบุคคล");
  // The full ID never travels back.
  assert.equal(text.includes(NEW_ID), false);

  const row = fake.state.employees.find((item) => item.employee_code === "NEW-00001");
  assert.ok(row);
  assert.equal(row.is_active, true);
  assert.equal(row.name_prefix, "นางสาว");
  assert.equal(row.full_name, "นางสาว มะลิ ใจงาม");
  assert.equal(row.department_id, DEPT_A);
  assert.equal(row.position_id, POS_A);
  assert.equal(row.email, "mali@example.test");
  assert.equal(row.phone, "0812345678");

  const credential = fake.state.employee_credentials.find((item) => item.employee_id === row.id);
  assert.equal(credential.national_id_hash, await nationalIdHash(NEW_ID, ENV.NATIONAL_ID_PEPPER));
  assert.equal(typeof credential.national_id_enc, "string");
  assert.equal(credential.national_id_enc.includes(NEW_ID), false);
  for (const key of ["pin_hash", "pin_set_at", "must_change_pin", "failed_attempts", "locked_until"]) {
    assert.equal(key in credential, false, key);
  }

  assert.equal(fake.state.audit_logs.length, 1);
  const audit = fake.state.audit_logs[0];
  assert.equal(audit.action, "employee_created");
  assert.equal(audit.entity, "employee");
  assert.equal(audit.entity_id, row.id);
  assert.equal(audit.actor_id, HR_ID);
  const auditText = JSON.stringify(audit);
  for (const forbidden of [NEW_ID, "มะลิ", "ใจงาม", "mali@example.test", "0812345678", "1239"]) {
    assert.equal(auditText.includes(forbidden), false, forbidden);
  }
  assert.deepEqual(JSON.parse(audit.detail).source, "single");
});

test("email, phone and position are optional", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await post(newHire({ email: null, phone: "", positionId: null }));
  assert.equal(response.status, 201);
  const row = fake.state.employees.find((item) => item.employee_code === "NEW-00001");
  assert.equal(row.email, null);
  assert.equal(row.phone, null);
  assert.equal(row.position_id, null);
});

test("an employee code already in use, active or not, is refused in Thai before any write", async (t) => {
  const fake = await setup({
    employees: [
      { id: COLLEAGUE_ID, employee_code: "OLD-00001", full_name: "อดีต พนักงาน", is_active: false },
    ],
  });
  t.after(() => fake.restore());

  for (const code of ["ABC-00101", "OLD-00001"]) {
    const response = await post(newHire({ employeeCode: code }));
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.code, "duplicate_employee_code");
    assert.equal(body.message, "รหัสพนักงานนี้มีอยู่ในระบบแล้ว กรุณาใช้รหัสอื่น");
    assert.equal(body.errors.employeeCode, body.message);
  }
  assert.equal(writes(fake).length, 0);
});

test("a national ID already in the system is refused without echoing it", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await post(newHire({ nationalId: TAKEN_ID }));
  const text = await response.text();
  const body = JSON.parse(text);
  assert.equal(response.status, 409);
  assert.equal(body.code, "duplicate_national_id");
  assert.equal(body.message, "เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบอีกครั้ง");
  assert.equal(text.includes(TAKEN_ID), false);
  assert.equal(writes(fake).length, 0);
});

test("each import rule is applied with a Thai message on the right field", async (t) => {
  const cases = [
    [{ employeeCode: "abc-1" }, "employeeCode", "รหัสพนักงานไม่ถูกต้อง"],
    [{ employeeCode: "TOOLONG-000001" }, "employeeCode", "รหัสพนักงานยาวเกิน"],
    [{ namePrefix: "ดร." }, "namePrefix", "ไม่พบคำนำหน้าในรายการ"],
    [{ namePrefix: "" }, "namePrefix", "กรุณาเลือกคำนำหน้าชื่อ"],
    [{ firstName: "" }, "firstName", "กรุณากรอกชื่อ"],
    [{ lastName: " " }, "lastName", "กรุณากรอกนามสกุล"],
    [{ firstName: "=HYPERLINK()" }, "firstName", "ขึ้นต้นด้วยอักขระที่ไม่อนุญาต"],
    [{ nationalId: "12345" }, "nationalId", "เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก"],
    [{ nationalId: BAD_CHECK_ID }, "nationalId", "check digit"],
    [{ email: "not-an-email" }, "email", "อีเมลไม่ถูกต้อง"],
    [{ phone: "12345" }, "phone", "เบอร์โทรไม่ถูกต้อง"],
    [{ departmentId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000000" }, "departmentId", "ไม่พบแผนกที่เลือก"],
    [{ departmentId: "not-a-uuid" }, "departmentId", "ไม่พบแผนกที่เลือก"],
    [{ positionId: "cccccccc-cccc-4ccc-8ccc-000000000000" }, "positionId", "ไม่พบตำแหน่งที่เลือก"],
  ];

  for (const [overrides, field, fragment] of cases) {
    const fake = await setup();
    const response = await post(newHire(overrides));
    const body = await response.json();
    fake.restore();
    assert.equal(response.status, 400, JSON.stringify(overrides));
    assert.equal(body.ok, false);
    assert.ok(body.errors?.[field], `${field} for ${JSON.stringify(overrides)}`);
    assert.ok(body.errors[field].includes(fragment), `${body.errors[field]} ~ ${fragment}`);
    assert.equal(writes(fake).length, 0);
  }
});

test("unknown keys, missing keys and wrong types are refused as a whole", async (t) => {
  const bodies = [
    { ...newHire(), isActive: false },
    { ...newHire(), pin: "123456" },
    (() => {
      const body = newHire();
      delete body.nationalId;
      return body;
    })(),
    newHire({ firstName: 5 }),
    newHire({ email: 5 }),
  ];
  for (const body of bodies) {
    const fake = await setup();
    const response = await post(body);
    fake.restore();
    assert.equal(response.status, 400);
    assert.equal(writes(fake).length, 0);
  }
});

test("only a current HR admin may add someone; the meeting mount has no create", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  assert.equal((await post(newHire(), EMPLOYEE_TOKEN)).status, 403);
  assert.equal(
    (
      await app.request(
        `${BASE}/employees`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(newHire()) },
        makeEnv()
      )
    ).status,
    401
  );
  // A valid hr session that is no longer listed in hr_admins.
  assert.equal((await post(newHire(), REVOKED_HR_TOKEN)).status, 401);
  const meeting = await app.request(
    "https://fake.local/api/meeting/directory/employees",
    {
      method: "POST",
      headers: { ...cookie(CONTROLLER_TOKEN), "Content-Type": "application/json" },
      body: JSON.stringify(newHire()),
    },
    makeEnv()
  );
  assert.equal(meeting.status, 404);
  assert.equal(writes(fake).filter((call) => !call.url.includes("auth_sessions")).length, 0);
});

test("the create route is rate limited like the other HR writes", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await post(newHire(), HR_TOKEN, makeEnv({ RL_CONTEXT_IP: limiter(false) }));
  assert.equal(response.status, 429);
  assert.equal(writesTo(fake, "employees").length, 0);
});

test("a credential refused by the database takes the new employee row back", async (t) => {
  const fake = await setup(
    {},
    {
      fail: (call) =>
        call.method === "POST" && call.url.includes("/employee_credentials")
          ? new Response(JSON.stringify({ code: "23505" }), { status: 409 })
          : null,
    }
  );
  t.after(() => fake.restore());

  const response = await post(newHire());
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "duplicate_national_id");
  assert.equal(fake.state.employees.some((row) => row.employee_code === "NEW-00001"), false);
  assert.equal(fake.state.audit_logs.length, 0);
});

test("the name prefix list comes from name_prefixes, HR only", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await app.request(`${BASE}/name-prefixes`, { headers: cookie(HR_TOKEN) }, makeEnv());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.prefixes, ["นาง", "นางสาว", "นาย"]);

  const denied = await app.request(`${BASE}/name-prefixes`, { headers: cookie(EMPLOYEE_TOKEN) }, makeEnv());
  assert.equal(denied.status, 403);
});

// --- resignation ---------------------------------------------------------------

test("deactivating starts the clock, revokes only that person's live sessions and switches off their approver rows", async (t) => {
  const fake = await setup({
    department_approvers: [
      { id: "da-1", department_id: DEPT_B, employee_id: TARGET_ID, is_active: true },
      { id: "da-2", department_id: DEPT_B, employee_id: OTHER_APPROVER_ID, is_active: true },
    ],
    employees: [
      { id: OTHER_APPROVER_ID, employee_code: "APP-00001", full_name: "ผู้อนุมัติ อีกคน", is_active: true, department_id: DEPT_B },
    ],
  });
  t.after(() => fake.restore());

  const before = Date.now();
  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.employee.isActive, false);
  assert.ok(body.employee.deactivatedAt);

  const row = fake.state.employees.find((item) => item.id === TARGET_ID);
  assert.equal(row.is_active, false);
  const stamped = new Date(row.deactivated_at).getTime();
  assert.ok(stamped >= before - 1000 && stamped <= Date.now() + 1000);

  const sessions = fake.state.auth_sessions.filter((item) => item.employee_id === TARGET_ID);
  assert.equal(sessions.every((item) => item.revoked_at !== null), true);
  // The already revoked one keeps its original date.
  assert.equal(sessions.find((item) => item.id === "s-t3").revoked_at, "2026-01-01T00:00:00.000Z");
  // Nobody else was signed out.
  assert.equal(fake.state.auth_sessions.find((item) => item.id === "s-hr").revoked_at, null);

  assert.equal(fake.state.department_approvers.find((item) => item.id === "da-1").is_active, false);
  assert.equal(fake.state.department_approvers.find((item) => item.id === "da-2").is_active, true);

  const actions = fake.state.audit_logs.map((item) => item.action);
  assert.deepEqual(actions, ["employee_profile_updated", "employee_deactivated"]);
  assert.deepEqual(JSON.parse(fake.state.audit_logs[0].detail), { fields: ["is_active"] });
  assert.deepEqual(JSON.parse(fake.state.audit_logs[1].detail), {
    sessionsRevoked: 2,
    approverRowsDeactivated: 1,
  });
});

test("reactivating clears the date (cancels the erasure) and signs nobody out", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());
  const row = fake.state.employees.find((item) => item.id === TARGET_ID);
  row.is_active = false;
  row.deactivated_at = "2025-01-01T00:00:00.000Z";

  const response = await patch(TARGET_ID, targetPayload({ isActive: true }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.employee.isActive, true);
  assert.equal(body.employee.deactivatedAt, null);
  assert.equal(row.is_active, true);
  assert.equal(row.deactivated_at, null);
  assert.equal(writesTo(fake, "auth_sessions").length, 0);
  assert.deepEqual(
    fake.state.audit_logs.map((item) => item.action),
    ["employee_profile_updated"]
  );
});

test("a save that does not change the status never touches the date or sessions", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ phone: "0899999999" }));
  assert.equal(response.status, 200);
  const update = writesTo(fake, "employees")[0];
  assert.deepEqual(JSON.parse(update.body), { phone: "0899999999" });
  assert.equal(writesTo(fake, "auth_sessions").length, 0);
});

test("HR cannot deactivate their own account", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());

  const response = await patch(
    HR_ID,
    targetPayload({ employeeCode: "HRS-00001", firstName: "เจ้าหน้าที่", lastName: "บุคคล", email: null, phone: null, departmentId: DEPT_A, positionId: null, isActive: false })
  );
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "deactivate_self");
  assert.equal(body.message, DEACTIVATION_MESSAGES.self);
  assert.equal(fake.state.employees.find((item) => item.id === HR_ID).is_active, true);
});

test("the last active system admin cannot be deactivated", async (t) => {
  const fake = await setup({ system_admins: [{ employee_id: TARGET_ID }] });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "last_system_admin");
  assert.equal(body.errors.isActive, DEACTIVATION_MESSAGES.lastSystemAdmin);
  assert.equal(fake.state.employees.find((item) => item.id === TARGET_ID).is_active, true);
  assert.equal(writesTo(fake, "auth_sessions").length, 0);
});

test("a system admin with another active system admin can be deactivated", async (t) => {
  const fake = await setup({
    system_admins: [{ employee_id: TARGET_ID }, { employee_id: HR2_ID }],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  assert.equal(response.status, 200);
});

test("an inactive second system admin does not count", async (t) => {
  const fake = await setup({
    system_admins: [{ employee_id: TARGET_ID }, { employee_id: COLLEAGUE_ID }],
    employees: [{ id: COLLEAGUE_ID, employee_code: "OFF-00001", full_name: "ปิด แล้ว", is_active: false }],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  assert.equal(response.status, 409);
});

test("the last active HR admin is refused (checked directly: the caller is always an HR admin)", async (t) => {
  const fake = createPostgrestFake({
    tables: {
      hr_admins: [{ employee_id: TARGET_ID }, { employee_id: COLLEAGUE_ID }],
      system_admins: [],
      employees: [
        { id: TARGET_ID, is_active: true },
        { id: COLLEAGUE_ID, is_active: false },
      ],
    },
  });
  t.after(() => fake.restore());

  const blocker = await deactivationBlocker(createDb(ENV), {
    employeeId: TARGET_ID,
    actorId: "12121212-1212-4212-8212-121212121212",
  });
  assert.equal(blocker.code, "last_hr_admin");
  assert.equal(blocker.message, DEACTIVATION_MESSAGES.lastHrAdmin);
});

test("the only usable approver of a staffed department is refused, naming the department", async (t) => {
  const fake = await setup({
    department_approvers: [
      { id: "da-1", department_id: DEPT_B, employee_id: TARGET_ID, is_active: true },
      // An approver row whose person has left does not count.
      { id: "da-2", department_id: DEPT_B, employee_id: COLLEAGUE_ID, is_active: true },
    ],
    employees: [{ id: COLLEAGUE_ID, employee_code: "OFF-00001", full_name: "ลาออก แล้ว", is_active: false, department_id: DEPT_B }],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "sole_approver");
  assert.ok(body.message.includes("ฝ่ายขาย"), body.message);
  assert.equal(fake.state.department_approvers.find((item) => item.id === "da-1").is_active, true);
});

test("the only approver of a department nobody else works in may leave", async (t) => {
  const fake = await setup({
    department_approvers: [
      { id: "da-1", department_id: DEPT_OFF, employee_id: TARGET_ID, is_active: true },
    ],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  assert.equal(response.status, 200);
});

test("the only personal approver of an active employee is refused, naming the code", async (t) => {
  const fake = await setup({
    employee_approvers: [
      { id: "ea-1", employee_id: EMPLOYEE_ID, approver_id: TARGET_ID, is_active: true },
    ],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.code, "sole_approver");
  assert.ok(body.message.includes("EMP-00001"), body.message);
  assert.equal(body.message.includes("พนักงาน ทั่วไป"), false);
});

test("a personal approver whose employee still has a department approver may leave", async (t) => {
  const fake = await setup({
    employee_approvers: [
      { id: "ea-1", employee_id: EMPLOYEE_ID, approver_id: TARGET_ID, is_active: true },
    ],
    department_approvers: [
      { id: "da-9", department_id: DEPT_B, employee_id: OTHER_APPROVER_ID, is_active: true },
    ],
    employees: [
      { id: OTHER_APPROVER_ID, employee_code: "APP-00001", full_name: "ผู้อนุมัติ", is_active: true, department_id: DEPT_B },
    ],
  });
  t.after(() => fake.restore());

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  assert.equal(response.status, 200);
  assert.equal(fake.state.employee_approvers.find((item) => item.id === "ea-1").is_active, false);
});

test("sign-in and every API call are refused for an inactive employee", async (t) => {
  const fake = await setup();
  t.after(() => fake.restore());
  fake.state.employees.find((item) => item.id === EMPLOYEE_ID).is_active = false;

  // The session layer revokes and refuses it, even before HR revoked it.
  const response = await app.request(
    "https://fake.local/api/auth/me",
    { headers: cookie(EMPLOYEE_TOKEN) },
    makeEnv()
  );
  assert.equal(response.status, 401);
  assert.notEqual(fake.state.auth_sessions.find((item) => item.id === "s-emp").revoked_at, null);
});

test("a resignation whose clean-up stopped half way is finished by the next save", async (t) => {
  const fake = await setup({
    department_approvers: [
      { id: "da-1", department_id: DEPT_OFF, employee_id: TARGET_ID, is_active: true },
    ],
  });
  t.after(() => fake.restore());
  // Saved inactive earlier, but the sessions and approver rows were never switched off.
  const row = fake.state.employees.find((item) => item.id === TARGET_ID);
  row.is_active = false;
  row.deactivated_at = "2026-12-01T00:00:00.000Z";

  const response = await patch(TARGET_ID, targetPayload({ isActive: false }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).changed, false);
  const live = fake.state.auth_sessions.filter((item) => item.employee_id === TARGET_ID && item.revoked_at === null);
  assert.equal(live.length, 0);
  assert.equal(fake.state.department_approvers[0].is_active, false);
  assert.deepEqual(fake.state.audit_logs.map((item) => item.action), ["employee_deactivated"]);
  // The first date is kept.
  assert.equal(row.deactivated_at, "2026-12-01T00:00:00.000Z");

  // Nothing left to do: a third save changes no row and adds no audit row.
  const before = JSON.stringify(fake.state);
  assert.equal((await patch(TARGET_ID, targetPayload({ isActive: false }))).status, 200);
  assert.equal(JSON.stringify(fake.state), before);
});

test("a failed audit row after a successful create still answers 201", async (t) => {
  t.mock.method(console, "error", () => {});
  const fake = await setup(
    {},
    {
      fail: (call) =>
        call.method === "POST" && call.url.includes("/audit_logs")
          ? new Response(JSON.stringify({ code: "XX000" }), { status: 500 })
          : null,
    }
  );
  t.after(() => fake.restore());

  const response = await post(newHire());
  assert.equal(response.status, 201);
  assert.ok(fake.state.employees.some((row) => row.employee_code === "NEW-00001"));
});
