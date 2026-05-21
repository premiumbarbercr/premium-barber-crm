
-- =========================================================
-- 1. Tickets: add source, ai link, paid_at, closed_by, cancel reason
-- =========================================================
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS ai_recommendation_id uuid,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_by uuid,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_source_check;
ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_source_check CHECK (source IN ('manual','ai_analysis'));

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_status_check;
ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_status_check CHECK (status IN ('open','ready_to_charge','paid','closed','cancelled'));

-- Backfill source from recommendation_id
UPDATE public.tickets
SET source = CASE WHEN recommendation_id IS NOT NULL THEN 'ai_analysis' ELSE 'manual' END
WHERE source IS NULL OR source NOT IN ('manual','ai_analysis');

-- Mirror existing recommendation_id into ai_recommendation_id (kept as alias going forward)
UPDATE public.tickets
SET ai_recommendation_id = recommendation_id
WHERE ai_recommendation_id IS NULL AND recommendation_id IS NOT NULL;

-- One active ticket per client
DROP INDEX IF EXISTS tickets_unique_active_per_client;
CREATE UNIQUE INDEX tickets_unique_active_per_client
  ON public.tickets(client_id)
  WHERE status IN ('open','ready_to_charge');

-- =========================================================
-- 2. Ticket items: base, vat, commission, snapshots
-- =========================================================
ALTER TABLE public.ticket_items
  ADD COLUMN IF NOT EXISTS base_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_rate numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS name_snapshot text,
  ADD COLUMN IF NOT EXISTS category_snapshot text;

-- =========================================================
-- 3. Closed sales: base, vat, commissions
-- =========================================================
ALTER TABLE public.closed_sales
  ADD COLUMN IF NOT EXISTS base_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS service_commission numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_commission numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_commission numeric NOT NULL DEFAULT 0;

-- =========================================================
-- 4. Closed sale items: base, vat, commission, snapshot
-- =========================================================
ALTER TABLE public.closed_sale_items
  ADD COLUMN IF NOT EXISTS base_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_rate numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS name_snapshot text;

-- =========================================================
-- 5. Trigger: auto-fill base/vat/commission on ticket_items
-- =========================================================
CREATE OR REPLACE FUNCTION public.ticket_items_compute_financials()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_barber_rate numeric := 0;
  v_total numeric := COALESCE(NEW.line_total, 0);
  v_svc_name text;
  v_svc_cat text;
  v_prod_name text;
  v_prod_cat text;
BEGIN
  -- Snapshots
  IF NEW.kind = 'service' AND NEW.service_id IS NOT NULL THEN
    SELECT name, category INTO v_svc_name, v_svc_cat FROM public.services WHERE id = NEW.service_id;
    NEW.name_snapshot := COALESCE(NEW.name_snapshot, v_svc_name, NEW.label);
    NEW.category_snapshot := COALESCE(NEW.category_snapshot, v_svc_cat);
  ELSIF NEW.kind = 'product' AND NEW.product_id IS NOT NULL THEN
    SELECT name, category INTO v_prod_name, v_prod_cat FROM public.products WHERE id = NEW.product_id;
    NEW.name_snapshot := COALESCE(NEW.name_snapshot, v_prod_name, NEW.label);
    NEW.category_snapshot := COALESCE(NEW.category_snapshot, v_prod_cat);
  ELSE
    NEW.name_snapshot := COALESCE(NEW.name_snapshot, NEW.label);
  END IF;

  -- VAT split
  NEW.base_amount := ROUND(v_total / 1.13);
  NEW.vat_amount := v_total - NEW.base_amount;

  -- Commission rate
  IF NEW.kind = 'service' THEN
    SELECT COALESCE(b.service_commission_rate, 0)
      INTO v_barber_rate
      FROM public.tickets t
      LEFT JOIN public.barbers b ON b.id = t.barber_id
      WHERE t.id = NEW.ticket_id;
    NEW.commission_rate := COALESCE(v_barber_rate, 0);
  ELSE
    NEW.commission_rate := 0.10;
  END IF;

  NEW.commission_amount := ROUND(NEW.base_amount * NEW.commission_rate);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ticket_items_financials ON public.ticket_items;
CREATE TRIGGER trg_ticket_items_financials
  BEFORE INSERT OR UPDATE OF line_total, qty, unit_price, kind, service_id, product_id
  ON public.ticket_items
  FOR EACH ROW EXECUTE FUNCTION public.ticket_items_compute_financials();

-- =========================================================
-- 6. Backfill existing ticket_items
-- =========================================================
UPDATE public.ticket_items ti
SET
  base_amount = ROUND(COALESCE(ti.line_total,0) / 1.13),
  vat_amount = COALESCE(ti.line_total,0) - ROUND(COALESCE(ti.line_total,0) / 1.13),
  commission_rate = CASE
    WHEN ti.kind = 'product' THEN 0.10
    ELSE COALESCE((SELECT b.service_commission_rate FROM public.tickets t LEFT JOIN public.barbers b ON b.id = t.barber_id WHERE t.id = ti.ticket_id), 0)
  END,
  name_snapshot = COALESCE(ti.name_snapshot, ti.label),
  category_snapshot = COALESCE(
    ti.category_snapshot,
    CASE
      WHEN ti.kind='service' THEN (SELECT s.category FROM public.services s WHERE s.id = ti.service_id)
      WHEN ti.kind='product' THEN (SELECT p.category FROM public.products p WHERE p.id = ti.product_id)
    END
  )
WHERE TRUE;

UPDATE public.ticket_items
SET commission_amount = ROUND(base_amount * commission_rate)
WHERE TRUE;

-- =========================================================
-- 7. Backfill closed_sale_items + closed_sales
-- =========================================================
UPDATE public.closed_sale_items csi
SET
  base_amount = ROUND(COALESCE(csi.line_total,0) / 1.13),
  vat_amount = COALESCE(csi.line_total,0) - ROUND(COALESCE(csi.line_total,0) / 1.13),
  commission_rate = CASE
    WHEN csi.kind = 'product' THEN 0.10
    ELSE COALESCE((SELECT b.service_commission_rate FROM public.closed_sales cs LEFT JOIN public.barbers b ON b.id = cs.barber_id WHERE cs.id = csi.closed_sale_id), 0)
  END,
  name_snapshot = COALESCE(csi.name_snapshot, csi.label)
WHERE TRUE;

UPDATE public.closed_sale_items
SET commission_amount = ROUND(base_amount * commission_rate)
WHERE TRUE;

UPDATE public.closed_sales cs
SET
  base_amount = COALESCE((SELECT SUM(base_amount) FROM public.closed_sale_items WHERE closed_sale_id = cs.id), 0),
  vat_amount = COALESCE((SELECT SUM(vat_amount) FROM public.closed_sale_items WHERE closed_sale_id = cs.id), 0),
  service_commission = COALESCE((SELECT SUM(commission_amount) FROM public.closed_sale_items WHERE closed_sale_id = cs.id AND kind='service'), 0),
  product_commission = COALESCE((SELECT SUM(commission_amount) FROM public.closed_sale_items WHERE closed_sale_id = cs.id AND kind='product'), 0)
WHERE TRUE;

UPDATE public.closed_sales
SET total_commission = service_commission + product_commission
WHERE TRUE;

-- =========================================================
-- 8. Business day helper (America/Costa_Rica)
-- =========================================================
CREATE OR REPLACE FUNCTION public.business_day(ts timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT (ts AT TIME ZONE 'America/Costa_Rica')::date;
$$;

-- =========================================================
-- 9. Rewrite close_ticket_sale with VAT + commissions + paid_at + 'other'
-- =========================================================
CREATE OR REPLACE FUNCTION public.close_ticket_sale(p_ticket_id uuid, p_payment_method text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ticket public.tickets%ROWTYPE;
  v_sale_id uuid;
  v_now timestamptz := now();
  it record;
  v_svc numeric := 0;
  v_prod numeric := 0;
  v_base numeric := 0;
  v_vat numeric := 0;
  v_svc_comm numeric := 0;
  v_prod_comm numeric := 0;
  v_barber_rate numeric := 0;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  SELECT COALESCE(b.service_commission_rate, 0) INTO v_barber_rate
    FROM public.barbers b WHERE b.id = v_ticket.barber_id;
  v_barber_rate := COALESCE(v_barber_rate, 0);

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, closed_by, closed_at, ticket_id, rec_ids
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id, 0, 0, 0,
    0, 0, 0, 0, 0,
    p_payment_method, v_uid, v_now, v_ticket.id, '{}'::uuid[]
  ) RETURNING id INTO v_sale_id;

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_item_base numeric := ROUND(COALESCE(it.line_total,0) / 1.13);
      v_item_vat numeric := COALESCE(it.line_total,0) - v_item_base;
      v_item_rate numeric := CASE WHEN it.kind = 'service' THEN v_barber_rate ELSE 0.10 END;
      v_item_comm numeric := ROUND(v_item_base * v_item_rate);
    BEGIN
      INSERT INTO public.closed_sale_items(
        closed_sale_id, kind, label, service_id, product_id, unit_price, qty, line_total,
        base_amount, vat_amount, commission_rate, commission_amount, name_snapshot
      ) VALUES (
        v_sale_id, it.kind, it.label, it.service_id, it.product_id,
        it.unit_price, it.qty, it.line_total,
        v_item_base, v_item_vat, v_item_rate, v_item_comm,
        COALESCE(it.name_snapshot, it.label)
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc := v_svc + it.line_total;
        v_svc_comm := v_svc_comm + v_item_comm;
      ELSE
        v_prod := v_prod + it.line_total;
        v_prod_comm := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  UPDATE public.closed_sales
    SET service_total = v_svc,
        product_total = v_prod,
        total_amount = v_svc + v_prod,
        base_amount = v_base,
        vat_amount = v_vat,
        service_commission = v_svc_comm,
        product_commission = v_prod_comm,
        total_commission = v_svc_comm + v_prod_comm
    WHERE id = v_sale_id;

  UPDATE public.tickets
    SET status = 'closed',
        closed_at = v_now,
        paid_at = v_now,
        closed_by = v_uid,
        closed_sale_id = v_sale_id
    WHERE id = v_ticket.id;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'total', v_svc + v_prod,
    'base', v_base,
    'vat', v_vat,
    'commission', v_svc_comm + v_prod_comm
  );
END;
$$;
