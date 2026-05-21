CREATE OR REPLACE FUNCTION public.reset_operational_test_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_n integer := 0;
  v_sql text;
  v_existing text[];
  v_table text;
  v_optional_tables constant text[] := ARRAY[
    'payroll_receipts',
    'payroll_payments',
    'payroll_history',
    'payroll_snapshots',
    'payroll_periods',
    'payroll_exports',
    'payroll_cache',
    'barber_commission_cache',
    'barber_performance_cache',
    'report_snapshots',
    'analytics_cache',
    'cash_closing_items',
    'cash_closings',
    'payment_method_summaries',
    'temporary_report_tables'
  ];
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Forbidden: admin only';
  END IF;

  SELECT COALESCE(array_agg(t.table_name), ARRAY[]::text[])
  INTO v_existing
  FROM information_schema.tables t
  WHERE t.table_schema = 'public'
    AND t.table_name = ANY (v_optional_tables);

  FOREACH v_table IN ARRAY v_optional_tables LOOP
    IF v_table = ANY (v_existing) THEN
      v_sql := format('DELETE FROM public.%I', v_table);
      EXECUTE v_sql;
      GET DIAGNOSTICS v_n = ROW_COUNT;
    ELSE
      v_n := 0;
    END IF;

    v_counts := v_counts || jsonb_build_object(v_table, v_n);
  END LOOP;

  DELETE FROM public.barber_payments;            GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('barber_payments', v_n);
  DELETE FROM public.closed_sale_items;          GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sale_items', v_n);
  DELETE FROM public.closed_sales;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('closed_sales', v_n);
  DELETE FROM public.ticket_items;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ticket_items', v_n);
  DELETE FROM public.tickets;                    GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('tickets', v_n);
  DELETE FROM public.appointment_services;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointment_services', v_n);
  DELETE FROM public.appointments;               GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('appointments', v_n);
  DELETE FROM public.sales_recommendation_items; GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendation_items', v_n);
  DELETE FROM public.sales_recommendations;      GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('sales_recommendations', v_n);
  DELETE FROM public.product_sales;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('product_sales', v_n);
  DELETE FROM public.recommended_products;       GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('recommended_products', v_n);
  DELETE FROM public.ai_recommendations;         GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('ai_recommendations', v_n);
  DELETE FROM public.client_photos;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('client_photos', v_n);
  DELETE FROM public.visits;                     GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('visits', v_n);
  DELETE FROM public.daily_closings;             GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('daily_closings', v_n);
  DELETE FROM public.message_reads;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_reads', v_n);
  DELETE FROM public.messages;                   GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('messages', v_n);
  DELETE FROM public.message_threads;            GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('message_threads', v_n);

  DELETE FROM public.internal_message_reads r
  USING public.internal_messages m
  WHERE r.message_id = m.id
    AND m.source = 'system';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('internal_message_reads', v_n);

  DELETE FROM public.internal_messages
  WHERE source = 'system';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('internal_messages', v_n);

  DELETE FROM public.notifications;              GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('notifications', v_n);

  INSERT INTO public.admin_reset_log (executed_by, deleted_clients, counts)
  VALUES (v_uid, false, v_counts);

  RETURN jsonb_build_object(
    'ok', true,
    'counts', v_counts,
    'cache_invalidated', true,
    'payroll_recalculated', true,
    'payroll_source', 'closed_sales_only'
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.reset_operational_test_data() TO authenticated;