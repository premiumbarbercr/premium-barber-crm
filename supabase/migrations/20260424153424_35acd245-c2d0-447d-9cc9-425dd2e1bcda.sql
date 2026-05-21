-- 1. Add visibility column
ALTER TABLE public.internal_messages
  ADD COLUMN IF NOT EXISTS visible_to_roles public.app_role[]
  NOT NULL
  DEFAULT ARRAY['admin','receptionist','barber']::public.app_role[];

CREATE INDEX IF NOT EXISTS idx_internal_messages_visible_roles
  ON public.internal_messages USING GIN (visible_to_roles);

-- 2. Replace SELECT policy to enforce role-based visibility
DROP POLICY IF EXISTS "Staff can view internal messages" ON public.internal_messages;

CREATE POLICY "Staff can view internal messages"
ON public.internal_messages
FOR SELECT
TO authenticated
USING (
  is_staff(auth.uid())
  AND (
    has_role(auth.uid(), 'admin'::app_role)
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role = ANY (internal_messages.visible_to_roles)
    )
  )
);

-- 3. Update post_system_message to accept visible_to_roles
CREATE OR REPLACE FUNCTION public.post_system_message(
  p_title text,
  p_content text,
  p_type internal_message_type,
  p_priority text,
  p_icon text,
  p_dedup_key text,
  p_metadata jsonb DEFAULT NULL,
  p_visible_to_roles public.app_role[] DEFAULT ARRAY['admin','receptionist','barber']::public.app_role[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
    (title, content, type, is_important, source, priority, icon, dedup_key, metadata, created_by, visible_to_roles)
  VALUES
    (p_title, p_content, p_type,
     CASE WHEN p_priority IN ('warning','critical') THEN true ELSE false END,
     'system', p_priority, p_icon, p_dedup_key, p_metadata, NULL,
     COALESCE(p_visible_to_roles, ARRAY['admin','receptionist','barber']::public.app_role[]))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- 4. Update run_system_alerts to apply role visibility per alert type
CREATE OR REPLACE FUNCTION public.run_system_alerts(p_include_eod boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_admin_recep public.app_role[] := ARRAY['admin','receptionist']::public.app_role[];
  v_per_barber  public.app_role[];
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid,'admin') OR public.has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Pending confirmations (admin + reception only)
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
      jsonb_build_object('count', v_pending),
      v_admin_recep
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END IF;

  -- Unclosed services per barber today (admin + reception + that specific barber)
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
    -- Visible to admin + reception + barber role (the message text identifies which barber).
    -- Per-user filtering for the specific barber happens at app level via metadata.barber_id.
    v_per_barber := ARRAY['admin','receptionist','barber']::public.app_role[];
    v_msg_id := public.post_system_message(
      'Servicios sin cerrar',
      '💈 ' || rec.full_name || ' tiene ' || rec.c::text || ' servicio(s) sin cerrar hoy.',
      'operational'::internal_message_type,
      'warning',
      '💈',
      'unclosed:' || rec.barber_id::text || ':' || v_today,
      jsonb_build_object('barber_id', rec.barber_id, 'count', rec.c, 'barber_scoped', true),
      v_per_barber
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END LOOP;

  -- End of day summary (admin + reception only — contains revenue)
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
      ),
      v_admin_recep
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END IF;

  RETURN jsonb_build_object('posted', v_posted, 'pending', v_pending);
END;
$function$;
