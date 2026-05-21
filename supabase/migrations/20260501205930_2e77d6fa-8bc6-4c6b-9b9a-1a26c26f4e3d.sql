-- Helper to convert a pending sales_recommendation into a ticket with ready_to_charge.
-- Triggers will auto-compute totals/commissions/VAT.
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sales recommendation % not found', p_rec_id;
  END IF;

  IF v_rec.status NOT IN ('pending_reception') THEN
    RAISE EXCEPTION 'Recommendation % is not pending_reception (status=%)', p_rec_id, v_rec.status;
  END IF;

  -- Create the ticket in ready_to_charge state
  INSERT INTO public.tickets (
    client_id, barber_id, status, source, ai_recommendation_id,
    visit_id, recommendation_id, ready_at, created_by
  ) VALUES (
    v_rec.client_id,
    v_rec.barber_id,
    'ready_to_charge',
    'recommendation_migration',
    v_rec.recommendation_id,
    v_rec.visit_id,
    v_rec.id,
    now(),
    v_rec.barber_id
  )
  RETURNING id INTO v_ticket_id;

  -- Service line
  IF v_rec.service_id IS NOT NULL THEN
    SELECT id, name, COALESCE(price_colones, default_price, 0)::numeric AS price
    INTO v_svc FROM public.services WHERE id = v_rec.service_id;
    IF FOUND THEN
      INSERT INTO public.ticket_items (
        ticket_id, kind, service_id, label, qty, unit_price
      ) VALUES (
        v_ticket_id, 'service', v_svc.id, v_svc.name, 1,
        COALESCE(v_rec.service_price_at_sale, v_rec.service_price_override, v_svc.price, 0)
      );
    END IF;
  ELSIF v_rec.recommended_service IS NOT NULL THEN
    INSERT INTO public.ticket_items (
      ticket_id, kind, label, qty, unit_price
    ) VALUES (
      v_ticket_id, 'service', v_rec.recommended_service, 1,
      COALESCE(v_rec.service_price_at_sale, v_rec.service_price_override, 0)
    );
  END IF;

  -- Product lines (only items still pending — exclude refused/sold)
  FOR v_item IN
    SELECT * FROM public.sales_recommendation_items
    WHERE sales_recommendation_id = p_rec_id
      AND COALESCE(sold_status, 'pending') NOT IN ('refused', 'rejected')
  LOOP
    SELECT id, name, COALESCE(price_colones, price, 0)::numeric AS price
    INTO v_product FROM public.products WHERE id = v_item.product_id;
    IF FOUND THEN
      INSERT INTO public.ticket_items (
        ticket_id, kind, product_id, label, qty, unit_price
      ) VALUES (
        v_ticket_id, 'product', v_product.id, v_product.name, 1,
        COALESCE(v_item.price_at_sale, v_product.price, 0)
      );
    END IF;
  END LOOP;

  -- Mark recommendation as migrated so dashboard doesn't double-count
  UPDATE public.sales_recommendations
  SET status = 'migrated_to_ticket', updated_at = now()
  WHERE id = p_rec_id;

  RETURN v_ticket_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.migrate_sales_recommendation_to_ticket(uuid) TO authenticated;

-- Backfill: convert all currently pending recommendations into tickets
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.sales_recommendations WHERE status = 'pending_reception' LOOP
    BEGIN
      PERFORM public.migrate_sales_recommendation_to_ticket(r.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Failed to migrate recommendation %: %', r.id, SQLERRM;
    END;
  END LOOP;
END $$;

-- Trigger: any future recommendation set to pending_reception auto-creates a ticket
CREATE OR REPLACE FUNCTION public.trg_recommendation_to_ticket()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'pending_reception'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    BEGIN
      PERFORM public.migrate_sales_recommendation_to_ticket(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'auto-migration failed for rec %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_rec_autoticket ON public.sales_recommendations;
CREATE TRIGGER trg_sales_rec_autoticket
AFTER INSERT OR UPDATE OF status ON public.sales_recommendations
FOR EACH ROW EXECUTE FUNCTION public.trg_recommendation_to_ticket();