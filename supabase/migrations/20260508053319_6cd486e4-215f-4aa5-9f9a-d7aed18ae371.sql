REVOKE ALL ON FUNCTION public.post_activity_card(internal_message_type, text, text, text, text, text, jsonb, text, uuid, app_role[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_on_product_sale() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_on_appointment_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_on_ai_recommendation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_on_low_stock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_on_closed_sale_milestone() FROM PUBLIC, anon, authenticated;