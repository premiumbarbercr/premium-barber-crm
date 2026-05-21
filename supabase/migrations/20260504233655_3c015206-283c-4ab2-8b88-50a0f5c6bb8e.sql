
-- 1) Trigger: keep appointment status in sync with linked ticket transitions
CREATE OR REPLACE FUNCTION public.trg_sync_appointment_from_ticket()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.appointment_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.status = 'ready_to_charge' THEN
      UPDATE public.appointments
        SET status = 'ready_to_charge', updated_at = now()
        WHERE id = NEW.appointment_id
          AND status NOT IN ('completed','cancelled');
    ELSIF NEW.status = 'closed' THEN
      UPDATE public.appointments
        SET status = 'completed', updated_at = now()
        WHERE id = NEW.appointment_id;
    ELSIF NEW.status = 'open' AND OLD.status = 'ready_to_charge' THEN
      -- Reverted from ready back to in_service
      UPDATE public.appointments
        SET status = 'in_service', updated_at = now()
        WHERE id = NEW.appointment_id
          AND status = 'ready_to_charge';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_appointment_from_ticket ON public.tickets;
CREATE TRIGGER sync_appointment_from_ticket
  AFTER UPDATE ON public.tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_appointment_from_ticket();

-- 2) RPC: start service from an appointment.
-- Creates (or reuses) an open ticket for the appointment's client, links the
-- appointment, copies services from appointment_services as ticket_items,
-- and sets the appointment to in_service.
CREATE OR REPLACE FUNCTION public.start_service_from_appointment(p_appointment_id uuid)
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

  -- Authorization: admin, reception, or the assigned barber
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

  -- If there is an existing active ticket for this client, reuse it
  SELECT id, appointment_id INTO v_existing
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

    -- Preload services from appointment_services snapshot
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

  -- Move appointment to in_service
  UPDATE public.appointments
    SET status = 'in_service', updated_at = now(), updated_by = v_uid
    WHERE id = v_apt.id
      AND status NOT IN ('in_service','ready_to_charge','completed','cancelled','no_show');

  RETURN v_ticket_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_service_from_appointment(uuid) TO authenticated;
