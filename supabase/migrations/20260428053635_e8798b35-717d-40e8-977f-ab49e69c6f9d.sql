
-- =====================================================================
-- New "v2" reporting functions sourced from closed_sales / closed_sale_items
-- All ranges are interpreted in America/Costa_Rica.
-- p_from / p_to are DATE (business day, CR local).
-- =====================================================================

CREATE OR REPLACE FUNCTION public.get_my_earnings_v2(
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_commission numeric;
  v_product_commission numeric := 0.10;
  v_from timestamptz;
  v_to timestamptz;
  v_service_revenue numeric := 0;
  v_product_revenue numeric := 0;
  v_service_count int := 0;
  v_product_count int := 0;
  v_service_earnings numeric := 0;
  v_product_earnings numeric := 0;
  v_sales jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF public.has_role(v_uid, 'receptionist')
     AND NOT public.has_role(v_uid, 'admin')
     AND NOT public.has_role(v_uid, 'barber') THEN
    RAISE EXCEPTION 'Forbidden: receptionists cannot view earnings';
  END IF;

  -- CR-local business day window converted to UTC timestamptz
  v_from := (p_from::timestamp AT TIME ZONE 'America/Costa_Rica');
  v_to   := ((p_to + 1)::timestamp AT TIME ZONE 'America/Costa_Rica');

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_commission
  FROM public.barbers WHERE id = v_uid;
  v_commission := COALESCE(v_commission, 0.35);

  -- Aggregate from closed_sale_items joined to closed_sales
  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_service_revenue, v_product_revenue, v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND cs.closed_at >= v_from
    AND cs.closed_at <  v_to;

  v_service_earnings := ROUND(v_service_revenue * v_commission, 2);
  v_product_earnings := ROUND(v_product_revenue * v_product_commission, 2);

  -- Per-line drilldown (NO raw prices — only commission earned)
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_sales
  FROM (
    SELECT jsonb_build_object(
      'id', csi.id,
      'date', cs.closed_at,
      'client_id', cs.client_id,
      'client_name', c.full_name,
      'kind', csi.kind,
      'label', csi.label,
      'earned', ROUND(
        csi.line_total *
        CASE WHEN csi.kind = 'service' THEN v_commission ELSE v_product_commission END,
        2
      )
    ) AS row
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = v_uid
      AND cs.closed_at >= v_from
      AND cs.closed_at <  v_to
    ORDER BY cs.closed_at DESC
    LIMIT 100
  ) sub;

  RETURN jsonb_build_object(
    'commission_rate', v_commission,
    'service_earnings', v_service_earnings,
    'product_earnings', v_product_earnings,
    'total', v_service_earnings + v_product_earnings,
    'service_count', v_service_count,
    'product_count', v_product_count,
    'sales', v_sales
  );
END;
$function$;

-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_admin_financials_v2(
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_from timestamptz;
  v_to timestamptz;
  v_product_commission numeric := 0.10;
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

  v_from := (p_from::timestamp AT TIME ZONE 'America/Costa_Rica');
  v_to   := ((p_to + 1)::timestamp AT TIME ZONE 'America/Costa_Rica');

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_total_services, v_total_products, v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.closed_at >= v_from AND cs.closed_at < v_to
    AND cs.barber_id IS NOT NULL
    AND public.has_role(cs.barber_id, 'barber');

  WITH agg AS (
    SELECT
      cs.barber_id,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) AS svc_revenue,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) AS prod_revenue,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0) AS prod_count
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE cs.closed_at >= v_from AND cs.closed_at < v_to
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
      'service_count', COALESCE(agg.svc_count, 0),
      'product_count', COALESCE(agg.prod_count, 0),
      'service_revenue', ROUND(COALESCE(agg.svc_revenue, 0), 2),
      'product_revenue', ROUND(COALESCE(agg.prod_revenue, 0), 2),
      'commissions_owed', ROUND(
        COALESCE(agg.svc_revenue, 0) * COALESCE(b.service_commission_rate, 0)
        + COALESCE(agg.prod_revenue, 0) * v_product_commission, 2)
    ) AS row
    FROM public.barbers b
    LEFT JOIN agg ON agg.barber_id = b.id
    WHERE public.has_role(b.id, 'barber')
      AND (COALESCE(agg.svc_count, 0) > 0 OR COALESCE(agg.prod_count, 0) > 0)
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

-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_daily_services_by_barber_v2(
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean;
  v_is_reception boolean;
  v_is_barber boolean;
  v_barber_filter uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');
  v_is_reception := public.has_role(v_uid, 'receptionist');
  v_is_barber := public.has_role(v_uid, 'barber');

  IF v_is_barber AND NOT v_is_admin AND NOT v_is_reception THEN
    v_barber_filter := v_uid;
  END IF;

  v_from := (p_from::timestamp AT TIME ZONE 'America/Costa_Rica');
  v_to   := ((p_to + 1)::timestamp AT TIME ZONE 'America/Costa_Rica');

  WITH sale_rows AS (
    SELECT
      cs.id AS sale_id,
      cs.barber_id,
      b.full_name AS barber_name,
      cs.client_id,
      c.full_name AS client_name,
      cs.closed_at,
      cs.service_total,
      cs.product_total,
      cs.total_amount
    FROM public.closed_sales cs
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.closed_at >= v_from
      AND cs.closed_at <  v_to
      AND (v_barber_filter IS NULL OR cs.barber_id = v_barber_filter)
  ), item_rows AS (
    SELECT
      csi.closed_sale_id AS sale_id,
      jsonb_agg(jsonb_build_object(
        'kind', csi.kind,
        'label', csi.label,
        'qty', csi.qty,
        'unit_price', csi.unit_price,
        'line_total', csi.line_total
      ) ORDER BY csi.kind, csi.label) AS items,
      COUNT(*) FILTER (WHERE csi.kind = 'service') AS svc_lines,
      COUNT(*) FILTER (WHERE csi.kind = 'product') AS prod_lines
    FROM public.closed_sale_items csi
    GROUP BY csi.closed_sale_id
  )
  SELECT COALESCE(jsonb_agg(barber_obj ORDER BY barber_obj->>'barber_name'), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT jsonb_build_object(
      'barber_id', sr.barber_id,
      'barber_name', COALESCE(MAX(sr.barber_name), '—'),
      'service_count', COALESCE(SUM(ir.svc_lines), 0),
      'product_count', COALESCE(SUM(ir.prod_lines), 0),
      'visits', jsonb_agg(jsonb_build_object(
        'rec_id', sr.sale_id,
        'client_id', sr.client_id,
        'client_name', sr.client_name,
        'confirmed_at', sr.closed_at,
        'service_total', sr.service_total,
        'product_total', sr.product_total,
        'total_amount', sr.total_amount,
        'items', COALESCE(ir.items, '[]'::jsonb)
      ) ORDER BY sr.closed_at DESC)
    ) AS barber_obj
    FROM sale_rows sr
    LEFT JOIN item_rows ir ON ir.sale_id = sr.sale_id
    GROUP BY sr.barber_id
  ) g;

  RETURN v_result;
END;
$function$;
