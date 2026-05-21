-- ============================================================
-- Automated operational activity feed
-- Posts system messages to internal_messages from triggers.
-- ============================================================

-- Helper: post an activity card. Uses SECURITY DEFINER + owner privs to bypass RLS.
CREATE OR REPLACE FUNCTION public.post_activity_card(
  p_type internal_message_type,
  p_priority text,
  p_icon text,
  p_title text,
  p_content text,
  p_activity_kind text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_dedup_key text DEFAULT NULL,
  p_barber_id uuid DEFAULT NULL,
  p_visible_to_roles app_role[] DEFAULT ARRAY['admin','receptionist','barber']::app_role[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.internal_messages(
    title, content, type, source, priority, icon, metadata,
    dedup_key, visible_to_roles, barber_id, is_important
  )
  VALUES(
    left(coalesce(p_title,''), 200),
    coalesce(p_content,''),
    p_type,
    'system',
    p_priority,
    p_icon,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('activity_kind', p_activity_kind),
    p_dedup_key,
    p_visible_to_roles,
    p_barber_id,
    p_priority = 'critical'
  )
  ON CONFLICT (dedup_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- never let activity feed break primary action
  RAISE WARNING 'post_activity_card failed: %', SQLERRM;
END;
$$;

-- ----------------------------------------------------------------
-- 1) Product sales (per closed_sale_item with kind='product')
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activity_on_product_sale()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_barber uuid; v_client_name text;
BEGIN
  IF NEW.kind <> 'product' THEN RETURN NEW; END IF;
  SELECT cs.barber_id, c.full_name INTO v_barber, v_client_name
    FROM closed_sales cs LEFT JOIN clients c ON c.id = cs.client_id
   WHERE cs.id = NEW.closed_sale_id;
  PERFORM post_activity_card(
    'general'::internal_message_type, 'info', '🛍️',
    'Producto vendido: ' || coalesce(NEW.label, NEW.name_snapshot, '—'),
    coalesce(v_client_name,'Cliente') || ' · ' || NEW.qty || ' x ' || NEW.label,
    'product_sale',
    jsonb_build_object('amount', NEW.line_total, 'qty', NEW.qty, 'barber_id', v_barber),
    'prod_sale_' || NEW.id::text,
    v_barber
  );
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sysact_product_sale ON public.closed_sale_items;
CREATE TRIGGER sysact_product_sale AFTER INSERT ON public.closed_sale_items
  FOR EACH ROW EXECUTE FUNCTION public.activity_on_product_sale();

-- ----------------------------------------------------------------
-- 2) Completed appointment + VIP arrival + cancellation
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activity_on_appointment_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_client_name text; v_barber_name text; v_visit_count int;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  SELECT full_name INTO v_client_name FROM clients WHERE id = NEW.client_id;
  SELECT full_name INTO v_barber_name FROM barbers WHERE id = NEW.barber_id;

  IF NEW.status = 'completed' THEN
    PERFORM post_activity_card(
      'operational'::internal_message_type, 'info', '✂️',
      'Servicio completado: ' || coalesce(v_client_name,'Cliente'),
      'Atendido por ' || coalesce(v_barber_name,'—'),
      'appointment_completed',
      jsonb_build_object('appointment_id', NEW.id, 'barber_id', NEW.barber_id),
      'appt_done_' || NEW.id::text,
      NEW.barber_id
    );

    -- VIP detection: 5+ completed visits including this one
    SELECT count(*) INTO v_visit_count
      FROM appointments WHERE client_id = NEW.client_id AND status = 'completed';
    IF v_visit_count IN (5, 10, 25, 50, 100) THEN
      PERFORM post_activity_card(
        'general'::internal_message_type, 'info', '👑',
        'Cliente VIP: ' || coalesce(v_client_name,'—') || ' alcanzó ' || v_visit_count || ' visitas',
        'Reconoce su lealtad en la próxima atención.',
        'vip_milestone',
        jsonb_build_object('client_id', NEW.client_id, 'visits', v_visit_count),
        'vip_' || NEW.client_id::text || '_' || v_visit_count::text
      );
    END IF;

  ELSIF NEW.status = 'cancelled' THEN
    PERFORM post_activity_card(
      'alert'::internal_message_type, 'warning', '🚫',
      'Cita cancelada: ' || coalesce(v_client_name,'Cliente'),
      coalesce(NEW.cancellation_reason, 'Sin motivo registrado') || ' · ' || coalesce(v_barber_name,'—'),
      'appointment_cancelled',
      jsonb_build_object('appointment_id', NEW.id, 'barber_id', NEW.barber_id),
      'appt_cxl_' || NEW.id::text,
      NEW.barber_id
    );
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sysact_appointment ON public.appointments;
CREATE TRIGGER sysact_appointment AFTER UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.activity_on_appointment_change();

-- ----------------------------------------------------------------
-- 3) AI recommendations
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activity_on_ai_recommendation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_client_name text;
BEGIN
  SELECT full_name INTO v_client_name FROM clients WHERE id = NEW.client_id;
  PERFORM post_activity_card(
    'operational'::internal_message_type, 'info', '🤖',
    'Recomendación IA generada para ' || coalesce(v_client_name,'cliente'),
    coalesce(left(NEW.haircut_recommendation, 140), 'Análisis listo'),
    'ai_recommendation',
    jsonb_build_object('recommendation_id', NEW.id, 'client_id', NEW.client_id),
    'ai_rec_' || NEW.id::text
  );
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sysact_ai_rec ON public.ai_recommendations;
CREATE TRIGGER sysact_ai_rec AFTER INSERT ON public.ai_recommendations
  FOR EACH ROW EXECUTE FUNCTION public.activity_on_ai_recommendation();

-- ----------------------------------------------------------------
-- 4) Low inventory
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activity_on_low_stock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.stock_qty IS NULL OR NEW.low_stock_threshold IS NULL THEN RETURN NEW; END IF;
  IF NEW.stock_qty > NEW.low_stock_threshold THEN RETURN NEW; END IF;
  -- only fire when it newly crosses the threshold
  IF OLD.stock_qty IS NOT NULL AND OLD.stock_qty <= NEW.low_stock_threshold THEN RETURN NEW; END IF;

  PERFORM post_activity_card(
    'inventory'::internal_message_type,
    CASE WHEN NEW.stock_qty <= 0 THEN 'critical' ELSE 'warning' END,
    CASE WHEN NEW.stock_qty <= 0 THEN '⛔' ELSE '📦' END,
    CASE WHEN NEW.stock_qty <= 0
      THEN 'Sin stock: ' || NEW.name
      ELSE 'Stock bajo: ' || NEW.name || ' (' || NEW.stock_qty || ')'
    END,
    'Umbral configurado: ' || NEW.low_stock_threshold,
    'low_stock',
    jsonb_build_object('product_id', NEW.id, 'stock', NEW.stock_qty, 'threshold', NEW.low_stock_threshold),
    'low_stock_' || NEW.id::text || '_' || to_char(now(),'YYYYMMDD'),
    NULL,
    ARRAY['admin','receptionist']::app_role[]
  );
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sysact_low_stock ON public.products;
CREATE TRIGGER sysact_low_stock AFTER UPDATE OF stock_qty, low_stock_threshold ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.activity_on_low_stock();

-- ----------------------------------------------------------------
-- 5) Barber performance milestones (every Nth closed sale per day)
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activity_on_closed_sale_milestone()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count int; v_total numeric; v_barber_name text; v_day date := (NEW.closed_at AT TIME ZONE 'UTC')::date;
BEGIN
  IF NEW.barber_id IS NULL THEN RETURN NEW; END IF;
  SELECT count(*), coalesce(sum(total_amount),0) INTO v_count, v_total
    FROM closed_sales
   WHERE barber_id = NEW.barber_id
     AND (closed_at AT TIME ZONE 'UTC')::date = v_day;
  IF v_count IN (5, 10, 15, 20, 25, 50) THEN
    SELECT full_name INTO v_barber_name FROM barbers WHERE id = NEW.barber_id;
    PERFORM post_activity_card(
      'general'::internal_message_type, 'info', '🏆',
      coalesce(v_barber_name,'Barbero') || ' alcanzó ' || v_count || ' servicios hoy',
      'Total facturado del día: ' || to_char(v_total, 'FM999G999G990D00'),
      'barber_milestone',
      jsonb_build_object('barber_id', NEW.barber_id, 'count', v_count, 'total', v_total, 'day', v_day),
      'milestone_' || NEW.barber_id::text || '_' || v_day::text || '_' || v_count::text,
      NEW.barber_id
    );
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sysact_milestone ON public.closed_sales;
CREATE TRIGGER sysact_milestone AFTER INSERT ON public.closed_sales
  FOR EACH ROW EXECUTE FUNCTION public.activity_on_closed_sale_milestone();
