CREATE OR REPLACE FUNCTION public.close_pos_sale(
  p_rec_ids uuid[],
  p_payment_method text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_client_id uuid;
  v_barber_id uuid;
  v_visit_id uuid;
  v_client_name text;
  v_service_total numeric := 0;
  v_product_total numeric := 0;
  v_total numeric := 0;
  v_sale_id uuid;
  v_now timestamptz := now();
  rec record;
  it record;
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid,'admin') OR public.has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close sales';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;
  IF p_rec_ids IS NULL OR array_length(p_rec_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'No recommendations supplied';
  END IF;

  SELECT DISTINCT client_id INTO v_client_id
  FROM public.sales_recommendations
  WHERE id = ANY(p_rec_ids);
  IF v_client_id IS NULL THEN
    RAISE EXCEPTION 'Recommendations not found';
  END IF;
  IF (SELECT COUNT(DISTINCT client_id) FROM public.sales_recommendations WHERE id = ANY(p_rec_ids)) > 1 THEN
    RAISE EXCEPTION 'Recommendations span multiple clients';
  END IF;

  SELECT barber_id, visit_id INTO v_barber_id, v_visit_id
  FROM public.sales_recommendations
  WHERE id = ANY(p_rec_ids) AND barber_id IS NOT NULL
  ORDER BY created_at ASC
  LIMIT 1;

  SELECT full_name INTO v_client_name FROM public.clients WHERE id = v_client_id;

  FOR rec IN SELECT * FROM public.sales_recommendations WHERE id = ANY(p_rec_ids) LOOP
    IF rec.recommended_service IS NOT NULL AND COALESCE(rec.service_confirmed, false) = false THEN
      RAISE EXCEPTION 'All services must be confirmed before closing the sale';
    END IF;

    IF rec.status = 'pending_reception' THEN
      UPDATE public.sales_recommendations
        SET status = 'confirmed',
            confirmed_by = v_uid,
            confirmed_at = COALESCE(confirmed_at, v_now)
        WHERE id = rec.id;
    END IF;
    UPDATE public.sales_recommendations
      SET status = 'closed',
          reception_notes = btrim(
            COALESCE(regexp_replace(reception_notes, '\s*\[payment:[^\]]+\]\s*', '', 'g'), '')
            || ' [payment:' || p_payment_method || ']'
          )
      WHERE id = rec.id;
  END LOOP;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    payment_method, closed_by, closed_at, rec_ids
  ) VALUES (
    v_client_id, v_barber_id, v_visit_id, 0, 0, 0,
    p_payment_method, v_uid, v_now, p_rec_ids
  ) RETURNING id INTO v_sale_id;

  FOR rec IN
    SELECT * FROM public.sales_recommendations
    WHERE id = ANY(p_rec_ids)
      AND service_confirmed = true
      AND service_price_at_sale IS NOT NULL
      AND service_price_at_sale > 0
  LOOP
    INSERT INTO public.closed_sale_items(
      closed_sale_id, kind, label, service_id, unit_price, qty, line_total, ai_style_description
    ) VALUES (
      v_sale_id, 'service', COALESCE(rec.recommended_service, 'Servicio'),
      rec.service_id, rec.service_price_at_sale, 1, rec.service_price_at_sale,
      rec.ai_style_description
    );
    v_service_total := v_service_total + rec.service_price_at_sale;
  END LOOP;

  FOR it IN
    SELECT i.id, i.product_id, i.price_at_sale, p.name, p.stock_qty
    FROM public.sales_recommendation_items i
    JOIN public.products p ON p.id = i.product_id
    WHERE i.sales_recommendation_id = ANY(p_rec_ids)
      AND i.sold_status = 'sold'
      AND i.price_at_sale IS NOT NULL
      AND i.price_at_sale > 0
  LOOP
    INSERT INTO public.closed_sale_items(
      closed_sale_id, kind, label, product_id, unit_price, qty, line_total
    ) VALUES (
      v_sale_id, 'product', it.name, it.product_id, it.price_at_sale, 1, it.price_at_sale
    );
    v_product_total := v_product_total + it.price_at_sale;

    UPDATE public.products
      SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - 1)
      WHERE id = it.product_id;
  END LOOP;

  v_total := v_service_total + v_product_total;

  UPDATE public.closed_sales
    SET service_total = v_service_total,
        product_total = v_product_total,
        total_amount = v_total
    WHERE id = v_sale_id;

  RETURN jsonb_build_object('sale_id', v_sale_id, 'total', v_total);
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_pos_sale(uuid[], text) TO authenticated;