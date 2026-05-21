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
        'id', csi.id,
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