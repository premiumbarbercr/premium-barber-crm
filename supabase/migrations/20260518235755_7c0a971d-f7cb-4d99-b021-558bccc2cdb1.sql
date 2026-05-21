-- 1) RPC to set per-item commission owner barber (pre-payment only)
CREATE OR REPLACE FUNCTION public.set_ticket_item_barber(
  p_item_id uuid,
  p_barber_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item public.ticket_items;
  v_ticket public.tickets;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT * INTO v_item FROM public.ticket_items WHERE id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found'; END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = v_item.ticket_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;

  IF v_ticket.status NOT IN ('open','ready_to_charge') THEN
    RAISE EXCEPTION 'Ticket is locked (status=%)', v_ticket.status;
  END IF;

  IF NOT (
    has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')
    OR (has_role(v_uid,'barber') AND v_ticket.barber_id = v_uid)
  ) THEN
    RAISE EXCEPTION 'Forbidden: cannot edit this ticket';
  END IF;

  IF p_barber_id IS NOT NULL AND NOT has_role(p_barber_id, 'barber'::app_role) THEN
    RAISE EXCEPTION 'Selected user is not a barber';
  END IF;

  UPDATE public.ticket_items
     SET commission_owner_barber_id = p_barber_id
   WHERE id = p_item_id;

  UPDATE public.tickets
     SET edited_at = now(), edited_by = v_uid, updated_at = now()
   WHERE id = v_item.ticket_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_ticket_item_barber(uuid, uuid) TO authenticated;

-- 2) Update close_ticket_sale to honor per-item barber + validate every service has a barber
CREATE OR REPLACE FUNCTION public.close_ticket_sale(
  p_ticket_id uuid,
  p_payment_method text,
  p_remove_iva boolean DEFAULT false,
  p_payment_splits jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  v_missing_count int := 0;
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

  v_ticket_barber_is_real :=
    v_ticket.barber_id IS NOT NULL
    AND public.has_role(v_ticket.barber_id, 'barber'::app_role);

  -- Validate: every service must have an assigned barber (item-level or fallback to ticket barber)
  SELECT count(*) INTO v_missing_count
    FROM public.ticket_items ti
   WHERE ti.ticket_id = v_ticket.id
     AND ti.kind = 'service'
     AND COALESCE(ti.commission_owner_barber_id, CASE WHEN v_ticket_barber_is_real THEN v_ticket.barber_id END) IS NULL;
  IF v_missing_count > 0 THEN
    RAISE EXCEPTION 'Todos los servicios deben tener un barbero asignado';
  END IF;

  v_disc_total := COALESCE(v_ticket.discount_amount, 0);
  v_disc_affects := COALESCE(v_ticket.discount_affects_commission, true);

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

      v_item_base := ROUND(v_item_net / v_vat_factor);
      IF v_apply_tax THEN
        v_item_vat := v_item_net - v_item_base;
      ELSE
        v_item_vat := 0;
      END IF;

      IF v_disc_affects THEN
        v_comm_gross := v_item_net;
      ELSE
        v_comm_gross := v_gross;
      END IF;

      IF it.kind = 'service' THEN
        -- Per-item barber takes precedence; fall back to ticket barber.
        v_owner := COALESCE(it.commission_owner_barber_id,
                            CASE WHEN v_ticket_barber_is_real THEN v_ticket.barber_id END);
        IF v_owner IS NOT NULL AND public.has_role(v_owner, 'barber'::app_role) THEN
          SELECT COALESCE(b.service_commission_rate, 0)
            INTO v_item_rate
            FROM public.barbers b
           WHERE b.id = v_owner;
        ELSE
          v_owner := NULL;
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
        v_item_comm := ROUND(ROUND(v_comm_gross / v_vat_factor) * COALESCE(v_item_rate,0));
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

  v_total_gross := v_svc_gross + v_prod_gross;

  INSERT INTO public.closed_sales(
    id, ticket_id, client_id, barber_id, visit_id, payment_method, payment_splits,
    apply_tax, total_amount, service_total, product_total, base_amount, vat_amount,
    service_commission, product_commission, total_commission,
    discount_amount, discount_type, discount_value, discount_reason,
    discount_authorized_by, discount_affects_commission,
    closed_at, closed_by, rec_ids
  ) VALUES (
    gen_random_uuid(), v_ticket.id, v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_effective_method, v_splits, v_apply_tax,
    v_total_gross, v_svc_gross, v_prod_gross, v_base, v_vat,
    v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    v_disc_total, v_ticket.discount_type, COALESCE(v_ticket.discount_value,0), v_ticket.discount_reason,
    v_ticket.discount_authorized_by, v_disc_affects,
    v_now, v_uid, '{}'::uuid[]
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
$$;