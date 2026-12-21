// Resignation = deactivation. What has to be true before HR may switch an
// employee off, and what switching off does on top of the employees row.
//
// Refused (409, with a Thai message naming what blocks it):
// - deactivating your own account (you would sign yourself out mid-save);
// - the last active HR admin, or the last active system admin;
// - the only usable leave approver of a department that still has other
//   active people, or of an active employee with no other usable approver
//   (personal or department).
//
// Done after the employees row is saved:
// - every live session of the person is revoked (sign-in itself is already
//   refused for an inactive employee by /api/auth/login and src/session.js);
// - every active approver row naming the person is switched off, the same way
//   the admin permission page revokes the approver flag. Rows are kept, never
//   deleted, so a pending request still points at a real row.
//
// Nothing here reads or logs a name, email or national ID; the error message
// names departments and employee codes only, which HR already sees.

import {
  DEPARTMENT_APPROVERS_TABLE,
  EMPLOYEE_APPROVERS_TABLE,
  activeEmployeeIds,
  approverDeactivation,
} from "./leave-approvers.js";
import { ensureOk } from "./http.js";

const EMPLOYEES_TABLE = "employees";
const DEPARTMENTS_TABLE = "departments";
const SESSIONS_TABLE = "auth_sessions";
const HR_ADMINS_TABLE = "hr_admins";
const SYSTEM_ADMINS_TABLE = "system_admins";

const ADMIN_ROW_LIMIT = 500;
const APPROVER_ROW_LIMIT = 5000;
const NAMES_IN_MESSAGE = 5;

export const DEACTIVATION_MESSAGES = Object.freeze({
  self: "ปิดการใช้งานบัญชีของตนเองไม่ได้ กรุณาให้เจ้าหน้าที่ฝ่ายบุคคลคนอื่นเป็นผู้ดำเนินการ",
  lastHrAdmin:
    "ปิดการใช้งานไม่ได้ เพราะพนักงานคนนี้เป็นเจ้าหน้าที่ฝ่ายบุคคล (HR) คนสุดท้ายที่ยังใช้งานอยู่ กรุณาให้ผู้ดูแลระบบเพิ่มสิทธิ์ HR ให้คนอื่นก่อน",
  lastSystemAdmin:
    "ปิดการใช้งานไม่ได้ เพราะพนักงานคนนี้เป็นผู้ดูแลระบบคนสุดท้ายที่ยังใช้งานอยู่ กรุณาเพิ่มผู้ดูแลระบบคนอื่นก่อน",
  soleApprover: (parts) =>
    `ปิดการใช้งานไม่ได้ เพราะพนักงานคนนี้เป็นผู้อนุมัติการลาคนเดียวของ${parts.join(" และ ")} กรุณาเพิ่มผู้อนุมัติคนอื่นที่หน้า “ผู้อนุมัติ” ก่อน`,
});

function ids(rows, column) {
  return [
    ...new Set(
      (Array.isArray(rows) ? rows : [])
        .map((row) => row?.[column])
        .filter((id) => typeof id === "string" && id.length > 0)
    ),
  ];
}

function listText(values) {
  const shown = values.slice(0, NAMES_IN_MESSAGE).join(", ");
  const more = values.length - NAMES_IN_MESSAGE;
  return more > 0 ? `${shown} และอีก ${more} รายการ` : shown;
}

/** Members of `table` other than `employeeId` that are still active employees. */
async function otherActiveMembers(db, table, employeeId) {
  const rows = await db.select(table, { columns: "employee_id", limit: ADMIN_ROW_LIMIT });
  const others = ids(rows, "employee_id").filter((id) => id !== employeeId);
  return (await activeEmployeeIds(db, others)).size;
}

async function isMember(db, table, employeeId) {
  const row = await db.select(table, {
    columns: "employee_id",
    filters: [["employee_id", "eq", employeeId]],
    single: true,
  });
  return row !== null;
}

/**
 * Departments and employees that would be left with nobody usable to approve
 * their leave if `employeeId` stopped being an approver.
 */
export async function orphanedByApprover(db, employeeId) {
  const [departmentRows, personalRows] = await Promise.all([
    db.select(DEPARTMENT_APPROVERS_TABLE, {
      columns: "department_id",
      filters: [
        ["employee_id", "eq", employeeId],
        ["is_active", "eq", true],
      ],
      limit: APPROVER_ROW_LIMIT,
    }),
    db.select(EMPLOYEE_APPROVERS_TABLE, {
      columns: "employee_id",
      filters: [
        ["approver_id", "eq", employeeId],
        ["is_active", "eq", true],
      ],
      limit: APPROVER_ROW_LIMIT,
    }),
  ]);

  const departmentIds = ids(departmentRows, "department_id");
  const subjectIds = ids(personalRows, "employee_id").filter((id) => id !== employeeId);
  if (departmentIds.length === 0 && subjectIds.length === 0) {
    return { departments: [], employees: [] };
  }

  // The people the approval would move to, and the subjects themselves.
  const subjects = subjectIds.length
    ? await db.select(EMPLOYEES_TABLE, {
        columns: "id,employee_code,department_id,is_active",
        filters: [["id", "in", subjectIds]],
      })
    : [];
  const activeSubjects = subjects.filter((row) => row?.is_active === true);

  const allDepartmentIds = [
    ...new Set([...departmentIds, ...ids(activeSubjects, "department_id")]),
  ];
  const [departmentApprovers, personalApprovers] = await Promise.all([
    allDepartmentIds.length
      ? db.select(DEPARTMENT_APPROVERS_TABLE, {
          columns: "department_id,employee_id",
          filters: [
            ["department_id", "in", allDepartmentIds],
            ["is_active", "eq", true],
          ],
          limit: APPROVER_ROW_LIMIT,
        })
      : [],
    activeSubjects.length
      ? db.select(EMPLOYEE_APPROVERS_TABLE, {
          columns: "employee_id,approver_id",
          filters: [
            ["employee_id", "in", ids(activeSubjects, "id")],
            ["is_active", "eq", true],
          ],
          limit: APPROVER_ROW_LIMIT,
        })
      : [],
  ]);

  const usable = await activeEmployeeIds(db, [
    ...ids(departmentApprovers, "employee_id"),
    ...ids(personalApprovers, "approver_id"),
  ]);
  usable.delete(employeeId);

  const departmentHasOther = (departmentId, applicantId = null) =>
    departmentApprovers.some(
      (row) =>
        row.department_id === departmentId &&
        row.employee_id !== applicantId &&
        usable.has(row.employee_id)
    );

  // A department only needs an approver while someone else still works there.
  let blockedDepartments = departmentIds.filter((id) => !departmentHasOther(id));
  if (blockedDepartments.length > 0) {
    const members = await db.select(EMPLOYEES_TABLE, {
      columns: "department_id",
      filters: [
        ["department_id", "in", blockedDepartments],
        ["is_active", "eq", true],
        ["id", "neq", employeeId],
      ],
    });
    const staffed = new Set(ids(members, "department_id"));
    blockedDepartments = blockedDepartments.filter((id) => staffed.has(id));
  }

  const blockedEmployees = activeSubjects.filter((subject) => {
    const personal = personalApprovers.some(
      (row) =>
        row.employee_id === subject.id &&
        row.approver_id !== subject.id &&
        usable.has(row.approver_id)
    );
    if (personal) return false;
    return !(subject.department_id && departmentHasOther(subject.department_id, subject.id));
  });

  let departmentNames = [];
  if (blockedDepartments.length > 0) {
    const rows = await db.select(DEPARTMENTS_TABLE, {
      columns: "id,name",
      filters: [["id", "in", blockedDepartments]],
    });
    departmentNames = blockedDepartments.map(
      (id) => rows.find((row) => row.id === id)?.name ?? "ไม่ทราบชื่อแผนก"
    );
  }

  return {
    departments: departmentNames,
    employees: blockedEmployees.map((row) => row.employee_code || "ไม่มีรหัส"),
  };
}

/**
 * Why `employeeId` may not be deactivated by `actorId`, or null when nothing
 * blocks it. Returns { code, message }.
 */
export async function deactivationBlocker(db, { employeeId, actorId }) {
  if (employeeId === actorId) {
    return { code: "deactivate_self", message: DEACTIVATION_MESSAGES.self };
  }

  const [hrAdmin, systemAdmin] = await Promise.all([
    isMember(db, HR_ADMINS_TABLE, employeeId),
    isMember(db, SYSTEM_ADMINS_TABLE, employeeId),
  ]);
  if (hrAdmin && (await otherActiveMembers(db, HR_ADMINS_TABLE, employeeId)) === 0) {
    return { code: "last_hr_admin", message: DEACTIVATION_MESSAGES.lastHrAdmin };
  }
  if (systemAdmin && (await otherActiveMembers(db, SYSTEM_ADMINS_TABLE, employeeId)) === 0) {
    return { code: "last_system_admin", message: DEACTIVATION_MESSAGES.lastSystemAdmin };
  }

  const orphaned = await orphanedByApprover(db, employeeId);
  const parts = [];
  if (orphaned.departments.length > 0) parts.push(`แผนก ${listText(orphaned.departments)}`);
  if (orphaned.employees.length > 0) parts.push(`พนักงานรหัส ${listText(orphaned.employees)}`);
  if (parts.length > 0) {
    return {
      code: "sole_approver",
      message: DEACTIVATION_MESSAGES.soleApprover(parts),
      departments: orphaned.departments,
      employees: orphaned.employees,
    };
  }
  return null;
}

function countOf(result) {
  return Array.isArray(result?.data) ? result.data.length : 0;
}

/**
 * Runs after the employees row is saved inactive: revokes every live session
 * and switches off every active approver row naming the person. Returns the
 * counts for the audit row (numbers only).
 */
export async function applyDeactivation(db, employeeId, nowIso) {
  const sessions = ensureOk(
    await db.update(
      SESSIONS_TABLE,
      { revoked_at: nowIso },
      [
        ["employee_id", "eq", employeeId],
        ["revoked_at", "is", null],
      ],
      { returning: true, columns: "id" }
    )
  );

  const patch = approverDeactivation().patch;
  const personal = ensureOk(
    await db.update(
      EMPLOYEE_APPROVERS_TABLE,
      patch,
      [
        ["approver_id", "eq", employeeId],
        ["is_active", "eq", true],
      ],
      { returning: true, columns: "id" }
    )
  );
  const department = ensureOk(
    await db.update(
      DEPARTMENT_APPROVERS_TABLE,
      patch,
      [
        ["employee_id", "eq", employeeId],
        ["is_active", "eq", true],
      ],
      { returning: true, columns: "id" }
    )
  );

  return {
    sessionsRevoked: countOf(sessions),
    approverRowsDeactivated: countOf(personal) + countOf(department),
  };
}
