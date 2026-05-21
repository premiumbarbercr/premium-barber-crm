ALTER TABLE public.services
DROP CONSTRAINT IF EXISTS services_category_check;

ALTER TABLE public.services
ADD CONSTRAINT services_category_check
CHECK (category IN ('cabello','barba','cara','combo'));