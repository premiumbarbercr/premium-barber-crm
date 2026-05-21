ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS instagram text,
  ADD COLUMN IF NOT EXISTS assigned_barber_id uuid REFERENCES public.barbers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_clients_assigned_barber ON public.clients(assigned_barber_id);
CREATE INDEX IF NOT EXISTS idx_clients_dob_month_day
  ON public.clients ((extract(month from date_of_birth)), (extract(day from date_of_birth)))
  WHERE date_of_birth IS NOT NULL;