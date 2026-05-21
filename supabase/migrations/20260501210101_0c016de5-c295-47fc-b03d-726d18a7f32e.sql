CREATE OR REPLACE FUNCTION public.migrate_sales_recommendation_to_ticket(p_rec_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_ticket_id uuid;
  v_svc RECORD;
  v_item RECORD;
  v_product RECORD;
BEGIN
  SELECT * INTO v_rec FROM public.sales_recommendations WHERE id = p_rec_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'rec % not found', p_rec_id; END IF;
  IF v_rec.status <> 'pending_reception' THEN
    RAISE EXCEPTION 'rec % not pending_reception (status=%)', p_rec_id, v_rec.status;
  END IF;

  SELECT id INTO v_ticket_id FROM public.tickets
   WHERE client_id = v_rec.client_id
     AND status IN ('open', 'ready_to_charge')
   ORDER BY created_at DESC LIMIT 1;

  IF v_ticket_id IS NULL THEN
    INSERT INTO public.tickets (
      client_id, barber_id, status, source, ai_recommendation_id,
      visit_id, recommendation_id, ready_at, created_by
    ) VALUES (
      v_rec.client_id, v_rec.barber_id, 'ready_to_charge',
      'recommendation_migration', v_rec.recommendation_id,
      v_rec.visit_id, v_rec.id, now(), v_rec.barber_id
    ) RETURNING id INTO v_ticket_id;
  ELSE
    UPDATE public.tickets
       SET status = 'ready_to_charge',
           ready_at = COALESCE(ready_at, now()),
           recommendation_id = COALESCE(recommendation_id, v_rec.id),
           updated_at = now()
     WHERE id = v_ticket_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.ticket_items WHERE ticket_id = v_ticket_id AND kind='service') THEN
    IF v_rec.service_id IS NOT NULL THEN
      SELECT id, name, COALESCE(price_colones, default_price, 0)::numeric AS price
        INTO v_svc FROM public.services WHERE id = v_rec.service_id;
      IF FOUND THEN
        INSERT INTO public.ticket_items (ticket_id, kind, service_id, label, qty, unit_price)
        VALUES (v_ticket_id, 'service', v_svc.id, v_svc.name, 1,
                COALESCE(v_rec.service_price_at_sale, v_rec.service_price_override, v_svc.price, 0));
      END IF;
    ELSIF v_rec.recommended_service IS NOT NULL THEN
      INSERT INTO public.ticket_items (ticket_id, kind, label, qty, unit_price)
      VALUES (v_ticket_id, 'service', v_rec.recommended_service, 1,
              COALESCE(v_rec.service_price_at_sale, v_rec.service_price_override, 0));
    END IF;
  END IF;

  FOR v_item IN
    SELECT * FROM public.sales_recommendation_items
     WHERE sales_recommendation_id = p_rec_id
       AND COALESCE(sold_status,'pending') NOT IN ('refused','rejected')
  LOOP
    IF EXISTS (SELECT 1 FROM public.ticket_items
                WHERE ticket_id = v_ticket_id AND product_id = v_item.product_id) THEN
      CONTINUE;
    END IF;
    SELECT id, name, COALESCE(price_colones, price, 0)::numeric AS price
      INTO v_product FROM public.products WHERE id = v_item.product_id;
    IF FOUND THEN
      INSERT INTO public.ticket_items (ticket_id, kind, product_id, label, qty, unit_price)
      VALUES (v_ticket_id, 'product', v_product.id, v_product.name, 1,
              COALESCE(v_item.price_at_sale, v_product.price, 0));
    END IF;
  END LOOP;

  UPDATE public.sales_recommendations
     SET status = 'confirmed',
         confirmed_at = now(),
         updated_at = now()
   WHERE id = p_rec_id;

  RETURN v_ticket_id;
END;
$$;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.sales_recommendations WHERE status='pending_reception' LOOP
    PERFORM public.migrate_sales_recommendation_to_ticket(r.id);
  END LOOP;
END $$;