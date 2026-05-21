import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { es as esLocale, enUS } from "date-fns/locale";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, type AppRole } from "@/lib/auth-context";
import { useT, useI18n } from "@/lib/i18n";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Send, MoreHorizontal, Trash2, Megaphone, AlertTriangle, Info, Bot, Sparkles, FileBarChart, Pencil, Archive, Eye, EyeOff, Hash, Radio, Users, Activity, Bell, Package, Smile, Calendar, ShoppingBag, Crown } from "lucide-react";
import { ClosingSummaryCard } from "@/components/ClosingSummaryCard";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { format } from "date-fns";

export const Route = createFileRoute("/_app/comunicacion-interna")({
  component: InternalCommsPage,
});

type MsgType = "general" | "alert" | "operational" | "inventory" | "daily_closing";
type RoleFilter = "all" | "admin" | "receptionist" | "barber";
type TypeFilter = "all" | MsgType;

interface InternalMessage {
  id: string;
  title: string;
  content: string;
  type: MsgType;
  is_important: boolean;
  created_by: string | null;
  created_at: string;
  source?: "user" | "system" | null;
  priority?: "info" | "warning" | "critical" | null;
  icon?: string | null;
  visible_to_roles?: AppRole[] | null;
  metadata?: { barber_id?: string; barber_scoped?: boolean } | null;
  edited_at?: string | null;
  edited_by?: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
}

interface AuthorInfo {
  full_name: string;
  role: AppRole | "staff";
}

const TYPE_META: Record<MsgType, { icon: typeof Megaphone; tone: string; labelKey: "ic_tag_announcement" | "ic_tag_alert" | "ic_tag_note" }> = {
  general: { icon: Megaphone, tone: "text-gold", labelKey: "ic_tag_announcement" },
  alert: { icon: AlertTriangle, tone: "text-destructive", labelKey: "ic_tag_alert" },
  operational: { icon: Info, tone: "text-primary", labelKey: "ic_tag_note" },
  inventory: { icon: Info, tone: "text-primary", labelKey: "ic_tag_note" },
  daily_closing: { icon: FileBarChart, tone: "text-primary", labelKey: "ic_tag_note" },
};

function detectMessageType(text: string): MsgType {
  const lower = text.toLowerCase();
  if (/(alerta|alert|urgente|urgent|cuidado|warning|⚠)/.test(lower)) return "alert";
  if (/(anuncio|announcement|aviso|reunión|meeting|importante|📢)/.test(lower)) return "general";
  return "operational";
}

function initials(name: string | null | undefined): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

function roleLabel(role: AppRole | "staff", t: ReturnType<typeof useT>): string {
  if (role === "admin") return t("staff_role_admin");
  if (role === "barber") return t("staff_role_barber");
  if (role === "receptionist") return t("staff_role_receptionist");
  return "Staff";
}

type ActivityKind =
  | "product_sale" | "appointment_completed" | "appointment_cancelled"
  | "ai_recommendation" | "vip_milestone" | "low_stock" | "barber_milestone";

const ACTIVITY_THEME: Record<ActivityKind, { ring: string; bg: string; tint: string; label: string }> = {
  product_sale:          { ring: "ring-emerald-500/40", bg: "bg-emerald-500/10",  tint: "from-emerald-500/15", label: "Venta" },
  appointment_completed: { ring: "ring-primary/40",     bg: "bg-primary/10",      tint: "from-primary/15",     label: "Servicio" },
  appointment_cancelled: { ring: "ring-destructive/40", bg: "bg-destructive/10",  tint: "from-destructive/15", label: "Cancelación" },
  ai_recommendation:     { ring: "ring-violet-500/40",  bg: "bg-violet-500/10",   tint: "from-violet-500/15",  label: "IA" },
  vip_milestone:         { ring: "ring-gold/50",        bg: "bg-gold/10",         tint: "from-gold/20",        label: "VIP" },
  low_stock:             { ring: "ring-amber-500/50",   bg: "bg-amber-500/10",    tint: "from-amber-500/15",   label: "Inventario" },
  barber_milestone:      { ring: "ring-gold/40",        bg: "bg-gold/10",         tint: "from-gold/15",        label: "Hito" },
};

function InternalCommsPage() {
  const { user, hasRole } = useAuth();
  const t = useT();
  const { lang } = useI18n();
  const qc = useQueryClient();
  const dateLocale = lang === "en" ? enUS : esLocale;

  const [draft, setDraft] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const feedEndRef = useRef<HTMLDivElement>(null);
  const lastSeenIdRef = useRef<string | null>(null);
  const isAdmin = hasRole("admin");

  const messagesQuery = useQuery({
    queryKey: ["internal_messages_feed", isAdmin && showArchived],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("internal_messages")
        .select("id,title,content,type,is_important,created_by,created_at,source,priority,icon,visible_to_roles,metadata,edited_at,edited_by,archived_at,archived_by")
        .order("created_at", { ascending: true })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as InternalMessage[];
    },
  });

  const readsQuery = useQuery({
    queryKey: ["internal_message_reads", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("internal_message_reads")
        .select("message_id")
        .eq("user_id", user!.id);
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.message_id));
    },
  });

  const messages = messagesQuery.data ?? [];
  const reads = readsQuery.data ?? new Set<string>();

  // Author info (name + role) — include editors and archivers as well
  const authorIds = useMemo(() => {
    const s = new Set<string>();
    for (const m of messages) {
      if (m.created_by) s.add(m.created_by);
      if (m.edited_by) s.add(m.edited_by);
      if (m.archived_by) s.add(m.archived_by);
    }
    return Array.from(s);
  }, [messages]);

  const authorsQuery = useQuery({
    queryKey: ["ic_authors", authorIds.sort().join(",")],
    enabled: authorIds.length > 0,
    queryFn: async () => {
      const [{ data: barbers }, { data: roles }] = await Promise.all([
        supabase.from("barbers").select("id, full_name").in("id", authorIds),
        supabase.from("user_roles").select("user_id, role").in("user_id", authorIds),
      ]);
      const map = new Map<string, AuthorInfo>();
      const roleByUser = new Map<string, AppRole>();
      // Prefer admin > receptionist > barber for primary role display
      const priority: AppRole[] = ["admin", "receptionist", "barber"];
      for (const r of roles ?? []) {
        const existing = roleByUser.get(r.user_id);
        if (!existing || priority.indexOf(r.role as AppRole) < priority.indexOf(existing)) {
          roleByUser.set(r.user_id, r.role as AppRole);
        }
      }
      for (const b of barbers ?? []) {
        map.set(b.id, { full_name: b.full_name, role: roleByUser.get(b.id) ?? "staff" });
      }
      return map;
    },
  });

  // Realtime subscription + new-message toast
  useEffect(() => {
    const channel = supabase
      .channel("internal_messages_feed")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "internal_messages" },
        (payload) => {
          const newMsg = payload.new as InternalMessage;
          if (newMsg.created_by !== user?.id) {
            toast(t("ic_newMessageToast"));
          }
          qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
          qc.invalidateQueries({ queryKey: ["internal_unread_count"] });
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "internal_messages" },
        () => {
          qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
          qc.invalidateQueries({ queryKey: ["internal_unread_count"] });
          qc.invalidateQueries({ queryKey: ["ic_profile_activity"] });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "internal_messages" },
        () => {
          qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
          qc.invalidateQueries({ queryKey: ["ic_profile_activity"] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc, user?.id, t]);

  const sendMutation = useMutation({
    mutationFn: async (text: string) => {
      if (!user?.id) throw new Error("Not authenticated");
      const trimmed = text.trim();
      if (!trimmed) return;
      const type = detectMessageType(trimmed);
      const title = trimmed.length > 80 ? trimmed.slice(0, 77) + "…" : trimmed;
      const { error } = await supabase.from("internal_messages").insert({
        title,
        content: trimmed,
        type,
        is_important: type === "alert",
        created_by: user.id,
        visible_to_roles: ["admin", "receptionist", "barber"],
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setDraft("");
      qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const markReadMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      if (!user?.id || ids.length === 0) return;
      const rows = ids.map((message_id) => ({ message_id, user_id: user.id }));
      const { error } = await supabase
        .from("internal_message_reads")
        .upsert(rows, { onConflict: "message_id,user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["internal_message_reads", user?.id] });
      qc.invalidateQueries({ queryKey: ["internal_unread_count"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("internal_messages").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("ic_deleted"));
      qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const editMutation = useMutation({
    mutationFn: async ({ id, content }: { id: string; content: string }) => {
      const trimmed = content.trim();
      if (!trimmed) throw new Error("Empty");
      const title = trimmed.length > 80 ? trimmed.slice(0, 77) + "…" : trimmed;
      const { error } = await supabase
        .from("internal_messages")
        .update({ content: trimmed, title })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      setEditingId(null);
      setEditDraft("");
      toast.success(t("ic_msgUpdated"));
      qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const archiveMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("internal_messages")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("ic_msgArchived"));
      qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
      qc.invalidateQueries({ queryKey: ["internal_unread_count"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const runAlertsMutation = useMutation({
    mutationFn: async (includeEod: boolean) => {
      const { data, error } = await supabase.rpc(
        "run_system_alerts" as never,
        { p_include_eod: includeEod } as never,
      );
      if (error) throw error;
      return data as unknown as { posted: number; pending: number };
    },
    onSuccess: (res) => {
      const n = res?.posted ?? 0;
      if (n > 0) toast.success(t("ic_alertsPosted").replace("{n}", String(n)));
      else toast(t("ic_noNewAlerts"));
      qc.invalidateQueries({ queryKey: ["internal_messages_feed"] });
      qc.invalidateQueries({ queryKey: ["internal_unread_count"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    if (!user?.id || messagesQuery.isLoading || readsQuery.isLoading) return;
    const unreadIds = messages.filter((m) => !reads.has(m.id)).map((m) => m.id);
    if (unreadIds.length > 0) markReadMutation.mutate(unreadIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messagesQuery.isLoading, readsQuery.isLoading, user?.id, messages.length]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (messages.length === 0) return;
    const lastId = messages[messages.length - 1].id;
    if (lastSeenIdRef.current !== lastId) {
      lastSeenIdRef.current = lastId;
      feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages]);

  // Filtered view
  const visibleMessages = useMemo(() => {
    const isRecep = hasRole("receptionist");
    const isBarber = hasRole("barber");
    return messages.filter((m) => {
      // Hide archived for non-admins, and for admins unless they opt in
      if (m.archived_at) {
        if (!isAdmin) return false;
        if (!showArchived) return false;
      }
      // Financial closing summaries are admin-only (defense-in-depth; RLS also enforces this)
      if (m.type === "daily_closing" && !isAdmin) return false;
      // Role-based visibility (defense-in-depth; RLS already enforces this)
      const allowed = m.visible_to_roles ?? ["admin", "receptionist", "barber"];
      const userMatchesRole =
        isAdmin ||
        (isRecep && allowed.includes("receptionist")) ||
        (isBarber && allowed.includes("barber"));
      if (!userMatchesRole) return false;

      // Per-barber scoping: messages tagged with metadata.barber_scoped + barber_id
      // are only shown to admin, reception, or that specific barber.
      if (m.metadata?.barber_scoped && m.metadata?.barber_id) {
        if (!isAdmin && !isRecep && m.metadata.barber_id !== user?.id) return false;
      }

      if (typeFilter !== "all" && m.type !== typeFilter) return false;
      if (roleFilter !== "all") {
        const author = m.created_by ? authorsQuery.data?.get(m.created_by) : null;
        if (!author || author.role !== roleFilter) return false;
      }
      return true;
    });
  }, [messages, typeFilter, roleFilter, authorsQuery.data, hasRole, user?.id, isAdmin, showArchived]);

  const handleSend = () => {
    if (!draft.trim() || sendMutation.isPending) return;
    sendMutation.mutate(draft);
  };

  // ============ Derived ops widgets data ============
  const unreadCount = useMemo(
    () => visibleMessages.filter((m) => !reads.has(m.id) && m.created_by !== user?.id).length,
    [visibleMessages, reads, user?.id],
  );
  const todayCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return messages.filter((m) => new Date(m.created_at) >= today).length;
  }, [messages]);
  const activeAuthors = useMemo(() => {
    const since = Date.now() - 1000 * 60 * 60 * 12;
    const map = new Map<string, { name: string; role: AppRole | "staff"; lastAt: string }>();
    for (const m of messages) {
      if (!m.created_by || m.source === "system") continue;
      if (new Date(m.created_at).getTime() < since) continue;
      const a = authorsQuery.data?.get(m.created_by);
      if (!a) continue;
      const cur = map.get(m.created_by);
      if (!cur || new Date(m.created_at) > new Date(cur.lastAt)) {
        map.set(m.created_by, { name: a.full_name, role: a.role, lastAt: m.created_at });
      }
    }
    return Array.from(map.entries()).slice(0, 6);
  }, [messages, authorsQuery.data]);
  const lastSystemAlert = useMemo(
    () => [...messages].reverse().find((m) => m.source === "system"),
    [messages],
  );

  // ============ Live ops queries ============
  const todayISO = useMemo(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString();
  }, []);
  const todayDateStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, []);

  const opsAppointments = useQuery({
    queryKey: ["ic_ops_appointments", todayDateStr],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("appointments")
        .select("id", { count: "exact", head: true })
        .eq("appointment_date", todayDateStr);
      if (error) throw error;
      return count ?? 0;
    },
    refetchInterval: 60_000,
  });

  const opsWaiting = useQuery({
    queryKey: ["ic_ops_waiting"],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("tickets")
        .select("id", { count: "exact", head: true })
        .in("status", ["open", "ready"]);
      if (error) throw error;
      return count ?? 0;
    },
    refetchInterval: 30_000,
  });

  const opsSalesToday = useQuery({
    queryKey: ["ic_ops_sales_today", todayISO],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("closed_sales")
        .select("total_amount, barber_id")
        .gte("closed_at", todayISO);
      if (error) throw error;
      const total = (data ?? []).reduce((s, r) => s + Number(r.total_amount ?? 0), 0);
      const byBarber = new Map<string, number>();
      for (const r of data ?? []) {
        if (!r.barber_id) continue;
        byBarber.set(r.barber_id, (byBarber.get(r.barber_id) ?? 0) + Number(r.total_amount ?? 0));
      }
      let topId: string | null = null; let topAmt = 0;
      for (const [id, amt] of byBarber) if (amt > topAmt) { topAmt = amt; topId = id; }
      return { total, count: data?.length ?? 0, topBarberId: topId, topBarberAmt: topAmt };
    },
    refetchInterval: 60_000,
  });

  const opsLowStock = useQuery({
    queryKey: ["ic_ops_low_stock"],
    enabled: isAdmin || hasRole("receptionist"),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, stock_qty, low_stock_threshold")
        .eq("is_active", true);
      if (error) throw error;
      return (data ?? []).filter((p) => (p.stock_qty ?? 0) <= (p.low_stock_threshold ?? 3));
    },
    refetchInterval: 120_000,
  });

  const topBarberName = useMemo(() => {
    const id = opsSalesToday.data?.topBarberId;
    if (!id) return null;
    return authorsQuery.data?.get(id)?.full_name ?? null;
  }, [opsSalesToday.data, authorsQuery.data]);

  const channels: Array<{ key: TypeFilter; label: string; icon: typeof Hash; count: number; tone?: string }> = [
    { key: "all", label: t("ic_channel_all"), icon: Radio, count: visibleMessages.length },
    { key: "general", label: t("ic_channel_announcements"), icon: Megaphone, count: messages.filter((m) => m.type === "general").length, tone: "text-gold" },
    { key: "alert", label: t("ic_channel_alerts"), icon: AlertTriangle, count: messages.filter((m) => m.type === "alert").length, tone: "text-destructive" },
    { key: "operational", label: t("ic_channel_operational"), icon: Hash, count: messages.filter((m) => m.type === "operational").length },
    { key: "inventory", label: t("ic_channel_inventory"), icon: Package, count: messages.filter((m) => m.type === "inventory").length },
    ...(isAdmin ? [{ key: "daily_closing" as TypeFilter, label: t("ic_channel_closing"), icon: FileBarChart, count: messages.filter((m) => m.type === "daily_closing").length }] : []),
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-9rem)] md:h-[calc(100vh-5rem)] -mx-2 md:-mx-4">
      {/* Cinematic header */}
      <div className="relative px-4 md:px-6 pt-4 pb-3 border-b border-border/60 overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_0%,hsl(var(--gold)/0.08),transparent_60%)]" />
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span className="text-[10px] uppercase tracking-[0.2em] text-emerald-500/90 font-semibold">{t("ic_liveNow")}</span>
            </div>
            <h1 className="font-display text-2xl md:text-3xl text-foreground mt-1">{t("ic_title")}</h1>
            <p className="text-xs text-muted-foreground mt-0.5">{t("ic_subtitle")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(hasRole("admin") || hasRole("receptionist")) && (
              <>
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => runAlertsMutation.mutate(false)} disabled={runAlertsMutation.isPending}>
                  <Sparkles className="h-3.5 w-3.5" />{t("ic_runAlerts")}
                </Button>
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => runAlertsMutation.mutate(true)} disabled={runAlertsMutation.isPending}>
                  <FileBarChart className="h-3.5 w-3.5" />{t("ic_runEod")}
                </Button>
              </>
            )}
            {isAdmin && (
              <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={() => setShowArchived((v) => !v)}>
                {showArchived ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showArchived ? t("ic_hideArchived") : t("ic_showArchived")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 3-column hub */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[220px_1fr_280px] gap-0">
        {/* LEFT: channels */}
        <aside className="hidden lg:flex flex-col border-r border-border/60 bg-background/40 backdrop-blur-sm">
          <div className="px-4 py-3 text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70 font-semibold">
            {t("ic_channels")}
          </div>
          <nav className="px-2 space-y-0.5">
            {channels.map((c) => {
              const Icon = c.icon;
              const active = typeFilter === c.key;
              return (
                <button
                  key={c.key}
                  onClick={() => setTypeFilter(c.key)}
                  className={cn(
                    "group w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-sm transition-all",
                    active
                      ? "bg-gold/10 text-foreground shadow-[inset_2px_0_0_0_hsl(var(--gold))]"
                      : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                  )}
                >
                  <Icon className={cn("h-3.5 w-3.5", active ? "text-gold" : c.tone ?? "text-muted-foreground/60")} />
                  <span className="flex-1 text-left truncate">{c.label}</span>
                  {c.count > 0 && (
                    <span className={cn("text-[10px] tabular-nums px-1.5 py-0.5 rounded", active ? "bg-gold/20 text-gold" : "bg-muted/60 text-muted-foreground")}>
                      {c.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mt-6 px-4 py-3 text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70 font-semibold">
            {t("ic_filters")}
          </div>
          <div className="px-3 space-y-2">
            <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as RoleFilter)}>
              <SelectTrigger className="h-8 w-full text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("ic_filter_role")}: {t("ic_filter_all")}</SelectItem>
                <SelectItem value="admin">{t("staff_role_admin")}</SelectItem>
                <SelectItem value="receptionist">{t("staff_role_receptionist")}</SelectItem>
                <SelectItem value="barber">{t("staff_role_barber")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </aside>

        {/* CENTER: live feed */}
        <section className="flex flex-col min-h-0 bg-gradient-to-b from-background/0 via-background/0 to-background/40">
          {/* Mobile channel selector */}
          <div className="lg:hidden px-4 py-2 border-b border-border/60 flex gap-2 overflow-x-auto">
            {channels.map((c) => {
              const Icon = c.icon;
              const active = typeFilter === c.key;
              return (
                <button
                  key={c.key}
                  onClick={() => setTypeFilter(c.key)}
                  className={cn(
                    "shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs border transition-colors",
                    active ? "border-gold/50 bg-gold/10 text-gold" : "border-border text-muted-foreground",
                  )}
                >
                  <Icon className="h-3 w-3" />{c.label}
                  {c.count > 0 && <span className="tabular-nums opacity-70">{c.count}</span>}
                </button>
              );
            })}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-6 py-4 space-y-2">
            {messagesQuery.isLoading && (
              <div className="text-sm text-muted-foreground text-center py-8">{t("loading")}</div>
            )}

            {!messagesQuery.isLoading && visibleMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center py-12">
                <div className="relative mb-4">
                  <div className="absolute inset-0 blur-2xl bg-gold/20 rounded-full" />
                  <Megaphone className="relative h-12 w-12 text-gold/60" />
                </div>
                <div className="font-display text-xl text-foreground">{t("ic_emptyTitle")}</div>
                <div className="text-sm text-muted-foreground mt-1">{t("ic_emptySubtitle")}</div>
              </div>
            )}

            {visibleMessages.map((m, idx) => {
              const meta = TYPE_META[m.type];
              const Icon = meta.icon;
              const isUnread = !reads.has(m.id);
              const isSystem = m.source === "system";
              const priority = m.priority ?? "info";
              const author = m.created_by ? authorsQuery.data?.get(m.created_by) : null;
              const authorName = isSystem ? "Sistema" : (author?.full_name ?? t("unknown"));
              const authorRole = author?.role ?? "staff";
              const isMine = !isSystem && m.created_by === user?.id;
              const isArchived = !!m.archived_at;
              const canEdit = !isSystem && !isArchived && (isAdmin || isMine);
              const canArchive = !isArchived && (isAdmin || (!isSystem && isMine));
              const canDelete = isAdmin;
              const editorName = m.edited_by ? (authorsQuery.data?.get(m.edited_by)?.full_name ?? t("unknown")) : null;
              const archiverName = m.archived_by ? (authorsQuery.data?.get(m.archived_by)?.full_name ?? t("unknown")) : null;
              const isEditing = editingId === m.id;
              const prev = visibleMessages[idx - 1];
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
              const activityKind = (m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>).activity_kind : null) as ActivityKind | null;
              const activityTheme = activityKind && ACTIVITY_THEME[activityKind] ? ACTIVITY_THEME[activityKind] : null;

              return (
                <div key={m.id}>
                  {newDay && (
                    <div className="flex items-center gap-3 my-4">
                      <div className="flex-1 h-px bg-border/60" />
                      <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70">
                        {format(new Date(m.created_at), "EEEE d MMM", { locale: dateLocale })}
                      </span>
                      <div className="flex-1 h-px bg-border/60" />
                    </div>
                  )}
                  <div
                    className={cn(
                      "group relative flex items-start gap-3 rounded-xl p-3 md:p-4 transition-all border overflow-hidden animate-fade-in",
                      "hover:bg-card/60 hover:border-border",
                      isUnread && !isMine && !isArchived
                        ? "bg-card/40 border-gold/20 shadow-[0_0_0_1px_hsl(var(--gold)/0.1),0_8px_30px_-12px_hsl(var(--gold)/0.25)]"
                        : "bg-card/20 border-transparent",
                      m.type === "alert" && !isArchived && "bg-destructive/5 border-destructive/30",
                      isSystem && !isArchived && priority === "critical" && "bg-destructive/10 border-destructive/40",
                      isSystem && !isArchived && priority === "warning" && "bg-amber-500/5 border-amber-500/30",
                      activityTheme && !isArchived && activityTheme.bg,
                      isArchived && "opacity-50",
                    )}
                  >
                    {activityTheme && !isArchived && (
                      <div className={cn("pointer-events-none absolute -top-12 -left-12 h-32 w-32 rounded-full blur-3xl bg-gradient-to-br to-transparent opacity-40", activityTheme.tint)} />
                    )}
                    {isUnread && !isMine && !isArchived && (
                      <span className="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-gradient-to-b from-gold via-gold/60 to-transparent" />
                    )}

                    {/* Avatar */}
                    <div className="relative shrink-0">
                      <div
                        className={cn(
                          "flex h-10 w-10 items-center justify-center rounded-full text-xs font-semibold ring-2 transition-shadow",
                          activityTheme
                            ? cn(activityTheme.bg, activityTheme.ring, "text-foreground")
                            : isSystem
                              ? priority === "critical"
                                ? "bg-destructive/15 text-destructive ring-destructive/40"
                                : priority === "warning"
                                  ? "bg-amber-500/15 text-amber-500 ring-amber-500/40"
                                  : "bg-primary/15 text-primary ring-primary/40"
                              : isMine
                                ? "bg-gradient-to-br from-gold/30 to-gold/10 text-gold ring-gold/40 shadow-[0_0_18px_-4px_hsl(var(--gold)/0.5)]"
                                : "bg-gradient-to-br from-muted to-muted/40 text-foreground/80 ring-border",
                        )}
                      >
                        {isSystem ? (m.icon ? <span className="text-base">{m.icon}</span> : <Bot className="h-4 w-4" />) : initials(authorName)}
                      </div>
                      {!isSystem && (
                        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-background" />
                      )}
                      {activityTheme && (
                        <span className={cn("absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background animate-pulse", activityTheme.bg.replace("/10","/80"))} />
                      )}
                    </div>

                    {/* Content */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-semibold text-sm text-foreground">{authorName}</span>
                        {isSystem ? (
                          <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0 h-4 uppercase tracking-wide gap-1",
                            priority === "critical" && "border-destructive/50 text-destructive",
                            priority === "warning" && "border-amber-500/50 text-amber-500",
                            priority === "info" && "border-primary/40 text-primary")}>
                            <Bot className="h-3 w-3" />{t("ic_systemBadge")}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 uppercase tracking-wide">{roleLabel(authorRole, t)}</Badge>
                        )}
                        <Badge variant="secondary" className={cn("text-[10px] px-1.5 py-0 h-4 gap-1", meta.tone)}>
                          <Icon className="h-3 w-3" />{t(meta.labelKey)}
                        </Badge>
                        {m.edited_at && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 gap-1 text-muted-foreground">
                            <Pencil className="h-3 w-3" />{t("ic_edited")}
                          </Badge>
                        )}
                        {isArchived && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 gap-1 text-muted-foreground">
                            <Archive className="h-3 w-3" />{t("ic_archived")}
                          </Badge>
                        )}
                        {isUnread && !isMine && !isArchived && (
                          <span className="relative inline-flex">
                            <span className="absolute inline-flex h-2 w-2 rounded-full bg-gold opacity-75 animate-ping" />
                            <span className="relative inline-flex h-2 w-2 rounded-full bg-gold" />
                          </span>
                        )}
                        <span className="ml-auto text-[11px] text-muted-foreground/70 tabular-nums">
                          {formatDistanceToNow(new Date(m.created_at), { addSuffix: true, locale: dateLocale })}
                        </span>
                        {(canEdit || canArchive || canDelete) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="icon" variant="ghost" className="h-6 w-6 opacity-0 group-hover:opacity-100">
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {canEdit && <DropdownMenuItem onClick={() => { setEditingId(m.id); setEditDraft(m.content); }}><Pencil className="h-3.5 w-3.5 mr-2" />{t("ic_edit")}</DropdownMenuItem>}
                              {canArchive && <DropdownMenuItem onClick={() => archiveMutation.mutate(m.id)}><Archive className="h-3.5 w-3.5 mr-2" />{t("ic_archive")}</DropdownMenuItem>}
                              {canDelete && <DropdownMenuItem className="text-destructive" onClick={() => deleteMutation.mutate(m.id)}><Trash2 className="h-3.5 w-3.5 mr-2" />{t("ic_delete")}</DropdownMenuItem>}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="mt-2 space-y-2">
                          <Textarea value={editDraft} onChange={(e) => setEditDraft(e.target.value)} maxLength={1000} rows={3} className="text-sm" />
                          <div className="flex gap-2">
                            <Button size="sm" onClick={() => editMutation.mutate({ id: m.id, content: editDraft })} disabled={!editDraft.trim() || editMutation.isPending}>{t("ic_save")}</Button>
                            <Button size="sm" variant="ghost" onClick={() => { setEditingId(null); setEditDraft(""); }}>{t("ic_cancel")}</Button>
                          </div>
                        </div>
                      ) : m.type === "daily_closing" && m.metadata && typeof m.metadata === "object" ? (
                        <div className="mt-2"><ClosingSummaryCard title={m.title} metadata={m.metadata as Parameters<typeof ClosingSummaryCard>[0]["metadata"]} createdAt={m.created_at} /></div>
                      ) : (
                        <p className={cn("mt-1 text-sm leading-relaxed whitespace-pre-wrap break-words",
                          isArchived && "line-through text-muted-foreground",
                          !isArchived && (isUnread && !isMine ? "text-foreground" : "text-foreground/85"))}>
                          {m.content}
                        </p>
                      )}

                      {isAdmin && m.edited_at && editorName && (
                        <p className="mt-1 text-[11px] text-muted-foreground/70 italic">{t("ic_editedBy").replace("{name}", editorName).replace("{date}", format(new Date(m.edited_at), "Pp", { locale: dateLocale }))}</p>
                      )}
                      {isAdmin && m.archived_at && archiverName && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground/70 italic">{t("ic_archivedBy").replace("{name}", archiverName).replace("{date}", format(new Date(m.archived_at), "Pp", { locale: dateLocale }))}</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={feedEndRef} />
          </div>

          {/* Composer */}
          <div className="border-t border-border/60 bg-gradient-to-b from-background/40 to-background/80 backdrop-blur-md px-3 md:px-6 py-3 space-y-2">
            {/* Quick actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground/60 mr-1">{t("ic_quickActions")}</span>
              <button
                type="button"
                onClick={() => setDraft((d) => (d ? d + " " : "") + "⚠ Alerta a recepción: ")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] border border-destructive/30 text-destructive hover:bg-destructive/10 transition"
              >
                <AlertTriangle className="h-3 w-3" /> {t("ic_qa_alertReception")}
              </button>
              <button
                type="button"
                onClick={() => setDraft((d) => (d ? d + " " : "") + "💈 Equipo, ")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] border border-border text-muted-foreground hover:text-foreground hover:border-foreground/40 transition"
              >
                <Users className="h-3 w-3" /> {t("ic_qa_notifyTeam")}
              </button>
              <button
                type="button"
                onClick={() => setDraft((d) => (d ? d + " " : "") + "📢 Anuncio: ")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] border border-gold/30 text-gold hover:bg-gold/10 transition"
              >
                <Megaphone className="h-3 w-3" /> {t("ic_qa_announcement")}
              </button>
              <div className="ml-auto flex items-center gap-1">
                {["👍","🔥","💈","👏","⚠️","⭐"].map((e) => (
                  <button
                    key={e}
                    type="button"
                    onClick={() => setDraft((d) => d + e)}
                    className="h-6 w-6 rounded-md hover:bg-muted/60 transition text-sm leading-none"
                    aria-label={t("ic_emoji")}
                  >{e}</button>
                ))}
              </div>
            </div>

            <div className="flex items-end gap-2 rounded-2xl border border-border bg-card/60 px-3 py-2 focus-within:border-gold/50 focus-within:shadow-[0_0_0_3px_hsl(var(--gold)/0.12),0_10px_40px_-12px_hsl(var(--gold)/0.25)] transition-all">
              <Smile className="h-4 w-4 text-muted-foreground/50 shrink-0 mb-1.5" />
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                placeholder={t("ic_inputPlaceholder")}
                rows={1}
                className="flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0 px-0 min-h-[36px] max-h-32 resize-none text-sm leading-relaxed"
                maxLength={1000}
              />
              <Button
                onClick={handleSend}
                disabled={!draft.trim() || sendMutation.isPending}
                size="icon"
                className="h-9 w-9 shrink-0 rounded-xl bg-gradient-to-br from-gold to-gold/80 text-gold-foreground hover:from-gold hover:to-gold shadow-[0_0_24px_-4px_hsl(var(--gold)/0.7)] disabled:opacity-40 disabled:shadow-none transition-all hover:scale-105 active:scale-95"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
            <div className="text-[10px] text-muted-foreground/60 px-1">{t("ic_composerHint")}</div>
          </div>
        </section>

        {/* RIGHT: live ops widgets */}
        <aside className="hidden lg:flex flex-col gap-3 border-l border-border/60 bg-background/40 p-4 overflow-y-auto">
          <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground/70 font-semibold flex items-center gap-1.5">
            <Activity className="h-3 w-3" />{t("ic_liveOps")}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Card className="relative overflow-hidden p-3 bg-card/60 border-border/60 hover:border-gold/30 transition-colors">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground"><Bell className="h-3 w-3" />{t("ic_unreadCount")}</div>
              <div className="font-display text-2xl text-gold mt-1 tabular-nums">{unreadCount}</div>
            </Card>
            <Card className="p-3 bg-card/60 border-border/60 hover:border-gold/30 transition-colors">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground"><Megaphone className="h-3 w-3" />{t("ic_todayMessages")}</div>
              <div className="font-display text-2xl text-foreground mt-1 tabular-nums">{todayCount}</div>
            </Card>
            <Card className="p-3 bg-card/60 border-border/60 hover:border-primary/30 transition-colors">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground"><Calendar className="h-3 w-3" />{t("ic_apptsToday")}</div>
              <div className="font-display text-2xl text-foreground mt-1 tabular-nums">{opsAppointments.data ?? "—"}</div>
            </Card>
            <Card className="p-3 bg-card/60 border-border/60 hover:border-emerald-500/30 transition-colors">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground"><Users className="h-3 w-3" />{t("ic_clientsWaiting")}</div>
              <div className="font-display text-2xl text-emerald-400 mt-1 tabular-nums">{opsWaiting.data ?? "—"}</div>
            </Card>
          </div>

          {/* Sales today */}
          <Card className="relative overflow-hidden p-3 bg-gradient-to-br from-emerald-500/10 via-card/60 to-card/60 border-emerald-500/20">
            <div className="absolute -top-8 -right-8 h-20 w-20 rounded-full bg-emerald-500/20 blur-3xl" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-emerald-400/90 font-semibold"><ShoppingBag className="h-3 w-3" />{t("ic_salesToday")}</div>
              <span className="text-[10px] text-muted-foreground tabular-nums">{opsSalesToday.data?.count ?? 0}</span>
            </div>
            <div className="font-display text-2xl text-foreground mt-1 tabular-nums">
              ₡{Math.round(opsSalesToday.data?.total ?? 0).toLocaleString("es-CR")}
            </div>
            {topBarberName && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Crown className="h-3 w-3 text-gold" />
                <span className="text-gold/90 font-medium">{topBarberName}</span>
                <span className="ml-auto tabular-nums">₡{Math.round(opsSalesToday.data?.topBarberAmt ?? 0).toLocaleString("es-CR")}</span>
              </div>
            )}
          </Card>

          {/* Low stock */}
          {(isAdmin || hasRole("receptionist")) && (
            <Card className={cn(
              "p-3 bg-card/60 border-border/60",
              (opsLowStock.data?.length ?? 0) > 0 && "border-amber-500/40 bg-amber-500/5"
            )}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground"><Package className="h-3 w-3" />{t("ic_lowStock")}</div>
                {(opsLowStock.data?.length ?? 0) > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 tabular-nums">{opsLowStock.data!.length}</span>
                )}
              </div>
              {!opsLowStock.data || opsLowStock.data.length === 0 ? (
                <p className="text-[11px] text-muted-foreground/70 italic">—</p>
              ) : (
                <ul className="space-y-1">
                  {opsLowStock.data.slice(0, 4).map((p) => (
                    <li key={p.id} className="flex items-center justify-between text-[11px]">
                      <span className="truncate text-foreground/90 mr-2">{p.name}</span>
                      <span className="tabular-nums text-amber-400 shrink-0">{p.stock_qty}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card className="p-3 bg-card/60 border-border/60">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground mb-2"><Users className="h-3 w-3" />{t("ic_onlineTeam")}</div>
            {activeAuthors.length === 0 ? (
              <p className="text-xs text-muted-foreground/70 italic">—</p>
            ) : (
              <div className="space-y-1.5">
                {activeAuthors.map(([id, a]) => (
                  <div key={id} className="flex items-center gap-2">
                    <div className="relative">
                      <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-semibold text-foreground/80 ring-1 ring-border">{initials(a.name)}</div>
                      <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-background" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-foreground truncate">{a.name}</div>
                      <div className="text-[10px] text-muted-foreground">{roleLabel(a.role, t)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-3 bg-card/60 border-border/60">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground mb-2"><AlertTriangle className="h-3 w-3" />{t("ic_lastSystemAlert")}</div>
            {lastSystemAlert ? (
              <div>
                <p className="text-xs text-foreground line-clamp-3">{lastSystemAlert.title}</p>
                <p className="text-[10px] text-muted-foreground mt-1">{formatDistanceToNow(new Date(lastSystemAlert.created_at), { addSuffix: true, locale: dateLocale })}</p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground/70 italic">{t("ic_noSystemAlert")}</p>
            )}
          </Card>

          <Card className="relative overflow-hidden p-4 bg-gradient-to-br from-gold/10 via-card/60 to-card/60 border-gold/20">
            <div className="absolute -top-10 -right-10 h-24 w-24 rounded-full bg-gold/20 blur-3xl" />
            <div className="text-[10px] uppercase tracking-wider text-gold/80 font-semibold">{t("ic_pulse")}</div>
            <div className="font-display text-3xl text-foreground mt-1 tabular-nums">{messages.length}</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">{t("ic_recentActivity")}</div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
