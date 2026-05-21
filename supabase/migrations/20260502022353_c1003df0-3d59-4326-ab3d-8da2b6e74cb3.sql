-- ============================================================
-- RECEPTION LIVE CASH SUMMARY
-- ============================================================
CREATE OR REPLACE FUNCTION public.reception_cash_summary_v2(p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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

  -- Totals by payment method
  FOR rec IN
    SELECT
      COALESCE(payment_method,'unknown') AS method,
      COUNT(*) AS cnt,
      COALESCE(SUM(total_amount),0) AS total
    FROM public.closed_sales
    WHERE closed_at >= v_day_start AND closed_at < v_day_end
    GROUP BY payment_method
  LOOP
    v_payments := v_payments || jsonb_build_object(
      'method', rec.method,
      'count',  rec.cnt,
      'total',  rec.total
    );
  END LOOP;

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
END $$;

GRANT EXECUTE ON FUNCTION public.reception_cash_summary_v2(date) TO authenticated;

-- ============================================================
-- RECEPTION CLOSING WITH CASH VARIANCE
-- Records system totals + counted cash + optional variance note
-- Reception never sees commissions or VAT.
-- ============================================================
CREATE OR REPLACE FUNCTION public.reception_close_with_variance_v2(
  p_date date,
  p_cash_counted numeric,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_tickets_count int := 0;
  v_services_count int := 0;
  v_products_count int := 0;
  v_total_collected numeric := 0;
  v_cash_system numeric := 0;
  v_card_system numeric := 0;
  v_sinpe_system numeric := 0;
  v_other_system numeric := 0;
  v_payments jsonb := '[]'::jsonb;
  v_per_barber jsonb := '[]'::jsonb;
  v_variance numeric := 0;
  v_totals jsonb;
  rec record;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'receptionist') OR has_role(v_uid,'admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end
  FROM public.cr_day_bounds(p_date);

  SELECT
    COUNT(*), COALESCE(SUM(total_amount),0)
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

  SELECT
    COALESCE(SUM(CASE WHEN payment_method='cash'  THEN total_amount END),0),
    COALESCE(SUM(CASE WHEN payment_method='card'  THEN total_amount END),0),
    COALESCE(SUM(CASE WHEN payment_method='sinpe' THEN total_amount END),0),
    COALESCE(SUM(CASE WHEN payment_method NOT IN ('cash','card','sinpe') OR payment_method IS NULL THEN total_amount END),0)
  INTO v_cash_system, v_card_system, v_sinpe_system, v_other_system
  FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end;

  FOR rec IN
    SELECT COALESCE(payment_method,'unknown') AS method, COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS total
    FROM public.closed_sales
    WHERE closed_at >= v_day_start AND closed_at < v_day_end
    GROUP BY payment_method
  LOOP
    v_payments := v_payments || jsonb_build_object('method', rec.method, 'count', rec.cnt, 'total', rec.total);
  END LOOP;

  FOR rec IN
    SELECT
      cs.barber_id,
      COALESCE(b.full_name,'—') AS barber_name,
      SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END) AS svc_count,
      SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END) AS prod_count
    FROM public.closed_sales cs
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end
    GROUP BY cs.barber_id, b.full_name
    ORDER BY b.full_name NULLS LAST
  LOOP
    v_per_barber := v_per_barber || jsonb_build_object(
      'barber_id', rec.barber_id,
      'barber_name', rec.barber_name,
      'services', COALESCE(rec.svc_count,0),
      'products', COALESCE(rec.prod_count,0)
    );
  END LOOP;

  v_variance := COALESCE(p_cash_counted,0) - v_cash_system;

  v_totals := jsonb_build_object(
    'date',             p_date,
    'tickets_charged',  v_tickets_count,
    'services_count',   v_services_count,
    'products_count',   v_products_count,
    'total_collected',  v_total_collected,
    'cash_system',      v_cash_system,
    'card_system',      v_card_system,
    'sinpe_system',     v_sinpe_system,
    'other_system',     v_other_system,
    'cash_counted',     COALESCE(p_cash_counted,0),
    'cash_variance',    v_variance,
    'note',             p_note,
    'payments',         v_payments,
    'per_barber',       v_per_barber
  );

  -- Reception copy
  INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, generated_by)
  VALUES (p_date, 'reception_operational', 'reception', NULL, 'closed', v_totals, v_uid)
  ON CONFLICT (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET totals = EXCLUDED.totals, generated_at = now(), generated_by = EXCLUDED.generated_by;

  -- Admin copy
  INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, generated_by)
  VALUES (p_date, 'reception_operational', 'admin', NULL, 'closed', v_totals, v_uid)
  ON CONFLICT (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET totals = EXCLUDED.totals, generated_at = now(), generated_by = EXCLUDED.generated_by;

  RETURN v_totals;
END $$;

GRANT EXECUTE ON FUNCTION public.reception_close_with_variance_v2(date, numeric, text) TO authenticated;