-- Helper: Costa Rica business day window
CREATE OR REPLACE FUNCTION public.cr_day_bounds(p_date date)
RETURNS TABLE(day_start timestamptz, day_end timestamptz)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT
    (p_date::timestamp AT TIME ZONE 'America/Costa_Rica') AS day_start,
    ((p_date + 1)::timestamp AT TIME ZONE 'America/Costa_Rica') AS day_end;
$$;

-- 1) Barber personal closing: use Costa Rica business day for "today"
CREATE OR REPLACE FUNCTION public.request_my_eod_close()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'America/Costa_Rica')::date;
  v_today_start timestamptz;
  v_today_end timestamptz;
  v_full_name text;
  v_rate numeric;
  v_product_commission numeric := 0.10;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_service_revenue numeric := 0;
  v_product_revenue numeric := 0;
  v_service_commission numeric := 0;
  v_product_commission_amt numeric := 0;
  v_total_commission numeric := 0;
  v_pending int := 0;
  v_existing_id uuid;
  v_title text;
  v_content text;
  v_metadata jsonb;
  v_key_barber text;
  v_key_reception text;
  v_key_admin text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF NOT public.has_role(v_uid, 'barber') THEN
    RAISE EXCEPTION 'Only barbers can request their own closing';
  END IF;

  SELECT day_start, day_end INTO v_today_start, v_today_end
  FROM public.cr_day_bounds(v_today);

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_full_name, v_rate
  FROM public.barbers WHERE id = v_uid;
  v_rate := COALESCE(v_rate, 0.35);

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0)
  INTO v_svc_count, v_prod_count, v_service_revenue, v_product_revenue
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND cs.closed_at >= v_today_start
    AND cs.closed_at < v_today_end;

  v_service_commission := ROUND(v_service_revenue * v_rate, 2);
  v_product_commission_amt := ROUND(v_product_revenue * v_product_commission, 2);
  v_total_commission := v_service_commission + v_product_commission_amt;

  SELECT count(*) INTO v_pending
  FROM public.sales_recommendations sr
  WHERE sr.barber_id = v_uid
    AND sr.status NOT IN ('closed','cancelled')
    AND NOT EXISTS (SELECT 1 FROM public.closed_sales cs WHERE sr.id = ANY(cs.rec_ids))
    AND sr.created_at >= v_today_start;

  PERFORM set_config('app.bypass_im_guard', 'on', true);

  v_key_barber    := 'eod_close:barber:'    || v_uid::text || ':' || v_today;
  v_key_reception := 'eod_close:reception:' || v_uid::text || ':' || v_today;
  v_key_admin     := 'eod_close:admin:'     || v_uid::text || ':' || v_today;

  DELETE FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND barber_id = v_uid
    AND closing_date = v_today
    AND dedup_key NOT IN (v_key_barber, v_key_reception, v_key_admin);

  -- BARBER message
  v_title := 'Mi cierre del día';
  v_content :=
    '📊 Mi cierre del día' || E'\n' ||
    'Servicios: ' || v_svc_count::text || E'\n' ||
    'Productos: ' || v_prod_count::text || E'\n' ||
    'Comisión servicios: ' || public.format_crc(v_service_commission) || E'\n' ||
    'Comisión productos: ' || public.format_crc(v_product_commission_amt) || E'\n' ||
    'Total comisión: ' || public.format_crc(v_total_commission) ||
    CASE WHEN v_pending > 0 THEN E'\nPendientes de recepción: ' || v_pending::text ELSE '' END;
  v_metadata := jsonb_build_object(
    'services', v_svc_count, 'products', v_prod_count,
    'service_commission', v_service_commission,
    'product_commission', v_product_commission_amt,
    'total_commission', v_total_commission,
    'pending', v_pending, 'rate', v_rate,
    'closing_date', v_today,
    'day_start', v_today_start, 'day_end', v_today_end
  );

  SELECT id INTO v_existing_id FROM public.internal_messages
  WHERE type = 'daily_closing' AND barber_id = v_uid
    AND closing_date = v_today AND audience_type = 'barber' LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages
       SET title=v_title, content=v_content, metadata=v_metadata, updated_at=now()
     WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon,
       dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id,
       barber_id, closing_date, audience_type)
    VALUES
      (v_title, v_content, 'daily_closing'::internal_message_type, false,
       'system', 'info', '📊', v_key_barber, v_metadata, NULL,
       ARRAY['barber']::public.app_role[], v_uid,
       v_uid, v_today, 'barber');
  END IF;

  -- RECEPTION message
  v_title := 'Cierre de barbero — ' || COALESCE(v_full_name, 'Barbero');
  v_content :=
    '📋 Cierre operativo' || E'\n' ||
    'Barbero: ' || COALESCE(v_full_name, '—') || E'\n' ||
    'Servicios: ' || v_svc_count::text || E'\n' ||
    'Productos: ' || v_prod_count::text ||
    CASE WHEN v_pending > 0 THEN E'\nPendientes: ' || v_pending::text ELSE '' END;
  v_metadata := jsonb_build_object(
    'barber_id', v_uid, 'barber_name', v_full_name,
    'services', v_svc_count, 'products', v_prod_count,
    'pending', v_pending, 'closing_date', v_today
  );

  SELECT id INTO v_existing_id FROM public.internal_messages
  WHERE type = 'daily_closing' AND barber_id = v_uid
    AND closing_date = v_today AND audience_type = 'reception' LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages SET title=v_title, content=v_content, metadata=v_metadata, updated_at=now() WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon,
       dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id,
       barber_id, closing_date, audience_type)
    VALUES
      (v_title, v_content, 'daily_closing'::internal_message_type, false,
       'system', 'info', '📋', v_key_reception, v_metadata, NULL,
       ARRAY['receptionist','admin']::public.app_role[], NULL,
       v_uid, v_today, 'reception');
  END IF;

  -- ADMIN message
  v_title := 'Cierre financiero — ' || COALESCE(v_full_name, 'Barbero');
  v_content :=
    '💰 Cierre financiero' || E'\n' ||
    'Barbero: ' || COALESCE(v_full_name, '—') || E'\n' ||
    'Servicios: ' || v_svc_count::text || ' (' || public.format_crc(v_service_revenue) || ')' || E'\n' ||
    'Productos: ' || v_prod_count::text || ' (' || public.format_crc(v_product_revenue) || ')' || E'\n' ||
    'Comisión servicios: ' || public.format_crc(v_service_commission) || E'\n' ||
    'Comisión productos: ' || public.format_crc(v_product_commission_amt) || E'\n' ||
    'Total comisión: ' || public.format_crc(v_total_commission);
  v_metadata := jsonb_build_object(
    'barber_id', v_uid, 'barber_name', v_full_name,
    'services', v_svc_count, 'products', v_prod_count,
    'service_revenue', v_service_revenue, 'product_revenue', v_product_revenue,
    'service_commission', v_service_commission,
    'product_commission', v_product_commission_amt,
    'total_commission', v_total_commission,
    'rate', v_rate, 'closing_date', v_today
  );

  SELECT id INTO v_existing_id FROM public.internal_messages
  WHERE type = 'daily_closing' AND barber_id = v_uid
    AND closing_date = v_today AND audience_type = 'admin' LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages SET title=v_title, content=v_content, metadata=v_metadata, updated_at=now() WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon,
       dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id,
       barber_id, closing_date, audience_type)
    VALUES
      (v_title, v_content, 'daily_closing'::internal_message_type, false,
       'system', 'info', '💰', v_key_admin, v_metadata, NULL,
       ARRAY['admin']::public.app_role[], NULL,
       v_uid, v_today, 'admin');
  END IF;

  RETURN jsonb_build_object(
    'services', v_svc_count, 'products', v_prod_count,
    'service_commission', v_service_commission,
    'product_commission', v_product_commission_amt,
    'total_commission', v_total_commission,
    'rate', v_rate,
    'day_start', v_today_start, 'day_end', v_today_end
  );
END;
$function$;

-- 2) Admin per-barber closing
CREATE OR REPLACE FUNCTION public.admin_close_barber(p_barber_id uuid, p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_svc_subtotal numeric := 0;
  v_prod_subtotal numeric := 0;
  v_svc_commission numeric := 0;
  v_prod_commission numeric := 0;
  v_total_commission numeric := 0;
  v_total_generated numeric := 0;
  v_barber_name text;
  v_title text;
  v_content text;
  v_metadata jsonb;
  v_existing_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;
  IF NOT public.has_role(p_barber_id, 'barber') THEN
    RAISE EXCEPTION 'Target user is not a barber';
  END IF;

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_barber_name, v_rate
  FROM public.barbers WHERE id = p_barber_id;
  v_rate := COALESCE(v_rate, 0.35);

  SELECT day_start, day_end INTO v_day_start, v_day_end
  FROM public.cr_day_bounds(p_date);

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0)
  INTO v_svc_count, v_prod_count, v_svc_subtotal, v_prod_subtotal
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = p_barber_id
    AND cs.closed_at >= v_day_start
    AND cs.closed_at < v_day_end;

  v_svc_commission := ROUND(v_svc_subtotal * v_rate, 2);
  v_prod_commission := ROUND(v_prod_subtotal * v_product_rate, 2);
  v_total_commission := v_svc_commission + v_prod_commission;
  v_total_generated := v_svc_subtotal + v_prod_subtotal;

  v_title := 'Cierre de ' || COALESCE(v_barber_name, '—') || ' (' || to_char(p_date, 'DD/MM/YYYY') || ')';
  v_content :=
    'Cierre de ' || COALESCE(v_barber_name, '—') || E'\n' ||
    'Servicios: ' || v_svc_count::text || E'\n' ||
    'Productos vendidos: ' || v_prod_count::text || E'\n' ||
    'Subtotal servicios: ' || public.format_crc(v_svc_subtotal) || E'\n' ||
    'Subtotal productos: ' || public.format_crc(v_prod_subtotal) || E'\n' ||
    'Comisión servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
    'Comisión productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
    'Total comisión: ' || public.format_crc(v_total_commission) || E'\n' ||
    'Total generado: ' || public.format_crc(v_total_generated);

  v_metadata := jsonb_build_object(
    'closing_type', 'barber_closing',
    'barber_id', p_barber_id, 'barber_name', v_barber_name,
    'date', p_date, 'rate', v_rate,
    'services', v_svc_count, 'products', v_prod_count,
    'service_subtotal', v_svc_subtotal, 'product_subtotal', v_prod_subtotal,
    'service_commission', v_svc_commission, 'product_commission', v_prod_commission,
    'total_commission', v_total_commission, 'total_generated', v_total_generated,
    'day_start', v_day_start, 'day_end', v_day_end
  );

  PERFORM set_config('app.bypass_im_guard', 'on', true);

  SELECT id INTO v_existing_id FROM public.internal_messages
  WHERE type = 'daily_closing' AND audience_type = 'admin'
    AND closing_date = p_date AND barber_id = p_barber_id
    AND (metadata->>'closing_type') = 'barber_closing' LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages SET title=v_title, content=v_content, metadata=v_metadata, updated_at=now() WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon,
       dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id,
       barber_id, closing_date, audience_type)
    VALUES
      (v_title, v_content, 'daily_closing', false, 'system', 'info', '📊',
       'admin_barber_closing:' || p_barber_id::text || ':' || to_char(p_date, 'YYYY-MM-DD'),
       v_metadata, NULL, ARRAY['admin']::public.app_role[], NULL,
       p_barber_id, p_date, 'admin');
  END IF;

  RETURN v_metadata;
END;
$$;

-- 3) Admin general closing
CREATE OR REPLACE FUNCTION public.admin_close_general(p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product_rate numeric := 0.10;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_per_barber jsonb := '[]'::jsonb;
  v_total_services int := 0;
  v_total_products int := 0;
  v_total_generated numeric := 0;
  v_total_commissions numeric := 0;
  v_neto numeric := 0;
  v_title text;
  v_content text;
  v_lines text := '';
  rec record;
  v_metadata jsonb;
  v_existing_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end
  FROM public.cr_day_bounds(p_date);

  FOR rec IN
    SELECT
      cs.barber_id,
      COALESCE(b.full_name, '—') AS barber_name,
      COALESCE(b.service_commission_rate, 0.35) AS rate,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0) AS prod_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) AS svc_subtotal,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) AS prod_subtotal
    FROM public.closed_sales cs
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE cs.closed_at >= v_day_start
      AND cs.closed_at < v_day_end
      AND cs.barber_id IS NOT NULL
    GROUP BY cs.barber_id, b.full_name, b.service_commission_rate
    ORDER BY b.full_name
  LOOP
    DECLARE
      v_svc_comm numeric := ROUND(rec.svc_subtotal * rec.rate, 2);
      v_prod_comm numeric := ROUND(rec.prod_subtotal * v_product_rate, 2);
      v_tot_comm numeric := v_svc_comm + v_prod_comm;
      v_tot_gen numeric := rec.svc_subtotal + rec.prod_subtotal;
    BEGIN
      v_per_barber := v_per_barber || jsonb_build_object(
        'barber_id', rec.barber_id, 'barber_name', rec.barber_name,
        'rate', rec.rate,
        'services', rec.svc_count, 'products', rec.prod_count,
        'service_subtotal', rec.svc_subtotal, 'product_subtotal', rec.prod_subtotal,
        'service_commission', v_svc_comm, 'product_commission', v_prod_comm,
        'total_commission', v_tot_comm, 'total_generated', v_tot_gen
      );

      v_lines := v_lines ||
        '— ' || rec.barber_name || ' —' || E'\n' ||
        'Servicios: ' || rec.svc_count::text || ' · Productos: ' || rec.prod_count::text || E'\n' ||
        'Subtotal servicios: ' || public.format_crc(rec.svc_subtotal) || E'\n' ||
        'Subtotal productos: ' || public.format_crc(rec.prod_subtotal) || E'\n' ||
        'Comisión servicios (' || ROUND(rec.rate * 100)::text || '%): ' || public.format_crc(v_svc_comm) || E'\n' ||
        'Comisión productos (10%): ' || public.format_crc(v_prod_comm) || E'\n' ||
        'Total comisión: ' || public.format_crc(v_tot_comm) || E'\n' ||
        'Total generado: ' || public.format_crc(v_tot_gen) || E'\n\n';

      v_total_services := v_total_services + rec.svc_count;
      v_total_products := v_total_products + rec.prod_count;
      v_total_generated := v_total_generated + v_tot_gen;
      v_total_commissions := v_total_commissions + v_tot_comm;
    END;
  END LOOP;

  v_neto := v_total_generated - v_total_commissions;

  v_title := 'Cierre general del día (' || to_char(p_date, 'DD/MM/YYYY') || ')';
  v_content :=
    'Cierre general del día' || E'\n\n' ||
    COALESCE(NULLIF(v_lines, ''), 'Sin ventas registradas para este día.' || E'\n\n') ||
    '═══════════════' || E'\n' ||
    'Total servicios: ' || v_total_services::text || E'\n' ||
    'Total productos vendidos: ' || v_total_products::text || E'\n' ||
    'Total generado: ' || public.format_crc(v_total_generated) || E'\n' ||
    'Total comisiones: ' || public.format_crc(v_total_commissions) || E'\n' ||
    'Neto negocio: ' || public.format_crc(v_neto);

  v_metadata := jsonb_build_object(
    'closing_type', 'general_closing',
    'date', p_date,
    'per_barber', v_per_barber,
    'total_services', v_total_services,
    'total_products', v_total_products,
    'total_generated', v_total_generated,
    'total_commissions', v_total_commissions,
    'neto_negocio', v_neto,
    'day_start', v_day_start, 'day_end', v_day_end
  );

  PERFORM set_config('app.bypass_im_guard', 'on', true);

  SELECT id INTO v_existing_id FROM public.internal_messages
  WHERE type = 'daily_closing' AND audience_type = 'admin'
    AND closing_date = p_date AND barber_id IS NULL
    AND (metadata->>'closing_type') = 'general_closing' LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages SET title=v_title, content=v_content, metadata=v_metadata, updated_at=now() WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon,
       dedup_key, metadata, created_by, visible_to_roles, visible_to_user_id,
       barber_id, closing_date, audience_type)
    VALUES
      (v_title, v_content, 'daily_closing', false, 'system', 'info', '🏢',
       'admin_general_closing:' || to_char(p_date, 'YYYY-MM-DD'),
       v_metadata, NULL, ARRAY['admin']::public.app_role[], NULL,
       NULL, p_date, 'admin');
  END IF;

  RETURN v_metadata;
END;
$$;