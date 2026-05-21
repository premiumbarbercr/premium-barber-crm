import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { format, addDays, parseISO, startOfMonth, endOfMonth, isSameDay } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { displayPhone } from "@/lib/phone-privacy";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { isInvalidRange } from "@/routes/_app.agenda";
import { NewClientDialog } from "@/components/NewClientDialog";

interface ServiceRow {
  id: string;
  name: string;
  duration_minutes: number | null;
  price_colones: number | null;
  default_price: number;
  category: string | null;
  category_id: string | null;
}
interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
}
interface BarberRow {
  id: string;
  full_name: string;
}
interface ClientRow {
  id: string;
  full_name: string;
  phone: string | null;
}

export interface AppointmentEditing {
  id: string;
  client_id: string;
  barber_id: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  notes: string | null;
  status: string;
  source: string;
  service_ids: string[];
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultDate: string;
  defaultBarberId?: string;
  defaultStartTime?: string;
  editing?: AppointmentEditing | null;
  /** Preselect (and lock) the client when opened from a client card/profile. */
  defaultClientId?: string;
  /** Display name shown when the client is locked. */
  defaultClientName?: string;
  /** Preselect services when opening (e.g. duplicate / reschedule). */
  defaultServiceIds?: string[];
  /** Preselect notes when opening (e.g. duplicate / reschedule). */
  defaultNotes?: string;
  /** When true, do NOT lock the client even though defaultClientId is set. */
  unlockClient?: boolean;
}

const LOCKED_STATUSES = new Set(["completed", "cancelled", "no_show"]);
const LOCKED_LABEL: Record<string, string> = {
  completed: "Finalizada",
  cancelled: "Cancelada",
  no_show: "No vino",
};

function addMinutes(t: string, mins: number): string {
  const [h, m] = t.split(":").map(Number);
  const total = h * 60 + m + mins;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function timeToMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function to12h(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatDateLabel(dateISO: string): string {
  const today = format(new Date(), "yyyy-MM-dd");
  const tomorrow = format(addDays(new Date(), 1), "yyyy-MM-dd");
  if (dateISO === today) return "Hoy";
  if (dateISO === tomorrow) return "Mañana";
  try {
    return format(parseISO(dateISO), "EEEE d MMM", { locale: es });
  } catch {
    return dateISO;
  }
}

export function AppointmentDialog({
  open,
  onOpenChange,
  defaultDate,
  defaultBarberId,
  defaultStartTime = "10:00",
  editing,
  defaultClientId,
  defaultClientName,
  defaultServiceIds,
  defaultNotes,
  unlockClient,
}: Props) {
  const qc = useQueryClient();
  const { user, roles, hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const clientLocked = !editing && !!defaultClientId && !unlockClient;

  const [clientQuery, setClientQuery] = useState("");
  const [clientId, setClientId] = useState<string>("");
  const [barberId, setBarberId] = useState<string>(defaultBarberId ?? "");
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState(defaultStartTime);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [source, setSource] = useState("reception");
  const [serviceTab, setServiceTab] = useState<string>("__all");
  const [serviceSearch, setServiceSearch] = useState("");
  const [calMonth, setCalMonth] = useState<Date>(() => {
    try { return defaultDate ? parseISO(defaultDate) : new Date(); } catch { return new Date(); }
  });

  // Reopen flow
  const [reopenMode, setReopenMode] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [unlocked, setUnlocked] = useState(false);

  // New client dialog
  const [showNewClient, setShowNewClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientPhone, setNewClientPhone] = useState("");

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setClientId(editing.client_id);
      setBarberId(editing.barber_id);
      setDate(editing.appointment_date);
      setStartTime(editing.start_time.slice(0, 5));
      setServiceIds(editing.service_ids);
      setNotes(editing.notes ?? "");
      setSource(editing.source);
    } else {
      setClientId(defaultClientId ?? "");
      setBarberId(defaultBarberId ?? "");
      setDate(defaultDate);
      setStartTime(defaultStartTime);
      setServiceIds(defaultServiceIds ?? []);
      setNotes(defaultNotes ?? "");
      setSource("reception");
      setClientQuery("");
    }
    setReopenMode(false);
    setReopenReason("");
    setUnlocked(false);
    setShowNewClient(false);
    setNewClientName("");
    setNewClientPhone("");
  }, [open, editing, defaultDate, defaultBarberId, defaultStartTime, defaultClientId, defaultServiceIds, defaultNotes]);

  useEffect(() => {
    if (!date) return;
    try {
      const d = parseISO(date);
      if (d.getMonth() !== calMonth.getMonth() || d.getFullYear() !== calMonth.getFullYear()) {
        setCalMonth(d);
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const isLocked = !!editing && LOCKED_STATUSES.has(editing.status) && !unlocked;

  const { data: barbers } = useQuery({
    queryKey: ["agenda-barbers"],
    enabled: open,
    queryFn: async (): Promise<BarberRow[]> => {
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
      return (data ?? []).map((b) => ({ id: b.id, full_name: b.full_name }));
    },
  });

  const { data: services } = useQuery({
    queryKey: ["agenda-services"],
    enabled: open,
    queryFn: async (): Promise<ServiceRow[]> => {
      const { data } = await supabase
        .from("services")
        .select("id, name, duration_minutes, price_colones, default_price, is_active, category, category_id")
        .eq("is_active", true)
        .order("name");
      return (data ?? []) as ServiceRow[];
    },
  });

  const { data: categories } = useQuery({
    queryKey: ["agenda-service-categories"],
    enabled: open,
    queryFn: async (): Promise<CategoryRow[]> => {
      const { data } = await supabase
        .from("service_categories")
        .select("id, name, slug, sort_order, is_active")
        .eq("is_active", true)
        .order("sort_order");
      return (data ?? []) as CategoryRow[];
    },
  });

  const { data: clients } = useQuery({
    queryKey: ["agenda-clients", clientQuery],
    enabled: open,
    queryFn: async (): Promise<ClientRow[]> => {
      const term = clientQuery.trim();
      let q = supabase.from("clients").select("id, full_name, phone").order("full_name").limit(20);
      if (term) {
        q = q.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`);
      }
      const { data } = await q;
      return (data ?? []) as ClientRow[];
    },
  });

  // Busy intervals for the selected barber + date (to disable taken slots).
  const { data: busyIntervals } = useQuery({
    queryKey: ["agenda-busy", barberId, date, editing?.id ?? null],
    enabled: open && !!barberId && !!date,
    queryFn: async (): Promise<Array<{ start: number; end: number }>> => {
      const { data } = await supabase
        .from("appointments")
        .select("id, start_time, end_time, status")
        .eq("barber_id", barberId)
        .eq("appointment_date", date)
        .not("status", "in", "(cancelled,no_show)");
      return (data ?? [])
        .filter((a) => a.id !== editing?.id)
        .map((a) => ({
          start: timeToMin((a.start_time as string).slice(0, 5)),
          end: timeToMin((a.end_time as string).slice(0, 5)),
        }));
    },
  });

  // Per-day appointment counts for the visible month (for the selected barber).
  const { data: dayCounts } = useQuery({
    queryKey: ["agenda-daycounts", barberId, format(calMonth, "yyyy-MM")],
    enabled: open && !!barberId,
    queryFn: async (): Promise<Record<string, number>> => {
      const start = format(startOfMonth(calMonth), "yyyy-MM-dd");
      const end = format(endOfMonth(calMonth), "yyyy-MM-dd");
      const { data } = await supabase
        .from("appointments")
        .select("appointment_date, status")
        .eq("barber_id", barberId)
        .gte("appointment_date", start)
        .lte("appointment_date", end)
        .not("status", "in", "(cancelled,no_show)");
      const map: Record<string, number> = {};
      for (const r of data ?? []) {
        const d = r.appointment_date as string;
        map[d] = (map[d] ?? 0) + 1;
      }
      return map;
    },
  });

  const dayModifiers = useMemo(() => {
    const light: Date[] = [], medium: Date[] = [], full: Date[] = [];
    for (const [iso, count] of Object.entries(dayCounts ?? {})) {
      const d = parseISO(iso);
      if (count >= 6) full.push(d);
      else if (count >= 3) medium.push(d);
      else if (count >= 1) light.push(d);
    }
    return { light, medium, full };
  }, [dayCounts]);

  const totalDuration = useMemo(() => {
    const sel = (services ?? []).filter((s) => serviceIds.includes(s.id));
    const sum = sel.reduce((s, x) => s + (x.duration_minutes ?? 30), 0);
    return sum > 0 ? sum : 30;
  }, [services, serviceIds]);

  const endTime = useMemo(() => addMinutes(startTime, totalDuration), [startTime, totalDuration]);

  const selectedBarberName = useMemo(
    () => (barbers ?? []).find((b) => b.id === barberId)?.full_name ?? "El barbero",
    [barbers, barberId],
  );

  // Detect conflict for current start/end against barber's busy intervals.
  const currentConflict = useMemo(() => {
    if (!barberId || serviceIds.length === 0) return null;
    const s = timeToMin(startTime);
    const e = timeToMin(endTime);
    const hit = (busyIntervals ?? []).find((b) => s < b.end && e > b.start);
    return hit ?? null;
  }, [busyIntervals, startTime, endTime, barberId, serviceIds.length]);

  // Suggest next 3 available start times for the current duration.
  const suggestedTimes = useMemo(() => {
    if (!currentConflict) return [];
    const closeMin = 20 * 60;
    const out: string[] = [];
    for (let m = 10 * 60; m <= closeMin - totalDuration && out.length < 3; m += 30) {
      const end = m + totalDuration;
      const lunch = m < 14 * 60 && end > 13 * 60;
      if (lunch) continue;
      const overlap = (busyIntervals ?? []).some((b) => m < b.end && end > b.start);
      if (overlap) continue;
      out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    }
    return out;
  }, [currentConflict, busyIntervals, totalDuration]);

  const handleClientCreated = (c: { id: string; full_name: string; phone: string | null }) => {
    qc.invalidateQueries({ queryKey: ["agenda-clients"] });
    setClientId(c.id);
    setClientQuery(c.full_name);
    setShowNewClient(false);
  };

  const reopen = useMutation({
    mutationFn: async () => {
      if (!editing) return;
      if (!reopenReason.trim()) throw new Error("Indica un motivo para reabrir la cita");
      const { error } = await supabase
        .from("appointments")
        .update({
          status: "scheduled",
          reopened_at: new Date().toISOString(),
          reopened_by: user?.id ?? null,
          reopen_reason: reopenReason.trim(),
          cancelled_at: null,
          cancelled_by: null,
          cancellation_reason: null,
          updated_by: user?.id ?? null,
        })
        .eq("id", editing.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Cita reabierta");
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
      setUnlocked(true);
      setReopenMode(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!clientId) throw new Error("Selecciona un cliente");
      if (!barberId) throw new Error("Selecciona un barbero");
      if (serviceIds.length === 0) throw new Error("Selecciona al menos un servicio");

      const startMin = timeToMin(startTime);
      const endMin = timeToMin(endTime);
      if (endMin > 20 * 60) {
        throw new Error("El servicio no puede terminar después de las 8:00 PM");
      }
      const err = isInvalidRange(startMin, endMin);
      if (err) throw new Error(err);

      // Re-fetch latest appointments to avoid stale overlap detection.
      const { data: existing, error: exErr } = await supabase
        .from("appointments")
        .select("id, start_time, end_time, status")
        .eq("barber_id", barberId)
        .eq("appointment_date", date)
        .not("status", "in", "(cancelled,no_show,completed)");
      if (exErr) throw exErr;
      const conflict = (existing ?? [])
        .filter((a) => a.id !== editing?.id)
        .map((a) => ({
          start: timeToMin((a.start_time as string).slice(0, 5)),
          end: timeToMin((a.end_time as string).slice(0, 5)),
        }))
        .find((b) => startMin < b.end && endMin > b.start);
      if (conflict) {
        const fmt = (mn: number) =>
          to12h(`${String(Math.floor(mn / 60)).padStart(2, "0")}:${String(mn % 60).padStart(2, "0")}`);
        throw new Error(
          `${selectedBarberName} ya tiene una cita de ${fmt(conflict.start)} a ${fmt(conflict.end)}. Selecciona otra hora.`,
        );
      }

      const payload = {
        client_id: clientId,
        barber_id: barberId,
        appointment_date: date,
        start_time: startTime,
        end_time: endTime,
        notes: notes.trim() || null,
        source,
        updated_by: user?.id ?? null,
      };

      let appointmentId = editing?.id;
      if (editing) {
        const { error } = await supabase.from("appointments").update(payload).eq("id", editing.id);
        if (error) throw error;
        await supabase.from("appointment_services").delete().eq("appointment_id", editing.id);
      } else {
        const { data, error } = await supabase
          .from("appointments")
          .insert({ ...payload, created_by: user?.id ?? null })
          .select("id")
          .single();
        if (error) throw error;
        appointmentId = data.id;
      }

      const sel = (services ?? []).filter((s) => serviceIds.includes(s.id));
      if (sel.length > 0 && appointmentId) {
        const rows = sel.map((s) => ({
          appointment_id: appointmentId,
          service_id: s.id,
          service_name_snapshot: s.name,
          duration_minutes_snapshot: s.duration_minutes ?? 30,
          price_snapshot: Number(s.price_colones ?? s.default_price ?? 0),
        }));
        const { error } = await supabase.from("appointment_services").insert(rows);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      if (editing) {
        toast.success("Cita actualizada");
      } else {
        const name =
          defaultClientName ??
          (clients ?? []).find((c) => c.id === clientId)?.full_name;
        toast.success(name ? `Cita creada para ${name}` : "Cita creada");
      }
      qc.invalidateQueries({ queryKey: ["agenda-appointments"] });
      qc.invalidateQueries({ queryKey: ["client-visits"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const noResults = (clients ?? []).length === 0 && clientQuery.trim().length > 0;

  // Read-only locked view for finalized/cancelled/no-show
  if (isLocked && editing) {
    const lockedClient = (clients ?? []).find((c) => c.id === editing.client_id);
    const lockedBarber = (barbers ?? []).find((b) => b.id === editing.barber_id);
    const lockedServices = (services ?? []).filter((s) =>
      editing.service_ids.includes(s.id),
    );
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Cita
              <Badge variant="outline" className="uppercase tracking-wider">
                {LOCKED_LABEL[editing.status] ?? editing.status}
              </Badge>
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">Cliente</div>
              <div className="font-medium">
                {lockedClient?.full_name ?? "—"}
                {lockedClient?.phone ? (
                  <span className="text-muted-foreground ml-2">
                    {displayPhone(lockedClient.phone, roles)}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs text-muted-foreground">Barbero</div>
                <div>{lockedBarber?.full_name ?? "—"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Fecha</div>
                <div>{editing.appointment_date}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Inicio</div>
                <div>{editing.start_time.slice(0, 5)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Fin</div>
                <div>{editing.end_time.slice(0, 5)}</div>
              </div>
            </div>
            {lockedServices.length > 0 && (
              <div>
                <div className="text-xs text-muted-foreground">Servicios</div>
                <div>{lockedServices.map((s) => s.name).join(", ")}</div>
              </div>
            )}
            {editing.notes && (
              <div>
                <div className="text-xs text-muted-foreground">Notas</div>
                <div className="whitespace-pre-wrap">{editing.notes}</div>
              </div>
            )}

            {isAdmin && reopenMode && (
              <div className="space-y-1.5 border-t pt-3">
                <Label htmlFor="reopen-reason">Motivo para reabrir *</Label>
                <Textarea
                  id="reopen-reason"
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  rows={2}
                  placeholder="Ej. cliente regresó, error operativo…"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cerrar
            </Button>
            {isAdmin && !reopenMode && (
              <Button onClick={() => setReopenMode(true)}>Reabrir cita</Button>
            )}
            {isAdmin && reopenMode && (
              <Button
                disabled={!reopenReason.trim() || reopen.isPending}
                onClick={() => reopen.mutate()}
              >
                {reopen.isPending ? "Reabriendo…" : "Confirmar reapertura"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar cita" : "Nueva cita"}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Cliente</Label>
            {clientLocked ? (
              <div className="flex items-center justify-between rounded-md border border-gold/40 bg-gold/5 px-3 py-2 text-sm">
                <span className="font-medium text-foreground">
                  {defaultClientName ?? "Cliente seleccionado"}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-gold">Preseleccionado</span>
              </div>
            ) : (
              <>
                <Input
                  placeholder="Buscar por nombre o teléfono…"
                  value={clientQuery}
                  onChange={(e) => setClientQuery(e.target.value)}
                />
                {!showNewClient && (
                  <>
                    <Select value={clientId} onValueChange={setClientId}>
                      <SelectTrigger><SelectValue placeholder="Selecciona cliente" /></SelectTrigger>
                      <SelectContent>
                        {(clients ?? []).map((c) => {
                          const ph = c.phone ? displayPhone(c.phone, roles) : "";
                          return (
                            <SelectItem key={c.id} value={c.id}>
                              {c.full_name}{ph ? ` · ${ph}` : ""}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    {(noResults || !clientId) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setShowNewClient(true);
                          const term = clientQuery.trim();
                          if (/^[+\d\s-]+$/.test(term)) setNewClientPhone(term);
                          else setNewClientName(term);
                        }}
                      >
                        + Crear cliente nuevo
                      </Button>
                    )}
                  </>
                )}

                <NewClientDialog
                  open={showNewClient}
                  onOpenChange={setShowNewClient}
                  initialName={newClientName}
                  initialPhone={newClientPhone}
                  existingPhones={(clients ?? []).map((c) => ({ id: c.id, full_name: c.full_name, phone: c.phone }))}
                  onCreated={handleClientCreated}
                />
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Barbero</Label>
              <Select value={barberId} onValueChange={setBarberId}>
                <SelectTrigger><SelectValue placeholder="Selecciona barbero" /></SelectTrigger>
                <SelectContent>
                  {(barbers ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>{b.full_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Origen</Label>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="reception">Recepción</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="phone">Teléfono</SelectItem>
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
                  <SelectItem value="instagram">Instagram</SelectItem>
                  <SelectItem value="walk_in">Walk-in</SelectItem>
                  <SelectItem value="other">Otro</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {(() => {
            const closeMin = 20 * 60;
            const lastStartMin = closeMin - totalDuration;
            const lastStart =
              lastStartMin >= 10 * 60
                ? `${String(Math.floor(lastStartMin / 60)).padStart(2, "0")}:${String(
                    lastStartMin % 60,
                  ).padStart(2, "0")}`
                : "10:00";
            const endsAfterClose = timeToMin(endTime) > closeMin;
            return (
              <>
                <div className="grid gap-3">
                  <div className="grid gap-2">
                    <div className="flex items-center justify-between">
                      <Label>Fecha</Label>
                      <div className="flex gap-1.5">
                        {(() => {
                          const todayISO = format(new Date(), "yyyy-MM-dd");
                          const tomorrowISO = format(addDays(new Date(), 1), "yyyy-MM-dd");
                          return (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant={date === todayISO ? "default" : "outline"}
                                className="h-7 px-2 text-xs"
                                onClick={() => setDate(todayISO)}
                              >
                                Hoy
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant={date === tomorrowISO ? "default" : "outline"}
                                className="h-7 px-2 text-xs"
                                onClick={() => setDate(tomorrowISO)}
                              >
                                Mañana
                              </Button>
                            </>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="rounded-md border border-border bg-background">
                      <Calendar
                        mode="single"
                        locale={es}
                        month={calMonth}
                        onMonthChange={setCalMonth}
                        selected={date ? parseISO(date) : undefined}
                        onSelect={(d) => {
                          if (d) setDate(format(d, "yyyy-MM-dd"));
                        }}
                        weekStartsOn={1}
                        modifiers={dayModifiers}
                        modifiersClassNames={{
                          light:
                            "relative after:content-[''] after:absolute after:bottom-0.5 after:left-1/2 after:-translate-x-1/2 after:h-1 after:w-1 after:rounded-full after:bg-emerald-500",
                          medium:
                            "relative after:content-[''] after:absolute after:bottom-0.5 after:left-1/2 after:-translate-x-1/2 after:h-1 after:w-1 after:rounded-full after:bg-amber-500",
                          full:
                            "relative after:content-[''] after:absolute after:bottom-0.5 after:left-1/2 after:-translate-x-1/2 after:h-1 after:w-1 after:rounded-full after:bg-destructive",
                        }}
                        className={cn("p-3 pointer-events-auto mx-auto")}
                      />
                      {barberId && (
                        <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-1.5 text-[10px] text-muted-foreground">
                          <span className="font-medium">
                            {(() => {
                              try { return format(date ? parseISO(date) : new Date(), "EEEE d 'de' MMMM", { locale: es }); }
                              catch { return date; }
                            })()}
                            {dayCounts?.[date] ? ` · ${dayCounts[date]} cita${dayCounts[date] === 1 ? "" : "s"}` : " · libre"}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />1–2</span>
                            <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />3–5</span>
                            <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-destructive" />6+</span>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-2">
                      <Label>Hora inicio</Label>
                    {(() => {
                      const opts: Array<{ value: string; disabled: boolean; reason?: string }> = [];
                      for (let m = 10 * 60; m <= lastStartMin; m += 30) {
                        const end = m + totalDuration;
                        const lunch = m < 14 * 60 && end > 13 * 60;
                        const overlap = (busyIntervals ?? []).some(
                          (b) => m < b.end && end > b.start,
                        );
                        const value = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(
                          m % 60,
                        ).padStart(2, "0")}`;
                        opts.push({
                          value,
                          disabled: lunch || overlap,
                          reason: lunch ? "almuerzo" : overlap ? "ocupado" : undefined,
                        });
                      }
                      return (
                        <Select value={startTime} onValueChange={setStartTime}>
                          <SelectTrigger>
                            <SelectValue placeholder="Selecciona hora">
                              {startTime ? to12h(startTime) : undefined}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            {opts.length === 0 ? (
                              <div className="px-2 py-1.5 text-xs text-muted-foreground">
                                Sin horarios disponibles
                              </div>
                            ) : (
                              opts.map((o) => (
                                <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
                                  <span className={o.disabled ? "line-through opacity-60" : ""}>
                                    {to12h(o.value)}
                                  </span>
                                  {o.reason ? (
                                    <span className="ml-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                                      {o.reason}
                                    </span>
                                  ) : null}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                      );
                    })()}
                  </div>
                  <div className="grid gap-2">
                    <Label>Hora fin</Label>
                    {(() => {
                      const opts: string[] = [];
                      for (let m = 10 * 60 + 30; m <= 20 * 60; m += 30) {
                        opts.push(
                          `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`,
                        );
                      }
                      const value = opts.includes(endTime) ? endTime : "";
                      return (
                        <Select
                          value={value}
                          onValueChange={(v) => {
                            // Editable end time: adjust by setting startTime backwards
                            const newEndMin = timeToMin(v);
                            const newStartMin = newEndMin - totalDuration;
                            if (newStartMin >= 10 * 60) {
                              const hh = String(Math.floor(newStartMin / 60)).padStart(2, "0");
                              const mm = String(newStartMin % 60).padStart(2, "0");
                              setStartTime(`${hh}:${mm}`);
                            }
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue>{to12h(endTime)}</SelectValue>
                          </SelectTrigger>
                          <SelectContent className="max-h-72">
                            {opts.map((t) => (
                              <SelectItem key={t} value={t}>
                                {to12h(t)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      );
                    })()}
                  </div>
                </div>
                </div>
                <p
                  className={`text-[11px] -mt-2 ${endsAfterClose ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {endsAfterClose
                    ? "El servicio no puede terminar después de las 8:00 PM"
                    : `Duración total: ${totalDuration} min · Horario 10:00 AM–8:00 PM · Almuerzo 1:00–2:00 PM · Última hora de inicio: ${to12h(lastStart)}.`}
                </p>
                {currentConflict && (
                  <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive -mt-1">
                    <div className="font-medium">
                      {selectedBarberName} ya tiene una cita de{" "}
                      {to12h(
                        `${String(Math.floor(currentConflict.start / 60)).padStart(2, "0")}:${String(currentConflict.start % 60).padStart(2, "0")}`,
                      )}{" "}
                      a{" "}
                      {to12h(
                        `${String(Math.floor(currentConflict.end / 60)).padStart(2, "0")}:${String(currentConflict.end % 60).padStart(2, "0")}`,
                      )}
                      . Selecciona otra hora.
                    </div>
                    {suggestedTimes.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-muted-foreground">Sugerencias:</span>
                        {suggestedTimes.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setStartTime(t)}
                            className="rounded-full border border-border bg-background px-2 py-0.5 text-foreground hover:bg-muted"
                          >
                            {to12h(t)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            );
          })()}

          {(() => {
            const allServices = services ?? [];
            const cats = categories ?? [];
            const slugByName = new Map<string, string>();
            for (const c of cats) slugByName.set(c.name.toLowerCase(), c.slug);

            const getCatSlug = (s: ServiceRow): string => {
              if (s.category_id) {
                const c = cats.find((x) => x.id === s.category_id);
                if (c) return c.slug;
              }
              const txt = (s.category ?? "").trim().toLowerCase();
              if (!txt) return "otros";
              return slugByName.get(txt) ?? txt;
            };

            const presentSlugs = new Set(allServices.map(getCatSlug));
            const tabs: { slug: string; name: string }[] = [{ slug: "__all", name: "Todos" }];
            for (const c of cats) {
              if (presentSlugs.has(c.slug)) tabs.push({ slug: c.slug, name: c.name });
            }
            for (const slug of presentSlugs) {
              if (slug !== "__all" && !tabs.find((t) => t.slug === slug)) {
                tabs.push({ slug, name: slug.charAt(0).toUpperCase() + slug.slice(1) });
              }
            }

            const term = serviceSearch.trim().toLowerCase();
            const visible = allServices.filter((s) => {
              const matchTab = serviceTab === "__all" || getCatSlug(s) === serviceTab;
              const matchTerm = !term || s.name.toLowerCase().includes(term);
              return matchTab && matchTerm;
            });

            const selectedCount = serviceIds.length;

            return (
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Label>Servicios</Label>
                  <span className="text-xs text-muted-foreground">
                    Seleccionados: {selectedCount} · {totalDuration} min
                  </span>
                </div>
                <Input
                  placeholder="Buscar servicio…"
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                  className="h-9"
                />
                <div className="flex flex-wrap gap-1.5">
                  {tabs.map((t) => (
                    <button
                      key={t.slug}
                      type="button"
                      onClick={() => setServiceTab(t.slug)}
                      className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                        serviceTab === t.slug
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background border-border hover:bg-muted"
                      }`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
                <div className="border border-border rounded-md p-2 max-h-56 overflow-y-auto space-y-1">
                  {visible.map((s) => {
                    const checked = serviceIds.includes(s.id);
                    const price = Number(s.price_colones ?? s.default_price ?? 0);
                    return (
                      <label
                        key={s.id}
                        className="flex items-center gap-2 text-sm cursor-pointer p-2 rounded hover:bg-muted/50"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) => {
                            setServiceIds((prev) =>
                              v ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                            );
                          }}
                        />
                        <span className="flex-1 truncate">{s.name}</span>
                        <span className="text-xs text-muted-foreground whitespace-nowrap">
                          {s.duration_minutes ?? 30} min
                        </span>
                        {price > 0 && (
                          <span className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                            ₡{price.toLocaleString("es-CR")}
                          </span>
                        )}
                      </label>
                    );
                  })}
                  {visible.length === 0 && (
                    <p className="text-xs text-muted-foreground p-2">Sin servicios</p>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="grid gap-2">
            <Label>Notas</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notas internas (opcional)…"
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
