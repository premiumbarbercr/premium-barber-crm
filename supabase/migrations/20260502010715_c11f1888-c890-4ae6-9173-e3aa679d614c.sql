
-- ============================================================
-- DAILY CLOSINGS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS public.daily_closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_date date NOT NULL,
  closing_type text NOT NULL CHECK (closing_type IN ('barber_personal','reception_operational','admin_per_barber','admin_general')),
  audience text NOT NULL CHECK (audience IN ('barber','reception','admin')),
  barber_id uuid NULL,
  status text NOT NULL DEFAULT 'closed' CHECK (status IN ('pending','closed','reopened')),
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,
  validation_issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_by uuid NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS daily_closings_unique_idx
  ON public.daily_closings (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE INDEX IF NOT EXISTS daily_closings_date_idx ON public.daily_closings (closing_date DESC);
CREATE INDEX IF NOT EXISTS daily_closings_barber_idx ON public.daily_closings (barber_id);

ALTER TABLE public.daily_closings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Closings: admin full access" ON public.daily_closings;
CREATE POLICY "Closings: admin full access"
  ON public.daily_closings FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "Closings: barber sees own personal" ON public.daily_closings;
CREATE POLICY "Closings: barber sees own personal"
  ON public.daily_closings FOR SELECT TO authenticated
  USING (
    has_role(auth.uid(), 'barber'::app_role)
    AND closing_type = 'barber_personal'
    AND barber_id = auth.uid()
  );

DROP POLICY IF EXISTS "Closings: reception sees operational" ON public.daily_closings;
CREATE POLICY "Closings: reception sees operational"
  ON public.daily_closings FOR SELECT TO authenticated
  USING (
    has_role(auth.uid(), 'receptionist'::app_role)
    AND closing_type IN ('reception_operational')
  );

CREATE OR REPLACE FUNCTION public.touch_daily_closings_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

DROP TRIGGER IF EXISTS daily_closings_set_updated_at ON public.daily_closings;
CREATE TRIGGER daily_closings_set_updated_at
  BEFORE UPDATE ON public.daily_closings
  FOR EACH ROW EXECUTE FUNCTION public.touch_daily_closings_updated_at();

-- ============================================================
-- VALIDATION RPC
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_closing_validation(p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_issues jsonb := '[]'::jsonb;
  v_stuck int := 0;
  v_paid_not_closed int := 0;
  v_orphan_sales int := 0;
  v_negative int := 0;
  v_no_payment int := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end FROM public.cr_day_bounds(p_date);

  SELECT COUNT(*) INTO v_stuck
  FROM public.tickets
  WHERE status = 'ready_to_charge'
    AND created_at >= v_day_start AND created_at < v_day_end;

  SELECT COUNT(*) INTO v_paid_not_closed
  FROM public.tickets
  WHERE paid_at IS NOT NULL AND closed_at IS NULL
    AND paid_at >= v_day_start AND paid_at < v_day_end;

  SELECT COUNT(*) INTO v_orphan_sales
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end
    AND csi.id IS NULL;

  SELECT COUNT(*) INTO v_negative
  FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end
    AND total_amount < 0;

  SELECT COUNT(*) INTO v_no_payment
  FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end
    AND (payment_method IS NULL OR payment_method = '');

  IF v_stuck > 0 THEN
    v_issues := v_issues || jsonb_build_object('code','tickets_stuck','count',v_stuck,'message', v_stuck || ' tickets en estado ready_to_charge sin cobrar');
  END IF;
  IF v_paid_not_closed > 0 THEN
    v_issues := v_issues || jsonb_build_object('code','paid_not_closed','count',v_paid_not_closed,'message', v_paid_not_closed || ' tickets pagados pero no cerrados');
  END IF;
  IF v_orphan_sales > 0 THEN
    v_issues := v_issues || jsonb_build_object('code','orphan_sales','count',v_orphan_sales,'message', v_orphan_sales || ' ventas cerradas sin items');
  END IF;
  IF v_negative > 0 THEN
    v_issues := v_issues || jsonb_build_object('code','negative_totals','count',v_negative,'message', v_negative || ' ventas con total negativo');
  END IF;
  IF v_no_payment > 0 THEN
    v_issues := v_issues || jsonb_build_object('code','missing_payment_method','count',v_no_payment,'message', v_no_payment || ' ventas sin método de pago');
  END IF;

  RETURN jsonb_build_object('issues', v_issues, 'has_issues', jsonb_array_length(v_issues) > 0);
END $$;

GRANT EXECUTE ON FUNCTION public.admin_closing_validation(date) TO authenticated;

-- ============================================================
-- BARBER PERSONAL CLOSING v2
-- ============================================================
CREATE OR REPLACE FUNCTION public.request_my_eod_close_v2()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.business_day(now());
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_full_name text;
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_vat numeric := 0.13;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_svc_subtotal numeric := 0;
  v_prod_subtotal numeric := 0;
  v_svc_base numeric := 0;
  v_prod_base numeric := 0;
  v_svc_commission numeric := 0;
  v_prod_commission numeric := 0;
  v_total_commission numeric := 0;
  v_totals jsonb;
  v_existing uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT public.has_role(v_uid, 'barber') THEN RAISE EXCEPTION 'Only barbers can request own closing'; END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end FROM public.cr_day_bounds(v_today);

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_full_name, v_rate
  FROM public.barbers WHERE id = v_uid;
  v_rate := COALESCE(v_rate, 0.35);

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.line_total ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.line_total ELSE 0 END),0)
  INTO v_svc_count, v_prod_count, v_svc_subtotal, v_prod_subtotal
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = v_uid
    AND cs.closed_at >= v_day_start AND cs.closed_at < v_day_end;

  v_svc_base := ROUND(v_svc_subtotal / (1 + v_vat), 2);
  v_prod_base := ROUND(v_prod_subtotal / (1 + v_vat), 2);
  v_svc_commission := ROUND(v_svc_base * v_rate, 2);
  v_prod_commission := ROUND(v_prod_base * v_product_rate, 2);
  v_total_commission := v_svc_commission + v_prod_commission;

  v_totals := jsonb_build_object(
    'barber_id', v_uid,
    'barber_name', v_full_name,
    'rate', v_rate,
    'services', v_svc_count,
    'products', v_prod_count,
    'service_commission', v_svc_commission,
    'product_commission', v_prod_commission,
    'total_commission', v_total_commission
  );

  SELECT id INTO v_existing FROM public.daily_closings
  WHERE closing_date = v_today AND closing_type = 'barber_personal'
    AND audience = 'barber' AND barber_id = v_uid;

  IF v_existing IS NULL THEN
    INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, generated_by)
    VALUES (v_today, 'barber_personal', 'barber', v_uid, 'closed', v_totals, v_uid);
  ELSE
    UPDATE public.daily_closings
    SET totals = v_totals, status = 'closed', generated_by = v_uid, generated_at = now()
    WHERE id = v_existing;
  END IF;

  -- Also store an admin-visible copy
  INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, generated_by)
  VALUES (v_today, 'barber_personal', 'admin', v_uid, 'closed', v_totals, v_uid)
  ON CONFLICT (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET totals = EXCLUDED.totals, generated_at = now(), generated_by = EXCLUDED.generated_by;

  RETURN v_totals;
END $$;

GRANT EXECUTE ON FUNCTION public.request_my_eod_close_v2() TO authenticated;

-- ============================================================
-- RECEPTION OPERATIONAL CLOSING v2
-- ============================================================
CREATE OR REPLACE FUNCTION public.reception_close_operational_v2(p_date date)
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
  v_per_barber jsonb := '[]'::jsonb;
  v_payments jsonb := '[]'::jsonb;
  v_totals jsonb;
  rec record;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'receptionist') OR has_role(v_uid,'admin')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end FROM public.cr_day_bounds(p_date);

  SELECT COUNT(*) INTO v_tickets_count FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end;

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

  FOR rec IN
    SELECT payment_method, COUNT(*) AS cnt
    FROM public.closed_sales
    WHERE closed_at >= v_day_start AND closed_at < v_day_end
    GROUP BY payment_method
    ORDER BY cnt DESC
  LOOP
    v_payments := v_payments || jsonb_build_object('method', COALESCE(rec.payment_method,'unknown'), 'count', rec.cnt);
  END LOOP;

  v_totals := jsonb_build_object(
    'tickets_charged', v_tickets_count,
    'per_barber', v_per_barber,
    'payments', v_payments,
    'date', p_date
  );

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

GRANT EXECUTE ON FUNCTION public.reception_close_operational_v2(date) TO authenticated;

-- ============================================================
-- ADMIN PER-BARBER CLOSING v2
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_close_barber_v2(p_barber_id uuid, p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rate numeric;
  v_product_rate numeric := 0.10;
  v_vat numeric := 0.13;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_svc_count int := 0;
  v_prod_count int := 0;
  v_svc_subtotal numeric := 0;
  v_prod_subtotal numeric := 0;
  v_svc_base numeric := 0;
  v_prod_base numeric := 0;
  v_vat_amount numeric := 0;
  v_svc_commission numeric := 0;
  v_prod_commission numeric := 0;
  v_total_commission numeric := 0;
  v_total_generated numeric := 0;
  v_barber_name text;
  v_totals jsonb;
BEGIN
  IF v_uid IS NULL OR NOT has_role(v_uid,'admin') THEN RAISE EXCEPTION 'Forbidden: admin only'; END IF;
  IF NOT has_role(p_barber_id,'barber') THEN RAISE EXCEPTION 'Target user is not a barber'; END IF;

  SELECT full_name, COALESCE(service_commission_rate, 0.35)
    INTO v_barber_name, v_rate
  FROM public.barbers WHERE id = p_barber_id;
  v_rate := COALESCE(v_rate, 0.35);

  SELECT day_start, day_end INTO v_day_start, v_day_end FROM public.cr_day_bounds(p_date);

  SELECT
    COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.line_total ELSE 0 END),0),
    COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.line_total ELSE 0 END),0)
  INTO v_svc_count, v_prod_count, v_svc_subtotal, v_prod_subtotal
  FROM public.closed_sales cs
  LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
  WHERE cs.barber_id = p_barber_id
    AND cs.closed_at >= v_day_start AND cs.closed_at < v_day_end;

  v_svc_base := ROUND(v_svc_subtotal / (1 + v_vat), 2);
  v_prod_base := ROUND(v_prod_subtotal / (1 + v_vat), 2);
  v_total_generated := v_svc_subtotal + v_prod_subtotal;
  v_vat_amount := ROUND(v_total_generated - (v_svc_base + v_prod_base), 2);
  v_svc_commission := ROUND(v_svc_base * v_rate, 2);
  v_prod_commission := ROUND(v_prod_base * v_product_rate, 2);
  v_total_commission := v_svc_commission + v_prod_commission;

  v_totals := jsonb_build_object(
    'barber_id', p_barber_id,
    'barber_name', v_barber_name,
    'rate', v_rate,
    'services', v_svc_count,
    'products', v_prod_count,
    'service_subtotal', v_svc_subtotal,
    'product_subtotal', v_prod_subtotal,
    'service_base', v_svc_base,
    'product_base', v_prod_base,
    'vat_amount', v_vat_amount,
    'service_commission', v_svc_commission,
    'product_commission', v_prod_commission,
    'total_commission', v_total_commission,
    'total_generated', v_total_generated,
    'net_business', v_total_generated - v_vat_amount - v_total_commission
  );

  INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, generated_by)
  VALUES (p_date, 'admin_per_barber', 'admin', p_barber_id, 'closed', v_totals, v_uid)
  ON CONFLICT (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET totals = EXCLUDED.totals, generated_at = now(), generated_by = EXCLUDED.generated_by;

  RETURN v_totals;
END $$;

GRANT EXECUTE ON FUNCTION public.admin_close_barber_v2(uuid, date) TO authenticated;

-- ============================================================
-- ADMIN GENERAL CLOSING v2
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_close_general_v2(p_date date, p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product_rate numeric := 0.10;
  v_vat numeric := 0.13;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_per_barber jsonb := '[]'::jsonb;
  v_payments jsonb := '[]'::jsonb;
  v_total_services int := 0;
  v_total_products int := 0;
  v_total_generated numeric := 0;
  v_total_base numeric := 0;
  v_total_vat numeric := 0;
  v_total_svc_commission numeric := 0;
  v_total_prod_commission numeric := 0;
  v_total_commissions numeric := 0;
  v_neto numeric := 0;
  v_closed_count int := 0;
  v_cancelled_count int := 0;
  v_validation jsonb;
  v_totals jsonb;
  rec record;
BEGIN
  IF v_uid IS NULL OR NOT has_role(v_uid,'admin') THEN RAISE EXCEPTION 'Forbidden: admin only'; END IF;

  v_validation := public.admin_closing_validation(p_date);
  IF (v_validation->>'has_issues')::boolean AND NOT p_force THEN
    RETURN jsonb_build_object('blocked', true, 'validation', v_validation);
  END IF;

  SELECT day_start, day_end INTO v_day_start, v_day_end FROM public.cr_day_bounds(p_date);

  FOR rec IN
    SELECT
      cs.barber_id,
      COALESCE(b.full_name,'—') AS barber_name,
      COALESCE(b.service_commission_rate, 0.35) AS rate,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.qty ELSE 0 END),0) AS svc_count,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.qty ELSE 0 END),0) AS prod_count,
      COALESCE(SUM(CASE WHEN csi.kind='service' THEN csi.line_total ELSE 0 END),0) AS svc_subtotal,
      COALESCE(SUM(CASE WHEN csi.kind='product' THEN csi.line_total ELSE 0 END),0) AS prod_subtotal
    FROM public.closed_sales cs
    LEFT JOIN public.barbers b ON b.id = cs.barber_id
    LEFT JOIN public.closed_sale_items csi ON csi.closed_sale_id = cs.id
    WHERE cs.closed_at >= v_day_start AND cs.closed_at < v_day_end
    GROUP BY cs.barber_id, b.full_name, b.service_commission_rate
    ORDER BY b.full_name NULLS LAST
  LOOP
    DECLARE
      v_svc_base numeric := ROUND(rec.svc_subtotal / (1+v_vat), 2);
      v_prod_base numeric := ROUND(rec.prod_subtotal / (1+v_vat), 2);
      v_svc_comm numeric := ROUND(v_svc_base * rec.rate, 2);
      v_prod_comm numeric := ROUND(v_prod_base * v_product_rate, 2);
      v_tot_gen numeric := rec.svc_subtotal + rec.prod_subtotal;
      v_tot_vat numeric := ROUND(v_tot_gen - (v_svc_base + v_prod_base), 2);
    BEGIN
      v_per_barber := v_per_barber || jsonb_build_object(
        'barber_id', rec.barber_id,
        'barber_name', rec.barber_name,
        'rate', rec.rate,
        'services', rec.svc_count,
        'products', rec.prod_count,
        'service_subtotal', rec.svc_subtotal,
        'product_subtotal', rec.prod_subtotal,
        'service_base', v_svc_base,
        'product_base', v_prod_base,
        'vat_amount', v_tot_vat,
        'service_commission', v_svc_comm,
        'product_commission', v_prod_comm,
        'total_commission', v_svc_comm + v_prod_comm,
        'total_generated', v_tot_gen
      );
      v_total_services := v_total_services + rec.svc_count;
      v_total_products := v_total_products + rec.prod_count;
      v_total_generated := v_total_generated + v_tot_gen;
      v_total_base := v_total_base + v_svc_base + v_prod_base;
      v_total_vat := v_total_vat + v_tot_vat;
      v_total_svc_commission := v_total_svc_commission + v_svc_comm;
      v_total_prod_commission := v_total_prod_commission + v_prod_comm;
    END;
  END LOOP;

  v_total_commissions := v_total_svc_commission + v_total_prod_commission;
  v_neto := v_total_generated - v_total_vat - v_total_commissions;

  FOR rec IN
    SELECT payment_method, COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS amt
    FROM public.closed_sales
    WHERE closed_at >= v_day_start AND closed_at < v_day_end
    GROUP BY payment_method ORDER BY cnt DESC
  LOOP
    v_payments := v_payments || jsonb_build_object(
      'method', COALESCE(rec.payment_method,'unknown'),
      'count', rec.cnt,
      'amount', rec.amt
    );
  END LOOP;

  SELECT COUNT(*) INTO v_closed_count FROM public.closed_sales
  WHERE closed_at >= v_day_start AND closed_at < v_day_end;

  SELECT COUNT(*) INTO v_cancelled_count FROM public.tickets
  WHERE status = 'cancelled' AND COALESCE(cancelled_at, created_at) >= v_day_start
    AND COALESCE(cancelled_at, created_at) < v_day_end;

  v_totals := jsonb_build_object(
    'date', p_date,
    'total_charged', v_total_generated,
    'service_subtotal', (SELECT COALESCE(SUM((b->>'service_subtotal')::numeric),0) FROM jsonb_array_elements(v_per_barber) b),
    'product_subtotal', (SELECT COALESCE(SUM((b->>'product_subtotal')::numeric),0) FROM jsonb_array_elements(v_per_barber) b),
    'base_amount', v_total_base,
    'vat_amount', v_total_vat,
    'vat_rate', v_vat,
    'service_commission', v_total_svc_commission,
    'product_commission', v_total_prod_commission,
    'total_commissions', v_total_commissions,
    'net_business', v_neto,
    'services_count', v_total_services,
    'products_count', v_total_products,
    'closed_sales_count', v_closed_count,
    'cancelled_tickets_count', v_cancelled_count,
    'payments', v_payments,
    'per_barber', v_per_barber,
    'forced', p_force,
    'validation', v_validation
  );

  INSERT INTO public.daily_closings (closing_date, closing_type, audience, barber_id, status, totals, validation_issues, generated_by)
  VALUES (p_date, 'admin_general', 'admin', NULL, 'closed', v_totals, v_validation->'issues', v_uid)
  ON CONFLICT (closing_date, closing_type, audience, COALESCE(barber_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET totals = EXCLUDED.totals, validation_issues = EXCLUDED.validation_issues, generated_at = now(), generated_by = EXCLUDED.generated_by;

  RETURN v_totals;
END $$;

GRANT EXECUTE ON FUNCTION public.admin_close_general_v2(date, boolean) TO authenticated;

-- ============================================================
-- LIST CLOSINGS HISTORY
-- ============================================================
CREATE OR REPLACE FUNCTION public.list_daily_closings(p_from date, p_to date)
RETURNS SETOF public.daily_closings
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
STABLE
AS $$
  SELECT * FROM public.daily_closings
  WHERE closing_date >= p_from AND closing_date <= p_to
    AND (
      has_role(auth.uid(),'admin')
      OR (has_role(auth.uid(),'barber') AND closing_type='barber_personal' AND audience='barber' AND barber_id = auth.uid())
      OR (has_role(auth.uid(),'receptionist') AND closing_type='reception_operational' AND audience='reception')
    )
  ORDER BY closing_date DESC, closing_type, generated_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.list_daily_closings(date, date) TO authenticated;
