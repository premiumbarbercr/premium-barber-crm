CREATE TABLE public.payroll_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id uuid NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  closed_sale_item_id uuid NULL,
  adjustment_type text NOT NULL CHECK (adjustment_type IN (
    'exclude_service',
    'exclude_product',
    'add_service_adjustment',
    'add_product_adjustment',
    'bonus',
    'deduction',
    'commission_override'
  )),
  amount numeric NOT NULL DEFAULT 0,
  reason text NOT NULL,
  old_value jsonb NULL,
  new_value jsonb NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_payroll_adjustments_period
  ON public.payroll_adjustments (barber_id, period_from, period_to);

CREATE INDEX idx_payroll_adjustments_item
  ON public.payroll_adjustments (closed_sale_item_id);

ALTER TABLE public.payroll_adjustments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage payroll adjustments"
  ON public.payroll_adjustments
  FOR ALL
  TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Barbers view own payroll adjustments"
  ON public.payroll_adjustments
  FOR SELECT
  TO authenticated
  USING (barber_id = auth.uid());