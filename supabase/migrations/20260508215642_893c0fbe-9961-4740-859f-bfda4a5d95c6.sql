-- =========================================================================
-- IVA-inclusive pricing.
-- All catalog prices already include 13% IVA. We extract base + vat
-- from the visible price; commissions are calculated on the BASE only.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.close_ticket_sale(
  p_ticket_id uuid,
  p_payment_method text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ticket public.tickets;
  v_sale_id uuid;
  v_now timestamptz := now();
  it record;
  v_svc_gross numeric := 0;     -- gross service total (IVA included)
  v_prod_gross numeric := 0;    -- gross product total (IVA included)
  v_base numeric := 0;          -- sum of pre-tax bases
  v_vat numeric := 0;           -- sum of IVA portions
  v_svc_comm numeric := 0;
  v_prod_comm numeric := 0;
  v_barber_rate numeric := 0;
  v_items jsonb := '[]'::jsonb;
  v_vat_rate numeric := 0.13;
  v_vat_factor numeric := 1.13;
  v_total_gross numeric := 0;
  v_ticket_barber_is_real boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','invoice','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  v_ticket_barber_is_real :=
    v_ticket.barber_id IS NOT NULL
    AND public.has_role(v_ticket.barber_id, 'barber'::app_role);

  IF v_ticket_barber_is_real THEN
    SELECT COALESCE(b.service_commission_rate, 0)
    INTO v_barber_rate
    FROM public.barbers b
    WHERE b.id = v_ticket.barber_id;
  END IF;
  v_barber_rate := COALESCE(v_barber_rate, 0);

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_gross numeric := COALESCE(it.line_total, 0); -- IVA-INCLUSIVE
      v_item_base numeric := 0;
      v_item_vat numeric := 0;
      v_item_rate numeric := 0;
      v_item_comm numeric := 0;
      v_owner uuid := NULL;
      v_recommender uuid := it.recommended_by_barber_id;
    BEGIN
      v_item_base := ROUND(v_gross / v_vat_factor);
      v_item_vat  := v_gross - v_item_base;

      IF it.kind = 'service' THEN
        IF v_ticket_barber_is_real THEN
          v_owner := v_ticket.barber_id;
          v_item_rate := v_barber_rate;
        END IF;
      ELSE
        IF v_recommender IS NOT NULL
           AND public.has_role(v_recommender, 'barber'::app_role) THEN
          v_owner := v_recommender;
          v_item_rate := 0.10;
        ELSIF v_ticket_barber_is_real THEN
          v_owner := v_ticket.barber_id;
          v_item_rate := 0.10;
        END IF;
      END IF;

      IF v_owner IS NOT NULL THEN
        v_item_comm := ROUND(v_item_base * v_item_rate);
      ELSE
        v_item_comm := 0;
        v_item_rate := 0;
      END IF;

      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty,
        'line_total', v_gross,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label),
        'recommended_by_barber_id', v_recommender,
        'commission_owner_barber_id', v_owner
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc_gross := v_svc_gross + v_gross;
        v_svc_comm  := v_svc_comm + v_item_comm;
      ELSE
        v_prod_gross := v_prod_gross + v_gross;
        v_prod_comm  := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  v_total_gross := v_svc_gross + v_prod_gross;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, ticket_id, rec_ids
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc_gross, v_prod_gross, v_total_gross,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    p_payment_method, true, v_uid, v_now, v_ticket.id, '{}'::uuid[]
  ) RETURNING id INTO v_sale_id;

  INSERT INTO public.closed_sale_items(
    closed_sale_id, kind, label, service_id, product_id, unit_price, qty, line_total,
    base_amount, vat_amount, commission_rate, commission_amount, name_snapshot,
    recommended_by_barber_id, commission_owner_barber_id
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
    (e->>'name_snapshot')::text,
    NULLIF(e->>'recommended_by_barber_id','')::uuid,
    NULLIF(e->>'commission_owner_barber_id','')::uuid
  FROM jsonb_array_elements(v_items) e;

  UPDATE public.tickets
     SET status = 'paid', paid_at = v_now, updated_at = v_now
   WHERE id = v_ticket.id;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'apply_tax', true,
    'subtotal', v_base,
    'vat', v_vat,
    'total', v_total_gross
  );
END;
$function$;

-- Update admin financials per-barber so revenue is the visible (gross)
-- amount and the pre-tax base is shown alongside.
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
      csi.commission_owner_barber_id AS barber_id,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.line_total ELSE 0 END), 0) AS svc_gross,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.line_total ELSE 0 END), 0) AS prod_gross,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.base_amount ELSE 0 END), 0) AS svc_base,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.base_amount ELSE 0 END), 0) AS prod_base,
      COALESCE(SUM(csi.line_total), 0) AS gross,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.commission_amount ELSE 0 END), 0) AS svc_commission,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.commission_amount ELSE 0 END), 0) AS prod_commission,
      COALESCE(SUM(csi.commission_amount), 0) AS commission,
      COUNT(DISTINCT cs.id) AS ticket_count,
      COUNT(DISTINCT cs.client_id) AS client_count,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END), 0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END), 0) AS prod_count
    FROM public.closed_sale_items csi
    JOIN public.closed_sales cs ON cs.id = csi.closed_sale_id
    WHERE public.business_day(cs.closed_at) >= p_from
      AND public.business_day(cs.closed_at) <= p_to
      AND csi.commission_owner_barber_id IS NOT NULL
      AND public.has_role(csi.commission_owner_barber_id, 'barber'::app_role)
    GROUP BY csi.commission_owner_barber_id
  )
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'commissions_owed')::numeric DESC), '[]'::jsonb)
  INTO v_per_barber
  FROM (
    SELECT jsonb_build_object(
      'barber_id', a.barber_id,
      'barber_name', COALESCE(b.full_name, 'Sin barbero'),
      'commission_rate', COALESCE(b.service_commission_rate, 0),
      'service_count', a.svc_count,
      'product_count', a.prod_count,
      'client_count', a.client_count,
      'service_revenue', a.svc_gross,
      'product_revenue', a.prod_gross,
      'service_base', a.svc_base,
      'product_base', a.prod_base,
      'commissions_owed', a.commission,
      'ticket_count', a.ticket_count,
      'ticket_avg', CASE WHEN a.ticket_count > 0 THEN ROUND(a.gross / a.ticket_count, 2) ELSE 0 END
    ) AS row
    FROM agg a
    LEFT JOIN public.barbers b ON b.id = a.barber_id
  ) sub;

  RETURN jsonb_build_object(
    'service_revenue', v_total_services,
    'product_revenue', v_total_products,
    'total_revenue', v_total_revenue,
    'service_base', v_total_base,
    'product_base', 0,
    'base_revenue', v_total_base,
    'vat_amount', v_total_vat,
    'vat_rate', v_vat,
    'commissions_paid', v_total_commissions,
    'business_net', v_business_net,
    'ticket_count', v_ticket_count,
    'ticket_avg', v_ticket_avg,
    'today_revenue', v_today_revenue,
    'week_revenue', v_week_revenue,
    'service_count', v_service_count,
    'product_count', v_product_count,
    'per_barber', v_per_barber
  );
END;
$function$;