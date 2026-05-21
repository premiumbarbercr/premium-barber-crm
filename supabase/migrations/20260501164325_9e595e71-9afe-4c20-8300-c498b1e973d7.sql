ALTER TABLE public.sales_recommendations
  ADD COLUMN IF NOT EXISTS ai_style_description text;

ALTER TABLE public.closed_sale_items
  ADD COLUMN IF NOT EXISTS ai_style_description text;