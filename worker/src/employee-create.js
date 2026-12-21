// Creating employees: the rules shared by the import confirm step
// (src/routes/hr-employees.js) and the single "add employee" form
// (src/routes/employee-directory.js), so both paths validate, de-duplicate and
// write a new person the same way.
//
// - validation is validateRow() from the import, cell for cell;
// - an employee code is unique across every row, active or not;
// - a national ID is unique by its peppered hash across every credential row;
// - a new row is always active; the credential row carries the hash and the
//   encrypted value only, never a PIN: the first PIN is issued by HR on
//   /hr/employees/password (POST /api/hr/employees/:id/initial-pin).

import { getRequiredEnv } from "./env.js";
import { nationalIdHash } from "./national-id.js";
import { decryptNationalId, encryptNationalId } from "./import/national-id-crypto.js";

export const EMPLOYEES_TABLE = "employees";
export const CREDENTIALS_TABLE = "employee_credentials";
const DEPARTMENTS_TABLE = "departments";
const PREFIXES_TABLE = "name_prefixes";

export const NO_PREFIXES_MESSAGE = "ยังไม่มีรายการคำนำหน้าในระบบ กรุณาแจ้งผู้ดูแล";
export const NO_DEPARTMENTS_MESSAGE = "ยังไม่มีรายการแผนกในระบบ กรุณาแจ้งผู้ดูแล";

/**
 * The employee ids that already own each hash. Chunked because a 500-row file
 * would otherwise put hundreds of 64-character values into one query string.
 */
const HASH_LOOKUP_CHUNK = 100;

export async function findHashOwners(db, hashes) {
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

/**
 * Prefixes, departments, the employees already holding the given codes and
 * their credentials, plus the hash/decrypt helpers. `codes` are the employee
 * codes about to be written.
 */
export async function loadCreationContext(env, db, codes) {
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

  const unique = [...new Set(codes.map((code) => String(code ?? "").trim()).filter(Boolean))];

  const employees = unique.length
    ? await db.select(EMPLOYEES_TABLE, {
        columns: "id,employee_code,full_name,name_prefix,department_id,is_active",
        filters: [["employee_code", "in", unique]],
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

/** The employees row a new person gets: always active. */
export function newEmployeeRow({ employeeCode, prefix, name, departmentId }) {
  return {
    employee_code: employeeCode,
    name_prefix: prefix,
    full_name: name,
    department_id: departmentId,
    is_active: true,
  };
}

/**
 * The credential payload: employee_id, the hash, the encrypted value and
 * updated_at only. pin_hash, pin_set_at, failed_attempts and locked_until are
 * never sent, so an upsert merging into an existing row cannot erase a PIN or
 * a lock.
 */
export async function credentialRow(env, { employeeId, hash, nationalId, nowIso }) {
  if (!employeeId) throw new Error("missing employee id");
  return {
    employee_id: employeeId,
    national_id_hash: hash,
    national_id_enc: await encryptNationalId(encKey(env), nationalId),
    updated_at: nowIso,
  };
}
