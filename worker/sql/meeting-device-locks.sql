-- Meeting device lock: one active lock per (session, device fingerprint).
-- Run once in the Supabase SQL editor before deploying the Worker.
create table if not exists public.meeting_device_locks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.meeting_sessions(id) on delete cascade,
  device_fingerprint text not null check (device_fingerprint ~ '^[0-9a-f]{64}$'),
  employee_id uuid references public.employees(id) on delete set null,
  locked_at timestamptz not null default now(),
  unlocked_at timestamptz,
  unlocked_by uuid references public.employees(id) on delete set null
);

-- Only one *active* lock per device per session; an unlocked row is history.
create unique index if not exists meeting_device_locks_active_key
  on public.meeting_device_locks (session_id, device_fingerprint)
  where unlocked_at is null;

create index if not exists meeting_device_locks_session_idx
  on public.meeting_device_locks (session_id)
  where unlocked_at is null;

alter table public.meeting_device_locks enable row level security;
