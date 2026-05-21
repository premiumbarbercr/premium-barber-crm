
-- Enum for message type
DO $$ BEGIN
  CREATE TYPE public.internal_message_type AS ENUM ('general', 'inventory', 'alert', 'operational');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Main messages table
CREATE TABLE public.internal_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  content text NOT NULL,
  type public.internal_message_type NOT NULL DEFAULT 'general',
  is_important boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_internal_messages_created_at ON public.internal_messages (created_at DESC);

ALTER TABLE public.internal_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff can view internal messages"
  ON public.internal_messages FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

CREATE POLICY "Admin and reception can create internal messages"
  ON public.internal_messages FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'receptionist'))
  );

CREATE POLICY "Admin can update internal messages"
  ON public.internal_messages FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admin can delete internal messages"
  ON public.internal_messages FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_internal_messages_touch
  BEFORE UPDATE ON public.internal_messages
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Reads tracking
CREATE TABLE public.internal_message_reads (
  message_id uuid NOT NULL REFERENCES public.internal_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX idx_internal_message_reads_user ON public.internal_message_reads (user_id);

ALTER TABLE public.internal_message_reads ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own reads or admin sees all"
  ON public.internal_message_reads FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Users insert own reads"
  ON public.internal_message_reads FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_staff(auth.uid()));

CREATE POLICY "Users delete own reads"
  ON public.internal_message_reads FOR DELETE TO authenticated
  USING (user_id = auth.uid());
