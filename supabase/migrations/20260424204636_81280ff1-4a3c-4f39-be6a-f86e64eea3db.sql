
-- 1) Approval workflow columns
ALTER TABLE public.style_references
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS submitted_by uuid,
  ADD COLUMN IF NOT EXISTS approved_by uuid,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS rejected_by uuid,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS usage_count integer NOT NULL DEFAULT 0;

-- Status check via trigger (avoid CHECK with future-proofing)
CREATE OR REPLACE FUNCTION public.validate_style_reference_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status NOT IN ('pending','approved','rejected') THEN
    RAISE EXCEPTION 'Invalid status: %', NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_style_ref_status ON public.style_references;
CREATE TRIGGER trg_style_ref_status
BEFORE INSERT OR UPDATE ON public.style_references
FOR EACH ROW EXECUTE FUNCTION public.validate_style_reference_status();

-- Backfill submitted_by from created_by (best-effort) and auto-approve existing
UPDATE public.style_references
SET submitted_by = COALESCE(submitted_by, created_by),
    status = 'approved',
    approved_at = COALESCE(approved_at, created_at)
WHERE status IS NULL OR status = 'approved' OR status = '';

CREATE INDEX IF NOT EXISTS idx_style_refs_status ON public.style_references(status);
CREATE INDEX IF NOT EXISTS idx_style_refs_submitted_by ON public.style_references(submitted_by);

-- 2) Link table: style_reference_products
CREATE TABLE IF NOT EXISTS public.style_reference_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  style_reference_id uuid NOT NULL REFERENCES public.style_references(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (style_reference_id, product_id)
);
ALTER TABLE public.style_reference_products ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_srp_ref ON public.style_reference_products(style_reference_id);
CREATE INDEX IF NOT EXISTS idx_srp_prod ON public.style_reference_products(product_id);

DROP POLICY IF EXISTS "Staff can view style ref products" ON public.style_reference_products;
CREATE POLICY "Staff can view style ref products"
ON public.style_reference_products FOR SELECT TO authenticated
USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Admin/barber manage own style ref products" ON public.style_reference_products;
CREATE POLICY "Admin/barber manage own style ref products"
ON public.style_reference_products FOR ALL TO authenticated
USING (
  public.has_role(auth.uid(),'admin')
  OR EXISTS (
    SELECT 1 FROM public.style_references sr
    WHERE sr.id = style_reference_id
      AND sr.submitted_by = auth.uid()
      AND sr.status = 'pending'
  )
)
WITH CHECK (
  public.has_role(auth.uid(),'admin')
  OR EXISTS (
    SELECT 1 FROM public.style_references sr
    WHERE sr.id = style_reference_id
      AND sr.submitted_by = auth.uid()
      AND sr.status = 'pending'
  )
);

-- 3) Update RLS on style_references for role-based workflow
DROP POLICY IF EXISTS "Staff can view style references" ON public.style_references;
DROP POLICY IF EXISTS "Admins can insert style references" ON public.style_references;
DROP POLICY IF EXISTS "Admins can update style references" ON public.style_references;
DROP POLICY IF EXISTS "Admins can delete style references" ON public.style_references;
DROP POLICY IF EXISTS "Barbers can insert AI-generated references" ON public.style_references;

-- SELECT: approved -> all staff; pending/rejected -> admin or owner
CREATE POLICY "View style references by role"
ON public.style_references FOR SELECT TO authenticated
USING (
  public.is_staff(auth.uid()) AND (
    status = 'approved'
    OR public.has_role(auth.uid(),'admin')
    OR submitted_by = auth.uid()
  )
);

-- INSERT: admin (any) or barber (must set submitted_by = self, status = pending)
CREATE POLICY "Admin or barber can insert style references"
ON public.style_references FOR INSERT TO authenticated
WITH CHECK (
  public.has_role(auth.uid(),'admin')
  OR (
    public.has_role(auth.uid(),'barber')
    AND submitted_by = auth.uid()
    AND status = 'pending'
  )
);

-- UPDATE: admin any; barber only own pending
CREATE POLICY "Admin or barber can update style references"
ON public.style_references FOR UPDATE TO authenticated
USING (
  public.has_role(auth.uid(),'admin')
  OR (public.has_role(auth.uid(),'barber') AND submitted_by = auth.uid() AND status = 'pending')
)
WITH CHECK (
  public.has_role(auth.uid(),'admin')
  OR (public.has_role(auth.uid(),'barber') AND submitted_by = auth.uid() AND status = 'pending')
);

-- DELETE: admin only (barbers cannot delete approved or otherwise)
CREATE POLICY "Admins can delete style references"
ON public.style_references FOR DELETE TO authenticated
USING (public.has_role(auth.uid(),'admin'));

-- 4) Trigger to guard barbers from changing protected fields & to stamp approval
CREATE OR REPLACE FUNCTION public.guard_style_reference_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.has_role(v_uid,'admin');
BEGIN
  IF v_is_admin THEN
    -- Stamp approval/rejection metadata on transitions
    IF NEW.status = 'approved' AND (OLD.status IS DISTINCT FROM 'approved') THEN
      NEW.approved_by := v_uid;
      NEW.approved_at := now();
      NEW.rejection_reason := NULL;
      NEW.rejected_by := NULL;
      NEW.rejected_at := NULL;
    ELSIF NEW.status = 'rejected' AND (OLD.status IS DISTINCT FROM 'rejected') THEN
      NEW.rejected_by := v_uid;
      NEW.rejected_at := now();
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Non-admin (barber): cannot change status, submitted_by, approval fields
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.rejected_by IS DISTINCT FROM OLD.rejected_by
     OR NEW.rejected_at IS DISTINCT FROM OLD.rejected_at
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
    RAISE EXCEPTION 'Insufficient privileges to modify approval fields';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_style_ref_guard ON public.style_references;
CREATE TRIGGER trg_style_ref_guard
BEFORE UPDATE ON public.style_references
FOR EACH ROW EXECUTE FUNCTION public.guard_style_reference_update();

-- 5) Storage policies: allow barbers to upload to style-references bucket
DROP POLICY IF EXISTS "Staff can read style refs storage" ON storage.objects;
CREATE POLICY "Staff can read style refs storage"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'style-references');

DROP POLICY IF EXISTS "Admin/barber upload style refs" ON storage.objects;
CREATE POLICY "Admin/barber upload style refs"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'style-references' AND (
    public.has_role(auth.uid(),'admin')
    OR public.has_role(auth.uid(),'barber')
  )
);

DROP POLICY IF EXISTS "Admin can delete style refs storage" ON storage.objects;
CREATE POLICY "Admin can delete style refs storage"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'style-references' AND public.has_role(auth.uid(),'admin'));
