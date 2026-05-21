DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    JOIN pg_enum e ON e.enumtypid = t.oid
    WHERE n.nspname = 'public'
      AND t.typname = 'internal_message_type'
      AND e.enumlabel = 'daily_closing'
  ) THEN
    ALTER TYPE public.internal_message_type ADD VALUE 'daily_closing';
  END IF;
END $$;