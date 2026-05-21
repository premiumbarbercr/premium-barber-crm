-- Clean up existing data: null out barber_id on sales_recommendations attributed to non-barbers
UPDATE public.sales_recommendations sr
SET barber_id = NULL
WHERE sr.barber_id IS NOT NULL
  AND NOT public.has_role(sr.barber_id, 'barber');

-- Validation function: enforce sales_recommendations.barber_id references a user with role='barber'
CREATE OR REPLACE FUNCTION public.validate_sales_rec_barber_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.barber_id IS NOT NULL AND NOT public.has_role(NEW.barber_id, 'barber') THEN
    RAISE EXCEPTION 'sales_recommendations.barber_id must reference a user with role = barber';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_sales_rec_barber_role ON public.sales_recommendations;
CREATE TRIGGER trg_validate_sales_rec_barber_role
BEFORE INSERT OR UPDATE OF barber_id ON public.sales_recommendations
FOR EACH ROW
EXECUTE FUNCTION public.validate_sales_rec_barber_role();

-- Same protection on visits.barber_id
CREATE OR REPLACE FUNCTION public.validate_visits_barber_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.barber_id IS NOT NULL AND NOT public.has_role(NEW.barber_id, 'barber') THEN
    RAISE EXCEPTION 'visits.barber_id must reference a user with role = barber';
  END IF;
  RETURN NEW;
END;
$$;

UPDATE public.visits v
SET barber_id = NULL
WHERE v.barber_id IS NOT NULL
  AND NOT public.has_role(v.barber_id, 'barber');

DROP TRIGGER IF EXISTS trg_validate_visits_barber_role ON public.visits;
CREATE TRIGGER trg_validate_visits_barber_role
BEFORE INSERT OR UPDATE OF barber_id ON public.visits
FOR EACH ROW
EXECUTE FUNCTION public.validate_visits_barber_role();