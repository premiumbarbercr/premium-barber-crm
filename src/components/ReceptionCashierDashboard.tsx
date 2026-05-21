import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CreditCard,
  Smartphone,
  MoreHorizontal,
  ClipboardCheck,
  Loader2,
  Receipt,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { formatCRC } from "@/lib/currency";

interface PaymentRow {
  method: string;
  count: number;
  total: number;
}
interface RecentSale {
  id: string;
  closed_at: string;
  payment_method: string;
  total: number;
  client_name: string;
  barber_name: string;
}
interface CashSummary {
  date: string;
  tickets_charged: number;
  services_count: number;
  products_count: number;
  total_collected: number;
  payments: PaymentRow[];
  recent_sales: RecentSale[];
}
interface ClosingResult {
  date: string;
  tickets_charged: number;
  services_count: number;
  products_count: number;
  total_collected: number;
  cash_system: number;
  card_system: number;
  sinpe_system: number;
  other_system: number;
  cash_counted: number;
  cash_variance: number;
  note: string | null;
}

const todayCR = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });

const METHOD_META: Record<string, { label: string; icon: React.ReactNode }> = {
  cash:    { label: "Efectivo", icon: <Banknote className="h-5 w-5" /> },
  card:    { label: "Tarjeta",  icon: <CreditCard className="h-5 w-5" /> },
  sinpe:   { label: "SINPE",    icon: <Smartphone className="h-5 w-5" /> },
  other:   { label: "Otro",     icon: <MoreHorizontal className="h-5 w-5" /> },
  unknown: { label: "Otro",     icon: <MoreHorizontal className="h-5 w-5" /> },
};

function methodLabel(m: string) {
  return METHOD_META[m]?.label ?? "Otro";
}

export function ReceptionCashierDashboard() {
  const qc = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["reception-cash-summary", todayCR()],
    queryFn: async (): Promise<CashSummary> => {
      const { data, error } = await supabase.rpc(
        "reception_cash_summary_v2" as never,
        { p_date: todayCR() } as never,
      );
      if (error) throw error;
      return (data ?? {
        date: todayCR(),
        tickets_charged: 0,
        services_count: 0,
        products_count: 0,
        total_collected: 0,
        payments: [],
        recent_sales: [],
      }) as CashSummary;
    },
    refetchInterval: 15_000,
  });

  const byMethod = useMemo(() => {
    const map: Record<string, PaymentRow> = {
      cash:  { method: "cash",  count: 0, total: 0 },
      card:  { method: "card",  count: 0, total: 0 },
      sinpe: { method: "sinpe", count: 0, total: 0 },
      other: { method: "other", count: 0, total: 0 },
    };
    for (const p of data?.payments ?? []) {
      const key = ["cash", "card", "sinpe"].includes(p.method) ? p.method : "other";
      map[key].count += p.count;
      map[key].total += Number(p.total ?? 0);
    }
    return map;
  }, [data]);

  const recent = data?.recent_sales ?? [];
  const visibleRecent = showAll ? recent : recent.slice(0, 6);

  return (
    <section className="space-y-5">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-display text-2xl md:text-3xl">💰 Resumen de caja de hoy</h2>
          <p className="text-sm text-muted-foreground">
            Totales en vivo por método de pago. Fuente: ventas cerradas.
          </p>
        </div>
        <Button
          size="lg"
          onClick={() => setCloseOpen(true)}
          className="h-14 px-6 text-base bg-gold text-background hover:bg-gold/90"
        >
          <ClipboardCheck className="h-5 w-5 mr-2" />
          Hacer cierre de recepción
        </Button>
      </div>

      {/* Featured: Total cobrado */}
      <Card className="p-6 bg-gradient-to-br from-gold/20 via-gold/10 to-transparent border-gold/40">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
              <Receipt className="h-4 w-4" />
              Total cobrado hoy
            </div>
            <div className="font-display text-5xl text-gold tabular-nums mt-1">
              {isLoading ? "—" : formatCRC(data?.total_collected ?? 0)}
            </div>
            <div className="text-sm text-muted-foreground mt-1">
              {data?.tickets_charged ?? 0} tickets · {data?.services_count ?? 0} servicios ·{" "}
              {data?.products_count ?? 0} productos
            </div>
          </div>
        </div>
      </Card>

      {/* Method totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MethodTile
          label="Efectivo"
          icon={<Banknote className="h-5 w-5" />}
          total={byMethod.cash.total}
          count={byMethod.cash.count}
          loading={isLoading}
          tone="emerald"
        />
        <MethodTile
          label="Tarjeta"
          icon={<CreditCard className="h-5 w-5" />}
          total={byMethod.card.total}
          count={byMethod.card.count}
          loading={isLoading}
          tone="violet"
        />
        <MethodTile
          label="SINPE"
          icon={<Smartphone className="h-5 w-5" />}
          total={byMethod.sinpe.total}
          count={byMethod.sinpe.count}
          loading={isLoading}
          tone="sky"
        />
        <MethodTile
          label="Otro"
          icon={<MoreHorizontal className="h-5 w-5" />}
          total={byMethod.other.total}
          count={byMethod.other.count}
          loading={isLoading}
          tone="muted"
        />
      </div>

      {/* Recent sales */}
      <div className="space-y-2 pt-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h3 className="font-display text-xl">🧾 Ventas cobradas hoy</h3>
            <p className="text-xs text-muted-foreground">
              Tickets más recientes en orden cronológico inverso.
            </p>
          </div>
          {recent.length > 6 && (
            <Button variant="ghost" size="sm" onClick={() => setShowAll((s) => !s)}>
              {showAll ? "Ver menos" : "Ver todas"}
            </Button>
          )}
        </div>

        {recent.length === 0 ? (
          <Card className="p-8 text-center bg-card border-border border-dashed">
            <p className="text-sm text-muted-foreground">
              Aún no hay ventas cobradas en el día de hoy.
            </p>
          </Card>
        ) : (
          <Card className="p-0 bg-card border-border overflow-hidden">
            <ul className="divide-y divide-border">
              {visibleRecent.map((s) => {
                const methodTone =
                  s.payment_method === "cash"
                    ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                    : s.payment_method === "sinpe"
                    ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
                    : s.payment_method === "card"
                    ? "bg-violet-500/15 text-violet-400 border-violet-500/30"
                    : "bg-muted text-muted-foreground border-border";
                return (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-3 px-4 py-4"
                  >
                    <div className="min-w-0 flex items-center gap-3">
                      <div className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums shrink-0 w-14">
                        <Clock className="h-3 w-3" />
                        {new Date(s.closed_at).toLocaleTimeString("es-CR", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "America/Costa_Rica",
                        })}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium truncate">{s.client_name}</div>
                        <div className="text-xs text-muted-foreground truncate">
                          {s.barber_name}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className={"text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border " + methodTone}>
                        {methodLabel(s.payment_method)}
                      </span>
                      <div className="font-display text-lg text-gold tabular-nums">
                        {formatCRC(Number(s.total ?? 0))}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>

      <ReceptionCloseDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        cashSystem={byMethod.cash.total}
        cardSystem={byMethod.card.total}
        sinpeSystem={byMethod.sinpe.total}
        otherSystem={byMethod.other.total}
        ticketsCount={data?.tickets_charged ?? 0}
        onClosed={() => {
          qc.invalidateQueries({ queryKey: ["reception-cash-summary"] });
        }}
      />
    </section>
  );
}

function MethodTile({
  label,
  icon,
  total,
  count,
  loading,
  tone = "muted",
}: {
  label: string;
  icon: React.ReactNode;
  total: number;
  count: number;
  loading: boolean;
  tone?: "emerald" | "sky" | "violet" | "muted";
}) {
  const toneCls =
    tone === "emerald"
      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
      : tone === "sky"
      ? "bg-sky-500/10 border-sky-500/30 text-sky-400"
      : tone === "violet"
      ? "bg-violet-500/10 border-violet-500/30 text-violet-400"
      : "bg-card border-border text-foreground";
  return (
    <Card className={"p-5 flex flex-col gap-1 justify-between border " + toneCls}>
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider opacity-90">
        {icon}
        {label}
      </div>
      <div className="font-display text-3xl tabular-nums text-foreground">
        {loading ? "—" : formatCRC(total)}
      </div>
      <div className="text-xs text-muted-foreground tabular-nums">{count} tickets</div>
    </Card>
  );
}

function ReceptionCloseDialog({
  open,
  onOpenChange,
  cashSystem,
  cardSystem,
  sinpeSystem,
  otherSystem,
  ticketsCount,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  cashSystem: number;
  cardSystem: number;
  sinpeSystem: number;
  otherSystem: number;
  ticketsCount: number;
  onClosed: () => void;
}) {
  const [cashCounted, setCashCounted] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<ClosingResult | null>(null);

  const counted = cashCounted === "" ? null : Number(cashCounted);
  const variance = counted == null ? 0 : counted - cashSystem;
  const hasVariance = counted != null && Math.abs(variance) > 0.5;
  const totalSystem = cashSystem + cardSystem + sinpeSystem + otherSystem;
  const noteRequired = hasVariance && note.trim() === "";

  const close = useMutation({
    mutationFn: async () => {
      if (counted == null || Number.isNaN(counted)) {
        throw new Error("Ingresa el efectivo real en caja");
      }
      const { data, error } = await supabase.rpc(
        "reception_close_with_variance_v2" as never,
        {
          p_date: todayCR(),
          p_cash_counted: counted,
          p_note: note.trim() === "" ? null : note.trim(),
        } as never,
      );
      if (error) throw error;
      return data as ClosingResult;
    },
    onSuccess: (r) => {
      setResult(r);
      onClosed();
      toast.success("Cierre de recepción registrado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reset = () => {
    setCashCounted("");
    setNote("");
    setResult(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">
            Cierre de recepción
          </DialogTitle>
        </DialogHeader>

        {!result ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-gold/30 bg-gold/5 p-4 space-y-2">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">
                Resumen del cierre · {ticketsCount} tickets
              </div>
              <Row label="💵 Efectivo" value={cashSystem} />
              <Row label="💳 Tarjeta" value={cardSystem} />
              <Row label="📱 SINPE" value={sinpeSystem} />
              <Row label="• Otro" value={otherSystem} />
              <div className="pt-2 border-t border-gold/30 flex items-baseline justify-between">
                <span className="text-xs uppercase tracking-wider text-muted-foreground">
                  Total sistema
                </span>
                <span className="font-display text-2xl text-gold tabular-nums">
                  {formatCRC(totalSystem)}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs uppercase tracking-wider text-muted-foreground">
                Efectivo real en caja
              </label>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                value={cashCounted}
                onChange={(e) => setCashCounted(e.target.value)}
                placeholder={formatCRC(cashSystem)}
                className="h-12 text-lg tabular-nums"
              />
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-muted-foreground">Diferencia efectivo</span>
                <span
                  className={
                    "font-display text-lg tabular-nums " +
                    (counted == null
                      ? "text-muted-foreground"
                      : variance === 0
                      ? "text-emerald-500"
                      : "text-destructive")
                  }
                >
                  {counted == null
                    ? "—"
                    : (variance > 0 ? "+" : "") + formatCRC(variance)}
                </span>
              </div>
            </div>

            {hasVariance && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-amber-500 text-sm">
                  <AlertTriangle className="h-4 w-4" />
                  La diferencia no es cero. Indica una nota explicativa.
                </div>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ej. faltante por cambio, sobrante, error de cobro…"
                  rows={3}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <Row label="Tickets cobrados" value={result.tickets_charged} text />
            <Row label="Total cobrado" value={result.total_collected} />
            <Row label="Efectivo sistema" value={result.cash_system} />
            <Row label="Efectivo contado" value={result.cash_counted} />
            <Row
              label="Diferencia"
              value={result.cash_variance}
              accent={result.cash_variance === 0 ? "emerald" : "destructive"}
            />
            {result.note && (
              <div className="text-sm text-muted-foreground italic border-t border-border pt-2">
                "{result.note}"
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          {!result ? (
            <Button
              size="lg"
              onClick={() => close.mutate()}
              disabled={close.isPending || counted == null || noteRequired}
              className="w-full h-14 bg-gold text-background hover:bg-gold/90"
            >
              {close.isPending ? (
                <Loader2 className="h-5 w-5 animate-spin mr-2" />
              ) : (
                <ClipboardCheck className="h-5 w-5 mr-2" />
              )}
              Confirmar cierre
            </Button>
          ) : (
            <Button
              size="lg"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                reset();
              }}
              className="w-full"
            >
              Cerrar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  value,
  text,
  accent,
}: {
  label: string;
  value: number;
  text?: boolean;
  accent?: "emerald" | "destructive";
}) {
  const cls =
    accent === "emerald"
      ? "text-emerald-500"
      : accent === "destructive"
      ? "text-destructive"
      : "text-foreground";
  return (
    <div className="flex items-baseline justify-between text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={"tabular-nums " + cls}>
        {text ? value : formatCRC(Number(value ?? 0))}
      </span>
    </div>
  );
}
