-- =========================================================
-- Tickets (real POS flow) — coexists with sales_recommendations
-- =========================================================

CREATE TABLE IF NOT EXISTS public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL,
  barber_id uuid,
  visit_id uuid,
  recommendation_id uuid,
  status text NOT NULL DEFAULT 'open',
  notes text,
  service_total numeric NOT NULL DEFAULT 0,
  product_total numeric NOT NULL DEFAULT 0,
  total_amount numeric NOT NULL DEFAULT 0,
  closed_sale_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  closed_at timestamptz,
  CONSTRAINT tickets_status_check CHECK (status IN ('open','ready_to_charge','closed','cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_tickets_client ON public.tickets(client_id);
CREATE INDEX IF NOT EXISTS idx_tickets_barber ON public.tickets(barber_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON public.tickets(status);

-- Only one active ticket per client (open or ready_to_charge)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_ticket_per_client
  ON public.tickets(client_id)
  WHERE status IN ('open','ready_to_charge');

-- Items
CREATE TABLE IF NOT EXISTS public.ticket_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  kind text NOT NULL,
  service_id uuid,
  product_id uuid,
  label text NOT NULL,
  qty integer NOT NULL DEFAULT 1,
  unit_price numeric NOT NULL DEFAULT 0,
  line_total numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ticket_items_kind_check CHECK (kind IN ('service','product')),
  CONSTRAINT ticket_items_qty_check CHECK (qty > 0)
);

CREATE INDEX IF NOT EXISTS idx_ticket_items_ticket ON public.ticket_items(ticket_id);

-- Link closed_sales back to a ticket (nullable, since old flow doesn't use it)
ALTER TABLE public.closed_sales
  ADD COLUMN IF NOT EXISTS ticket_id uuid;

-- Recompute ticket totals trigger
CREATE OR REPLACE FUNCTION public.recompute_ticket_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ticket uuid := COALESCE(NEW.ticket_id, OLD.ticket_id);
  v_svc numeric := 0;
  v_prod numeric := 0;
BEGIN
  SELECT COALESCE(SUM(line_total) FILTER (WHERE kind='service'),0),
         COALESCE(SUM(line_total) FILTER (WHERE kind='product'),0)
    INTO v_svc, v_prod
    FROM public.ticket_items
    WHERE ticket_id = v_ticket;

  UPDATE public.tickets
    SET service_total = v_svc,
        product_total = v_prod,
        total_amount = v_svc + v_prod,
        updated_at = now()
    WHERE id = v_ticket;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ticket_items_recompute ON public.ticket_items;
CREATE TRIGGER trg_ticket_items_recompute
AFTER INSERT OR UPDATE OR DELETE ON public.ticket_items
FOR EACH ROW EXECUTE FUNCTION public.recompute_ticket_totals();

-- Updated_at trigger on tickets
CREATE OR REPLACE FUNCTION public.tickets_set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

DROP TRIGGER IF EXISTS trg_tickets_updated_at ON public.tickets;
CREATE TRIGGER trg_tickets_updated_at
BEFORE UPDATE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.tickets_set_updated_at();

-- =========================================================
-- RLS
-- =========================================================
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_items ENABLE ROW LEVEL SECURITY;

-- Tickets: SELECT
DROP POLICY IF EXISTS "Tickets: admin/reception see all, barber sees own" ON public.tickets;
CREATE POLICY "Tickets: admin/reception see all, barber sees own"
ON public.tickets FOR SELECT TO authenticated
USING (
  has_role(auth.uid(),'admin')
  OR has_role(auth.uid(),'receptionist')
  OR (has_role(auth.uid(),'barber') AND barber_id = auth.uid())
);

-- Tickets: INSERT (barber/admin)
DROP POLICY IF EXISTS "Tickets: barber/admin create" ON public.tickets;
CREATE POLICY "Tickets: barber/admin create"
ON public.tickets FOR INSERT TO authenticated
WITH CHECK (
  has_role(auth.uid(),'admin')
  OR (has_role(auth.uid(),'barber') AND barber_id = auth.uid())
);

-- Tickets: UPDATE (owner barber, reception, admin)
DROP POLICY IF EXISTS "Tickets: owner/reception/admin update" ON public.tickets;
CREATE POLICY "Tickets: owner/reception/admin update"
ON public.tickets FOR UPDATE TO authenticated
USING (
  has_role(auth.uid(),'admin')
  OR has_role(auth.uid(),'receptionist')
  OR (has_role(auth.uid(),'barber') AND barber_id = auth.uid())
)
WITH CHECK (
  has_role(auth.uid(),'admin')
  OR has_role(auth.uid(),'receptionist')
  OR (has_role(auth.uid(),'barber') AND barber_id = auth.uid())
);

-- Tickets: DELETE admin only
DROP POLICY IF EXISTS "Tickets: admin delete" ON public.tickets;
CREATE POLICY "Tickets: admin delete"
ON public.tickets FOR DELETE TO authenticated
USING (has_role(auth.uid(),'admin'));

-- Ticket items: visible if parent ticket visible
DROP POLICY IF EXISTS "Ticket items: visible if parent visible" ON public.ticket_items;
CREATE POLICY "Ticket items: visible if parent visible"
ON public.ticket_items FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND (
        has_role(auth.uid(),'admin')
        OR has_role(auth.uid(),'receptionist')
        OR (has_role(auth.uid(),'barber') AND t.barber_id = auth.uid())
      )
  )
);

-- Ticket items: write if parent ticket open and writer can update parent
DROP POLICY IF EXISTS "Ticket items: write on open ticket" ON public.ticket_items;
CREATE POLICY "Ticket items: write on open ticket"
ON public.ticket_items FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status = 'open'
      AND (
        has_role(auth.uid(),'admin')
        OR (has_role(auth.uid(),'barber') AND t.barber_id = auth.uid())
      )
  )
);

DROP POLICY IF EXISTS "Ticket items: update on open ticket" ON public.ticket_items;
CREATE POLICY "Ticket items: update on open ticket"
ON public.ticket_items FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status = 'open'
      AND (
        has_role(auth.uid(),'admin')
        OR (has_role(auth.uid(),'barber') AND t.barber_id = auth.uid())
      )
  )
)
WITH CHECK (true);

DROP POLICY IF EXISTS "Ticket items: delete on open ticket" ON public.ticket_items;
CREATE POLICY "Ticket items: delete on open ticket"
ON public.ticket_items FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.tickets t
    WHERE t.id = ticket_items.ticket_id
      AND t.status = 'open'
      AND (
        has_role(auth.uid(),'admin')
        OR (has_role(auth.uid(),'barber') AND t.barber_id = auth.uid())
      )
  )
);

-- =========================================================
-- close_ticket_sale RPC
-- =========================================================
CREATE OR REPLACE FUNCTION public.close_ticket_sale(
  p_ticket_id uuid,
  p_payment_method text
)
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
BEGIN
  IF v_uid IS NULL OR NOT (has_role(v_uid,'admin') OR has_role(v_uid,'receptionist')) THEN
    RAISE EXCEPTION 'Forbidden: only reception/admin can close tickets';
  END IF;
  IF p_payment_method NOT IN ('cash','sinpe','card') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  SELECT * INTO v_ticket FROM public.tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_ticket.status NOT IN ('ready_to_charge','open') THEN
    RAISE EXCEPTION 'Ticket is not chargeable (status=%)', v_ticket.status;
  END IF;

  INSERT INTO public.closed_sales(
    client_id, barber_id, visit_id, service_total, product_total, total_amount,
    payment_method, closed_by, closed_at, ticket_id, rec_ids
  ) VALUES (
    v_ticket.client_id, v_ticket.barber_id, v_ticket.visit_id, 0, 0, 0,
    p_payment_method, v_uid, v_now, v_ticket.id, '{}'::uuid[]
  ) RETURNING id INTO v_sale_id;

  FOR it IN SELECT * FROM public.ticket_items WHERE ticket_id = v_ticket.id LOOP
    INSERT INTO public.closed_sale_items(
      closed_sale_id, kind, label, service_id, product_id, unit_price, qty, line_total
    ) VALUES (
      v_sale_id, it.kind, it.label, it.service_id, it.product_id,
      it.unit_price, it.qty, it.line_total
    );
    IF it.kind = 'service' THEN
      v_svc := v_svc + it.line_total;
    ELSE
      v_prod := v_prod + it.line_total;
      IF it.product_id IS NOT NULL THEN
        UPDATE public.products
          SET stock_qty = GREATEST(0, COALESCE(stock_qty,0) - it.qty)
          WHERE id = it.product_id;
      END IF;
    END IF;
  END LOOP;

  UPDATE public.closed_sales
    SET service_total = v_svc, product_total = v_prod, total_amount = v_svc + v_prod
    WHERE id = v_sale_id;

  UPDATE public.tickets
    SET status = 'closed', closed_at = v_now, closed_sale_id = v_sale_id
    WHERE id = v_ticket.id;

  RETURN jsonb_build_object('sale_id', v_sale_id, 'total', v_svc + v_prod);
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_ticket_sale(uuid, text) TO authenticated;