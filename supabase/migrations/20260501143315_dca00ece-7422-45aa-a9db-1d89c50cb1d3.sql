-- =====================================================================
-- VAT-aware commission logic
-- Customer-facing prices (closed_sale_items.line_total / closed_sales.*_total)
-- INCLUDE 13% VAT. Barber/product commissions must be calculated on the
-- pre-VAT base: base = price / 1.13.
-- =====================================================================

-- Helper: VAT rate constant (13%)
-- base = gross / (1 + VAT_RATE)
-- vat  = gross - base

-- ---------------------------------------------------------------------
-- 1) get_my_earnings_v2 — barber-only commissions on PRE-VAT base
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_earnings_v2(
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_commission numeric;
  v_product_commission numeric := 0.10;
  v_vat numeric := 0.13;
  v_from timestamptz;
  v_to timestamptz;
  v_service_revenue numeric := 0;       -- gross (VAT-incl)
  v_product_revenue numeric := 0;       -- gross (VAT-incl)
  v_service_base numeric := 0;          -- pre-VAT
  v_product_base numeric := 0;          -- pre-VAT
  v_service_count int := 0;
  v_product_count int := 0;
  v_service_earnings numeric := 0;
  v_product_earnings numeric := 0;
  v_sales jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF public.has_role(v_uid, 'receptionist')
     AND NOT public.has_role(v_uid, 'admin')
     AND NOT public.has_role(v_uid, 'barber') THEN
    RAISE EXCEPTION 'Forbidden: receptionists cannot view earnings';
  END IF;

  v_from := (p_from::timestamp AT TIME ZONE 'America/Costa_Rica');
  v_to   := ((p_to + 1)::timestamp AT TIME ZONE 'America/Costa_Rica');

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_commission
  FROM public.barbers WHERE id = v_uid;
  v_commission := COALESCE(v_commission, 0.35);

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_service_revenue, v_product_revenue, v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND cs.closed_at >= v_from
    AND cs.closed_at <  v_to;

  -- Strip VAT to obtain the commission base
  v_service_base := v_service_revenue / (1 + v_vat);
  v_product_base := v_product_revenue / (1 + v_vat);

  v_service_earnings := ROUND(v_service_base * v_commission, 2);
  v_product_earnings := ROUND(v_product_base * v_product_commission, 2);

  -- Per-line drilldown — earnings computed on each line's pre-VAT base
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_sales
  FROM (
    SELECT jsonb_build_object(
      'id', csi.id,
      'date', cs.closed_at,
      'client_id', cs.client_id,
      'client_name', c.full_name,
      'kind', csi.kind,
      'label', csi.label,
      'earned', ROUND(
        (csi.line_total / (1 + v_vat)) *
        CASE WHEN csi.kind = 'service' THEN v_commission ELSE v_product_commission END,
        2
      )
    ) AS row
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = v_uid
      AND cs.closed_at >= v_from
      AND cs.closed_at <  v_to
    ORDER BY cs.closed_at DESC
    LIMIT 100
  ) sub;

  RETURN jsonb_build_object(
    'commission_rate', v_commission,
    'service_earnings', v_service_earnings,
    'product_earnings', v_product_earnings,
    'total', v_service_earnings + v_product_earnings,
    'service_count', v_service_count,
    'product_count', v_product_count,
    'sales', v_sales
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 2) get_admin_financials_v2 — adds VAT + base breakdown; commissions on base
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_financials_v2(
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_from timestamptz;
  v_to timestamptz;
  v_product_commission numeric := 0.10;
  v_vat numeric := 0.13;
  v_total_services numeric := 0;       -- gross VAT-incl
  v_total_products numeric := 0;       -- gross VAT-incl
  v_service_count int := 0;
  v_product_count int := 0;
  v_total_commissions numeric := 0;
  v_per_barber jsonb := '[]'::jsonb;
  v_service_base numeric := 0;
  v_product_base numeric := 0;
  v_total_base numeric := 0;
  v_total_vat numeric := 0;
  v_total_gross numeric := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  v_from := (p_from::timestamp AT TIME ZONE 'America/Costa_Rica');
  v_to   := ((p_to + 1)::timestamp AT TIME ZONE 'America/Costa_Rica');

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0)
  INTO v_total_services, v_total_products, v_service_count, v_product_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.closed_at >= v_from AND cs.closed_at < v_to
    AND cs.barber_id IS NOT NULL
    AND public.has_role(cs.barber_id, 'barber');

  v_service_base := v_total_services / (1 + v_vat);
  v_product_base := v_total_products / (1 + v_vat);
  v_total_gross  := v_total_services + v_total_products;
  v_total_base   := v_service_base + v_product_base;
  v_total_vat    := v_total_gross - v_total_base;

  WITH agg AS (
    SELECT
      cs.barber_id,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) AS svc_revenue,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) AS prod_revenue,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.qty ELSE 0 END), 0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.qty ELSE 0 END), 0) AS prod_count
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE cs.closed_at >= v_from AND cs.closed_at < v_to
      AND cs.barber_id IS NOT NULL
      AND public.has_role(cs.barber_id, 'barber')
    GROUP BY cs.barber_id
  )
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'commissions_owed')::numeric DESC), '[]'::jsonb)
  INTO v_per_barber
  FROM (
    SELECT jsonb_build_object(
      'barber_id', b.id,
      'barber_name', b.full_name,
      'commission_rate', b.service_commission_rate,
      'service_count', COALESCE(agg.svc_count, 0),
      'product_count', COALESCE(agg.prod_count, 0),
      'service_revenue', ROUND(COALESCE(agg.svc_revenue, 0), 2),
      'product_revenue', ROUND(COALESCE(agg.prod_revenue, 0), 2),
      'service_base', ROUND(COALESCE(agg.svc_revenue, 0) / (1 + v_vat), 2),
      'product_base', ROUND(COALESCE(agg.prod_revenue, 0) / (1 + v_vat), 2),
      'commissions_owed', ROUND(
        (COALESCE(agg.svc_revenue, 0) / (1 + v_vat)) * COALESCE(b.service_commission_rate, 0)
        + (COALESCE(agg.prod_revenue, 0) / (1 + v_vat)) * v_product_commission, 2)
    ) AS row
    FROM public.barbers b
    LEFT JOIN agg ON agg.barber_id = b.id
    WHERE public.has_role(b.id, 'barber')
      AND (COALESCE(agg.svc_count, 0) > 0 OR COALESCE(agg.prod_count, 0) > 0)
  ) s;

  SELECT COALESCE(SUM((elem->>'commissions_owed')::numeric), 0)
  INTO v_total_commissions
  FROM jsonb_array_elements(v_per_barber) elem;

  RETURN jsonb_build_object(
    'service_revenue', ROUND(v_total_services, 2),
    'product_revenue', ROUND(v_total_products, 2),
    'total_revenue', ROUND(v_total_gross, 2),
    'service_base', ROUND(v_service_base, 2),
    'product_base', ROUND(v_product_base, 2),
    'base_revenue', ROUND(v_total_base, 2),
    'vat_amount', ROUND(v_total_vat, 2),
    'vat_rate', v_vat,
    'commissions_paid', ROUND(v_total_commissions, 2),
    'service_count', v_service_count,
    'product_count', v_product_count,
    'per_barber', v_per_barber
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 3) request_my_eod_close — barber daily closing on PRE-VAT base
-- ---------------------------------------------------------------------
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
  v_vat numeric := 0.13;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_service_revenue numeric := 0;
  v_product_revenue numeric := 0;
  v_service_base numeric := 0;
  v_product_base numeric := 0;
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

  v_service_base := ROUND(v_service_revenue / (1 + v_vat), 2);
  v_product_base := ROUND(v_product_revenue / (1 + v_vat), 2);
  v_service_commission := ROUND(v_service_base * v_rate, 2);
  v_product_commission_amt := ROUND(v_product_base * v_product_commission, 2);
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

  -- BARBER message — ONLY commission, no raw prices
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

  -- RECEPTION message (operational counts only)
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

  -- ADMIN message — show charged, base, VAT, commissions
  v_title := 'Cierre financiero — ' || COALESCE(v_full_name, 'Barbero');
  v_content :=
    '💰 Cierre financiero' || E'\n' ||
    'Barbero: ' || COALESCE(v_full_name, '—') || E'\n' ||
    'Servicios: ' || v_svc_count::text || ' (cobrado ' || public.format_crc(v_service_revenue) || ' · base ' || public.format_crc(v_service_base) || ')' || E'\n' ||
    'Productos: ' || v_prod_count::text || ' (cobrado ' || public.format_crc(v_product_revenue) || ' · base ' || public.format_crc(v_product_base) || ')' || E'\n' ||
    'IVA (13%): ' || public.format_crc((v_service_revenue + v_product_revenue) - (v_service_base + v_product_base)) || E'\n' ||
    'Comisión servicios (' || ROUND(v_rate * 100)::text || '% s/base): ' || public.format_crc(v_service_commission) || E'\n' ||
    'Comisión productos (10% s/base): ' || public.format_crc(v_product_commission_amt) || E'\n' ||
    'Total comisión: ' || public.format_crc(v_total_commission);
  v_metadata := jsonb_build_object(
    'barber_id', v_uid, 'barber_name', v_full_name,
    'services', v_svc_count, 'products', v_prod_count,
    'service_revenue', v_service_revenue, 'product_revenue', v_product_revenue,
    'service_base', v_service_base, 'product_base', v_product_base,
    'vat_amount', (v_service_revenue + v_product_revenue) - (v_service_base + v_product_base),
    'vat_rate', v_vat,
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
    'service_revenue', v_service_revenue,
    'product_revenue', v_product_revenue,
    'service_base', v_service_base,
    'product_base', v_product_base,
    'service_commission', v_service_commission,
    'product_commission', v_product_commission_amt,
    'total_commission', v_total_commission,
    'rate', v_rate,
    'day_start', v_today_start, 'day_end', v_today_end
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 4) admin_close_barber — admin per-barber closing on PRE-VAT base
-- ---------------------------------------------------------------------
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
  v_vat numeric := 0.13;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_svc_subtotal numeric := 0;     -- gross VAT-incl
  v_prod_subtotal numeric := 0;    -- gross VAT-incl
  v_svc_base numeric := 0;
  v_prod_base numeric := 0;
  v_vat_amount numeric := 0;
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

  v_svc_base := ROUND(v_svc_subtotal / (1 + v_vat), 2);
  v_prod_base := ROUND(v_prod_subtotal / (1 + v_vat), 2);
  v_total_generated := v_svc_subtotal + v_prod_subtotal;
  v_vat_amount := ROUND(v_total_generated - (v_svc_base + v_prod_base), 2);
  v_svc_commission := ROUND(v_svc_base * v_rate, 2);
  v_prod_commission := ROUND(v_prod_base * v_product_rate, 2);
  v_total_commission := v_svc_commission + v_prod_commission;

  v_title := 'Cierre de ' || COALESCE(v_barber_name, '—') || ' (' || to_char(p_date, 'DD/MM/YYYY') || ')';
  v_content :=
    'Cierre de ' || COALESCE(v_barber_name, '—') || E'\n' ||
    'Servicios: ' || v_svc_count::text || E'\n' ||
    'Productos vendidos: ' || v_prod_count::text || E'\n' ||
    'Total cobrado (con IVA): ' || public.format_crc(v_total_generated) || E'\n' ||
    'IVA (13%): ' || public.format_crc(v_vat_amount) || E'\n' ||
    'Subtotal servicios (base): ' || public.format_crc(v_svc_base) || E'\n' ||
    'Subtotal productos (base): ' || public.format_crc(v_prod_base) || E'\n' ||
    'Comisión servicios (' || ROUND(v_rate * 100)::text || '% s/base): ' || public.format_crc(v_svc_commission) || E'\n' ||
    'Comisión productos (10% s/base): ' || public.format_crc(v_prod_commission) || E'\n' ||
    'Total comisión: ' || public.format_crc(v_total_commission);

  v_metadata := jsonb_build_object(
    'closing_type', 'barber_closing',
    'barber_id', p_barber_id, 'barber_name', v_barber_name,
    'date', p_date, 'rate', v_rate,
    'services', v_svc_count, 'products', v_prod_count,
    'service_subtotal', v_svc_subtotal, 'product_subtotal', v_prod_subtotal,
    'service_base', v_svc_base, 'product_base', v_prod_base,
    'vat_amount', v_vat_amount, 'vat_rate', v_vat,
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

-- ---------------------------------------------------------------------
-- 5) admin_close_general — general closing with VAT breakdown
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_close_general(p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product_rate numeric := 0.10;
  v_vat numeric := 0.13;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_per_barber jsonb := '[]'::jsonb;
  v_total_services int := 0;
  v_total_products int := 0;
  v_total_generated numeric := 0;
  v_total_base numeric := 0;
  v_total_vat numeric := 0;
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
      v_svc_base numeric := ROUND(rec.svc_subtotal / (1 + v_vat), 2);
      v_prod_base numeric := ROUND(rec.prod_subtotal / (1 + v_vat), 2);
      v_svc_comm numeric := ROUND(v_svc_base * rec.rate, 2);
      v_prod_comm numeric := ROUND(v_prod_base * v_product_rate, 2);
      v_tot_comm numeric := v_svc_comm + v_prod_comm;
      v_tot_gen numeric := rec.svc_subtotal + rec.prod_subtotal;
      v_tot_base numeric := v_svc_base + v_prod_base;
      v_tot_vat numeric := ROUND(v_tot_gen - v_tot_base, 2);
    BEGIN
      v_per_barber := v_per_barber || jsonb_build_object(
        'barber_id', rec.barber_id, 'barber_name', rec.barber_name,
        'rate', rec.rate,
        'services', rec.svc_count, 'products', rec.prod_count,
        'service_subtotal', rec.svc_subtotal, 'product_subtotal', rec.prod_subtotal,
        'service_base', v_svc_base, 'product_base', v_prod_base,
        'vat_amount', v_tot_vat,
        'service_commission', v_svc_comm, 'product_commission', v_prod_comm,
        'total_commission', v_tot_comm, 'total_generated', v_tot_gen
      );

      v_lines := v_lines ||
        '— ' || rec.barber_name || ' —' || E'\n' ||
        'Servicios: ' || rec.svc_count::text || ' · Productos: ' || rec.prod_count::text || E'\n' ||
        'Cobrado (con IVA): ' || public.format_crc(v_tot_gen) || E'\n' ||
        'IVA (13%): ' || public.format_crc(v_tot_vat) || E'\n' ||
        'Base servicios: ' || public.format_crc(v_svc_base) || E'\n' ||
        'Base productos: ' || public.format_crc(v_prod_base) || E'\n' ||
        'Comisión servicios (' || ROUND(rec.rate * 100)::text || '% s/base): ' || public.format_crc(v_svc_comm) || E'\n' ||
        'Comisión productos (10% s/base): ' || public.format_crc(v_prod_comm) || E'\n' ||
        'Total comisión: ' || public.format_crc(v_tot_comm) || E'\n\n';

      v_total_services := v_total_services + rec.svc_count;
      v_total_products := v_total_products + rec.prod_count;
      v_total_generated := v_total_generated + v_tot_gen;
      v_total_base := v_total_base + v_tot_base;
      v_total_commissions := v_total_commissions + v_tot_comm;
    END;
  END LOOP;

  v_total_vat := ROUND(v_total_generated - v_total_base, 2);
  v_neto := v_total_base - v_total_commissions;

  v_title := 'Cierre general del día (' || to_char(p_date, 'DD/MM/YYYY') || ')';
  v_content :=
    'Cierre general del día' || E'\n\n' ||
    COALESCE(NULLIF(v_lines, ''), 'Sin ventas registradas para este día.' || E'\n\n') ||
    '═══════════════' || E'\n' ||
    'Total servicios: ' || v_total_services::text || E'\n' ||
    'Total productos vendidos: ' || v_total_products::text || E'\n' ||
    'Total cobrado (con IVA): ' || public.format_crc(v_total_generated) || E'\n' ||
    'IVA (13%): ' || public.format_crc(v_total_vat) || E'\n' ||
    'Base imponible: ' || public.format_crc(v_total_base) || E'\n' ||
    'Total comisiones: ' || public.format_crc(v_total_commissions) || E'\n' ||
    'Neto negocio (base - comisiones): ' || public.format_crc(v_neto);

  v_metadata := jsonb_build_object(
    'closing_type', 'general_closing',
    'date', p_date,
    'per_barber', v_per_barber,
    'total_services', v_total_services,
    'total_products', v_total_products,
    'total_generated', v_total_generated,
    'total_base', v_total_base,
    'vat_amount', v_total_vat,
    'vat_rate', v_vat,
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

-- ---------------------------------------------------------------------
-- 6) get_admin_barber_detail — drilldown rows w/ commission on PRE-VAT base
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_barber_detail(
  p_barber_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_vat numeric := 0.13;
  v_services jsonb := '[]'::jsonb;
  v_products jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  SELECT COALESCE(service_commission_rate, 0.35) INTO v_rate
  FROM public.barbers WHERE id = p_barber_id;
  v_rate := COALESCE(v_rate, 0.35);

  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_services
  FROM (
    SELECT jsonb_build_object(
      'id', csi.id,
      'date', cs.closed_at,
      'client_id', cs.client_id,
      'client_name', c.full_name,
      'service_name', csi.label,
      'price', csi.line_total,
      'commission', ROUND((csi.line_total / (1 + v_vat)) * v_rate, 2)
    ) AS row
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = p_barber_id
      AND csi.kind = 'service'
      AND cs.closed_at >= p_from AND cs.closed_at < p_to
  ) sub;

  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'date') DESC), '[]'::jsonb)
  INTO v_products
  FROM (
    SELECT jsonb_build_object(
      'id', csi.id,
      'date', cs.closed_at,
      'client_id', cs.client_id,
      'client_name', c.full_name,
      'product_name', csi.label,
      'brand', NULL,
      'price', csi.line_total,
      'commission', ROUND((csi.line_total / (1 + v_vat)) * v_product_rate, 2)
    ) AS row
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = p_barber_id
      AND csi.kind = 'product'
      AND cs.closed_at >= p_from AND cs.closed_at < p_to
  ) sub;

  RETURN jsonb_build_object(
    'barber_id', p_barber_id,
    'commission_rate', v_rate,
    'product_commission_rate', v_product_rate,
    'services', v_services,
    'products', v_products
  );
END;
$$;