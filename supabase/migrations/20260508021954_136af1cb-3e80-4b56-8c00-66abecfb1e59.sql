
-- Allow 'invoice' as a payment method (factura electrónica)
ALTER TABLE public.closed_sales DROP CONSTRAINT IF EXISTS closed_sales_payment_method_check;
ALTER TABLE public.closed_sales
  ADD CONSTRAINT closed_sales_payment_method_check
  CHECK (payment_method = ANY (ARRAY['cash'::text, 'sinpe'::text, 'card'::text, 'invoice'::text, 'other'::text]));

-- Update close_ticket_sale: only apply IVA when payment_method IN ('card','invoice').
-- Cash/SINPE/other => vat = 0, base = line_total (no tax breakdown).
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
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','invoice','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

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
      v_line numeric := COALESCE(it.line_total, 0);
      v_item_base numeric;
      v_item_vat numeric;
      v_item_rate numeric := CASE WHEN it.kind = 'service' THEN v_barber_rate ELSE 0.10 END;
      v_item_comm numeric;
    BEGIN
      IF v_apply_tax THEN
        v_item_base := ROUND(v_line / (1 + v_vat_rate));
        v_item_vat  := v_line - v_item_base;
      ELSE
        v_item_base := v_line;
        v_item_vat  := 0;
      END IF;
      v_item_comm := ROUND(v_item_base * v_item_rate);

      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty, 'line_total', v_line,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label)
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc := v_svc + v_line;
        v_svc_comm := v_svc_comm + v_item_comm;
      ELSE
        v_prod := v_prod + v_line;
        v_prod_comm := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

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

  RETURN jsonb_build_object('sale_id', v_sale_id, 'apply_tax', v_apply_tax);
END;
$function$;

-- Refresh get_admin_financials_v2 to add per-barber client_count + ticket_avg already present
CREATE OR REPLACE FUNCTION public.get_admin_financials_v2(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_vat numeric := 0.13;

  v_total_services numeric := 0;
  v_total_products numeric := 0;
  v_total_revenue numeric := 0;
  v_service_count int := 0;
  v_product_count int := 0;
  v_total_commissions numeric := 0;
  v_total_base numeric := 0;
  v_total_vat numeric := 0;
  v_business_net numeric := 0;
  v_ticket_count int := 0;
  v_ticket_avg numeric := 0;
  v_today_revenue numeric := 0;
  v_week_revenue numeric := 0;
  v_per_barber jsonb := '[]'::jsonb;

  v_today date := public.business_day(now());
  v_week_start date := v_today - 6;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  SELECT
    COALESCE(SUM(cs.service_total), 0),
    COALESCE(SUM(cs.product_total), 0),
    COALESCE(SUM(cs.total_amount), 0),
    COALESCE(SUM(cs.base_amount), 0),
    COALESCE(SUM(cs.vat_amount), 0),
    COALESCE(SUM(cs.total_commission), 0),
    COUNT(*)
  INTO v_total_services, v_total_products, v_total_revenue,
       v_total_base, v_total_vat, v_total_commissions, v_ticket_count
  FROM public.closed_sales cs
  WHERE public.business_day(cs.closed_at) >= p_from
    AND public.business_day(cs.closed_at) <= p_to;

  v_business_net := v_total_revenue - v_total_commissions;
  v_ticket_avg := CASE WHEN v_ticket_count > 0
    THEN ROUND(v_total_revenue / v_ticket_count, 2) ELSE 0 END;

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE public.business_day(cs.closed_at) >= p_from
    AND public.business_day(cs.closed_at) <= p_to;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_today_revenue
  FROM public.closed_sales
  WHERE public.business_day(closed_at) = v_today;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_week_revenue
  FROM public.closed_sales
  WHERE public.business_day(closed_at) BETWEEN v_week_start AND v_today;

  WITH agg AS (
    SELECT
      cs.barber_id,
      COALESCE(SUM(cs.service_total), 0) AS svc_revenue,
      COALESCE(SUM(cs.product_total), 0) AS prod_revenue,
      COALESCE(SUM(cs.total_amount), 0) AS revenue,
      COALESCE(SUM(cs.service_commission), 0) AS svc_commission,
      COALESCE(SUM(cs.product_commission), 0) AS prod_commission,
      COALESCE(SUM(cs.total_commission), 0) AS commission,
      COUNT(*) AS ticket_count,
      COUNT(DISTINCT cs.client_id) AS client_count
    FROM public.closed_sales cs
    WHERE public.business_day(cs.closed_at) >= p_from
      AND public.business_day(cs.closed_at) <= p_to
      AND cs.barber_id IS NOT NULL
      AND public.has_role(cs.barber_id, 'barber')
    GROUP BY cs.barber_id
  ),
  items AS (
    SELECT
      cs.barber_id,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0) AS prod_count
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE public.business_day(cs.closed_at) >= p_from
      AND public.business_day(cs.closed_at) <= p_to
      AND cs.barber_id IS NOT NULL
      AND public.has_role(cs.barber_id, 'barber')
    GROUP BY cs.barber_id
  )
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'commissions_owed')::numeric DESC), '[]'::jsonb)
  INTO v_per_barber
  FROM (
    SELECT jsonb_build_object(
      'barber_id', b.id,
      'barber_name', b.full_name,
      'commission_rate', b.service_commission_rate,
      'service_count', COALESCE(items.svc_count, 0),
      'product_count', COALESCE(items.prod_count, 0),
      'client_count', COALESCE(agg.client_count, 0),
      'service_revenue', ROUND(COALESCE(agg.svc_revenue, 0), 2),
      'product_revenue', ROUND(COALESCE(agg.prod_revenue, 0), 2),
      'service_base', ROUND(COALESCE(agg.svc_revenue, 0) / (1 + v_vat), 2),
      'product_base', ROUND(COALESCE(agg.prod_revenue, 0) / (1 + v_vat), 2),
      'commissions_owed', ROUND(COALESCE(agg.commission, 0), 2),
      'ticket_count', COALESCE(agg.ticket_count, 0),
      'ticket_avg', CASE WHEN COALESCE(agg.ticket_count, 0) > 0
        THEN ROUND(COALESCE(agg.revenue, 0) / agg.ticket_count, 2) ELSE 0 END
    ) AS row
    FROM public.barbers b
    LEFT JOIN agg ON agg.barber_id = b.id
    LEFT JOIN items ON items.barber_id = b.id
    WHERE public.has_role(b.id, 'barber')
      AND (COALESCE(items.svc_count, 0) > 0 OR COALESCE(items.prod_count, 0) > 0)
  ) s;

  RETURN jsonb_build_object(
    'service_revenue', ROUND(v_total_services, 2),
    'product_revenue', ROUND(v_total_products, 2),
    'total_revenue', ROUND(v_total_revenue, 2),
    'service_base', ROUND(v_total_services / (1 + v_vat), 2),
    'product_base', ROUND(v_total_products / (1 + v_vat), 2),
    'base_revenue', ROUND(v_total_base, 2),
    'vat_amount', ROUND(v_total_vat, 2),
    'vat_rate', v_vat,
    'commissions_paid', ROUND(v_total_commissions, 2),
    'business_net', ROUND(v_business_net, 2),
    'ticket_count', v_ticket_count,
    'ticket_avg', v_ticket_avg,
    'today_revenue', ROUND(v_today_revenue, 2),
    'week_revenue', ROUND(v_week_revenue, 2),
    'service_count', v_service_count,
    'product_count', v_product_count,
    'per_barber', v_per_barber
  );
END;
$function$;
