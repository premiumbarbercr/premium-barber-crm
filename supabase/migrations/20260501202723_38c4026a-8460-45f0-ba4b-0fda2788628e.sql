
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

  -- Headline totals from closed_sales (already stored, no recomputation)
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

  -- Item counts in window
  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE public.business_day(cs.closed_at) >= p_from
    AND public.business_day(cs.closed_at) <= p_to;

  -- Today / week revenue (ignore the period filter — these are dashboard-wide)
  SELECT COALESCE(SUM(total_amount), 0) INTO v_today_revenue
  FROM public.closed_sales
  WHERE public.business_day(closed_at) = v_today;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_week_revenue
  FROM public.closed_sales
  WHERE public.business_day(closed_at) BETWEEN v_week_start AND v_today;

  -- Per-barber breakdown using stored commission columns
  WITH agg AS (
    SELECT
      cs.barber_id,
      COALESCE(SUM(cs.service_total), 0) AS svc_revenue,
      COALESCE(SUM(cs.product_total), 0) AS prod_revenue,
      COALESCE(SUM(cs.total_amount), 0) AS revenue,
      COALESCE(SUM(cs.service_commission), 0) AS svc_commission,
      COALESCE(SUM(cs.product_commission), 0) AS prod_commission,
      COALESCE(SUM(cs.total_commission), 0) AS commission,
      COUNT(*) AS ticket_count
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
