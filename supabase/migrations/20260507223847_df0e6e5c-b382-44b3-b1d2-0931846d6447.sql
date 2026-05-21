ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS reopened_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS reopened_by uuid,
  ADD COLUMN IF NOT EXISTS reopen_reason text;