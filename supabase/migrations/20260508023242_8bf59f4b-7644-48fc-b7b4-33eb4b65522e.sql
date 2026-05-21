
ALTER TABLE public.closed_sales
  ADD COLUMN IF NOT EXISTS apply_tax boolean NOT NULL DEFAULT false;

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
  v_apply_tax boolean := false;
  v_vat_rate numeric := 0.13;
  v_total numeric := 0;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','invoice','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  -- IVA only when card/invoice. cash, sinpe, other => no tax.
  v_apply_tax := p_payment_method IN ('card','invoice');

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  SELECT COALESCE(b.service_commission_rate, 0) INTO v_barber_rate
    FROM public.barbers b WHERE b.id = v_ticket.barber_id;
  v_barber_rate := COALESCE(v_barber_rate, 0);

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_line numeric := COALESCE(it.line_total, 0); -- subtotal sin IVA
      v_item_base numeric := v_line;
      v_item_vat numeric := 0;
      v_item_rate numeric := CASE WHEN it.kind = 'service' THEN v_barber_rate ELSE 0.10 END;
      v_item_comm numeric;
    BEGIN
      IF v_apply_tax THEN
        v_item_vat := ROUND(v_line * v_vat_rate);
      END IF;
      v_item_comm := ROUND(v_item_base * v_item_rate);

      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty,
        'line_total', v_item_base + v_item_vat,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label)
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc := v_svc + v_item_base;
        v_svc_comm := v_svc_comm + v_item_comm;
      ELSE
        v_prod := v_prod + v_item_base;
        v_prod_comm := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  v_total := v_base + v_vat;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, ticket_id, rec_ids
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc, v_prod, v_total,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    p_payment_method, v_apply_tax, v_uid, v_now, v_ticket.id, '{}'::uuid[]
  ) RETURNING id INTO v_sale_id;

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
     SET status = 'paid', paid_at = v_now, updated_at = v_now
   WHERE id = v_ticket.id;

  RETURN jsonb_build_object('sale_id', v_sale_id, 'apply_tax', v_apply_tax, 'subtotal', v_base, 'vat', v_vat, 'total', v_total);
END;
$function$;
