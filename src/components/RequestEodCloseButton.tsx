import { useState } from "react";
import { Receipt, Loader2, Scissors, ShoppingBag, Coins, Sparkles, Lock, TrendingUp } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { formatCRC } from "@/lib/currency";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface CloseResult {
  services: number;
  products: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
  rate: number;
  barber_name?: string;
}

const STORAGE_KEY = "pga:eod-requested:";

/**
 * Premium "Dame mi cierre" — generates barber's personal closing on demand
 * and shows a luxury breakdown modal. Only personal data — never global.
 */
export function RequestEodCloseButton() {
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CloseResult | null>(null);
  const [wasUpdate, setWasUpdate] = useState(false);

  const todayKey = () => {
    const d = new Date();
    return `${STORAGE_KEY}${d.toISOString().slice(0, 10)}`;
  };

  const run = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc(
        "request_my_eod_close_v2" as never,
      );
      if (error) {
        const detail =
          [error.message, (error as { details?: string }).details, (error as { hint?: string }).hint]
            .filter(Boolean)
            .join(" · ") || "Error desconocido";
        throw new Error(detail);
      }
      const r = (data ?? {}) as CloseResult;
      let already = false;
      try {
        already = !!localStorage.getItem(todayKey());
        localStorage.setItem(todayKey(), "1");
      } catch {
        // ignore
      }
      setWasUpdate(already);
      setResult(r);
      setOpen(true);
      toast.success(already ? "Cierre actualizado" : "Cierre generado", {
        description: `Total comisión: ${formatCRC(Number(r.total_commission ?? 0))}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      toast.error("No pudimos generar tu cierre", { description: msg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void run()}
        disabled={loading}
        className="inline-flex items-center gap-2 rounded-md bg-gold text-background hover:bg-gold/90 px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed shadow-[0_0_30px_-8px_hsl(var(--gold)/0.6)]"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Receipt className="h-4 w-4" />
        )}
        Dame mi cierre
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md bg-gradient-to-br from-card via-card to-background/40 border-gold/30">
          <DialogHeader>
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-gold mb-1">
              <Sparkles className="h-3 w-3" /> {wasUpdate ? "Cierre actualizado" : "Tu cierre estimado"}
            </div>
            <DialogTitle className="font-display text-2xl">Mi cierre personal</DialogTitle>
            <DialogDescription className="flex items-center gap-1.5 text-xs">
              <Lock className="h-3 w-3 text-gold" />
              Basado únicamente en tus servicios y productos vendidos.
            </DialogDescription>
          </DialogHeader>

          {result && (
            <div className="space-y-4">
              <div className="rounded-xl border border-gold/40 bg-gradient-to-br from-gold/15 to-transparent p-5 text-center shadow-[0_0_40px_-12px_hsl(var(--gold)/0.5)]">
                <div className="text-[10px] uppercase tracking-[0.2em] text-gold">Total estimado a recibir</div>
                <div className="font-display text-4xl text-gold tabular-nums mt-1">
                  {formatCRC(Number(result.total_commission ?? 0))}
                </div>
                <div className="text-[10px] text-muted-foreground mt-2">
                  Comisión personal · {Math.round(Number(result.rate ?? 0) * 100)}%
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-border bg-background/40 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <Scissors className="h-3 w-3" /> Servicios
                  </div>
                  <div className="font-display text-xl text-foreground tabular-nums mt-1">
                    {result.services}
                  </div>
                  <div className="text-[11px] text-emerald-400 tabular-nums mt-0.5">
                    {formatCRC(Number(result.service_commission ?? 0))}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background/40 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <ShoppingBag className="h-3 w-3" /> Productos
                  </div>
                  <div className="font-display text-xl text-foreground tabular-nums mt-1">
                    {result.products}
                  </div>
                  <div className="text-[11px] text-violet-300 tabular-nums mt-0.5">
                    {formatCRC(Number(result.product_commission ?? 0))}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-background/30 divide-y divide-border">
                <div className="flex items-center justify-between p-3 text-xs">
                  <span className="text-muted-foreground flex items-center gap-1.5">
                    <Coins className="h-3 w-3 text-gold" /> Comisión por servicios
                  </span>
                  <span className="text-foreground tabular-nums">
                    {formatCRC(Number(result.service_commission ?? 0))}
                  </span>
                </div>
                <div className="flex items-center justify-between p-3 text-xs">
                  <span className="text-muted-foreground flex items-center gap-1.5">
                    <Coins className="h-3 w-3 text-gold" /> Comisión por productos
                  </span>
                  <span className="text-foreground tabular-nums">
                    {formatCRC(Number(result.product_commission ?? 0))}
                  </span>
                </div>
                <div className="flex items-center justify-between p-3 text-xs">
                  <span className="text-muted-foreground">Ajustes / bonos</span>
                  <span className="text-muted-foreground tabular-nums">—</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <TrendingUp className="h-3 w-3 text-emerald-400" />
                Este cierre fue enviado a recepción para validación.
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cerrar
            </Button>
            <Button
              onClick={() => void run()}
              disabled={loading}
              className="bg-gold text-background hover:bg-gold/90"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Receipt className="h-4 w-4" />}
              Recalcular
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
