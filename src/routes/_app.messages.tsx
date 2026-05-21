import { createFileRoute, Navigate, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { format } from "date-fns";
import { CalendarIcon, X, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConversationThread } from "@/components/ConversationThread";
import { MessageSquare, User, Scissors, ClipboardCheck } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/messages")({
  component: MessagesPage,
});

type Filter = "open" | "pending" | "resolved" | "archived" | "all";

interface ThreadListRow {
  id: string;
  client_id: string;
  visit_id: string | null;
  barber_id: string | null;
  recommendation_id: string | null;
  resolved_at: string | null;
  archived_at: string | null;
  last_message_at: string;
  clients: { id: string; full_name: string } | null;
  barbers: { id: string; full_name: string; deleted_at: string | null } | null;
  sales_recommendations:
    | {
        id: string;
        recommended_service: string | null;
        status: string;
        sales_recommendation_items: { id: string; sold_status: string; products: { name: string } | null }[];
      }
    | null;
}

function MessagesPage() {
  const t = useT();
  const { hasRole } = useAuth();
  const [filter, setFilter] = useState<Filter>("open");
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);

  // Filters
  const [clientQuery, setClientQuery] = useState("");
  const [barberId, setBarberId] = useState<string>("any");
  const [receptionistId, setReceptionistId] = useState<string>("any");
  const [dateFrom, setDateFrom] = useState<Date | undefined>();
  const [dateTo, setDateTo] = useState<Date | undefined>();

  // Staff list for filter dropdowns (split by role).
  const { data: staff } = useQuery({
    queryKey: ["msg-staff-roles"],
    queryFn: async () => {
      const [{ data: barbers }, { data: roles }] = await Promise.all([
        supabase.from("barbers").select("id, full_name, deleted_at").order("full_name"),
        supabase.from("user_roles").select("user_id, role"),
      ]);
      const roleByUser = new Map<string, string>();
      (roles ?? []).forEach((r) => roleByUser.set(r.user_id, r.role));
      const barberList: { id: string; name: string }[] = [];
      const receptionList: { id: string; name: string }[] = [];
      (barbers ?? []).forEach((b) => {
        const r = roleByUser.get(b.id);
        const name = b.deleted_at ? `${b.full_name} (${t("staff_deleted")})` : b.full_name;
        if (r === "barber" || r === "admin") barberList.push({ id: b.id, name });
        if (r === "receptionist" || r === "admin") receptionList.push({ id: b.id, name });
      });
      return { barbers: barberList, receptionists: receptionList };
    },
  });

  const { data: threads, isLoading } = useQuery({
    queryKey: ["msg-threads", filter, barberId, dateFrom?.toISOString(), dateTo?.toISOString()],
    queryFn: async () => {
      let q = supabase
        .from("message_threads")
        .select(
          "id, client_id, visit_id, barber_id, recommendation_id, resolved_at, archived_at, last_message_at, clients(id, full_name), barbers!message_threads_barber_id_fkey(id, full_name, deleted_at), sales_recommendations(id, recommended_service, status, sales_recommendation_items(id, sold_status, products(name)))",
        )
        .order("last_message_at", { ascending: false });
      if (filter === "open") q = q.is("resolved_at", null).is("archived_at", null);
      else if (filter === "pending") q = q.is("resolved_at", null).is("archived_at", null);
      else if (filter === "resolved") q = q.not("resolved_at", "is", null).is("archived_at", null);
      else if (filter === "archived") q = q.not("archived_at", "is", null);
      if (barberId !== "any") q = q.eq("barber_id", barberId);
      if (dateFrom) q = q.gte("last_message_at", dateFrom.toISOString());
      if (dateTo) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        q = q.lte("last_message_at", end.toISOString());
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as ThreadListRow[];
    },
  });

  // For receptionist filter: get thread ids where the receptionist sent a message.
  const { data: receptionistThreadIds } = useQuery({
    queryKey: ["msg-receptionist-threads", receptionistId],
    enabled: receptionistId !== "any",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages")
        .select("thread_id")
        .eq("sender_id", receptionistId)
        .is("deleted_at", null);
      if (error) throw error;
      return new Set((data ?? []).map((m) => m.thread_id));
    },
  });

  const filtered = useMemo(() => {
    if (!threads) return threads;
    let list = threads;
    if (clientQuery.trim()) {
      const q = clientQuery.trim().toLowerCase();
      list = list.filter((t) => (t.clients?.full_name ?? "").toLowerCase().includes(q));
    }
    if (receptionistId !== "any" && receptionistThreadIds) {
      list = list.filter((t) => receptionistThreadIds.has(t.id));
    }
    return list;
  }, [threads, clientQuery, receptionistId, receptionistThreadIds]);

  if (!hasRole("admin") && !hasRole("receptionist")) return <Navigate to="/dashboard" />;

  const hasActiveFilters =
    clientQuery !== "" ||
    barberId !== "any" ||
    receptionistId !== "any" ||
    dateFrom !== undefined ||
    dateTo !== undefined;

  const clearFilters = () => {
    setClientQuery("");
    setBarberId("any");
    setReceptionistId("any");
    setDateFrom(undefined);
    setDateTo(undefined);
  };

  return (
    <div>
      <PageHeader title={t("msg_title")} subtitle={t("msg_history")} />

      <Card className="p-4 mb-4 bg-card border-border">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("msg_search_placeholder")}</Label>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
                placeholder={t("msg_search_placeholder")}
                className="pl-8 h-9"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("msg_filter_barber")}</Label>
            <Select value={barberId} onValueChange={setBarberId}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t("msg_filter_anyStaff")}</SelectItem>
                {staff?.barbers.map((b) => (
                  <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("msg_filter_reception")}</Label>
            <Select value={receptionistId} onValueChange={setReceptionistId}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{t("msg_filter_anyStaff")}</SelectItem>
                {staff?.receptionists.map((r) => (
                  <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">
              {t("msg_filter_dateFrom")} – {t("msg_filter_dateTo")}
            </Label>
            <div className="flex gap-1.5">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className={cn("h-9 flex-1 justify-start font-normal", !dateFrom && "text-muted-foreground")}>
                    <CalendarIcon className="h-3.5 w-3.5 mr-1.5" />
                    {dateFrom ? format(dateFrom, "PP") : t("msg_filter_dateFrom")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar mode="single" selected={dateFrom} onSelect={setDateFrom} className={cn("p-3 pointer-events-auto")} />
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className={cn("h-9 flex-1 justify-start font-normal", !dateTo && "text-muted-foreground")}>
                    <CalendarIcon className="h-3.5 w-3.5 mr-1.5" />
                    {dateTo ? format(dateTo, "PP") : t("msg_filter_dateTo")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar mode="single" selected={dateTo} onSelect={setDateTo} className={cn("p-3 pointer-events-auto")} />
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>
        {hasActiveFilters && (
          <div className="mt-3 flex justify-end">
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="h-3.5 w-3.5 mr-1" />
              {t("msg_filter_clear")}
            </Button>
          </div>
        )}
      </Card>

      <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
        <TabsList>
          <TabsTrigger value="open">{t("msg_filter_open")}</TabsTrigger>
          <TabsTrigger value="pending">{t("msg_filter_pending")}</TabsTrigger>
          <TabsTrigger value="resolved">{t("msg_filter_resolved")}</TabsTrigger>
          <TabsTrigger value="archived">{t("msg_filter_archived")}</TabsTrigger>
          <TabsTrigger value="all">{t("msg_filter_all")}</TabsTrigger>
        </TabsList>
        <TabsContent value={filter} className="mt-4">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">{t("loading")}</p>
          ) : !filtered || filtered.length === 0 ? (
            <Card className="p-8 bg-card border-border text-center text-sm text-muted-foreground">
              {t("msg_noThreads")}
            </Card>
          ) : (
            <div className="grid gap-3">
              {filtered.map((th) => {
                const isOpen = openThreadId === th.id;
                const sr = th.sales_recommendations;
                const products = sr?.sales_recommendation_items ?? [];
                const sold = products.filter((p) => p.sold_status === "sold").length;
                return (
                  <Card key={th.id} className="p-4 bg-card border-border">
                    <button
                      type="button"
                      className="w-full text-left"
                      onClick={() => setOpenThreadId(isOpen ? null : th.id)}
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <MessageSquare className="h-4 w-4 text-gold" />
                            <Link
                              to="/customers/$clientId"
                              params={{ clientId: th.client_id }}
                              className="font-medium text-foreground hover:text-gold"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {th.clients?.full_name ?? "—"}
                            </Link>
                            {th.resolved_at && (
                              <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                                {t("msg_resolved")}
                              </Badge>
                            )}
                            {th.archived_at && (
                              <Badge variant="secondary" className="text-[10px]">
                                {t("msg_archived")}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-1 grid gap-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                            <div className="flex items-center gap-1">
                              <Scissors className="h-3 w-3" />
                              <span>
                                {t("msg_context_barber")}:{" "}
                                <span className={th.barbers && !th.barbers.deleted_at ? "text-foreground" : "italic"}>
                                  {th.barbers && !th.barbers.deleted_at
                                    ? th.barbers.full_name
                                    : th.barber_id
                                      ? t("staff_deleted")
                                      : "—"}
                                </span>
                              </span>
                            </div>
                            {sr?.recommended_service && (
                              <div className="flex items-center gap-1">
                                <ClipboardCheck className="h-3 w-3" />
                                <span>
                                  {t("msg_context_service")}:{" "}
                                  <span className="text-foreground">{sr.recommended_service}</span>
                                </span>
                              </div>
                            )}
                            {products.length > 0 && (
                              <div className="flex items-center gap-1">
                                <User className="h-3 w-3" />
                                <span>
                                  {t("msg_context_products")}: {products.length} ·{" "}
                                  {t("msg_context_saleStatus")}: {sold}/{products.length}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground shrink-0">
                          {t("msg_lastActivity")}
                          <br />
                          <span className="text-foreground">
                            {new Date(th.last_message_at).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                      </div>
                    </button>
                    {isOpen && (
                      <div className="mt-3">
                        <ConversationThread threadId={th.id} />
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
