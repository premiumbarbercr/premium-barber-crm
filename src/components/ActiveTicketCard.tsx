import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Receipt,
  Plus,
  Trash2,
  Send,
  Scissors,
  ShoppingBag,
  Loader2,
  Search,
  AlertTriangle,
  Gift,
} from "lucide-react";
import { ApplyGiftCardDialog } from "@/components/ApplyGiftCardDialog";
import { toast } from "sonner";
import { formatCRC } from "@/lib/currency";
import { CancelTicketDialog } from "@/components/CancelTicketDialog";
import { playSound } from "@/lib/sound";
import { AnimatedNumber } from "@/components/AnimatedNumber";

const SERVICE_CATEGORIES = ["cabello", "barba", "cara", "combo"] as const;
type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];
const DEFAULT_SERVICE_MINUTES = 30;

interface Props {
  clientId: string;
  clientName?: string;
}

interface TicketRow {
  id: string;
  client_id: string;
  barber_id: string | null;
  status: string;
  service_total: number;
  product_total: number;
  total_amount: number;
  created_at: string;
  appointment_date: string;
  appointment_time: string;
  appointment_id: string | null;
  gift_card_id: string | null;
  gift_card_amount_applied: number | null;
}

interface TicketItem {
  id: string;
  ticket_id: string;
  kind: "service" | "product";
  service_id: string | null;
  product_id: string | null;
  label: string;
  qty: number;
  unit_price: number;
  line_total: number;
  commission_owner_barber_id: string | null;
  commission_rate: number;
}

interface ServiceRow {
  id: string;
  name: string;
  category: string;
  price_colones: number | null;
  is_active: boolean;
}

interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  price_colones: number | null;
  price: number | null;
  is_active: boolean;
}

interface BarberRow {
  id: string;
  full_name: string;
  service_commission_rate: number | null;
}

const NO_COMMISSION = "__none__";

function addMinutes(hhmmss: string, minutes: number): string {
  const [h, m, s = "0"] = hhmmss.split(":");
  const total = parseInt(h, 10) * 60 + parseInt(m, 10) + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(parseInt(s, 10) || 0).padStart(2, "0")}`;
}

export function ActiveTicketCard({ clientId, clientName }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "barber", "receptionist"]);
  const isBarber = hasAnyRole(["barber"]);
  const needsRecommenderPicker = !isBarber;

  const [pickCategory, setPickCategory] = useState<ServiceCategory | "">("");
  const [serviceQuery, setServiceQuery] = useState("");
  const [pickService, setPickService] = useState<string>("");
  const [pickProduct, setPickProduct] = useState<string>("");
  const [pickRecommender, setPickRecommender] = useState<string>(NO_COMMISSION);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [giftCardOpen, setGiftCardOpen] = useState(false);

  // Conflict-override flow state
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictReason, setConflictReason] = useState("");

  // Active ticket
  const { data: ticket, isLoading } = useQuery({
    queryKey: ["active-ticket", clientId],
    queryFn: async (): Promise<TicketRow | null> => {
      const { data, error } = await supabase
        .from("tickets")
        .select(
          "id, client_id, barber_id, status, service_total, product_total, total_amount, created_at, appointment_date, appointment_time, appointment_id, gift_card_id, gift_card_amount_applied",
        )
        .eq("client_id", clientId)
        .in("status", ["open", "ready_to_charge"])
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as TicketRow | null;
    },
  });

  const { data: items } = useQuery({
    queryKey: ["ticket-items", ticket?.id],
    enabled: !!ticket?.id,
    queryFn: async (): Promise<TicketItem[]> => {
      const { data, error } = await supabase
        .from("ticket_items")
        .select("*")
        .eq("ticket_id", ticket!.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as TicketItem[];
    },
  });

  const { data: services } = useQuery({
    queryKey: ["catalog-services-active"],
    queryFn: async (): Promise<ServiceRow[]> => {
      const { data, error } = await supabase
        .from("services")
        .select("id, name, category, price_colones, is_active")
        .eq("is_active", true)
        .order("category")
        .order("name");
      if (error) throw error;
      return (data ?? []) as ServiceRow[];
    },
  });

  const { data: products } = useQuery({
    queryKey: ["catalog-products-active"],
    queryFn: async (): Promise<ProductRow[]> => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, brand, price_colones, price, is_active")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as ProductRow[];
    },
  });

  // Active barbers (used for both service-barber selector and product recommender)
  const { data: allBarbers } = useQuery({
    queryKey: ["active-barbers-with-roles"],
    queryFn: async (): Promise<BarberRow[]> => {
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      const ids = (roleRows ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("barbers")
        .select("id, full_name, service_commission_rate")
        .in("id", ids)
        .is("deleted_at", null)
        .eq("is_active", true)
        .order("full_name");
      return (data ?? []) as BarberRow[];
    },
  });

  const hasService = useMemo(
    () => (items ?? []).some((i) => i.kind === "service"),
    [items],
  );
  const hasProduct = useMemo(
    () => (items ?? []).some((i) => i.kind === "product"),
    [items],
  );

  const openTicket = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("No user");
      const { data, error } = await supabase
        .from("tickets")
        .insert({
          client_id: clientId,
          // Reception/admin start tickets without committing a barber; the
          // operator picks the performing barber once a service is added.
          barber_id: isBarber ? user.id : null,
          status: "open",
          created_by: user.id,
        })
        .select("id")
        .single();
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          throw new Error(t("ticket_active_exists"));
        }
        throw error;
      }
      return data.id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
      toast.success(t("ticket_opened"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addService = useMutation({
    mutationFn: async (serviceId: string) => {
      if (!ticket) throw new Error("No ticket");
      const svc = (services ?? []).find((s) => s.id === serviceId);
      if (!svc) throw new Error("Service not found");
      const price = Number(svc.price_colones ?? 0);
      // Snapshot the assigned barber + their commission rate at insertion time.
      const assignedBarber = ticket.barber_id
        ? (allBarbers ?? []).find((b) => b.id === ticket.barber_id)
        : null;
      const rate = assignedBarber?.service_commission_rate ?? 0;
      const { error } = await supabase.from("ticket_items").insert({
        ticket_id: ticket.id,
        kind: "service",
        service_id: svc.id,
        label: svc.name,
        qty: 1,
        unit_price: price,
        line_total: price,
        commission_owner_barber_id: ticket.barber_id ?? null,
        commission_rate: rate,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setPickService("");
      setServiceQuery("");
      qc.invalidateQueries({ queryKey: ["ticket-items", ticket?.id] });
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addProduct = useMutation({
    mutationFn: async (productId: string) => {
      if (!ticket) throw new Error("No ticket");
      const p = (products ?? []).find((x) => x.id === productId);
      if (!p) throw new Error("Product not found");
      const price = Number(p.price_colones ?? p.price ?? 0);
      let recommendedBy: string | null = null;
      if (isBarber && user) {
        recommendedBy = user.id;
      } else if (pickRecommender && pickRecommender !== NO_COMMISSION) {
        recommendedBy = pickRecommender;
      }
      const { error } = await supabase.from("ticket_items").insert({
        ticket_id: ticket.id,
        kind: "product",
        product_id: p.id,
        label: p.brand ? `${p.name} (${p.brand})` : p.name,
        qty: 1,
        unit_price: price,
        line_total: price,
        recommended_by_barber_id: recommendedBy,
        commission_owner_barber_id: recommendedBy,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setPickProduct("");
      setPickRecommender(NO_COMMISSION);
      qc.invalidateQueries({ queryKey: ["ticket-items", ticket?.id] });
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const removeItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("ticket_items").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ticket-items", ticket?.id] });
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Assign / change the barber that performs the service(s) on this ticket.
  // Updates the ticket.barber_id AND propagates to every service line item
  // (commission_owner + commission_rate snapshot).
  const assignServiceBarber = useMutation({
    mutationFn: async (barberId: string) => {
      if (!ticket) throw new Error("No ticket");
      const barber = (allBarbers ?? []).find((b) => b.id === barberId);
      if (!barber) throw new Error("Barbero no encontrado");
      const rate = barber.service_commission_rate ?? 0;
      const { error: tErr } = await supabase
        .from("tickets")
        .update({ barber_id: barberId })
        .eq("id", ticket.id);
      if (tErr) throw tErr;
      const { error: iErr } = await supabase
        .from("ticket_items")
        .update({ commission_owner_barber_id: barberId, commission_rate: rate })
        .eq("ticket_id", ticket.id)
        .eq("kind", "service");
      if (iErr) throw iErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
      qc.invalidateQueries({ queryKey: ["ticket-items", ticket?.id] });
      toast.success("Barbero asignado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // --- Send to charge: validates barber + availability, auto-creates appointment.
  async function checkAvailability(
    barberId: string,
    date: string,
    startTime: string,
    endTime: string,
  ): Promise<boolean> {
    // Overlap: existing.start < new.end AND existing.end > new.start
    const { data, error } = await supabase
      .from("appointments")
      .select("id")
      .eq("barber_id", barberId)
      .eq("appointment_date", date)
      .not("status", "in", "(cancelled,no_show,completed)")
      .lt("start_time", endTime)
      .gt("end_time", startTime)
      .limit(1);
    if (error) throw error;
    if (ticket?.appointment_id) {
      return !(data ?? []).some((a) => a.id !== ticket.appointment_id);
    }
    return (data ?? []).length === 0;
  }

  async function ensureAppointment(override: {
    on: boolean;
    reason: string;
  }): Promise<string | null> {
    if (!ticket) throw new Error("No ticket");
    if (!hasService) return null; // product-only: no appointment needed
    if (ticket.appointment_id) return ticket.appointment_id;
    if (!ticket.barber_id) {
      throw new Error("Selecciona el barbero que realizó el servicio.");
    }
    const startTime = (ticket.appointment_time ?? "").slice(0, 8) || "12:00:00";
    const endTime = addMinutes(startTime, DEFAULT_SERVICE_MINUTES);
    const available = await checkAvailability(
      ticket.barber_id,
      ticket.appointment_date,
      startTime,
      endTime,
    );
    if (!available && !override.on) {
      const err = new Error("AVAILABILITY_CONFLICT");
      (err as Error & { code?: string }).code = "AVAILABILITY_CONFLICT";
      throw err;
    }
    const { data, error } = await supabase
      .from("appointments")
      .insert({
        client_id: ticket.client_id,
        barber_id: ticket.barber_id,
        appointment_date: ticket.appointment_date,
        start_time: startTime,
        end_time: endTime,
        status: "ready_to_charge",
        source: "ticket",
        created_by: user?.id ?? null,
        availability_override: override.on,
        availability_override_by: override.on ? (user?.id ?? null) : null,
        availability_override_reason: override.on ? (override.reason || null) : null,
        availability_override_at: override.on ? new Date().toISOString() : null,
      })
      .select("id")
      .single();
    if (error) throw error;
    const apptId = data.id as string;
    const { error: linkErr } = await supabase
      .from("tickets")
      .update({ appointment_id: apptId })
      .eq("id", ticket.id);
    if (linkErr) throw linkErr;
    return apptId;
  }

  const sendToCharge = useMutation({
    mutationFn: async (override: { on: boolean; reason: string }) => {
      if (!ticket) throw new Error("No ticket");
      const list = items ?? [];
      if (list.length === 0) throw new Error(t("ticket_needsItems"));
      if (hasService && !ticket.barber_id) {
        throw new Error("Selecciona el barbero que realizó el servicio.");
      }
      await ensureAppointment(override);
      const { error } = await supabase
        .from("tickets")
        .update({ status: "ready_to_charge", ready_at: new Date().toISOString() })
        .eq("id", ticket.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
      qc.invalidateQueries({ queryKey: ["barber-agenda"] });
      setConflictOpen(false);
      setConflictReason("");
      playSound("ticketSent");
      toast.success(t("ticket_sentToCharge"));
    },
    onError: (e: Error & { code?: string }) => {
      if (e.code === "AVAILABILITY_CONFLICT" || e.message === "AVAILABILITY_CONFLICT") {
        setConflictOpen(true);
        return;
      }
      playSound("error");
      toast.error(e.message);
    },
  });

  const updateAppointmentTime = useMutation({
    mutationFn: async (newTime: string) => {
      if (!ticket) throw new Error("No ticket");
      const { error } = await supabase
        .from("tickets")
        .update({ appointment_time: newTime })
        .eq("id", ticket.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["active-ticket", clientId] });
      qc.invalidateQueries({ queryKey: ["barber-agenda"] });
      toast.success(t("ticket_apptUpdated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const total = useMemo(
    () => (items ?? []).reduce((s, i) => s + Number(i.line_total ?? 0), 0),
    [items],
  );

  // Clear conflict reason when dialog closes
  useEffect(() => {
    if (!conflictOpen) setConflictReason("");
  }, [conflictOpen]);

  if (!canManage) return null;

  if (isLoading) {
    return (
      <Card className="p-5 bg-card border-border">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </Card>
    );
  }

  if (!ticket) {
    return (
      <Card className="p-5 bg-card border-border">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-gold" />
            <h3 className="font-display text-lg">{t("ticket_title")}</h3>
          </div>
          <Button
            onClick={() => openTicket.mutate()}
            disabled={openTicket.isPending}
            className="bg-gold text-background hover:bg-gold/90"
          >
            <Plus className="h-4 w-4 mr-2" />
            {t("ticket_open")}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {clientName ? `${t("ticket_emptyHelperFor")} ${clientName}` : t("ticket_emptyHelper")}
        </p>
      </Card>
    );
  }

  const readOnly = ticket.status !== "open";
  const missingServiceBarber = hasService && !ticket.barber_id;
  const sendLabel =
    !hasService
      ? "Enviar a cobro"
      : ticket.appointment_id
        ? "Enviar a cobro"
        : "Crear cita y enviar a cobro";

  return (
    <>
      <Card className="p-5 bg-card border-border space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-gold" />
            <h3 className="font-display text-lg">{t("ticket_title")}</h3>
            <Badge
              className={
                ticket.status === "ready_to_charge"
                  ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                  : "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
              }
            >
              {ticket.status === "ready_to_charge"
                ? t("ticket_status_ready")
                : t("ticket_status_open")}
            </Badge>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wider text-muted-foreground">
              {t("ticket_total")}
            </div>
            <div className="text-lg font-display text-gold">
              <AnimatedNumber value={total} format={(v) => formatCRC(Number(v))} />
            </div>
          </div>
        </div>

        {/* Appointment time */}
        <div className="flex items-center gap-2 text-sm">
          <span className="text-xs uppercase tracking-wider text-muted-foreground">
            {t("ticket_apptTime")}
          </span>
          <Input
            type="time"
            value={(ticket.appointment_time ?? "").slice(0, 5)}
            disabled={readOnly || updateAppointmentTime.isPending}
            onChange={(e) => {
              const v = e.target.value;
              if (v && v !== (ticket.appointment_time ?? "").slice(0, 5)) {
                updateAppointmentTime.mutate(`${v}:00`);
              }
            }}
            className="h-8 w-28"
          />
        </div>

        {!readOnly && (
          <div className="space-y-3">
            <div>
              <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
                <Scissors className="h-3 w-3" /> {t("ticket_addService")}
              </label>
              <div className="grid gap-2 sm:grid-cols-[160px_1fr_auto]">
                <Select
                  value={pickCategory}
                  onValueChange={(v) => {
                    setPickCategory(v as ServiceCategory);
                    setPickService("");
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("ticket_selectCategory")} />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="space-y-2">
                  {pickCategory && (
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        value={serviceQuery}
                        onChange={(e) => setServiceQuery(e.target.value)}
                        placeholder={t("ticket_searchService")}
                        className="pl-7 h-9"
                      />
                    </div>
                  )}
                  <Select
                    value={pickService}
                    onValueChange={setPickService}
                    disabled={!pickCategory}
                  >
                    <SelectTrigger>
                      <SelectValue
                        placeholder={
                          pickCategory ? t("ticket_selectService") : t("ticket_pickCategoryFirst")
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {(services ?? [])
                        .filter((s) => !pickCategory || s.category === pickCategory)
                        .filter((s) =>
                          serviceQuery.trim()
                            ? s.name.toLowerCase().includes(serviceQuery.trim().toLowerCase())
                            : true,
                        )
                        .map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                            {s.price_colones != null
                              ? ` · ${formatCRC(Number(s.price_colones))}`
                              : ""}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  size="icon"
                  onClick={() => pickService && addService.mutate(pickService)}
                  disabled={!pickService || addService.isPending}
                  className="bg-gold text-background hover:bg-gold/90 shrink-0 self-end"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div>
              <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
                <ShoppingBag className="h-3 w-3" /> {t("ticket_addProduct")}
              </label>
              <div className="flex gap-2">
                <Select value={pickProduct} onValueChange={setPickProduct}>
                  <SelectTrigger>
                    <SelectValue placeholder={t("ticket_selectProduct")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(products ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                        {p.brand ? ` · ${p.brand}` : ""}
                        {p.price_colones != null
                          ? ` · ${formatCRC(Number(p.price_colones))}`
                          : p.price != null
                            ? ` · ${formatCRC(Number(p.price))}`
                            : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="icon"
                  variant="outline"
                  onClick={() => pickProduct && addProduct.mutate(pickProduct)}
                  disabled={!pickProduct || addProduct.isPending}
                  className="shrink-0"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>

              {needsRecommenderPicker && pickProduct && (
                <div className="mt-2 rounded-md border border-gold/30 bg-gold/5 p-3 space-y-2">
                  <div className="text-xs text-foreground/90">
                    ¿Fue recomendado por algún barbero?
                  </div>
                  <Select value={pickRecommender} onValueChange={setPickRecommender}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_COMMISSION}>Sin comisión</SelectItem>
                      {(allBarbers ?? []).map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          ✂️ {b.full_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    Recepción nunca recibe comisión. Si nadie lo recomendó,
                    selecciona <span className="text-foreground">Sin comisión</span>.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Items */}
        <div className="space-y-2">
          {(items ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("ticket_noItems")}</p>
          ) : (
            (items ?? []).map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-3 rounded-md border border-border bg-background/40 px-3 py-2"
              >
                <div className="min-w-0 flex items-center gap-2">
                  {it.kind === "service" ? (
                    <Scissors className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ShoppingBag className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="text-sm truncate">{it.label}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm text-gold">
                    {formatCRC(Number(it.line_total))}
                  </span>
                  {!readOnly && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => removeItem.mutate(it.id)}
                      disabled={removeItem.isPending}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Service barber selector — required when ticket has any service */}
        {hasService && !readOnly && (
          <div
            className={`rounded-md border p-3 space-y-2 ${
              missingServiceBarber
                ? "border-destructive/50 bg-destructive/5"
                : "border-gold/30 bg-gold/5"
            }`}
          >
            <label className="text-xs uppercase tracking-wider text-foreground/90 flex items-center gap-1">
              <Scissors className="h-3 w-3" /> Barbero que realiza el servicio
              <span className="text-destructive">*</span>
            </label>
            <Select
              value={ticket.barber_id ?? ""}
              onValueChange={(v) => v && assignServiceBarber.mutate(v)}
              disabled={assignServiceBarber.isPending}
            >
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar barbero" />
              </SelectTrigger>
              <SelectContent>
                {(allBarbers ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    ✂️ {b.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {missingServiceBarber && (
              <p className="text-[11px] text-destructive">
                Selecciona el barbero que realizó el servicio.
              </p>
            )}
          </div>
        )}

        {/* Ticket-type banner */}
        {(items ?? []).length > 0 && !hasService && hasProduct && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            Venta de producto — no requiere cita.
          </div>
        )}
        {hasService && ticket.appointment_id && (
          <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-300">
            Cita vinculada a esta venta.
          </div>
        )}
        {ticket.gift_card_id && (
          <div className="rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold flex items-center gap-2">
            <Gift className="h-3.5 w-3.5" />
            Pagado con gift card · {formatCRC(Number(ticket.gift_card_amount_applied ?? 0))}
          </div>
        )}

        {/* Actions */}
        {!readOnly && (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <Button
              variant="ghost"
              onClick={() => setCancelOpen(true)}
              className="text-destructive hover:text-destructive"
            >
              {t("ticket_cancel")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => setCancelOpen(true)}
              className="text-destructive hover:text-destructive"
            >
              {t("ticket_cancel")}
            </Button>
            <div className="flex items-center gap-2 flex-wrap">
              {(items ?? []).length > 0 && !ticket.gift_card_id && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setGiftCardOpen(true)}
                  className="border-gold/40 text-gold hover:bg-gold/10"
                >
                  <Gift className="h-4 w-4 mr-1" />
                  Aplicar gift card
                </Button>
              )}
              <Button
                onClick={() => sendToCharge.mutate({ on: false, reason: "" })}
                disabled={
                  sendToCharge.isPending ||
                  (items ?? []).length === 0 ||
                  missingServiceBarber
                }
                className="bg-gold text-background hover:bg-gold/90"
              >
                <Send className="h-4 w-4 mr-2" />
                {sendLabel}
              </Button>
            </div>
          </div>
        )}

        {readOnly && (
          <p className="text-xs text-muted-foreground">{t("ticket_readyHelper")}</p>
        )}

        <CancelTicketDialog
          ticketId={ticket.id}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
        />
      </Card>

      {/* Availability conflict dialog */}
      <AlertDialog open={conflictOpen} onOpenChange={setConflictOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              El barbero ya tiene una cita en ese horario
            </AlertDialogTitle>
            <AlertDialogDescription>
              Puedes cambiar de barbero o de hora desde el ticket, o continuar
              de todos modos registrando la razón del traslape.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <label className="text-xs text-muted-foreground">
              Razón (opcional)
            </label>
            <Textarea
              value={conflictReason}
              onChange={(e) => setConflictReason(e.target.value)}
              placeholder="Ej: walk-in urgente, cita anterior canceló…"
              rows={3}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cambiar barbero / hora</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                sendToCharge.mutate({ on: true, reason: conflictReason })
              }
              disabled={sendToCharge.isPending}
            >
              Continuar de todos modos
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
