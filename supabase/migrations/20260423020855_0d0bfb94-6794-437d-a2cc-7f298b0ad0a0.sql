
-- =====================================================================
-- Role-based financial visibility RPCs
-- =====================================================================

-- 1) Barber earnings (commission-only, never raw prices)
CREATE OR REPLACE FUNCTION public.get_my_earnings(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_commission numeric;
  v_product_commission numeric := 0.10;
  v_service_earnings numeric := 0;
  v_product_earnings numeric := 0;
  v_service_count int := 0;
  v_product_count int := 0;
  v_sales jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  -- Reception explicitly cannot read earnings
  IF public.has_role(v_uid, 'receptionist') AND NOT public.has_role(v_uid, 'admin') AND NOT public.has_role(v_uid, 'barber') THEN
    RAISE EXCEPTION 'Forbidden: receptionists cannot view earnings';
  END IF;

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_commission
  FROM public.barbers WHERE id = v_uid;
  v_commission := COALESCE(v_commission, 0.35);

  -- Service earnings
  SELECT
    COALESCE(SUM(sr.service_price_at_sale * v_commission), 0),
    COUNT(*) FILTER (WHERE sr.service_confirmed AND sr.service_price_at_sale > 0)
  INTO v_service_earnings, v_service_count
  FROM public.sales_recommendations sr
  WHERE sr.barber_id = v_uid
    AND sr.status = 'confirmed'
    AND sr.service_confirmed = true
    AND sr.service_price_at_sale IS NOT NULL
    AND sr.service_price_at_sale > 0
    AND sr.confirmed_at >= p_from
    AND sr.confirmed_at <= p_to;

  -- Product earnings
  SELECT
    COALESCE(SUM(it.price_at_sale * v_product_commission), 0),
    COUNT(*) FILTER (WHERE it.sold_status = 'sold' AND it.price_at_sale > 0)
  INTO v_product_earnings, v_product_count
  FROM public.sales_recommendation_items it
  JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
  WHERE sr.barber_id = v_uid
    AND sr.status = 'confirmed'
    AND it.sold_status = 'sold'
    AND it.price_at_sale IS NOT NULL
    AND it.price_at_sale > 0
    AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
    AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to;

  -- Per-sale list (NO raw prices — only commission earned)
  SELECT COALESCE(jsonb_agg(row), '[]'::jsonb) INTO v_sales FROM (
    SELECT jsonb_build_object(
      'id', 'svc-' || sr.id,
      'date', sr.confirmed_at,
      'client_id', sr.client_id,
      'client_name', c.full_name,
      'kind', 'service',
      'label', sr.recommended_service,
      'earned', ROUND(sr.service_price_at_sale * v_commission, 2)
    ) AS row
    FROM public.sales_recommendations sr
    LEFT JOIN public.clients c ON c.id = sr.client_id
    WHERE sr.barber_id = v_uid
      AND sr.status = 'confirmed'
      AND sr.service_confirmed = true
      AND sr.service_price_at_sale > 0
      AND sr.confirmed_at >= p_from
      AND sr.confirmed_at <= p_to
    UNION ALL
    SELECT jsonb_build_object(
      'id', 'prod-' || it.id,
      'date', COALESCE(it.confirmed_at, sr.confirmed_at),
      'client_id', sr.client_id,
      'client_name', c.full_name,
      'kind', 'product',
      'label', p.name,
      'earned', ROUND(it.price_at_sale * v_product_commission, 2)
    ) AS row
    FROM public.sales_recommendation_items it
    JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
    LEFT JOIN public.clients c ON c.id = sr.client_id
    LEFT JOIN public.products p ON p.id = it.product_id
    WHERE sr.barber_id = v_uid
      AND sr.status = 'confirmed'
      AND it.sold_status = 'sold'
      AND it.price_at_sale > 0
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
      AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
    ORDER BY 1 DESC
    LIMIT 50
  ) sub;

  RETURN jsonb_build_object(
    'commission_rate', v_commission,
    'service_earnings', ROUND(v_service_earnings, 2),
    'product_earnings', ROUND(v_product_earnings, 2),
    'total', ROUND(v_service_earnings + v_product_earnings, 2),
    'service_count', v_service_count,
    'product_count', v_product_count,
    'sales', v_sales
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_earnings(timestamptz, timestamptz) TO authenticated;

-- 2) Admin-only financial overview
CREATE OR REPLACE FUNCTION public.get_admin_financials(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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

  SELECT
    COALESCE(SUM(sr.service_price_at_sale), 0),
    COUNT(*) FILTER (WHERE sr.service_confirmed AND sr.service_price_at_sale > 0)
  INTO v_total_services, v_service_count
  FROM public.sales_recommendations sr
  WHERE sr.status = 'confirmed'
    AND sr.service_confirmed = true
    AND sr.service_price_at_sale > 0
    AND sr.confirmed_at >= p_from AND sr.confirmed_at <= p_to;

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
    AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to;

  -- Per-barber breakdown
  WITH svc AS (
    SELECT sr.barber_id,
           COALESCE(SUM(sr.service_price_at_sale), 0) AS svc_revenue,
           COUNT(*) FILTER (WHERE sr.service_confirmed AND sr.service_price_at_sale > 0) AS svc_count
    FROM public.sales_recommendations sr
    WHERE sr.status = 'confirmed'
      AND sr.service_confirmed = true
      AND sr.service_price_at_sale > 0
      AND sr.confirmed_at >= p_from AND sr.confirmed_at <= p_to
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
    WHERE COALESCE(svc.svc_count, 0) > 0 OR COALESCE(prod.prod_count, 0) > 0
  ) s;

  -- Total commissions = sum over per_barber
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
$$;

GRANT EXECUTE ON FUNCTION public.get_admin_financials(timestamptz, timestamptz) TO authenticated;

-- 3) Reception/Admin daily services view (no commissions)
CREATE OR REPLACE FUNCTION public.get_daily_services_by_barber(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean;
  v_is_reception boolean;
  v_is_barber boolean;
  v_barber_filter uuid;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');
  v_is_reception := public.has_role(v_uid, 'receptionist');
  v_is_barber := public.has_role(v_uid, 'barber');

  IF NOT (v_is_admin OR v_is_reception OR v_is_barber) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Barbers only see their own rows
  IF v_is_barber AND NOT v_is_admin AND NOT v_is_reception THEN
    v_barber_filter := v_uid;
  END IF;

  WITH visit_rows AS (
    SELECT
      sr.id AS rec_id,
      sr.barber_id,
      b.full_name AS barber_name,
      sr.client_id,
      c.full_name AS client_name,
      sr.recommended_service,
      sr.service_price_at_sale,
      sr.service_confirmed,
      sr.confirmed_at,
      sr.created_at
    FROM public.sales_recommendations sr
    LEFT JOIN public.barbers b ON b.id = sr.barber_id
    LEFT JOIN public.clients c ON c.id = sr.client_id
    WHERE sr.status = 'confirmed'
      AND sr.service_confirmed = true
      AND COALESCE(sr.confirmed_at, sr.created_at) >= p_from
      AND COALESCE(sr.confirmed_at, sr.created_at) <= p_to
      AND (v_barber_filter IS NULL OR sr.barber_id = v_barber_filter)
  ), prod_rows AS (
    SELECT
      it.sales_recommendation_id AS rec_id,
      jsonb_agg(jsonb_build_object(
        'product_id', p.id,
        'product_name', p.name,
        'brand', p.brand,
        'price', it.price_at_sale,
        'sold_status', it.sold_status
      ) ORDER BY p.name) FILTER (WHERE p.id IS NOT NULL) AS products
    FROM public.sales_recommendation_items it
    LEFT JOIN public.products p ON p.id = it.product_id
    GROUP BY it.sales_recommendation_id
  )
  SELECT COALESCE(jsonb_agg(barber_obj ORDER BY barber_obj->>'barber_name'), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT jsonb_build_object(
      'barber_id', vr.barber_id,
      'barber_name', COALESCE(MAX(vr.barber_name), '—'),
      'service_count', COUNT(*),
      'product_count', COALESCE(SUM(jsonb_array_length(COALESCE(pr.products, '[]'::jsonb))), 0),
      'visits', jsonb_agg(jsonb_build_object(
        'rec_id', vr.rec_id,
        'client_id', vr.client_id,
        'client_name', vr.client_name,
        'service_name', vr.recommended_service,
        'service_price', vr.service_price_at_sale,
        'confirmed_at', COALESCE(vr.confirmed_at, vr.created_at),
        'products', COALESCE(pr.products, '[]'::jsonb)
      ) ORDER BY COALESCE(vr.confirmed_at, vr.created_at) DESC)
    ) AS barber_obj
    FROM visit_rows vr
    LEFT JOIN prod_rows pr ON pr.rec_id = vr.rec_id
    GROUP BY vr.barber_id
  ) g;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_daily_services_by_barber(timestamptz, timestamptz) TO authenticated;
