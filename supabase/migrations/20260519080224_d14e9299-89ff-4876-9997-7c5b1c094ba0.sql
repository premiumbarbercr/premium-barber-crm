CREATE OR REPLACE FUNCTION public.cancel_ticket(
  p_ticket_id uuid,
  p_reason text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_barber_id uuid;
  v_appointment_id uuid;
  v_is_admin boolean;
  v_is_reception boolean;
  v_is_barber boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'Cancellation reason is required';
  END IF;

  SELECT status, barber_id, appointment_id
    INTO v_status, v_barber_id, v_appointment_id
  FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket not found';
  END IF;

  IF v_status NOT IN ('open', 'ready_to_charge') THEN
    RAISE EXCEPTION 'Only open or ready_to_charge tickets can be cancelled';
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin'::app_role);
  v_is_reception := public.has_role(v_uid, 'receptionist'::app_role);
  v_is_barber := public.has_role(v_uid, 'barber'::app_role);

  IF v_is_admin OR v_is_reception THEN
    NULL; -- allowed on any open / ready_to_charge ticket
  ELSIF v_is_barber THEN
    IF v_status <> 'open' OR v_barber_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Barbers can only cancel their own open tickets';
    END IF;
  ELSE
    RAISE EXCEPTION 'Not authorized';
  END IF;

  UPDATE public.tickets
  SET status = 'cancelled',
      cancellation_reason = p_reason,
      cancelled_at = now(),
      cancelled_by = v_uid,
      updated_at = now()
  WHERE id = p_ticket_id;

  -- Cascade: keep linked appointment visible as a cancellation record.
  IF v_appointment_id IS NOT NULL THEN
    UPDATE public.appointments
    SET status = 'cancelled',
        cancellation_reason = COALESCE(cancellation_reason, p_reason),
        cancelled_at = COALESCE(cancelled_at, now()),
        cancelled_by = COALESCE(cancelled_by, v_uid),
        updated_by = v_uid,
        updated_at = now()
    WHERE id = v_appointment_id
      AND status NOT IN ('cancelled', 'completed');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_ticket(uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION public.cancel_ticket(uuid, text) TO authenticated;