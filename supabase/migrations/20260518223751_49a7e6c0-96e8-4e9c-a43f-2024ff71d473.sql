-- Phase 1: Pre-charge discounts on tickets
-- 1) Discount columns on tickets (state held while ticket is open)
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS discount_type text,
  ADD COLUMN IF NOT EXISTS discount_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason text,
  ADD COLUMN IF NOT EXISTS discount_authorized_by uuid,
  ADD COLUMN IF NOT EXISTS discount_affects_commission boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS discount_applied_by uuid,
  ADD COLUMN IF NOT EXISTS discount_applied_at timestamptz;

ALTER TABLE public.tickets
  DROP CONSTRAINT IF EXISTS tickets_discount_type_check;
ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_discount_type_check
  CHECK (discount_type IS NULL OR discount_type IN ('percent','fixed'));

-- 2) Snapshot discount fields on closed_sales
ALTER TABLE public.closed_sales
  ADD COLUMN IF NOT EXISTS discount_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_type text,
  ADD COLUMN IF NOT EXISTS discount_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason text,
  ADD COLUMN IF NOT EXISTS discount_authorized_by uuid,
  ADD COLUMN IF NOT EXISTS discount_affects_commission boolean NOT NULL DEFAULT true;

-- 3) Apply / clear discount RPCs (admin or reception only)
CREATE OR REPLACE FUNCTION public.apply_ticket_discount(
  p_ticket_id uuid,
  p_type text,
  p_value numeric,
  p_reason text,
  p_authorized_by uuid,
  p_affects_commission boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ticket public.tickets;
  v_amount numeric := 0;
  v_affects boolean := COALESCE(p_affects_commission, true);
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can apply discounts';
  END IF;
  IF p_type NOT IN ('percent','fixed') THEN
    RAISE EXCEPTION 'Invalid discount type';
  END IF;
  IF p_value IS NULL OR p_value <= 0 THEN
    RAISE EXCEPTION 'Discount value must be greater than zero';
  END IF;
  IF p_type = 'percent' AND p_value > 100 THEN
    RAISE EXCEPTION 'Percent discount cannot exceed 100';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A reason is required (min 3 chars)';
  END IF;
  IF p_authorized_by IS NULL OR NOT has_role(p_authorized_by,'admin') THEN
    RAISE EXCEPTION 'Discount must be authorized by an admin';
  END IF;
  -- Only admin can toggle off commission impact
  IF v_affects = false AND NOT has_role(v_uid,'admin') THEN
    RAISE EXCEPTION 'Only admin can mark a discount as non-commission-affecting';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('open','ready_to_charge','in_service') THEN
    RAISE EXCEPTION 'Ticket is locked (status=%)', v_ticket.status;
  END IF;

  IF p_type = 'percent' THEN
    v_amount := ROUND(COALESCE(v_ticket.total_amount,0) * p_value / 100.0);
  ELSE
    v_amount := LEAST(p_value, COALESCE(v_ticket.total_amount,0));
  END IF;

  UPDATE public.tickets SET
    discount_type = p_type,
    discount_value = p_value,
    discount_amount = v_amount,
    discount_reason = btrim(p_reason),
    discount_authorized_by = p_authorized_by,
    discount_affects_commission = v_affects,
    discount_applied_by = v_uid,
    discount_applied_at = now(),
    edited_at = now(),
    edited_by = v_uid
  WHERE id = p_ticket_id;

  RETURN jsonb_build_object('discount_amount', v_amount);
END $$;

CREATE OR REPLACE FUNCTION public.clear_ticket_discount(p_ticket_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  UPDATE public.tickets SET
    discount_type = NULL,
    discount_value = 0,
    discount_amount = 0,
    discount_reason = NULL,
    discount_authorized_by = NULL,
    discount_affects_commission = true,
    discount_applied_by = NULL,
    discount_applied_at = NULL,
    edited_at = now(),
    edited_by = v_uid
  WHERE id = p_ticket_id
    AND status IN ('open','ready_to_charge','in_service');
END $$;

-- 4) Update close_ticket_sale: deduct discount proportionally,
--    optionally reduce commission base, snapshot discount fields.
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
  v_disc_total numeric := 0;
  v_gross_sum numeric := 0;
  v_disc_affects boolean := true;
  v_net_total numeric := 0;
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

  IF EXISTS (SELECT 1 FROM public.closed_sales WHERE ticket_id = v_ticket.id) THEN
    RAISE EXCEPTION 'Ticket already has a closed sale (duplicate close blocked)';
  END IF;

  v_disc_total := COALESCE(v_ticket.discount_amount, 0);
  v_disc_affects := COALESCE(v_ticket.discount_affects_commission, true);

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

  SELECT COALESCE(SUM(line_total),0) INTO v_gross_sum
    FROM public.ticket_items WHERE ticket_id = v_ticket.id;
  IF v_disc_total > v_gross_sum THEN v_disc_total := v_gross_sum; END IF;

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    DECLARE
      v_gross numeric := COALESCE(it.line_total, 0);
      v_item_disc numeric := 0;
      v_item_net numeric := 0;
      v_item_base numeric := 0;
      v_item_vat numeric := 0;
      v_item_rate numeric := 0;
      v_item_comm numeric := 0;
      v_owner uuid := NULL;
      v_recommender uuid := it.recommended_by_barber_id;
      v_comm_gross numeric := 0;
    BEGIN
      IF v_gross_sum > 0 AND v_disc_total > 0 THEN
        v_item_disc := ROUND(v_disc_total * v_gross / v_gross_sum);
      END IF;
      v_item_net := GREATEST(0, v_gross - v_item_disc);

      -- Base: gross line total (net of discount) / 1.13
      v_item_base := ROUND(v_item_net / v_vat_factor);
      IF v_apply_tax THEN
        v_item_vat := v_item_net - v_item_base;
      ELSE
        v_item_vat := 0;
      END IF;

      -- Commission base: net (post-discount) when discount affects commission,
      -- otherwise based on gross (business absorbs discount).
      IF v_disc_affects THEN
        v_comm_gross := v_item_net;
      ELSE
        v_comm_gross := v_gross;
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
        v_item_comm := ROUND(ROUND(v_comm_gross / v_vat_factor) * v_item_rate);
      ELSE
        v_item_comm := 0;
        v_item_rate := 0;
      END IF;

      v_items := v_items || jsonb_build_object(
        'kind', it.kind, 'label', it.label,
        'service_id', it.service_id, 'product_id', it.product_id,
        'unit_price', it.unit_price, 'qty', it.qty,
        'line_total', v_item_net,
        'base_amount', v_item_base, 'vat_amount', v_item_vat,
        'commission_rate', v_item_rate, 'commission_amount', v_item_comm,
        'name_snapshot', COALESCE(it.name_snapshot, it.label),
        'recommended_by_barber_id', v_recommender,
        'commission_owner_barber_id', v_owner
      );

      v_base := v_base + v_item_base;
      v_vat := v_vat + v_item_vat;

      IF it.kind = 'service' THEN
        v_svc_gross := v_svc_gross + v_item_net;
        v_svc_comm  := v_svc_comm + v_item_comm;
      ELSE
        v_prod_gross := v_prod_gross + v_item_net;
        v_prod_comm  := v_prod_comm + v_item_comm;
        IF it.product_id IS NOT NULL THEN
          UPDATE public.products
            SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
            WHERE id = it.product_id;
        END IF;
      END IF;
    END;
  END LOOP;

  v_net_total := v_svc_gross + v_prod_gross;

  -- Validate split sum vs effective (post-discount, post-IVA-removal) total
  IF jsonb_array_length(v_splits) > 0 THEN
    DECLARE v_target numeric := CASE WHEN v_apply_tax THEN v_net_total ELSE ROUND(v_net_total / v_vat_factor) END;
    BEGIN
      IF ABS(v_split_sum - v_target) > 1 THEN
        RAISE EXCEPTION 'Split sum (%) does not match expected total (%)', v_split_sum, v_target;
      END IF;
    END;
  END IF;

  v_total_gross := v_net_total;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, ticket_id, rec_ids, payment_splits,
    discount_amount, discount_type, discount_value, discount_reason,
    discount_authorized_by, discount_affects_commission
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc_gross, v_prod_gross, v_total_gross,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    v_effective_method, v_apply_tax, v_uid, v_now, v_ticket.id, '{}'::uuid[], v_splits,
    v_disc_total, v_ticket.discount_type, COALESCE(v_ticket.discount_value,0),
    v_ticket.discount_reason, v_ticket.discount_authorized_by, v_disc_affects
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
    'discount', v_disc_total,
    'total', v_total_gross
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.apply_ticket_discount(uuid, text, numeric, text, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_ticket_discount(uuid) TO authenticated;