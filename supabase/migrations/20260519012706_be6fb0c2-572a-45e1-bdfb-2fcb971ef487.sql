-- Add availability override fields to appointments for service ticket auto-create flow
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS availability_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS availability_override_by uuid,
  ADD COLUMN IF NOT EXISTS availability_override_reason text,
  ADD COLUMN IF NOT EXISTS availability_override_at timestamp with time zone;

-- Allow 'ticket' as an appointment source so auto-created appointments from tickets are valid
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_source_check;
ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_source_check
  CHECK (source = ANY (ARRAY['reception'::text, 'admin'::text, 'phone'::text, 'whatsapp'::text, 'instagram'::text, 'walk_in'::text, 'other'::text, 'ticket'::text]));