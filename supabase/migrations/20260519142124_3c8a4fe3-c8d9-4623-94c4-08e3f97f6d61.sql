
-- Helper to append an audit line to gift_cards.notes
CREATE OR REPLACE FUNCTION public._gc_append_audit(p_card_id uuid, p_line text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.gift_cards
  SET notes = COALESCE(notes, '') || CASE WHEN COALESCE(notes,'') = '' THEN '' ELSE E'\n' END || p_line
  WHERE id = p_card_id;
END;
$$;

-- Cancel a gift card
CREATE OR REPLACE FUNCTION public.cancel_gift_card(p_card_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_card public.gift_cards;
BEGIN
  IF NOT (has_role(v_uid, 'admin'::app_role) OR has_role(v_uid, 'receptionist'::app_role)) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  SELECT * INTO v_card FROM public.gift_cards WHERE id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gift card no encontrada'; END IF;
  IF v_card.status = 'cancelled' THEN RAISE EXCEPTION 'Gift card ya cancelada'; END IF;
  IF v_card.status = 'redeemed' THEN RAISE EXCEPTION 'Gift card ya canjeada'; END IF;

  UPDATE public.gift_cards
     SET status = 'cancelled', remaining_amount = 0
   WHERE id = p_card_id;

  PERFORM public._gc_append_audit(
    p_card_id,
    format('[%s] CANCELADA por %s — %s', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI'), v_uid, COALESCE(p_reason,'sin motivo'))
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Extend expiration date
CREATE OR REPLACE FUNCTION public.extend_gift_card_expiration(
  p_card_id uuid,
  p_new_expires_at timestamptz,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_card public.gift_cards;
BEGIN
  IF NOT has_role(v_uid, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Solo admin puede extender la expiración';
  END IF;
  SELECT * INTO v_card FROM public.gift_cards WHERE id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gift card no encontrada'; END IF;
  IF p_new_expires_at <= now() THEN RAISE EXCEPTION 'Nueva fecha de expiración debe ser futura'; END IF;

  UPDATE public.gift_cards
     SET expires_at = p_new_expires_at,
         status = CASE WHEN status = 'expired' AND remaining_amount > 0 THEN 'active' ELSE status END
   WHERE id = p_card_id;

  PERFORM public._gc_append_audit(
    p_card_id,
    format('[%s] EXPIRACIÓN extendida a %s por %s — %s',
      to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI'),
      to_char(p_new_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD'),
      v_uid, COALESCE(p_reason,'sin motivo'))
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Manual balance adjustment (admin only)
CREATE OR REPLACE FUNCTION public.adjust_gift_card_balance(
  p_card_id uuid,
  p_new_remaining numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_card public.gift_cards;
BEGIN
  IF NOT has_role(v_uid, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Solo admin puede ajustar saldo';
  END IF;
  IF p_new_remaining < 0 THEN RAISE EXCEPTION 'Saldo no puede ser negativo'; END IF;
  SELECT * INTO v_card FROM public.gift_cards WHERE id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gift card no encontrada'; END IF;

  UPDATE public.gift_cards
     SET remaining_amount = p_new_remaining,
         status = CASE
           WHEN p_new_remaining <= 0 THEN 'redeemed'
           WHEN status = 'redeemed' AND p_new_remaining > 0 THEN 'active'
           ELSE status
         END
   WHERE id = p_card_id;

  PERFORM public._gc_append_audit(
    p_card_id,
    format('[%s] SALDO ajustado de %s a %s por %s — %s',
      to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI'),
      v_card.remaining_amount, p_new_remaining, v_uid, COALESCE(p_reason,'sin motivo'))
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_gift_card(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.extend_gift_card_expiration(uuid, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_gift_card_balance(uuid, numeric, text) TO authenticated;
