-- Threads
CREATE TABLE public.message_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid REFERENCES public.visits(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  barber_id uuid REFERENCES public.barbers(id) ON DELETE SET NULL,
  recommendation_id uuid REFERENCES public.sales_recommendations(id) ON DELETE SET NULL,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  archived_at timestamptz,
  archived_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One thread per visit (when visit_id present)
CREATE UNIQUE INDEX message_threads_visit_unique_idx
  ON public.message_threads(visit_id) WHERE visit_id IS NOT NULL;

CREATE INDEX idx_message_threads_client ON public.message_threads(client_id);
CREATE INDEX idx_message_threads_barber ON public.message_threads(barber_id);
CREATE INDEX idx_message_threads_last_message ON public.message_threads(last_message_at DESC);
CREATE INDEX idx_message_threads_archived ON public.message_threads(archived_at);

CREATE TRIGGER message_threads_touch
BEFORE UPDATE ON public.message_threads
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.message_threads ENABLE ROW LEVEL SECURITY;

-- Visibility: admin & receptionist see all; barber sees own
CREATE POLICY "Threads: admin/reception see all, barber sees own"
ON public.message_threads FOR SELECT TO authenticated
USING (
  has_role(auth.uid(), 'admin')
  OR has_role(auth.uid(), 'receptionist')
  OR (has_role(auth.uid(), 'barber') AND barber_id = auth.uid())
);

-- Insert: any active staff
CREATE POLICY "Threads: staff can create"
ON public.message_threads FOR INSERT TO authenticated
WITH CHECK (is_staff(auth.uid()));

-- Update: admin OR participants (to mark resolved)
CREATE POLICY "Threads: admin or participants can update"
ON public.message_threads FOR UPDATE TO authenticated
USING (
  has_role(auth.uid(), 'admin')
  OR has_role(auth.uid(), 'receptionist')
  OR (has_role(auth.uid(), 'barber') AND barber_id = auth.uid())
)
WITH CHECK (
  has_role(auth.uid(), 'admin')
  OR has_role(auth.uid(), 'receptionist')
  OR (has_role(auth.uid(), 'barber') AND barber_id = auth.uid())
);

-- Delete: admin only (but prefer archive)
CREATE POLICY "Threads: admin can delete"
ON public.message_threads FOR DELETE TO authenticated
USING (has_role(auth.uid(), 'admin'));

-- Messages
CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL,
  body text NOT NULL CHECK (length(body) > 0 AND length(body) <= 4000),
  deleted_at timestamptz,
  deleted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_messages_thread_created ON public.messages(thread_id, created_at);
CREATE INDEX idx_messages_sender ON public.messages(sender_id);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Visibility mirrors thread visibility
CREATE POLICY "Messages: visible if thread visible"
ON public.messages FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.message_threads t
    WHERE t.id = thread_id
      AND (
        has_role(auth.uid(), 'admin')
        OR has_role(auth.uid(), 'receptionist')
        OR (has_role(auth.uid(), 'barber') AND t.barber_id = auth.uid())
      )
  )
);

-- Insert: must be the sender, must have visibility on the thread
CREATE POLICY "Messages: send to visible thread"
ON public.messages FOR INSERT TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.message_threads t
    WHERE t.id = thread_id
      AND (
        has_role(auth.uid(), 'admin')
        OR has_role(auth.uid(), 'receptionist')
        OR (has_role(auth.uid(), 'barber') AND t.barber_id = auth.uid())
      )
  )
);

-- Update: admin only (to soft-delete)
CREATE POLICY "Messages: admin can update"
ON public.messages FOR UPDATE TO authenticated
USING (has_role(auth.uid(), 'admin'))
WITH CHECK (has_role(auth.uid(), 'admin'));

-- No DELETE policy => no one can hard delete. Admin uses UPDATE deleted_at.

-- Trigger: bump thread last_message_at on insert
CREATE OR REPLACE FUNCTION public.bump_thread_last_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.message_threads
     SET last_message_at = NEW.created_at,
         updated_at = now(),
         resolved_at = NULL,
         resolved_by = NULL
   WHERE id = NEW.thread_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER messages_bump_thread
AFTER INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.bump_thread_last_message();

-- Read receipts
CREATE TABLE public.message_reads (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX idx_message_reads_user ON public.message_reads(user_id);

ALTER TABLE public.message_reads ENABLE ROW LEVEL SECURITY;

-- Users see/manage their own reads; admin can see all reads for audit
CREATE POLICY "Reads: own or admin can view"
ON public.message_reads FOR SELECT TO authenticated
USING (user_id = auth.uid() OR has_role(auth.uid(), 'admin'));

CREATE POLICY "Reads: own user can insert"
ON public.message_reads FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.messages m
    JOIN public.message_threads t ON t.id = m.thread_id
    WHERE m.id = message_id
      AND (
        has_role(auth.uid(), 'admin')
        OR has_role(auth.uid(), 'receptionist')
        OR (has_role(auth.uid(), 'barber') AND t.barber_id = auth.uid())
      )
  )
);

CREATE POLICY "Reads: own user can delete"
ON public.message_reads FOR DELETE TO authenticated
USING (user_id = auth.uid());