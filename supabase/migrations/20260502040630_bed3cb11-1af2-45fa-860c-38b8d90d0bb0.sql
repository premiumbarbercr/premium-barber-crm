-- Restrict daily_closing financial messages to admins only via RLS.
DROP POLICY IF EXISTS "Staff can view internal messages" ON public.internal_messages;

CREATE POLICY "Staff can view internal messages"
ON public.internal_messages
FOR SELECT
TO authenticated
USING (
  is_staff(auth.uid())
  AND (
    has_role(auth.uid(), 'admin'::app_role)
    OR (
      -- Non-admins: financial closings are NEVER visible
      type <> 'daily_closing'
      AND archived_at IS NULL
      AND (
        (visible_to_user_id IS NOT NULL AND visible_to_user_id = auth.uid())
        OR (
          visible_to_user_id IS NULL
          AND EXISTS (
            SELECT 1 FROM public.user_roles ur
            WHERE ur.user_id = auth.uid()
              AND ur.role = ANY (internal_messages.visible_to_roles)
          )
        )
      )
    )
  )
);