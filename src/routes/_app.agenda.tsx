import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Calendar as CalendarIcon,
  MoreVertical,
  Sparkles,
  TrendingUp,
  CalendarDays,
  AlertCircle,
  Coffee,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";

import {
  AppointmentDialog,
  type AppointmentEditing,
} from "@/components/AppointmentDialog";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/agenda")({
  component: AgendaPage,
});

interface AppointmentRow {
  id: string;
  client_id: string;
  barber_id: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  status: string;
  source: string;
  notes: string | null;
  cancellation_reason: string | null;
}

interface AppointmentService {
  appointment_id: string;
  service_id: string | null;
  service_name_snapshot: string;
  duration_minutes_snapshot: number;
}

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Programada",
  arrived: "Llegó",
  in_service: "En servicio",
  ready_to_charge: "Para cobrar",
  completed: "Finalizada",
  no_show: "No vino",
  cancelled: "Cancelada",
};

const STATUS_EMOJI: Record<string, string> = {
  scheduled: "🟡",
  arrived: "🔵",
  in_service: "🟠",
  ready_to_charge: "🟢",
  completed: "✅",
  no_show: "⚫",
  cancelled: "🔴",
};

// Professional luxury POS palette — subtle saturation on dark surfaces.
const STATUS_CLASS: Record<string, string> = {
  scheduled:
    "bg-zinc-900/60 text-zinc-100 border-l-4 border-l-gold/60 border-y border-r border-border",
  arrived:
    "bg-sky-500/10 text-sky-50 border-l-4 border-l-sky-400 border-y border-r border-sky-500/25",
  in_service:
    "bg-orange-500/15 text-orange-50 border-l-4 border-l-orange-400 border-y border-r border-orange-500/30 shadow-[0_0_10px_-4px_rgba(251,146,60,0.5)]",
  ready_to_charge:
    "bg-emerald-500/15 text-emerald-50 border-l-4 border-l-emerald-400 border-y border-r border-emerald-500/30 shadow-[0_0_12px_-4px_rgba(52,211,153,0.5)]",
  completed:
    "bg-emerald-900/30 text-emerald-200/80 border-l-4 border-l-emerald-700 border-y border-r border-emerald-900/50",
  no_show:
    "bg-orange-900/25 text-orange-200/80 border-l-4 border-l-orange-700 border-y border-r border-orange-900/40",
  cancelled:
    "bg-red-950/30 text-red-200/70 border-l-4 border-l-red-700 border-y border-r border-red-900/40 opacity-60",
};

// Pill-style badge per status, high contrast & uppercase.
const STATUS_BADGE: Record<string, string> = {
  scheduled: "bg-zinc-200 text-zinc-900",
  arrived: "bg-sky-400 text-sky-950",
  in_service: "bg-orange-400 text-orange-950",
  ready_to_charge: "bg-emerald-400 text-emerald-950",
  completed: "bg-emerald-700 text-emerald-50",
  no_show: "bg-orange-700 text-orange-50",
  cancelled: "bg-red-800 text-red-50",
};

// Subtle per-barber identity color (header tint + card top border accent).
const BARBER_ACCENTS = [
  { tint: "bg-sky-500/10 border-b-sky-500/40", top: "border-t-sky-400/70", dot: "bg-sky-400" },
  { tint: "bg-emerald-500/10 border-b-emerald-500/40", top: "border-t-emerald-400/70", dot: "bg-emerald-400" },
  { tint: "bg-purple-500/10 border-b-purple-500/40", top: "border-t-purple-400/70", dot: "bg-purple-400" },
  { tint: "bg-orange-500/10 border-b-orange-500/40", top: "border-t-orange-400/70", dot: "bg-orange-400" },
  { tint: "bg-pink-500/10 border-b-pink-500/40", top: "border-t-pink-400/70", dot: "bg-pink-400" },
  { tint: "bg-teal-500/10 border-b-teal-500/40", top: "border-t-teal-400/70", dot: "bg-teal-400" },
  { tint: "bg-indigo-500/10 border-b-indigo-500/40", top: "border-t-indigo-400/70", dot: "bg-indigo-400" },
  { tint: "bg-amber-500/10 border-b-amber-500/40", top: "border-t-amber-400/70", dot: "bg-amber-400" },
];
function barberAccent(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return BARBER_ACCENTS[h % BARBER_ACCENTS.length];
}

function todayCR(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function startOfWeek(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  const day = d.getUTCDay(); // 0=Sun
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

function weekDates(iso: string): string[] {
  const start = startOfWeek(iso);
  return Array.from({ length: 7 }, (_, i) => shiftDate(start, i));
}

function formatHuman(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("es-CR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function AgendaPage() {
  const { user, roles, hasAnyRole, hasRole } = useAuth();
  const navigate = useNavigate();
  const canView = hasAnyRole(["admin", "barber", "receptionist"]);
  const isBarberOnly = hasRole("barber") && !hasRole("admin") && !hasRole("receptionist");
  const canManage = hasRole("admin") || hasRole("receptionist");
  const canCharge = hasRole("admin") || hasRole("receptionist");

  const [view, setView] = useState<"day" | "week">("day");
  const [date, setDate] = useState(todayCR());
  const [filterBarberId, setFilterBarberId] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AppointmentEditing | null>(null);
  const [defaultStart, setDefaultStart] = useState("10:00");
  const [defaultBarber, setDefaultBarber] = useState<string | undefined>();
  const [prefillClientId, setPrefillClientId] = useState<string | undefined>();
  const [prefillClientName, setPrefillClientName] = useState<string | undefined>();
  const [prefillServiceIds, setPrefillServiceIds] = useState<string[] | undefined>();
  const [prefillNotes, setPrefillNotes] = useState<string | undefined>();
  const [showCancelled, setShowCancelled] = useState(true);
  const [cancelTarget, setCancelTarget] = useState<{ id: string; clientName: string } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelNote, setCancelNote] = useState("");
  const [density, setDensity] = useState<"compact" | "comfy" | "expanded">("comfy");

  const qc = useQueryClient();

  const dateRange = useMemo(
    () => (view === "day" ? [date] : weekDates(date)),
    [view, date],
  );

  const { data: barbers } = useQuery({
    queryKey: ["agenda-barbers-list"],
    enabled: canView,
    queryFn: async () => {
      // Only users with the 'barber' role are schedulable resources.
      // Excludes admin/receptionist accounts that may exist in the barbers table.
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      const barberIds = Array.from(
        new Set((roleRows ?? []).map((r) => r.user_id as string)),
      );
      if (barberIds.length === 0) return [];
      const { data } = await supabase
        .from("barbers")
        .select("id, full_name, is_active")
        .in("id", barberIds)
        .eq("is_active", true)
        .order("full_name");
      return data ?? [];
    },
  });

  const { data: appointments, isLoading } = useQuery({
    queryKey: [
      "agenda-appointments",
      dateRange[0],
      dateRange[dateRange.length - 1],
      isBarberOnly ? user?.id : "all",
    ],
    enabled: canView && !!user,
    queryFn: async () => {
      const from = dateRange[0];
      const to = dateRange[dateRange.length - 1];
      let q = supabase
        .from("appointments")
        .select(
          "id, client_id, barber_id, appointment_date, start_time, end_time, status, source, notes, cancellation_reason",
        )
        .gte("appointment_date", from)
        .lte("appointment_date", to)
        .order("appointment_date")
        .order("start_time");
      if (isBarberOnly) q = q.eq("barber_id", user!.id);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data ?? []) as AppointmentRow[];

      const ids = rows.map((r) => r.id);
      const clientIds = Array.from(new Set(rows.map((r) => r.client_id)));
      const [svc, cli] = await Promise.all([
        ids.length
          ? supabase
              .from("appointment_services")
              .select("appointment_id, service_id, service_name_snapshot, duration_minutes_snapshot")
              .in("appointment_id", ids)
          : Promise.resolve({ data: [] as AppointmentService[] }),
        clientIds.length
          ? supabase.from("clients").select("id, full_name, phone").in("id", clientIds)
          : Promise.resolve({ data: [] as { id: string; full_name: string; phone: string | null }[] }),
      ]);

      const svcMap = new Map<string, AppointmentService[]>();
      (svc.data ?? []).forEach((s) => {
        const arr = svcMap.get(s.appointment_id) ?? [];
        arr.push(s as AppointmentService);
        svcMap.set(s.appointment_id, arr);
      });
      const cliMap = new Map<string, { full_name: string; phone: string | null }>();
      (cli.data ?? []).forEach((c) =>
        cliMap.set(c.id, { full_name: c.full_name, phone: c.phone }),
      );

      return rows.map((r) => ({
        ...r,
        services: svcMap.get(r.id) ?? [],
        client_name: cliMap.get(r.client_id)?.full_name ?? "—",
        client_phone: cliMap.get(r.client_id)?.phone ?? null,
      }));
    },
  });

  const filtered = useMemo(() => {
    let list = appointments ?? [];
    if (!isBarberOnly && filterBarberId !== "all") {
      list = list.filter((a) => a.barber_id === filterBarberId);
    }
    if (filterStatus !== "all") {
      list = list.filter((a) => a.status === filterStatus);
    } else if (!showCancelled) {
      list = list.filter((a) => a.status !== "cancelled");
    }
    return list;
  }, [appointments, filterBarberId, filterStatus, isBarberOnly, showCancelled]);

  const dayStats = useMemo(() => {
    const list = (appointments ?? []).filter((a) => a.appointment_date === date);
    const total = list.length;
    const cancelled = list.filter((a) => a.status === "cancelled").length;
    const noShow = list.filter((a) => a.status === "no_show").length;
    const active = list.filter((a) => a.status !== "cancelled" && a.status !== "no_show");
    const bookedMin = active.reduce(
      (s, a) => s + (timeToMinutes(a.end_time) - timeToMinutes(a.start_time)),
      0,
    );
    const capacityMin =
      Math.max(1, (barbers ?? []).length) * (GRID_END_HOUR - GRID_START_HOUR) * 60 -
      Math.max(1, (barbers ?? []).length) * (LUNCH_END_MIN - LUNCH_START_MIN);
    const occupancy = Math.min(100, Math.round((bookedMin / capacityMin) * 100));
    return { total, cancelled, noShow, occupancy };
  }, [appointments, date, barbers]);

  const updateStatus = useMutation({
    mutationFn: async ({
      id,
      status,
      reason,
      note,
    }: {
      id: string;
      status: string;
      reason?: string;
      note?: string;
    }) => {
      const patch: {
        status: string;
        cancelled_at?: string;
        cancelled_by?: string | null;
        cancellation_reason?: string | null;
        notes?: string | null;
      } =
        status === "cancelled"
          ? {
              status,
              cancelled_at: new Date().toISOString(),
              cancelled_by: user?.id ?? null,
              cancellation_reason: reason ?? null,
            }
          : { status };
      if (status === "cancelled" && note) {
        patch.notes = note;
      }
      console.log("[lifecycle] appointment status →", { id, status, reason });
      const { error } = await supabase.from("appointments").update(patch).eq("id", id);
      if (error) {
        console.error("[lifecycle] appointment update failed", error);
        throw error;
      }
    },
    onSuccess: () => {
      toast.success("Estado actualizado");
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const startService = useMutation({
    mutationFn: async (appointmentId: string): Promise<string> => {
      console.log("[lifecycle] start_service_from_appointment →", appointmentId);
      const { data, error } = await supabase.rpc(
        "start_service_from_appointment" as never,
        { p_appointment_id: appointmentId } as never,
      );
      if (error) {
        console.error("[lifecycle] start_service failed", error);
        throw error;
      }
      console.log("[lifecycle] ticket created/reused →", data);
      return data as unknown as string;
    },
    onSuccess: () => {
      toast.success("Servicio iniciado");
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
      qc.invalidateQueries({ queryKey: ["active-ticket"] });
      // Stay on the agenda — user can click "Ir a Atención" if needed.
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const sendToCharge = useMutation({
    mutationFn: async (appointmentId: string): Promise<string> => {
      console.log("[lifecycle] mark_appointment_ready_to_charge →", appointmentId);
      const { data, error } = await supabase.rpc(
        "mark_appointment_ready_to_charge" as never,
        { p_appointment_id: appointmentId } as never,
      );
      if (error) {
        console.error("[lifecycle] mark_ready failed", error);
        throw error;
      }
      console.log("[lifecycle] ticket ready_to_charge →", data);
      return data as unknown as string;
    },
    onSuccess: () => {
      toast.success("Enviado a cobro");
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
      qc.invalidateQueries({ queryKey: ["active-ticket"] });
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const isAdmin = hasRole("admin");

  const hasOverlap = useCallback(
    (barber_id: string, startMin: number, endMin: number, ignoreId?: string): boolean => {
      const list = (appointments ?? []).filter(
        (a) =>
          a.barber_id === barber_id &&
          a.appointment_date === date &&
          a.id !== ignoreId &&
          a.status !== "cancelled" &&
          a.status !== "no_show",
      );
      return list.some((a) => {
        const s = timeToMinutes(a.start_time);
        const e = timeToMinutes(a.end_time);
        return startMin < e && endMin > s;
      });
    },
    [appointments, date],
  );

  const updateTime = useMutation({
    mutationFn: async ({
      id,
      start_time,
      end_time,
      barber_id,
    }: {
      id: string;
      start_time: string;
      end_time: string;
      barber_id?: string;
    }) => {
      const patch: {
        start_time: string;
        end_time: string;
        updated_by: string | null;
        barber_id?: string;
      } = { start_time, end_time, updated_by: user?.id ?? null };
      if (barber_id) patch.barber_id = barber_id;
      const { error } = await supabase.from("appointments").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const barberMap = useMemo(() => {
    const m = new Map<string, string>();
    (barbers ?? []).forEach((b) => m.set(b.id, b.full_name));
    return m;
  }, [barbers]);

  if (!canView) return <Navigate to="/dashboard" replace />;

  const openCreate = (slotTime?: string, barberId?: string) => {
    setEditing(null);
    setDefaultStart(slotTime ?? "10:00");
    setDefaultBarber(barberId ?? (isBarberOnly ? user?.id : undefined));
    setPrefillClientId(undefined);
    setPrefillClientName(undefined);
    setPrefillServiceIds(undefined);
    setPrefillNotes(undefined);
    setDialogOpen(true);
  };

  const openDuplicate = (apt: AppointmentItem) => {
    setEditing(null);
    setDefaultStart(apt.start_time.slice(0, 5));
    setDefaultBarber(apt.barber_id);
    setPrefillClientId(apt.client_id);
    setPrefillClientName(apt.client_name);
    setPrefillServiceIds(
      apt.services.map((s) => s.service_id).filter(Boolean) as string[],
    );
    setPrefillNotes(apt.notes ?? undefined);
    setDialogOpen(true);
  };

  const openEdit = (apt: (typeof filtered)[number]) => {
    setEditing({
      id: apt.id,
      client_id: apt.client_id,
      barber_id: apt.barber_id,
      appointment_date: apt.appointment_date,
      start_time: apt.start_time,
      end_time: apt.end_time,
      notes: apt.notes,
      status: apt.status,
      source: apt.source,
      service_ids: apt.services.map((s) => s.service_id).filter(Boolean) as string[],
    });
    setDialogOpen(true);
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <PageHeader
        title={isBarberOnly ? "Mi agenda" : "Agenda"}
        subtitle="Citas y horarios de los barberos."
      />

      {/* Quick stats strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatTile
          icon={<CalendarDays className="h-4 w-4" />}
          label="Citas del día"
          value={String(dayStats.total)}
          tone="gold"
        />
        <StatTile
          icon={<TrendingUp className="h-4 w-4" />}
          label="Ocupación"
          value={`${dayStats.occupancy}%`}
          tone="emerald"
        />
        <StatTile
          icon={<AlertCircle className="h-4 w-4" />}
          label="Canceladas"
          value={String(dayStats.cancelled)}
          tone="red"
        />
        <StatTile
          icon={<AlertCircle className="h-4 w-4" />}
          label="No vino"
          value={String(dayStats.noShow)}
          tone="amber"
        />
      </div>

      {/* Premium toolbar — sticky on tablet so date + CTA stay reachable */}
      <Card className="p-3 md:p-4 bg-card/90 backdrop-blur border-border shadow-lg sticky top-14 xl:top-2 z-20">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* LEFT: date nav */}
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="icon"
              onClick={() => setDate(shiftDate(date, view === "day" ? -1 : -7))}
              className="h-11 w-11 hover:border-gold/50"
              aria-label="Anterior"
            >
              <ChevronLeft className="h-5 w-5" />
            </Button>
            <Button
              variant="outline"
              onClick={() => setDate(todayCR())}
              className="h-11 px-4 text-sm hover:border-gold/50"
            >
              <CalendarIcon className="h-4 w-4 mr-1.5" /> Hoy
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setDate(shiftDate(date, view === "day" ? 1 : 7))}
              className="h-11 w-11 hover:border-gold/50"
              aria-label="Siguiente"
            >
              <ChevronRight className="h-5 w-5" />
            </Button>
            <div className="ml-3 text-sm md:text-base font-medium hidden md:block">
              {view === "day"
                ? formatHuman(date)
                : `${formatHuman(dateRange[0])} – ${formatHuman(dateRange[6])}`}
            </div>
          </div>

          {/* CENTER: day/week toggle — larger touch target */}
          <div className="flex rounded-lg border border-border overflow-hidden shadow-sm">
            <button
              className={cn(
                "h-11 px-5 text-sm font-semibold transition-colors min-w-[64px]",
                view === "day" ? "bg-gold text-background" : "bg-card hover:bg-muted/50",
              )}
              onClick={() => setView("day")}
            >
              Día
            </button>
            <button
              className={cn(
                "h-11 px-5 text-sm font-semibold transition-colors min-w-[80px]",
                view === "week" ? "bg-gold text-background" : "bg-card hover:bg-muted/50",
              )}
              onClick={() => setView("week")}
            >
              Semana
            </button>
          </div>

          {/* RIGHT: filters + new */}
          <div className="flex items-center gap-2 flex-wrap ml-auto">
            {!isBarberOnly && (
              <Select value={filterBarberId} onValueChange={setFilterBarberId}>
                <SelectTrigger className="h-11 w-44 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los barberos</SelectItem>
                  {(barbers ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.full_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="h-11 w-44 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los estados</SelectItem>
                {Object.entries(STATUS_LABEL).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {STATUS_EMOJI[k]} {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={density} onValueChange={(v) => setDensity(v as typeof density)}>
              <SelectTrigger className="h-11 w-36 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="compact">Compacta</SelectItem>
                <SelectItem value="comfy">Cómoda</SelectItem>
                <SelectItem value="expanded">Expandida</SelectItem>
              </SelectContent>
            </Select>

            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground select-none rounded-lg border border-border h-11 px-3">
              <Switch checked={showCancelled} onCheckedChange={setShowCancelled} />
              <span className="hidden sm:inline">Canceladas</span>
            </label>

            <Button
              onClick={() => openCreate()}
              size="lg"
              className="h-12 px-6 text-base bg-gold text-background hover:bg-gold/90 shadow-[0_0_24px_-6px_rgba(212,175,55,0.7)] hover:shadow-[0_0_28px_-4px_rgba(212,175,55,0.85)] font-semibold transition-shadow"
            >
              <Sparkles className="h-5 w-5 mr-2" />
              Nueva cita
            </Button>
          </div>
        </div>
      </Card>

      {/* Status legend — tap-to-filter for fast triage */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setFilterStatus("all")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-95",
            filterStatus === "all"
              ? "bg-foreground text-background border-foreground"
              : "bg-card text-muted-foreground border-border hover:border-gold/40",
          )}
        >
          Todos
        </button>
        {(["scheduled", "arrived", "in_service", "ready_to_charge", "completed", "no_show", "cancelled"] as const).map(
          (s) => {
            const active = filterStatus === s;
            return (
              <button
                key={s}
                onClick={() => setFilterStatus(active ? "all" : s)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-95",
                  STATUS_BADGE[s],
                  active && "ring-2 ring-gold ring-offset-2 ring-offset-background scale-[1.04]",
                )}
              >
                <span>{STATUS_EMOJI[s]}</span>
                {STATUS_LABEL[s]}
              </button>
            );
          },
        )}
      </div>


      {isLoading ? (
        <Card className="p-6 text-sm text-muted-foreground">Cargando…</Card>
      ) : view === "day" ? (
        <DayTimeGrid
          date={date}
          items={filtered}
          barbers={(barbers ?? []).filter(
            (b) =>
              isBarberOnly
                ? b.id === user?.id
                : filterBarberId === "all" || b.id === filterBarberId,
          )}
          onEdit={openEdit}
          onCreateSlot={(barberId, startTime) => {
            setEditing(null);
            setDefaultBarber(barberId);
            setDefaultStart(startTime);
            setDialogOpen(true);
          }}
          onMove={(id, start_time, end_time, barber_id) => {
            const sm = timeToMinutes(start_time);
            const em = timeToMinutes(end_time);
            const targetBarber = barber_id ?? "";
            if (targetBarber && hasOverlap(targetBarber, sm, em, id) && !isAdmin) {
              toast.error("Este horario ya está ocupado");
              return;
            }
            updateTime.mutate({ id, start_time, end_time, barber_id });
          }}
          hasOverlap={hasOverlap}
          isAdmin={isAdmin}
          onMarkArrived={(id) => updateStatus.mutate({ id, status: "arrived" })}
          onStartService={(id) => startService.mutate(id)}
          onSetReady={(id) => sendToCharge.mutate(id)}
          onComplete={(id) => updateStatus.mutate({ id, status: "completed" })}
          onGoToAttention={() => {
            if (canCharge) navigate({ to: "/reception" });
            else if (isBarberOnly) navigate({ to: "/pos-barber" });
          }}
          onRequestCancel={(id, clientName) => {
            setCancelTarget({ id, clientName });
            setCancelReason("");
            setCancelNote("");
          }}
          onMarkNoShow={(id) => {
            if (window.confirm("¿Confirmar que el cliente no llegó?")) {
              updateStatus.mutate({ id, status: "no_show" });
            }
          }}
          onDuplicate={openDuplicate}
          canManage={canManage}
          isBarberOnly={isBarberOnly}
          canCharge={canCharge}
          currentUserId={user?.id ?? null}
        />
      ) : (
        <WeekGrid
          dates={dateRange}
          items={filtered}
          roles={roles}
          barberMap={barberMap}
          onEdit={openEdit}
          onCreate={(d) => {
            setDate(d);
            openCreate("10:00");
          }}
          canManage={canManage}
        />
      )}

      <AppointmentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        defaultDate={date}
        defaultBarberId={defaultBarber}
        defaultStartTime={defaultStart}
        editing={editing}
        defaultClientId={prefillClientId}
        defaultClientName={prefillClientName}
        defaultServiceIds={prefillServiceIds}
        defaultNotes={prefillNotes}
        unlockClient
      />


      {/* Cancel appointment dialog */}
      <Dialog
        open={!!cancelTarget}
        onOpenChange={(o) => {
          if (!o) setCancelTarget(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-xl">Cancelar cita</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {cancelTarget && (
              <p className="text-sm text-muted-foreground">
                Cliente: <span className="text-foreground font-semibold text-base">{cancelTarget.clientName}</span>
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="cancel-reason" className="text-sm font-medium">Motivo de cancelación *</Label>
              <Textarea
                id="cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Cliente reprogramó, no se presentó, etc."
                rows={3}
                className="text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cancel-note" className="text-sm font-medium">Nota interna (opcional)</Label>
              <Textarea
                id="cancel-note"
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                rows={2}
                className="text-base"
              />
            </div>
            <p className="text-xs text-muted-foreground bg-muted/40 rounded-md p-2.5 border border-border/60">
              💡 La cita quedará visible en la agenda como <span className="font-semibold text-red-400">cancelada</span>.
              Podés crear una nueva cita en ese horario si el barbero tiene disponibilidad.
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCancelTarget(null)} className="h-12 px-5">
              Volver
            </Button>
            <Button
              variant="destructive"
              disabled={!cancelReason.trim() || updateStatus.isPending}
              className="h-12 px-6 font-semibold"
              onClick={() => {
                if (!cancelTarget) return;
                updateStatus.mutate(
                  {
                    id: cancelTarget.id,
                    status: "cancelled",
                    reason: cancelReason.trim(),
                    note: cancelNote.trim() || undefined,
                  },
                  { onSuccess: () => setCancelTarget(null) },
                );
              }}
            >
              Confirmar cancelación
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}


type AppointmentItem = {
  id: string;
  client_id: string;
  barber_id: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  status: string;
  source: string;
  notes: string | null;
  cancellation_reason: string | null;
  services: AppointmentService[];
  client_name: string;
  client_phone: string | null;
};

// (legacy AppointmentCard removed in favor of DayTimeGrid)


// ============================================================
// Time-grid calendar (Google Calendar / Bewe style)
// ============================================================
const GRID_START_HOUR = 10;
const GRID_END_HOUR = 20;
const SLOT_MINUTES = 10; // 10-minute precision
const SLOT_PX = 18; // height per 10-min slot → hour = 108px (tablet-friendly touch height)
const TOTAL_SLOTS = ((GRID_END_HOUR - GRID_START_HOUR) * 60) / SLOT_MINUTES;
const GRID_HEIGHT = TOTAL_SLOTS * SLOT_PX;
const PX_PER_MIN = SLOT_PX / SLOT_MINUTES;
const LUNCH_START_MIN = 13 * 60;
const LUNCH_END_MIN = 14 * 60;
const DAY_START_MIN = GRID_START_HOUR * 60;
const DAY_END_MIN = GRID_END_HOUR * 60;

export function isInvalidRange(startMin: number, endMin: number): string | null {
  if (startMin < DAY_START_MIN || endMin > DAY_END_MIN) {
    return "Este horario no está disponible";
  }
  // overlap with lunch
  if (startMin < LUNCH_END_MIN && endMin > LUNCH_START_MIN) {
    return "Este horario no está disponible";
  }
  return null;
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function minutesToTime(min: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}
function format12h(t: string): string {
  const [h, m] = t.slice(0, 5).split(":").map(Number);
  const period = h < 12 ? "AM" : "PM";
  const display = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${display}:${String(m).padStart(2, "0")} ${period}`;
}
function minutesToTop(min: number): number {
  return (min - GRID_START_HOUR * 60) * PX_PER_MIN;
}
function topToMinutes(top: number): number {
  const min = top / PX_PER_MIN;
  // snap to nearest 10 minutes
  return GRID_START_HOUR * 60 + Math.round(min / SLOT_MINUTES) * SLOT_MINUTES;
}

interface BarberLite {
  id: string;
  full_name: string;
}

function DayTimeGrid({
  date,
  items,
  barbers,
  onEdit,
  onCreateSlot,
  onMove,
  hasOverlap,
  isAdmin,
  onMarkArrived,
  onStartService,
  onSetReady,
  onComplete,
  onGoToAttention,
  onRequestCancel,
  onMarkNoShow,
  onDuplicate,
  canManage,
  isBarberOnly,
  canCharge,
  currentUserId,
}: {
  date: string;
  items: AppointmentItem[];
  barbers: BarberLite[];
  onEdit: (a: AppointmentItem) => void;
  onCreateSlot: (barberId: string, startTime: string) => void;
  onMove: (id: string, start_time: string, end_time: string, barber_id?: string) => void;
  hasOverlap: (barber_id: string, startMin: number, endMin: number, ignoreId?: string) => boolean;
  isAdmin: boolean;
  onMarkArrived: (id: string) => void;
  onStartService: (id: string) => void;
  onSetReady: (id: string) => void;
  onComplete: (id: string) => void;
  onGoToAttention: () => void;
  onRequestCancel: (id: string, clientName: string) => void;
  onMarkNoShow: (id: string) => void;
  onDuplicate: (a: AppointmentItem) => void;
  canManage: boolean;
  isBarberOnly: boolean;
  canCharge: boolean;
  currentUserId: string | null;
}) {
  const cols = barbers.length > 0 ? barbers : [{ id: "__none__", full_name: "Sin barbero" }];
  const [drag, setDrag] = useState<
    | null
    | {
        kind: "create";
        colId: string;
        startMin: number;
        currentMin: number;
      }
    | {
        kind: "move" | "resize";
        id: string;
        colId: string;
        offsetMin: number;
        startMin: number;
        endMin: number;
      }
  >(null);

  const containerRef = useRef<HTMLDivElement | null>(null);

  const itemsByCol = useMemo(() => {
    const m = new Map<string, AppointmentItem[]>();
    cols.forEach((c) => m.set(c.id, []));
    items.forEach((it) => {
      const arr = m.get(it.barber_id);
      if (arr) arr.push(it);
    });
    return m;
  }, [cols, items]);

  const colFromEvent = (clientX: number): string | null => {
    const el = containerRef.current;
    if (!el) return null;
    const cells = el.querySelectorAll<HTMLDivElement>("[data-barber-col]");
    for (const c of cells) {
      const r = c.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right) {
        return c.dataset.barberCol ?? null;
      }
    }
    return null;
  };
  const minutesFromEvent = (clientY: number): number => {
    const el = containerRef.current?.querySelector<HTMLDivElement>("[data-grid-body]");
    if (!el) return GRID_START_HOUR * 60;
    const r = el.getBoundingClientRect();
    return topToMinutes(clientY - r.top);
  };

  const onPointerDownEmpty = (e: React.PointerEvent, colId: string) => {
    if (!canManage && !isBarberOnly) return;
    if (colId === "__none__") return;
    const min = minutesFromEvent(e.clientY);
    setDrag({ kind: "create", colId, startMin: min, currentMin: min + SLOT_MINUTES });
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const onPointerDownCard = (
    e: React.PointerEvent,
    apt: AppointmentItem,
    mode: "move" | "resize",
  ) => {
    if (!canManage && !isBarberOnly) return;
    e.stopPropagation();
    const startMin = timeToMinutes(apt.start_time);
    const endMin = timeToMinutes(apt.end_time);
    const cur = minutesFromEvent(e.clientY);
    setDrag({
      kind: mode,
      id: apt.id,
      colId: apt.barber_id,
      offsetMin: cur - startMin,
      startMin,
      endMin,
    });
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      if (!drag) return;
      const min = topToMinutes(
        e.clientY -
          (containerRef.current?.querySelector<HTMLDivElement>("[data-grid-body]")?.getBoundingClientRect()
            .top ?? 0),
      );
      if (drag.kind === "create") {
        setDrag({ ...drag, currentMin: Math.max(drag.startMin + SLOT_MINUTES, min) });
      } else if (drag.kind === "move") {
        const newCol = colFromEvent(e.clientX) ?? drag.colId;
        const dur = drag.endMin - drag.startMin;
        const newStart = min - drag.offsetMin;
        setDrag({
          ...drag,
          colId: newCol,
          startMin: newStart,
          endMin: newStart + dur,
        });
      } else {
        setDrag({ ...drag, endMin: Math.max(drag.startMin + SLOT_MINUTES, min) });
      }
    },
    [drag],
  );

  const onPointerUp = useCallback(() => {
    if (!drag) return;
    if (drag.kind === "create") {
      const start = Math.min(drag.startMin, drag.currentMin);
      const end = Math.max(drag.startMin, drag.currentMin);
      const safeEnd = Math.max(end, start + SLOT_MINUTES);
      const err = isInvalidRange(start, safeEnd);
      if (err) {
        toast.error(err);
      } else if (
        drag.colId !== "__none__" &&
        hasOverlap(drag.colId, start, safeEnd) &&
        !isAdmin
      ) {
        toast.error("Este horario ya está ocupado");
      } else {
        onCreateSlot(drag.colId, minutesToTime(start));
      }
    } else {
      const err = isInvalidRange(drag.startMin, drag.endMin);
      if (err) {
        toast.error(err);
      } else {
        onMove(
          drag.id,
          minutesToTime(drag.startMin),
          minutesToTime(drag.endMin),
          drag.colId !== "__none__" ? drag.colId : undefined,
        );
      }
    }
    setDrag(null);
  }, [drag, onCreateSlot, onMove, hasOverlap, isAdmin]);

  useEffect(() => {
    if (!drag) return;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [drag, onPointerMove, onPointerUp]);

  const hourLabels: number[] = [];
  for (let h = GRID_START_HOUR; h < GRID_END_HOUR; h++) hourLabels.push(h);

  // Current time line (only when viewing today CR)
  const [nowMin, setNowMin] = useState<number | null>(null);
  useEffect(() => {
    const compute = () => {
      const today = todayCR();
      if (date !== today) {
        setNowMin(null);
        return;
      }
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/Costa_Rica",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date());
      const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
      const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
      setNowMin(h * 60 + m);
    };
    compute();
    const id = setInterval(compute, 60_000);
    return () => clearInterval(id);
  }, [date]);

  // Highlight next upcoming appointment id (only for today, considering visible items)
  const nextAptId = useMemo(() => {
    if (nowMin == null) return null;
    const upcoming = items
      .filter((a) => timeToMinutes(a.start_time) >= nowMin && a.status === "scheduled")
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
    return upcoming[0]?.id ?? null;
  }, [items, nowMin]);

  const showNowLine = nowMin != null && nowMin >= DAY_START_MIN && nowMin <= DAY_END_MIN;
  const pastFadeHeight = showNowLine ? minutesToTop(nowMin!) : 0;

  return (
    <Card className="bg-card border-border overflow-hidden">
      <div className="overflow-auto" ref={containerRef}>
        <div
          className="grid sticky top-0 z-20 bg-card border-b border-border"
          style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(160px, 1fr))` }}
        >
          <div className="p-2 text-[11px] text-muted-foreground">{formatHuman(date)}</div>
          {cols.map((c) => {
            const ac = c.id === "__none__" ? null : barberAccent(c.id);
            return (
              <div
                key={c.id}
                className={cn(
                  "p-2 text-sm font-medium border-l border-border truncate flex items-center gap-2 border-b-2",
                  ac?.tint,
                )}
              >
                {ac && <span className={cn("inline-block h-2 w-2 rounded-full", ac.dot)} />}
                {c.full_name}
              </div>
            );
          })}
        </div>

        <div
          className="grid relative"
          style={{
            gridTemplateColumns: `64px repeat(${cols.length}, minmax(160px, 1fr))`,
            height: GRID_HEIGHT + 140,
            paddingBottom: 140,
          }}
          data-grid-body
        >
          {/* hour labels */}
          <div className="relative border-r border-border">
            {hourLabels.map((h, idx) => {
              const period = h < 12 ? "AM" : "PM";
              const display = h === 0 ? 12 : h > 12 ? h - 12 : h;
              return (
                <div
                  key={h}
                  className={`absolute left-0 right-0 text-[10px] text-muted-foreground pl-1 ${idx === 0 ? "" : "-translate-y-1/2"}`}
                  style={{ top: minutesToTop(h * 60) }}
                >
                  {display} {period}
                </div>
              );
            })}
          </div>

          {/* Past time fade overlay */}
          {showNowLine && pastFadeHeight > 0 && (
            <div
              className="absolute left-[64px] right-0 top-0 bg-background/50 pointer-events-none z-[5]"
              style={{ height: pastFadeHeight }}
            />
          )}

          {/* Current time line */}
          {showNowLine && (
            <div
              className="absolute left-0 right-0 pointer-events-none z-[15] flex items-center"
              style={{ top: minutesToTop(nowMin!) }}
            >
              <div className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-red-500 text-white px-2 py-0.5 text-[10px] font-bold shadow-[0_0_12px_rgba(239,68,68,0.6)] tabular-nums">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                {format12h(minutesToTime(nowMin!))}
              </div>
              <div className="flex-1 h-[2px] bg-gradient-to-r from-red-500 via-red-500/70 to-red-500/20" />
            </div>
          )}

          {/* per-barber columns */}
          {cols.map((col) => {
            const colItems = itemsByCol.get(col.id) ?? [];
            return (
              <div
                key={col.id}
                data-barber-col={col.id}
                className="relative border-l border-border group/col hover:bg-gold/[0.02] transition-colors"
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest("[data-apt-card]")) return;
                  onPointerDownEmpty(e, col.id);
                }}
              >
                {/* hour gridlines (strong) */}
                {hourLabels.map((h) => (
                  <div
                    key={h}
                    className="absolute left-0 right-0 border-t border-border/70"
                    style={{ top: minutesToTop(h * 60) }}
                  />
                ))}
                {/* 30-min mid line */}
                {hourLabels.map((h) => (
                  <div
                    key={`half-${h}`}
                    className="absolute left-0 right-0 border-t border-dashed border-border/30"
                    style={{ top: minutesToTop(h * 60 + 30) }}
                  />
                ))}
                {/* 10-min gridlines (light) */}
                {hourLabels.flatMap((h) =>
                  [10, 20, 40, 50].map((m) => (
                    <div
                      key={`m-${h}-${m}`}
                      className="absolute left-0 right-0 border-t border-border/15"
                      style={{ top: minutesToTop(h * 60 + m) }}
                    />
                  )),
                )}

                {/* lunch block — premium */}
                <div
                  className="absolute left-1 right-1 rounded-lg pointer-events-none overflow-hidden"
                  style={{
                    top: minutesToTop(LUNCH_START_MIN),
                    height: (LUNCH_END_MIN - LUNCH_START_MIN) * PX_PER_MIN,
                  }}
                >
                  <div
                    className="absolute inset-0 opacity-60"
                    style={{
                      background:
                        "repeating-linear-gradient(45deg, hsl(var(--muted)) 0 8px, transparent 8px 16px)",
                    }}
                  />
                  <div className="absolute inset-0 bg-amber-500/5 border border-amber-500/25 rounded-lg" />
                  <div className="relative z-10 h-full flex items-center justify-center gap-2">
                    <Coffee className="h-4 w-4 text-amber-400/80" />
                    <div className="flex flex-col leading-tight">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400/90">
                        Almuerzo
                      </span>
                      <span className="text-[9px] text-muted-foreground font-mono">
                        1:00 PM – 2:00 PM
                      </span>
                    </div>
                  </div>
                </div>

                {/* drag-create preview */}
                {drag?.kind === "create" && drag.colId === col.id && (
                  <div
                    className="absolute left-1 right-1 rounded bg-gold/20 border border-gold/50 pointer-events-none"
                    style={{
                      top: minutesToTop(Math.min(drag.startMin, drag.currentMin)),
                      height:
                        Math.abs(drag.currentMin - drag.startMin) * PX_PER_MIN,
                    }}
                  />
                )}

                {/* appointments */}
                {colItems.map((apt) => {
                  const isDragging = drag && "id" in drag && drag.id === apt.id;
                  const startMin = isDragging ? drag.startMin : timeToMinutes(apt.start_time);
                  const endMin = isDragging ? drag.endMin : timeToMinutes(apt.end_time);
                  const top = minutesToTop(startMin);
                  const naturalHeight = (endMin - startMin) * PX_PER_MIN - 2;
                  if (isDragging && drag.colId !== col.id) return null;
                  const ac = barberAccent(apt.barber_id);
                  const isCancelled = apt.status === "cancelled";
                  const canActOnThis =
                    canManage || (currentUserId && apt.barber_id === currentUserId);
                  const stopProp = (e: React.PointerEvent | React.MouseEvent) => {
                    e.stopPropagation();
                  };
                  type ChipTone = "neutral" | "primary" | "success" | "warning" | "danger";
                  const chipToneCls: Record<ChipTone, string> = {
                    neutral: "bg-background/80 text-foreground border-border hover:bg-background",
                    primary: "bg-sky-500/25 text-sky-50 border-sky-400/60 hover:bg-sky-500/35",
                    success: "bg-emerald-500/25 text-emerald-50 border-emerald-400/60 hover:bg-emerald-500/35",
                    warning: "bg-amber-500/25 text-amber-50 border-amber-400/60 hover:bg-amber-500/35",
                    danger: "bg-destructive/25 text-destructive border-destructive/60 hover:bg-destructive/35",
                  };
                  const ChipBtn = ({
                    label,
                    tone = "neutral",
                    onClick,
                  }: {
                    label: string;
                    tone?: ChipTone;
                    onClick: () => void;
                  }) => (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClick();
                      }}
                      onPointerDown={stopProp}
                      className={cn(
                        "min-h-10 px-3.5 rounded-full text-xs font-semibold border inline-flex items-center justify-center transition-colors",
                        chipToneCls[tone],
                      )}
                    >
                      {label}
                    </button>
                  );
                  // Context-aware actions
                  const actions: Array<{ label: string; tone: ChipTone; onClick: () => void }> = [];
                  if (canActOnThis) {
                    if (apt.status === "scheduled") {
                      actions.push({ label: "Llegó", tone: "primary", onClick: () => onMarkArrived(apt.id) });
                      actions.push({ label: "Iniciar", tone: "success", onClick: () => onStartService(apt.id) });
                    } else if (apt.status === "arrived") {
                      actions.push({ label: "Iniciar", tone: "success", onClick: () => onStartService(apt.id) });
                    } else if (apt.status === "in_service") {
                      actions.push({ label: "Para cobrar", tone: "success", onClick: () => onSetReady(apt.id) });
                      if (canCharge) actions.push({ label: "Ir a Atención", tone: "primary", onClick: onGoToAttention });
                    } else if (apt.status === "ready_to_charge") {
                      if (canCharge) actions.push({ label: "Ir a Caja", tone: "primary", onClick: onGoToAttention });
                    }
                  }

                  const durationMin = endMin - startMin;
                  const isCompact = durationMin <= 40 || naturalHeight < 140;

                  // Service summary: compact cards prioritize essentials.
                  const serviceNames = apt.services.map((s) => s.service_name_snapshot);
                  const serviceSummary =
                    serviceNames.length === 0
                      ? null
                      : isCompact
                        ? serviceNames[0]
                        : serviceNames.length === 1
                        ? serviceNames[0]
                        : `${serviceNames[0]} +${serviceNames.length - 1} más`;

                  const visibleActions = isCompact ? actions.slice(0, 2) : actions;
                  const estimatedActionRows = visibleActions.length
                    ? Math.ceil(visibleActions.length / 2)
                    : 0;
                  const contentMinHeight = Math.max(
                    visibleActions.length > 0 ? 140 : 120,
                    88 +
                      (serviceSummary ? 18 : 0) +
                      (estimatedActionRows > 0
                        ? estimatedActionRows * 40 + (estimatedActionRows - 1) * 8 + 12
                        : 0),
                  );
                  const visualMinHeight = Math.max(contentMinHeight, naturalHeight);

                  return (
                    <div
                      key={apt.id}
                      data-apt-card
                      onPointerDown={(e) => onPointerDownCard(e, apt, "move")}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!drag) onEdit(apt);
                      }}
                      className={cn(
                        "absolute left-1 right-1 rounded-lg border-t-2 p-3 text-xs cursor-grab active:cursor-grabbing overflow-visible shadow-sm transition-all duration-200 hover:brightness-110 flex flex-col gap-2.5",
                        STATUS_CLASS[apt.status],
                        ac.top,
                        nextAptId === apt.id && "ring-2 ring-gold ring-offset-1 ring-offset-card",
                      )}
                      style={{ top, minHeight: visualMinHeight, zIndex: isDragging ? 30 : 10 }}
                    >
                      {/* TOP: time + status badge + menu */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-mono text-[11px] opacity-80 leading-tight">
                          {format12h(minutesToTime(startMin))}–{format12h(minutesToTime(endMin))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                              STATUS_BADGE[apt.status],
                            )}
                          >
                            {STATUS_LABEL[apt.status] ?? apt.status}
                          </span>
                          {canActOnThis && (
                            <div onPointerDown={stopProp} onClick={stopProp}>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <button
                                    className="opacity-80 hover:opacity-100 h-10 w-10 rounded-md hover:bg-background/40 inline-flex items-center justify-center"
                                    aria-label="Acciones"
                                  >
                                    <MoreVertical className="h-4 w-4" />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-52">
                                  <DropdownMenuItem onSelect={() => onEdit(apt)}>Editar</DropdownMenuItem>
                                  {apt.status === "scheduled" && (
                                    <DropdownMenuItem onSelect={() => onMarkArrived(apt.id)}>Marcar llegó</DropdownMenuItem>
                                  )}
                                  {(apt.status === "scheduled" || apt.status === "arrived") && (
                                    <DropdownMenuItem onSelect={() => onStartService(apt.id)}>Iniciar servicio</DropdownMenuItem>
                                  )}
                                  {apt.status === "in_service" && (
                                    <DropdownMenuItem onSelect={() => onSetReady(apt.id)}>Listo para cobrar</DropdownMenuItem>
                                  )}
                                  {/* "Finalizar" removed: only the cobro flow can mark an appointment as completed. */}
                                  {apt.status !== "cancelled" && apt.status !== "completed" && apt.status !== "no_show" && (
                                    <DropdownMenuItem onSelect={() => onMarkNoShow(apt.id)}>Cliente no llegó</DropdownMenuItem>
                                  )}
                                  {(apt.status === "in_service" || apt.status === "ready_to_charge") && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem onSelect={onGoToAttention}>Ir a Atención</DropdownMenuItem>
                                    </>
                                  )}
                                  <DropdownMenuSeparator />
                                  {apt.status === "cancelled" && (
                                    <DropdownMenuItem onSelect={() => onDuplicate(apt)}>
                                      Crear nueva cita
                                    </DropdownMenuItem>
                                  )}
                                  {apt.status !== "cancelled" && apt.status !== "completed" && (
                                    <DropdownMenuItem
                                      className="text-destructive focus:text-destructive"
                                      onSelect={() => onRequestCancel(apt.id, apt.client_name)}
                                    >
                                      Cancelar cita
                                    </DropdownMenuItem>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* MIDDLE: client name + service summary */}
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className={cn("font-bold text-base truncate leading-tight tracking-tight", isCancelled && "line-through opacity-70")}>
                          {apt.client_name}
                        </div>
                        {serviceSummary && (
                          <div className={cn("truncate opacity-80 text-[11px] leading-tight pr-1", isCancelled && "line-through opacity-60")}>
                            {serviceSummary}
                          </div>
                        )}
                        {isCancelled && apt.cancellation_reason && (
                          <div className="mt-1 text-[10px] text-destructive/90 italic truncate" title={apt.cancellation_reason}>
                            Cancelada: {apt.cancellation_reason}
                          </div>
                        )}
                      </div>

                      {/* BOTTOM: action chips */}
                      {visibleActions.length > 0 && (
                        <div
                          className="mt-auto flex flex-wrap gap-2 pt-2 pb-3"
                          onPointerDown={stopProp}
                          onClick={stopProp}
                        >
                          {visibleActions.map((a) => (
                            <ChipBtn key={a.label} label={a.label} tone={a.tone} onClick={a.onClick} />
                          ))}
                        </div>
                      )}

                      {/* resize handle */}
                      <div
                        onPointerDown={(e) => onPointerDownCard(e, apt, "resize")}
                        className="absolute bottom-0 left-0 right-0 h-2 cursor-ns-resize bg-foreground/10"
                      />
                    </div>
                  );
                })}

                {/* drag-move ghost in target column */}
                {drag &&
                  (drag.kind === "move" || drag.kind === "resize") &&
                  drag.colId === col.id &&
                  !colItems.some((i) => i.id === drag.id) && (
                    <div
                      className="absolute left-1 right-1 rounded-md border border-dashed border-gold/60 bg-gold/10 pointer-events-none"
                      style={{
                        top: minutesToTop(drag.startMin),
                        height: (drag.endMin - drag.startMin) * PX_PER_MIN,
                      }}
                    />
                  )}
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}


function WeekGrid({
  dates,
  items,
  roles,
  barberMap,
  onEdit,
  onCreate,
  canManage,
}: {
  dates: string[];
  items: AppointmentItem[];
  roles: ReturnType<typeof useAuth>["roles"];
  barberMap: Map<string, string>;
  onEdit: (a: AppointmentItem) => void;
  onCreate: (d: string) => void;
  canManage: boolean;
}) {
  const byDay = useMemo(() => {
    const m = new Map<string, AppointmentItem[]>();
    dates.forEach((d) => m.set(d, []));
    items.forEach((it) => {
      const arr = m.get(it.appointment_date);
      if (arr) arr.push(it);
    });
    return m;
  }, [dates, items]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
      {dates.map((d) => {
        const list = byDay.get(d) ?? [];
        return (
          <Card key={d} className="p-3 bg-card border-border min-h-[200px]">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-medium">{formatHuman(d)}</div>
              {canManage && (
                <button
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => onCreate(d)}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {list.length === 0 && (
                <div className="text-[11px] text-muted-foreground italic">Sin citas</div>
              )}
              {list.map((apt) => (
                <button
                  key={apt.id}
                  onClick={() => onEdit(apt)}
                  className="w-full text-left rounded border border-border bg-background/50 px-2 py-1.5 hover:border-gold/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-gold">
                      {format12h(apt.start_time)}
                    </span>
                    <Badge
                      className={cn("border text-[9px] px-1 py-0", STATUS_CLASS[apt.status])}
                    >
                      {STATUS_LABEL[apt.status] ?? apt.status}
                    </Badge>
                  </div>
                  <div className="text-xs truncate">{apt.client_name}</div>
                  <div className="text-[10px] text-muted-foreground truncate">
                    {barberMap.get(apt.barber_id) ?? ""}
                  </div>
                </button>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: "gold" | "emerald" | "red" | "amber";
}) {
  const toneCls =
    tone === "gold"
      ? "bg-gold/10 border-gold/30 text-gold"
      : tone === "emerald"
      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
      : tone === "red"
      ? "bg-red-500/10 border-red-500/30 text-red-400"
      : "bg-amber-500/10 border-amber-500/30 text-amber-400";
  return (
    <Card className={cn("p-4 border flex flex-col gap-1", toneCls)}>
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider opacity-90">
        {icon}
        {label}
      </div>
      <div className="font-display text-2xl tabular-nums text-foreground">{value}</div>
    </Card>
  );
}
