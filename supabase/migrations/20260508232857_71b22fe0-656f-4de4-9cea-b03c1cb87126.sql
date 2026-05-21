ALTER TABLE public.closed_sales DROP CONSTRAINT IF EXISTS closed_sales_payment_method_check;
ALTER TABLE public.closed_sales ADD CONSTRAINT closed_sales_payment_method_check
  CHECK (payment_method = ANY (ARRAY['cash'::text, 'sinpe'::text, 'card'::text, 'invoice'::text, 'other'::text, 'mixed'::text]));