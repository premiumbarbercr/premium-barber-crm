ALTER TABLE public.product_sales ADD COLUMN visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL;
CREATE INDEX idx_product_sales_visit ON public.product_sales(visit_id);