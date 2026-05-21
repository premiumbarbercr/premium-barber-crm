CREATE OR REPLACE FUNCTION public.search_clients(p_search text DEFAULT NULL::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_priv boolean;
  v_q text := COALESCE(trim(p_search), '');
  v_digits text;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_is_priv := public.has_role(v_uid, 'admin') OR public.has_role(v_uid, 'receptionist');
  v_digits := regexp_replace(v_q, '\D', '', 'g');

  WITH matches AS (
    SELECT c.id, c.full_name, c.phone, c.email, c.notes, c.created_at
    FROM public.clients c
    WHERE
      v_q = ''
      OR lower(c.full_name) LIKE '%' || lower(v_q) || '%'
      OR lower(COALESCE(c.email,'')) LIKE '%' || lower(v_q) || '%'
      OR (length(v_digits) > 0 AND regexp_replace(COALESCE(c.phone,''), '\D', '', 'g') LIKE '%' || v_digits || '%')
    ORDER BY c.created_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 500))
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'full_name', m.full_name,
    'email', CASE WHEN v_is_priv THEN m.email ELSE NULL END,
    'phone', CASE WHEN v_is_priv THEN m.phone ELSE NULL END,
    'phone_masked', CASE
      WHEN m.phone IS NULL OR m.phone = '' THEN NULL
      ELSE repeat('*', GREATEST(0, length(regexp_replace(m.phone, '\D', '', 'g')) - 4))
        || right(regexp_replace(m.phone, '\D', '', 'g'), 4)
    END,
    'notes', m.notes
  )), '[]'::jsonb) INTO v_result FROM matches m;

  RETURN v_result;
END;
$function$;