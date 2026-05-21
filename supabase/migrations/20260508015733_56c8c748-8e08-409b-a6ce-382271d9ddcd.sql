CREATE OR REPLACE FUNCTION public.mark_appointment_ready_to_charge(p_appointment_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_apt public.appointments%ROWTYPE;
  v_ticket_id uuid;
  v_existing record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_apt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appointment not found'; END IF;

  IF NOT (
    has_role(v_uid,'admin')
    OR has_role(v_uid,'receptionist')
    OR (has_role(v_uid,'barber') AND v_apt.barber_id = v_uid)
  ) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF v_apt.status IN ('completed','cancelled','no_show') THEN
    RAISE EXCEPTION 'Appointment is not active (status=%)', v_apt.status;
  END IF;

  -- Find or create the ticket for this client
  SELECT id, appointment_id, status INTO v_existing
    FROM public.tickets
    WHERE client_id = v_apt.client_id
      AND status IN ('open','ready_to_charge')
    LIMIT 1;

  IF v_existing.id IS NOT NULL THEN
    v_ticket_id := v_existing.id;
    IF v_existing.appointment_id IS NULL THEN
      UPDATE public.tickets
        SET appointment_id = v_apt.id,
            barber_id = COALESCE(barber_id, v_apt.barber_id),
            appointment_date = v_apt.appointment_date,
            appointment_time = v_apt.start_time
        WHERE id = v_ticket_id;
    END IF;
  ELSE
    INSERT INTO public.tickets(
      client_id, barber_id, status, source, appointment_id,
      appointment_date, appointment_time, created_by
    ) VALUES (
      v_apt.client_id, v_apt.barber_id, 'open', 'appointment', v_apt.id,
      v_apt.appointment_date, v_apt.start_time, v_uid
    ) RETURNING id INTO v_ticket_id;

    INSERT INTO public.ticket_items(
      ticket_id, kind, service_id, label, qty, unit_price, line_total, name_snapshot
    )
    SELECT
      v_ticket_id, 'service', s.service_id,
      s.service_name_snapshot, 1,
      COALESCE(s.price_snapshot, 0),
      COALESCE(s.price_snapshot, 0),
      s.service_name_snapshot
    FROM public.appointment_services s
    WHERE s.appointment_id = v_apt.id;
  END IF;

  -- Promote ticket to ready_to_charge (trigger will sync appointment.status)
  UPDATE public.tickets
    SET status = 'ready_to_charge',
        ready_at = COALESCE(ready_at, now())
    WHERE id = v_ticket_id
      AND status = 'open';

  -- Safety: ensure appointment status is in sync even if no ticket status change happened
  UPDATE public.appointments
    SET status = 'ready_to_charge', updated_at = now(), updated_by = v_uid
    WHERE id = v_apt.id
      AND status NOT IN ('completed','cancelled','no_show','ready_to_charge');

  RETURN v_ticket_id;
END;
$$;