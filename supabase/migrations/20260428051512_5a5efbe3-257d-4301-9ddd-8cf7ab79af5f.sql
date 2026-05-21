-- Admin daily closing RPCs: per-barber and general business
-- Both produce admin-only internal messages, deduped by (closing_date, audience_type='admin', type='daily_closing', and either barber_id or NULL for general).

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

  SELECT COALESCE(service_commission_rate, 0.35), full_name
    INTO v_rate, v_barber_name
  FROM public.barbers WHERE id = p_barber_id;
  v_rate := COALESCE(v_rate, 0.35);

  v_day_start := (p_date::timestamp AT TIME ZONE 'UTC');
  v_day_end := v_day_start + interval '1 day';

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0)
  INTO v_svc_count, v_prod_count, v_svc_subtotal, v_prod_subtotal
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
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
    'barber_id', p_barber_id,
    'barber_name', v_barber_name,
    'date', p_date,
    'rate', v_rate,
    'services', v_svc_count,
    'products', v_prod_count,
    'service_subtotal', v_svc_subtotal,
    'product_subtotal', v_prod_subtotal,
    'service_commission', v_svc_commission,
    'product_commission', v_prod_commission,
    'total_commission', v_total_commission,
    'total_generated', v_total_generated
  );

  PERFORM set_config('app.bypass_im_guard', 'on', true);

  SELECT id INTO v_existing_id
  FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND audience_type = 'admin'
    AND closing_date = p_date
    AND barber_id = p_barber_id
    AND (metadata->>'closing_type') = 'barber_closing'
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
      (v_title, v_content, 'daily_closing', false, 'system', 'info', '📊',
       'admin_barber_closing:' || p_barber_id::text || ':' || to_char(p_date, 'YYYY-MM-DD'),
       v_metadata, NULL, ARRAY['admin']::public.app_role[], NULL,
       p_barber_id, p_date, 'admin');
  END IF;

  RETURN v_metadata;
END;
$$;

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

  v_day_start := (p_date::timestamp AT TIME ZONE 'UTC');
  v_day_end := v_day_start + interval '1 day';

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
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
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
        'barber_id', rec.barber_id,
        'barber_name', rec.barber_name,
        'rate', rec.rate,
        'services', rec.svc_count,
        'products', rec.prod_count,
        'service_subtotal', rec.svc_subtotal,
        'product_subtotal', rec.prod_subtotal,
        'service_commission', v_svc_comm,
        'product_commission', v_prod_comm,
        'total_commission', v_tot_comm,
        'total_generated', v_tot_gen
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
    'neto_negocio', v_neto
  );

  PERFORM set_config('app.bypass_im_guard', 'on', true);

  SELECT id INTO v_existing_id
  FROM public.internal_messages
  WHERE type = 'daily_closing'
    AND audience_type = 'admin'
    AND closing_date = p_date
    AND barber_id IS NULL
    AND (metadata->>'closing_type') = 'general_closing'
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
      (v_title, v_content, 'daily_closing', false, 'system', 'info', '📊',
       'admin_general_closing:' || to_char(p_date, 'YYYY-MM-DD'),
       v_metadata, NULL, ARRAY['admin']::public.app_role[], NULL,
       NULL, p_date, 'admin');
  END IF;

  RETURN v_metadata;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_close_barber(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_close_general(date) TO authenticated;