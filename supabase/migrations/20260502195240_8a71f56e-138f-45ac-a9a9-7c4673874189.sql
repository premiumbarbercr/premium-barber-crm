-- updated_at helper (idempotent)
CREATE OR REPLACE FUNCTION public.set_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE public.barber_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id uuid NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  service_commission numeric NOT NULL DEFAULT 0,
  product_commission numeric NOT NULL DEFAULT 0,
  total_commission numeric NOT NULL DEFAULT 0,
  amount_paid numeric NOT NULL DEFAULT 0,
  service_count integer NOT NULL DEFAULT 0,
  product_count integer NOT NULL DEFAULT 0,
  total_revenue numeric NOT NULL DEFAULT 0,
  base_revenue numeric NOT NULL DEFAULT 0,
  notes text,
  paid_by uuid,
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_barber_payments_barber ON public.barber_payments(barber_id);
CREATE INDEX idx_barber_payments_period ON public.barber_payments(period_from, period_to);

ALTER TABLE public.barber_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage barber payments"
  ON public.barber_payments FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Barbers view own payments"
  ON public.barber_payments FOR SELECT
  TO authenticated
  USING (barber_id = auth.uid());

CREATE TRIGGER update_barber_payments_updated_at
  BEFORE UPDATE ON public.barber_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_column();

-- Per-barber payroll aggregation
CREATE OR REPLACE FUNCTION public.get_barber_payroll(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Only admins can view payroll';
  END IF;

  SELECT jsonb_build_object(
    'period_from', p_from,
    'period_to', p_to,
    'barbers', COALESCE(jsonb_agg(row_to_json(b) ORDER BY b.barber_name), '[]'::jsonb)
  )
  INTO v_result
  FROM (
    SELECT
      cs.barber_id,
      COALESCE(br.full_name, 'Sin barbero') AS barber_name,
      COUNT(DISTINCT cs.id) AS ticket_count,
      COALESCE(SUM(cs.service_total), 0) AS service_total,
      COALESCE(SUM(cs.product_total), 0) AS product_total,
      COALESCE(SUM(cs.total_amount), 0) AS total_generated,
      COALESCE(SUM(cs.base_amount), 0) AS base_amount,
      COALESCE(SUM(cs.vat_amount), 0) AS vat_amount,
      COALESCE(SUM(cs.service_commission), 0) AS service_commission,
      COALESCE(SUM(cs.product_commission), 0) AS product_commission,
      COALESCE(SUM(cs.total_commission), 0) AS total_commission,
      COALESCE((
        SELECT SUM(csi.qty)::int FROM public.closed_sale_items csi
        JOIN public.closed_sales cs2 ON cs2.id = csi.closed_sale_id
        WHERE cs2.barber_id IS NOT DISTINCT FROM cs.barber_id
          AND cs2.closed_at::date BETWEEN p_from AND p_to
          AND csi.kind = 'service'
      ), 0) AS service_item_count,
      COALESCE((
        SELECT SUM(csi.qty)::int FROM public.closed_sale_items csi
        JOIN public.closed_sales cs2 ON cs2.id = csi.closed_sale_id
        WHERE cs2.barber_id IS NOT DISTINCT FROM cs.barber_id
          AND cs2.closed_at::date BETWEEN p_from AND p_to
          AND csi.kind = 'product'
      ), 0) AS product_item_count,
      EXISTS (
        SELECT 1 FROM public.barber_payments bp
        WHERE bp.barber_id IS NOT DISTINCT FROM cs.barber_id
          AND bp.period_from = p_from
          AND bp.period_to = p_to
      ) AS already_paid
    FROM public.closed_sales cs
    LEFT JOIN public.barbers br ON br.id = cs.barber_id
    WHERE cs.closed_at::date BETWEEN p_from AND p_to
    GROUP BY cs.barber_id, br.full_name
  ) b;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_barber_payroll(date, date) TO authenticated;

-- Daily breakdown for one barber
CREATE OR REPLACE FUNCTION public.get_barber_payroll_daily(p_barber_id uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      cs.closed_at::date AS day,
      COUNT(DISTINCT cs.id) AS ticket_count,
      COALESCE(SUM(cs.service_total), 0) AS service_total,
      COALESCE(SUM(cs.product_total), 0) AS product_total,
      COALESCE(SUM(cs.total_amount), 0) AS total_generated,
      COALESCE(SUM(cs.base_amount), 0) AS base_amount,
      COALESCE(SUM(cs.service_commission), 0) AS service_commission,
      COALESCE(SUM(cs.product_commission), 0) AS product_commission,
      COALESCE(SUM(cs.total_commission), 0) AS total_commission
    FROM public.closed_sales cs
    WHERE cs.barber_id = p_barber_id
      AND cs.closed_at::date BETWEEN p_from AND p_to
    GROUP BY cs.closed_at::date
  ) d;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_barber_payroll_daily(uuid, date, date) TO authenticated;

-- Per-ticket detail with line items
CREATE OR REPLACE FUNCTION public.get_barber_payroll_detail(p_barber_id uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      cs.service_total,
      cs.product_total,
      cs.total_amount,
      cs.base_amount,
      cs.vat_amount,
      cs.service_commission,
      cs.product_commission,
      cs.total_commission,
      cs.payment_method,
      (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'kind', csi.kind,
          'label', csi.label,
          'qty', csi.qty,
          'unit_price', csi.unit_price,
          'line_total', csi.line_total,
          'base_amount', csi.base_amount,
          'vat_amount', csi.vat_amount,
          'commission_rate', csi.commission_rate,
          'commission_amount', csi.commission_amount
        ) ORDER BY csi.created_at), '[]'::jsonb)
        FROM public.closed_sale_items csi
        WHERE csi.closed_sale_id = cs.id
      ) AS items
    FROM public.closed_sales cs
    LEFT JOIN public.clients c ON c.id = cs.client_id
    WHERE cs.barber_id = p_barber_id
      AND cs.closed_at::date BETWEEN p_from AND p_to
  ) t;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_barber_payroll_detail(uuid, date, date) TO authenticated;