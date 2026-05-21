-- Track product sales from recommendations
CREATE TABLE public.product_sales (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  recommendation_id UUID NOT NULL REFERENCES public.ai_recommendations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  sold_by UUID,
  price_at_sale NUMERIC,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE (recommendation_id, product_id)
);

ALTER TABLE public.product_sales ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view sales"
ON public.product_sales FOR SELECT
TO authenticated
USING (public.is_staff(auth.uid()));

CREATE POLICY "Staff can record sales"
ON public.product_sales FOR INSERT
TO authenticated
WITH CHECK (public.is_staff(auth.uid()));

CREATE POLICY "Staff can remove sales"
ON public.product_sales FOR DELETE
TO authenticated
USING (public.is_staff(auth.uid()));

CREATE POLICY "Admins can update sales"
ON public.product_sales FOR UPDATE
TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX idx_product_sales_client ON public.product_sales(client_id);
CREATE INDEX idx_product_sales_recommendation ON public.product_sales(recommendation_id);
