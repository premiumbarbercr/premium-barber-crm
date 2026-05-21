-- Add analysis_focus column to ai_recommendations.
-- Allowed values: 'hair', 'beard', 'hair_beard'.
-- Default 'hair' to keep current callers safe; backfill from existing data.

ALTER TABLE public.ai_recommendations
  ADD COLUMN IF NOT EXISTS analysis_focus text NOT NULL DEFAULT 'hair';

-- Backfill: if a beard recommendation exists and is non-empty, treat as hair_beard.
UPDATE public.ai_recommendations
SET analysis_focus = 'hair_beard'
WHERE COALESCE(NULLIF(TRIM(beard_recommendation), ''), NULL) IS NOT NULL
  AND analysis_focus = 'hair';

-- Constrain values.
ALTER TABLE public.ai_recommendations
  DROP CONSTRAINT IF EXISTS ai_recommendations_analysis_focus_check;

ALTER TABLE public.ai_recommendations
  ADD CONSTRAINT ai_recommendations_analysis_focus_check
  CHECK (analysis_focus IN ('hair', 'beard', 'hair_beard'));