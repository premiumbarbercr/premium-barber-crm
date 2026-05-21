-- Enforce service commission rate range: 0.35 to 0.40 inclusive.
-- Clamp any existing out-of-range values first to satisfy the constraint.
UPDATE public.barbers
SET service_commission_rate = LEAST(0.40, GREATEST(0.35, service_commission_rate))
WHERE service_commission_rate < 0.35 OR service_commission_rate > 0.40;

ALTER TABLE public.barbers
  DROP CONSTRAINT IF EXISTS barbers_service_commission_rate_range;

ALTER TABLE public.barbers
  ADD CONSTRAINT barbers_service_commission_rate_range
  CHECK (service_commission_rate >= 0.35 AND service_commission_rate <= 0.40);