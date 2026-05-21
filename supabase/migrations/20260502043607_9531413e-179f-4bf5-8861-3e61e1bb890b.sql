-- Fix close_ticket_sale: compute totals BEFORE inserting closed_sales,
-- so the AFTER INSERT notification trigger sees real totals (not 0).
CREATE OR REPLACE FUNCTION public.close_ticket_sale(p_ticket_id uuid, p_payment_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ticket public.tickets%ROWTYPE;
  v_sale_id uuid;
  v_now timestamptz := now();
  it record;
  v_svc numeric := 0;
  v_prod numeric := 0;
  v_base numeric := 0;
  v_vat numeric := 0;
  v_svc_comm numeric := 0;
  v_prod_comm numeric := 0;
  v_barber_rate numeric := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  SELECT COALESCE(b.service_commission_rate, 0) INTO v_barber_rate
    FROM public.barbers b WHERE b.id = v_ticket.barber_id;
  v_barber_rate := COALESCE(v_barber_rate, 0);

  -- PASS 1: compute totals + collect item rows (no DB writes to closed_sales yet)
  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_item_base numeric := ROUND(COALESCE(it.line_total,0) / 1.13);
      v_item_vat numeric := COALESCE(it.line_total,0) - v_item_base;
      v_item_rate numeric := CASE WHEN it.kind = 'service' THEN v_barber_rate ELSE 0.10 END;
      v_item_comm numeric := ROUND(v_item_base * v_item_rate);
    BEGIN
      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty, 'line_total', it.line_total,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label)
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc := v_svc + it.line_total;
        v_svc_comm := v_svc_comm + v_item_comm;
      ELSE
        v_prod := v_prod + it.line_total;
        v_prod_comm := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  -- PASS 2: insert closed_sales WITH FINAL TOTALS so AFTER INSERT trigger sees them
  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, closed_by, closed_at, ticket_id, rec_ids
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc, v_prod, v_svc + v_prod,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    p_payment_method, v_uid, v_now, v_ticket.id, '{}'::uuid[]
  ) RETURNING id INTO v_sale_id;

  -- PASS 3: insert items
  INSERT INTO public.closed_sale_items(
    closed_sale_id, kind, label, service_id, product_id, unit_price, qty, line_total,
    base_amount, vat_amount, commission_rate, commission_amount, name_snapshot
  )
  SELECT
    v_sale_id,
    (e->>'kind')::text,
    (e->>'label')::text,
    NULLIF(e->>'service_id','')::uuid,
    NULLIF(e->>'product_id','')::uuid,
    (e->>'unit_price')::numeric,
    (e->>'qty')::int,
    (e->>'line_total')::numeric,
    (e->>'base_amount')::numeric,
    (e->>'vat_amount')::numeric,
    (e->>'commission_rate')::numeric,
    (e->>'commission_amount')::numeric,
    (e->>'name_snapshot')::text
  FROM jsonb_array_elements(v_items) e;

  UPDATE public.tickets
    SET status = 'closed',
        closed_at = v_now,
        paid_at = v_now,
        closed_by = v_uid,
        closed_sale_id = v_sale_id
    WHERE id = v_ticket.id;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'total', v_svc + v_prod,
    'base', v_base,
    'vat', v_vat,
    'commission', v_svc_comm + v_prod_comm
  );
END;
$function$;

-- Safeguard: skip notifications when total_amount is 0 (log warning instead)
CREATE OR REPLACE FUNCTION public.trg_notify_sale_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_client_name text;
  v_total_fmt text;
  v_commission_fmt text;
BEGIN
  IF COALESCE(NEW.total_amount, 0) = 0 THEN
    RAISE WARNING '[notify_sale_closed] skipped: closed_sale % has total_amount=0', NEW.id;
    RETURN NEW;
  END IF;

  SELECT full_name INTO v_client_name FROM public.clients WHERE id = NEW.client_id;
  v_client_name := COALESCE(v_client_name, 'Cliente');

  v_total_fmt := public.format_crc(NEW.total_amount);
  v_commission_fmt := public.format_crc(NEW.total_commission);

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

  PERFORM public.notify_users_with_role(
    'receptionist',
    'sale_closed',
    'Venta cerrada: ' || v_client_name,
    NULL,
    jsonb_build_object('closed_sale_id', NEW.id, 'client_id', NEW.client_id)
  );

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
$function$;