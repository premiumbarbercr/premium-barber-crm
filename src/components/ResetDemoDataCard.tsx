import { useState } from "react";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useRouter } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Admin-only destructive action: wipes operational/test data while keeping
 * users, barbers, services, products, categories, roles and styles intact.
 */
export function ResetDemoDataCard() {
  const { hasRole } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleteClients, setDeleteClients] = useState(false);
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  if (!hasRole("admin")) return null;

  const isProd = import.meta.env.PROD;
  const overrideEnabled = import.meta.env.VITE_ALLOW_RESET_IN_PROD === "true";
  const blocked = isProd && !overrideEnabled;

  const close = () => {
    if (running) return;
    setOpen(false);
    setConfirmText("");
    setDeleteClients(false);
  };

  const run = async () => {
    if (confirmText !== "RESET") return;
    setRunning(true);
    setLastError(null);
    try {
      // 1) Operational wipe (always)
      const opRes = await supabase.rpc("reset_operational_test_data" as never);
      if (opRes.error) throw opRes.error;
      const opCounts = (opRes.data as { counts?: Record<string, number> })?.counts ?? {};

      // 2) Optional client wipe (reuses legacy fn with p_delete_clients=true)
      let clientCounts: Record<string, number> = {};
      if (deleteClients) {
        const cRes = await supabase.rpc(
          "reset_demo_data" as never,
          { p_delete_clients: true } as never,
        );
        if (cRes.error) throw cRes.error;
        clientCounts = (cRes.data as { counts?: Record<string, number> })?.counts ?? {};
      }

      const counts = { ...opCounts, ...clientCounts };
      const total = Object.values(counts).reduce((a, b) => a + (Number(b) || 0), 0);

      // Per-table console log
      console.table(counts);
      console.log(`[reset] total deleted: ${total}`);
      console.log("[reset] cache invalidated: pending");

      toast.success("Datos de prueba eliminados correctamente.", {
        description: `${total} registros borrados en ${Object.keys(counts).length} tablas.`,
      });
      await qc.cancelQueries();
      qc.clear();
      console.log("[reset] cache invalidated: react-query cleared");

      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-dashboard-financials"] }),
        qc.invalidateQueries({ queryKey: ["admin-dashboard-clients"] }),
        qc.invalidateQueries({ queryKey: ["admin-financials"] }),
        qc.invalidateQueries({ queryKey: ["admin-payroll"] }),
        qc.invalidateQueries({ queryKey: ["admin-payroll-daily"] }),
        qc.invalidateQueries({ queryKey: ["admin-payroll-detail"] }),
        qc.invalidateQueries({ queryKey: ["barber-payments-history"] }),
        qc.invalidateQueries({ queryKey: ["reception-cash-summary"] }),
        qc.invalidateQueries({ queryKey: ["closings"] }),
      ]);

      await router.invalidate();
      console.log("[reset] payroll recalculated: closed_sales only");

      setCompleted(true);
      close();
    } catch (err) {
      const e = err as { message?: string; details?: string; hint?: string; code?: string };
      const msg = [e.message, e.details, e.hint, e.code ? `(${e.code})` : null]
        .filter(Boolean)
        .join(" — ");
      console.error("[reset] failed:", err);
      setLastError(msg || "Error desconocido");
      toast.error("No se pudo resetear", { description: msg || "Error desconocido" });
    } finally {
      setRunning(false);
    }
  };

  if (completed) {
    return (
      <Card className="mt-6 border-border p-4 bg-card">
        <div className="flex items-start gap-3">
          <div className="rounded-md bg-primary/10 p-2">
            <RotateCcw className="h-4 w-4 text-primary" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Datos de prueba eliminados correctamente.
            </h3>
            <p className="text-xs text-muted-foreground max-w-md">
              Dashboard, nómina, cierres, reportes y recepción fueron recargados con datos
              operativos vacíos.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-4 bg-card border-destructive/30 mt-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="rounded-md bg-destructive/10 p-2">
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground">Zona de pruebas</h3>
            <p className="text-xs text-muted-foreground max-w-md">
              Elimina datos operativos (citas, ventas, pagos, cierres) sin tocar usuarios, barberos,
              clientes, servicios ni configuración.
            </p>
          </div>
        </div>
        <Button
          variant="destructive"
          size="sm"
          onClick={() => setOpen(true)}
          disabled={blocked}
          title={blocked ? "Deshabilitado en producción" : undefined}
        >
          <RotateCcw className="h-4 w-4 mr-2" />
          Resetear datos de prueba
        </Button>
      </div>

      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Resetear datos de prueba
            </DialogTitle>
            <DialogDescription>
              Esto eliminará citas, ventas, pagos y cierres. No eliminará clientes, servicios ni
              usuarios.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={deleteClients}
                onCheckedChange={(v) => setDeleteClients(v === true)}
              />
              También eliminar clientes demo
            </label>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Para confirmar, escribe <span className="font-mono text-destructive">RESET</span>
              </label>
              <Input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="RESET"
                autoFocus
              />
            </div>

            {lastError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive whitespace-pre-wrap break-words">
                <strong className="block mb-1">Error:</strong>
                {lastError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={running}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => void run()}
              disabled={confirmText !== "RESET" || running}
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Eliminando…
                </>
              ) : (
                "Eliminar definitivamente"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
