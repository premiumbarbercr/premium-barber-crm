-- Helper: format integer colones as "₡10,072"
CREATE OR REPLACE FUNCTION public.format_crc(p_amount numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT '₡' || to_char(ROUND(COALESCE(p_amount, 0)), 'FM999,999,999,990');
$$;

-- Rewrite run_system_alerts:
--  * pending excludes closed
--  * EOD confirmed totals come from closed_sales
--  * all amounts use format_crc()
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
  v_product_commission numeric := 0.10;
  v_b_svc int; v_b_prod int; v_b_pending int; v_b_earnings numeric;
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid,'admin') OR public.has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Pending = not yet closed AND no closed_sales row references it.
  -- 'closed' status is explicitly excluded.
  SELECT count(*) INTO v_pending
  FROM public.sales_recommendations sr
  WHERE sr.status NOT IN ('closed','cancelled')
    AND NOT EXISTS (
      SELECT 1 FROM public.closed_sales cs
       WHERE sr.id = ANY(cs.rec_ids)
    );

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

  -- Unclosed services per barber today (still uses sales_recommendations directly)
  FOR rec IN
    SELECT sr.barber_id, b.full_name, count(*) AS c
    FROM public.sales_recommendations sr
    JOIN public.barbers b ON b.id = sr.barber_id
    WHERE sr.status NOT IN ('closed','cancelled')
      AND NOT EXISTS (
        SELECT 1 FROM public.closed_sales cs WHERE sr.id = ANY(cs.rec_ids)
      )
      AND sr.created_at >= v_today_start
      AND sr.barber_id IS NOT NULL
    GROUP BY sr.barber_id, b.full_name
    HAVING count(*) >= 3
  LOOP
    v_msg_id := public.post_system_message(
      'Servicios sin cerrar',
      '💈 ' || rec.full_name || ' tiene ' || rec.c::text || ' servicio(s) sin cerrar hoy.',
      'operational'::internal_message_type, 'warning', '💈',
      'unclosed_admin:' || rec.barber_id::text || ':' || v_today,
      jsonb_build_object('barber_id', rec.barber_id, 'count', rec.c),
      v_admin_recep, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;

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

  IF p_include_eod THEN
    -- Source of truth: closed_sales for the day
    SELECT
      COALESCE(SUM(cs.service_total), 0),
      COALESCE(SUM(cs.product_total), 0),
      COALESCE(SUM(cs.total_amount), 0)
    INTO v_service_revenue, v_product_revenue, v_confirmed_total
    FROM public.closed_sales cs
    WHERE cs.closed_at >= v_today_start AND cs.closed_at < v_today_end;

    -- Service line count from closed sale items
    SELECT
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
    INTO v_svc_count, v_prod_count
    FROM public.closed_sale_items csi
    JOIN public.closed_sales cs ON cs.id = csi.closed_sale_id
    WHERE cs.closed_at >= v_today_start AND cs.closed_at < v_today_end;

    v_total_revenue := v_confirmed_total;

    -- Commissions: services use each barber's rate; products flat 10%
    SELECT COALESCE(SUM(cs.service_total * COALESCE(b.service_commission_rate, 0.35)), 0)
    INTO v_total_commissions
    FROM public.closed_sales cs
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    WHERE cs.closed_at >= v_today_start AND cs.closed_at < v_today_end;

    v_total_commissions := v_total_commissions + (v_product_revenue * v_product_commission);
    v_margin := v_total_revenue - v_total_commissions;

    -- ADMIN-ONLY summary
    v_msg_id := public.post_system_message(
      'Resumen del día (Admin)',
      '📊 Cierre del día — Servicios: ' || v_svc_count::text ||
      ' · Productos: ' || v_prod_count::text ||
      ' · Facturación: ' || public.format_crc(v_total_revenue) ||
      ' · Comisiones: ' || public.format_crc(v_total_commissions) ||
      ' · Margen: ' || public.format_crc(v_margin),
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

    -- ADMIN + RECEPTION summary
    v_msg_id := public.post_system_message(
      'Resumen del día (Recepción)',
      '📊 Cierre del día — Servicios: ' || v_svc_count::text ||
      ' · Productos vendidos: ' || v_prod_count::text ||
      ' · Pendientes: ' || v_pending::text ||
      ' · Ventas confirmadas: ' || public.format_crc(v_confirmed_total),
      'operational'::internal_message_type, 'info', '📊',
      'eod_reception:' || v_today,
      jsonb_build_object(
        'services', v_svc_count, 'products', v_prod_count,
        'pending', v_pending, 'confirmed_total', ROUND(v_confirmed_total,2)
      ),
      v_admin_recep, NULL
    );
    IF v_msg_id IS NOT NULL THEN v_posted := v_posted + 1; END IF;

    -- PER-BARBER summaries from closed_sales
    FOR rec IN
      SELECT id, full_name, COALESCE(service_commission_rate, 0.35) AS rate
      FROM public.barbers
      WHERE is_active = true AND public.has_role(id, 'barber')
    LOOP
      SELECT
        COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) * rec.rate
        + COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) * v_product_commission
      INTO v_b_svc, v_b_prod, v_b_earnings
      FROM public.closed_sales cs
      LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
      WHERE cs.barber_id = rec.id
        AND cs.closed_at >= v_today_start
        AND cs.closed_at < v_today_end;

      SELECT count(*) INTO v_b_pending
      FROM public.sales_recommendations sr
      WHERE sr.barber_id = rec.id
        AND sr.status NOT IN ('closed','cancelled')
        AND NOT EXISTS (SELECT 1 FROM public.closed_sales cs WHERE sr.id = ANY(cs.rec_ids))
        AND sr.created_at >= v_today_start;

      IF v_b_svc = 0 AND v_b_prod = 0 AND v_b_pending = 0 THEN
        CONTINUE;
      END IF;

      v_msg_id := public.post_system_message(
        'Tu cierre del día',
        '📊 Tu cierre del día' || E'\n' ||
        'Servicios realizados: ' || v_b_svc::text || E'\n' ||
        'Productos vendidos: ' || v_b_prod::text || E'\n' ||
        'Pendientes de recepción: ' || v_b_pending::text || E'\n' ||
        'Ganancia estimada: ' || public.format_crc(v_b_earnings),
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