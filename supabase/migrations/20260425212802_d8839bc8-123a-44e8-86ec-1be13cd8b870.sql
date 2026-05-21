ALTER TABLE public.sales_recommendations
  DROP CONSTRAINT IF EXISTS sales_recommendations_status_check;

ALTER TABLE public.sales_recommendations
  ADD CONSTRAINT sales_recommendations_status_check
  CHECK (status IN ('pending_reception', 'confirmed', 'closed', 'cancelled'));