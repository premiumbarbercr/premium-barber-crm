ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS seen_by_reception_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS tickets_unseen_ready_idx
  ON public.tickets (status, seen_by_reception_at)
  WHERE status = 'ready_to_charge' AND seen_by_reception_at IS NULL;

-- Mark all currently ready_to_charge tickets as seen by reception (RPC).
CREATE OR REPLACE FUNCTION public.mark_ready_tickets_seen()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT (has_role(auth.uid(), 'admin'::app_role)
          OR has_role(auth.uid(), 'receptionist'::app_role)) THEN
    RAISE EXCEPTION 'Only admin/reception can mark tickets seen';
  END IF;

  UPDATE public.tickets
     SET seen_by_reception_at = now()
   WHERE status = 'ready_to_charge'
     AND seen_by_reception_at IS NULL;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_ready_tickets_seen() FROM public;
GRANT EXECUTE ON FUNCTION public.mark_ready_tickets_seen() TO authenticated;
