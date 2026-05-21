-- Restrict barber-performance financial aggregations to users with role = 'barber'.
-- Admins (or any non-barber staff) must never appear in per-barber breakdowns,
-- commission calculations, or service attribution.

CREATE OR REPLACE FUNCTION public.get_admin_financials(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_total_services numeric := 0;
  v_total_products numeric := 0;
  v_service_count int := 0;
  v_product_count int := 0;
  v_total_commissions numeric := 0;
  v_per_barber jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  -- Totals: only count sales attributed to users who actually have role = 'barber'
  SELECT
    COALESCE(SUM(sr.service_price_at_sale), 0),
    COUNT(*) FILTER (WHERE sr.service_confirmed AND sr.service_price_at_sale > 0)
  INTO v_total_services, v_service_count
  FROM public.sales_recommendations sr
  WHERE sr.status = 'confirmed'
    AND sr.service_confirmed = true
    AND sr.service_price_at_sale > 0
    AND sr.confirmed_at >= p_from AND sr.confirmed_at <= p_to
    AND sr.barber_id IS NOT NULL
    AND public.has_role(sr.barber_id, 'barber');

  SELECT
    COALESCE(SUM(it.price_at_sale), 0),
    COUNT(*) FILTER (WHERE it.sold_status = 'sold' AND it.price_at_sale > 0)
  INTO v_total_products, v_product_count
  FROM public.sales_recommendation_items it
  JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
  WHERE sr.status = 'confirmed'
    AND it.sold_status = 'sold'
    AND it.price_at_sale > 0
    AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
    AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
    AND sr.barber_id IS NOT NULL
    AND public.has_role(sr.barber_id, 'barber');

  -- Per-barber breakdown: only include users with role = 'barber'
  WITH svc AS (
    SELECT sr.barber_id,
           COALESCE(SUM(sr.service_price_at_sale), 0) AS svc_revenue,
           COUNT(*) FILTER (WHERE sr.service_confirmed AND sr.service_price_at_sale > 0) AS svc_count
    FROM public.sales_recommendations sr
    WHERE sr.status = 'confirmed'
      AND sr.service_confirmed = true
      AND sr.service_price_at_sale > 0
      AND sr.confirmed_at >= p_from AND sr.confirmed_at <= p_to
      AND sr.barber_id IS NOT NULL
      AND public.has_role(sr.barber_id, 'barber')
    GROUP BY sr.barber_id
  ), prod AS (
    SELECT sr.barber_id,
           COALESCE(SUM(it.price_at_sale), 0) AS prod_revenue,
           COUNT(*) FILTER (WHERE it.sold_status = 'sold' AND it.price_at_sale > 0) AS prod_count
    FROM public.sales_recommendation_items it
    JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
    WHERE sr.status = 'confirmed'
      AND it.sold_status = 'sold'
      AND it.price_at_sale > 0
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
      AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
      AND sr.barber_id IS NOT NULL
      AND public.has_role(sr.barber_id, 'barber')
    GROUP BY sr.barber_id
  )
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'commissions_owed')::numeric DESC), '[]'::jsonb)
  INTO v_per_barber
  FROM (
    SELECT jsonb_build_object(
      'barber_id', b.id,
      'barber_name', b.full_name,
      'commission_rate', b.service_commission_rate,
      'service_count', COALESCE(svc.svc_count, 0),
      'product_count', COALESCE(prod.prod_count, 0),
      'service_revenue', ROUND(COALESCE(svc.svc_revenue, 0), 2),
      'product_revenue', ROUND(COALESCE(prod.prod_revenue, 0), 2),
      'commissions_owed', ROUND(
        COALESCE(svc.svc_revenue, 0) * COALESCE(b.service_commission_rate, 0)
        + COALESCE(prod.prod_revenue, 0) * 0.10
      , 2)
    ) AS row
    FROM public.barbers b
    LEFT JOIN svc ON svc.barber_id = b.id
    LEFT JOIN prod ON prod.barber_id = b.id
    WHERE public.has_role(b.id, 'barber')
      AND (COALESCE(svc.svc_count, 0) > 0 OR COALESCE(prod.prod_count, 0) > 0)
  ) s;

  SELECT COALESCE(SUM((elem->>'commissions_owed')::numeric), 0)
  INTO v_total_commissions
  FROM jsonb_array_elements(v_per_barber) elem;

  RETURN jsonb_build_object(
    'service_revenue', ROUND(v_total_services, 2),
    'product_revenue', ROUND(v_total_products, 2),
    'total_revenue', ROUND(v_total_services + v_total_products, 2),
    'commissions_paid', ROUND(v_total_commissions, 2),
    'service_count', v_service_count,
    'product_count', v_product_count,
    'per_barber', v_per_barber
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_barber_detail(p_barber_id uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_commission numeric;
  v_product_commission numeric := 0.10;
  v_services jsonb := '[]'::jsonb;
  v_products jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  -- Reject lookup for any user that does not actually hold the 'barber' role
  IF NOT public.has_role(p_barber_id, 'barber') THEN
    RAISE EXCEPTION 'Target user is not a barber';
  END IF;

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_commission
  FROM public.barbers WHERE id = p_barber_id;
  v_commission := COALESCE(v_commission, 0.35);

  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_services
  FROM (
    SELECT jsonb_build_object(
      'id', sr.id,
      'date', sr.confirmed_at,
      'client_id', sr.client_id,
      'client_name', c.full_name,
      'service_name', sr.recommended_service,
      'price', sr.service_price_at_sale,
      'commission', ROUND(sr.service_price_at_sale * v_commission, 2)
    ) AS row
    FROM public.sales_recommendations sr
    LEFT JOIN public.clients c ON c.id = sr.client_id
    WHERE sr.barber_id = p_barber_id
      AND sr.status = 'confirmed'
      AND sr.service_confirmed = true
      AND sr.service_price_at_sale > 0
      AND sr.confirmed_at >= p_from
      AND sr.confirmed_at <= p_to
  ) s;

  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_products
  FROM (
    SELECT jsonb_build_object(
      'id', it.id,
      'date', COALESCE(it.confirmed_at, sr.confirmed_at),
      'client_id', sr.client_id,
      'client_name', c.full_name,
      'product_name', p.name,
      'brand', p.brand,
      'price', it.price_at_sale,
      'commission', ROUND(it.price_at_sale * v_product_commission, 2)
    ) AS row
    FROM public.sales_recommendation_items it
    JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
    LEFT JOIN public.clients c ON c.id = sr.client_id
    LEFT JOIN public.products p ON p.id = it.product_id
    WHERE sr.barber_id = p_barber_id
      AND sr.status = 'confirmed'
      AND it.sold_status = 'sold'
      AND it.price_at_sale > 0
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
      AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
  ) p;

  RETURN jsonb_build_object(
    'barber_id', p_barber_id,
    'commission_rate', v_commission,
    'product_commission_rate', v_product_commission,
    'services', v_services,
    'products', v_products
  );
END;
$function$;