-- =========================================================
-- closed_sales (audit table for finalized POS sales)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.closed_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  barber_id uuid REFERENCES public.barbers(id) ON DELETE SET NULL,
  visit_id uuid REFERENCES public.visits(id) ON DELETE SET NULL,
  service_total numeric NOT NULL DEFAULT 0,
  product_total numeric NOT NULL DEFAULT 0,
  total_amount numeric NOT NULL DEFAULT 0,
  payment_method text NOT NULL CHECK (payment_method IN ('cash','sinpe','card')),
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  rec_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_closed_sales_client ON public.closed_sales(client_id);
CREATE INDEX IF NOT EXISTS idx_closed_sales_barber ON public.closed_sales(barber_id);
CREATE INDEX IF NOT EXISTS idx_closed_sales_closed_at ON public.closed_sales(closed_at DESC);

ALTER TABLE public.closed_sales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Closed sales: admin/reception view all, barber views own" ON public.closed_sales;
CREATE POLICY "Closed sales: admin/reception view all, barber views own"
  ON public.closed_sales FOR SELECT
  TO authenticated
  USING (
    public.has_role(auth.uid(),'admin')
    OR public.has_role(auth.uid(),'receptionist')
    OR (public.has_role(auth.uid(),'barber') AND barber_id = auth.uid())
  );

DROP POLICY IF EXISTS "Closed sales: admin/reception insert" ON public.closed_sales;
CREATE POLICY "Closed sales: admin/reception insert"
  ON public.closed_sales FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'receptionist'));

DROP POLICY IF EXISTS "Closed sales: admin can delete" ON public.closed_sales;
CREATE POLICY "Closed sales: admin can delete"
  ON public.closed_sales FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(),'admin'));

-- =========================================================
-- closed_sale_items (snapshot of each line item)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.closed_sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closed_sale_id uuid NOT NULL REFERENCES public.closed_sales(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('service','product')),
  label text NOT NULL,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  service_id uuid REFERENCES public.services(id) ON DELETE SET NULL,
  unit_price numeric NOT NULL DEFAULT 0,
  qty integer NOT NULL DEFAULT 1,
  line_total numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_closed_sale_items_sale ON public.closed_sale_items(closed_sale_id);

ALTER TABLE public.closed_sale_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Closed sale items: visible if parent visible" ON public.closed_sale_items;
CREATE POLICY "Closed sale items: visible if parent visible"
  ON public.closed_sale_items FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.closed_sales cs
      WHERE cs.id = closed_sale_items.closed_sale_id
        AND (
          public.has_role(auth.uid(),'admin')
          OR public.has_role(auth.uid(),'receptionist')
          OR (public.has_role(auth.uid(),'barber') AND cs.barber_id = auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "Closed sale items: admin/reception insert" ON public.closed_sale_items;
CREATE POLICY "Closed sale items: admin/reception insert"
  ON public.closed_sale_items FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'receptionist'));

-- =========================================================
-- close_pos_sale RPC: atomic close + snapshot + stock decrement
-- =========================================================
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
  v_payment_label text;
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

  -- All recs must share the same client
  SELECT DISTINCT client_id INTO v_client_id
  FROM public.sales_recommendations
  WHERE id = ANY(p_rec_ids);
  IF v_client_id IS NULL THEN
    RAISE EXCEPTION 'Recommendations not found';
  END IF;
  IF (SELECT COUNT(DISTINCT client_id) FROM public.sales_recommendations WHERE id = ANY(p_rec_ids)) > 1 THEN
    RAISE EXCEPTION 'Recommendations span multiple clients';
  END IF;

  -- Pick one barber (first non-null) and visit
  SELECT barber_id, visit_id INTO v_barber_id, v_visit_id
  FROM public.sales_recommendations
  WHERE id = ANY(p_rec_ids) AND barber_id IS NOT NULL
  ORDER BY created_at ASC
  LIMIT 1;

  SELECT full_name INTO v_client_name FROM public.clients WHERE id = v_client_id;

  -- Mark each rec confirmed (if pending) then closed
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

  -- Insert closed_sales row
  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    payment_method, closed_by, closed_at, rec_ids
  ) VALUES (
    v_client_id, v_barber_id, v_visit_id, 0, 0, 0,
    p_payment_method, v_uid, v_now, p_rec_ids
  ) RETURNING id INTO v_sale_id;

  -- Snapshot service lines + accumulate totals
  FOR rec IN
    SELECT * FROM public.sales_recommendations
    WHERE id = ANY(p_rec_ids)
      AND service_confirmed = true
      AND service_price_at_sale IS NOT NULL
      AND service_price_at_sale > 0
  LOOP
    INSERT INTO public.closed_sale_items(
      closed_sale_id, kind, label, service_id, unit_price, qty, line_total
    ) VALUES (
      v_sale_id, 'service', COALESCE(rec.recommended_service, 'Servicio'),
      rec.service_id, rec.service_price_at_sale, 1, rec.service_price_at_sale
    );
    v_service_total := v_service_total + rec.service_price_at_sale;
  END LOOP;

  -- Snapshot sold product items, decrement stock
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

    -- Decrement stock (don't go below 0); fires existing low/out-of-stock alerts trigger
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

  -- Post system message (admin + reception)
  v_payment_label := CASE p_payment_method
    WHEN 'cash' THEN 'Efectivo'
    WHEN 'sinpe' THEN 'SINPE'
    WHEN 'card' THEN 'Tarjeta'
  END;

  PERFORM public.post_system_message(
    'Venta cerrada',
    'Cliente ' || COALESCE(v_client_name, '—') ||
      ' — Venta cerrada ₡' || trim(to_char(v_total, 'FM999G999G999')) ||
      ' · ' || v_payment_label,
    'operational'::internal_message_type,
    'info',
    '💰',
    'sale_closed:' || v_sale_id::text,
    jsonb_build_object(
      'closed_sale_id', v_sale_id,
      'client_id', v_client_id,
      'client_name', v_client_name,
      'total', v_total,
      'service_total', v_service_total,
      'product_total', v_product_total,
      'payment_method', p_payment_method,
      'rec_ids', to_jsonb(p_rec_ids)
    ),
    ARRAY['admin','receptionist']::public.app_role[],
    NULL
  );

  RETURN jsonb_build_object(
    'closed_sale_id', v_sale_id,
    'service_total', v_service_total,
    'product_total', v_product_total,
    'total_amount', v_total,
    'payment_method', p_payment_method,
    'closed_at', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_pos_sale(uuid[], text) TO authenticated;