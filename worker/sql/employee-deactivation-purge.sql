-- Employee resignation: deactivation date, retention setting and permanent
-- erasure after the retention period.
--
-- NOT run by the Worker. Run once in the Supabase SQL editor, AFTER a database
-- backup and BEFORE deploying the Worker that reads these objects. Every
-- statement is idempotent, so running the file twice changes nothing more.
--
-- What this file adds:
--   1. employees.deactivated_at (timestamptz, null while active);
--   2. a backfill: people already inactive start their clock now (at deploy),
--      never at some guessed past date;
--   3. a trigger that keeps deactivated_at in step with is_active on every
--      write path (directory PATCH, import, manual SQL);
--   4. leave_settings.employee_purge_days, HR-editable, 30..3650, default 365;
--   5. two functions the daily 02:00 UTC maintenance calls through PostgREST:
--      employee_purge_preflight (read-only: eligibility + certificate links)
--      and purge_inactive_employee (re-checks eligibility under a row lock and
--      erases the person and all their rows in ONE transaction, plus one
--      audit row with ids and counts only).
--
-- It does not touch worker/sql/leave-retention-settings.sql or
-- worker/sql/employee-credentials-must-change-pin.sql.

-- One transaction: a failure anywhere (for example while re-creating the
-- trigger) leaves the database exactly as it was.
begin;

-- 1. The deactivation date ---------------------------------------------------

alter table public.employees
  add column if not exists deactivated_at timestamptz;

-- 2. Keep the date in step with the flag on every write path ----------------
-- active -> inactive: the date is the database clock, never a value a caller
--   sends, so a write cannot backdate someone into an early erasure;
-- inactive -> inactive: the first date is kept, so a repeated save cannot
--   restart or shorten the clock;
-- any -> active: the date is cleared, which cancels a scheduled erasure.

create or replace function public.employees_track_deactivation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
begin
  if new.is_active then
    new.deactivated_at := null;
  elsif tg_op = 'INSERT' then
    new.deactivated_at := now();
  elsif old.is_active then
    new.deactivated_at := now();
  else
    new.deactivated_at := coalesce(old.deactivated_at, now());
  end if;
  return new;
end;
$function$;

drop trigger if exists employees_track_deactivation on public.employees;

create trigger employees_track_deactivation
  before insert or update of is_active, deactivated_at on public.employees
  for each row execute function public.employees_track_deactivation();

-- 3. Backfill ---------------------------------------------------------------
-- Runs with the trigger above already active, so no write in between can
-- leave an inactive row undated. Rows already inactive start the retention clock at deploy time. Active rows
-- never carry a date.

update public.employees
  set deactivated_at = now()
  where is_active = false and deactivated_at is null;

update public.employees
  set deactivated_at = null
  where is_active = true and deactivated_at is not null;

-- The daily job looks up the oldest inactive rows first.
create index if not exists employees_deactivated_at_idx
  on public.employees (deactivated_at)
  where is_active = false;

-- The erasure deletes by these keys; without them each purge scans the table.
create index if not exists approval_tokens_approver_employee_id_idx
  on public.approval_tokens (approver_employee_id);
create index if not exists decision_email_jobs_recipient_employee_id_idx
  on public.decision_email_jobs (recipient_employee_id);
create index if not exists employee_approvers_approver_id_idx
  on public.employee_approvers (approver_id);
create index if not exists department_approvers_employee_id_idx
  on public.department_approvers (employee_id);
create index if not exists meeting_attendance_employee_id_idx
  on public.meeting_attendance (employee_id);
create index if not exists meeting_roster_employee_id_idx
  on public.meeting_roster (employee_id);
create index if not exists pin_reset_codes_created_by_idx
  on public.pin_reset_codes (created_by);
create index if not exists notification_logs_recipient_email_lower_idx
  on public.notification_logs (lower(recipient_email));

-- 4. The retention setting --------------------------------------------------
-- Same single-row leave_settings table the other retention values use.

alter table public.leave_settings
  add column if not exists employee_purge_days integer not null default 365;

alter table public.leave_settings
  drop constraint if exists leave_settings_employee_purge_days_check;

alter table public.leave_settings
  add constraint leave_settings_employee_purge_days_check
  check (employee_purge_days between 30 and 3650);

-- 5. Eligibility, preflight and erasure -------------------------------------
-- One rule, used by both functions. NULL means "may be erased now"; anything
-- else is the reason it may not. Someone who still holds a role or is still
-- somebody's approver is never erased: the job skips them and logs the reason.

-- How long a resigned person is really kept: the longer of HR's erase window
-- and the leave-record retention period, read now (not when they left), so a
-- later change to either setting applies to everyone already waiting. A
-- missing leave_settings row counts as the Worker's default of 730 days.
create or replace function public.employee_purge_window(p_retention_days integer)
returns integer
language sql
stable
set search_path = pg_catalog, public
as $function$
  select greatest(
    p_retention_days,
    coalesce((select s.leave_retention_days from public.leave_settings s where s.id = 1), 730)
  );
$function$;

create or replace function public.employee_purge_blocker(
  p_employee_id uuid,
  p_retention_days integer
)
returns text
language sql
stable
set search_path = pg_catalog, public
as $function$
  select case
    when p_retention_days is null
      or p_retention_days < 30
      or p_retention_days > 3650 then 'invalid_retention'
    when e.id is null then 'not_found'
    when e.is_active then 'active'
    when e.deactivated_at is null then 'no_deactivation_date'
    when e.deactivated_at >= now() - make_interval(days => public.employee_purge_window(p_retention_days)) then 'within_retention'
    when exists (select 1 from public.hr_admins a where a.employee_id = e.id) then 'hr_admin'
    when exists (select 1 from public.system_admins a where a.employee_id = e.id) then 'system_admin'
    when exists (select 1 from public.meeting_admins a where a.employee_id = e.id) then 'meeting_admin'
    when exists (
      select 1 from public.employee_approvers a
      where a.approver_id = e.id and a.is_active
    ) then 'approver'
    when exists (
      select 1 from public.department_approvers a
      where a.employee_id = e.id and a.is_active
    ) then 'approver'
    -- Someone else's request still waiting for this person: erasing them would
    -- leave that request with no approver at all.
    when exists (
      select 1 from public.leave_requests r
      where r.approver_id = e.id and r.status = 'pending' and r.employee_id <> e.id
    ) then 'pending_approvals'
    else null
  end
  from (select p_employee_id as id) as wanted
  left join public.employees e on e.id = wanted.id;
$function$;

-- Read-only shortlist for the daily job: up to p_limit eligible ids, oldest
-- deactivation first, plus a count per reason for everyone past the window who
-- is blocked. Filtering here (not in the Worker) keeps people who are still an
-- admin or approver from taking every slot of every run, so eligible people
-- behind them are never starved. Each id is still re-checked by the preflight
-- and again, under a row lock, by purge_inactive_employee.
create or replace function public.employee_purge_candidates(
  p_retention_days integer,
  p_limit integer
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $function$
  with due as (
    select e.id,
           e.deactivated_at,
           public.employee_purge_blocker(e.id, p_retention_days) as reason
      from public.employees e
     where e.is_active = false
       and e.deactivated_at is not null
       and p_retention_days between 30 and 3650
       and e.deactivated_at < now() - make_interval(days => public.employee_purge_window(p_retention_days))
  )
  select jsonb_build_object(
    'ids', coalesce((
      select jsonb_agg(picked.id order by picked.deactivated_at, picked.id)
        from (
          select id, deactivated_at from due
           where reason is null
           order by deactivated_at, id
           limit greatest(0, least(coalesce(p_limit, 0), 50))
        ) as picked
    ), '[]'::jsonb),
    'blocked', coalesce((
      select jsonb_object_agg(counted.reason, counted.total)
        from (
          select reason, count(*) as total from due
           where reason is not null
           group by reason
        ) as counted
    ), '{}'::jsonb)
  );
$function$;

-- Read-only. Returns the eligibility and the stored certificate links of the
-- person's own leave requests, so the Worker can remove the Storage objects
-- BEFORE any row is deleted.
create or replace function public.employee_purge_preflight(
  p_employee_id uuid,
  p_retention_days integer
)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $function$
declare
  v_reason text;
  v_links jsonb;
begin
  v_reason := public.employee_purge_blocker(p_employee_id, p_retention_days);
  if v_reason is not null then
    return jsonb_build_object('eligible', false, 'reason', v_reason, 'certificates', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(r.medical_certificate_url), '[]'::jsonb)
    into v_links
    from public.leave_requests r
    where r.employee_id = p_employee_id
      and r.medical_certificate_url is not null;

  return jsonb_build_object('eligible', true, 'reason', null, 'certificates', v_links);
end;
$function$;

-- The erasure. A PostgREST RPC call is one transaction: if any statement below
-- fails (for example a foreign key this file does not know about), everything
-- rolls back and the person stays whole for the next run. Never half-deleted.
create or replace function public.purge_inactive_employee(
  p_employee_id uuid,
  p_retention_days integer
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_reason text;
  v_email text;
  v_leave_ids uuid[];
  v_attendance_ids uuid[];
  v_leave_requests integer := 0;
  v_attendance integer := 0;
  v_roster integer := 0;
  v_notifications integer := 0;
  v_quotas integer := 0;
  v_sessions integer := 0;
  v_counts jsonb;
begin
  -- Lock first, then decide: a reactivation running at the same moment either
  -- waits for this transaction or makes the re-check below refuse.
  perform 1 from public.employees where id = p_employee_id for update;

  v_reason := public.employee_purge_blocker(p_employee_id, p_retention_days);
  if v_reason is not null then
    return jsonb_build_object('status', 'skipped', 'reason', v_reason);
  end if;

  select e.email into v_email from public.employees e where e.id = p_employee_id;

  select coalesce(array_agg(r.id), '{}'::uuid[]) into v_leave_ids
    from public.leave_requests r where r.employee_id = p_employee_id;
  select coalesce(array_agg(m.id), '{}'::uuid[]) into v_attendance_ids
    from public.meeting_attendance m where m.employee_id = p_employee_id;

  -- Children of the person's leave requests, and rows addressed to them.
  delete from public.approval_tokens
    where leave_request_id = any(v_leave_ids) or approver_employee_id = p_employee_id;
  delete from public.leave_action_links
    where leave_request_id = any(v_leave_ids) or approver_id = p_employee_id;
  delete from public.decision_email_jobs
    where leave_request_id = any(v_leave_ids) or recipient_employee_id = p_employee_id;
  delete from public.notification_queue
    where leave_request_id = any(v_leave_ids) or employee_id = p_employee_id;
  get diagnostics v_notifications = row_count;
  -- Mail log rows. Their own requests' rows go. Rows addressed to them with
  -- no request go too, when no other employee shares the address. Rows that
  -- belong to someone else's request stay (that person's record) with the
  -- address replaced, so nothing of this person remains in them.
  delete from public.notification_logs
    where leave_request_id = any(v_leave_ids);
  if v_email is not null and length(trim(v_email)) > 0
     and not exists (
       select 1 from public.employees o
       where o.id <> p_employee_id and lower(trim(o.email)) = lower(trim(v_email))
     ) then
    delete from public.notification_logs
      where leave_request_id is null
        and lower(recipient_email) = lower(trim(v_email));
    update public.notification_logs
      set recipient_email = 'erased'
      where leave_request_id is not null
        and lower(recipient_email) = lower(trim(v_email));
  end if;
  delete from public.legacy_import_map
    where target_id = p_employee_id
       or target_id = any(v_leave_ids)
       or target_id = any(v_attendance_ids);

  -- The rows that RESTRICT (or have no ON DELETE) the employee delete.
  delete from public.leave_requests where employee_id = p_employee_id;
  get diagnostics v_leave_requests = row_count;
  delete from public.meeting_attendance where employee_id = p_employee_id;
  get diagnostics v_attendance = row_count;
  delete from public.meeting_roster where employee_id = p_employee_id;
  get diagnostics v_roster = row_count;
  delete from public.national_id_view_log where viewer_id = p_employee_id;
  -- created_by is NOT NULL with no ON DELETE: reset codes this person once
  -- issued to others must go too (they are short-lived, one-time codes).
  delete from public.pin_reset_codes where employee_id = p_employee_id or created_by = p_employee_id;

  -- Rows that would CASCADE anyway, deleted explicitly so the erasure does not
  -- depend on how each constraint was declared.
  delete from public.employee_leave_quotas where employee_id = p_employee_id;
  get diagnostics v_quotas = row_count;
  delete from public.employee_credentials where employee_id = p_employee_id;
  delete from public.auth_sessions where employee_id = p_employee_id;
  get diagnostics v_sessions = row_count;
  delete from public.push_subscriptions where employee_id = p_employee_id;
  delete from public.employee_approvers where employee_id = p_employee_id or approver_id = p_employee_id;
  delete from public.department_approvers where employee_id = p_employee_id;
  delete from public.department_shift_leads where employee_id = p_employee_id;

  -- One-off backup copies that still hold this person's name or attendance.
  if to_regclass('public.backup_meeting_attendance_20261102') is not null then
    execute 'delete from public.backup_meeting_attendance_20261102 where employee_id = $1'
      using p_employee_id;
  end if;
  if to_regclass('public.employees_fullname_backup_20261111') is not null then
    execute 'delete from public.employees_fullname_backup_20261111 where id = $1'
      using p_employee_id;
  end if;

  delete from public.employees where id = p_employee_id;

  v_counts := jsonb_build_object(
    'leaveRequests', v_leave_requests,
    'meetingAttendance', v_attendance,
    'meetingRoster', v_roster,
    'notifications', v_notifications,
    'leaveQuotas', v_quotas,
    'sessions', v_sessions
  );

  -- One audit row per erasure: the internal id, the window used and counts.
  -- No name, no employee code, no email, no national ID.
  insert into public.audit_logs (actor_id, action, entity, entity_id, detail)
  values (
    null,
    'employee_purged',
    'employee',
    p_employee_id,
    jsonb_build_object(
      'retentionDays', p_retention_days,
      'effectiveDays', public.employee_purge_window(p_retention_days),
      'counts', v_counts
    )
  );

  return jsonb_build_object('status', 'purged', 'counts', v_counts);
end;
$function$;

-- Only the Worker's service role may call these; the public API roles may not.
revoke all on function public.employee_purge_window(integer) from public, anon, authenticated;
revoke all on function public.employee_purge_blocker(uuid, integer) from public, anon, authenticated;
revoke all on function public.employee_purge_candidates(integer, integer) from public, anon, authenticated;
revoke all on function public.employee_purge_preflight(uuid, integer) from public, anon, authenticated;
revoke all on function public.purge_inactive_employee(uuid, integer) from public, anon, authenticated;
revoke all on function public.employees_track_deactivation() from public, anon, authenticated;
grant execute on function public.employee_purge_window(integer) to service_role;
grant execute on function public.employee_purge_blocker(uuid, integer) to service_role;
grant execute on function public.employee_purge_candidates(integer, integer) to service_role;
grant execute on function public.employee_purge_preflight(uuid, integer) to service_role;
grant execute on function public.purge_inactive_employee(uuid, integer) to service_role;

commit;
