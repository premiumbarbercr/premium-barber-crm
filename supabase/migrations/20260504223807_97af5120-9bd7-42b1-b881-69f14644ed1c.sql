CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

CREATE TABLE public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  barber_id uuid NOT NULL,
  appointment_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  status text NOT NULL DEFAULT 'scheduled',
  source text NOT NULL DEFAULT 'reception',
  notes text,
  created_by uuid,
  updated_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointments_status_check CHECK (status IN ('scheduled','arrived','in_service','ready_to_charge','completed','no_show','cancelled')),
  CONSTRAINT appointments_source_check CHECK (source IN ('reception','admin','phone','whatsapp','instagram','walk_in','other'))
);

CREATE INDEX idx_appointments_barber_date ON public.appointments(barber_id, appointment_date);
CREATE INDEX idx_appointments_date ON public.appointments(appointment_date);
CREATE INDEX idx_appointments_client ON public.appointments(client_id);

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Appointments: admin/reception manage all"
ON public.appointments FOR ALL TO authenticated
USING (has_role(auth.uid(),'admin'::app_role) OR has_role(auth.uid(),'receptionist'::app_role))
WITH CHECK (has_role(auth.uid(),'admin'::app_role) OR has_role(auth.uid(),'receptionist'::app_role));

CREATE POLICY "Appointments: barber views own"
ON public.appointments FOR SELECT TO authenticated
USING (has_role(auth.uid(),'barber'::app_role) AND barber_id = auth.uid());

CREATE POLICY "Appointments: barber updates own status"
ON public.appointments FOR UPDATE TO authenticated
USING (has_role(auth.uid(),'barber'::app_role) AND barber_id = auth.uid())
WITH CHECK (has_role(auth.uid(),'barber'::app_role) AND barber_id = auth.uid());

CREATE TRIGGER trg_appointments_updated_at
BEFORE UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.appointment_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  service_id uuid,
  service_name_snapshot text NOT NULL,
  duration_minutes_snapshot integer NOT NULL DEFAULT 30,
  price_snapshot numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_appointment_services_appointment ON public.appointment_services(appointment_id);

ALTER TABLE public.appointment_services ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Appointment services: admin/reception manage"
ON public.appointment_services FOR ALL TO authenticated
USING (has_role(auth.uid(),'admin'::app_role) OR has_role(auth.uid(),'receptionist'::app_role))
WITH CHECK (has_role(auth.uid(),'admin'::app_role) OR has_role(auth.uid(),'receptionist'::app_role));

CREATE POLICY "Appointment services: visible if appointment visible"
ON public.appointment_services FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.appointments a
  WHERE a.id = appointment_services.appointment_id
    AND (has_role(auth.uid(),'admin'::app_role)
         OR has_role(auth.uid(),'receptionist'::app_role)
         OR (has_role(auth.uid(),'barber'::app_role) AND a.barber_id = auth.uid()))
));

ALTER TABLE public.tickets ADD COLUMN appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL;
CREATE INDEX idx_tickets_appointment ON public.tickets(appointment_id);