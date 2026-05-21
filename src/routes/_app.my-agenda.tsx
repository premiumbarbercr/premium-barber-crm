import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Calendar, Clock, User, Scissors, ShoppingBag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatCRC } from "@/lib/currency";

export const Route = createFileRoute("/_app/my-agenda")({
  component: MyAgendaPage,
});

interface AgendaTicket {
  id: string;
  status: string;
  appointment_time: string;
  appointment_date: string;
  total_amount: number;
  client_id: string;
  client_name: string;
  service_labels: string[];
  product_labels: string[];
  source: "ticket" | "closed_sale";
}

function todayCR(): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(new Date()); // YYYY-MM-DD
}

function MyAgendaPage() {
  const t = useT();
  const { user, hasAnyRole, hasRole } = useAuth();
  const canView = hasAnyRole(["admin", "barber"]);
  const isAdmin = hasRole("admin");
  const [date, setDate] = useState<string>(todayCR());

  const { data: agenda, isLoading } = useQuery({
    queryKey: ["barber-agenda", date, user?.id, isAdmin],
    enabled: canView && !!user,
    queryFn: async (): Promise<AgendaTicket[]> => {
      // Active tickets (open / ready_to_charge / cancelled) for this date
      let tq = supabase
        .from("tickets")
        .select(
          "id, status, appointment_date, appointment_time, total_amount, client_id, barber_id, ticket_items(kind, label)",
        )
        .eq("appointment_date", date);
      if (!isAdmin) tq = tq.eq("barber_id", user!.id);
      const { data: ticketRows, error: tErr } = await tq;
      if (tErr) throw tErr;

      // Closed sales for this date (paid). We use closed_at::date in CR.
      let csq = supabase
        .from("closed_sales")
        .select(
          "id, closed_at, total_amount, client_id, barber_id, ticket_id, closed_sale_items(kind, label)",
        )
        .gte("closed_at", `${date}T00:00:00-06:00`)
        .lte("closed_at", `${date}T23:59:59-06:00`);
      if (!isAdmin) csq = csq.eq("barber_id", user!.id);
      const { data: saleRows, error: sErr } = await csq;
      if (sErr) throw sErr;

      // Filter out tickets that already became closed sales (avoid duplicates)
      const closedTicketIds = new Set(
        (saleRows ?? []).map((s) => s.ticket_id).filter(Boolean) as string[],
      );

      // Get appointment_time from tickets for closed sales
      const saleTicketIds = Array.from(closedTicketIds);
      const ticketTimeMap = new Map<string, string>();
      if (saleTicketIds.length > 0) {
        const { data: tt } = await supabase
          .from("tickets")
          .select("id, appointment_time")
          .in("id", saleTicketIds);
        (tt ?? []).forEach((r) => ticketTimeMap.set(r.id, r.appointment_time));
      }

      const clientIds = Array.from(
        new Set([
          ...(ticketRows ?? []).map((r) => r.client_id),
          ...(saleRows ?? []).map((r) => r.client_id),
        ]),
      );
      const cmap = new Map<string, string>();
      if (clientIds.length > 0) {
        const { data: cs } = await supabase
          .from("clients")
          .select("id, full_name")
          .in("id", clientIds);
        (cs ?? []).forEach((c) => cmap.set(c.id, c.full_name));
      }

      const fromTickets: AgendaTicket[] = (ticketRows ?? [])
        .filter((r) => !closedTicketIds.has(r.id))
        .map((r) => ({
          id: r.id,
          status: r.status,
          appointment_date: r.appointment_date,
          appointment_time: r.appointment_time,
          total_amount: Number(r.total_amount ?? 0),
          client_id: r.client_id,
          client_name: cmap.get(r.client_id) ?? "—",
          service_labels: (r.ticket_items ?? [])
            .filter((i) => i.kind === "service")
            .map((i) => i.label),
          product_labels: (r.ticket_items ?? [])
            .filter((i) => i.kind === "product")
            .map((i) => i.label),
          source: "ticket",
        }));

      const fromSales: AgendaTicket[] = (saleRows ?? []).map((r) => ({
        id: r.id,
        status: "paid",
        appointment_date: date,
        appointment_time:
          (r.ticket_id && ticketTimeMap.get(r.ticket_id)) ??
          new Date(r.closed_at as string).toLocaleTimeString("en-GB", {
            timeZone: "America/Costa_Rica",
            hour: "2-digit",
            minute: "2-digit",
          }),
        total_amount: Number(r.total_amount ?? 0),
        client_id: r.client_id,
        client_name: cmap.get(r.client_id) ?? "—",
        service_labels: (r.closed_sale_items ?? [])
          .filter((i) => i.kind === "service")
          .map((i) => i.label),
        product_labels: (r.closed_sale_items ?? [])
          .filter((i) => i.kind === "product")
          .map((i) => i.label),
        source: "closed_sale",
      }));

      return [...fromTickets, ...fromSales].sort((a, b) =>
        a.appointment_time.localeCompare(b.appointment_time),
      );
    },
  });

  const totals = useMemo(() => {
    const items = agenda ?? [];
    return {
      count: items.length,
      revenue: items
        .filter((i) => i.status === "paid")
        .reduce((s, i) => s + i.total_amount, 0),
    };
  }, [agenda]);

  if (!canView) return <Navigate to="/dashboard" replace />;

  return (
    <div className="p-4 md:p-6 space-y-6">
      <PageHeader title={t("agenda_title")} subtitle={t("agenda_subtitle")} />

      <Card className="p-4 flex items-center gap-4 flex-wrap bg-card border-border">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-gold" />
          <label className="text-sm text-muted-foreground">
            {t("agenda_pickDate")}
          </label>
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-9 w-44"
          />
        </div>
        <div className="ml-auto text-sm text-muted-foreground">
          {totals.count} · <span className="text-gold">{formatCRC(totals.revenue)}</span>
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-6 text-sm text-muted-foreground">…</Card>
      ) : (agenda ?? []).length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground bg-card border-border">
          {t("agenda_empty")}
        </Card>
      ) : (
        <div className="space-y-2">
          {(agenda ?? []).map((it) => (
            <Card
              key={`${it.source}-${it.id}`}
              className="p-4 bg-card border-border flex items-center gap-4 flex-wrap"
            >
              <div className="flex items-center gap-2 min-w-[90px]">
                <Clock className="h-4 w-4 text-gold" />
                <span className="font-mono text-sm">
                  {(it.appointment_time ?? "").slice(0, 5)}
                </span>
              </div>
              <div className="flex items-center gap-2 min-w-[160px]">
                <User className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm">{it.client_name}</span>
              </div>
              <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
                {it.service_labels.length > 0 && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Scissors className="h-3 w-3" />
                    <span>{it.service_labels.join(", ")}</span>
                  </div>
                )}
                {it.product_labels.length > 0 && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <ShoppingBag className="h-3 w-3" />
                    <span>{it.product_labels.join(", ")}</span>
                  </div>
                )}
              </div>
              <StatusBadge status={it.status} />
              <div className="text-sm text-gold font-display min-w-[100px] text-right">
                {formatCRC(it.total_amount)}
              </div>
            </Card>
          ))}
        </div>
      )}

      <p className="text-xs text-muted-foreground text-right">
        {format(new Date(`${date}T12:00:00`), "PPP")}
      </p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const t = useT();
  const cfg: Record<string, { label: string; cls: string }> = {
    open: {
      label: t("agenda_status_in_progress"),
      cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    },
    ready_to_charge: {
      label: t("agenda_status_ready"),
      cls: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    },
    paid: {
      label: t("agenda_status_paid"),
      cls: "bg-sky-500/15 text-sky-400 border-sky-500/30",
    },
    cancelled: {
      label: t("agenda_status_cancelled"),
      cls: "bg-destructive/15 text-destructive border-destructive/30",
    },
  };
  const c = cfg[status] ?? { label: status, cls: "bg-muted/30 text-muted-foreground" };
  return <Badge className={c.cls}>{c.label}</Badge>;
}
