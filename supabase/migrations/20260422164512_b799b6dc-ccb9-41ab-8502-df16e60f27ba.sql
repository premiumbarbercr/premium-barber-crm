-- Style references catalog
CREATE TABLE public.style_references (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'curated' CHECK (source IN ('curated', 'ai_generated')),
  category TEXT NOT NULL, -- e.g. fade, textured_crop, long, slick_back, curtains, buzz, classic, color
  hair_length TEXT NOT NULL CHECK (hair_length IN ('short', 'medium', 'long', 'any')),
  hair_texture TEXT NOT NULL DEFAULT 'any' CHECK (hair_texture IN ('straight', 'wavy', 'curly', 'coily', 'any')),
  color_tone TEXT NOT NULL DEFAULT 'any' CHECK (color_tone IN ('none', 'natural', 'modern', 'bold', 'any')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_style_refs_category ON public.style_references(category);
CREATE INDEX idx_style_refs_length ON public.style_references(hair_length);
CREATE INDEX idx_style_refs_texture ON public.style_references(hair_texture);
CREATE INDEX idx_style_refs_color ON public.style_references(color_tone);
CREATE INDEX idx_style_refs_tags ON public.style_references USING GIN(tags);
CREATE INDEX idx_style_refs_active ON public.style_references(is_active);

ALTER TABLE public.style_references ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view style references"
  ON public.style_references FOR SELECT
  TO authenticated
  USING (public.is_staff(auth.uid()));

CREATE POLICY "Admins can insert style references"
  ON public.style_references FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Barbers can insert AI-generated references"
  ON public.style_references FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'barber')
    AND source = 'ai_generated'
  );

CREATE POLICY "Admins can update style references"
  ON public.style_references FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete style references"
  ON public.style_references FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER touch_style_references_updated_at
  BEFORE UPDATE ON public.style_references
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Add reference link on recommendations (optional, nullable)
ALTER TABLE public.ai_recommendations
  ADD COLUMN style_reference_id UUID REFERENCES public.style_references(id) ON DELETE SET NULL;

-- Public storage bucket for reference images
INSERT INTO storage.buckets (id, name, public)
VALUES ('style-references', 'style-references', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Style references images are public"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'style-references');

CREATE POLICY "Admins can upload style references"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'style-references'
    AND public.has_role(auth.uid(), 'admin')
  );

CREATE POLICY "Barbers can upload AI-generated references"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'style-references'
    AND public.has_role(auth.uid(), 'barber')
    AND (storage.foldername(name))[1] = 'ai'
  );

CREATE POLICY "Admins can update style reference files"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'style-references' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete style reference files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'style-references' AND public.has_role(auth.uid(), 'admin'));