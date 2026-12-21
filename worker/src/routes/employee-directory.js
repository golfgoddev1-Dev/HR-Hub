// Employee data management: find an employee, edit that person's data, and
// rename the shared department/position lists.
//
// Mounted twice by src/app.js: /api/hr/directory for HR and
// /api/meeting/directory for meeting controllers. The meeting controller keeps
// the narrow department/position editor; only the HR mount runs in full mode.
//
// Rules kept on purpose:
// - every request re-checks the login role and membership, because a hidden
//   menu item in the browser is never access control;
// - the full HR mode uses the shared requireHrAdmin guard (role hr plus a fresh
//   hr_admins read);
// - the employee list selects no ID card column; a national ID is returned only
//   masked, and only on the detail endpoint;
// - an HR save writes only the fields the HR page offers, checks employee code
//   and national ID uniqueness in the Worker, and audits field names only;
// - an identical save writes nothing, so a double submit can neither repeat the
//   write nor double the audit trail;
// - audit rows never contain a name, email address, phone number, national ID
//   or any other personal value.

import { Hono } from "hono";

import { createDb } from "../db.js";
import { getRequiredEnv } from "../env.js";
import { requireHrAdmin } from "../hr-guard.js";
import { nationalIdHash } from "../national-id.js";
import {
  FIELD_LABELS,
  REASONS,
  isValidNationalId,
  maskNationalId,
  normalizeNationalId,
  validateRow,
} from "../import/validate.js";
import { decryptNationalId, encryptNationalId } from "../import/national-id-crypto.js";
import {
  credentialRow,
  findHashOwners,
  loadCreationContext,
  newEmployeeRow,
} from "../employee-create.js";
import { applyDeactivation, deactivationBlocker } from "../employee-lifecycle.js";
import { checkRateLimit, clientIp, ipRateLimitKey } from "../rate-limit.js";
import { requireRole } from "../require-role.js";
import { normalizeSearch, buildSearchFilter } from "../search-filter.js";
import { UUID_PATTERN, ensureOk, isPlainObject, logError, readStrictJson } from "../http.js";

const EMPLOYEES_TABLE = "employees";
const DEPARTMENTS_TABLE = "departments";
const POSITIONS_TABLE = "positions";
const CREDENTIALS_TABLE = "employee_credentials";
const AUDIT_TABLE = "audit_logs";
const PREFIXES_TABLE = "name_prefixes";

const RATE_LIMIT_BINDING = "RL_CONTEXT_IP";
const RATE_LIMIT_CREATE = "hr-employee-create";

const MIN_SEARCH_LENGTH = 2;
const LIST_LIMIT = 50;
const NAME_MAX_LENGTH = 100;
const FIRST_LAST_MAX_LENGTH = 60;
const EMPLOYEE_CODE_MAX_LENGTH = 32;
const EMAIL_MAX_LENGTH = 254;
const MAX_BODY_BYTES = 16 * 1024;

const ACTION_EMPLOYEE_PROFILE = "employee_profile_updated";
const ACTION_EMPLOYEE_DEPARTMENT = "employee_department_changed";
const ACTION_EMPLOYEE_POSITION = "employee_position_changed";
const ACTION_DEPARTMENT_RENAMED = "department_renamed";
const ACTION_POSITION_RENAMED = "position_renamed";
const ACTION_EMPLOYEE_CREATED = "employee_created";
const ACTION_EMPLOYEE_DEACTIVATED = "employee_deactivated";

const ENTITY_EMPLOYEE = "employee";
const ENTITY_DEPARTMENT = "department";
const ENTITY_POSITION = "position";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_PATTERN = /^0\d{9}$/;

const MESSAGE = {
  invalid: "ข้อมูลไม่ถูกต้อง",
  searchTooShort: "กรุณาพิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา",
  employeeNotFound: "ไม่พบพนักงาน",
  departmentNotFound: "ไม่พบแผนกที่เลือก",
  positionNotFound: "ไม่พบตำแหน่งที่เลือก",
  itemNotFound: "ไม่พบรายการนี้",
  nameRequired: "กรุณากรอกชื่อใหม่",
  nameTooLong: "ชื่อยาวเกิน 100 ตัวอักษร",
  nameDuplicate: "ชื่อนี้มีอยู่แล้ว กรุณาใช้ชื่ออื่น",
  codeRequired: "กรุณากรอกรหัสพนักงาน",
  codeTooLong: "รหัสพนักงานยาวเกิน 32 ตัวอักษร",
  firstNameRequired: "กรุณากรอกชื่อ",
  namePartTooLong: "ชื่อหรือนามสกุลยาวเกิน 60 ตัวอักษร",
  emailInvalid: "อีเมลไม่ถูกต้อง",
  emailTooLong: "อีเมลยาวเกิน 254 ตัวอักษร",
  phoneInvalid: "เบอร์โทรไม่ถูกต้อง (ต้องเป็นตัวเลข 10 หลัก เริ่มด้วย 0)",
  nationalIdInvalid: "เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลักและถูกต้อง",
  duplicateCode: "รหัสพนักงานนี้มีอยู่ในระบบแล้ว กรุณาใช้รหัสอื่น",
  duplicateNationalId: "เลขบัตรประชาชนนี้มีอยู่ในระบบแล้ว กรุณาตรวจสอบอีกครั้ง",
  forbidden: "ไม่มีสิทธิ์เข้าถึงส่วนนี้",
  prefixRequired: "กรุณาเลือกคำนำหน้าชื่อ",
  lastNameRequired: "กรุณากรอกนามสกุล",
  saveError: "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
};

// deactivated_at comes from worker/sql/employee-deactivation-purge.sql; the
// detail and save read it, the search list does not.
const FULL_EMPLOYEE_COLUMNS =
  "id,employee_code,name_prefix,full_name,email,phone,department_id,position_id,is_active,deactivated_at,departments(name),positions(name)";
const SEARCH_EMPLOYEE_COLUMNS =
  "id,employee_code,name_prefix,full_name,email,phone,department_id,position_id,is_active,departments(name),positions(name)";

function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function text(value) {
  return typeof value === "string" ? value : "";
}

/** First row of a to-one embed, which PostgREST returns as object or array. */
function firstEmbedded(value) {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

/** Strict body: only the given keys, no extras. Missing keys are checked by the caller. */
function hasOnlyKeys(value, keys) {
  if (!isPlainObject(value)) return false;
  return Object.keys(value).every((key) => keys.includes(key));
}

function invalidBody(c) {
  return c.json({ ok: false, message: MESSAGE.invalid }, 400);
}

function textOrNull(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function phoneDigits(value) {
  return String(value ?? "").replace(/[\s-]/g, "");
}

/** Splits the stored full_name into the two fields the HR form edits. */
function splitEmployeeName(row) {
  let name = text(row.full_name).replace(/\s+/g, " ").trim();
  const prefix = text(row.name_prefix).replace(/\s+/g, " ").trim();
  // Older rows already carry the prefix inside full_name; do not repeat it.
  if (prefix && name.startsWith(prefix)) name = name.slice(prefix.length).trim();
  if (name.length === 0) return { firstName: "", lastName: "" };
  const space = name.indexOf(" ");
  if (space === -1) return { firstName: name, lastName: "" };
  return { firstName: name.slice(0, space), lastName: name.slice(space + 1).trim() };
}

/** Stores the prefix inside full_name when the row already uses that shape. */
function joinEmployeeName(namePrefix, firstName, lastName) {
  const prefix = text(namePrefix).replace(/\s+/g, " ").trim();
  const name = [firstName, lastName].filter(Boolean).join(" ");
  return prefix ? `${prefix} ${name}` : name;
}

function publicEmployee(row, { full = false, nationalIdMasked = null } = {}) {
  const name = splitEmployeeName(row);
  const result = {
    id: row.id,
    employeeCode: row.employee_code ?? null,
    namePrefix: row.name_prefix ?? null,
    fullName: row.full_name ?? null,
    departmentId: row.department_id ?? null,
    departmentName: firstEmbedded(row.departments)?.name ?? null,
    // Presence only: a picker can warn that a person cannot receive mail
    // without the address ever leaving the Worker.
    hasEmail: typeof row.email === "string" && row.email.trim().length > 0,
    positionId: row.position_id ?? null,
    positionName: firstEmbedded(row.positions)?.name ?? null,
  };

  if (!full) return result;

  return {
    ...result,
    firstName: name.firstName,
    lastName: name.lastName,
    email: textOrNull(row.email),
    phone: textOrNull(row.phone),
    isActive: row.is_active === true,
    deactivatedAt: row.is_active === true ? null : row.deactivated_at ?? null,
    ...(nationalIdMasked ? { nationalIdMasked } : {}),
  };
}

/** Optional email: null when empty, an error message when unusable. */
function parseEmail(value) {
  if (value === null || value === undefined) return { value: null };
  if (typeof value !== "string") return { value: null, error: MESSAGE.emailInvalid };
  const email = textOrNull(value);
  if (email && email.length > EMAIL_MAX_LENGTH) return { value: email, error: MESSAGE.emailTooLong };
  if (email && !EMAIL_PATTERN.test(email)) return { value: email, error: MESSAGE.emailInvalid };
  return { value: email };
}

/** Optional mobile number: digits only, null when empty. */
function parsePhone(value) {
  if (value === null || value === undefined) return { value: null };
  if (typeof value !== "string") return { value: null, error: MESSAGE.phoneInvalid };
  const phone = phoneDigits(value);
  if (phone.length === 0) return { value: null };
  if (!MOBILE_PATTERN.test(phone)) return { value: phone, error: MESSAGE.phoneInvalid };
  return { value: phone };
}

/**
 * Sessions off and approver rows off for an inactive person, plus one audit
 * row (counts only) when this save switched them off or something was left
 * over from an earlier save that stopped half way. Idempotent: a second call
 * finds nothing to change and writes nothing.
 */
async function settleDeactivation(db, { actorId, employeeId, nowIso, switchedOff }) {
  const effects = await applyDeactivation(db, employeeId, nowIso);
  if (switchedOff || effects.sessionsRevoked + effects.approverRowsDeactivated > 0) {
    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: actorId,
        action: ACTION_EMPLOYEE_DEACTIVATED,
        entity: ENTITY_EMPLOYEE,
        entity_id: employeeId,
        detail: JSON.stringify(effects),
      })
    );
  }
  return effects;
}

async function loadEmployee(db, employeeId) {
  return db.select(EMPLOYEES_TABLE, {
    columns: FULL_EMPLOYEE_COLUMNS,
    filters: [["id", "eq", employeeId]],
    single: true,
  });
}

async function loadCredential(db, employeeId) {
  return db.select(CREDENTIALS_TABLE, {
    columns: "employee_id,national_id_hash,national_id_enc",
    filters: [["employee_id", "eq", employeeId]],
    single: true,
  });
}

async function maskedStoredNationalId(env, credential) {
  if (!credential) return null;
  const key = getRequiredEnv(env, "NATIONAL_ID_ENC_KEY");
  const digits = await decryptNationalId(key, credential.national_id_enc);
  return digits ? maskNationalId(digits) : null;
}

/**
 * Builds the route group for one role. `role` is the session login role and
 * `adminTable` the membership table that must still list the caller. HR uses
 * `manageAll` for the full employee editor; the meeting controller keeps the
 * department/position-only editor.
 */
export function createEmployeeDirectoryRoutes({ role, adminTable, manageAll = false }) {
  const routes = new Hono();

  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  /**
   * Role check plus a fresh membership read. The HR full editor uses the one
   * shared HR guard; the meeting controller path keeps its own table.
   */
  async function guard(c) {
    if (manageAll) {
      const auth = await requireHrAdmin(c);
      if (auth.response) return auth.response;
      c.set("directorySession", auth.session);
      c.set("directoryDb", auth.db);
      return null;
    }

    try {
      const auth = await requireRole(c.env, c.req.raw, [role]);
      if (auth.status) {
        return c.json({ ok: false, message: auth.message }, auth.status);
      }

      const db = createDb(c.env);
      const member = await db.select(adminTable, {
        columns: "employee_id",
        filters: [["employee_id", "eq", auth.session.employeeId]],
        single: true,
      });
      if (!member) {
        return c.json({ ok: false, message: MESSAGE.forbidden }, 403);
      }

      c.set("directorySession", auth.session);
      c.set("directoryDb", db);
      return null;
    } catch (error) {
      logError("directory guard failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  }

  // --- GET /employees?q=... --------------------------------------------------
  // Search by name or employee code. The list reads no national ID column.

  routes.get("/employees", async (c) => {
    const denied = await guard(c);
    if (denied) return denied;

    const params = new URL(c.req.raw.url).searchParams;
    const query = normalizeSearch(params.get("q"));
    if (query.length < MIN_SEARCH_LENGTH) {
      return c.json({ ok: false, message: MESSAGE.searchTooShort }, 400);
    }
    // Optional narrowing for a picker that belongs to one department. It is a
    // plain equality filter, applied before the limit, so a small department
    // still finds its own people.
    const departmentId = params.get("departmentId");
    if (departmentId !== null && departmentId !== "" && !isUuid(departmentId)) {
      return invalidBody(c);
    }

    try {
      const db = c.get("directoryDb");
      const filters = [];
      if (departmentId) filters.push(["department_id", "eq", departmentId]);
      const rows = await db.select(EMPLOYEES_TABLE, {
        columns: SEARCH_EMPLOYEE_COLUMNS,
        filters,
        extra: [buildSearchFilter(`%${query}%`)],
        order: "employee_code.asc",
        limit: LIST_LIMIT,
      });

      const results = rows.map((row) => publicEmployee(row, { full: manageAll }));
      return c.json(
        { ok: true, query, limit: LIST_LIMIT, count: results.length, results },
        200
      );
    } catch (error) {
      logError("directory employee search failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  });

  // --- GET /employees/:id ----------------------------------------------------
  // Full mode only. The HR form needs the stored contact fields and the masked
  // national ID; the raw ID is never returned.

  routes.get("/employees/:id", async (c) => {
    if (!manageAll) return c.json({ ok: false, message: MESSAGE.itemNotFound }, 404);

    const denied = await guard(c);
    if (denied) return denied;

    const employeeId = c.req.param("id");
    if (!isUuid(employeeId)) return invalidBody(c);

    try {
      const db = c.get("directoryDb");
      const employee = await loadEmployee(db, employeeId);
      if (!employee) return c.json({ ok: false, message: MESSAGE.employeeNotFound }, 404);

      const credential = await loadCredential(db, employeeId);
      const nationalIdMasked = await maskedStoredNationalId(c.env, credential);
      return c.json(
        {
          ok: true,
          employee: publicEmployee(employee, { full: true, nationalIdMasked }),
        },
        200
      );
    } catch (error) {
      logError("directory employee read failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  });

  // --- GET /catalog ----------------------------------------------------------
  // The department and position lists used by both the employee form and the
  // rename form.

  routes.get("/catalog", async (c) => {
    // Departments and position names are shared lookups, not caller data.
    c.header("Cache-Control", "private, max-age=300");
    const denied = await guard(c);
    if (denied) return denied;

    try {
      const db = c.get("directoryDb");
      const [departments, positions] = await Promise.all([
        // The same rule the profile dropdown uses: only active departments are
        // offered as a choice, so a deactivated row cannot be picked.
        db.select(DEPARTMENTS_TABLE, {
          columns: "id,name",
          filters: [["is_active", "eq", true]],
          order: "name.asc",
        }),
        db.select(POSITIONS_TABLE, { columns: "id,name", order: "name.asc" }),
      ]);

      const rows = (list) =>
        list
          .filter((row) => row.id && typeof row.name === "string")
          .map((row) => ({ id: row.id, name: row.name }));

      return c.json(
        { ok: true, departments: rows(departments), positions: rows(positions) },
        200
      );
    } catch (error) {
      logError("directory catalog failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  });

  // --- PATCH /employees/:id --------------------------------------------------
  // HR full mode edits every field the HR page offers. The meeting controller
  // keeps the narrow department/position behaviour below.

  async function patchFullEmployee(c) {
    const denied = await guard(c);
    if (denied) return denied;

    const employeeId = c.req.param("id");
    if (!isUuid(employeeId)) return invalidBody(c);

    const body = await readStrictJson(c, { maxBytes: MAX_BODY_BYTES });
    const keys = [
      "employeeCode",
      "firstName",
      "lastName",
      "nationalId",
      "email",
      "phone",
      "departmentId",
      "positionId",
      "isActive",
    ];
    if (!hasOnlyKeys(body, keys)) return invalidBody(c);
    for (const key of [
      "employeeCode",
      "firstName",
      "lastName",
      "email",
      "phone",
      "departmentId",
      "isActive",
    ]) {
      if (!Object.prototype.hasOwnProperty.call(body, key)) return invalidBody(c);
    }

    const errors = {};
    const employeeCode =
      typeof body.employeeCode === "string" ? body.employeeCode.trim() : "";
    if (employeeCode.length === 0) errors.employeeCode = MESSAGE.codeRequired;
    else if (Array.from(employeeCode).length > EMPLOYEE_CODE_MAX_LENGTH) {
      errors.employeeCode = MESSAGE.codeTooLong;
    }

    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
    const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";
    if (firstName.length === 0) errors.firstName = MESSAGE.firstNameRequired;
    if (
      Array.from(firstName).length > FIRST_LAST_MAX_LENGTH ||
      Array.from(lastName).length > FIRST_LAST_MAX_LENGTH
    ) {
      errors.firstName = errors.firstName ?? MESSAGE.namePartTooLong;
      errors.lastName = MESSAGE.namePartTooLong;
    }

    const parsedEmail = parseEmail(body.email);
    const email = parsedEmail.value;
    if (parsedEmail.error) errors.email = parsedEmail.error;

    const parsedPhone = parsePhone(body.phone);
    const phone = parsedPhone.value;
    if (parsedPhone.error) errors.phone = parsedPhone.error;

    const departmentId = body.departmentId;
    if (!isUuid(departmentId)) errors.departmentId = MESSAGE.departmentNotFound;

    const positionId =
      body.positionId === undefined || body.positionId === null ? null : body.positionId;
    if (positionId !== null && !isUuid(positionId)) {
      errors.positionId = MESSAGE.positionNotFound;
    }

    if (typeof body.isActive !== "boolean") {
      errors.isActive = "สถานะไม่ถูกต้อง";
    }

    const nationalIdRaw = body.nationalId === undefined || body.nationalId === null
      ? ""
      : typeof body.nationalId === "string"
        ? body.nationalId
        : null;
    const nationalId = nationalIdRaw === null ? "" : normalizeNationalId(nationalIdRaw);
    if (nationalIdRaw !== "" && !isValidNationalId(nationalId)) {
      errors.nationalId = MESSAGE.nationalIdInvalid;
    }

    if (Object.keys(errors).length > 0) {
      return c.json({ ok: false, message: MESSAGE.invalid, errors }, 400);
    }

    try {
      const db = c.get("directoryDb");
      const session = c.get("directorySession");

      const employee = await loadEmployee(db, employeeId);
      if (!employee) return c.json({ ok: false, message: MESSAGE.employeeNotFound }, 404);

      const currentName = splitEmployeeName(employee);
      const currentEmail = textOrNull(employee.email);
      const currentPhone = textOrNull(phoneDigits(employee.phone));
      const currentDepartmentId = employee.department_id ?? null;
      const currentPositionId = employee.position_id ?? null;
      const currentIsActive = employee.is_active === true;

      const firstNameChanged = firstName !== currentName.firstName;
      const lastNameChanged = lastName !== currentName.lastName;
      const nameChanged = firstNameChanged || lastNameChanged;
      const codeChanged = employeeCode !== (employee.employee_code ?? "");
      const emailChanged = email !== currentEmail;
      const phoneChanged = phone !== currentPhone;
      const departmentChanged = departmentId !== currentDepartmentId;
      const positionChanged = positionId !== currentPositionId;
      const statusChanged = body.isActive !== currentIsActive;

      let nationalHash = null;
      if (nationalId.length > 0) {
        nationalHash = await nationalIdHash(
          nationalId,
          getRequiredEnv(c.env, "NATIONAL_ID_PEPPER")
        );
      }

      // These reads are independent of one another (department/position/code
      // checks only need the booleans computed above), so run them as one
      // batch instead of one Supabase round trip after another.
      const [credential, department, position, duplicateCode] = await Promise.all([
        loadCredential(db, employeeId),
        departmentChanged
          ? db.select(DEPARTMENTS_TABLE, {
              columns: "id,name,is_active",
              filters: [["id", "eq", departmentId]],
              single: true,
            })
          : Promise.resolve(null),
        positionChanged && positionId !== null
          ? db.select(POSITIONS_TABLE, {
              columns: "id,name",
              filters: [["id", "eq", positionId]],
              single: true,
            })
          : Promise.resolve(null),
        codeChanged
          ? db.select(EMPLOYEES_TABLE, {
              columns: "id",
              filters: [
                ["employee_code", "eq", employeeCode],
                ["id", "neq", employeeId],
              ],
              single: true,
            })
          : Promise.resolve(null),
      ]);

      const currentHash =
        typeof credential?.national_id_hash === "string"
          ? credential.national_id_hash.toLowerCase()
          : "";
      const nationalIdChanged =
        nationalHash !== null && nationalHash.toLowerCase() !== currentHash;

      const changedFields = [];
      if (codeChanged) changedFields.push("employee_code");
      if (firstNameChanged) changedFields.push("first_name");
      if (lastNameChanged) changedFields.push("last_name");
      if (nationalIdChanged) changedFields.push("national_id");
      if (emailChanged) changedFields.push("email");
      if (phoneChanged) changedFields.push("phone");
      if (departmentChanged) changedFields.push("department_id");
      if (positionChanged) changedFields.push("position_id");
      if (statusChanged) changedFields.push("is_active");

      if (changedFields.length === 0) {
        // A retry of a resignation whose clean-up stopped half way finishes it.
        if (!currentIsActive) {
          await settleDeactivation(db, {
            actorId: session.employeeId,
            employeeId,
            nowIso: new Date().toISOString(),
            switchedOff: false,
          });
        }
        return c.json(
          {
            ok: true,
            changed: false,
            employee: publicEmployee(employee, {
              full: true,
              nationalIdMasked: await maskedStoredNationalId(c.env, credential),
            }),
          },
          200
        );
      }

      if (departmentChanged) {
        if (!department) {
          return c.json(
            { ok: false, message: MESSAGE.departmentNotFound, errors: { departmentId: MESSAGE.departmentNotFound } },
            400
          );
        }
        if (department.is_active === false) {
          return c.json(
            {
              ok: false,
              message: MESSAGE.departmentNotFound,
              errors: { departmentId: MESSAGE.departmentNotFound },
            },
            400
          );
        }
      }

      if (positionChanged && positionId !== null) {
        if (!position) {
          return c.json(
            { ok: false, message: MESSAGE.positionNotFound, errors: { positionId: MESSAGE.positionNotFound } },
            400
          );
        }
      }

      if (codeChanged) {
        if (duplicateCode) {
          return c.json(
            {
              ok: false,
              code: "duplicate_employee_code",
              message: MESSAGE.duplicateCode,
              errors: { employeeCode: MESSAGE.duplicateCode },
            },
            409
          );
        }
      }

      if (nationalIdChanged) {
        const duplicate = await db.select(CREDENTIALS_TABLE, {
          columns: "employee_id",
          filters: [
            ["national_id_hash", "eq", nationalHash],
            ["employee_id", "neq", employeeId],
          ],
          single: true,
        });
        if (duplicate) {
          return c.json(
            {
              ok: false,
              code: "duplicate_national_id",
              message: MESSAGE.duplicateNationalId,
              errors: { nationalId: MESSAGE.duplicateNationalId },
            },
            409
          );
        }
      }

      // Resignation: refuse what would lock the organisation out or leave
      // someone without an approver, before anything is written.
      const deactivating = statusChanged && body.isActive === false;
      if (deactivating) {
        const blocker = await deactivationBlocker(db, {
          employeeId,
          actorId: session.employeeId,
        });
        if (blocker) {
          return c.json(
            {
              ok: false,
              code: blocker.code,
              message: blocker.message,
              errors: { isActive: blocker.message },
            },
            409
          );
        }
      }
      const nowIso = new Date().toISOString();

      const patch = {};
      if (codeChanged) patch.employee_code = employeeCode;
      if (nameChanged) {
        const joined = joinEmployeeName(employee.name_prefix, firstName, lastName);
        if (Array.from(joined).length > NAME_MAX_LENGTH) {
          return c.json(
            { ok: false, message: MESSAGE.invalid, errors: { firstName: MESSAGE.namePartTooLong } },
            400
          );
        }
        patch.full_name = joined;
      }
      if (emailChanged) patch.email = email;
      if (phoneChanged) patch.phone = phone;
      if (departmentChanged) patch.department_id = departmentId;
      if (positionChanged) patch.position_id = positionId;
      if (statusChanged) {
        patch.is_active = body.isActive;
        // Starts (or cancels) the erasure clock. The database trigger in
        // worker/sql/employee-deactivation-purge.sql keeps the same rule.
        patch.deactivated_at = body.isActive ? null : nowIso;
      }

      // A national-ID-only change has no employee columns to write. Do not
      // send an empty PATCH; the credential upsert and audit still run.
      if (Object.keys(patch).length > 0) {
        const updated = await db.update(EMPLOYEES_TABLE, patch, [["id", "eq", employeeId]], {
          returning: true,
          columns: "id",
        });
        if (updated.error) {
          if (updated.error.code === "23505" && codeChanged) {
            return c.json(
              {
                ok: false,
                code: "duplicate_employee_code",
                message: MESSAGE.duplicateCode,
                errors: { employeeCode: MESSAGE.duplicateCode },
              },
              409
            );
          }
          throw Object.assign(new Error("employee update failed"), { code: updated.error.code });
        }
        if (!Array.isArray(updated.data) || updated.data.length === 0) {
          return c.json({ ok: false, message: MESSAGE.employeeNotFound }, 404);
        }
      }


      let maskedNationalId = await maskedStoredNationalId(c.env, credential);
      if (nationalIdChanged) {
        ensureOk(
          await db.upsert(
            CREDENTIALS_TABLE,
            {
              employee_id: employeeId,
              national_id_hash: nationalHash,
              national_id_enc: await encryptNationalId(
                getRequiredEnv(c.env, "NATIONAL_ID_ENC_KEY"),
                nationalId
              ),
              updated_at: nowIso,
            },
            { conflict: "employee_id", columns: "employee_id" }
          )
        );
        maskedNationalId = maskNationalId(nationalId);
      }

      ensureOk(
        await db.insert(AUDIT_TABLE, {
          actor_id: session.employeeId,
          action: ACTION_EMPLOYEE_PROFILE,
          entity: ENTITY_EMPLOYEE,
          entity_id: employeeId,
          // Field names only. No old value, new value or personal data.
          detail: JSON.stringify({ fields: changedFields }),
        })
      );
      // After the profile audit, so that row keeps its exact shape and order.
      if (body.isActive === false) {
        await settleDeactivation(db, {
          actorId: session.employeeId,
          employeeId,
          nowIso,
          switchedOff: deactivating,
        });
      }

      return c.json(
        {
          ok: true,
          changed: true,
          employee: publicEmployee(
            {
              ...employee,
              ...patch,
              departments: department ? { name: department.name } : employee.departments,
              positions: position ? { name: position.name } : employee.positions,
            },
            { full: true, nationalIdMasked: maskedNationalId }
          ),
        },
        200
      );
    } catch (error) {
      logError("directory employee update failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  }

  async function patchDirectoryEmployee(c) {
    const denied = await guard(c);
    if (denied) return denied;

    const employeeId = c.req.param("id");
    if (!isUuid(employeeId)) return invalidBody(c);

    const body = await readStrictJson(c, { maxBytes: MAX_BODY_BYTES });
    if (!hasOnlyKeys(body, ["departmentId", "positionId"])) return invalidBody(c);
    if (!Object.prototype.hasOwnProperty.call(body, "departmentId")) return invalidBody(c);
    if (!isUuid(body.departmentId)) return invalidBody(c);

    const positionId =
      body.positionId === undefined || body.positionId === null ? null : body.positionId;
    if (positionId !== null && !isUuid(positionId)) return invalidBody(c);

    try {
      const db = c.get("directoryDb");
      const session = c.get("directorySession");

      const employee = await loadEmployee(db, employeeId);
      if (!employee) return c.json({ ok: false, message: MESSAGE.employeeNotFound }, 404);

      const department = await db.select(DEPARTMENTS_TABLE, {
        columns: "id,name",
        filters: [["id", "eq", body.departmentId]],
        single: true,
      });
      if (!department) {
        return c.json({ ok: false, message: MESSAGE.departmentNotFound }, 400);
      }

      let position = null;
      if (positionId !== null) {
        position = await db.select(POSITIONS_TABLE, {
          columns: "id,name",
          filters: [["id", "eq", positionId]],
          single: true,
        });
        if (!position) {
          return c.json({ ok: false, message: MESSAGE.positionNotFound }, 400);
        }
      }

      const currentDepartmentId = employee.department_id ?? null;
      const currentPositionId = employee.position_id ?? null;
      const departmentChanged = currentDepartmentId !== body.departmentId;
      const positionChanged = currentPositionId !== positionId;

      if (!departmentChanged && !positionChanged) {
        return c.json({ ok: true, changed: false, employee: publicEmployee(employee) }, 200);
      }

      const patch = {};
      if (departmentChanged) patch.department_id = body.departmentId;
      if (positionChanged) patch.position_id = positionId;

      const updated = ensureOk(
        await db.update(EMPLOYEES_TABLE, patch, [["id", "eq", employeeId]], {
          returning: true,
          columns: "id",
        })
      );
      if (!Array.isArray(updated.data) || updated.data.length === 0) {
        return c.json({ ok: false, message: MESSAGE.employeeNotFound }, 404);
      }

      const auditRows = [];
      if (departmentChanged) {
        auditRows.push({
          actor_id: session.employeeId,
          action: ACTION_EMPLOYEE_DEPARTMENT,
          entity: ENTITY_EMPLOYEE,
          entity_id: employeeId,
          detail: JSON.stringify({
            before: { departmentName: firstEmbedded(employee.departments)?.name ?? null },
            after: { departmentName: department.name ?? null },
          }),
        });
      }
      if (positionChanged) {
        auditRows.push({
          actor_id: session.employeeId,
          action: ACTION_EMPLOYEE_POSITION,
          entity: ENTITY_EMPLOYEE,
          entity_id: employeeId,
          detail: JSON.stringify({
            before: { positionName: firstEmbedded(employee.positions)?.name ?? null },
            after: { positionName: position?.name ?? null },
          }),
        });
      }
      ensureOk(await db.insertMany(AUDIT_TABLE, auditRows));

      return c.json(
        {
          ok: true,
          changed: true,
          employee: {
            ...publicEmployee(employee),
            departmentId: body.departmentId,
            departmentName: department.name ?? null,
            positionId,
            positionName: position?.name ?? null,
          },
        },
        200
      );
    } catch (error) {
      logError("directory employee update failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  }

  // --- GET /name-prefixes and POST /employees (HR full mode only) -----------
  // Add one new hire. The rules are the import's (src/employee-create.js and
  // validateRow): the same code format, prefix list, required names,
  // department, 13-digit national ID with check digit, the same duplicate
  // checks and the same rows written (active employee + credential with the
  // hash and encrypted ID, no PIN). Email, phone and position are optional and
  // checked like the editor checks them. The first PIN is issued by HR on
  // /hr/employees/password, exactly as for an imported person.

  routes.get("/name-prefixes", async (c) => {
    if (!manageAll) return c.json({ ok: false, message: MESSAGE.itemNotFound }, 404);
    c.header("Cache-Control", "private, max-age=300");
    const denied = await guard(c);
    if (denied) return denied;

    try {
      const rows = await c.get("directoryDb").select(PREFIXES_TABLE, {
        columns: "name",
        order: "name.asc",
      });
      const prefixes = rows
        .map((row) => row.name)
        .filter((name) => typeof name === "string" && name.length > 0);
      return c.json({ ok: true, prefixes }, 200);
    } catch (error) {
      logError("directory prefixes failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  });

  const CREATE_KEYS = [
    "employeeCode",
    "namePrefix",
    "firstName",
    "lastName",
    "nationalId",
    "email",
    "phone",
    "departmentId",
    "positionId",
  ];
  const CREATE_REQUIRED = ["employeeCode", "namePrefix", "firstName", "lastName", "nationalId", "departmentId"];

  /** The form field an import validation reason belongs to. */
  function fieldOfReason(reason) {
    if (reason === REASONS.codeFormat) return "employeeCode";
    if (reason === REASONS.prefixEmpty || reason.startsWith("ไม่พบคำนำหน้า")) return "namePrefix";
    if (reason === REASONS.nameEmpty) return "firstName";
    if (reason === REASONS.departmentEmpty || reason.startsWith("ไม่พบแผนก")) return "departmentId";
    if (reason === REASONS.idDigits || reason === REASONS.idCheckDigit) return "nationalId";
    const byLabel = {
      [FIELD_LABELS.employeeCode]: "employeeCode",
      [FIELD_LABELS.prefix]: "namePrefix",
      [FIELD_LABELS.firstName]: "firstName",
      [FIELD_LABELS.lastName]: "lastName",
      [FIELD_LABELS.department]: "departmentId",
      [FIELD_LABELS.nationalId]: "nationalId",
    };
    for (const [label, field] of Object.entries(byLabel)) {
      if (reason.startsWith(label)) return field;
    }
    return "employeeCode";
  }

  function fieldError(c, status, field, message, code) {
    return c.json(
      { ok: false, ...(code ? { code } : {}), message, errors: { [field]: message } },
      status
    );
  }

  routes.post("/employees", async (c) => {
    if (!manageAll) return c.json({ ok: false, message: MESSAGE.itemNotFound }, 404);
    const denied = await guard(c);
    if (denied) return denied;

    const throttle = await checkRateLimit(
      c.env,
      RATE_LIMIT_BINDING,
      ipRateLimitKey(RATE_LIMIT_CREATE, clientIp(c.req.raw))
    );
    if (!throttle.ok) return c.json({ ok: false, message: throttle.message }, throttle.status);

    const body = await readStrictJson(c, { maxBytes: MAX_BODY_BYTES });
    if (!hasOnlyKeys(body, CREATE_KEYS)) return invalidBody(c);
    for (const key of CREATE_REQUIRED) {
      if (typeof body[key] !== "string") return invalidBody(c);
    }
    for (const key of ["email", "phone", "positionId"]) {
      if (body[key] !== undefined && body[key] !== null && typeof body[key] !== "string") {
        return invalidBody(c);
      }
    }

    const errors = {};
    const parsedEmail = parseEmail(body.email);
    if (parsedEmail.error) errors.email = parsedEmail.error;
    const parsedPhone = parsePhone(body.phone);
    if (parsedPhone.error) errors.phone = parsedPhone.error;
    const positionId = textOrNull(body.positionId);
    if (positionId !== null && !isUuid(positionId)) errors.positionId = MESSAGE.positionNotFound;
    if (!isUuid(body.departmentId)) errors.departmentId = MESSAGE.departmentNotFound;
    if (body.namePrefix.trim().length === 0) errors.namePrefix = MESSAGE.prefixRequired;
    if (body.firstName.trim().length === 0) errors.firstName = MESSAGE.firstNameRequired;
    if (body.lastName.trim().length === 0) errors.lastName = MESSAGE.lastNameRequired;
    if (Object.keys(errors).length > 0) {
      return c.json({ ok: false, message: Object.values(errors)[0], errors }, 400);
    }

    try {
      const db = c.get("directoryDb");
      const session = c.get("directorySession");
      const employeeCode = body.employeeCode.trim();

      const context = await loadCreationContext(c.env, db, [employeeCode]);
      if (context.error) return c.json({ ok: false, message: context.error }, 400);

      const department = context.departments.find((row) => row.id === body.departmentId);
      if (!department) {
        return fieldError(c, 400, "departmentId", MESSAGE.departmentNotFound);
      }

      // Cell for cell what an import row carries, through the import's own check.
      const checked = validateRow(
        [employeeCode, body.namePrefix, body.firstName, body.lastName, department.name, body.nationalId],
        {
          allowedPrefixes: context.allowedPrefixes,
          departmentNames: context.departments.map((row) => row.name),
        }
      );
      if (!checked.ok) {
        return fieldError(c, 400, fieldOfReason(checked.reason), checked.reason);
      }
      const person = checked.employee;

      let position = null;
      if (positionId !== null) {
        position = await db.select(POSITIONS_TABLE, {
          columns: "id,name",
          filters: [["id", "eq", positionId]],
          single: true,
        });
        if (!position) return fieldError(c, 400, "positionId", MESSAGE.positionNotFound);
      }

      if (context.existingByCode.has(person.employeeCode)) {
        return fieldError(c, 409, "employeeCode", MESSAGE.duplicateCode, "duplicate_employee_code");
      }

      const hash = await context.hashOf(person.nationalId);
      const owners = await findHashOwners(db, [hash]);
      if ((owners.get(hash.toLowerCase()) ?? new Set()).size > 0) {
        return fieldError(c, 409, "nationalId", MESSAGE.duplicateNationalId, "duplicate_national_id");
      }

      const name = [person.prefix, person.firstName, person.lastName].join(" ");
      // A plain insert, not the import's upsert: a code taken a moment ago by
      // someone else must fail here, never merge into their row.
      const created = await db.insert(
        EMPLOYEES_TABLE,
        {
          ...newEmployeeRow({
            employeeCode: person.employeeCode,
            prefix: person.prefix,
            name,
            departmentId: department.id,
          }),
          email: parsedEmail.value,
          phone: parsedPhone.value,
          position_id: position ? position.id : null,
        },
        { returning: true }
      );
      if (created.error) {
        if (created.error.code === "23505") {
          return fieldError(c, 409, "employeeCode", MESSAGE.duplicateCode, "duplicate_employee_code");
        }
        throw Object.assign(new Error("employee insert failed"), { code: created.error.code });
      }
      const employeeId = created.data?.id;
      if (!isUuid(employeeId)) throw new Error("employee insert returned no id");

      const nowIso = new Date().toISOString();
      const saved = await db.insert(
        CREDENTIALS_TABLE,
        await credentialRow(c.env, { employeeId, hash, nationalId: person.nationalId, nowIso })
      );
      if (saved.error) {
        // The person was written a moment ago and owns nothing else yet: take
        // the row back so a retry starts clean instead of hitting the code.
        const undone = await db.remove(EMPLOYEES_TABLE, [["id", "eq", employeeId]]);
        if (undone?.error) logError("directory employee create rollback failed", undone.error);
        if (saved.error.code === "23505") {
          return fieldError(c, 409, "nationalId", MESSAGE.duplicateNationalId, "duplicate_national_id");
        }
        throw Object.assign(new Error("credential insert failed"), { code: saved.error.code });
      }

      // Which optional fields were filled, never their values.
      const fields = ["employee_code", "name_prefix", "first_name", "last_name", "national_id", "department_id"];
      if (parsedEmail.value) fields.push("email");
      if (parsedPhone.value) fields.push("phone");
      if (position) fields.push("position_id");
      // The person exists now: a failed audit row is logged, never turned into
      // a 500 that would make HR retry into "code already in use".
      const audited = await db.insert(AUDIT_TABLE, {
        actor_id: session.employeeId,
        action: ACTION_EMPLOYEE_CREATED,
        entity: ENTITY_EMPLOYEE,
        entity_id: employeeId,
        detail: JSON.stringify({ source: "single", fields }),
      });
      if (audited?.error) logError("directory employee create audit failed", audited.error);

      return c.json(
        {
          ok: true,
          employee: publicEmployee(
            {
              id: employeeId,
              employee_code: person.employeeCode,
              name_prefix: person.prefix,
              full_name: name,
              email: parsedEmail.value,
              phone: parsedPhone.value,
              department_id: department.id,
              position_id: position ? position.id : null,
              is_active: true,
              departments: { name: department.name },
              positions: position ? { name: position.name } : null,
            },
            { full: true, nationalIdMasked: maskNationalId(person.nationalId) }
          ),
          // The new person signs in only after HR issues the first PIN.
          hasPin: false,
        },
        201
      );
    } catch (error) {
      logError("directory employee create failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  });

  routes.patch("/employees/:id", (c) =>
    manageAll ? patchFullEmployee(c) : patchDirectoryEmployee(c)
  );

  /**
   * Renames one department or position. The list entry keeps its id, so every
   * employee and every imported file that points at the id follows the new name.
   */
  async function rename(c, table, action, entity) {
    const denied = await guard(c);
    if (denied) return denied;

    const id = c.req.param("id");
    if (!isUuid(id)) return invalidBody(c);

    const body = await readStrictJson(c, { maxBytes: MAX_BODY_BYTES });
    if (!hasOnlyKeys(body, ["name"]) || !Object.prototype.hasOwnProperty.call(body, "name")) {
      return invalidBody(c);
    }
    if (typeof body.name !== "string") return invalidBody(c);

    const name = body.name.trim();
    if (name.length === 0) return c.json({ ok: false, message: MESSAGE.nameRequired }, 400);
    if (Array.from(name).length > NAME_MAX_LENGTH) {
      return c.json({ ok: false, message: MESSAGE.nameTooLong }, 400);
    }

    try {
      const db = c.get("directoryDb");
      const session = c.get("directorySession");

      const current = await db.select(table, {
        columns: "id,name",
        filters: [["id", "eq", id]],
        single: true,
      });
      if (!current) return c.json({ ok: false, message: MESSAGE.itemNotFound }, 404);

      // A repeat of the same rename (a double submit) writes nothing.
      if (current.name === name) {
        return c.json({ ok: true, changed: false, item: { id, name } }, 200);
      }

      const duplicate = await db.select(table, {
        columns: "id,name",
        filters: [
          ["name", "eq", name],
          ["id", "neq", id],
        ],
        single: true,
      });
      if (duplicate) return c.json({ ok: false, message: MESSAGE.nameDuplicate }, 409);

      const updated = await db.update(table, { name }, [["id", "eq", id]], {
        returning: true,
        columns: "id,name",
      });
      if (updated.error) {
        // The unique constraint is the last line of defence against two
        // simultaneous renames to the same name.
        if (updated.error.code === "23505") {
          return c.json({ ok: false, message: MESSAGE.nameDuplicate }, 409);
        }
        throw Object.assign(new Error("rename failed"), { code: updated.error.code });
      }
      if (!Array.isArray(updated.data) || updated.data.length === 0) {
        return c.json({ ok: false, message: MESSAGE.itemNotFound }, 404);
      }

      ensureOk(
        await db.insert(AUDIT_TABLE, {
          actor_id: session.employeeId,
          action,
          entity,
          entity_id: id,
          detail: JSON.stringify({
            before: { name: current.name ?? null },
            after: { name },
          }),
        })
      );

      return c.json({ ok: true, changed: true, item: { id, name } }, 200);
    } catch (error) {
      logError("directory rename failed", error);
      return c.json({ ok: false, message: MESSAGE.saveError }, 500);
    }
  }

  // --- PATCH /departments/:id and PATCH /positions/:id ----------------------

  routes.patch("/departments/:id", (c) =>
    rename(c, DEPARTMENTS_TABLE, ACTION_DEPARTMENT_RENAMED, ENTITY_DEPARTMENT)
  );

  routes.patch("/positions/:id", (c) =>
    rename(c, POSITIONS_TABLE, ACTION_POSITION_RENAMED, ENTITY_POSITION)
  );

  return routes;
}

export default createEmployeeDirectoryRoutes;
