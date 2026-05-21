import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { ensureThread, roleLabelKey, type ThreadAnchor } from "@/lib/messages";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Send, CheckCircle2, RotateCcw, Archive, ArchiveRestore, Trash2, Eye } from "lucide-react";
import { toast } from "sonner";

type SenderInfo = { id: string; full_name: string | null; deleted_at: string | null };
type RoleRow = { user_id: string; role: "admin" | "barber" | "receptionist" };

interface MessageRow {
  id: string;
  thread_id: string;
  sender_id: string;
  body: string;
  deleted_at: string | null;
  created_at: string;
}

interface ThreadRow {
  id: string;
  client_id: string;
  visit_id: string | null;
  barber_id: string | null;
  recommendation_id: string | null;
  resolved_at: string | null;
  archived_at: string | null;
  last_message_at: string;
}

interface Props {
  /** Either pass an existing threadId or an anchor to lazily create one when sending. */
  threadId?: string;
  anchor?: ThreadAnchor;
  /** Hide the header (used when embedded inside a card that already shows context) */
  compact?: boolean;
}

export function ConversationThread({ threadId: threadIdProp, anchor, compact }: Props) {
  const t = useT();
  const { user, hasRole } = useAuth();
  const qc = useQueryClient();
  const [threadId, setThreadId] = useState<string | undefined>(threadIdProp);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setThreadId(threadIdProp);
  }, [threadIdProp]);

  const isAdmin = hasRole("admin");

  const threadQuery = useQuery({
    queryKey: ["msg-thread", threadId],
    enabled: !!threadId,
    queryFn: async (): Promise<ThreadRow | null> => {
      const { data, error } = await supabase
        .from("message_threads")
        .select("id, client_id, visit_id, barber_id, recommendation_id, resolved_at, archived_at, last_message_at")
        .eq("id", threadId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const messagesQuery = useQuery({
    queryKey: ["msg-list", threadId],
    enabled: !!threadId,
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages")
        .select("id, thread_id, sender_id, body, deleted_at, created_at")
        .eq("thread_id", threadId!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as MessageRow[];
    },
  });

  const messages = messagesQuery.data ?? [];
  const senderIds = useMemo(
    () => Array.from(new Set(messages.map((m) => m.sender_id))).filter(Boolean),
    [messages],
  );

  const sendersQuery = useQuery({
    queryKey: ["msg-senders", senderIds.sort().join(",")],
    enabled: senderIds.length > 0,
    queryFn: async () => {
      const [{ data: barbers }, { data: roles }] = await Promise.all([
        supabase.from("barbers").select("id, full_name, deleted_at").in("id", senderIds),
        supabase.from("user_roles").select("user_id, role").in("user_id", senderIds),
      ]);
      const sMap = new Map<string, SenderInfo>();
      (barbers ?? []).forEach((b) => sMap.set(b.id, b));
      const rMap = new Map<string, RoleRow["role"]>();
      (roles ?? []).forEach((r) => {
        // Prefer admin > receptionist > barber when multiple
        const cur = rMap.get(r.user_id);
        const order = { admin: 3, receptionist: 2, barber: 1 } as const;
        if (!cur || order[r.role] > order[cur]) rMap.set(r.user_id, r.role);
      });
      return { senders: sMap, roles: rMap };
    },
  });

  // Auto-scroll on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  // Mark unread messages as read (by current user)
  useEffect(() => {
    if (!user || messages.length === 0) return;
    const unread = messages.filter((m) => m.sender_id !== user.id);
    if (unread.length === 0) return;
    (async () => {
      const ids = unread.map((m) => m.id);
      const { data: existing } = await supabase
        .from("message_reads")
        .select("message_id")
        .eq("user_id", user.id)
        .in("message_id", ids);
      const seen = new Set((existing ?? []).map((r) => r.message_id));
      const toInsert = ids.filter((id) => !seen.has(id)).map((id) => ({ message_id: id, user_id: user.id }));
      if (toInsert.length > 0) {
        await supabase.from("message_reads").insert(toInsert);
      }
    })();
  }, [user, messages]);

  const sendMessage = useMutation({
    mutationFn: async () => {
      const body = draft.trim();
      if (!body) throw new Error("empty");
      let tid = threadId;
      if (!tid) {
        if (!anchor) throw new Error("missing anchor");
        tid = await ensureThread(anchor);
        setThreadId(tid);
      }
      const { error } = await supabase
        .from("messages")
        .insert({ thread_id: tid, sender_id: user!.id, body });
      if (error) throw error;
      return tid;
    },
    onSuccess: (tid) => {
      setDraft("");
      qc.invalidateQueries({ queryKey: ["msg-list", tid] });
      qc.invalidateQueries({ queryKey: ["msg-thread", tid] });
      qc.invalidateQueries({ queryKey: ["msg-threads"] });
    },
    onError: (e: Error) => {
      if (e.message !== "empty") toast.error(e.message);
    },
  });

  const toggleResolved = useMutation({
    mutationFn: async () => {
      if (!threadId) return;
      const isResolved = !!threadQuery.data?.resolved_at;
      const { error } = await supabase
        .from("message_threads")
        .update(
          isResolved
            ? { resolved_at: null, resolved_by: null }
            : { resolved_at: new Date().toISOString(), resolved_by: user!.id },
        )
        .eq("id", threadId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["msg-thread", threadId] });
      qc.invalidateQueries({ queryKey: ["msg-threads"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleArchived = useMutation({
    mutationFn: async () => {
      if (!threadId) return;
      const isArchived = !!threadQuery.data?.archived_at;
      const { error } = await supabase
        .from("message_threads")
        .update(
          isArchived
            ? { archived_at: null, archived_by: null }
            : { archived_at: new Date().toISOString(), archived_by: user!.id },
        )
        .eq("id", threadId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["msg-thread", threadId] });
      qc.invalidateQueries({ queryKey: ["msg-threads"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const softDelete = useMutation({
    mutationFn: async (messageId: string) => {
      const { error } = await supabase
        .from("messages")
        .update({ deleted_at: new Date().toISOString(), deleted_by: user!.id })
        .eq("id", messageId);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["msg-list", threadId] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const thread = threadQuery.data;
  const isResolved = !!thread?.resolved_at;
  const isArchived = !!thread?.archived_at;

  return (
    <div className="rounded-md border border-border bg-background/40">
      {!compact && (
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">{t("msg_thread")}</span>
            {isResolved && (
              <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                <CheckCircle2 className="h-3 w-3 mr-1" /> {t("msg_resolved")}
              </Badge>
            )}
            {isArchived && (
              <Badge variant="secondary" className="text-[10px]">
                <Archive className="h-3 w-3 mr-1" /> {t("msg_archived")}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1">
            {threadId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => toggleResolved.mutate()}
                disabled={toggleResolved.isPending || isArchived}
                title={isResolved ? t("msg_reopen") : t("msg_markResolved")}
              >
                {isResolved ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
              </Button>
            )}
            {threadId && isAdmin && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => toggleArchived.mutate()}
                disabled={toggleArchived.isPending}
                title={isArchived ? t("msg_unarchive") : t("msg_archive")}
              >
                {isArchived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
              </Button>
            )}
          </div>
        </div>
      )}

      <div ref={scrollRef} className="max-h-80 overflow-y-auto px-3 py-3 space-y-2">
        {!threadId && (
          <p className="text-xs text-muted-foreground italic">{t("msg_threadAuto")}</p>
        )}
        {threadId && messages.length === 0 && (
          <p className="text-xs text-muted-foreground italic">{t("msg_empty")}</p>
        )}
        {messages.map((m) => {
          const sender = sendersQuery.data?.senders.get(m.sender_id);
          const role = sendersQuery.data?.roles.get(m.sender_id);
          const isMe = m.sender_id === user?.id;
          const senderName =
            sender && !sender.deleted_at ? sender.full_name : t("staff_deleted");
          const roleKey = roleLabelKey(role);
          const wasDeleted = !!m.deleted_at;
          return (
            <div
              key={m.id}
              className={`flex ${isMe ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                  isMe
                    ? "bg-gold/10 border border-gold/30 text-foreground"
                    : "bg-card border border-border text-foreground"
                }`}
              >
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                  <span className="font-medium text-foreground/80">{senderName}</span>
                  <span>·</span>
                  <span>{t(roleKey)}</span>
                  <span>·</span>
                  <span>
                    {new Date(m.created_at).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {wasDeleted ? (
                  <p className="text-xs italic text-muted-foreground">{t("msg_deleted")}</p>
                ) : (
                  <p className="whitespace-pre-wrap">{m.body}</p>
                )}
                {isAdmin && !wasDeleted && (
                  <button
                    type="button"
                    onClick={() => softDelete.mutate(m.id)}
                    className="mt-1 text-[10px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1"
                  >
                    <Trash2 className="h-3 w-3" /> {t("msg_softDelete")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {!isArchived && (
        <div className="border-t border-border px-3 py-2 flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("msg_writePlaceholder")}
            rows={2}
            className="min-h-[40px] resize-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (draft.trim()) sendMessage.mutate();
              }
            }}
          />
          <Button
            size="sm"
            onClick={() => sendMessage.mutate()}
            disabled={sendMessage.isPending || !draft.trim()}
          >
            <Send className="h-4 w-4 mr-1" /> {t("msg_send")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Compact "View conversation" trigger that expands to a thread inline. */
export function InlineConversation({ anchor }: { anchor: ThreadAnchor }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { hasRole } = useAuth();

  // Lookup existing thread for this anchor (best-effort) so we can show unread/resolved badges.
  const existingQuery = useQuery({
    queryKey: ["msg-existing", anchor.visit_id ?? "v0", anchor.recommendation_id ?? "r0"],
    queryFn: async () => {
      if (anchor.visit_id) {
        const { data } = await supabase
          .from("message_threads")
          .select("id, resolved_at, archived_at, last_message_at")
          .eq("visit_id", anchor.visit_id)
          .maybeSingle();
        return data;
      }
      if (anchor.recommendation_id) {
        const { data } = await supabase
          .from("message_threads")
          .select("id, resolved_at, archived_at, last_message_at")
          .is("visit_id", null)
          .eq("recommendation_id", anchor.recommendation_id)
          .maybeSingle();
        return data;
      }
      return null;
    },
  });

  const existing = existingQuery.data;
  const canAccess = hasRole("admin") || hasRole("receptionist") || hasRole("barber");
  if (!canAccess) return null;

  return (
    <div className="mt-3">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        className="text-xs"
      >
        <Eye className="h-3.5 w-3.5 mr-1" />
        {open ? t("msg_thread") : t("msg_viewConversation")}
        {existing?.resolved_at && (
          <Badge className="ml-2 bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
            {t("msg_resolved")}
          </Badge>
        )}
        {existing?.archived_at && (
          <Badge variant="secondary" className="ml-2 text-[10px]">
            {t("msg_archived")}
          </Badge>
        )}
      </Button>
      {open && (
        <div className="mt-2">
          <ConversationThread threadId={existing?.id} anchor={anchor} />
        </div>
      )}
    </div>
  );
}
