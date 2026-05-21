
-- 1) Allow item edits while ticket is open OR ready_to_charge,
--    by admin, receptionist, or owner-barber.
DROP POLICY IF EXISTS "Ticket items: write on open ticket" ON public.ticket_items;
DROP POLICY IF EXISTS "Ticket items: update on open ticket" ON public.ticket_items;
DROP POLICY IF EXISTS "Ticket items: delete on open ticket" ON public.ticket_items;

CREATE POLICY "Ticket items: insert on editable ticket"
ON public.ticket_items
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status IN ('open', 'ready_to_charge')
      AND (
        has_role(auth.uid(), 'admin'::app_role)
        OR has_role(auth.uid(), 'receptionist'::app_role)
        OR (has_role(auth.uid(), 'barber'::app_role) AND t.barber_id = auth.uid())
      )
  )
);

CREATE POLICY "Ticket items: update on editable ticket"
ON public.ticket_items
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status IN ('open', 'ready_to_charge')
      AND (
        has_role(auth.uid(), 'admin'::app_role)
        OR has_role(auth.uid(), 'receptionist'::app_role)
        OR (has_role(auth.uid(), 'barber'::app_role) AND t.barber_id = auth.uid())
      )
  )
)
WITH CHECK (true);

CREATE POLICY "Ticket items: delete on editable ticket"
ON public.ticket_items
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status IN ('open', 'ready_to_charge')
      AND (
        has_role(auth.uid(), 'admin'::app_role)
        OR has_role(auth.uid(), 'receptionist'::app_role)
        OR (has_role(auth.uid(), 'barber'::app_role) AND t.barber_id = auth.uid())
      )
  )
);

-- 2) Track edits on the ticket itself
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by uuid;

-- 3) Audit log
CREATE TABLE IF NOT EXISTS public.ticket_edit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL,
  item_id uuid,
  action text NOT NULL CHECK (action IN ('add','update','remove')),
  item_label text,
  before_data jsonb,
  after_data jsonb,
  edited_by uuid,
  edited_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_edit_log_ticket ON public.ticket_edit_log(ticket_id, edited_at DESC);

ALTER TABLE public.ticket_edit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Edit log: admin & reception view all"
ON public.ticket_edit_log
FOR SELECT
TO authenticated
USING (
  has_role(auth.uid(), 'admin'::app_role)
  OR has_role(auth.uid(), 'receptionist'::app_role)
  OR EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_edit_log.ticket_id
      AND has_role(auth.uid(), 'barber'::app_role)
      AND t.barber_id = auth.uid()
  )
);

CREATE POLICY "Edit log: staff insert"
ON public.ticket_edit_log
FOR INSERT
TO authenticated
WITH CHECK (
  is_staff(auth.uid()) AND edited_by = auth.uid()
);

-- 4) Trigger: log every change + bump tickets.edited_at
CREATE OR REPLACE FUNCTION public.log_ticket_item_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ticket uuid;
  v_label text;
  v_action text;
  v_before jsonb;
  v_after jsonb;
  v_actor uuid := auth.uid();
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_ticket := NEW.ticket_id;
    v_label := NEW.label;
    v_action := 'add';
    v_before := NULL;
    v_after := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_ticket := NEW.ticket_id;
    v_label := NEW.label;
    v_action := 'update';
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
  ELSE
    v_ticket := OLD.ticket_id;
    v_label := OLD.label;
    v_action := 'remove';
    v_before := to_jsonb(OLD);
    v_after := NULL;
  END IF;

  INSERT INTO public.ticket_edit_log
    (ticket_id, item_id, action, item_label, before_data, after_data, edited_by)
  VALUES
    (v_ticket, COALESCE(NEW.id, OLD.id), v_action, v_label, v_before, v_after, v_actor);

  UPDATE public.tickets
    SET edited_at = now(), edited_by = v_actor
    WHERE id = v_ticket;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_ticket_items_edit_log ON public.ticket_items;
CREATE TRIGGER trg_ticket_items_edit_log
AFTER INSERT OR UPDATE OR DELETE ON public.ticket_items
FOR EACH ROW EXECUTE FUNCTION public.log_ticket_item_change();
