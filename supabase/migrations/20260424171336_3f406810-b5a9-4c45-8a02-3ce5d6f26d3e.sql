-- 1. Add per-user targeting column
ALTER TABLE public.internal_messages
  ADD COLUMN IF NOT EXISTS visible_to_user_id uuid;

CREATE INDEX IF NOT EXISTS idx_internal_messages_visible_to_user
  ON public.internal_messages (visible_to_user_id)
  WHERE visible_to_user_id IS NOT NULL;

-- 2. Update SELECT policy to honor per-user targeting
DROP POLICY IF EXISTS "Staff can view internal messages" ON public.internal_messages;

CREATE POLICY "Staff can view internal messages"
ON public.internal_messages FOR SELECT TO authenticated
USING (
  is_staff(auth.uid()) AND (
    -- Admins see everything
    has_role(auth.uid(), 'admin')
    -- Or the message is targeted to this specific user
    OR (visible_to_user_id IS NOT NULL AND visible_to_user_id = auth.uid())
    -- Or no per-user target AND this user's role is in visible_to_roles
    OR (
      visible_to_user_id IS NULL AND EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid()
          AND ur.role = ANY (internal_messages.visible_to_roles)
      )
    )
  )
);

-- 3. Extend post_system_message to accept an optional target user
CREATE OR REPLACE FUNCTION public.post_system_message(
  p_title text,
  p_content text,
  p_type internal_message_type,
  p_priority text,
  p_icon text,
  p_dedup_key text,
  p_metadata jsonb DEFAULT NULL,
  p_visible_to_roles app_role[] DEFAULT ARRAY['admin'::app_role,'receptionist'::app_role,'barber'::app_role],
  p_visible_to_user_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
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
    (title, content, type, is_important, source, priority, icon,
     dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id)
  VALUES
    (p_title, p_content, p_type,
     CASE WHEN p_priority IN ('warning','critical') THEN true ELSE false END,
     'system', p_priority, p_icon, p_dedup_key, p_metadata, NULL,
     COALESCE(p_visible_to_roles, ARRAY['admin','receptionist','barber']::public.app_role[]),
     p_visible_to_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- 4. Replace run_system_alerts with role-specific EOD summaries
CREATE OR REPLACE FUNCTION public.run_system_alerts(p_include_eod boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pending int := 0;
  v_today_start timestamptz := date_trunc('day', now());
  v_today_end timestamptz := v_today_start + interval '1 day';
  v_today text := to_char(now(), 'YYYY-MM-DD');
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_service_revenue numeric := 0;
  v_product_revenue numeric := 0;
  v_total_revenue numeric := 0;
  v_total_commissions numeric := 0;
  v_margin numeric := 0;
  v_confirmed_total numeric := 0;
  v_posted int := 0;
  v_msg_id uuid;
  rec record;
  v_admin_only public.app_role[] := ARRAY['admin']::public.app_role[];
  v_admin_recep public.app_role[] := ARRAY['admin','receptionist']::public.app_role[];
  v_barber_only public.app_role[] := ARRAY['barber']::public.app_role[];
  v_per_barber  public.app_role[];
  v_product_commission numeric := 0.10;
  v_b_svc int; v_b_prod int; v_b_pending int; v_b_earnings numeric; v_b_rate numeric;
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
      'operational'::internal_message_type, 'warning', '⚠️',
      'pending_sales:' || v_today,
      jsonb_build_object('count', v_pending),
      v_admin_recep, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END IF;

  -- Unclosed services per barber today (admin + reception + that specific barber via visible_to_user_id)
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
    -- Admin + reception view
    v_msg_id := public.post_system_message(
      'Servicios sin cerrar',
      '💈 ' || rec.full_name || ' tiene ' || rec.c::text || ' servicio(s) sin cerrar hoy.',
      'operational'::internal_message_type, 'warning', '💈',
      'unclosed_admin:' || rec.barber_id::text || ':' || v_today,
      jsonb_build_object('barber_id', rec.barber_id, 'count', rec.c),
      v_admin_recep, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;

    -- Barber-specific view (only that barber)
    v_msg_id := public.post_system_message(
      'Tienes servicios sin cerrar',
      '💈 Tienes ' || rec.c::text || ' servicio(s) sin cerrar hoy.',
      'operational'::internal_message_type, 'warning', '💈',
      'unclosed_barber:' || rec.barber_id::text || ':' || v_today,
      jsonb_build_object('count', rec.c),
      v_barber_only, rec.barber_id
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
  END LOOP;

  -- End of day summaries (role-specific)
  IF p_include_eod THEN
    -- Aggregate today's confirmed totals
    SELECT
      count(*) FILTER (WHERE sr.service_confirmed AND sr.status = 'confirmed' AND sr.service_price_at_sale > 0),
      COALESCE(SUM(sr.service_price_at_sale) FILTER (WHERE sr.status='confirmed' AND sr.service_confirmed), 0)
    INTO v_svc_count, v_service_revenue
    FROM public.sales_recommendations sr
    WHERE COALESCE(sr.confirmed_at, sr.created_at) >= v_today_start
      AND COALESCE(sr.confirmed_at, sr.created_at) < v_today_end
      AND sr.barber_id IS NOT NULL
      AND public.has_role(sr.barber_id, 'barber');

    SELECT count(*), COALESCE(SUM(it.price_at_sale),0)
    INTO v_prod_count, v_product_revenue
    FROM public.sales_recommendation_items it
    JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
    WHERE it.sold_status = 'sold'
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= v_today_start
      AND COALESCE(it.confirmed_at, sr.confirmed_at) < v_today_end
      AND sr.barber_id IS NOT NULL
      AND public.has_role(sr.barber_id, 'barber');

    v_total_revenue := v_service_revenue + v_product_revenue;
    v_confirmed_total := v_total_revenue;

    -- Total commissions across all barbers today
    SELECT COALESCE(SUM(
      COALESCE(sr.service_price_at_sale,0) * COALESCE(b.service_commission_rate, 0.35)
    ), 0)
    INTO v_total_commissions
    FROM public.sales_recommendations sr
    JOIN public.barbers b ON b.id = sr.barber_id
    WHERE sr.status = 'confirmed' AND sr.service_confirmed
      AND COALESCE(sr.confirmed_at, sr.created_at) >= v_today_start
      AND COALESCE(sr.confirmed_at, sr.created_at) < v_today_end
      AND public.has_role(sr.barber_id, 'barber');

    v_total_commissions := v_total_commissions + (v_product_revenue * v_product_commission);
    v_margin := v_total_revenue - v_total_commissions;

    -- ADMIN-ONLY summary (revenue, commissions, margin)
    v_msg_id := public.post_system_message(
      'Resumen del día (Admin)',
      '📊 Cierre del día — Servicios: ' || v_svc_count::text ||
      ' · Productos: ' || v_prod_count::text ||
      ' · Facturación: $' || ROUND(v_total_revenue,2)::text ||
      ' · Comisiones: $' || ROUND(v_total_commissions,2)::text ||
      ' · Margen: $' || ROUND(v_margin,2)::text,
      'operational'::internal_message_type, 'info', '📊',
      'eod_admin:' || v_today,
      jsonb_build_object(
        'services', v_svc_count, 'products', v_prod_count,
        'revenue', ROUND(v_total_revenue,2),
        'commissions', ROUND(v_total_commissions,2),
        'margin', ROUND(v_margin,2)
      ),
      v_admin_only, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;

    -- ADMIN + RECEPTION summary (no commissions/margin)
    v_msg_id := public.post_system_message(
      'Resumen del día (Recepción)',
      '📊 Cierre del día — Servicios: ' || v_svc_count::text ||
      ' · Productos vendidos: ' || v_prod_count::text ||
      ' · Pendientes: ' || v_pending::text ||
      ' · Ventas confirmadas: $' || ROUND(v_confirmed_total,2)::text,
      'operational'::internal_message_type, 'info', '📊',
      'eod_reception:' || v_today,
      jsonb_build_object(
        'services', v_svc_count, 'products', v_prod_count,
        'pending', v_pending, 'confirmed_total', ROUND(v_confirmed_total,2)
      ),
      v_admin_recep, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;

    -- PER-BARBER summaries (each barber sees only their own)
    FOR rec IN
      SELECT id, full_name, COALESCE(service_commission_rate, 0.35) AS rate
      FROM public.barbers
      WHERE is_active = true AND public.has_role(id, 'barber')
    LOOP
      -- Barber's own services today
      SELECT
        count(*) FILTER (WHERE sr.service_confirmed AND sr.status='confirmed' AND sr.service_price_at_sale > 0),
        COALESCE(SUM(sr.service_price_at_sale * rec.rate)
          FILTER (WHERE sr.service_confirmed AND sr.status='confirmed' AND sr.service_price_at_sale > 0), 0)
      INTO v_b_svc, v_b_earnings
      FROM public.sales_recommendations sr
      WHERE sr.barber_id = rec.id
        AND COALESCE(sr.confirmed_at, sr.created_at) >= v_today_start
        AND COALESCE(sr.confirmed_at, sr.created_at) < v_today_end;

      -- Barber's own product sales today
      SELECT
        count(*),
        v_b_earnings + COALESCE(SUM(it.price_at_sale * v_product_commission), 0)
      INTO v_b_prod, v_b_earnings
      FROM public.sales_recommendation_items it
      JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
      WHERE sr.barber_id = rec.id
        AND it.sold_status = 'sold'
        AND COALESCE(it.confirmed_at, sr.confirmed_at) >= v_today_start
        AND COALESCE(it.confirmed_at, sr.confirmed_at) < v_today_end;

      -- Barber's own pending reception confirmations
      SELECT count(*) INTO v_b_pending
      FROM public.sales_recommendations sr
      WHERE sr.barber_id = rec.id
        AND sr.status <> 'confirmed'
        AND sr.created_at >= v_today_start;

      -- Skip if barber had no activity today
      IF v_b_svc = 0 AND v_b_prod = 0 AND v_b_pending = 0 THEN
        CONTINUE;
      END IF;

      v_msg_id := public.post_system_message(
        'Tu cierre del día',
        '📊 Tu cierre del día' || E'\n' ||
        'Servicios realizados: ' || v_b_svc::text || E'\n' ||
        'Productos vendidos: ' || v_b_prod::text || E'\n' ||
        'Pendientes de recepción: ' || v_b_pending::text || E'\n' ||
        'Ganancia estimada: $' || ROUND(v_b_earnings, 2)::text,
        'operational'::internal_message_type, 'info', '📊',
        'eod_barber:' || rec.id::text || ':' || v_today,
        jsonb_build_object(
          'services', v_b_svc, 'products', v_b_prod,
          'pending', v_b_pending, 'earnings', ROUND(v_b_earnings, 2)
        ),
        v_barber_only, rec.id
      );
      IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('posted', v_posted, 'pending', v_pending);
END;
$function$;