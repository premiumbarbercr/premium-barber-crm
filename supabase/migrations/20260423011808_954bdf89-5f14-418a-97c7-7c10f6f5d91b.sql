ALTER TABLE public.barbers
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid;

CREATE INDEX IF NOT EXISTS idx_barbers_deleted_at ON public.barbers(deleted_at);