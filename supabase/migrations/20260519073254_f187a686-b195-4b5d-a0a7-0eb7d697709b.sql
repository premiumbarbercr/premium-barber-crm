DROP POLICY IF EXISTS "Tickets: barber/admin create" ON public.tickets;
CREATE POLICY "Tickets: admin/reception/barber create"
ON public.tickets FOR INSERT
WITH CHECK (
  has_role(auth.uid(), 'admin'::app_role)
  OR has_role(auth.uid(), 'receptionist'::app_role)
  OR (has_role(auth.uid(), 'barber'::app_role) AND barber_id = auth.uid())
);