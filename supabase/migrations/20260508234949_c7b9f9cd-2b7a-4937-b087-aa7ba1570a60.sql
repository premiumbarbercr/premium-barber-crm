CREATE OR REPLACE FUNCTION public.reception_cash_summary_v2(p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_payments jsonb := '[]'::jsonb;
  v_recent jsonb := '[]'::jsonb;
  v_tickets_count int := 0;
  v_services_count int := 0;
  v_products_count int := 0;
  v_total_collected numeric := 0;
  rec record;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'receptionist') OR has_role(v_uid,'admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end
  FROM public.cr_day_bounds(p_date);

  SELECT
    COUNT(*),
    COALESCE(SUM(total_amount),0)
  INTO v_tickets_count, v_total_collected
  FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end;

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END),0)
  INTO v_services_count, v_products_count
  FROM public.closed_sales cs
  JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end;

  -- Totals by payment method, distributing mixed payments via payment_splits JSON.
  -- A "mixed" closed_sale contributes to each bucket according to its splits;
  -- ticket count for mixed is attributed to the dominant (largest-amount) split
  -- so totals add up but tickets aren't double counted.
  WITH expanded AS (
    SELECT
      cs.id,
      cs.total_amount,
      CASE
        WHEN cs.payment_method = 'mixed' THEN
          CASE
            WHEN LOWER(COALESCE(s->>'method', s->>'type', '')) IN ('cash','sinpe','card') THEN
              LOWER(COALESCE(s->>'method', s->>'type'))
            ELSE 'other'
          END
        WHEN LOWER(COALESCE(cs.payment_method,'unknown')) IN ('cash','sinpe','card') THEN
          LOWER(cs.payment_method)
        ELSE 'other'
      END AS bucket,
      CASE
        WHEN cs.payment_method = 'mixed' THEN COALESCE((s->>'amount')::numeric, 0)
        ELSE cs.total_amount
      END AS amount,
      CASE
        WHEN cs.payment_method = 'mixed' THEN
          ROW_NUMBER() OVER (
            PARTITION BY cs.id
            ORDER BY COALESCE((s->>'amount')::numeric, 0) DESC
          ) = 1
        ELSE TRUE
      END AS counts_ticket
    FROM public.closed_sales cs
    LEFT JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN cs.payment_method = 'mixed'
             AND jsonb_typeof(cs.payment_splits) = 'array'
             AND jsonb_array_length(cs.payment_splits) > 0
        THEN cs.payment_splits
        ELSE '[null]'::jsonb
      END
    ) AS s ON TRUE
    WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'method', bucket,
    'count',  cnt,
    'total',  total
  )), '[]'::jsonb)
  INTO v_payments
  FROM (
    SELECT
      bucket,
      SUM(CASE WHEN counts_ticket THEN 1 ELSE 0 END) AS cnt,
      SUM(amount) AS total
    FROM expanded
    GROUP BY bucket
  ) g;

  -- Recent paid tickets (latest 20)
  FOR rec IN
    SELECT
      cs.id,
      cs.closed_at,
      cs.payment_method,
      cs.total_amount,
      COALESCE(c.full_name,'—') AS client_name,
      COALESCE(b.full_name,'—') AS barber_name
    FROM public.closed_sales cs
    LEFT JOIN public.clients c ON c.id = cs.client_id
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end
    ORDER BY cs.closed_at DESC
    LIMIT 20
  LOOP
    v_recent := v_recent || jsonb_build_object(
      'id',             rec.id,
      'closed_at',      rec.closed_at,
      'payment_method', COALESCE(rec.payment_method,'unknown'),
      'total',          rec.total_amount,
      'client_name',    rec.client_name,
      'barber_name',    rec.barber_name
    );
  END LOOP;

  RETURN jsonb_build_object(
    'date',             p_date,
    'tickets_charged',  v_tickets_count,
    'services_count',   v_services_count,
    'products_count',   v_products_count,
    'total_collected',  v_total_collected,
    'payments',         v_payments,
    'recent_sales',     v_recent
  );
END $function$;