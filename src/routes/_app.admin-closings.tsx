import { useState, useMemo } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  CalendarIcon,
  Loader2,
  AlertTriangle,
  History,
  CheckCircle2,
  Banknote,
  Smartphone,
  CreditCard,
  Wallet,
  Receipt,
  Scissors,
  Landmark,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { formatCRC } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_app/admin-closings")({
  component: AdminClosingsPage,
});

interface BarberRow {
  id: string;
  full_name: string;
}

interface ValidationIssue {
  code: string;
  count: number;
  message: string;
}
interface ValidationResult {
  issues: ValidationIssue[];
  has_issues: boolean;
}

interface PerBarberTotals {
  barber_id: string | null;
  barber_name: string;
  rate: number;
  services: number;
  products: number;
  service_subtotal: number;
  product_subtotal: number;
  service_base: number;
  product_base: number;
  vat_amount: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
  total_generated: number;
}
interface PaymentBreakdown {
  method: string;
  count: number;
  amount: number;
}
interface GeneralResult {
  blocked?: boolean;
  validation?: ValidationResult;
  date?: string;
  total_charged?: number;
  service_subtotal?: number;
  product_subtotal?: number;
  base_amount?: number;
  vat_amount?: number;
  vat_rate?: number;
  service_commission?: number;
  product_commission?: number;
  total_commissions?: number;
  net_business?: number;
  services_count?: number;
  products_count?: number;
  closed_sales_count?: number;
  cancelled_tickets_count?: number;
  payments?: PaymentBreakdown[];
  per_barber?: PerBarberTotals[];
}

interface ClosingHistoryRow {
  id: string;
  closing_date: string;
  closing_type: string;
  audience: string;
  barber_id: string | null;
  status: string;
  totals: Record<string, unknown>;
  generated_at: string;
}

interface DayPreview {
  total: number;
  cash: number;
  sinpe: number;
  card: number;
  other: number;
  vat: number;
  commissions: number;
  net: number;
  ticket_count: number;
  by_method: { method: string; count: number; amount: number }[];
}

function AdminClosingsPage() {
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(["admin"]);
  const qc = useQueryClient();

  const [date, setDate] = useState<Date>(new Date());
  const [barberId, setBarberId] = useState<string | null>(null);
  const [generalResult, setGeneralResult] = useState<GeneralResult | null>(null);
  const [barberResult, setBarberResult] = useState<PerBarberTotals | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const dateStr = format(date, "yyyy-MM-dd");

  const { data: barbers } = useQuery({
    enabled: isAdmin,
    queryKey: ["closings", "barbers"],
    queryFn: async (): Promise<BarberRow[]> => {
      const { data: roles } = await supabase.from("user_roles").select("user_id").eq("role", "barber");
      const ids = (roles ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("barbers")
        .select("id, full_name")
        .in("id", ids)
        .eq("is_active", true)
        .order("full_name");
      return (data ?? []) as BarberRow[];
    },
  });

  // Live preview KPIs from closed_sales (no RPC needed; admin RLS allows all)
  const { data: preview } = useQuery({
    enabled: isAdmin,
    queryKey: ["closings", "preview", dateStr],
    queryFn: async (): Promise<DayPreview> => {
      const start = `${dateStr}T00:00:00-06:00`;
      const end = `${dateStr}T23:59:59-06:00`;
      const { data, error } = await supabase
        .from("closed_sales")
        .select("total_amount, vat_amount, total_commission, payment_method")
        .gte("closed_at", start)
        .lte("closed_at", end);
      if (error) throw error;
      const rows = data ?? [];
      const acc: DayPreview = {
        total: 0,
        cash: 0,
        sinpe: 0,
        card: 0,
        other: 0,
        vat: 0,
        commissions: 0,
        net: 0,
        ticket_count: rows.length,
        by_method: [],
      };
      const methodMap = new Map<string, { count: number; amount: number }>();
      for (const r of rows) {
        const t = Number(r.total_amount ?? 0);
        acc.total += t;
        acc.vat += Number(r.vat_amount ?? 0);
        acc.commissions += Number(r.total_commission ?? 0);
        const m = String(r.payment_method ?? "other").toLowerCase();
        if (m === "cash") acc.cash += t;
        else if (m === "sinpe") acc.sinpe += t;
        else if (m === "card") acc.card += t;
        else acc.other += t;
        const cur = methodMap.get(m) ?? { count: 0, amount: 0 };
        cur.count += 1;
        cur.amount += t;
        methodMap.set(m, cur);
      }
      acc.net = acc.total - acc.vat - acc.commissions;
      acc.by_method = Array.from(methodMap.entries())
        .map(([method, v]) => ({ method, ...v }))
        .sort((a, b) => b.amount - a.amount);
      return acc;
    },
  });

  const { data: validation } = useQuery({
    enabled: isAdmin,
    queryKey: ["closings", "validation", dateStr],
    queryFn: async (): Promise<ValidationResult> => {
      const { data, error } = await supabase.rpc(
        "admin_closing_validation" as never,
        { p_date: dateStr } as never,
      );
      if (error) throw error;
      return (data ?? { issues: [], has_issues: false }) as ValidationResult;
    },
  });

  const generalMutation = useMutation({
    mutationFn: async (force: boolean): Promise<GeneralResult> => {
      const { data, error } = await supabase.rpc(
        "admin_close_general_v2" as never,
        { p_date: dateStr, p_force: force } as never,
      );
      if (error) throw error;
      return (data ?? {}) as GeneralResult;
    },
    onSuccess: (r) => {
      setGeneralResult(r);
      setConfirmOpen(false);
      if (r.blocked) {
        toast.warning("Cierre bloqueado por validación", {
          description: "Revisa los problemas y usa 'Generar de todos modos' si quieres continuar.",
        });
      } else {
        toast.success("✅ Cierre financiero generado", {
          description: `Total: ${formatCRC(Number(r.total_charged ?? 0))} · Neto: ${formatCRC(Number(r.net_business ?? 0))}`,
        });
        qc.invalidateQueries({ queryKey: ["closings", "history"] });
      }
    },
    onError: (err) => {
      const e = err as { message?: string };
      toast.error("No pudimos generar el cierre", { description: e.message ?? "Error" });
    },
  });

  const barberMutation = useMutation({
    mutationFn: async (): Promise<PerBarberTotals> => {
      if (!barberId) throw new Error("Selecciona un barbero");
      const { data, error } = await supabase.rpc(
        "admin_close_barber_v2" as never,
        { p_barber_id: barberId, p_date: dateStr } as never,
      );
      if (error) throw error;
      return (data ?? {}) as PerBarberTotals;
    },
    onSuccess: (r) => {
      setBarberResult(r);
      toast.success(`Cierre de ${r.barber_name} generado`, {
        description: `Comisión: ${formatCRC(Number(r.total_commission ?? 0))}`,
      });
      qc.invalidateQueries({ queryKey: ["closings", "history"] });
    },
    onError: (err) => {
      const e = err as { message?: string };
      toast.error("No pudimos generar el cierre", { description: e.message ?? "Error" });
    },
  });

  const { data: history = [] } = useQuery({
    enabled: isAdmin,
    queryKey: ["closings", "history", dateStr],
    queryFn: async (): Promise<ClosingHistoryRow[]> => {
      const today = new Date(date);
      const from = new Date(today);
      from.setDate(from.getDate() - 30);
      const { data, error } = await supabase.rpc(
        "list_daily_closings" as never,
        { p_from: format(from, "yyyy-MM-dd"), p_to: dateStr } as never,
      );
      if (error) throw error;
      return (data ?? []) as ClosingHistoryRow[];
    },
  });

  const netPreview = useMemo(() => {
    if (!preview) return 0;
    return preview.total - preview.vat - preview.commissions;
  }, [preview]);

  if (!isAdmin) return <Navigate to="/dashboard" />;

  const balanced = !validation?.has_issues;

  return (
    <div>
      <PageHeader
        title="🏦 Cierre financiero diario"
        subtitle="Resumen consolidado de ingresos, métodos de pago, IVA y comisiones."
      />

      {/* Status bar: date + balance status */}
      <Card className="p-4 mb-4 bg-card border-border">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">Fecha</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="font-normal">
                  <CalendarIcon className="h-3.5 w-3.5 mr-1.5" />
                  {format(date, "PPP")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={date}
                  onSelect={(d) => d && setDate(d)}
                  disabled={(d) => d > new Date()}
                  initialFocus
                  className="p-3 pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex items-center gap-3">
            {validation && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-full",
                  balanced
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-amber-500/15 text-amber-500",
                )}
              >
                {balanced ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    ✅ Caja balanceada
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4" />
                    {validation.issues.length} alerta{validation.issues.length === 1 ? "" : "s"}
                  </>
                )}
              </span>
            )}
            <Button
              size="lg"
              className="bg-gold text-background hover:bg-gold/90 font-semibold shadow-lg"
              disabled={generalMutation.isPending}
              onClick={() => setConfirmOpen(true)}
            >
              {generalMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Landmark className="h-4 w-4 mr-2" />
              )}
              ✅ Cerrar día
            </Button>
          </div>
        </div>

        {validation?.has_issues && (
          <div className="mt-3 pt-3 border-t border-border space-y-1">
            {validation.issues.map((iss) => (
              <div key={iss.code} className="text-xs text-amber-500/90 flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>{iss.message}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Financial KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-4">
        <Kpi
          icon={<Wallet className="h-4 w-4" />}
          label="Total cobrado"
          value={formatCRC(preview?.total ?? 0)}
          tone="gold"
        />
        <Kpi
          icon={<Banknote className="h-4 w-4" />}
          label="Efectivo"
          value={formatCRC(preview?.cash ?? 0)}
          tone="green"
        />
        <Kpi
          icon={<Smartphone className="h-4 w-4" />}
          label="SINPE"
          value={formatCRC(preview?.sinpe ?? 0)}
          tone="blue"
        />
        <Kpi
          icon={<CreditCard className="h-4 w-4" />}
          label="Tarjeta"
          value={formatCRC(preview?.card ?? 0)}
          tone="blue"
        />
        <Kpi
          icon={<Receipt className="h-4 w-4" />}
          label="IVA cobrado"
          value={formatCRC(preview?.vat ?? 0)}
          tone="muted"
        />
        <Kpi
          icon={<Scissors className="h-4 w-4" />}
          label="Comisiones"
          value={formatCRC(preview?.commissions ?? 0)}
          tone="muted"
        />
        <Kpi
          icon={<Landmark className="h-4 w-4" />}
          label="Neto barbería"
          value={formatCRC(netPreview)}
          tone="gold"
        />
      </div>

      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general">💰 General</TabsTrigger>
          <TabsTrigger value="barber">✂️ Barbería</TabsTrigger>
          <TabsTrigger value="history">🧾 Historial</TabsTrigger>
        </TabsList>

        {/* GENERAL */}
        <TabsContent value="general">
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Payment methods breakdown */}
            <Card className="p-4 bg-card border-border">
              <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
                <Wallet className="h-4 w-4 text-gold" />
                Métodos de pago
              </h3>
              {!preview || preview.by_method.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin movimientos del día.</p>
              ) : (
                <div className="overflow-hidden rounded border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="text-left px-3 py-2">Método</th>
                        <th className="text-right px-3 py-2">Tickets</th>
                        <th className="text-right px-3 py-2">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.by_method.map((m) => (
                        <tr key={m.method} className="border-t border-border">
                          <td className="px-3 py-2 capitalize flex items-center gap-2">
                            <MethodIcon method={m.method} />
                            {labelFor(m.method)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{m.count}</td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">
                            {formatCRC(m.amount)}
                          </td>
                        </tr>
                      ))}
                      <tr className="border-t border-border bg-muted/20">
                        <td className="px-3 py-2 font-semibold">Total</td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">
                          {preview.ticket_count}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold text-gold">
                          {formatCRC(preview.total)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* Last generated closing */}
            <Card className="p-4 bg-card border-border">
              <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
                <Receipt className="h-4 w-4 text-gold" />
                Último cierre generado
              </h3>
              {generalResult && !generalResult.blocked ? (
                <GeneralSummary r={generalResult} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aún no has generado el cierre del día. Presiona{" "}
                  <span className="text-gold font-medium">Cerrar día</span> para consolidar.
                </p>
              )}
              {generalResult?.blocked && (
                <div className="mt-3 p-3 rounded border border-amber-500/40 bg-amber-500/5 text-sm text-amber-500">
                  <div className="font-semibold mb-1">Bloqueado por validación</div>
                  <ul className="list-disc list-inside text-xs space-y-0.5">
                    {generalResult.validation?.issues.map((i) => (
                      <li key={i.code}>{i.message}</li>
                    ))}
                  </ul>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    disabled={generalMutation.isPending}
                    onClick={() => generalMutation.mutate(true)}
                  >
                    Generar de todos modos
                  </Button>
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        {/* PER BARBER */}
        <TabsContent value="barber">
          <Card className="p-4 bg-card border-border">
            <div className="flex items-end gap-3 flex-wrap mb-3">
              <div className="flex flex-col gap-1 min-w-[220px]">
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Users className="h-3 w-3" /> Barbero
                </span>
                <Select value={barberId ?? undefined} onValueChange={setBarberId}>
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Selecciona un barbero" />
                  </SelectTrigger>
                  <SelectContent>
                    {(barbers ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.full_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="sm"
                disabled={barberMutation.isPending || !barberId}
                onClick={() => barberMutation.mutate()}
                className="bg-gold text-background hover:bg-gold/90"
              >
                {barberMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Scissors className="h-3.5 w-3.5 mr-1.5" />
                )}
                Generar cierre
              </Button>
            </div>

            {barberResult && <BarberSummary r={barberResult} />}
          </Card>
        </TabsContent>

        {/* HISTORY */}
        <TabsContent value="history">
          <Card className="p-4 bg-card border-border">
            <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <History className="h-4 w-4 text-gold" /> Últimos 30 días
            </h3>
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hay cierres registrados.</p>
            ) : (
              <div className="overflow-hidden rounded border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-3 py-2">Fecha</th>
                      <th className="text-left px-3 py-2">Tipo</th>
                      <th className="text-right px-3 py-2">Tickets</th>
                      <th className="text-right px-3 py-2">Total</th>
                      <th className="text-right px-3 py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => {
                      const tot = (h.totals ?? {}) as Record<string, unknown>;
                      const total = Number(tot.total_charged ?? tot.total_generated ?? 0);
                      const tickets = Number(tot.closed_sales_count ?? tot.services ?? 0);
                      return (
                        <tr key={h.id} className="border-t border-border">
                          <td className="px-3 py-2 tabular-nums text-muted-foreground">
                            {h.closing_date}
                          </td>
                          <td className="px-3 py-2 capitalize">
                            {h.closing_type.replace(/_/g, " ")}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{tickets}</td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">
                            {formatCRC(total)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span
                              className={cn(
                                "text-xs px-2 py-0.5 rounded-full",
                                h.status === "closed"
                                  ? "bg-emerald-500/15 text-emerald-500"
                                  : h.status === "reopened"
                                    ? "bg-amber-500/15 text-amber-500"
                                    : "bg-muted text-muted-foreground",
                              )}
                            >
                              {h.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Confirm modal */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Landmark className="h-5 w-5 text-gold" />
              Confirmar cierre del {format(date, "PPP")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Vas a consolidar el día con los siguientes totales:
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid grid-cols-2 gap-2 text-sm py-2">
            <SummaryRow label="💵 Efectivo" value={formatCRC(preview?.cash ?? 0)} />
            <SummaryRow label="📲 SINPE" value={formatCRC(preview?.sinpe ?? 0)} />
            <SummaryRow label="💳 Tarjeta" value={formatCRC(preview?.card ?? 0)} />
            <SummaryRow label="🧾 IVA" value={formatCRC(preview?.vat ?? 0)} />
            <SummaryRow label="✂️ Comisiones" value={formatCRC(preview?.commissions ?? 0)} />
            <SummaryRow label="🏦 Neto" value={formatCRC(netPreview)} accent />
            <div className="col-span-2 mt-1 p-2 rounded bg-muted/40 flex justify-between">
              <span className="font-semibold">💰 Total cobrado</span>
              <span className="font-semibold tabular-nums text-gold">
                {formatCRC(preview?.total ?? 0)}
              </span>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                generalMutation.mutate(false);
              }}
              disabled={generalMutation.isPending}
              className="bg-gold text-background hover:bg-gold/90"
            >
              {generalMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : null}
              Confirmar cierre
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: "gold" | "green" | "blue" | "muted" | "red";
}) {
  const toneClasses: Record<string, string> = {
    gold: "border-gold/30 bg-gradient-to-br from-gold/10 to-transparent",
    green: "border-emerald-500/30 bg-emerald-500/5",
    blue: "border-sky-500/30 bg-sky-500/5",
    muted: "border-border bg-muted/20",
    red: "border-red-500/30 bg-red-500/5",
  };
  const iconTones: Record<string, string> = {
    gold: "text-gold",
    green: "text-emerald-500",
    blue: "text-sky-400",
    muted: "text-muted-foreground",
    red: "text-red-500",
  };
  return (
    <Card className={cn("p-3 border", toneClasses[tone])}>
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <span className={iconTones[tone]}>{icon}</span>
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-lg font-display tabular-nums",
          tone === "gold" && "text-gold",
        )}
      >
        {value}
      </div>
    </Card>
  );
}

function SummaryRow({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex justify-between p-2 rounded bg-muted/30">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular-nums font-medium", accent && "text-gold")}>{value}</span>
    </div>
  );
}

function MethodIcon({ method }: { method: string }) {
  const m = method.toLowerCase();
  if (m === "cash") return <Banknote className="h-4 w-4 text-emerald-500" />;
  if (m === "sinpe") return <Smartphone className="h-4 w-4 text-sky-400" />;
  if (m === "card") return <CreditCard className="h-4 w-4 text-sky-400" />;
  return <Wallet className="h-4 w-4 text-muted-foreground" />;
}

function labelFor(method: string): string {
  const m = method.toLowerCase();
  if (m === "cash") return "Efectivo";
  if (m === "sinpe") return "SINPE";
  if (m === "card") return "Tarjeta";
  if (m === "invoice") return "Factura";
  return method;
}

function StatCell({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="p-3 rounded bg-muted/30">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("text-lg font-display tabular-nums", accent && "text-gold")}>{value}</div>
    </div>
  );
}

function GeneralSummary({ r }: { r: GeneralResult }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <StatCell label="Total cobrado" value={formatCRC(Number(r.total_charged ?? 0))} accent />
        <StatCell label="Neto negocio" value={formatCRC(Number(r.net_business ?? 0))} accent />
        <StatCell label="Base sin IVA" value={formatCRC(Number(r.base_amount ?? 0))} />
        <StatCell label="IVA" value={formatCRC(Number(r.vat_amount ?? 0))} />
        <StatCell label="Comisiones" value={formatCRC(Number(r.total_commissions ?? 0))} />
        <StatCell label="Tickets" value={String(r.closed_sales_count ?? 0)} />
      </div>

      {r.per_barber && r.per_barber.length > 0 && (
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
            Desglose por barbero
          </div>
          <div className="space-y-1">
            {r.per_barber.map((b) => (
              <div
                key={b.barber_id ?? b.barber_name}
                className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs py-2 px-3 rounded bg-muted/30"
              >
                <div className="font-medium">{b.barber_name}</div>
                <div className="tabular-nums">{b.services} svc · {b.products} prod</div>
                <div className="tabular-nums text-muted-foreground">
                  {formatCRC(Number(b.total_generated))}
                </div>
                <div className="tabular-nums text-gold">
                  {formatCRC(Number(b.total_commission))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function BarberSummary({ r }: { r: PerBarberTotals }) {
  return (
    <div className="space-y-3 pt-3 border-t border-border">
      <div className="text-sm font-medium">{r.barber_name}</div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <StatCell label="Servicios" value={String(r.services)} />
        <StatCell label="Productos" value={String(r.products)} />
        <StatCell label="Total generado" value={formatCRC(Number(r.total_generated ?? 0))} />
        <StatCell label="IVA" value={formatCRC(Number(r.vat_amount ?? 0))} />
        <StatCell label="Comisión servicios" value={formatCRC(Number(r.service_commission ?? 0))} />
        <StatCell label="Comisión productos" value={formatCRC(Number(r.product_commission ?? 0))} />
        <StatCell label="Total comisión" value={formatCRC(Number(r.total_commission ?? 0))} accent />
        <StatCell label="Tasa servicio" value={`${Math.round(Number(r.rate ?? 0) * 100)}%`} />
      </div>
    </div>
  );
}
