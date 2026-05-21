
-- ============ SERVICES CATALOG ============
CREATE TABLE public.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('haircut','beard','other')),
  default_price numeric(10,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view services" ON public.services
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));

CREATE POLICY "Admins manage services" ON public.services
  FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'))
  WITH CHECK (has_role(auth.uid(), 'admin'));

CREATE TRIGGER services_updated_at BEFORE UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ============ BARBERS: COMMISSION RATE ============
ALTER TABLE public.barbers
  ADD COLUMN service_commission_rate numeric(4,3) NOT NULL DEFAULT 0.350
  CHECK (service_commission_rate >= 0.350 AND service_commission_rate <= 0.400);

-- ============ SALES RECOMMENDATIONS: SERVICE PRICING ============
ALTER TABLE public.sales_recommendations
  ADD COLUMN service_id uuid REFERENCES public.services(id) ON DELETE SET NULL,
  ADD COLUMN service_price_override numeric(10,2),
  ADD COLUMN service_price_at_sale numeric(10,2);

-- Tighten barber visibility: barbers only see their own sales recommendations.
DROP POLICY IF EXISTS "Staff can view sales recommendations" ON public.sales_recommendations;
CREATE POLICY "Sales recs: admin/reception see all, barber sees own" ON public.sales_recommendations
  FOR SELECT TO authenticated
  USING (
    has_role(auth.uid(), 'admin')
    OR has_role(auth.uid(), 'receptionist')
    OR (has_role(auth.uid(), 'barber') AND barber_id = auth.uid())
  );

DROP POLICY IF EXISTS "Staff can view sales rec items" ON public.sales_recommendation_items;
CREATE POLICY "Sales rec items: admin/reception see all, barber sees own" ON public.sales_recommendation_items
  FOR SELECT TO authenticated
  USING (
    has_role(auth.uid(), 'admin')
    OR has_role(auth.uid(), 'receptionist')
    OR EXISTS (
      SELECT 1 FROM public.sales_recommendations sr
      WHERE sr.id = sales_recommendation_items.sales_recommendation_id
        AND sr.barber_id = auth.uid()
        AND has_role(auth.uid(), 'barber')
    )
  );

-- ============ NOTIFICATIONS ============
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  data jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_unread_idx ON public.notifications(user_id, read_at, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own notifications, admins see all" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR has_role(auth.uid(), 'admin'));

CREATE POLICY "Staff can create notifications" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (is_staff(auth.uid()));

CREATE POLICY "Users mark own notifications read" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Admins delete notifications" ON public.notifications
  FOR DELETE TO authenticated
  USING (has_role(auth.uid(), 'admin'));

-- Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;

-- ============ APP SETTINGS (bi-weekly anchor, etc.) ============
CREATE TABLE public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view app settings" ON public.app_settings
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));

CREATE POLICY "Admins manage app settings" ON public.app_settings
  FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'))
  WITH CHECK (has_role(auth.uid(), 'admin'));

CREATE TRIGGER app_settings_updated_at BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
