-- Sales recommendations: barber recommends → reception confirms
CREATE TABLE public.sales_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  barber_id UUID REFERENCES public.barbers(id) ON DELETE SET NULL,
  visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL,
  recommendation_id UUID REFERENCES public.ai_recommendations(id) ON DELETE SET NULL,
  recommended_service TEXT,
  service_confirmed BOOLEAN,
  barber_notes TEXT,
  reception_notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending_reception' CHECK (status IN ('pending_reception','confirmed','cancelled')),
  confirmed_by UUID REFERENCES public.barbers(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_sales_recs_client ON public.sales_recommendations(client_id);
CREATE INDEX idx_sales_recs_status ON public.sales_recommendations(status);
CREATE INDEX idx_sales_recs_barber ON public.sales_recommendations(barber_id);

ALTER TABLE public.sales_recommendations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view sales recommendations"
ON public.sales_recommendations FOR SELECT TO authenticated
USING (is_staff(auth.uid()));

CREATE POLICY "Barbers/admins can create sales recommendations"
ON public.sales_recommendations FOR INSERT TO authenticated
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'barber'));

CREATE POLICY "Reception/admins can confirm sales recommendations"
ON public.sales_recommendations FOR UPDATE TO authenticated
USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist') OR has_role(auth.uid(),'barber'))
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist') OR has_role(auth.uid(),'barber'));

CREATE POLICY "Admins can delete sales recommendations"
ON public.sales_recommendations FOR DELETE TO authenticated
USING (has_role(auth.uid(),'admin'));

CREATE TRIGGER trg_sales_recs_updated
BEFORE UPDATE ON public.sales_recommendations
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Items recommended (one row per product)
CREATE TABLE public.sales_recommendation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_recommendation_id UUID NOT NULL REFERENCES public.sales_recommendations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  reason TEXT,
  sold_status TEXT NOT NULL DEFAULT 'pending' CHECK (sold_status IN ('pending','sold','not_sold')),
  price_at_sale NUMERIC,
  confirmed_by UUID REFERENCES public.barbers(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_sales_rec_items_rec ON public.sales_recommendation_items(sales_recommendation_id);
CREATE INDEX idx_sales_rec_items_status ON public.sales_recommendation_items(sold_status);
CREATE INDEX idx_sales_rec_items_product ON public.sales_recommendation_items(product_id);

ALTER TABLE public.sales_recommendation_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view sales rec items"
ON public.sales_recommendation_items FOR SELECT TO authenticated
USING (is_staff(auth.uid()));

CREATE POLICY "Barbers/admins can create sales rec items"
ON public.sales_recommendation_items FOR INSERT TO authenticated
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'barber'));

CREATE POLICY "Reception/admins can update sales rec items"
ON public.sales_recommendation_items FOR UPDATE TO authenticated
USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist') OR has_role(auth.uid(),'barber'))
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist') OR has_role(auth.uid(),'barber'));

CREATE POLICY "Admins can delete sales rec items"
ON public.sales_recommendation_items FOR DELETE TO authenticated
USING (has_role(auth.uid(),'admin'));

CREATE TRIGGER trg_sales_rec_items_updated
BEFORE UPDATE ON public.sales_recommendation_items
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();