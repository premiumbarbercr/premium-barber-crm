import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Search,
  User,
  ChevronRight,
  UserPlus,
  Sparkles,
  Calendar,
  Clock,
  Receipt,
  TrendingUp,
  Scissors,
  ShoppingBag,
  Activity,
} from "lucide-react";
import { ActiveTicketCard } from "@/components/ActiveTicketCard";
import { NewClientDialog } from "@/components/NewClientDialog";
import { formatCRC } from "@/lib/currency";
import { displayPhone } from "@/lib/phone-privacy";

export const Route = createFileRoute("/_app/pos-barber")({
  component: PosBarberPage,
});

interface ClientLite {
  id: string;
  full_name: string;
  phone: string | null;
}

interface ActiveTicketLite {
  id: string;
  client_id: string;
  status: string;
  total_amount: number;
}

interface ApptLite {
  id: string;
  client_id: string;
  start_time: string;
  end_time: string;
  status: string;
  notes: string | null;
}

function todayCR(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const STATUS_META: Record<string, { keyTone: string; labelKey: keyof typeof STATUS_LABEL }> = {
  scheduled: { keyTone: "bg-sky-500/15 text-sky-300 border-sky-500/30", labelKey: "scheduled" },
  arrived: { keyTone: "bg-blue-500/15 text-blue-300 border-blue-500/30", labelKey: "arrived" },
  in_service: { keyTone: "bg-orange-500/15 text-orange-300 border-orange-500/30", labelKey: "in_service" },
  ready_to_charge: { keyTone: "bg-gold/15 text-gold border-gold/40", labelKey: "ready" },
  completed: { keyTone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30", labelKey: "completed" },
};
const STATUS_LABEL = {
  scheduled: "bs_status_scheduled",
  arrived: "bs_status_arrived",
  in_service: "bs_status_in_service",
  ready: "bs_status_ready",
  completed: "bs_status_completed",
} as const;

function PosBarberPage() {
  const t = useT();
  const { hasRole, hasAnyRole, roles, user, profile } = useAuth();
  const qc = useQueryClient();
  const canUse = hasAnyRole(["admin", "barber"]);
  const isReceptionOnly = hasRole("receptionist") && !hasRole("barber") && !hasRole("admin");
  const isAdmin = hasRole("admin");
  const [query, setQuery] = useState("");
  const [selectedClient, setSelectedClient] = useState<ClientLite | null>(null);
  const [newClientOpen, setNewClientOpen] = useState(false);
  const today = todayCR();

  const trimmedQuery = query.trim();
  const isPhoneQuery = /\d/.test(trimmedQuery);

  // Today's appointments for this barber
  const { data: appts } = useQuery({
    queryKey: ["bs-appts", today, user?.id, isAdmin],
    enabled: canUse && !!user,
    queryFn: async (): Promise<ApptLite[]> => {
      let q = supabase
        .from("appointments")
        .select("id, client_id, start_time, end_time, status, notes, barber_id")
        .eq("appointment_date", today)
        .order("start_time");
      if (!isAdmin) q = q.eq("barber_id", user!.id);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as ApptLite[];
    },
    refetchInterval: 30_000,
  });

  // Active tickets for this barber
  const { data: activeTickets } = useQuery({
    queryKey: ["bs-active-tickets", user?.id, isAdmin],
    enabled: canUse && !!user,
    queryFn: async (): Promise<ActiveTicketLite[]> => {
      let q = supabase
        .from("tickets")
        .select("id, client_id, status, total_amount, barber_id, created_at")
        .in("status", ["open", "ready_to_charge"])
        .order("created_at", { ascending: false });
      if (!isAdmin) q = q.eq("barber_id", user!.id);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as ActiveTicketLite[];
    },
    refetchInterval: 20_000,
  });

  // Today's commission estimate (closed sales for this barber)
  const { data: perf } = useQuery({
    queryKey: ["bs-perf", today, user?.id],
    enabled: canUse && !!user,
    queryFn: async () => {
      const from = `${today}T00:00:00-06:00`;
      const to = `${today}T23:59:59-06:00`;
      const { data } = await supabase
        .from("closed_sales")
        .select("client_id, total_commission, closed_sale_items(kind, qty)")
        .eq("barber_id", user!.id)
        .gte("closed_at", from)
        .lte("closed_at", to);
      const rows = data ?? [];
      const commission = rows.reduce((s, r) => s + Number(r.total_commission ?? 0), 0);
      const clients = new Set(rows.map((r) => r.client_id)).size;
      let services = 0;
      let products = 0;
      rows.forEach((r) => {
        (r.closed_sale_items ?? []).forEach((it: { kind: string; qty: number }) => {
          if (it.kind === "service") services += Number(it.qty ?? 0);
          if (it.kind === "product") products += Number(it.qty ?? 0);
        });
      });
      return { commission, clients, services, products };
    },
    refetchInterval: 60_000,
  });

  // Search clients (when typing)
  const { data: searchClients } = useQuery({
    queryKey: ["bs-clients", trimmedQuery],
    enabled: canUse && trimmedQuery.length > 0,
    queryFn: async (): Promise<ClientLite[]> => {
      let q = supabase.from("clients").select("id, full_name, phone").order("full_name").limit(20);
      if (isPhoneQuery) {
        q = q.or(`full_name.ilike.%${trimmedQuery}%,phone.ilike.%${trimmedQuery}%`);
      } else {
        q = q.ilike("full_name", `%${trimmedQuery}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as ClientLite[];
    },
  });

  // Resolve clients referenced by appointments + active tickets
  const referencedClientIds = useMemo(() => {
    const ids = new Set<string>();
    (appts ?? []).forEach((a) => ids.add(a.client_id));
    (activeTickets ?? []).forEach((t) => ids.add(t.client_id));
    return Array.from(ids);
  }, [appts, activeTickets]);

  const { data: queueClients } = useQuery({
    queryKey: ["bs-queue-clients", referencedClientIds.sort().join(",")],
    enabled: canUse && referencedClientIds.length > 0,
    queryFn: async (): Promise<ClientLite[]> => {
      const { data, error } = await supabase
        .from("clients")
        .select("id, full_name, phone")
        .in("id", referencedClientIds);
      if (error) throw error;
      return (data ?? []) as ClientLite[];
    },
  });

  const clientLookup = useMemo(() => {
    const map = new Map<string, ClientLite>();
    [...(queueClients ?? []), ...(searchClients ?? [])].forEach((c) => map.set(c.id, c));
    if (selectedClient) map.set(selectedClient.id, selectedClient);
    return map;
  }, [queueClients, searchClients, selectedClient]);

  // Build unified queue (appointments + walk-in active tickets without appointments)
  const queue = useMemo(() => {
    const ticketByClient = new Map<string, ActiveTicketLite>();
    (activeTickets ?? []).forEach((t) => ticketByClient.set(t.client_id, t));

    const items: Array<{
      key: string;
      client_id: string;
      time: string | null;
      status: string;
      ticket?: ActiveTicketLite;
      apptId?: string;
    }> = [];

    (appts ?? []).forEach((a) => {
      const ticket = ticketByClient.get(a.client_id);
      let status = a.status;
      if (ticket?.status === "ready_to_charge") status = "ready_to_charge";
      else if (ticket?.status === "open" && status !== "in_service") status = "in_service";
      items.push({
        key: `appt-${a.id}`,
        client_id: a.client_id,
        time: a.start_time?.slice(0, 5) ?? null,
        status,
        ticket,
        apptId: a.id,
      });
    });

    // Walk-ins: tickets without any appointment in the list
    const apptClientIds = new Set((appts ?? []).map((a) => a.client_id));
    (activeTickets ?? []).forEach((tk) => {
      if (!apptClientIds.has(tk.client_id)) {
        items.push({
          key: `tk-${tk.id}`,
          client_id: tk.client_id,
          time: null,
          status: tk.status === "ready_to_charge" ? "ready_to_charge" : "in_service",
          ticket: tk,
        });
      }
    });

    return items;
  }, [appts, activeTickets]);

  const filteredQueue = useMemo(() => {
    if (!trimmedQuery) return queue;
    const q = trimmedQuery.toLowerCase();
    return queue.filter((it) => {
      const c = clientLookup.get(it.client_id);
      if (!c) return false;
      return (
        c.full_name.toLowerCase().includes(q) ||
        (c.phone ?? "").replace(/\D/g, "").includes(q.replace(/\D/g, ""))
      );
    });
  }, [queue, trimmedQuery, clientLookup]);

  const nextAppt = useMemo(
    () => (appts ?? []).find((a) => a.status === "scheduled") ?? null,
    [appts],
  );

  const handleSelectClient = (clientId: string) => {
    const c = clientLookup.get(clientId);
    if (c) setSelectedClient(c);
  };

  if (isReceptionOnly) return <Navigate to="/reception" replace />;
  if (!canUse) return <Navigate to="/dashboard" replace />;

  const apptsCount = (appts ?? []).length;
  const completedToday = perf?.services ?? 0;
  const commissionToday = perf?.commission ?? 0;
  const showSearchResults = trimmedQuery.length > 0 && (searchClients ?? []).length > 0 && filteredQueue.length === 0;

  return (
    <div className="p-4 md:p-6 space-y-6">
      <PageHeader
        title={t("bs_title")}
        subtitle={t("bs_subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-full border border-gold/30 bg-gold/5 px-3 py-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs text-foreground/80">{profile?.full_name ?? t("bs_status_online")}</span>
            </div>
            <StatPill icon={<Calendar className="h-3.5 w-3.5" />} label={t("bs_today_appts")} value={String(apptsCount)} />
            <StatPill icon={<Scissors className="h-3.5 w-3.5" />} label={t("bs_today_done")} value={String(completedToday)} />
            <StatPill icon={<TrendingUp className="h-3.5 w-3.5" />} label={t("bs_today_commission")} value={formatCRC(commissionToday)} tone="gold" />
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[340px_1fr_320px]">
        {/* LEFT — Queue */}
        <Card className="p-4 space-y-4 bg-card border-border lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-display text-base text-foreground">{t("bs_queue_title")}</h3>
              <Badge variant="outline" className="border-gold/30 text-gold">
                {queue.length}
              </Badge>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("ticket_searchClient")}
                className="pl-9"
                inputMode={isPhoneQuery ? "tel" : "text"}
              />
            </div>
          </div>

          <div className="space-y-2">
            {filteredQueue.length === 0 && !trimmedQuery && (
              <div className="rounded-md border border-dashed border-border bg-background/30 px-3 py-6 text-center text-xs text-muted-foreground">
                {t("bs_queue_empty")}
              </div>
            )}

            {filteredQueue.map((it) => {
              const c = clientLookup.get(it.client_id);
              const meta = STATUS_META[it.status] ?? STATUS_META.scheduled;
              const isSelected = selectedClient?.id === it.client_id;
              return (
                <button
                  key={it.key}
                  onClick={() => handleSelectClient(it.client_id)}
                  className={
                    "w-full text-left rounded-lg border p-3 transition-all " +
                    (isSelected
                      ? "border-gold bg-gold/10 shadow-[0_0_24px_-8px_hsl(var(--gold)/0.6)]"
                      : "border-border bg-background/40 hover:bg-background/70 hover:border-gold/30")
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground truncate">
                          {c?.full_name ?? "—"}
                        </span>
                      </div>
                      {c?.phone && (
                        <div className="text-[11px] text-muted-foreground">
                          {displayPhone(c.phone, roles)}
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                        {it.time && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {it.time}
                          </span>
                        )}
                        {it.ticket && (
                          <span className="inline-flex items-center gap-1 text-gold">
                            <Receipt className="h-3 w-3" />
                            {formatCRC(Number(it.ticket.total_amount ?? 0))}
                          </span>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  </div>
                  <div className="mt-2">
                    <span className={"inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium " + meta.keyTone}>
                      {t(STATUS_LABEL[meta.labelKey])}
                    </span>
                  </div>
                </button>
              );
            })}

            {/* Search results that aren't already in the queue */}
            {showSearchResults && (
              <div className="pt-2 border-t border-border space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground px-1">
                  {t("search")}
                </div>
                {(searchClients ?? []).map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedClient(c)}
                    className="w-full flex items-center justify-between gap-2 rounded-md border border-border bg-background/40 px-3 py-2 hover:bg-background/60 text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-sm truncate">{c.full_name}</div>
                      {c.phone && (
                        <div className="text-[11px] text-muted-foreground">
                          {displayPhone(c.phone, roles)}
                        </div>
                      )}
                    </div>
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {trimmedQuery && filteredQueue.length === 0 && (searchClients ?? []).length === 0 && (
              <div className="rounded-md border border-dashed border-border bg-background/30 px-3 py-4 text-center space-y-2">
                <p className="text-xs text-muted-foreground">{t("ticket_noClientFound")}</p>
                <Button size="sm" onClick={() => setNewClientOpen(true)} className="bg-gold text-background hover:bg-gold/90">
                  <UserPlus className="h-4 w-4 mr-2" />
                  {t("ticket_createNewClient")}
                </Button>
              </div>
            )}
          </div>

          <Button
            variant="outline"
            className="w-full border-gold/40 text-gold hover:bg-gold/10 hover:text-gold"
            onClick={() => setNewClientOpen(true)}
          >
            <UserPlus className="h-4 w-4 mr-2" />
            {t("bs_walkin")}
          </Button>
        </Card>

        {/* CENTER — Active workspace */}
        <div className="space-y-4 min-w-0">
          {selectedClient ? (
            <>
              <Card className="p-5 bg-gradient-to-br from-card to-card/60 border-border">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      {t("nav_customers")}
                    </div>
                    <Link
                      to="/customers/$clientId"
                      params={{ clientId: selectedClient.id }}
                      className="font-display text-2xl text-foreground hover:text-gold transition-colors"
                    >
                      {selectedClient.full_name}
                    </Link>
                    {selectedClient.phone && (
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {displayPhone(selectedClient.phone, roles)}
                      </div>
                    )}
                  </div>
                  <Link to="/analysis">
                    <Button
                      variant="outline"
                      className="border-gold/40 text-gold hover:bg-gold/10 hover:text-gold"
                    >
                      <Sparkles className="h-4 w-4 mr-2" />
                      {t("pos_aiAnalyze")}
                    </Button>
                  </Link>
                </div>
              </Card>
              <ActiveTicketCard
                clientId={selectedClient.id}
                clientName={selectedClient.full_name}
              />
            </>
          ) : (
            <Card className="p-10 text-center bg-gradient-to-br from-card to-card/40 border-border">
              <div className="mx-auto w-14 h-14 rounded-full bg-gold/10 border border-gold/30 flex items-center justify-center mb-4">
                <User className="h-6 w-6 text-gold" />
              </div>
              <h3 className="font-display text-xl text-foreground mb-1">
                {t("bs_select_to_start")}
              </h3>
              <p className="text-sm text-muted-foreground mb-6">{t("bs_subtitle")}</p>

              {nextAppt && (
                <div className="mx-auto max-w-sm rounded-lg border border-gold/30 bg-gold/5 p-4 mb-6 text-left">
                  <div className="text-[10px] uppercase tracking-wider text-gold mb-1">
                    {t("bs_next_appt")}
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="text-sm text-foreground font-medium">
                      {clientLookup.get(nextAppt.client_id)?.full_name ?? "—"}
                    </div>
                    <div className="text-xs text-muted-foreground inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {nextAppt.start_time?.slice(0, 5)}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2 justify-center">
                <Button onClick={() => setNewClientOpen(true)} className="bg-gold text-background hover:bg-gold/90">
                  <UserPlus className="h-4 w-4 mr-2" />
                  {t("bs_create_walkin")}
                </Button>
                <Link to="/agenda">
                  <Button variant="outline">
                    <Calendar className="h-4 w-4 mr-2" />
                    {t("bs_open_agenda")}
                  </Button>
                </Link>
              </div>
            </Card>
          )}
        </div>

        {/* RIGHT — Performance & AI */}
        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <Card className="p-4 bg-gradient-to-br from-card to-card/60 border-border">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="h-4 w-4 text-gold" />
              <h3 className="font-display text-sm text-foreground">{t("bs_my_performance")}</h3>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <PerfTile label={t("bs_today_done")} value={String(perf?.services ?? 0)} icon={<Scissors className="h-3.5 w-3.5" />} />
              <PerfTile label={t("bs_clients_attended")} value={String(perf?.clients ?? 0)} icon={<User className="h-3.5 w-3.5" />} />
              <PerfTile label={t("bs_products_sold")} value={String(perf?.products ?? 0)} icon={<ShoppingBag className="h-3.5 w-3.5" />} />
              <PerfTile label={t("bs_today_commission")} value={formatCRC(perf?.commission ?? 0)} icon={<TrendingUp className="h-3.5 w-3.5" />} tone="gold" />
            </div>
            {nextAppt && (
              <div className="mt-3 pt-3 border-t border-border">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                  {t("bs_next_appt")}
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-foreground truncate">
                    {clientLookup.get(nextAppt.client_id)?.full_name ?? "—"}
                  </span>
                  <span className="text-gold inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {nextAppt.start_time?.slice(0, 5)}
                  </span>
                </div>
              </div>
            )}
          </Card>

          <Card className="p-4 bg-card border-border">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="h-4 w-4 text-gold" />
              <h3 className="font-display text-sm text-foreground">{t("pos_aiAnalyze")}</h3>
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              {t("bs_subtitle")}
            </p>
            <Link to="/analysis">
              <Button className="w-full bg-gold text-background hover:bg-gold/90">
                <Sparkles className="h-4 w-4 mr-2" />
                {t("pos_aiAnalyze")}
              </Button>
            </Link>
          </Card>
        </aside>
      </div>

      <NewClientDialog
        open={newClientOpen}
        onOpenChange={setNewClientOpen}
        quickMode
        initialName={isPhoneQuery ? "" : trimmedQuery}
        initialPhone={isPhoneQuery ? trimmedQuery : ""}
        onCreated={(c) => {
          setSelectedClient(c);
          setQuery("");
          qc.invalidateQueries({ queryKey: ["bs-clients"] });
        }}
      />
    </div>
  );
}

function StatPill({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: "gold";
}) {
  return (
    <div
      className={
        "flex items-center gap-2 rounded-full border px-3 py-1.5 " +
        (tone === "gold"
          ? "border-gold/40 bg-gold/10"
          : "border-border bg-background/40")
      }
    >
      <span className={tone === "gold" ? "text-gold" : "text-muted-foreground"}>{icon}</span>
      <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className={"text-xs font-semibold " + (tone === "gold" ? "text-gold" : "text-foreground")}>
        {value}
      </span>
    </div>
  );
}

function PerfTile({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone?: "gold";
}) {
  return (
    <div
      className={
        "rounded-md border p-2.5 " +
        (tone === "gold" ? "border-gold/30 bg-gold/5" : "border-border bg-background/40")
      }
    >
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className={"mt-1 text-sm font-semibold " + (tone === "gold" ? "text-gold" : "text-foreground")}>
        {value}
      </div>
    </div>
  );
}
