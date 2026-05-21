-- 1. Add price_colones columns
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS price_colones numeric;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS product_type text;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS price_colones numeric;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS duration_minutes integer;

-- 2. Backfill from legacy columns
UPDATE public.products SET price_colones = price WHERE price_colones IS NULL AND price IS NOT NULL;
UPDATE public.services SET price_colones = default_price WHERE price_colones IS NULL;

-- 3. Normalize categories
UPDATE public.products
SET category = 'otros'
WHERE lower(coalesce(category,'')) NOT IN ('cabello','barba','cara','otros');

UPDATE public.products SET category = lower(category)
WHERE category IN ('Cabello','Barba','Cara','Otros');

-- 4. Add CHECK constraint for product category
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_category_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_category_check
  CHECK (category IN ('cabello','barba','cara','otros'));

-- 5. Sync trigger: keep price_colones <-> price (and default_price) in lockstep
CREATE OR REPLACE FUNCTION public.sync_products_price_colones()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.price_colones IS NULL AND NEW.price IS NOT NULL THEN
      NEW.price_colones := NEW.price;
    ELSIF NEW.price IS NULL AND NEW.price_colones IS NOT NULL THEN
      NEW.price := NEW.price_colones;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.price_colones IS DISTINCT FROM OLD.price_colones
       AND NEW.price IS NOT DISTINCT FROM OLD.price THEN
      NEW.price := NEW.price_colones;
    ELSIF NEW.price IS DISTINCT FROM OLD.price
          AND NEW.price_colones IS NOT DISTINCT FROM OLD.price_colones THEN
      NEW.price_colones := NEW.price;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_products_price_colones ON public.products;
CREATE TRIGGER trg_sync_products_price_colones
  BEFORE INSERT OR UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.sync_products_price_colones();

CREATE OR REPLACE FUNCTION public.sync_services_price_colones()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.price_colones IS NULL THEN
      NEW.price_colones := COALESCE(NEW.default_price, 0);
    ELSIF NEW.default_price IS NULL OR NEW.default_price = 0 THEN
      NEW.default_price := NEW.price_colones;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.price_colones IS DISTINCT FROM OLD.price_colones
       AND NEW.default_price IS NOT DISTINCT FROM OLD.default_price THEN
      NEW.default_price := NEW.price_colones;
    ELSIF NEW.default_price IS DISTINCT FROM OLD.default_price
          AND NEW.price_colones IS NOT DISTINCT FROM OLD.price_colones THEN
      NEW.price_colones := NEW.default_price;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_services_price_colones ON public.services;
CREATE TRIGGER trg_sync_services_price_colones
  BEFORE INSERT OR UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.sync_services_price_colones();

-- 6. Helpful index for filtering active products by category
CREATE INDEX IF NOT EXISTS idx_products_category_active ON public.products(category, is_active);
CREATE INDEX IF NOT EXISTS idx_services_active ON public.services(is_active);