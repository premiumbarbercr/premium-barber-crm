-- Trigger: bump style_references.usage_count when an AI recommendation references it
CREATE OR REPLACE FUNCTION public.bump_style_reference_usage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.style_reference_id IS NOT NULL THEN
    UPDATE public.style_references
       SET usage_count = COALESCE(usage_count, 0) + 1
     WHERE id = NEW.style_reference_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bump_style_ref_usage ON public.ai_recommendations;
CREATE TRIGGER trg_bump_style_ref_usage
AFTER INSERT ON public.ai_recommendations
FOR EACH ROW
EXECUTE FUNCTION public.bump_style_reference_usage();

-- Recommendation-to-sale analytics. Admin sees everything; barbers see only their own.
-- Reception: receives counts only (no commissions/earnings exposed by this RPC).
CREATE OR REPLACE FUNCTION public.get_recommendation_analytics(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean;
  v_is_barber boolean;
  v_is_reception boolean;
  v_barber_filter uuid;
  v_total_style_recs int := 0;
  v_total_product_recs int := 0;
  v_confirmed_product_sales int := 0;
  v_product_revenue numeric := 0;
  v_style_conversion numeric := 0;
  v_product_conversion numeric := 0;
  v_top_styles jsonb := '[]'::jsonb;
  v_top_products jsonb := '[]'::jsonb;
  v_best_barbers jsonb := '[]'::jsonb;
  v_unsold_products jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');
  v_is_barber := public.has_role(v_uid, 'barber');
  v_is_reception := public.has_role(v_uid, 'receptionist');

  -- Non-admin barbers see only their own
  IF v_is_barber AND NOT v_is_admin THEN
    v_barber_filter := v_uid;
  END IF;

  -- Aggregate counts
  SELECT
    COUNT(*) FILTER (WHERE ar.style_reference_id IS NOT NULL),
    COUNT(rp.id)
  INTO v_total_style_recs, v_total_product_recs
  FROM public.ai_recommendations ar
  LEFT JOIN public.recommended_products rp ON rp.recommendation_id = ar.id
  WHERE ar.created_at >= p_from AND ar.created_at <= p_to
    AND (v_barber_filter IS NULL OR ar.created_by = v_barber_filter);

  SELECT
    COUNT(*) FILTER (WHERE it.sold_status = 'sold' AND it.price_at_sale > 0),
    COALESCE(SUM(it.price_at_sale) FILTER (WHERE it.sold_status = 'sold'), 0)
  INTO v_confirmed_product_sales, v_product_revenue
  FROM public.sales_recommendation_items it
  JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
  WHERE sr.status = 'confirmed'
    AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
    AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
    AND (v_barber_filter IS NULL OR sr.barber_id = v_barber_filter);

  IF v_total_product_recs > 0 THEN
    v_product_conversion := ROUND((v_confirmed_product_sales::numeric / v_total_product_recs) * 100, 2);
  END IF;

  -- Top converting styles: count of AI recs referencing the style + how many led to a confirmed sale
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'conversion_rate')::numeric DESC, (row->>'sales_count')::int DESC), '[]'::jsonb)
  INTO v_top_styles
  FROM (
    SELECT jsonb_build_object(
      'style_id', sref.id,
      'title', sref.title,
      'category', sref.category,
      'storage_path', sref.storage_path,
      'rec_count', COUNT(DISTINCT ar.id),
      'sales_count', COUNT(DISTINCT sr.id) FILTER (WHERE sr.status = 'confirmed' AND sr.service_confirmed = true),
      'conversion_rate', CASE WHEN COUNT(DISTINCT ar.id) > 0
        THEN ROUND((COUNT(DISTINCT sr.id) FILTER (WHERE sr.status = 'confirmed' AND sr.service_confirmed = true)::numeric
                    / COUNT(DISTINCT ar.id)) * 100, 2)
        ELSE 0 END
    ) AS row
    FROM public.style_references sref
    JOIN public.ai_recommendations ar ON ar.style_reference_id = sref.id
    LEFT JOIN public.sales_recommendations sr
      ON sr.recommendation_id = ar.id
     AND COALESCE(sr.confirmed_at, sr.created_at) >= p_from
     AND COALESCE(sr.confirmed_at, sr.created_at) <= p_to
    WHERE ar.created_at >= p_from AND ar.created_at <= p_to
      AND (v_barber_filter IS NULL OR ar.created_by = v_barber_filter)
    GROUP BY sref.id, sref.title, sref.category, sref.storage_path
    ORDER BY 1 DESC
    LIMIT 10
  ) s;

  -- Top converting products
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'conversion_rate')::numeric DESC, (row->>'sold_count')::int DESC), '[]'::jsonb)
  INTO v_top_products
  FROM (
    SELECT jsonb_build_object(
      'product_id', p.id,
      'product_name', p.name,
      'brand', p.brand,
      'rec_count', COUNT(DISTINCT rp.id),
      'sold_count', COUNT(DISTINCT it.id) FILTER (WHERE it.sold_status = 'sold'),
      'revenue', COALESCE(SUM(it.price_at_sale) FILTER (WHERE it.sold_status = 'sold'), 0),
      'conversion_rate', CASE WHEN COUNT(DISTINCT rp.id) > 0
        THEN ROUND((COUNT(DISTINCT it.id) FILTER (WHERE it.sold_status = 'sold')::numeric
                    / COUNT(DISTINCT rp.id)) * 100, 2)
        ELSE 0 END
    ) AS row
    FROM public.products p
    LEFT JOIN public.recommended_products rp ON rp.product_id = p.id
    LEFT JOIN public.ai_recommendations ar ON ar.id = rp.recommendation_id
      AND ar.created_at >= p_from AND ar.created_at <= p_to
      AND (v_barber_filter IS NULL OR ar.created_by = v_barber_filter)
    LEFT JOIN public.sales_recommendation_items it ON it.product_id = p.id
    LEFT JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
      AND sr.status = 'confirmed'
      AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
      AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
      AND (v_barber_filter IS NULL OR sr.barber_id = v_barber_filter)
    WHERE ar.id IS NOT NULL OR it.id IS NOT NULL
    GROUP BY p.id, p.name, p.brand
    HAVING COUNT(DISTINCT rp.id) > 0 OR COUNT(DISTINCT it.id) > 0
    ORDER BY 1 DESC
    LIMIT 10
  ) p;

  -- Best barbers by product conversion (admin only)
  IF v_is_admin THEN
    SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'conversion_rate')::numeric DESC, (row->>'sold_count')::int DESC), '[]'::jsonb)
    INTO v_best_barbers
    FROM (
      SELECT jsonb_build_object(
        'barber_id', b.id,
        'barber_name', b.full_name,
        'rec_count', COUNT(DISTINCT rp.id),
        'sold_count', COUNT(DISTINCT it.id) FILTER (WHERE it.sold_status = 'sold'),
        'revenue', COALESCE(SUM(it.price_at_sale) FILTER (WHERE it.sold_status = 'sold'), 0),
        'conversion_rate', CASE WHEN COUNT(DISTINCT rp.id) > 0
          THEN ROUND((COUNT(DISTINCT it.id) FILTER (WHERE it.sold_status = 'sold')::numeric
                      / COUNT(DISTINCT rp.id)) * 100, 2)
          ELSE 0 END
      ) AS row
      FROM public.barbers b
      LEFT JOIN public.ai_recommendations ar ON ar.created_by = b.id
        AND ar.created_at >= p_from AND ar.created_at <= p_to
      LEFT JOIN public.recommended_products rp ON rp.recommendation_id = ar.id
      LEFT JOIN public.sales_recommendations sr ON sr.barber_id = b.id
        AND sr.status = 'confirmed'
      LEFT JOIN public.sales_recommendation_items it ON it.sales_recommendation_id = sr.id
        AND it.sold_status = 'sold'
        AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
        AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
      WHERE public.has_role(b.id, 'barber')
      GROUP BY b.id, b.full_name
      HAVING COUNT(DISTINCT rp.id) > 0 OR COUNT(DISTINCT it.id) > 0
      ORDER BY 1 DESC
      LIMIT 10
    ) bb;
  END IF;

  -- Products recommended but never sold in period
  SELECT COALESCE(jsonb_agg(row ORDER BY (row->>'rec_count')::int DESC), '[]'::jsonb)
  INTO v_unsold_products
  FROM (
    SELECT jsonb_build_object(
      'product_id', p.id,
      'product_name', p.name,
      'brand', p.brand,
      'rec_count', COUNT(DISTINCT rp.id)
    ) AS row
    FROM public.products p
    JOIN public.recommended_products rp ON rp.product_id = p.id
    JOIN public.ai_recommendations ar ON ar.id = rp.recommendation_id
    WHERE ar.created_at >= p_from AND ar.created_at <= p_to
      AND (v_barber_filter IS NULL OR ar.created_by = v_barber_filter)
      AND NOT EXISTS (
        SELECT 1 FROM public.sales_recommendation_items it
        JOIN public.sales_recommendations sr ON sr.id = it.sales_recommendation_id
        WHERE it.product_id = p.id
          AND it.sold_status = 'sold'
          AND sr.status = 'confirmed'
          AND COALESCE(it.confirmed_at, sr.confirmed_at) >= p_from
          AND COALESCE(it.confirmed_at, sr.confirmed_at) <= p_to
          AND (v_barber_filter IS NULL OR sr.barber_id = v_barber_filter)
      )
    GROUP BY p.id, p.name, p.brand
    ORDER BY 1 DESC
    LIMIT 10
  ) up;

  RETURN jsonb_build_object(
    'is_admin', v_is_admin,
    'is_barber_scope', v_barber_filter IS NOT NULL,
    'totals', jsonb_build_object(
      'style_recommendations', v_total_style_recs,
      'product_recommendations', v_total_product_recs,
      'confirmed_product_sales', v_confirmed_product_sales,
      'product_revenue', ROUND(v_product_revenue, 2),
      'product_conversion_rate', v_product_conversion
    ),
    'top_styles', v_top_styles,
    'top_products', v_top_products,
    'best_barbers', v_best_barbers,
    'unsold_products', v_unsold_products
  );
END;
$$;