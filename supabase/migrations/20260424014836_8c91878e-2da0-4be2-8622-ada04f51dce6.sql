-- Allow all staff (admin, receptionist, barber) to post internal messages
DROP POLICY IF EXISTS "Admin and reception can create internal messages" ON public.internal_messages;

CREATE POLICY "Staff can create internal messages"
ON public.internal_messages
FOR INSERT
TO authenticated
WITH CHECK (
  created_by = auth.uid()
  AND is_staff(auth.uid())
);

-- Allow authors to delete their own messages (admin already can via existing policy)
DROP POLICY IF EXISTS "Authors can delete own internal messages" ON public.internal_messages;
CREATE POLICY "Authors can delete own internal messages"
ON public.internal_messages
FOR DELETE
TO authenticated
USING (created_by = auth.uid());

-- Enable realtime for internal_messages
ALTER TABLE public.internal_messages REPLICA IDENTITY FULL;
ALTER PUBLICATION supabase_realtime ADD TABLE public.internal_messages;