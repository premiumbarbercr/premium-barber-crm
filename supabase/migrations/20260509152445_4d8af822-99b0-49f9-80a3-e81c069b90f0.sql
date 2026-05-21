
CREATE OR REPLACE FUNCTION public.reset_operational_test_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
BEGIN
  IF v_uid IS NULL OR NOT has_role(v_uid, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  -- Payroll (children before parents)
  DELETE FROM public.barber_payments;            GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('barber_payments', v_n);

  -- Sales (closed)
  DELETE FROM public.closed_sale_items;          GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sale_items', v_n);
  DELETE FROM public.closed_sales;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sales', v_n);

  -- Open tickets
  DELETE FROM public.ticket_items;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ticket_items', v_n);
  DELETE FROM public.tickets;                    GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('tickets', v_n);

  -- Appointments / agenda
  DELETE FROM public.appointment_services;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointment_services', v_n);
  DELETE FROM public.appointments;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointments', v_n);

  -- Sales recommendations / product sales / AI recs
  DELETE FROM public.sales_recommendation_items; GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendation_items', v_n);
  DELETE FROM public.sales_recommendations;      GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendations', v_n);
  DELETE FROM public.product_sales;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('product_sales', v_n);
  DELETE FROM public.recommended_products;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('recommended_products', v_n);
  DELETE FROM public.ai_recommendations;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ai_recommendations', v_n);

  -- Visits & client photos
  DELETE FROM public.client_photos;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('client_photos', v_n);
  DELETE FROM public.visits;                     GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('visits', v_n);

  -- Closings
  DELETE FROM public.daily_closings;             GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('daily_closings', v_n);

  -- Messaging threads (operational, not user-authored chat history)
  DELETE FROM public.message_reads;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_reads', v_n);
  DELETE FROM public.messages;                   GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('messages', v_n);
  DELETE FROM public.message_threads;            GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_threads', v_n);

  -- System-generated internal messages only (keep user-authored ones)
  DELETE FROM public.internal_message_reads r
   USING public.internal_messages m
   WHERE r.message_id = m.id AND m.source = 'system';
  GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('internal_message_reads', v_n);

  DELETE FROM public.internal_messages WHERE source = 'system';
  GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('internal_messages', v_n);

  -- Notifications (system/test notifications) — wipe all
  DELETE FROM public.notifications;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('notifications', v_n);

  INSERT INTO public.admin_reset_log (executed_by, deleted_clients, counts)
    VALUES (v_uid, false, v_counts);

  RETURN jsonb_build_object('ok', true, 'counts', v_counts);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.reset_operational_test_data() TO authenticated;
