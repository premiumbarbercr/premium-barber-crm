CREATE OR REPLACE FUNCTION public.get_my_earnings_v2(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_commission numeric;
  v_service_earnings numeric := 0;
  v_product_earnings numeric := 0;
  v_total_earnings numeric := 0;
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
  IF public.has_role(v_uid, 'receptionist')
     AND NOT public.has_role(v_uid, 'admin')
     AND NOT public.has_role(v_uid, 'barber') THEN
    RAISE EXCEPTION 'Forbidden: receptionists cannot view earnings';
  END IF;

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_commission
  FROM public.barbers WHERE id = v_uid;
  v_commission := COALESCE(v_commission, 0.35);

  -- Use stored commission columns from closed_sales (source of truth)
  -- Filter by business_day() in America/Costa_Rica
  SELECT
    COALESCE(SUM(cs.service_commission), 0),
    COALESCE(SUM(cs.product_commission), 0),
    COALESCE(SUM(cs.total_commission), 0)
  INTO v_service_earnings, v_product_earnings, v_total_earnings
  FROM public.closed_sales cs
  WHERE cs.barber_id = v_uid
    AND public.business_day(cs.closed_at) >= p_from
    AND public.business_day(cs.closed_at) <= p_to;

  -- Item counts from closed_sale_items in the same business-day window
  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND public.business_day(cs.closed_at) >= p_from
    AND public.business_day(cs.closed_at) <= p_to;

  -- Per-line drilldown using stored commission_amount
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
      'earned', csi.commission_amount
    ) AS row
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = v_uid
      AND public.business_day(cs.closed_at) >= p_from
      AND public.business_day(cs.closed_at) <= p_to
    ORDER BY cs.closed_at DESC
    LIMIT 100
  ) sub;

  RETURN jsonb_build_object(
    'commission_rate', v_commission,
    'service_earnings', v_service_earnings,
    'product_earnings', v_product_earnings,
    'total', v_total_earnings,
    'service_count', v_service_count,
    'product_count', v_product_count,
    'sales', v_sales
  );
END;
$function$;