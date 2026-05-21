-- 1) Cleanup: collapse any duplicates by dedup_key, keep newest
DELETE FROM public.internal_messages a
USING public.internal_messages b
WHERE a.dedup_key IS NOT NULL
  AND a.dedup_key = b.dedup_key
  AND a.created_at < b.created_at;

-- 2) Enforce uniqueness on dedup_key so duplicates can never be inserted
CREATE UNIQUE INDEX IF NOT EXISTS internal_messages_dedup_key_unique
  ON public.internal_messages (dedup_key)
  WHERE dedup_key IS NOT NULL;

-- 3) Rewrite request_my_eod_close to use unified closing keys
--    closing_key = eod_close:<audience>:<barber_id>:<date>
--    audience ∈ {barber, reception, admin}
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
  v_key_barber text;
  v_key_reception text;
  v_key_admin text;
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

  v_key_barber    := 'eod_close:barber:'    || v_uid::text || ':' || v_today;
  v_key_reception := 'eod_close:reception:' || v_uid::text || ':' || v_today;
  v_key_admin     := 'eod_close:admin:'     || v_uid::text || ':' || v_today;

  -- Remove any legacy duplicates so the unique upsert below is guaranteed
  DELETE FROM public.internal_messages
   WHERE dedup_key IN (
     'eod_request_barber:'    || v_uid::text || ':' || v_today,
     'eod_request_reception:' || v_uid::text || ':' || v_today,
     'eod_request_admin:'     || v_uid::text || ':' || v_today,
     'eod_barber:'            || v_uid::text || ':' || v_today
   );

  -- BARBER message (personal commissions only)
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
    v_key_barber,
    jsonb_build_object(
      'audience', 'barber', 'barber_id', v_uid, 'date', v_today,
      'services', v_svc_count, 'products', v_prod_count,
      'service_commission', v_svc_commission,
      'product_commission', v_prod_commission,
      'total_commission', v_total_commission,
      'rate', v_rate
    ),
    NULL, ARRAY['barber']::public.app_role[], v_uid
  )
  ON CONFLICT (dedup_key) DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  -- RECEPTION message (operational only, visible to reception + admin)
  INSERT INTO public.internal_messages
    (title, content, type, is_important, source, priority, icon, dedup_key, metadata,
     created_by, visible_to_roles, visible_to_user_id)
  VALUES (
    'Cierre solicitado por ' || v_barber_name,
    '📋 Cierre solicitado por ' || v_barber_name || E'\n' ||
      'Servicios realizados: ' || v_svc_count::text || E'\n' ||
      'Productos vendidos: ' || v_prod_count::text,
    'operational'::internal_message_type, false, 'system', 'info', '📋',
    v_key_reception,
    jsonb_build_object(
      'audience', 'reception', 'barber_id', v_uid, 'barber_name', v_barber_name,
      'date', v_today, 'services', v_svc_count, 'products', v_prod_count
    ),
    NULL, ARRAY['receptionist','admin']::public.app_role[], NULL
  )
  ON CONFLICT (dedup_key) DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  -- ADMIN message (full financials, admin only)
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
    v_key_admin,
    jsonb_build_object(
      'audience', 'admin', 'barber_id', v_uid, 'barber_name', v_barber_name,
      'date', v_today,
      'services', v_svc_count, 'products', v_prod_count,
      'service_subtotal', v_svc_subtotal, 'product_subtotal', v_prod_subtotal,
      'service_commission', v_svc_commission, 'product_commission', v_prod_commission,
      'total_commission', v_total_commission, 'total', v_total, 'rate', v_rate
    ),
    NULL, ARRAY['admin']::public.app_role[], NULL
  )
  ON CONFLICT (dedup_key) DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = now();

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