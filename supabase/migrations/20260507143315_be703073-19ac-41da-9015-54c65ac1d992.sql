-- Allow barbers to insert appointments for themselves
DROP POLICY IF EXISTS "Appointments: barber inserts own" ON public.appointments;
CREATE POLICY "Appointments: barber inserts own"
ON public.appointments
FOR INSERT
TO authenticated
WITH CHECK (
  has_role(auth.uid(), 'barber'::app_role)
  AND barber_id = auth.uid()
  AND created_by = auth.uid()
);

-- Also allow barbers to insert appointment_services for their own appointments
DROP POLICY IF EXISTS "Appointment services: barber inserts own" ON public.appointment_services;
CREATE POLICY "Appointment services: barber inserts own"
ON public.appointment_services
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.id = appointment_services.appointment_id
      AND has_role(auth.uid(), 'barber'::app_role)
      AND a.barber_id = auth.uid()
  )
);