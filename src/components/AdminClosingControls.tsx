import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarIcon, Loader2, Receipt, Users } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { formatCRC } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Mode = "general" | "barber" | null;

interface BarberRow {
  id: string;
  full_name: string;
}

/**
 * Admin-only controls to generate per-barber or business-wide daily closings.
 * Calls SECURITY DEFINER RPCs that upsert role-restricted internal messages.
 */
export function AdminClosingControls() {
  const [mode, setMode] = useState<Mode>(null);
  const [date, setDate] = useState<Date>(new Date());
  const [barberId, setBarberId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const { data: barbers } = useQuery({
    queryKey: ["admin-closing", "barbers-with-role"],
    queryFn: async (): Promise<BarberRow[]> => {
      const { data: roles, error: rolesErr } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      if (rolesErr) throw rolesErr;
      const ids = (roles ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data, error } = await supabase
        .from("barbers")
        .select("id, full_name")
        .in("id", ids)
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return (data ?? []) as BarberRow[];
    },
  });

  const dateStr = format(date, "yyyy-MM-dd");

  const runGeneral = async () => {
    setLoading(true);
    try {
      console.log("[admin_close_general] request", { closing_date: dateStr, audience_type: "admin" });
      const { data, error } = await supabase.rpc(
        "admin_close_general" as never,
        { p_date: dateStr } as never,
      );
      if (error) throw error;
      const r = (data ?? {}) as {
        total_generated?: number;
        total_commissions?: number;
        neto_negocio?: number;
        day_start?: string;
        day_end?: string;
        total_services?: number;
        total_products?: number;
      };
      console.log("[admin_close_general] result", r);
      toast.success("Cierre general generado", {
        description: `Total: ${formatCRC(Number(r.total_generated ?? 0))} · Comisiones: ${formatCRC(Number(r.total_commissions ?? 0))} · Neto: ${formatCRC(Number(r.neto_negocio ?? 0))}`,
      });
    } catch (err) {
      console.error("[admin_close_general] failed", err);
      const e = err as { message?: string; details?: string; hint?: string };
      const msg = [e.message, e.details, e.hint].filter(Boolean).join(" · ") || "Error desconocido";
      toast.error("No pudimos generar el cierre general", { description: msg });
    } finally {
      setLoading(false);
    }
  };

  const runBarber = async () => {
    if (!barberId) {
      toast.error("Selecciona un barbero");
      return;
    }
    setLoading(true);
    try {
      console.log("[admin_close_barber] request", { closing_date: dateStr, barber_id: barberId, audience_type: "admin" });
      const { data, error } = await supabase.rpc(
        "admin_close_barber" as never,
        { p_barber_id: barberId, p_date: dateStr } as never,
      );
      if (error) throw error;
      const r = (data ?? {}) as {
        total_generated?: number;
        total_commission?: number;
        barber_name?: string;
        services?: number;
        products?: number;
        day_start?: string;
        day_end?: string;
      };
      console.log("[admin_close_barber] result", r);
      toast.success(`Cierre de ${r.barber_name ?? "barbero"} generado`, {
        description: `Total: ${formatCRC(Number(r.total_generated ?? 0))} · Comisión: ${formatCRC(Number(r.total_commission ?? 0))}`,
      });
    } catch (err) {
      console.error("[admin_close_barber] failed", err);
      const e = err as { message?: string; details?: string; hint?: string };
      const msg = [e.message, e.details, e.hint].filter(Boolean).join(" · ") || "Error desconocido";
      toast.error("No pudimos generar el cierre del barbero", { description: msg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="p-4 bg-card border-border mb-6">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Cierres del día</h3>
          <p className="text-xs text-muted-foreground">Genera cierres financieros visibles solo para Admin.</p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={mode === "general" ? "default" : "outline"}
            className={cn(mode === "general" && "bg-gold text-background hover:bg-gold/90")}
            onClick={() => setMode((m) => (m === "general" ? null : "general"))}
          >
            <Receipt className="h-3.5 w-3.5 mr-1.5" />
            Cierre general
          </Button>
          <Button
            size="sm"
            variant={mode === "barber" ? "default" : "outline"}
            className={cn(mode === "barber" && "bg-gold text-background hover:bg-gold/90")}
            onClick={() => setMode((m) => (m === "barber" ? null : "barber"))}
          >
            <Users className="h-3.5 w-3.5 mr-1.5" />
            Cierre por barbero
          </Button>
        </div>
      </div>

      {mode && (
        <div className="flex items-end gap-2 flex-wrap pt-2 border-t border-border">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Fecha</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="justify-start font-normal">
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
                  className={cn("p-3 pointer-events-auto")}
                />
              </PopoverContent>
            </Popover>
          </div>

          {mode === "barber" && (
            <div className="flex flex-col gap-1 min-w-[200px]">
              <span className="text-xs text-muted-foreground">Barbero</span>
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
          )}

          <Button
            size="sm"
            disabled={loading || (mode === "barber" && !barberId)}
            onClick={() => (mode === "general" ? runGeneral() : runBarber())}
            className="bg-gold text-background hover:bg-gold/90"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
            {mode === "general" ? "Generar cierre general" : "Generar cierre"}
          </Button>
        </div>
      )}
    </Card>
  );
}
