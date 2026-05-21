ALTER TABLE public.internal_messages
  ADD COLUMN IF NOT EXISTS barber_id uuid,
  ADD COLUMN IF NOT EXISTS closing_date date,
  ADD COLUMN IF NOT EXISTS audience_type text;

DO $$
BEGIN
  PERFORM set_config('app.bypass_im_guard', 'on', true);

  UPDATE public.internal_messages
  SET
    barber_id = COALESCE(
      barber_id,
      visible_to_user_id,
      NULLIF(metadata->>'barber_id', '')::uuid
    ),
    closing_date = COALESCE(
      closing_date,
      CASE
        WHEN metadata ? 'date' AND NULLIF(metadata->>'date', '') IS NOT NULL
        THEN (metadata->>'date')::date
        ELSE NULL
      END
    ),
    audience_type = COALESCE(
      audience_type,
      NULLIF(metadata->>'audience', '')
    ),
    type = CASE
      WHEN (dedup_key LIKE 'eod_close:%' OR dedup_key LIKE 'eod_request_%' OR dedup_key LIKE 'eod_barber:%')
      THEN 'daily_closing'::public.internal_message_type
      ELSE type
    END,
    metadata = CASE
      WHEN (dedup_key LIKE 'eod_close:%' OR dedup_key LIKE 'eod_request_%' OR dedup_key LIKE 'eod_barber:%')
      THEN COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('message_kind', 'daily_closing')
      ELSE metadata
    END
  WHERE dedup_key LIKE 'eod_close:%'
     OR dedup_key LIKE 'eod_request_%'
     OR dedup_key LIKE 'eod_barber:%';
END $$;

DELETE FROM public.internal_messages a
USING public.internal_messages b
WHERE a.id < b.id
  AND a.type = 'daily_closing'::public.internal_message_type
  AND b.type = 'daily_closing'::public.internal_message_type
  AND a.barber_id IS NOT NULL
  AND a.closing_date IS NOT NULL
  AND a.audience_type IS NOT NULL
  AND a.barber_id = b.barber_id
  AND a.closing_date = b.closing_date
  AND a.audience_type = b.audience_type;

DROP INDEX IF EXISTS public.unique_daily_closing_per_audience;
CREATE UNIQUE INDEX unique_daily_closing_per_audience
  ON public.internal_messages (barber_id, closing_date, audience_type, type)
  WHERE type = 'daily_closing'::public.internal_message_type;

CREATE OR REPLACE FUNCTION public.request_my_eod_close()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_barber boolean;
  v_barber_name text;
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_today date := current_date;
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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_is_barber := public.has_role(v_uid, 'barber');
  IF NOT v_is_barber THEN
    RAISE EXCEPTION 'Forbidden: only barbers can request their own closing';
  END IF;

  PERFORM set_config('app.bypass_im_guard', 'on', true);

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

  DELETE FROM public.internal_messages
  WHERE dedup_key IN (
    'eod_request_barber:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    'eod_request_reception:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    'eod_request_admin:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    'eod_barber:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD')
  );

  INSERT INTO public.internal_messages (
    title, content, type, is_important, source, priority, icon, dedup_key, metadata,
    created_by, visible_to_roles, visible_to_user_id, barber_id, closing_date, audience_type
  )
  VALUES (
    'Mi cierre del día',
    '📊 Mi cierre del día' || E'\n' ||
      'Servicios realizados: ' || v_svc_count::text || E'\n' ||
      'Productos vendidos: ' || v_prod_count::text || E'\n' ||
      'Comisión por servicios (' || ROUND(v_rate * 100)::text || '%): ' || public.format_crc(v_svc_commission) || E'\n' ||
      'Comisión por productos (10%): ' || public.format_crc(v_prod_commission) || E'\n' ||
      'Total de comisión del día: ' || public.format_crc(v_total_commission),
    'daily_closing'::public.internal_message_type,
    false,
    'system',
    'info',
    '📊',
    'eod_close:barber:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    jsonb_build_object(
      'message_kind', 'daily_closing',
      'audience', 'barber',
      'barber_id', v_uid,
      'date', to_char(v_today, 'YYYY-MM-DD'),
      'services', v_svc_count,
      'products', v_prod_count,
      'service_commission', v_svc_commission,
      'product_commission', v_prod_commission,
      'total_commission', v_total_commission,
      'rate', v_rate
    ),
    NULL,
    ARRAY['barber']::public.app_role[],
    v_uid,
    v_uid,
    v_today,
    'barber'
  )
  ON CONFLICT (barber_id, closing_date, audience_type, type)
  DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  INSERT INTO public.internal_messages (
    title, content, type, is_important, source, priority, icon, dedup_key, metadata,
    created_by, visible_to_roles, visible_to_user_id, barber_id, closing_date, audience_type
  )
  VALUES (
    'Cierre solicitado por ' || v_barber_name,
    '📋 Cierre solicitado por ' || v_barber_name || E'\n' ||
      'Servicios realizados: ' || v_svc_count::text || E'\n' ||
      'Productos vendidos: ' || v_prod_count::text,
    'daily_closing'::public.internal_message_type,
    false,
    'system',
    'info',
    '📋',
    'eod_close:reception:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    jsonb_build_object(
      'message_kind', 'daily_closing',
      'audience', 'reception',
      'barber_id', v_uid,
      'barber_name', v_barber_name,
      'date', to_char(v_today, 'YYYY-MM-DD'),
      'services', v_svc_count,
      'products', v_prod_count
    ),
    NULL,
    ARRAY['receptionist','admin']::public.app_role[],
    NULL,
    v_uid,
    v_today,
    'reception'
  )
  ON CONFLICT (barber_id, closing_date, audience_type, type)
  DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  INSERT INTO public.internal_messages (
    title, content, type, is_important, source, priority, icon, dedup_key, metadata,
    created_by, visible_to_roles, visible_to_user_id, barber_id, closing_date, audience_type
  )
  VALUES (
    'Cierre de ' || v_barber_name,
    '📊 Cierre de ' || v_barber_name || E'\n' ||
      'Servicios: ' || v_svc_count::text || ' · Productos: ' || v_prod_count::text || E'\n' ||
      'Subtotal servicios: ' || public.format_crc(v_svc_subtotal) || E'\n' ||
      'Subtotal productos: ' || public.format_crc(v_prod_subtotal) || E'\n' ||
      'Total generado: ' || public.format_crc(v_total) || E'\n' ||
      'Comisión barbero: ' || public.format_crc(v_total_commission),
    'daily_closing'::public.internal_message_type,
    false,
    'system',
    'info',
    '📊',
    'eod_close:admin:' || v_uid::text || ':' || to_char(v_today, 'YYYY-MM-DD'),
    jsonb_build_object(
      'message_kind', 'daily_closing',
      'audience', 'admin',
      'barber_id', v_uid,
      'barber_name', v_barber_name,
      'date', to_char(v_today, 'YYYY-MM-DD'),
      'services', v_svc_count,
      'products', v_prod_count,
      'service_subtotal', v_svc_subtotal,
      'product_subtotal', v_prod_subtotal,
      'total', v_total,
      'service_commission', v_svc_commission,
      'product_commission', v_prod_commission,
      'total_commission', v_total_commission,
      'rate', v_rate
    ),
    NULL,
    ARRAY['admin']::public.app_role[],
    NULL,
    v_uid,
    v_today,
    'admin'
  )
  ON CONFLICT (barber_id, closing_date, audience_type, type)
  DO UPDATE SET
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
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'request_my_eod_close failed: % (SQLSTATE %)', SQLERRM, SQLSTATE;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.request_my_eod_close() TO authenticated;