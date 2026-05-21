-- Add structured client memory used to personalize future AI recommendations.
-- Stored as JSONB so we can evolve the shape without a schema change.
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS client_memory jsonb;

COMMENT ON COLUMN public.clients.client_memory IS
  'Personalization memory: preferred_style, preferred_length, maintenance_preference, volume_preference, beard_preference, change_behavior, disliked_styles, repeat counters, manual_overrides, updated_at.';