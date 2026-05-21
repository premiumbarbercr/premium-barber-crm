CREATE OR REPLACE FUNCTION public.request_my_eod_close()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_barber boolean;
  v_barber_name text;
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_today text := to_char(now(), 'YYYY-MM-DD');
  v_today_start timestamptz := date_trunc('day', now());
  v_today_end timestamptz := v_today_start + interval '1 day';
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_svc_subtotal numeric := 0;
  v_prod_subtotal numeric := 0;
  v_svc_commission numeric := 0;
  v_prod_commission numeric := 0;
  v_total_commission numeric := 0;
  v_total numeric := 0;
  v_dedup_barber text;
  v_dedup_reception text;
  v_dedup_admin text;
  v_updated int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_is_barber := public.has_role(v_uid, 'barber');
  IF NOT v_is_barber THEN
    RAISE EXCEPTION 'Forbidden: only barbers can request their own closing';
  END IF;

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_barber_name, v_rate
  FROM public.barbers
  WHERE id = v_uid;
  v_rate := COALESCE(v_rate, 0.35);
  v_barber_name := COALESCE(v_barber_name, 'Barbero');

  -- Aggregate today's closed sales for this barber
  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0)
  INTO v_svc_count, v_prod_count, v_svc_subtotal, v_prod_subtotal
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND cs.closed_at >= v_today_start
    AND cs.closed_at < v_today_end;

  v_svc_commission := ROUND(v_svc_subtotal * v_rate, 2);
  v_prod_commission := ROUND(v_prod_subtotal * v_product_rate, 2);
  v_total_commission := v_svc_commission + v_prod_commission;
  v_total := v_svc_subtotal + v_prod_subtotal;

  v_dedup_barber := 'eod_request_barber:' || v_uid::text || ':' || v_today;
  v_dedup_reception := 'eod_request_reception:' || v_uid::text || ':' || v_today;
  v_dedup_admin := 'eod_request_admin:' || v_uid::text || ':' || v_today;

  -- BARBER message (personal commissions, no totals other than own commission)
  UPDATE public.internal_messages SET
    title = 'Mi cierre del día',
    content = '📊 Mi cierre del día' || E'\n' ||
              'Servicios realizados: ' || v_svc_count::text || E'\n' ||
              'Productos vendidos: ' || v_prod_count::text || E'\n' ||
              'Comisión por servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
              'Comisión por productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
              'Total de comisión del día: ' || public.format_crc(v_total_commission),
    metadata = jsonb_build_object(
      'services', v_svc_count, 'products', v_prod_count,
      'service_commission', v_svc_commission,
      'product_commission', v_prod_commission,
      'total_commission', v_total_commission,
      'rate', v_rate
    ),
    updated_at = now()
  WHERE dedup_key = v_dedup_barber;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon, dedup_key, metadata,
       created_by, visible_to_roles, visible_to_user_id)
    VALUES (
      'Mi cierre del día',
      '📊 Mi cierre del día' || E'\n' ||
        'Servicios realizados: ' || v_svc_count::text || E'\n' ||
        'Productos vendidos: ' || v_prod_count::text || E'\n' ||
        'Comisión por servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
        'Comisión por productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
        'Total de comisión del día: ' || public.format_crc(v_total_commission),
      'operational'::internal_message_type, false, 'system', 'info', '📊',
      v_dedup_barber,
      jsonb_build_object(
        'services', v_svc_count, 'products', v_prod_count,
        'service_commission', v_svc_commission,
        'product_commission', v_prod_commission,
        'total_commission', v_total_commission,
        'rate', v_rate
      ),
      NULL, ARRAY['barber']::public.app_role[], v_uid
    );
  END IF;

  -- RECEPTION message (operational only, no money)
  UPDATE public.internal_messages SET
    title = 'Cierre solicitado por ' || v_barber_name,
    content = '📋 Cierre solicitado por ' || v_barber_name || E'\n' ||
              'Servicios realizados: ' || v_svc_count::text || E'\n' ||
              'Productos vendidos: ' || v_prod_count::text,
    metadata = jsonb_build_object('barber_id', v_uid, 'services', v_svc_count, 'products', v_prod_count),
    updated_at = now()
  WHERE dedup_key = v_dedup_reception;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon, dedup_key, metadata,
       created_by, visible_to_roles, visible_to_user_id)
    VALUES (
      'Cierre solicitado por ' || v_barber_name,
      '📋 Cierre solicitado por ' || v_barber_name || E'\n' ||
        'Servicios realizados: ' || v_svc_count::text || E'\n' ||
        'Productos vendidos: ' || v_prod_count::text,
      'operational'::internal_message_type, false, 'system', 'info', '📋',
      v_dedup_reception,
      jsonb_build_object('barber_id', v_uid, 'services', v_svc_count, 'products', v_prod_count),
      NULL, ARRAY['receptionist']::public.app_role[], NULL
    );
  END IF;

  -- ADMIN message (full financials)
  UPDATE public.internal_messages SET
    title = 'Cierre de ' || v_barber_name,
    content = '💼 Cierre de ' || v_barber_name || E'\n' ||
              'Servicios: ' || v_svc_count::text || E'\n' ||
              'Productos: ' || v_prod_count::text || E'\n' ||
              'Subtotal servicios: ' || public.format_crc(v_svc_subtotal) || E'\n' ||
              'Subtotal productos: ' || public.format_crc(v_prod_subtotal) || E'\n' ||
              'Comisión servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
              'Comisión productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
              'Total comisión: ' || public.format_crc(v_total_commission) || E'\n' ||
              'Total generado: ' || public.format_crc(v_total),
    metadata = jsonb_build_object(
      'barber_id', v_uid, 'services', v_svc_count, 'products', v_prod_count,
      'service_subtotal', v_svc_subtotal, 'product_subtotal', v_prod_subtotal,
      'service_commission', v_svc_commission, 'product_commission', v_prod_commission,
      'total_commission', v_total_commission, 'total', v_total, 'rate', v_rate
    ),
    updated_at = now()
  WHERE dedup_key = v_dedup_admin;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    INSERT INTO public.internal_messages
      (title, content, type, is_important, source, priority, icon, dedup_key, metadata,
       created_by, visible_to_roles, visible_to_user_id)
    VALUES (
      'Cierre de ' || v_barber_name,
      '💼 Cierre de ' || v_barber_name || E'\n' ||
        'Servicios: ' || v_svc_count::text || E'\n' ||
        'Productos: ' || v_prod_count::text || E'\n' ||
        'Subtotal servicios: ' || public.format_crc(v_svc_subtotal) || E'\n' ||
        'Subtotal productos: ' || public.format_crc(v_prod_subtotal) || E'\n' ||
        'Comisión servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
        'Comisión productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
        'Total comisión: ' || public.format_crc(v_total_commission) || E'\n' ||
        'Total generado: ' || public.format_crc(v_total),
      'operational'::internal_message_type, false, 'system', 'info', '💼',
      v_dedup_admin,
      jsonb_build_object(
        'barber_id', v_uid, 'services', v_svc_count, 'products', v_prod_count,
        'service_subtotal', v_svc_subtotal, 'product_subtotal', v_prod_subtotal,
        'service_commission', v_svc_commission, 'product_commission', v_prod_commission,
        'total_commission', v_total_commission, 'total', v_total, 'rate', v_rate
      ),
      NULL, ARRAY['admin']::public.app_role[], NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'services', v_svc_count,
    'products', v_prod_count,
    'service_commission', v_svc_commission,
    'product_commission', v_prod_commission,
    'total_commission', v_total_commission,
    'rate', v_rate
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.request_my_eod_close() TO authenticated;