
-- 1. Inventory fields on products
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS stock_qty integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS low_stock_threshold integer NOT NULL DEFAULT 3;

-- 2. Extend internal_messages
ALTER TABLE public.internal_messages
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user' CHECK (source IN ('user','system')),
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'info' CHECK (priority IN ('info','warning','critical')),
  ADD COLUMN IF NOT EXISTS icon text,
  ADD COLUMN IF NOT EXISTS metadata jsonb,
  ADD COLUMN IF NOT EXISTS dedup_key text;

CREATE INDEX IF NOT EXISTS idx_internal_messages_dedup
  ON public.internal_messages (dedup_key, created_at DESC)
  WHERE dedup_key IS NOT NULL;

-- 3. Allow service_role to insert system messages (created_by may be null for system)
DROP POLICY IF EXISTS "Staff can create internal messages" ON public.internal_messages;
CREATE POLICY "Staff can create internal messages"
ON public.internal_messages
FOR INSERT
TO authenticated
WITH CHECK (
  (source = 'user' AND created_by = auth.uid() AND is_staff(auth.uid()))
  OR (source = 'system' AND has_role(auth.uid(), 'admin'))
);

-- Restrict deletion of system messages to admins only
DROP POLICY IF EXISTS "Authors can delete own internal messages" ON public.internal_messages;
CREATE POLICY "Authors can delete own user messages"
ON public.internal_messages
FOR DELETE
TO authenticated
USING (created_by = auth.uid() AND source = 'user');

-- (Admin delete-all policy already exists.)

-- 4. Helper: post a system message with 24h dedup
CREATE OR REPLACE FUNCTION public.post_system_message(
  p_title text,
  p_content text,
  p_type internal_message_type,
  p_priority text,
  p_icon text,
  p_dedup_key text,
  p_metadata jsonb DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing uuid;
  v_id uuid;
BEGIN
  IF p_dedup_key IS NOT NULL THEN
    SELECT id INTO v_existing
    FROM public.internal_messages
    WHERE dedup_key = p_dedup_key
      AND created_at > now() - interval '24 hours'
    LIMIT 1;
    IF v_existing IS NOT NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO public.internal_messages
    (title, content, type, is_important, source, priority, icon, dedup_key, metadata, created_by)
  VALUES
    (p_title, p_content, p_type,
     CASE WHEN p_priority IN ('warning','critical') THEN true ELSE false END,
     'system', p_priority, p_icon, p_dedup_key, p_metadata, NULL)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- 5. Trigger on products stock changes
CREATE OR REPLACE FUNCTION public.products_stock_alerts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old int := COALESCE(OLD.stock_qty, 0);
  v_new int := COALESCE(NEW.stock_qty, 0);
  v_threshold int := COALESCE(NEW.low_stock_threshold, 3);
  v_today text := to_char(now(), 'YYYY-MM-DD');
BEGIN
  IF v_new = v_old THEN
    RETURN NEW;
  END IF;

  -- New stock received: increase
  IF v_new > v_old THEN
    PERFORM public.post_system_message(
      'Nuevo inventario recibido',
      '📦 ' || NEW.name || ' — recibido ' || (v_new - v_old)::text || ' unidad(es). Stock actual: ' || v_new::text,
      'inventory'::internal_message_type,
      'info',
      '📦',
      'stock_received:' || NEW.id::text || ':' || v_today,
      jsonb_build_object('product_id', NEW.id, 'qty_added', v_new - v_old, 'stock_now', v_new)
    );
  END IF;

  -- Out of stock
  IF v_new = 0 AND v_old > 0 THEN
    PERFORM public.post_system_message(
      'Producto agotado',
      '🚨 ' || NEW.name || ' está agotado.',
      'alert'::internal_message_type,
      'critical',
      '🚨',
      'stock_out:' || NEW.id::text,
      jsonb_build_object('product_id', NEW.id)
    );
  -- Low stock (crossed threshold)
  ELSIF v_new > 0 AND v_new <= v_threshold AND v_old > v_threshold THEN
    PERFORM public.post_system_message(
      'Stock bajo',
      '⚠️ ' || NEW.name || ' — quedan ' || v_new::text || ' unidad(es).',
      'inventory'::internal_message_type,
      'warning',
      '⚠️',
      'stock_low:' || NEW.id::text,
      jsonb_build_object('product_id', NEW.id, 'stock_now', v_new, 'threshold', v_threshold)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_stock_alerts ON public.products;
CREATE TRIGGER trg_products_stock_alerts
AFTER UPDATE OF stock_qty ON public.products
FOR EACH ROW
EXECUTE FUNCTION public.products_stock_alerts();

-- 6. Allow admins/reception to update product stock (admins already have ALL via "Admins manage products")
-- Reception needs explicit UPDATE for stock management:
DROP POLICY IF EXISTS "Reception can update product stock" ON public.products;
CREATE POLICY "Reception can update product stock"
ON public.products
FOR UPDATE
TO authenticated
USING (has_role(auth.uid(), 'receptionist'))
WITH CHECK (has_role(auth.uid(), 'receptionist'));

-- 7. RPC: generate ops alerts on demand (pending sales, unclosed services, EOD)
CREATE OR REPLACE FUNCTION public.run_system_alerts(p_include_eod boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pending int := 0;
  v_today_start timestamptz := date_trunc('day', now());
  v_today_end timestamptz := v_today_start + interval '1 day';
  v_today text := to_char(now(), 'YYYY-MM-DD');
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_revenue numeric := 0;
  v_posted int := 0;
  v_msg_id uuid;
  rec record;
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid,'admin') OR public.has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Pending confirmations (sales recommendations not yet confirmed)
  SELECT count(*) INTO v_pending
  FROM public.sales_recommendations
  WHERE status <> 'confirmed';

  IF v_pending > 0 THEN
    v_msg_id := public.post_system_message(
      'Ventas pendientes',
      '⚠️ ' || v_pending::text || ' venta(s) pendientes de confirmar.',
      'operational'::internal_message_type,
      'warning',
      '⚠️',
      'pending_sales:' || v_today,
      jsonb_build_object('count', v_pending)
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END IF;

  -- Unclosed services per barber today
  FOR rec IN
    SELECT sr.barber_id, b.full_name, count(*) AS c
    FROM public.sales_recommendations sr
    JOIN public.barbers b ON b.id = sr.barber_id
    WHERE sr.status <> 'confirmed'
      AND sr.created_at >= v_today_start
      AND sr.barber_id IS NOT NULL
    GROUP BY sr.barber_id, b.full_name
    HAVING count(*) >= 3
  LOOP
    v_msg_id := public.post_system_message(
      'Servicios sin cerrar',
      '💈 ' || rec.full_name || ' tiene ' || rec.c::text || ' servicio(s) sin cerrar hoy.',
      'operational'::internal_message_type,
      'warning',
      '💈',
      'unclosed:' || rec.barber_id::text || ':' || v_today,
      jsonb_build_object('barber_id', rec.barber_id, 'count', rec.c)
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END LOOP;

  -- End of day summary
  IF p_include_eod THEN
    SELECT
      count(*) FILTER (WHERE sr.service_confirmed AND sr.status = 'confirmed'),
      COALESCE(SUM(sr.service_price_at_sale) FILTER (WHERE sr.status='confirmed' AND sr.service_confirmed), 0)
    INTO v_svc_count, v_revenue
    FROM public.sales_recommendations sr
    WHERE COALESCE(sr.confirmed_at, sr.created_at) >= v_today_start
      AND COALESCE(sr.confirmed_at, sr.created_at) < v_today_end;

    SELECT count(*), COALESCE(SUM(it.price_at_sale),0) + v_revenue
    INTO v_prod_count, v_revenue
    FROM public.sales_recommendation_items it
    JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
    WHERE it.sold_status = 'sold'
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= v_today_start
      AND COALESCE(it.confirmed_at, sr.confirmed_at) < v_today_end;

    v_msg_id := public.post_system_message(
      'Resumen del día',
      '📊 Resumen del día — Servicios: ' || v_svc_count::text ||
      ' · Productos vendidos: ' || v_prod_count::text ||
      ' · Pendientes: ' || v_pending::text ||
      ' · Facturación estimada: $' || ROUND(v_revenue,2)::text,
      'operational'::internal_message_type,
      'info',
      '📊',
      'eod:' || v_today,
      jsonb_build_object(
        'services', v_svc_count, 'products', v_prod_count,
        'pending', v_pending, 'revenue', ROUND(v_revenue,2)
      )
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END IF;

  RETURN jsonb_build_object('posted', v_posted, 'pending', v_pending);
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_system_alerts(boolean) TO authenticated;
