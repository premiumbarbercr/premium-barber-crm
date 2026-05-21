import { useMemo, useState } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Gift, Search, Plus, Download, AlertTriangle, Clock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCRC } from "@/lib/currency";
import { SellGiftCardDialog } from "@/components/SellGiftCardDialog";
import {
  GiftCardDetailDialog,
  type GiftCardRow,
} from "@/components/GiftCardDetailDialog";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/gift-cards")({
  component: GiftCardsPage,
});

type Filter =
  | "all"
  | "active"
  | "partial"
  | "redeemed"
  | "expired"
  | "cancelled"
  | "with_balance";

type ExpiringFilter = "any" | "7" | "15" | "30";

type DisplayStatus =
  | "active"
  | "partial"
  | "redeemed"
  | "expired"
  | "cancelled";

const HIGH_BALANCE_THRESHOLD = 50_000; // CRC

function daysUntil(iso: string) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

function deriveDisplayStatus(r: GiftCardRow): DisplayStatus {
  if (r.status === "cancelled") return "cancelled";
  if (r.status === "redeemed") return "redeemed";
  if (new Date(r.expires_at) < new Date() && r.status === "active") return "expired";
  if (
    r.status === "active" &&
    Number(r.remaining_amount) < Number(r.initial_amount) &&
    Number(r.remaining_amount) > 0
  )
    return "partial";
  return "active";
}

function GiftCardsPage() {
  const { hasAnyRole } = useAuth();
  const canView = hasAnyRole(["admin", "receptionist"]);
  const [filter, setFilter] = useState<Filter>("all");
  const [expiring, setExpiring] = useState<ExpiringFilter>("any");
  const [search, setSearch] = useState("");
  const [sellOpen, setSellOpen] = useState(false);
  const [detail, setDetail] = useState<GiftCardRow | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["gift-cards"],
    enabled: canView,
    queryFn: async (): Promise<GiftCardRow[]> => {
      const { data, error } = await supabase
        .from("gift_cards")
        .select(
          "id, code, type, initial_amount, remaining_amount, services_json, status, expires_at, sold_at, sold_by, sold_payment_method, sold_to_client_id, redeemed_at, redeemed_by, notes",
        )
        .order("sold_at", { ascending: false })
        .limit(1000);
      if (error) throw error;

      const rows = (data ?? []) as GiftCardRow[];
      const userIds = Array.from(
        new Set(
          rows.flatMap((r) => [r.sold_by, r.redeemed_by]).filter((v): v is string => !!v),
        ),
      );
      const clientIds = Array.from(
        new Set(rows.map((r) => r.sold_to_client_id).filter((v): v is string => !!v)),
      );
      const [barbersRes, clientsRes] = await Promise.all([
        userIds.length
          ? supabase.from("barbers").select("id, full_name").in("id", userIds)
          : Promise.resolve({ data: [], error: null }),
        clientIds.length
          ? supabase.from("clients").select("id, full_name").in("id", clientIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      const bmap = new Map(
        ((barbersRes.data as Array<{ id: string; full_name: string }>) ?? []).map((b) => [
          b.id,
          b.full_name,
        ]),
      );
      const cmap = new Map(
        ((clientsRes.data as Array<{ id: string; full_name: string }>) ?? []).map((c) => [
          c.id,
          c.full_name,
        ]),
      );
      return rows.map((r) => ({
        ...r,
        derived_status:
          deriveDisplayStatus(r) === "partial"
            ? "active"
            : (deriveDisplayStatus(r) as GiftCardRow["derived_status"]),
        sold_by_name: r.sold_by ? bmap.get(r.sold_by) ?? null : null,
        redeemed_by_name: r.redeemed_by ? bmap.get(r.redeemed_by) ?? null : null,
        client_name: r.sold_to_client_id ? cmap.get(r.sold_to_client_id) ?? null : null,
      }));
    },
  });

  const enriched = useMemo(
    () => (data ?? []).map((r) => ({ row: r, ds: deriveDisplayStatus(r) })),
    [data],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return enriched.filter(({ row: r, ds }) => {
      // status filter
      if (filter === "active" && ds !== "active") return false;
      if (filter === "partial" && ds !== "partial") return false;
      if (filter === "redeemed" && ds !== "redeemed") return false;
      if (filter === "expired" && ds !== "expired") return false;
      if (filter === "cancelled" && ds !== "cancelled") return false;
      if (
        filter === "with_balance" &&
        !(Number(r.remaining_amount) > 0 && (ds === "active" || ds === "partial"))
      )
        return false;

      // expiring filter
      if (expiring !== "any") {
        if (ds !== "active" && ds !== "partial") return false;
        const d = daysUntil(r.expires_at);
        const max = Number(expiring);
        if (!(d >= 0 && d <= max)) return false;
      }

      if (!term) return true;
      return (
        r.code.toLowerCase().includes(term) ||
        (r.client_name ?? "").toLowerCase().includes(term)
      );
    });
  }, [enriched, filter, expiring, search]);

  const counts = useMemo(() => {
    const c = { all: 0, active: 0, partial: 0, redeemed: 0, expired: 0, cancelled: 0, with_balance: 0 };
    enriched.forEach(({ row: r, ds }) => {
      c.all++;
      c[ds]++;
      if (Number(r.remaining_amount) > 0 && (ds === "active" || ds === "partial"))
        c.with_balance++;
    });
    return c;
  }, [enriched]);

  const metrics = useMemo(() => {
    const totalSold = enriched.length;
    const totalInitial = enriched.reduce(
      (s, { row }) => s + Number(row.initial_amount || 0),
      0,
    );
    const outstanding = enriched
      .filter(({ ds }) => ds === "active" || ds === "partial")
      .reduce((s, { row }) => s + Number(row.remaining_amount || 0), 0);
    const redeemed = totalInitial - outstanding -
      enriched
        .filter(({ ds }) => ds === "cancelled")
        .reduce((s, { row }) => s + Number(row.remaining_amount || 0), 0);
    const redemptionRate = totalInitial > 0 ? (redeemed / totalInitial) * 100 : 0;
    return { totalSold, totalInitial, outstanding, redeemed, redemptionRate };
  }, [enriched]);

  const exportCSV = () => {
    const headers = [
      "Código",
      "Tipo",
      "Estado",
      "Valor original",
      "Saldo restante",
      "Vendida",
      "Expira",
      "Días restantes",
      "Vendida por",
      "Cliente",
      "Método pago",
      "Canjeada",
    ];
    const rows = filtered.map(({ row: r, ds }) => [
      r.code,
      r.type === "amount" ? "Monto" : "Servicios",
      ds,
      Number(r.initial_amount).toFixed(2),
      Number(r.remaining_amount).toFixed(2),
      new Date(r.sold_at).toISOString().slice(0, 10),
      new Date(r.expires_at).toISOString().slice(0, 10),
      String(daysUntil(r.expires_at)),
      r.sold_by_name ?? "",
      r.client_name ?? "",
      r.sold_payment_method ?? "",
      r.redeemed_at ? new Date(r.redeemed_at).toISOString().slice(0, 10) : "",
    ]);
    const csv = [headers, ...rows]
      .map((row) =>
        row
          .map((v) => {
            const s = String(v ?? "");
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(","),
      )
      .join("\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gift-cards-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!canView) return <Navigate to="/dashboard" />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="🎁 Gift Cards"
        subtitle="Historial, saldo, alertas y administración de gift cards."
      />

      {/* Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">Vendidas</div>
          <div className="text-2xl font-display">{metrics.totalSold}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Total emitido
          </div>
          <div className="text-2xl font-display">{formatCRC(metrics.totalInitial)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Total canjeado
          </div>
          <div className="text-2xl font-display text-emerald-300">
            {formatCRC(Math.max(0, metrics.redeemed))}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Saldo pendiente
          </div>
          <div className="text-2xl font-display text-gold">
            {formatCRC(metrics.outstanding)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Tasa de canje
          </div>
          <div className="text-2xl font-display">
            {metrics.redemptionRate.toFixed(1)}%
          </div>
        </Card>
      </div>

      {/* Filters bar — tablet-first: large touch targets */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} className="min-w-0">
          <TabsList className="flex-wrap h-auto gap-1 p-1">
            <TabsTrigger value="all" className="h-10 px-3 text-sm">Todas ({counts.all})</TabsTrigger>
            <TabsTrigger value="active" className="h-10 px-3 text-sm">Activas ({counts.active})</TabsTrigger>
            <TabsTrigger value="partial" className="h-10 px-3 text-sm">Parciales ({counts.partial})</TabsTrigger>
            <TabsTrigger value="with_balance" className="h-10 px-3 text-sm">Con saldo ({counts.with_balance})</TabsTrigger>
            <TabsTrigger value="redeemed" className="h-10 px-3 text-sm">Canjeadas ({counts.redeemed})</TabsTrigger>
            <TabsTrigger value="expired" className="h-10 px-3 text-sm">Expiradas ({counts.expired})</TabsTrigger>
            <TabsTrigger value="cancelled" className="h-10 px-3 text-sm">Canceladas ({counts.cancelled})</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={expiring} onValueChange={(v) => setExpiring(v as ExpiringFilter)}>
            <SelectTrigger className="h-12 w-48 text-sm">
              <Clock className="h-4 w-4 mr-1" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Cualquier expiración</SelectItem>
              <SelectItem value="7">Expiran en ≤ 7 días</SelectItem>
              <SelectItem value="15">Expiran en ≤ 15 días</SelectItem>
              <SelectItem value="30">Expiran en ≤ 30 días</SelectItem>
            </SelectContent>
          </Select>
          <div className="relative flex-1 min-w-[180px] lg:flex-initial">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Código o cliente..."
              className="pl-9 h-12 text-base lg:w-64"
            />
          </div>
          <Button variant="outline" onClick={exportCSV} className="h-12 px-4 gap-1.5 text-sm">
            <Download className="h-4 w-4" /> CSV
          </Button>
          <Button onClick={() => setSellOpen(true)} className="h-12 px-5 gap-1.5 text-sm font-semibold shadow-[0_0_24px_-6px_var(--gold)]">
            <Plus className="h-5 w-5" /> Vender gift card
          </Button>
        </div>
      </div>


      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Código</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead className="text-right">Valor original</TableHead>
              <TableHead className="text-right">Restante</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Vendida</TableHead>
              <TableHead>Expira</TableHead>
              <TableHead>Alertas</TableHead>
              <TableHead>Cliente</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground py-8">
                  Cargando...
                </TableCell>
              </TableRow>
            )}
            {!isLoading && filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground py-8">
                  <Gift className="h-8 w-8 mx-auto mb-2 opacity-40" />
                  Sin gift cards.
                </TableCell>
              </TableRow>
            )}
            {filtered.map(({ row: r, ds }) => {
              const days = daysUntil(r.expires_at);
              const expiringSoon = (ds === "active" || ds === "partial") && days >= 0 && days <= 15;
              const isExpired = ds === "expired";
              const highBalance =
                (ds === "active" || ds === "partial") &&
                Number(r.remaining_amount) >= HIGH_BALANCE_THRESHOLD;
              const unused =
                ds === "active" &&
                Number(r.remaining_amount) === Number(r.initial_amount) &&
                Math.ceil((Date.now() - new Date(r.sold_at).getTime()) / (1000 * 60 * 60 * 24)) >= 30;

              const tone =
                ds === "active"
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                  : ds === "partial"
                    ? "bg-sky-500/15 text-sky-300 border-sky-500/40"
                    : ds === "redeemed"
                      ? "bg-zinc-500/15 text-zinc-300 border-zinc-500/40"
                      : ds === "expired"
                        ? "bg-destructive/15 text-destructive border-destructive/40"
                        : "bg-amber-500/15 text-amber-300 border-amber-500/40";

              return (
                <TableRow
                  key={r.id}
                  className={cn(
                    "cursor-pointer hover:bg-muted/30",
                    isExpired && "bg-destructive/5",
                    expiringSoon && !isExpired && "bg-amber-500/5",
                  )}
                  onClick={() => setDetail(r)}
                >
                  <TableCell className="font-mono font-semibold text-gold">{r.code}</TableCell>
                  <TableCell>{r.type === "amount" ? "Monto" : "Servicios"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCRC(Number(r.initial_amount))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-medium">
                    {formatCRC(Number(r.remaining_amount))}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`uppercase tracking-wider ${tone}`}>
                      {ds}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {new Date(r.sold_at).toLocaleDateString("es-CR")}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span
                      className={cn(
                        isExpired && "text-destructive font-medium",
                        expiringSoon && !isExpired && "text-amber-300 font-medium",
                      )}
                    >
                      {new Date(r.expires_at).toLocaleDateString("es-CR")}
                      {(ds === "active" || ds === "partial") && (
                        <span className="ml-1 text-muted-foreground">({days}d)</span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs space-x-1">
                    {isExpired && (
                      <Badge variant="outline" className="bg-destructive/15 text-destructive border-destructive/40">
                        <AlertTriangle className="h-3 w-3 mr-1" /> Expirada
                      </Badge>
                    )}
                    {expiringSoon && !isExpired && (
                      <Badge variant="outline" className="bg-amber-500/15 text-amber-300 border-amber-500/40">
                        <Clock className="h-3 w-3 mr-1" /> Pronto
                      </Badge>
                    )}
                    {highBalance && (
                      <Badge variant="outline" className="bg-gold/15 text-gold border-gold/40">
                        Saldo alto
                      </Badge>
                    )}
                    {unused && (
                      <Badge variant="outline" className="bg-sky-500/15 text-sky-300 border-sky-500/40">
                        Sin uso
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{r.client_name ?? "—"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <SellGiftCardDialog open={sellOpen} onOpenChange={setSellOpen} />
      <GiftCardDetailDialog
        open={!!detail}
        onOpenChange={(v) => !v && setDetail(null)}
        card={detail}
      />
    </div>
  );
}
