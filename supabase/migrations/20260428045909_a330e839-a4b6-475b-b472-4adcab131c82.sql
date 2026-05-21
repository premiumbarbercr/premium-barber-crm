CREATE OR REPLACE FUNCTION public.request_my_eod_close()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_today_start timestamptz := date_trunc('day', now());
  v_today_end timestamptz := v_today_start + interval '1 day';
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

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_full_name, v_rate
  FROM public.barbers WHERE id = v_uid;
  v_rate := COALESCE(v_rate, 0.35);

  -- Aggregate from closed sales for today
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

  -- Bypass guard for system-style updates
  PERFORM set_config('app.bypass_im_guard', 'on', true);

  v_key_barber    := 'eod_close:barber:'    || v_uid::text || ':' || v_today;
  v_key_reception := 'eod_close:reception:' || v_uid::text || ':' || v_today;
  v_key_admin     := 'eod_close:admin:'     || v_uid::text || ':' || v_today;

  -- Cleanup any legacy duplicate keys for today
  DELETE FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND barber_id = v_uid
    AND closing_date = v_today
    AND dedup_key NOT IN (v_key_barber, v_key_reception, v_key_admin);

  ----------------------------------------------------------------
  -- 1) BARBER message (personal commissions)
  ----------------------------------------------------------------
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
    'closing_date', v_today
  );

  SELECT id INTO v_existing_id
  FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND barber_id = v_uid
    AND closing_date = v_today
    AND audience_type = 'barber'
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages
       SET title = v_title,
           content = v_content,
           metadata = v_metadata,
           updated_at = now()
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

  ----------------------------------------------------------------
  -- 2) RECEPTION message (operational only)
  ----------------------------------------------------------------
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

  SELECT id INTO v_existing_id
  FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND barber_id = v_uid
    AND closing_date = v_today
    AND audience_type = 'reception'
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages
       SET title = v_title,
           content = v_content,
           metadata = v_metadata,
           updated_at = now()
     WHERE id = v_existing_id;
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

  ----------------------------------------------------------------
  -- 3) ADMIN message (full financials)
  ----------------------------------------------------------------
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

  SELECT id INTO v_existing_id
  FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND barber_id = v_uid
    AND closing_date = v_today
    AND audience_type = 'admin'
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.internal_messages
       SET title = v_title,
           content = v_content,
           metadata = v_metadata,
           updated_at = now()
     WHERE id = v_existing_id;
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
    'services', v_svc_count,
    'products', v_prod_count,
    'service_commission', v_service_commission,
    'product_commission', v_product_commission_amt,
    'total_commission', v_total_commission,
    'rate', v_rate
  );
END;
$function$;