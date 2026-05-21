
-- =====================================================
-- GIFT CARDS feature
-- =====================================================

-- 1. gift_cards table
CREATE TABLE public.gift_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  type text NOT NULL CHECK (type IN ('amount','services')),
  initial_amount numeric NOT NULL DEFAULT 0,
  remaining_amount numeric NOT NULL DEFAULT 0,
  services_json jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','redeemed','expired','cancelled')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '3 months'),
  sold_at timestamptz NOT NULL DEFAULT now(),
  sold_by uuid NOT NULL,
  sold_payment_method text NOT NULL CHECK (sold_payment_method IN ('cash','sinpe','card','invoice','other')),
  sold_closed_sale_id uuid,
  sold_to_client_id uuid,
  notes text,
  redeemed_at timestamptz,
  redeemed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_gift_cards_code ON public.gift_cards(code);
CREATE INDEX idx_gift_cards_status ON public.gift_cards(status);
CREATE INDEX idx_gift_cards_expires_at ON public.gift_cards(expires_at);

ALTER TABLE public.gift_cards ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Gift cards: admin/reception manage"
ON public.gift_cards FOR ALL
USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist'))
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist'));

CREATE POLICY "Gift cards: staff view"
ON public.gift_cards FOR SELECT
USING (is_staff(auth.uid()));

-- Auto-generate human-friendly code GC-XXXXXX
CREATE OR REPLACE FUNCTION public.generate_gift_card_code()
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i int;
  v_exists boolean;
BEGIN
  LOOP
    v_code := 'GC-';
    FOR v_i IN 1..6 LOOP
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    END LOOP;
    SELECT EXISTS(SELECT 1 FROM public.gift_cards WHERE code = v_code) INTO v_exists;
    EXIT WHEN NOT v_exists;
  END LOOP;
  RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_gift_card_code_default()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.code IS NULL OR NEW.code = '' THEN
    NEW.code := public.generate_gift_card_code();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_set_gift_card_code
BEFORE INSERT ON public.gift_cards
FOR EACH ROW EXECUTE FUNCTION public.set_gift_card_code_default();

-- 2. gift_card_redemptions (audit + partial redemption history)
CREATE TABLE public.gift_card_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_card_id uuid NOT NULL REFERENCES public.gift_cards(id) ON DELETE CASCADE,
  ticket_id uuid,
  closed_sale_id uuid REFERENCES public.closed_sales(id) ON DELETE SET NULL,
  amount_redeemed numeric NOT NULL DEFAULT 0,
  services_redeemed jsonb,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  redeemed_by uuid NOT NULL
);

CREATE INDEX idx_gc_redemptions_card ON public.gift_card_redemptions(gift_card_id);
CREATE INDEX idx_gc_redemptions_sale ON public.gift_card_redemptions(closed_sale_id);

ALTER TABLE public.gift_card_redemptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "GC redemptions: admin/reception manage"
ON public.gift_card_redemptions FOR ALL
USING (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist'))
WITH CHECK (has_role(auth.uid(),'admin') OR has_role(auth.uid(),'receptionist'));

CREATE POLICY "GC redemptions: staff view"
ON public.gift_card_redemptions FOR SELECT
USING (is_staff(auth.uid()));

-- 3. Link columns on tickets / closed_sales
ALTER TABLE public.tickets
  ADD COLUMN gift_card_id uuid REFERENCES public.gift_cards(id) ON DELETE SET NULL,
  ADD COLUMN gift_card_amount_applied numeric NOT NULL DEFAULT 0;

ALTER TABLE public.closed_sales
  ADD COLUMN gift_card_id uuid REFERENCES public.gift_cards(id) ON DELETE SET NULL,
  ADD COLUMN is_gift_card_sale boolean NOT NULL DEFAULT false,
  ADD COLUMN gift_card_redeemed_amount numeric NOT NULL DEFAULT 0;

-- 4. Extend payment_method check on closed_sales to allow 'gift_card'
ALTER TABLE public.closed_sales DROP CONSTRAINT closed_sales_payment_method_check;
ALTER TABLE public.closed_sales
  ADD CONSTRAINT closed_sales_payment_method_check
  CHECK (payment_method = ANY (ARRAY['cash','sinpe','card','invoice','other','mixed','gift_card']));

-- 5. Update splits payment-method validation in close_ticket_sale (4-arg overload)
-- We patch only the validation section; full function body re-created.
CREATE OR REPLACE FUNCTION public.close_ticket_sale(
  p_ticket_id uuid,
  p_payment_method text,
  p_remove_iva boolean DEFAULT false,
  p_payment_splits jsonb DEFAULT NULL::jsonb
) RETURNS jsonb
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
  v_gc public.gift_cards;
  v_gc_split numeric := 0;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;

  IF jsonb_array_length(v_splits) > 0 THEN
    FOR s IN SELECT (e->>'method')::text AS method, (e->>'amount')::numeric AS amount
             FROM jsonb_array_elements(v_splits) e
    LOOP
      IF s.method NOT IN ('cash','sinpe','card','invoice','other','gift_card') THEN
        RAISE EXCEPTION 'Invalid split payment method: %', s.method;
      END IF;
      IF s.amount IS NULL OR s.amount < 0 THEN
        RAISE EXCEPTION 'Invalid split amount';
      END IF;
      v_split_sum := v_split_sum + s.amount;
      IF s.method = 'gift_card' THEN
        v_gc_split := v_gc_split + s.amount;
      END IF;
    END LOOP;
    v_effective_method := 'mixed';
  ELSIF p_payment_method NOT IN ('cash','sinpe','card','invoice','other','gift_card') THEN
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

  SELECT count(*) INTO v_missing_count
    FROM public.ticket_items ti
   WHERE ti.ticket_id = v_ticket.id
     AND ti.kind = 'service'
     AND COALESCE(ti.commission_owner_barber_id, CASE WHEN v_ticket_barber_is_real THEN v_ticket.barber_id END) IS NULL;
  IF v_missing_count > 0 THEN
    RAISE EXCEPTION 'Todos los servicios deben tener un barbero asignado';
  END IF;

  -- Gift card validation (if attached)
  IF v_ticket.gift_card_id IS NOT NULL THEN
    SELECT * INTO v_gc FROM public.gift_cards WHERE id = v_ticket.gift_card_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Gift card no encontrada'; END IF;
    IF v_gc.status <> 'active' THEN RAISE EXCEPTION 'Gift card no está activa'; END IF;
    IF v_gc.expires_at < now() THEN
      UPDATE public.gift_cards SET status = 'expired' WHERE id = v_gc.id;
      RAISE EXCEPTION 'Gift card expirada';
    END IF;
    IF v_gc.type = 'amount' AND v_gc_split > v_gc.remaining_amount + 0.01 THEN
      RAISE EXCEPTION 'Saldo de gift card insuficiente (disponible: %)', v_gc.remaining_amount;
    END IF;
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
      v_barber_rate numeric := 0;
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
        v_owner := COALESCE(it.commission_owner_barber_id,
                            CASE WHEN v_ticket_barber_is_real THEN v_ticket.barber_id END);
        IF v_owner IS NOT NULL THEN
          v_item_rate := COALESCE(it.commission_rate, 0);
          IF v_item_rate = 0 THEN
            SELECT COALESCE(service_commission_rate,0) INTO v_barber_rate
              FROM public.barbers WHERE id = v_owner;
            v_item_rate := COALESCE(v_barber_rate, 0);
          END IF;
        END IF;
      ELSE
        IF v_recommender IS NOT NULL AND public.has_role(v_recommender,'barber'::app_role) THEN
          v_owner := v_recommender;
          v_item_rate := 0.10;
        END IF;
      END IF;

      IF v_owner IS NOT NULL THEN
        v_item_comm := ROUND(COALESCE(v_comm_gross,0) * v_item_rate / v_vat_factor);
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
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, ticket_id, rec_ids,
    payment_splits,
    discount_amount, discount_type, discount_value, discount_reason, discount_authorized_by,
    discount_affects_commission,
    gift_card_id, gift_card_redeemed_amount
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id,
    v_svc_gross, v_prod_gross, v_total_gross,
    v_base, v_vat, v_svc_comm, v_prod_comm, v_svc_comm + v_prod_comm,
    v_effective_method, v_apply_tax, v_uid, v_now, v_ticket.id, '{}',
    v_splits,
    v_disc_total, v_ticket.discount_type, COALESCE(v_ticket.discount_value,0),
    v_ticket.discount_reason, v_ticket.discount_authorized_by, v_disc_affects,
    v_ticket.gift_card_id, v_gc_split
  ) RETURNING id INTO v_sale_id;

  INSERT INTO public.closed_sale_items(
    closed_sale_id, kind, service_id, product_id, label, qty, unit_price, line_total,
    base_amount, vat_amount, commission_rate, commission_amount,
    name_snapshot, recommended_by_barber_id, commission_owner_barber_id
  )
  SELECT v_sale_id, (e->>'kind'), NULLIF(e->>'service_id','')::uuid, NULLIF(e->>'product_id','')::uuid,
         e->>'label', (e->>'qty')::int, (e->>'unit_price')::numeric, (e->>'line_total')::numeric,
         (e->>'base_amount')::numeric, (e->>'vat_amount')::numeric,
         (e->>'commission_rate')::numeric, (e->>'commission_amount')::numeric,
         e->>'name_snapshot', NULLIF(e->>'recommended_by_barber_id','')::uuid,
         NULLIF(e->>'commission_owner_barber_id','')::uuid
  FROM jsonb_array_elements(v_items) e;

  UPDATE public.tickets
     SET status = 'closed', closed_at = v_now, closed_by = v_uid, closed_sale_id = v_sale_id
   WHERE id = v_ticket.id;

  -- Gift card redemption side-effects
  IF v_ticket.gift_card_id IS NOT NULL AND v_gc_split > 0 THEN
    INSERT INTO public.gift_card_redemptions(
      gift_card_id, ticket_id, closed_sale_id, amount_redeemed, redeemed_by
    ) VALUES (v_ticket.gift_card_id, v_ticket.id, v_sale_id, v_gc_split, v_uid);

    UPDATE public.gift_cards
       SET remaining_amount = GREATEST(0, remaining_amount - v_gc_split),
           redeemed_at = COALESCE(redeemed_at, v_now),
           redeemed_by = COALESCE(redeemed_by, v_uid),
           status = CASE
             WHEN GREATEST(0, remaining_amount - v_gc_split) <= 0 THEN 'redeemed'
             ELSE status
           END
     WHERE id = v_ticket.gift_card_id;
  END IF;

  RETURN jsonb_build_object('closed_sale_id', v_sale_id, 'total', v_total_gross);
END;
$function$;

-- 6. RPC: sell_gift_card
CREATE OR REPLACE FUNCTION public.sell_gift_card(
  p_type text,
  p_amount numeric,
  p_services jsonb,
  p_expires_at timestamptz,
  p_payment_method text,
  p_client_id uuid,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_amount numeric;
  v_card_id uuid;
  v_sale_id uuid;
  v_code text;
  v_exp timestamptz := COALESCE(p_expires_at, v_now + interval '3 months');
  v_client uuid := p_client_id;
  v_anon_client uuid;
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF p_type NOT IN ('amount','services') THEN RAISE EXCEPTION 'Invalid type'; END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card','invoice','other') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;
  IF p_type = 'amount' THEN
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Monto inválido'; END IF;
    v_amount := p_amount;
  ELSE
    IF p_services IS NULL OR jsonb_array_length(p_services) = 0 THEN
      RAISE EXCEPTION 'Selecciona al menos un servicio';
    END IF;
    -- Sum service prices as the monetary value of the card
    SELECT COALESCE(SUM((e->>'price')::numeric * COALESCE((e->>'qty')::int,1)),0)
      INTO v_amount
      FROM jsonb_array_elements(p_services) e;
    IF v_amount <= 0 THEN RAISE EXCEPTION 'Servicios sin precio válido'; END IF;
  END IF;

  -- Need a client to satisfy closed_sales FK. If none provided, find/create a generic walk-in client.
  IF v_client IS NULL THEN
    SELECT id INTO v_anon_client FROM public.clients WHERE full_name = 'Gift Card — Cliente anónimo' LIMIT 1;
    IF v_anon_client IS NULL THEN
      INSERT INTO public.clients(full_name, created_by) VALUES ('Gift Card — Cliente anónimo', v_uid)
      RETURNING id INTO v_anon_client;
    END IF;
    v_client := v_anon_client;
  END IF;

  INSERT INTO public.gift_cards(
    code, type, initial_amount, remaining_amount, services_json,
    expires_at, sold_by, sold_payment_method, sold_to_client_id, notes
  ) VALUES (
    NULL, p_type, v_amount, v_amount,
    CASE WHEN p_type='services' THEN p_services ELSE NULL END,
    v_exp, v_uid, p_payment_method, p_client_id, p_notes
  ) RETURNING id, code INTO v_card_id, v_code;

  -- Record the sale as revenue (no barber, no commission)
  INSERT INTO public.closed_sales(
    client_id, barber_id, service_total, product_total, total_amount,
    base_amount, vat_amount, service_commission, product_commission, total_commission,
    payment_method, apply_tax, closed_by, closed_at, rec_ids,
    payment_splits, gift_card_id, is_gift_card_sale
  ) VALUES (
    v_client, NULL, 0, 0, v_amount,
    v_amount, 0, 0, 0, 0,
    p_payment_method, false, v_uid, v_now, '{}',
    jsonb_build_array(jsonb_build_object('method', p_payment_method, 'amount', v_amount)),
    v_card_id, true
  ) RETURNING id INTO v_sale_id;

  UPDATE public.gift_cards SET sold_closed_sale_id = v_sale_id WHERE id = v_card_id;

  RETURN jsonb_build_object('gift_card_id', v_card_id, 'code', v_code, 'closed_sale_id', v_sale_id, 'amount', v_amount);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sell_gift_card(text,numeric,jsonb,timestamptz,text,uuid,text) TO authenticated;
