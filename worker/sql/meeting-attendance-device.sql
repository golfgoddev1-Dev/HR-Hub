-- Records which browser sent each QR registration, so the meeting controller can
-- see when one phone registered several people. It is a random id the page keeps
-- in localStorage, not a fingerprint, and it never decides whether a person may
-- register. Nullable: older rows and browsers that block storage have none.
--
-- Run this in Supabase BEFORE deploying the Worker that writes device_id.
-- Safe to run more than once.

alter table public.meeting_attendance
  add column if not exists device_id uuid;
