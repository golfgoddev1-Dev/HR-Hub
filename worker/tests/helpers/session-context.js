// Test doubles keep one table per array. The worker reads the session row with
// its employee, PIN flag and admin rows embedded in one PostgREST answer, so
// these helpers build that same shape for the fakes.

/**
 * A session row the way PostgREST returns it for SESSION_CONTEXT_SELECT.
 * `flags` says which admin rows the employee has and whether the HR-issued PIN
 * is still unused.
 */
export function sessionContext(row, flags = {}) {
  const employee = flags.employee ?? { id: row.employee_id, is_active: true };
  const ownerId = employee.id ?? row.employee_id;
  const adminRow = (has) => (has === true ? { employee_id: ownerId } : null);
  return {
    ...row,
    employees: {
      id: ownerId,
      is_active: employee.is_active !== false,
      employee_credentials:
        flags.mustChangePin === true ? { must_change_pin: true } : null,
      hr_admins: adminRow(flags.hr),
      meeting_admins: adminRow(flags.meeting),
      system_admins: adminRow(flags.system),
    },
  };
}

/**
 * Rows for a fake GET: the session read is the one table that arrives with its
 * context embedded, every other table is returned as it is.
 */
export function rowsForTable(table, rows, tables = {}) {
  if (table !== "auth_sessions") return rows;
  return rows.map((row) => sessionContextFromTables(row, tables));
}

/** The same shape, read from a fake's table map (employees, hr_admins, ...). */
export function sessionContextFromTables(row, tables = {}) {
  const employee = (tables.employees ?? []).find((item) => item.id === row.employee_id);
  if (!employee) return row;
  const credential = (tables.employee_credentials ?? []).find(
    (item) => item.employee_id === employee.id
  );
  const hasRow = (table) =>
    (tables[table] ?? []).some((item) => item.employee_id === employee.id);
  return sessionContext(row, {
    employee,
    mustChangePin: credential?.must_change_pin === true,
    hr: hasRow("hr_admins"),
    meeting: hasRow("meeting_admins"),
    system: hasRow("system_admins"),
  });
}
