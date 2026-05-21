-- Create business_settings table for global business config (anchor date, etc.)
CREATE TABLE IF NOT EXISTS public.business_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anchor_date date,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view business settings"
  ON public.business_settings
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

CREATE POLICY "Admins manage business settings"
  ON public.business_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_business_settings_touch
  BEFORE UPDATE ON public.business_settings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Seed a single row if none exists, migrating from app_settings if present
INSERT INTO public.business_settings (anchor_date, updated_by, updated_at)
SELECT
  ((value->>'date')::date),
  updated_by,
  updated_at
FROM public.app_settings
WHERE key = 'biweekly_anchor_date'
ON CONFLICT DO NOTHING;

-- If still empty (no app_settings row), create empty row
INSERT INTO public.business_settings (anchor_date)
SELECT NULL
WHERE NOT EXISTS (SELECT 1 FROM public.business_settings);

-- Add profile preference + audit columns to barbers
ALTER TABLE public.barbers
  ADD COLUMN IF NOT EXISTS language_preference text NOT NULL DEFAULT 'es',
  ADD COLUMN IF NOT EXISTS notification_preferences jsonb NOT NULL DEFAULT '{"email": true, "in_app": true}'::jsonb,
  ADD COLUMN IF NOT EXISTS last_updated_by uuid;

-- Tighten barbers RLS so non-admin can update only THEIR OWN row and CANNOT change role/commission/active
-- Drop the old "Users can update own profile" and replace with column-aware policy via trigger
DROP POLICY IF EXISTS "Users can update own profile" ON public.barbers;

CREATE POLICY "Users can update own profile"
  ON public.barbers
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Trigger: prevent non-admins from changing protected fields on their own row
CREATE OR REPLACE FUNCTION public.guard_barber_protected_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.has_role(auth.uid(), 'admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.service_commission_rate IS DISTINCT FROM OLD.service_commission_rate
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Insufficient privileges to modify protected staff fields';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_barbers_guard ON public.barbers;
CREATE TRIGGER trg_barbers_guard
  BEFORE UPDATE ON public.barbers
  FOR EACH ROW EXECUTE FUNCTION public.guard_barber_protected_fields();