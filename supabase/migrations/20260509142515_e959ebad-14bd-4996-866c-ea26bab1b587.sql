
-- Payroll = per-item commission owner aggregation, filtered by closed_sales.closed_at within selected period.
CREATE OR REPLACE FUNCTION public.get_barber_payroll(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Only admins can view payroll';
  END IF;

  WITH period_items AS (
    SELECT
      csi.*,
      cs.id AS sale_id,
      cs.total_amount AS sale_total,
      cs.closed_at
    FROM public.closed_sale_items csi
    JOIN public.closed_sales cs ON cs.id = csi.closed_sale_id
    WHERE (cs.closed_at AT TIME ZONE 'America/Costa_Rica')::date BETWEEN p_from AND p_to
      AND csi.commission_owner_barber_id IS NOT NULL
  ),
  per_barber AS (
    SELECT
      pi.commission_owner_barber_id AS barber_id,
      COALESCE(br.full_name, 'Sin barbero') AS barber_name,
      COUNT(DISTINCT pi.sale_id) AS ticket_count,
      COALESCE(SUM(CASE WHEN pi.kind = 'service' THEN pi.line_total ELSE 0 END), 0) AS service_total,
      COALESCE(SUM(CASE WHEN pi.kind = 'product' THEN pi.line_total ELSE 0 END), 0) AS product_total,
      COALESCE(SUM(pi.line_total), 0) AS total_generated,
      COALESCE(SUM(pi.base_amount), 0) AS base_amount,
      COALESCE(SUM(pi.vat_amount), 0) AS vat_amount,
      COALESCE(SUM(CASE WHEN pi.kind = 'service' THEN pi.commission_amount ELSE 0 END), 0) AS service_commission,
      COALESCE(SUM(CASE WHEN pi.kind = 'product' THEN pi.commission_amount ELSE 0 END), 0) AS product_commission,
      COALESCE(SUM(pi.commission_amount), 0) AS total_commission,
      COALESCE(SUM(CASE WHEN pi.kind = 'service' THEN pi.qty ELSE 0 END), 0)::int AS service_item_count,
      COALESCE(SUM(CASE WHEN pi.kind = 'product' THEN pi.qty ELSE 0 END), 0)::int AS product_item_count,
      EXISTS (
        SELECT 1 FROM public.barber_payments bp
        WHERE bp.barber_id = pi.commission_owner_barber_id
          AND bp.period_from = p_from
          AND bp.period_to = p_to
      ) AS already_paid
    FROM period_items pi
    LEFT JOIN public.barbers br ON br.id = pi.commission_owner_barber_id
    GROUP BY pi.commission_owner_barber_id, br.full_name
  )
  SELECT jsonb_build_object(
    'period_from', p_from,
    'period_to', p_to,
    'sale_count', (
      SELECT COUNT(DISTINCT sale_id) FROM period_items
    ),
    'barbers', COALESCE(jsonb_agg(row_to_json(per_barber) ORDER BY per_barber.barber_name), '[]'::jsonb)
  )
  INTO v_result
  FROM per_barber;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_barber_payroll_daily(p_barber_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Only admins can view payroll';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(d) ORDER BY d.day), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      (cs.closed_at AT TIME ZONE 'America/Costa_Rica')::date AS day,
      COUNT(DISTINCT cs.id) AS ticket_count,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) AS service_total,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) AS product_total,
      COALESCE(SUM(csi.line_total), 0) AS total_generated,
      COALESCE(SUM(csi.base_amount), 0) AS base_amount,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.commission_amount ELSE 0 END), 0) AS service_commission,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.commission_amount ELSE 0 END), 0) AS product_commission,
      COALESCE(SUM(csi.commission_amount), 0) AS total_commission
    FROM public.closed_sale_items csi
    JOIN public.closed_sales cs ON cs.id = csi.closed_sale_id
    WHERE csi.commission_owner_barber_id = p_barber_id
      AND (cs.closed_at AT TIME ZONE 'America/Costa_Rica')::date BETWEEN p_from AND p_to
    GROUP BY (cs.closed_at AT TIME ZONE 'America/Costa_Rica')::date
  ) d;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_barber_payroll_detail(p_barber_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Only admins can view payroll';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.closed_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      cs.id,
      cs.closed_at,
      cs.client_id,
      c.full_name AS client_name,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.line_total ELSE 0 END), 0) AS service_total,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.line_total ELSE 0 END), 0) AS product_total,
      COALESCE(SUM(csi.line_total), 0) AS total_amount,
      COALESCE(SUM(csi.base_amount), 0) AS base_amount,
      COALESCE(SUM(csi.vat_amount), 0) AS vat_amount,
      COALESCE(SUM(CASE WHEN csi.kind = 'service' THEN csi.commission_amount ELSE 0 END), 0) AS service_commission,
      COALESCE(SUM(CASE WHEN csi.kind = 'product' THEN csi.commission_amount ELSE 0 END), 0) AS product_commission,
      COALESCE(SUM(csi.commission_amount), 0) AS total_commission,
      cs.payment_method,
      jsonb_agg(jsonb_build_object(
        'kind', csi.kind,
        'label', csi.label,
        'qty', csi.qty,
        'unit_price', csi.unit_price,
        'line_total', csi.line_total,
        'base_amount', csi.base_amount,
        'vat_amount', csi.vat_amount,
        'commission_rate', csi.commission_rate,
        'commission_amount', csi.commission_amount
      ) ORDER BY csi.created_at) AS items
    FROM public.closed_sales cs
    JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE csi.commission_owner_barber_id = p_barber_id
      AND (cs.closed_at AT TIME ZONE 'America/Costa_Rica')::date BETWEEN p_from AND p_to
    GROUP BY cs.id, c.full_name
  ) t;

  RETURN v_result;
END;
$function$;
