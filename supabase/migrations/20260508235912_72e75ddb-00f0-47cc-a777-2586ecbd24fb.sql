
-- 1) Always compute commission base as gross / 1.13, regardless of apply_tax.
--    apply_tax is preserved as accounting metadata only.

CREATE OR REPLACE FUNCTION public.close_ticket_sale(
  p_ticket_id uuid,
  p_payment_method text,
  p_remove_iva boolean DEFAULT false,
  p_payment_splits jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ticket public.tickets;
  v_sale_id uuid;
  v_now timestamptz := now();
  it record;
  v_svc_gross numeric := 0;
  v_prod_gross numeric := 0;
  v_base numeric := 0;
  v_vat numeric := 0;
  v_svc_comm numeric := 0;
  v_prod_comm numeric := 0;
  v_barber_rate numeric := 0;
  v_items jsonb := '[]'::jsonb;
  v_vat_factor numeric := 1.13;
  v_total_gross numeric := 0;
  v_ticket_barber_is_real boolean := false;
  v_apply_tax boolean := NOT COALESCE(p_remove_iva, false);
  v_splits jsonb := COALESCE(p_payment_splits, '[]'::jsonb);
  v_split_sum numeric := 0;
  v_effective_method text := p_payment_method;
  s record;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;

  IF jsonb_array_length(v_splits) > 0 THEN
    FOR s IN SELECT (e->>'method')::text AS method, (e->>'amount')::numeric AS amount
             FROM jsonb_array_elements(v_splits) e
    LOOP
      IF s.method NOT IN ('cash','sinpe','card','invoice','other') THEN
        RAISE EXCEPTION 'Invalid split payment method: %', s.method;
      END IF;
      IF s.amount IS NULL OR s.amount < 0 THEN
        RAISE EXCEPTION 'Invalid split amount';
      END IF;
      v_split_sum := v_split_sum + s.amount;
    END LOOP;
    v_effective_method := 'mixed';
  ELSIF p_payment_method NOT IN ('cash','sinpe','card','invoice','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  -- Idempotency guard: prevent duplicate commission accumulation if the same
  -- ticket somehow re-enters this RPC (mixed payment retries, edited tickets,
  -- reopened/re-paid). One ticket -> one closed_sale.
  IF EXISTS (SELECT 1 FROM public.closed_sales WHERE ticket_id = v_ticket.id) THEN
    RAISE EXCEPTION 'Ticket already has a closed sale (duplicate close blocked)';
  END IF;

  v_ticket_barber_is_real :=
    v_ticket.barber_id IS NOT NULL
    AND public.has_role(v_ticket.barber_id, 'barber'::app_role);

  IF v_ticket_barber_is_real THEN
    SELECT COALESCE(b.service_commission_rate, 0)
    INTO v_barber_rate
    FROM public.barbers b
    WHERE b.id = v_ticket.barber_id;
  END IF;
  v_barber_rate := COALESCE(v_barber_rate, 0);

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_gross numeric := COALESCE(it.line_total, 0);
      v_item_base numeric := 0;
      v_item_vat numeric := 0;
      v_item_rate numeric := 0;
      v_item_comm numeric := 0;
      v_owner uuid := NULL;
      v_recommender uuid := it.recommended_by_barber_id;
    BEGIN
      -- ALWAYS derive commission base from gross / 1.13.
      -- apply_tax only affects whether IVA is reported separately for accounting.
      v_item_base := ROUND(v_gross / v_vat_factor);
      IF v_apply_tax THEN
        v_item_vat := v_gross - v_item_base;
      ELSE
        v_item_vat := 0;
      END IF;

      IF it.kind = 'service' THEN
        IF v_ticket_barber_is_real THEN
          v_owner := v_ticket.barber_id;
          v_item_rate := v_barber_rate;
        END IF;
      ELSE
        IF v_recommender IS NOT NULL
           AND public.has_role(v_recommender, 'barber'::app_role) THEN
          v_owner := v_recommender;
          v_item_rate := 0.10;
        ELSIF v_ticket_barber_is_real THEN
          v_owner := v_ticket.barber_id;
          v_item_rate := 0.10;
        END IF;
      END IF;

      IF v_owner IS NOT NULL THEN
        v_item_comm := ROUND(v_item_base * v_item_rate);
      ELSE
        v_item_comm := 0;
        v_item_rate := 0;
      END IF;

      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty,
        'line_total', v_gross,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label),
        'recommended_by_barber_id', v_recommender,
        'commission_owner_barber_id', v_owner
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc_gross := v_svc_gross + v_gross;
        v_svc_comm  := v_svc_comm + v_item_comm;
      ELSE
        v_prod_gross := v_prod_gross + v_gross;
        v_prod_comm  := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  v_total_gross := v_svc_gross + v_prod_gross;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, ticket_id, rec_ids, payment_splits
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc_gross, v_prod_gross, v_total_gross,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    v_effective_method, v_apply_tax, v_uid, v_now, v_ticket.id, '{}'::uuid[], v_splits
  ) RETURNING id INTO v_sale_id;

  INSERT INTO public.closed_sale_items(
    closed_sale_id, kind, label, service_id, product_id, unit_price, qty, line_total,
    base_amount, vat_amount, commission_rate, commission_amount, name_snapshot,
    recommended_by_barber_id, commission_owner_barber_id
  )
  SELECT
    v_sale_id,
    (e->>'kind')::text,
    (e->>'label')::text,
    NULLIF(e->>'service_id','')::uuid,
    NULLIF(e->>'product_id','')::uuid,
    (e->>'unit_price')::numeric,
    (e->>'qty')::int,
    (e->>'line_total')::numeric,
    (e->>'base_amount')::numeric,
    (e->>'vat_amount')::numeric,
    (e->>'commission_rate')::numeric,
    (e->>'commission_amount')::numeric,
    (e->>'name_snapshot')::text,
    NULLIF(e->>'recommended_by_barber_id','')::uuid,
    NULLIF(e->>'commission_owner_barber_id','')::uuid
  FROM jsonb_array_elements(v_items) e;

  UPDATE public.tickets
     SET status = 'paid', paid_at = v_now, updated_at = v_now
   WHERE id = v_ticket.id;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'apply_tax', v_apply_tax,
    'subtotal', v_base,
    'vat', v_vat,
    'total', v_total_gross
  );
END;
$function$;


-- 2) Backfill existing closed_sale_items where commission was computed on gross
--    instead of gross/1.13 (apply_tax=false historical rows).

WITH recomputed AS (
  SELECT
    csi.id,
    ROUND(csi.line_total / 1.13)::numeric AS new_base,
    (csi.line_total - ROUND(csi.line_total / 1.13))::numeric AS new_vat_if_taxed,
    cs.apply_tax,
    csi.commission_rate,
    csi.commission_owner_barber_id
  FROM public.closed_sale_items csi
  JOIN public.closed_sales cs ON cs.id = csi.closed_sale_id
)
UPDATE public.closed_sale_items csi
SET
  base_amount = r.new_base,
  vat_amount = CASE WHEN r.apply_tax THEN r.new_vat_if_taxed ELSE 0 END,
  commission_amount = CASE
    WHEN r.commission_owner_barber_id IS NOT NULL
      THEN ROUND(r.new_base * r.commission_rate)
    ELSE 0
  END
FROM recomputed r
WHERE r.id = csi.id;

-- 3) Re-aggregate closed_sales totals from corrected items.
UPDATE public.closed_sales cs
SET
  base_amount = agg.base_total,
  vat_amount = agg.vat_total,
  service_commission = agg.svc_comm,
  product_commission = agg.prod_comm,
  total_commission = agg.svc_comm + agg.prod_comm
FROM (
  SELECT
    closed_sale_id,
    COALESCE(SUM(base_amount),0) AS base_total,
    COALESCE(SUM(vat_amount),0) AS vat_total,
    COALESCE(SUM(CASE WHEN kind='service' THEN commission_amount ELSE 0 END),0) AS svc_comm,
    COALESCE(SUM(CASE WHEN kind='product' THEN commission_amount ELSE 0 END),0) AS prod_comm
  FROM public.closed_sale_items
  GROUP BY closed_sale_id
) agg
WHERE agg.closed_sale_id = cs.id;
