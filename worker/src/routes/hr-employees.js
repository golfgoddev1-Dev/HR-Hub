// HR employee routes: the import page (template, preview, confirm) and the
// HR employee detail with the national ID reveal counter.
// Mounted at /api/hr/employees by src/app.js. Every route requires the hr role;
// the frontend hiding a button is never the control.

import { Hono } from "hono";

import { createDb } from "../db.js";
import { getRequiredEnv } from "../env.js";
import { nationalIdHash } from "../national-id.js";
import { decryptNationalId, encryptNationalId } from "../import/national-id-crypto.js";
import { buildPlan, DECISION_USE_FILE } from "../import/plan.js";
import { FILE_ERRORS, MAX_DATA_ROWS, XLSX_MIME, tableFromRows } from "../import/file.js";
import { MAX_LENGTHS, maskNationalId } from "../import/validate.js";
import { buildSheetXlsx, buildTemplateXlsx } from "../import/xlsx.js";
import { checkRateLimit, clientIp, ipRateLimitKey } from "../rate-limit.js";
import { bangkokToday } from "../register-window.js";
import { requireRole } from "../require-role.js";
import { hmacSha256Hex } from "../crypto.js";
import { pinHash, validatePin } from "../pin-rules.js";
import { normalizeSearch, buildSearchFilter } from "../search-filter.js";

const hrEmployees = new Hono();

const ROLE = "hr";
const RATE_LIMIT_BINDING = "RL_CONTEXT_IP";
const RATE_LIMIT_IMPORT = "hr-import";
const RATE_LIMIT_REVEAL = "hr-national-id-reveal";
const RATE_LIMIT_EXPORT = "hr-employees-export";
const RATE_LIMIT_INITIAL_PIN = "hr-initial-pin";
const RATE_LIMIT_RESET_CODE = "hr-reset-code";

const EMPLOYEES_TABLE = "employees";
const CREDENTIALS_TABLE = "employee_credentials";
const DEPARTMENTS_TABLE = "departments";
const PREFIXES_TABLE = "name_prefixes";
const AUDIT_TABLE = "audit_logs";
const HR_ADMINS_TABLE = "hr_admins";
const RESET_CODES_TABLE = "pin_reset_codes";

const IMPORT_ACTION = "employees_imported";
const IMPORT_ENTITY = "employee_import";
const INITIAL_PIN_ACTION = "employee_initial_pin_issued";
const RESET_CODE_ACTION = "pin_reset_code_issued";

// Leave quotas: one value per employee, leave type and year. The year range and
// the day range mirror the check constraints in
// worker/sql/employee-leave-quotas.sql, so the API refuses exactly what the
// table would refuse.
const LEAVE_TYPES_TABLE = "leave_types";
const LEAVE_QUOTAS_TABLE = "employee_leave_quotas";
const QUOTA_ACTION = "employee_leave_quotas_updated";
const QUOTA_ENTITY = "employee";
const QUOTA_YEAR_MIN = 2000;
const QUOTA_YEAR_MAX = 2100;
const QUOTA_DAYS_MIN = 0;
const QUOTA_DAYS_MAX = 366;

const QUOTA_MESSAGES = {
  year: "ปีไม่ถูกต้อง กรุณาเลือกปีเป็นตัวเลข 4 หลักแล้วลองอีกครั้ง",
  days: "จำนวนวันไม่ถูกต้อง ต้องอยู่ระหว่าง 0 ถึง 366 วัน และเพิ่มทีละครึ่งวัน",
  type: "ไม่พบประเภทลาที่เลือก กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง",
  duplicate: "มีประเภทลาซ้ำในรายการ กรุณาตรวจสอบแล้วลองอีกครั้ง",
};

const INITIAL_PIN_DIGITS = 6;
const RESET_CODE_DIGITS = 8;
const RESET_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const VIEW_COUNTER_FUNCTION = "increment_national_id_view";
const VIEW_AUDIT_ACTION = "view_national_id";
const VIEW_AUDIT_ENTITY = "employee";

const MAX_CHOICES = MAX_DATA_ROWS;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10 * MAX_DATA_ROWS;
const MAX_CELLS_PER_ROW = 50;
const MAX_CELL_CHARS = 1000;

const INVALID_MESSAGE = "ข้อมูลไม่ถูกต้อง";
const NO_FILE_MESSAGE = "ไม่พบไฟล์ที่อัปโหลด";
const NOT_FOUND_MESSAGE = "ไม่พบพนักงาน";
const SAVE_ERROR_MESSAGE = "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง";
const NATIONAL_ID_UNAVAILABLE = "ไม่สามารถแสดงเลขบัตรประชาชนของรายการนี้ได้";
const NO_PREFIXES_MESSAGE = "ยังไม่มีรายการคำนำหน้าในระบบ กรุณาแจ้งผู้ดูแล";
const NO_DEPARTMENTS_MESSAGE = "ยังไม่มีรายการแผนกในระบบ กรุณาแจ้งผู้ดูแล";
const DUPLICATE_ID_MESSAGE = "เลขบัตรประชาชนซ้ำกับพนักงานคนอื่นในระบบ";
const FORBIDDEN_MESSAGE = "ไม่มีสิทธิ์เข้าถึงส่วนนี้";
const SEARCH_TOO_SHORT_MESSAGE = "กรุณาพิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา";
const INACTIVE_MESSAGE = "พนักงานนี้ไม่ได้ใช้งานอยู่";

// The HR index page: at least two characters, at most this many rows.
const MIN_SEARCH_LENGTH = 2;
const LIST_LIMIT = 50;

const UUID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

const SETTINGS = {
  maxFileBytes: 2 * 1024 * 1024,
  maxRows: MAX_DATA_ROWS,
  maxLengths: MAX_LENGTHS,
  acceptedTypes: [".xlsx", ".csv"],
};

hrEmployees.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Logs only the error name and code; never a message body, query or value. */
function logError(scope, error) {
  console.error(scope, { name: error?.name, code: error?.code });
}

function ensureOk(result) {
  if (result && result.error) {
    const error = new Error("database write failed");
    error.code = result.error.code;
    throw error;
  }
  return result;
}

/**
 * The employee ids that already own each hash. Chunked because a 500-row file
 * would otherwise put hundreds of 64-character values into one query string.
 */
const HASH_LOOKUP_CHUNK = 100;

async function findHashOwners(db, hashes) {
  const owners = new Map();
  for (let index = 0; index < hashes.length; index += HASH_LOOKUP_CHUNK) {
    const chunk = hashes.slice(index, index + HASH_LOOKUP_CHUNK);
    const rows = await db.select(CREDENTIALS_TABLE, {
      columns: "employee_id,national_id_hash",
      filters: [["national_id_hash", "in", chunk]],
    });
    for (const row of rows) {
      const hash = String(row.national_id_hash ?? "").toLowerCase();
      if (hash.length === 0) continue;
      if (!owners.has(hash)) owners.set(hash, new Set());
      owners.get(hash).add(row.employee_id);
    }
  }
  return owners;
}

async function guard(c) {
  const auth = await requireRole(c.env, c.req.raw, [ROLE]);
  if (auth.status) {
    return c.json({ ok: false, message: auth.message }, auth.status);
  }
  c.set("hrSession", auth.session);
  return null;
}

async function limited(c, scope) {
  const result = await checkRateLimit(
    c.env,
    RATE_LIMIT_BINDING,
    ipRateLimitKey(scope, clientIp(c.req.raw))
  );
  if (result.ok) return null;
  return c.json({ ok: false, message: result.message }, result.status);
}

function encKey(env) {
  return getRequiredEnv(env, "NATIONAL_ID_ENC_KEY");
}

async function decryptStored(env, stored) {
  if (typeof stored !== "string" || stored.length === 0) return null;
  try {
    return await decryptNationalId(encKey(env), stored);
  } catch {
    return null;
  }
}

/** Reads the browser-parsed rows from a JSON body and checks them. */
async function readUpload(c) {
  const contentType = c.req.header("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return { ok: false, message: INVALID_MESSAGE };
  }

  const declaredLength = Number(c.req.header("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { ok: false, message: FILE_ERRORS.tooBig };
  }

  let body;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, message: INVALID_MESSAGE };
  }
  if (!isPlainObject(body) || typeof body.fileName !== "string") {
    return { ok: false, message: INVALID_MESSAGE };
  }

  const extension = /\.([a-z0-9]+)$/i.exec(body.fileName.trim())?.[1]?.toLowerCase() ?? "";
  if (extension === "xlsm") return { ok: false, message: FILE_ERRORS.xlsm };
  if (extension !== "xlsx" && extension !== "csv") return { ok: false, message: FILE_ERRORS.extension };

  const entries = readEntries(body.rows);
  if (entries === null) return { ok: false, message: INVALID_MESSAGE };

  const table = tableFromRows(entries);
  if (!table.ok) return { ok: false, message: table.error };
  return { ok: true, rows: table.rows, fileName: body.fileName, body };
}

function readEntries(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_ENTRIES) return null;
  const entries = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) return null;
    const rowNumber = Number(entry.rowNumber);
    if (!Number.isInteger(rowNumber) || rowNumber < 1) return null;
    if (!Array.isArray(entry.cells) || entry.cells.length > MAX_CELLS_PER_ROW) return null;
    if (!entry.cells.every((cell) => typeof cell === "string" && cell.length <= MAX_CELL_CHARS)) {
      return null;
    }
    entries.push({ rowNumber, cells: entry.cells });
  }
  return entries;
}

/** Parses the per-row decisions sent by the confirm step. */
function readDecisions(parsed) {
  if (parsed === null || parsed === undefined) return new Map();
  if (!Array.isArray(parsed) || parsed.length > MAX_CHOICES) return null;

  const decisions = new Map();
  for (const entry of parsed) {
    if (!isPlainObject(entry)) return null;
    const row = Number(entry.row);
    if (!Number.isInteger(row) || row < 2) return null;
    if (entry.decision === DECISION_USE_FILE) decisions.set(row, DECISION_USE_FILE);
    else if (entry.decision === "keep") decisions.set(row, "keep");
    else return null;
  }
  return decisions;
}

async function loadContext(env, db, rows) {
  const [prefixRows, departmentRows] = await Promise.all([
    db.select(PREFIXES_TABLE, { columns: "name", order: "name.asc" }),
    db.select(DEPARTMENTS_TABLE, { columns: "id,name", order: "name.asc" }),
  ]);

  const allowedPrefixes = prefixRows
    .map((row) => row.name)
    .filter((name) => typeof name === "string" && name.length > 0);
  const departments = departmentRows.filter(
    (row) => typeof row.name === "string" && row.name.length > 0 && row.id
  );

  if (allowedPrefixes.length === 0) return { error: NO_PREFIXES_MESSAGE };
  if (departments.length === 0) return { error: NO_DEPARTMENTS_MESSAGE };

  const codes = [
    ...new Set(rows.map((row) => String(row.cells[0] ?? "").trim()).filter(Boolean)),
  ];

  const employees = codes.length
    ? await db.select(EMPLOYEES_TABLE, {
        columns: "id,employee_code,full_name,name_prefix,department_id,is_active",
        filters: [["employee_code", "in", codes]],
      })
    : [];

  const employeeIds = employees.map((row) => row.id).filter(Boolean);
  const credentials = employeeIds.length
    ? await db.select(CREDENTIALS_TABLE, {
        columns: "employee_id,national_id_hash,national_id_enc",
        filters: [["employee_id", "in", employeeIds]],
      })
    : [];

  const pepper = getRequiredEnv(env, "NATIONAL_ID_PEPPER");

  return {
    allowedPrefixes,
    departments,
    counts: { prefixes: allowedPrefixes.length, departments: departments.length },
    existingByCode: new Map(employees.map((row) => [row.employee_code, row])),
    credentialByEmployeeId: new Map(credentials.map((row) => [row.employee_id, row])),
    hashOf: (digits) => nationalIdHash(digits, pepper),
    decryptOf: (stored) => decryptStored(env, stored),
  };
}

function publicChoice(choice) {
  return {
    row: choice.row,
    employeeCode: choice.employeeCode,
    name: choice.name,
    departmentName: choice.departmentName,
    fileIdMasked: choice.fileIdMasked,
    storedIdMasked: choice.storedIdMasked,
    decision: choice.decision,
  };
}

function publicRows(entries) {
  return entries.map((entry) => ({
    row: entry.row,
    employeeCode: entry.employee.employeeCode,
    name: entry.name,
    departmentName: entry.employee.departmentName,
  }));
}

/** First row of a to-one embed, which PostgREST returns as object or array. */
function firstEmbedded(value) {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

/** The hr login role is not enough: membership is re-read on every request. */
async function isHrAdmin(db, employeeId) {
  const row = await db.select(HR_ADMINS_TABLE, {
    columns: "employee_id",
    filters: [["employee_id", "eq", employeeId]],
    single: true,
  });
  return row !== null;
}

// --- GET /api/hr/employees?q=... ---------------------------------------------
// The employee list behind the HR index page. It reads the employees table
// only, so a national ID cannot appear in this response.

hrEmployees.get("/", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;

  const query = normalizeSearch(new URL(c.req.raw.url).searchParams.get("q"));
  if (query.length < MIN_SEARCH_LENGTH) {
    return c.json({ ok: false, message: SEARCH_TOO_SHORT_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    if (!(await isHrAdmin(db, c.get("hrSession").employeeId))) {
      return c.json({ ok: false, message: FORBIDDEN_MESSAGE }, 403);
    }

    const rows = await db.select(EMPLOYEES_TABLE, {
      columns: "id,employee_code,name_prefix,full_name,is_active,departments(name)",
      extra: [buildSearchFilter(`%${query}%`)],
      order: "employee_code.asc",
      limit: LIST_LIMIT,
    });

    const results = rows.map((row) => ({
      id: row.id,
      employeeCode: row.employee_code ?? null,
      namePrefix: row.name_prefix ?? null,
      fullName: row.full_name ?? null,
      departmentName: firstEmbedded(row.departments)?.name ?? null,
      isActive: row.is_active === true,
    }));

    return c.json({ ok: true, query, limit: LIST_LIMIT, count: results.length, results }, 200);
  } catch (error) {
    logError("hr employee list failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- GET /api/hr/employees/export ---------------------------------------------
// The Excel export behind the HR index page. The three columns every file
// carries are written by the Worker; the caller may add any of EXPORT_COLUMNS.
// A national ID is never part of the file: it is decrypted per person on the
// detail page, where the open is counted.

const EXPORT_ACTION = "employees_exported";
const EXPORT_ENTITY = "employee_export";
// PostgREST caps how many rows one request returns, so the export pages by id
// and keeps the pages in memory. 5,000 people is far past this register.
const EXPORT_PAGE_SIZE = 1000;
const EXPORT_MAX_ROWS = 5000;

const EXPORT_EMPLOYEE_COLUMNS =
  "id,employee_code,name_prefix,full_name,email,phone,is_active,created_at,departments(name),positions(name)";

const EXPORT_BASE_HEADERS = ["รหัสพนักงาน", "ชื่อ-นามสกุล", "แผนก"];
const EXPORT_BASE_WIDTHS = [18, 30, 22];

// Canonical order and heading for each optional column. The client sends keys,
// never headings, so a request cannot rename a column.
const EXPORT_COLUMNS = [
  { key: "position", header: "ตำแหน่ง", width: 22 },
  { key: "email", header: "อีเมล", width: 28 },
  { key: "phone", header: "เบอร์โทร", width: 16 },
  { key: "status", header: "สถานะ", width: 14 },
  { key: "joined", header: "วันที่บันทึกในระบบ", width: 20 },
];

/** `position,email` -> the chosen definitions in canonical order, or null. */
function readExportColumns(raw) {
  if (raw === null) return [];
  const chosen = new Set();
  for (const entry of String(raw).split(",")) {
    const key = entry.trim().toLowerCase();
    if (key.length === 0) continue;
    if (!EXPORT_COLUMNS.some((column) => column.key === key)) return null;
    chosen.add(key);
  }
  return EXPORT_COLUMNS.filter((column) => chosen.has(column.key));
}

/** full_name of older rows already starts with the prefix; do not repeat it. */
function exportName(row) {
  const name = String(row.full_name ?? "").trim();
  const prefix = String(row.name_prefix ?? "").trim();
  if (!prefix || name.startsWith(prefix)) return name;
  return `${prefix} ${name}`;
}

/** The stored timestamp as dd/mm/yyyy; anything else stays empty. */
function exportDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!match) return "";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function exportCell(key, row) {
  switch (key) {
    case "position":
      return firstEmbedded(row.positions)?.name ?? "";
    case "email":
      return String(row.email ?? "");
    case "phone":
      return String(row.phone ?? "");
    case "status":
      return row.is_active === false ? "ปิดการใช้งาน" : "ใช้งานอยู่";
    case "joined":
      return exportDate(row.created_at);
    default:
      return "";
  }
}

/** Employee code ascending, then name: the order the list uses. */
function compareByCode(a, b) {
  const codeA = String(a.employee_code ?? "");
  const codeB = String(b.employee_code ?? "");
  if (codeA !== codeB) return codeA < codeB ? -1 : 1;
  const nameA = exportName(a);
  const nameB = exportName(b);
  if (nameA === nameB) return 0;
  return nameA < nameB ? -1 : 1;
}

/**
 * Every matching row, read page by page on the id key so a capped request
 * cannot silently drop people. `truncated` is true only when more rows exist
 * beyond EXPORT_MAX_ROWS.
 */
async function loadExportRows(db, query) {
  const extra = query.length >= MIN_SEARCH_LENGTH ? [buildSearchFilter(`%${query}%`)] : [];
  const rows = [];
  let lastId = null;

  while (rows.length < EXPORT_MAX_ROWS) {
    const filters = lastId ? [["id", "gt", lastId]] : [];
    const page = await db.select(EMPLOYEES_TABLE, {
      columns: EXPORT_EMPLOYEE_COLUMNS,
      filters,
      extra,
      order: "id.asc",
      limit: EXPORT_PAGE_SIZE,
    });
    rows.push(...page);
    if (page.length < EXPORT_PAGE_SIZE) return { rows, truncated: false };
    lastId = page[page.length - 1].id;
  }

  // At the cap: one row proves whether the file is complete at exactly 5,000.
  const probe = await db.select(EMPLOYEES_TABLE, {
    columns: "id",
    filters: [["id", "gt", lastId]],
    extra,
    order: "id.asc",
    limit: 1,
  });
  return { rows: rows.slice(0, EXPORT_MAX_ROWS), truncated: probe.length > 0 };
}

hrEmployees.get("/export", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  // A whole-register export is a bulk personal-data read, so it is limited like
  // the import preview and the national ID reveal: an over-limit caller gets 429
  // before any employee row is read.
  const throttled = await limited(c, RATE_LIMIT_EXPORT);
  if (throttled) return throttled;

  const params = new URL(c.req.raw.url).searchParams;
  const columns = readExportColumns(params.get("columns"));
  if (columns === null) return c.json({ ok: false, message: INVALID_MESSAGE }, 400);

  const query = normalizeSearch(params.get("q"));
  if (query.length === 1) {
    return c.json({ ok: false, message: SEARCH_TOO_SHORT_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    const session = c.get("hrSession");
    if (!(await isHrAdmin(db, session.employeeId))) {
      return c.json({ ok: false, message: FORBIDDEN_MESSAGE }, 403);
    }

    const loaded = await loadExportRows(db, query);
    const rows = loaded.rows.sort(compareByCode);

    const bytes = buildSheetXlsx({
      sheetName: "รายชื่อพนักงาน",
      headers: [...EXPORT_BASE_HEADERS, ...columns.map((column) => column.header)],
      widths: [...EXPORT_BASE_WIDTHS, ...columns.map((column) => column.width)],
      rows: rows.map((row) => [
        row.employee_code ?? "",
        exportName(row),
        firstEmbedded(row.departments)?.name ?? "",
        ...columns.map((column) => exportCell(column.key, row)),
      ]),
    });

    // Columns, count and whether the file is complete — never a name or a value.
    const audit = await db.insert(AUDIT_TABLE, {
      actor_id: session.employeeId,
      action: EXPORT_ACTION,
      entity: EXPORT_ENTITY,
      detail: JSON.stringify({
        columns: columns.map((column) => column.key),
        count: rows.length,
        truncated: loaded.truncated,
      }),
    });
    if (audit.error) {
      const error = new Error("employee export audit failed");
      error.code = audit.error.code;
      throw error;
    }

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": XLSX_MIME,
        "Content-Disposition": `attachment; filename="employees-export-${bangkokToday()}.xlsx"`,
        "Cache-Control": "no-store",
        "X-Export-Count": String(rows.length),
        "X-Export-Truncated": loaded.truncated ? "1" : "0",
      },
    });
  } catch (error) {
    logError("hr employee export failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- GET /api/hr/employees/import/template ------------------------------------

hrEmployees.get("/import/template", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;

  const bytes = buildTemplateXlsx();
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": 'attachment; filename="employees-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
});

// --- POST /api/hr/employees/import/preview ------------------------------------

hrEmployees.post("/import/preview", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  const throttled = await limited(c, RATE_LIMIT_IMPORT);
  if (throttled) return throttled;

  const upload = await readUpload(c);
  if (!upload.ok) return c.json({ ok: false, message: upload.message }, 400);

  try {
    const db = createDb(c.env);
    const context = await loadContext(c.env, db, upload.rows);
    if (context.error) return c.json({ ok: false, message: context.error }, 400);

    const plan = await buildPlan({
      rows: upload.rows,
      allowedPrefixes: context.allowedPrefixes,
      departments: context.departments,
      existingByCode: context.existingByCode,
      credentialByEmployeeId: context.credentialByEmployeeId,
      hashOf: context.hashOf,
      decryptOf: context.decryptOf,
    });

    return c.json(
      {
        ok: true,
        fileName: upload.fileName,
        summary: plan.summary,
        settings: SETTINGS,
        added: publicRows(plan.added),
        updated: publicRows(plan.updated),
        choices: plan.choices.map(publicChoice),
        skipped: plan.skipped,
        adjustments: plan.adjustments,
      },
      200
    );
  } catch (error) {
    logError("hr import preview failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- POST /api/hr/employees/import/confirm ------------------------------------

hrEmployees.post("/import/confirm", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  const throttled = await limited(c, RATE_LIMIT_IMPORT);
  if (throttled) return throttled;

  const upload = await readUpload(c);
  if (!upload.ok) return c.json({ ok: false, message: upload.message }, 400);

  const decisions = readDecisions(upload.body.choices);
  if (decisions === null) return c.json({ ok: false, message: INVALID_MESSAGE }, 400);

  try {
    const db = createDb(c.env);
    const context = await loadContext(c.env, db, upload.rows);
    if (context.error) return c.json({ ok: false, message: context.error }, 400);

    const plan = await buildPlan({
      rows: upload.rows,
      allowedPrefixes: context.allowedPrefixes,
      departments: context.departments,
      existingByCode: context.existingByCode,
      credentialByEmployeeId: context.credentialByEmployeeId,
      hashOf: context.hashOf,
      decryptOf: context.decryptOf,
      decisions,
    });

    const session = c.get("hrSession");
    const nowIso = new Date().toISOString();

    // 1. Hashes and the duplicate check, before anything is written. A national
    //    ID that already belongs to another employee is rejected with its row
    //    number and employee code only; the file value is never echoed back.
    const needsHash = [
      ...plan.added.map((entry) => ({ entry })),
      ...plan.updated.filter((entry) => entry.useFileId).map((entry) => ({ entry })),
    ];

    const hashByRow = new Map();
    for (const item of needsHash) {
      hashByRow.set(item.entry.row, await context.hashOf(item.entry.employee.nationalId));
    }

    const owners = await findHashOwners(db, [...new Set(hashByRow.values())]);
    const claimants = new Map();
    for (const item of needsHash) {
      const hash = hashByRow.get(item.entry.row);
      const list = claimants.get(hash) ?? [];
      list.push(item);
      claimants.set(hash, list);
    }

    const rejected = [];
    const rejectedRows = new Set();
    const rejectRow = (entry) => {
      if (rejectedRows.has(entry.row)) return;
      rejectedRows.add(entry.row);
      rejected.push({
        row: entry.row,
        employeeCode: entry.employee.employeeCode,
        name: entry.name,
        reason: DUPLICATE_ID_MESSAGE,
      });
    };

    for (const [hash, list] of claimants) {
      // Two rows in one file claiming the same ID cannot both be right.
      if (list.length > 1) {
        for (const item of list) rejectRow(item.entry);
        continue;
      }
      const only = list[0];
      const ownerIds = owners.get(hash) ?? new Set();
      const ownedByOther = [...ownerIds].some((id) => Boolean(id) && id !== only.entry.employeeId);
      if (ownedByOther) rejectRow(only.entry);
    }

    plan.added = plan.added.filter((entry) => !rejectedRows.has(entry.row));
    plan.updated = plan.updated.filter((entry) => !rejectedRows.has(entry.row));
    const filledCount = plan.updated.filter((entry) => entry.fillsCredential === true).length;

    // 2. Employees: one upsert per group. New rows carry is_active=true;
    //    updated rows deliberately omit it, so an inactive employee can never
    //    be reactivated or deleted by an import.
    const idByCode = new Map();

    if (plan.added.length > 0) {
      const rows = plan.added.map((entry) => ({
        employee_code: entry.employee.employeeCode,
        name_prefix: entry.employee.prefix,
        full_name: entry.name,
        department_id: entry.departmentId,
        is_active: true,
      }));
      const result = ensureOk(
        await db.upsertMany(EMPLOYEES_TABLE, rows, {
          conflict: "employee_code",
          columns: "id,employee_code",
        })
      );
      for (const row of result.data ?? []) idByCode.set(row.employee_code, row.id);
    }

    if (plan.updated.length > 0) {
      const rows = plan.updated.map((entry) => ({
        employee_code: entry.employee.employeeCode,
        name_prefix: entry.employee.prefix,
        full_name: entry.name,
        department_id: entry.departmentId,
      }));
      const result = ensureOk(
        await db.upsertMany(EMPLOYEES_TABLE, rows, {
          conflict: "employee_code",
          columns: "id,employee_code",
        })
      );
      for (const row of result.data ?? []) idByCode.set(row.employee_code, row.id);
    }

    for (const entry of [...plan.added, ...plan.updated]) {
      const id = idByCode.get(entry.employee.employeeCode) ?? entry.employeeId ?? null;
      if (id) entry.employeeId = id;
    }

    // 3. Credentials. The payload carries employee_id, the hash, the encrypted
    //    value and updated_at only. pin_hash, pin_set_at, failed_attempts and
    //    locked_until are never sent, so an upsert merging into an existing row
    //    cannot erase a PIN or a lock.
    const credentialRow = async (entry) => {
      if (!entry.employeeId) throw new Error("missing employee id");
      return {
        employee_id: entry.employeeId,
        national_id_hash: hashByRow.get(entry.row),
        national_id_enc: await encryptNationalId(encKey(c.env), entry.employee.nationalId),
        updated_at: nowIso,
      };
    };

    const newCredentials = [];
    for (const entry of plan.added) newCredentials.push(await credentialRow(entry));

    const changedIds = plan.updated.filter((entry) => entry.useFileId);
    const updatedCredentials = [];
    for (const entry of changedIds) updatedCredentials.push(await credentialRow(entry));

    if (newCredentials.length > 0) {
      ensureOk(
        await db.upsertMany(CREDENTIALS_TABLE, newCredentials, {
          conflict: "employee_id",
        })
      );
    }
    if (updatedCredentials.length > 0) {
      ensureOk(
        await db.upsertMany(CREDENTIALS_TABLE, updatedCredentials, {
          conflict: "employee_id",
        })
      );
    }

    // 3. One audit row per import. No national ID, no file contents.
    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: session.employeeId,
        action: IMPORT_ACTION,
        entity: IMPORT_ENTITY,
        entity_id: null,
        detail: {
          file: upload.fileName,
          added: plan.added.length,
          updated: plan.updated.length,
          keptExisting: plan.keptExisting.length,
          skipped: plan.skipped.length,
          rejected: rejected.length,
          credentialsFilled: filledCount,
          usedFileValue: changedIds.length,
          adjusted: plan.adjustments.length,
        },
      })
    );

    return c.json(
      {
        ok: true,
        summary: {
          added: plan.added.length,
          updated: plan.updated.length,
          keptExisting: plan.keptExisting.length,
          credentialsFilled: filledCount,
          skipped: plan.skipped.length,
          rejected: rejected.length,
        },
        skipped: plan.skipped,
        rejected,
        adjustments: plan.adjustments,
      },
      200
    );
  } catch (error) {
    logError("hr import confirm failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- GET /api/hr/employees/:id ------------------------------------------------

hrEmployees.get("/:id", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    const employee = await db.select(EMPLOYEES_TABLE, {
      columns:
        "id,employee_code,full_name,name_prefix,is_active,departments(name),positions(name)",
      filters: [["id", "eq", employeeId]],
      single: true,
    });
    if (!employee) return c.json({ ok: false, message: NOT_FOUND_MESSAGE }, 404);

    const credential = await db.select(CREDENTIALS_TABLE, {
      columns: "employee_id,national_id_enc",
      filters: [["employee_id", "eq", employeeId]],
      single: true,
    });

    const digits = credential ? await decryptStored(c.env, credential.national_id_enc) : null;
    const department = Array.isArray(employee.departments)
      ? employee.departments[0]
      : employee.departments;
    const position = Array.isArray(employee.positions)
      ? employee.positions[0]
      : employee.positions;

    return c.json(
      {
        ok: true,
        employee: {
          id: employee.id,
          employeeCode: employee.employee_code ?? null,
          namePrefix: employee.name_prefix ?? null,
          fullName: employee.full_name ?? null,
          departmentName: department?.name ?? null,
          positionName: position?.name ?? null,
          isActive: employee.is_active === true,
          nationalIdMasked: digits ? maskNationalId(digits) : null,
          nationalIdAvailable: Boolean(digits),
        },
      },
      200
    );
  } catch (error) {
    logError("hr employee read failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- Leave quotas -------------------------------------------------------------
// The HR side of the per-employee quota: read one year as a row per active leave
// type, then save the whole year in one PUT. An empty value deletes that type's
// row, which is how HR says "no quota" — zero days remains a real quota.

/** A year from a query/body value; the current Bangkok year when absent. */
function quotaYearOf(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return Number(bangkokToday().slice(0, 4));
  }
  const year = Number(raw);
  if (Number.isInteger(year) === false || year < QUOTA_YEAR_MIN || year > QUOTA_YEAR_MAX) {
    return null;
  }
  return year;
}

/** A saved quota in days, or null when the value is outside the allowed range. */
function quotaDaysOf(value) {
  const days = Number(value);
  if (Number.isFinite(days) === false) return null;
  if (days < QUOTA_DAYS_MIN || days > QUOTA_DAYS_MAX) return null;
  // Leave stores half days as 0.5, so a quota is a whole or half day only.
  if (Number.isInteger(days * 2) === false) return null;
  return Math.round(days * 10) / 10;
}

async function leaveTypeCatalog(db) {
  return db.select(LEAVE_TYPES_TABLE, {
    columns: "id,name,is_active",
    order: "name.asc",
  });
}

async function quotaRowsFor(db, employeeId, year) {
  return db.select(LEAVE_QUOTAS_TABLE, {
    columns: "leave_type_id,quota_days",
    filters: [
      ["employee_id", "eq", employeeId],
      ["year", "eq", year],
    ],
  });
}

/** One row per active leave type, with the quota or null. */
function quotaView(typeRows, quotaRows) {
  const quotas = new Map();
  for (const row of quotaRows) {
    const days = quotaDaysOf(row.quota_days);
    if (row.leave_type_id && days !== null) quotas.set(row.leave_type_id, days);
  }
  return typeRows
    .filter((row) => row.is_active !== false)
    .map((row) => ({
      leaveTypeId: row.id,
      name: row.name ?? "",
      quota: quotas.get(row.id) ?? null,
    }));
}

hrEmployees.get("/:id/leave-quotas", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  const year = quotaYearOf(new URL(c.req.raw.url).searchParams.get("year"));
  if (year === null) return c.json({ ok: false, message: QUOTA_MESSAGES.year }, 400);

  try {
    const db = createDb(c.env);
    const employee = await db.select(EMPLOYEES_TABLE, {
      columns: "id",
      filters: [["id", "eq", employeeId]],
      single: true,
    });
    if (!employee) return c.json({ ok: false, message: NOT_FOUND_MESSAGE }, 404);

    const [typeRows, quotaRows] = await Promise.all([
      leaveTypeCatalog(db),
      quotaRowsFor(db, employeeId, year),
    ]);

    c.header("Cache-Control", "no-store");
    return c.json({ ok: true, year, results: quotaView(typeRows, quotaRows) }, 200);
  } catch (error) {
    logError("employee leave quotas read failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

hrEmployees.put("/:id/leave-quotas", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }
  if (!isPlainObject(body)) return c.json({ ok: false, message: INVALID_MESSAGE }, 400);

  const year = quotaYearOf(body.year);
  if (year === null) return c.json({ ok: false, message: QUOTA_MESSAGES.year }, 400);
  if (!Array.isArray(body.quotas)) return c.json({ ok: false, message: INVALID_MESSAGE }, 400);

  // Validate the whole request before writing anything: a bad row never leaves
  // half a year saved.
  const entries = [];
  const seen = new Set();
  for (const entry of body.quotas) {
    if (!isPlainObject(entry)) return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
    if (!UUID_PATTERN.test(String(entry.leaveTypeId ?? ""))) {
      return c.json({ ok: false, message: QUOTA_MESSAGES.type }, 400);
    }
    if (seen.has(entry.leaveTypeId)) {
      return c.json({ ok: false, message: QUOTA_MESSAGES.duplicate }, 400);
    }
    seen.add(entry.leaveTypeId);

    // An empty value clears the quota; it is not zero days.
    if (entry.days === null || entry.days === undefined || entry.days === "") {
      entries.push({ leaveTypeId: entry.leaveTypeId, days: null });
      continue;
    }
    const days = quotaDaysOf(entry.days);
    if (days === null) return c.json({ ok: false, message: QUOTA_MESSAGES.days }, 400);
    entries.push({ leaveTypeId: entry.leaveTypeId, days });
  }

  try {
    const db = createDb(c.env);
    const session = c.get("hrSession");
    const employee = await db.select(EMPLOYEES_TABLE, {
      columns: "id",
      filters: [["id", "eq", employeeId]],
      single: true,
    });
    if (!employee) return c.json({ ok: false, message: NOT_FOUND_MESSAGE }, 404);

    const typeRows = await leaveTypeCatalog(db);
    const activeIds = new Set(
      typeRows.filter((row) => row.is_active !== false).map((row) => row.id)
    );
    for (const entry of entries) {
      if (!activeIds.has(entry.leaveTypeId)) {
        return c.json({ ok: false, message: QUOTA_MESSAGES.type }, 400);
      }
    }

    for (const entry of entries) {
      if (entry.days === null) {
        const removed = await db.remove(LEAVE_QUOTAS_TABLE, [
          ["employee_id", "eq", employeeId],
          ["leave_type_id", "eq", entry.leaveTypeId],
          ["year", "eq", year],
        ]);
        if (removed.error) throw new Error("leave quota delete failed");
        continue;
      }
      const saved = await db.upsert(
        LEAVE_QUOTAS_TABLE,
        {
          employee_id: employeeId,
          leave_type_id: entry.leaveTypeId,
          year,
          quota_days: entry.days,
          updated_at: new Date().toISOString(),
          updated_by: session.employeeId,
        },
        { conflict: "employee_id,leave_type_id,year", columns: null }
      );
      if (saved.error) throw new Error("leave quota save failed");
    }

    // One audit row per save, in the same shape as the other HR writes: ids and
    // the saved values, never a name or an address.
    await db.insert(AUDIT_TABLE, {
      actor_id: session.employeeId,
      action: QUOTA_ACTION,
      entity: QUOTA_ENTITY,
      entity_id: employeeId,
      detail: JSON.stringify({ year, quotas: entries }),
    });

    const quotaRows = await quotaRowsFor(db, employeeId, year);
    return c.json({ ok: true, year, results: quotaView(typeRows, quotaRows) }, 200);
  } catch (error) {
    logError("employee leave quotas save failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- POST /api/hr/employees/:id/reveal-national-id ----------------------------

hrEmployees.post("/:id/reveal-national-id", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  const throttled = await limited(c, RATE_LIMIT_REVEAL);
  if (throttled) return throttled;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    const credential = await db.select(CREDENTIALS_TABLE, {
      columns: "employee_id,national_id_enc",
      filters: [["employee_id", "eq", employeeId]],
      single: true,
    });

    const digits = credential ? await decryptStored(c.env, credential.national_id_enc) : null;
    if (!digits) {
      return c.json({ ok: false, message: NATIONAL_ID_UNAVAILABLE }, 404);
    }

    // The access record comes first: an ID that cannot be recorded is not
    // shown. The row names the viewer (actor_id) and the employee whose ID was
    // opened (entity_id), which is what the PDPA audit needs; it never holds
    // the digits themselves.
    const viewerId = c.get("hrSession").employeeId;
    const recorded = await db.insert(AUDIT_TABLE, {
      actor_id: viewerId,
      action: VIEW_AUDIT_ACTION,
      entity: VIEW_AUDIT_ENTITY,
      entity_id: employeeId,
      detail: null,
    });
    if (recorded.error) {
      logError("hr national id audit failed", new Error("audit insert failed"));
      return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
    }

    // One row per (viewer, day). The counter is incremented inside the
    // database by the function, so concurrent clicks cannot lose a count.
    const counted = await db.rpc(VIEW_COUNTER_FUNCTION, {
      p_viewer: viewerId,
      p_day: bangkokToday(),
    });
    if (counted.error) {
      // Fail closed: a view that cannot be counted is not shown.
      logError("hr national id view counter failed", new Error("rpc failed"));
      return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
    }

    return c.json({ ok: true, nationalId: digits }, 200);
  } catch (error) {
    logError("hr employee reveal failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// --- PIN and reset code issuance -------------------------------------------
// The generated values are returned once, in the response body. Only the hash
// is written: the PIN as HMAC-SHA256 with PIN_PEPPER, the reset code as
// HMAC-SHA256 with PIN_RESET_SECRET, both over "<employeeId>:<value>". The
// audit rows carry the action only, never the value.

// The largest multiple of 10 that fits in a uint32, so modulo is unbiased.
const RANDOM_UINT32_LIMIT = 4_000_000_000;

/** Cryptographically random decimal digits (leading zeros kept). */
function randomDigits(length) {
  let out = "";
  const buffer = new Uint32Array(1);
  while (out.length < length) {
    crypto.getRandomValues(buffer);
    if (buffer[0] >= RANDOM_UINT32_LIMIT) continue;
    out += String(buffer[0] % 10);
  }
  return out;
}

/** A random PIN that also satisfies the rules the employee's own PIN follows. */
function randomInitialPin() {
  let pin = randomDigits(INITIAL_PIN_DIGITS);
  while (!validatePin(pin).ok) pin = randomDigits(INITIAL_PIN_DIGITS);
  return pin;
}

/** Reads the employee and refuses missing or inactive rows before any write. */
async function loadActiveEmployee(db, employeeId) {
  const employee = await db.select(EMPLOYEES_TABLE, {
    columns: "id,employee_code,full_name,is_active",
    filters: [["id", "eq", employeeId]],
    single: true,
  });
  if (!employee) return { status: 404, message: NOT_FOUND_MESSAGE };
  if (employee.is_active !== true) return { status: 400, message: INACTIVE_MESSAGE };
  return { employee };
}

// POST /api/hr/employees/:id/initial-pin
hrEmployees.post("/:id/initial-pin", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  const throttled = await limited(c, RATE_LIMIT_INITIAL_PIN);
  if (throttled) return throttled;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    const found = await loadActiveEmployee(db, employeeId);
    if (found.message) return c.json({ ok: false, message: found.message }, found.status);

    const pin = randomInitialPin();
    const nowIso = new Date().toISOString();
    const hash = await pinHash(getRequiredEnv(c.env, "PIN_PEPPER"), employeeId, pin);

    // Upsert so an employee whose credential row is missing still gets a PIN.
    // The lock counters are cleared: the HR-issued PIN is the first way in.
    ensureOk(
      await db.upsert(
        CREDENTIALS_TABLE,
        {
          employee_id: employeeId,
          pin_hash: hash,
          pin_set_at: nowIso,
          must_change_pin: true,
          failed_attempts: 0,
          locked_until: null,
          updated_at: nowIso,
        },
        { conflict: "employee_id", columns: "employee_id" }
      )
    );

    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: c.get("hrSession").employeeId,
        action: INITIAL_PIN_ACTION,
        entity: "employee",
        entity_id: employeeId,
        detail: null,
      })
    );

    return c.json(
      {
        ok: true,
        employeeId,
        employeeCode: found.employee.employee_code ?? null,
        pin,
        mustChangePin: true,
      },
      200
    );
  } catch (error) {
    logError("hr initial pin failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

// POST /api/hr/employees/:id/reset-code
hrEmployees.post("/:id/reset-code", async (c) => {
  const denied = await guard(c);
  if (denied) return denied;
  const throttled = await limited(c, RATE_LIMIT_RESET_CODE);
  if (throttled) return throttled;

  const employeeId = c.req.param("id");
  if (!UUID_PATTERN.test(employeeId)) {
    return c.json({ ok: false, message: INVALID_MESSAGE }, 400);
  }

  try {
    const db = createDb(c.env);
    const found = await loadActiveEmployee(db, employeeId);
    if (found.message) return c.json({ ok: false, message: found.message }, found.status);

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + RESET_CODE_TTL_MS).toISOString();
    const code = randomDigits(RESET_CODE_DIGITS);
    const codeHash = await hmacSha256Hex(
      getRequiredEnv(c.env, "PIN_RESET_SECRET"),
      `${employeeId}:${code}`
    );

    // Codes already issued to this employee stop working before the new one
    // exists, so only the newest row can ever verify.
    ensureOk(
      await db.update(
        RESET_CODES_TABLE,
        { used_at: nowIso },
        [
          ["employee_id", "eq", employeeId],
          ["used_at", "is", null],
        ]
      )
    );

    ensureOk(
      await db.insert(RESET_CODES_TABLE, {
        employee_id: employeeId,
        code_hash: codeHash,
        created_by: c.get("hrSession").employeeId,
        created_at: nowIso,
        expires_at: expiresAt,
        used_at: null,
        attempts: 0,
      })
    );

    ensureOk(
      await db.insert(AUDIT_TABLE, {
        actor_id: c.get("hrSession").employeeId,
        action: RESET_CODE_ACTION,
        entity: "employee",
        entity_id: employeeId,
        detail: null,
      })
    );

    return c.json(
      {
        ok: true,
        employeeId,
        employeeCode: found.employee.employee_code ?? null,
        code,
        expiresAt,
        singleUse: true,
      },
      200
    );
  } catch (error) {
    logError("hr reset code failed", error);
    return c.json({ ok: false, message: SAVE_ERROR_MESSAGE }, 500);
  }
});

export default hrEmployees;
