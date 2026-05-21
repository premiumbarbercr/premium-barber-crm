import { useState } from "react";
import { ClipboardCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";

interface PerBarber {
  barber_id: string | null;
  barber_name: string;
  services: number;
  products: number;
}
interface PaymentRow {
  method: string;
  count: number;
}
interface ReceptionResult {
  tickets_charged: number;
  per_barber: PerBarber[];
  payments: PaymentRow[];
  date: string;
}

/**
 * Reception-only operational closing. NO commissions / VAT exposed.
 * Sourced from closed_sales for the current Costa Rica business day.
 */
export function ReceptionCloseButton() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReceptionResult | null>(null);

  const todayCR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });

  const run = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc(
        "reception_close_operational_v2" as never,
        { p_date: todayCR() } as never,
      );
      if (error) throw error;
      const r = (data ?? {}) as ReceptionResult;
      setResult(r);
      toast.success("Cierre operativo generado", {
        description: `${r.tickets_charged} tickets cobrados hoy`,
      });
    } catch (err) {
      console.error("[reception_close_operational_v2] failed", err);
      const e = err as { message?: string };
      toast.error("No pudimos generar el cierre", { description: e.message ?? "Error desconocido" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="p-4 bg-card border-border mt-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Cierre operativo del día</h3>
          <p className="text-xs text-muted-foreground">
            Resumen de tickets cobrados, servicios y productos por barbero.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void run()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-md bg-gold text-background hover:bg-gold/90 px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />}
          Generar cierre operativo
        </button>
      </div>

      {result && (
        <div className="mt-4 space-y-3 pt-4 border-t border-border">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-display text-gold">{result.tickets_charged}</span>
            <span className="text-sm text-muted-foreground">tickets cobrados</span>
          </div>

          {result.per_barber.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                Por barbero
              </div>
              <div className="space-y-1">
                {result.per_barber.map((b) => (
                  <div
                    key={b.barber_id ?? b.barber_name}
                    className="flex items-center justify-between text-sm py-1.5 px-2 rounded bg-muted/30"
                  >
                    <span className="font-medium">{b.barber_name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {b.services} servicios · {b.products} productos
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result.payments.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                Métodos de pago
              </div>
              <div className="flex flex-wrap gap-2">
                {result.payments.map((p) => (
                  <span
                    key={p.method}
                    className="text-xs px-2 py-1 rounded bg-muted/40 capitalize tabular-nums"
                  >
                    {p.method}: {p.count}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
