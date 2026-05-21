
-- Index for fast digit-only phone search
CREATE INDEX IF NOT EXISTS idx_clients_phone_digits
  ON public.clients ((regexp_replace(COALESCE(phone, ''), '\D', '', 'g')));

CREATE INDEX IF NOT EXISTS idx_clients_full_name_lower
  ON public.clients ((lower(full_name)));

CREATE OR REPLACE FUNCTION public.search_clients(p_search text DEFAULT NULL, p_limit int DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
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
    'notes', CASE WHEN v_is_priv THEN m.notes ELSE NULL END,
    'created_at', m.created_at
  ) ORDER BY m.created_at DESC), '[]'::jsonb)
  INTO v_result
  FROM matches m;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_client_secure(p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_priv boolean;
  v_row record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_staff(v_uid) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  v_is_priv := public.has_role(v_uid, 'admin') OR public.has_role(v_uid, 'receptionist');

  SELECT * INTO v_row FROM public.clients WHERE id = p_client_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'email', CASE WHEN v_is_priv THEN v_row.email ELSE NULL END,
    'phone', CASE WHEN v_is_priv THEN v_row.phone ELSE NULL END,
    'phone_masked', CASE
      WHEN v_row.phone IS NULL OR v_row.phone = '' THEN NULL
      ELSE repeat('*', GREATEST(0, length(regexp_replace(v_row.phone, '\D', '', 'g')) - 4))
           || right(regexp_replace(v_row.phone, '\D', '', 'g'), 4)
    END,
    'notes', v_row.notes,
    'date_of_birth', v_row.date_of_birth,
    'hair_type', v_row.hair_type,
    'beard_type', v_row.beard_type,
    'client_memory', v_row.client_memory,
    'consultation_summary', v_row.consultation_summary,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'phone_protected', NOT v_is_priv
  );
END;
$$;
