-- Add appointment/time tracking to tickets
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS appointment_date date NOT NULL DEFAULT public.business_day(now()),
  ADD COLUMN IF NOT EXISTS appointment_time time NOT NULL DEFAULT (now() AT TIME ZONE 'America/Costa_Rica')::time,
  ADD COLUMN IF NOT EXISTS started_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_tickets_barber_appt
  ON public.tickets (barber_id, appointment_date, appointment_time);

-- Auto-set completed_at when ticket transitions to ready_to_charge or closed/cancelled
CREATE OR REPLACE FUNCTION public.trg_tickets_set_completed_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('ready_to_charge','closed','cancelled')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NEW.completed_at IS NULL THEN
    NEW.completed_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tickets_set_completed_at ON public.tickets;
CREATE TRIGGER tickets_set_completed_at
  BEFORE UPDATE ON public.tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_tickets_set_completed_at();