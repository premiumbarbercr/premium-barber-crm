
-- Audit log
CREATE TABLE IF NOT EXISTS public.admin_reset_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  executed_by uuid NOT NULL,
  executed_at timestamptz NOT NULL DEFAULT now(),
  deleted_clients boolean NOT NULL DEFAULT false,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE public.admin_reset_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins view reset log" ON public.admin_reset_log;
CREATE POLICY "Admins view reset log" ON public.admin_reset_log
  FOR SELECT TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE OR REPLACE FUNCTION public.reset_demo_data(p_delete_clients boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
BEGIN
  IF v_uid IS NULL OR NOT has_role(v_uid, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  -- Tickets / sales (children first)
  DELETE FROM public.ticket_items;          GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ticket_items', v_n);
  DELETE FROM public.tickets;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('tickets', v_n);
  DELETE FROM public.closed_sale_items;     GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sale_items', v_n);
  DELETE FROM public.closed_sales;          GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sales', v_n);

  -- Payroll
  DELETE FROM public.barber_payments;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('barber_payments', v_n);

  -- Closings
  DELETE FROM public.daily_closings;        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('daily_closings', v_n);

  -- Appointments
  DELETE FROM public.appointment_services;  GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointment_services', v_n);
  DELETE FROM public.appointments;          GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointments', v_n);

  -- Sales recommendations / product sales / AI recs
  DELETE FROM public.sales_recommendation_items; GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendation_items', v_n);
  DELETE FROM public.sales_recommendations;      GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendations', v_n);
  DELETE FROM public.product_sales;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('product_sales', v_n);
  DELETE FROM public.recommended_products;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('recommended_products', v_n);
  DELETE FROM public.ai_recommendations;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ai_recommendations', v_n);

  -- Visits & client photos
  DELETE FROM public.client_photos;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('client_photos', v_n);
  DELETE FROM public.visits;                GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('visits', v_n);

  -- Messaging / notifications
  DELETE FROM public.message_reads;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_reads', v_n);
  DELETE FROM public.messages;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('messages', v_n);
  DELETE FROM public.message_threads;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_threads', v_n);
  DELETE FROM public.internal_message_reads;GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('internal_message_reads', v_n);
  DELETE FROM public.internal_messages;     GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('internal_messages', v_n);
  DELETE FROM public.notifications;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('notifications', v_n);

  -- Optional: clients
  IF p_delete_clients THEN
    UPDATE public.clients SET consultation_summary = NULL, client_memory = NULL;
    DELETE FROM public.clients;             GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('clients', v_n);
  END IF;

  INSERT INTO public.admin_reset_log (executed_by, deleted_clients, counts)
    VALUES (v_uid, p_delete_clients, v_counts);

  RETURN jsonb_build_object('ok', true, 'counts', v_counts, 'deleted_clients', p_delete_clients);
END;
$$;

REVOKE ALL ON FUNCTION public.reset_demo_data(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_demo_data(boolean) TO authenticated;
