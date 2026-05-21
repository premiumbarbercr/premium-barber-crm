-- 1. Add columns to client_photos
ALTER TABLE public.client_photos
  ADD COLUMN IF NOT EXISTS sha256 TEXT,
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID;

-- 2. Prevent duplicate (client_id, sha256) for non-deleted photos
CREATE UNIQUE INDEX IF NOT EXISTS client_photos_client_sha256_unique
  ON public.client_photos (client_id, sha256)
  WHERE deleted_at IS NULL AND sha256 IS NOT NULL;

-- 3. At most one primary photo per client (among non-deleted)
CREATE UNIQUE INDEX IF NOT EXISTS client_photos_one_primary_per_client
  ON public.client_photos (client_id)
  WHERE is_primary = true AND deleted_at IS NULL;

-- 4. Helpful index for listing non-deleted photos by client
CREATE INDEX IF NOT EXISTS client_photos_client_active_idx
  ON public.client_photos (client_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- 5. Allow UPDATE on client_photos so we can soft-delete and toggle primary
-- (currently only INSERT/SELECT/DELETE policies exist)
CREATE POLICY "Barbers/admins can update photos"
  ON public.client_photos
  FOR UPDATE
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::public.app_role)
    OR public.has_role(auth.uid(), 'barber'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::public.app_role)
    OR public.has_role(auth.uid(), 'barber'::public.app_role)
  );