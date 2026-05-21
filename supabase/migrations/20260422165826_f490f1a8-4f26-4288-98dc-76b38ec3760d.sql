ALTER TABLE public.style_references
  ADD COLUMN IF NOT EXISTS hair_density text NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS hairline text NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS realism_level text NOT NULL DEFAULT 'realistic';

ALTER TABLE public.style_references
  DROP CONSTRAINT IF EXISTS style_references_hair_density_check,
  DROP CONSTRAINT IF EXISTS style_references_hairline_check,
  DROP CONSTRAINT IF EXISTS style_references_realism_level_check;

ALTER TABLE public.style_references
  ADD CONSTRAINT style_references_hair_density_check CHECK (hair_density IN ('low','medium','high','any')),
  ADD CONSTRAINT style_references_hairline_check CHECK (hairline IN ('normal','receding','any')),
  ADD CONSTRAINT style_references_realism_level_check CHECK (realism_level IN ('realistic','idealized'));

CREATE INDEX IF NOT EXISTS idx_style_references_density ON public.style_references(hair_density);
CREATE INDEX IF NOT EXISTS idx_style_references_hairline ON public.style_references(hairline);