-- 1) Audit columns
ALTER TABLE public.internal_messages
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by uuid,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid;

CREATE INDEX IF NOT EXISTS idx_internal_messages_archived_at
  ON public.internal_messages(archived_at);

-- 2) Edit guard trigger: enforce who can update what, and stamp edited_by/edited_at.
CREATE OR REPLACE FUNCTION public.guard_internal_message_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.has_role(v_uid, 'admin');
  v_is_archive_only boolean;
BEGIN
  -- Admins can do anything
  IF v_is_admin THEN
    -- Stamp edited_by/edited_at if content/title/type changed
    IF (NEW.title IS DISTINCT FROM OLD.title)
       OR (NEW.content IS DISTINCT FROM OLD.content)
       OR (NEW.type IS DISTINCT FROM OLD.type) THEN
      NEW.edited_at := now();
      NEW.edited_by := v_uid;
    END IF;
    -- Stamp archived_by if archived_at transitions to non-null
    IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
      NEW.archived_by := v_uid;
    END IF;
    RETURN NEW;
  END IF;

  -- Non-admins: cannot modify system messages at all
  IF OLD.source = 'system' THEN
    RAISE EXCEPTION 'Only admins can modify system messages';
  END IF;

  -- Non-admins: must be the original author
  IF OLD.created_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'You can only edit your own messages';
  END IF;

  -- Non-admins cannot change visibility, source, priority, dedup, metadata,
  -- created_by, created_at, or icon. Allowed fields: title, content, type,
  -- is_important, archived_at (self-archive).
  IF (NEW.created_by IS DISTINCT FROM OLD.created_by)
     OR (NEW.source IS DISTINCT FROM OLD.source)
     OR (NEW.created_at IS DISTINCT FROM OLD.created_at)
     OR (NEW.visible_to_roles IS DISTINCT FROM OLD.visible_to_roles)
     OR (NEW.visible_to_user_id IS DISTINCT FROM OLD.visible_to_user_id)
     OR (NEW.priority IS DISTINCT FROM OLD.priority)
     OR (NEW.dedup_key IS DISTINCT FROM OLD.dedup_key) THEN
    RAISE EXCEPTION 'Insufficient privileges to modify protected fields';
  END IF;

  -- Stamp edit metadata
  IF (NEW.title IS DISTINCT FROM OLD.title)
     OR (NEW.content IS DISTINCT FROM OLD.content)
     OR (NEW.type IS DISTINCT FROM OLD.type) THEN
    NEW.edited_at := now();
    NEW.edited_by := v_uid;
  END IF;
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    NEW.archived_by := v_uid;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_internal_message_update ON public.internal_messages;
CREATE TRIGGER trg_guard_internal_message_update
BEFORE UPDATE ON public.internal_messages
FOR EACH ROW EXECUTE FUNCTION public.guard_internal_message_update();

-- 3) Update UPDATE policy to allow author updates (in addition to admin).
DROP POLICY IF EXISTS "Admin can update internal messages" ON public.internal_messages;
DROP POLICY IF EXISTS "Author or admin can update internal messages" ON public.internal_messages;
CREATE POLICY "Author or admin can update internal messages"
ON public.internal_messages
FOR UPDATE
TO authenticated
USING (
  has_role(auth.uid(), 'admin')
  OR (source = 'user' AND created_by = auth.uid())
)
WITH CHECK (
  has_role(auth.uid(), 'admin')
  OR (source = 'user' AND created_by = auth.uid())
);

-- 4) Hide archived messages from non-admins via SELECT policy.
DROP POLICY IF EXISTS "Staff can view internal messages" ON public.internal_messages;
CREATE POLICY "Staff can view internal messages"
ON public.internal_messages
FOR SELECT
TO authenticated
USING (
  is_staff(auth.uid()) AND (
    has_role(auth.uid(), 'admin')
    OR (
      archived_at IS NULL
      AND (
        (visible_to_user_id IS NOT NULL AND visible_to_user_id = auth.uid())
        OR (
          visible_to_user_id IS NULL AND EXISTS (
            SELECT 1 FROM public.user_roles ur
            WHERE ur.user_id = auth.uid()
              AND ur.role = ANY (internal_messages.visible_to_roles)
          )
        )
      )
    )
  )
);
