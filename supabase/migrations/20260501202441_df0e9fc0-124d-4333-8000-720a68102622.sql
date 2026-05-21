
-- Helper: insert one notification per user with a given role
CREATE OR REPLACE FUNCTION public.notify_users_with_role(
  p_role app_role,
  p_type text,
  p_title text,
  p_body text,
  p_data jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, type, title, body, data)
  SELECT ur.user_id, p_type, p_title, p_body, p_data
  FROM public.user_roles ur
  WHERE ur.role = p_role;
END;
$$;

-- Trigger fn: ticket → ready_to_charge
CREATE OR REPLACE FUNCTION public.trg_notify_ticket_ready()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client_name text;
  v_barber_name text;
BEGIN
  IF NEW.status = 'ready_to_charge'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN

    SELECT full_name INTO v_client_name FROM public.clients WHERE id = NEW.client_id;
    SELECT full_name INTO v_barber_name FROM public.barbers WHERE id = NEW.barber_id;
    v_client_name := COALESCE(v_client_name, 'Cliente');
    v_barber_name := COALESCE(v_barber_name, 'Barbero');

    -- Reception
    PERFORM public.notify_users_with_role(
      'receptionist',
      'ticket_ready',
      v_client_name || ' listo para cobrar',
      NULL,
      jsonb_build_object('ticket_id', NEW.id, 'client_id', NEW.client_id)
    );

    -- Admin
    PERFORM public.notify_users_with_role(
      'admin',
      'ticket_ready',
      v_client_name || ' listo para cobrar por ' || v_barber_name,
      NULL,
      jsonb_build_object('ticket_id', NEW.id, 'client_id', NEW.client_id, 'barber_id', NEW.barber_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tickets_notify_ready ON public.tickets;
CREATE TRIGGER trg_tickets_notify_ready
AFTER INSERT OR UPDATE OF status ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.trg_notify_ticket_ready();

-- Trigger fn: closed_sales inserted (sale closed)
CREATE OR REPLACE FUNCTION public.trg_notify_sale_closed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client_name text;
  v_total_fmt text;
  v_commission_fmt text;
BEGIN
  SELECT full_name INTO v_client_name FROM public.clients WHERE id = NEW.client_id;
  v_client_name := COALESCE(v_client_name, 'Cliente');

  v_total_fmt := public.format_crc(NEW.total_amount);
  v_commission_fmt := public.format_crc(NEW.total_commission);

  -- Barber: only their commission, never the total
  IF NEW.barber_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      NEW.barber_id,
      'sale_closed',
      'Venta cerrada. Tu comisión: ' || v_commission_fmt,
      NULL,
      jsonb_build_object('closed_sale_id', NEW.id, 'client_id', NEW.client_id)
    );
  END IF;

  -- Reception: operational confirmation
  PERFORM public.notify_users_with_role(
    'receptionist',
    'sale_closed',
    'Venta cerrada: ' || v_client_name,
    NULL,
    jsonb_build_object('closed_sale_id', NEW.id, 'client_id', NEW.client_id)
  );

  -- Admin: total + commission
  PERFORM public.notify_users_with_role(
    'admin',
    'sale_closed',
    'Venta cerrada: ' || v_client_name || ' · Total ' || v_total_fmt || ' · Comisión ' || v_commission_fmt,
    NULL,
    jsonb_build_object(
      'closed_sale_id', NEW.id,
      'client_id', NEW.client_id,
      'barber_id', NEW.barber_id,
      'total_amount', NEW.total_amount,
      'total_commission', NEW.total_commission
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_closed_sales_notify ON public.closed_sales;
CREATE TRIGGER trg_closed_sales_notify
AFTER INSERT ON public.closed_sales
FOR EACH ROW EXECUTE FUNCTION public.trg_notify_sale_closed();
