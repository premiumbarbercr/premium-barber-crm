-- 1. Dedupe existing rows: keep most recent paid_at (then created_at) per (barber_id, period_from, period_to)
WITH ranked AS (
  SELECT id,
    ROW_NUMBER() OVER (
      PARTITION BY barber_id, period_from, period_to
      ORDER BY paid_at DESC, created_at DESC
    ) AS rn
  FROM public.barber_payments
)
DELETE FROM public.barber_payments
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

-- 2. Enforce unique payroll payment per period
ALTER TABLE public.barber_payments
  DROP CONSTRAINT IF EXISTS barber_payments_unique_period;
ALTER TABLE public.barber_payments
  ADD CONSTRAINT barber_payments_unique_period
  UNIQUE (barber_id, period_from, period_to);

-- 3. Admin cleanup function (callable from UI button)
CREATE OR REPLACE FUNCTION public.cleanup_duplicate_barber_payments()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  removed_count integer;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Only admins can clean up duplicate payments';
  END IF;

  WITH ranked AS (
    SELECT id,
      ROW_NUMBER() OVER (
        PARTITION BY barber_id, period_from, period_to
        ORDER BY paid_at DESC, created_at DESC
      ) AS rn
    FROM public.barber_payments
  ),
  del AS (
    DELETE FROM public.barber_payments
    WHERE id IN (SELECT id FROM ranked WHERE rn > 1)
    RETURNING 1
  )
  SELECT COUNT(*) INTO removed_count FROM del;

  RETURN removed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_duplicate_barber_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_duplicate_barber_payments() TO authenticated;