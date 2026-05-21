
CREATE OR REPLACE FUNCTION public.get_admin_barber_detail(
  p_barber_id uuid,
  p_from timestamp with time zone,
  p_to timestamp with time zone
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
  v_services jsonb := '[]'::jsonb;
  v_products jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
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
