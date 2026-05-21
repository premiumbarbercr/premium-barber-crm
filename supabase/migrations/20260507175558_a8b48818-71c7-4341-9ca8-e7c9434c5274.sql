-- Allow any staff (admin, receptionist, barber) to insert appointments.
-- Barber-only restrictions apply to UPDATE (own appointments only).
DROP POLICY IF EXISTS "Appointments: barber inserts own" ON public.appointments;

CREATE POLICY "Appointments: staff can insert"
ON public.appointments
FOR INSERT
TO authenticated
WITH CHECK (
  is_staff(auth.uid())
  AND created_by = auth.uid()
);

-- Mirror for appointment_services: any staff can insert services
-- as long as the parent appointment is visible to them.
DROP POLICY IF EXISTS "Appointment services: barber inserts own" ON public.appointment_services;

CREATE POLICY "Appointment services: staff can insert"
ON public.appointment_services
FOR INSERT
TO authenticated
WITH CHECK (
  is_staff(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.id = appointment_services.appointment_id
      AND (
        has_role(auth.uid(), 'admin'::app_role)
        OR has_role(auth.uid(), 'receptionist'::app_role)
        OR (has_role(auth.uid(), 'barber'::app_role) AND a.barber_id = auth.uid())
      )
  )
);