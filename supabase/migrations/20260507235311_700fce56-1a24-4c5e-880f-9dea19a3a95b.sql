
CREATE TABLE IF NOT EXISTS public.service_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.service_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view service categories" ON public.service_categories;
CREATE POLICY "Staff can view service categories"
  ON public.service_categories FOR SELECT
  TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins manage service categories" ON public.service_categories;
CREATE POLICY "Admins manage service categories"
  ON public.service_categories FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

DROP TRIGGER IF EXISTS update_service_categories_updated_at ON public.service_categories;
CREATE TRIGGER update_service_categories_updated_at
  BEFORE UPDATE ON public.service_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.service_categories (slug, name, icon, color, sort_order)
VALUES
  ('cabello', 'Cabello', 'scissors', '#d4a574', 10),
  ('barba', 'Barba', 'mustache', '#8b6f47', 20),
  ('combo', 'Combo Cabello + Barba', 'sparkles', '#c9a961', 30),
  ('coloracion', 'Coloración', 'palette', '#a85a8c', 40),
  ('facial', 'Facial', 'smile', '#7ba8b0', 50),
  ('tratamientos', 'Tratamientos', 'droplet', '#6f9c7a', 60),
  ('premium', 'Premium', 'crown', '#d4af37', 70),
  ('ninos', 'Niños', 'baby', '#e89cae', 80),
  ('cara', 'Cara', 'smile', '#7ba8b0', 55),
  ('extras', 'Productos / Extras', 'package', '#888888', 90)
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.service_categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS commission_percent NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS online_booking BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS visible_in_agenda BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS color_tag TEXT,
  ADD COLUMN IF NOT EXISTS is_combo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

UPDATE public.services s
SET category_id = c.id
FROM public.service_categories c
WHERE s.category_id IS NULL
  AND lower(s.category) = c.slug;

CREATE INDEX IF NOT EXISTS idx_services_category_id ON public.services(category_id);
CREATE INDEX IF NOT EXISTS idx_services_active ON public.services(is_active) WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.service_barbers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  barber_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (service_id, barber_id)
);

ALTER TABLE public.service_barbers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view service barbers" ON public.service_barbers;
CREATE POLICY "Staff can view service barbers"
  ON public.service_barbers FOR SELECT
  TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins manage service barbers" ON public.service_barbers;
CREATE POLICY "Admins manage service barbers"
  ON public.service_barbers FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX IF NOT EXISTS idx_service_barbers_service ON public.service_barbers(service_id);
CREATE INDEX IF NOT EXISTS idx_service_barbers_barber ON public.service_barbers(barber_id);
