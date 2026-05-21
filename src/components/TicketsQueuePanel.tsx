import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth-context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  User,
  Banknote,
  Smartphone,
  CreditCard,
  Scissors,
  ShoppingBag,
  CheckCircle2,
  Eye,
  MoreHorizontal,
  Search,
  Clock,
  Pencil,
  Trash2,
  Plus,
  Check,
  X,
  Gift,
} from "lucide-react";
import { toast } from "sonner";
import { formatCRC } from "@/lib/currency";
import { CancelTicketDialog } from "@/components/CancelTicketDialog";
import { ApplyGiftCardDialog } from "@/components/ApplyGiftCardDialog";
import { playSound } from "@/lib/sound";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { cn } from "@/lib/utils";


interface TicketRow {
  id: string;
  client_id: string;
  barber_id: string | null;
  status: string;
  service_total: number;
  product_total: number;
  total_amount: number;
  ready_at: string | null;
  created_at: string;
  appointment_time: string | null;
  appointment_date: string | null;
  seen_by_reception_at: string | null;
  edited_at: string | null;
  discount_type: "percent" | "fixed" | null;
  discount_value: number;
  discount_amount: number;
  discount_reason: string | null;
  discount_authorized_by: string | null;
  discount_affects_commission: boolean;
  gift_card_id: string | null;
  gift_card_amount_applied: number;
  clients: { id: string; full_name: string } | null;
  barbers: { id: string; full_name: string } | null;
  ticket_items: Array<{
    id: string;
    kind: "service" | "product";
    label: string;
    qty: number;
    unit_price: number;
    line_total: number;
    service_id: string | null;
    commission_owner_barber_id: string | null;
  }>;
}


type Payment = "cash" | "sinpe" | "card" | "invoice" | "other";
type SplitMethod = "cash" | "sinpe" | "card" | "other" | "gift_card";
type MethodTone = "emerald" | "blue" | "gold" | "gray" | "purple";

// Active state — bold border + gradient + glow
const TONE_ACTIVE: Record<MethodTone, string> = {
  emerald:
    "border-emerald-400/80 bg-gradient-to-br from-emerald-500/25 via-emerald-600/15 to-emerald-900/30 text-emerald-200 shadow-[0_0_28px_-4px_rgba(16,185,129,0.7)]",
  blue:
    "border-cyan-400/80 bg-gradient-to-br from-sky-500/25 via-cyan-600/15 to-sky-900/30 text-cyan-200 shadow-[0_0_28px_-4px_rgba(34,211,238,0.7)]",
  gold:
    "border-amber-300/80 bg-gradient-to-br from-amber-400/25 via-yellow-600/15 to-amber-900/30 text-amber-200 shadow-[0_0_28px_-4px_rgba(212,175,55,0.75)]",
  gray:
    "border-zinc-300/60 bg-gradient-to-br from-zinc-400/15 via-zinc-600/10 to-zinc-900/30 text-zinc-100 shadow-[0_0_22px_-6px_rgba(228,228,231,0.45)]",
  purple:
    "border-violet-400/90 bg-gradient-to-br from-violet-500/30 via-fuchsia-600/15 to-violet-900/35 text-violet-200 shadow-[0_0_32px_-4px_rgba(167,139,250,0.8)]",
};

// Idle state — colored tint, never flat gray
const TONE_IDLE: Record<MethodTone, string> = {
  emerald: "border-emerald-500/25 bg-emerald-950/40 text-emerald-300/70 hover:border-emerald-400/60 hover:text-emerald-200 hover:bg-emerald-900/40",
  blue: "border-cyan-500/25 bg-sky-950/40 text-cyan-300/70 hover:border-cyan-400/60 hover:text-cyan-200 hover:bg-sky-900/40",
  gold: "border-amber-500/25 bg-amber-950/40 text-amber-300/70 hover:border-amber-300/60 hover:text-amber-200 hover:bg-amber-900/40",
  gray: "border-zinc-500/25 bg-zinc-900/50 text-zinc-300/80 hover:border-zinc-300/50 hover:text-zinc-100 hover:bg-zinc-800/60",
  purple: "border-violet-500/30 bg-violet-950/40 text-violet-300/75 hover:border-violet-400/70 hover:text-violet-200 hover:bg-violet-900/40",
};

// Top indicator bar color
const TONE_BAR: Record<MethodTone, string> = {
  emerald: "bg-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.9)]",
  blue: "bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)]",
  gold: "bg-amber-300 shadow-[0_0_10px_rgba(212,175,55,0.9)]",
  gray: "bg-zinc-200 shadow-[0_0_10px_rgba(228,228,231,0.7)]",
  purple: "bg-violet-400 shadow-[0_0_12px_rgba(167,139,250,0.95)]",
};

const TONE_DOT: Record<MethodTone, string> = {
  emerald: "text-emerald-300",
  blue: "text-cyan-300",
  gold: "text-amber-300",
  gray: "text-zinc-200",
  purple: "text-violet-300",
};
const SPLIT_METHODS: { key: SplitMethod; label: string; tone: MethodTone; icon: React.ReactNode }[] = [
  { key: "cash", label: "Efectivo", tone: "emerald", icon: <Banknote className="h-4 w-4" /> },
  { key: "sinpe", label: "SINPE", tone: "blue", icon: <Smartphone className="h-4 w-4" /> },
  { key: "card", label: "Tarjeta", tone: "gold", icon: <CreditCard className="h-4 w-4" /> },
  { key: "gift_card", label: "Gift Card", tone: "purple", icon: <Gift className="h-4 w-4" /> },
  { key: "other", label: "Otro", tone: "gray", icon: <MoreHorizontal className="h-4 w-4" /> },
];

export function TicketsQueuePanel() {
  const t = useT();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { hasAnyRole } = useAuth();
  const canCharge = hasAnyRole(["admin", "receptionist"]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [cashReceived, setCashReceived] = useState<string>("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [giftCardDialogOpen, setGiftCardDialogOpen] = useState(false);
  const [exitingId, setExitingId] = useState<string | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [search, setSearch] = useState("");
  const [removeIva, setRemoveIva] = useState(false);
  const [mixedMode, setMixedMode] = useState(false);
  const [splits, setSplits] = useState<Record<SplitMethod, string>>({
    cash: "", sinpe: "", card: "", other: "", gift_card: "",
  });
  // Pre-charge editing
  const [editMode, setEditMode] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editQty, setEditQty] = useState<string>("1");
  const [editPrice, setEditPrice] = useState<string>("0");
  const [addingKind, setAddingKind] = useState<"service" | "product" | null>(null);
  const [pickServiceId, setPickServiceId] = useState<string>("");
  const [pickProductId, setPickProductId] = useState<string>("");
  const [pickRecommenderId, setPickRecommenderId] = useState<string>("__none__");
  // Discount state
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState<string>("");
  const [discountReason, setDiscountReason] = useState<string>("");
  const [discountAuthorizedBy, setDiscountAuthorizedBy] = useState<string>("");
  const [discountAffectsCommission, setDiscountAffectsCommission] = useState(true);

  const { data: tickets, isLoading } = useQuery({
    queryKey: ["reception-tickets"],
    queryFn: async (): Promise<TicketRow[]> => {
      const { data, error } = await supabase
        .from("tickets")
        .select(
          `id, client_id, barber_id, status, service_total, product_total, total_amount, ready_at, created_at, appointment_time, appointment_date, seen_by_reception_at, edited_at,
           discount_type, discount_value, discount_amount, discount_reason, discount_authorized_by, discount_affects_commission,
           gift_card_id, gift_card_amount_applied,
           ticket_items(id, kind, label, qty, unit_price, line_total, service_id, commission_owner_barber_id)`,
        )
        .eq("status", "ready_to_charge")
        // Newest unseen first → queue auto-reorders as new tickets arrive.
        .order("seen_by_reception_at", { ascending: true, nullsFirst: true })
        .order("ready_at", { ascending: true });
      if (error) {
        console.error("[reception-queue] tickets query error:", error);
        throw error;
      }
      const rows = (data ?? []) as Array<Omit<TicketRow, "clients" | "barbers">>;
      console.debug("[reception-queue] ready_to_charge tickets:", rows.length, "canCharge:", canCharge);
      const clientIds = Array.from(new Set(rows.map((r) => r.client_id)));
      const barberIds = Array.from(
        new Set(rows.map((r) => r.barber_id).filter((x): x is string => !!x)),
      );
      const [clientsRes, barbersRes] = await Promise.all([
        clientIds.length
          ? supabase.from("clients").select("id, full_name").in("id", clientIds)
          : Promise.resolve({ data: [], error: null }),
        barberIds.length
          ? supabase.from("barbers").select("id, full_name").in("id", barberIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (clientsRes.error) throw clientsRes.error;
      if (barbersRes.error) throw barbersRes.error;
      const cmap = new Map((clientsRes.data ?? []).map((c) => [c.id, c]));
      const bmap = new Map((barbersRes.data ?? []).map((b) => [b.id, b]));
      return rows.map((r) => ({
        ...r,
        clients: cmap.get(r.client_id) ?? null,
        barbers: r.barber_id ? bmap.get(r.barber_id) ?? null : null,
      })) as TicketRow[];
    },
    refetchInterval: 15_000,
  });

  const detail = useMemo(
    () => (tickets ?? []).find((tk) => tk.id === detailId) ?? null,
    [tickets, detailId],
  );

  // Sync the gift_card split with the amount validated on the ticket. Force mixed mode
  // whenever a gift card is attached — gift cards can never act as the sole payment
  // method (closing record requires real payment splits for the redeemed portion).
  const gcApplied = Number(detail?.gift_card_amount_applied ?? 0);
  const gcAttached = !!detail?.gift_card_id && gcApplied > 0;
  useEffect(() => {
    if (!detail) return;
    if (gcAttached) {
      setMixedMode(true);
      setSplits((s) =>
        s.gift_card === String(gcApplied) ? s : { ...s, gift_card: String(gcApplied) },
      );
    } else {
      setSplits((s) => (s.gift_card === "" ? s : { ...s, gift_card: "" }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, gcAttached, gcApplied]);

  // Auto-open ticket detail when ?ticket=ID is present in the URL
  // (used by QuickActionsBar "Cobrar" popover to jump straight into checkout).
  useEffect(() => {
    if (!canCharge) return;
    const params = new URLSearchParams(location.search);
    const wanted = params.get("ticket");
    if (!wanted) return;
    if (!tickets || tickets.length === 0) return;
    const exists = tickets.some((tk) => tk.id === wanted);
    if (exists) {
      setDetailId(wanted);
      setPayment(null);
      setCashReceived("");
      setRemoveIva(false);
      setMixedMode(false);
      setSplits({ cash: "", sinpe: "", card: "", other: "", gift_card: "" });
    }
    // Clear the param so it doesn't re-trigger.
    navigate({
      to: "/reception",
      search: {},
      replace: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, tickets, canCharge]);

  // Mark all currently-unseen ready tickets as seen whenever the list contains any unseen ones.
  const unseenIds = useMemo(
    () => (tickets ?? []).filter((tk) => !tk.seen_by_reception_at).map((tk) => tk.id),
    [tickets],
  );
  const unseenKey = unseenIds.join(",");
  useEffect(() => {
    if (!canCharge || unseenIds.length === 0) return;
    let cancelled = false;
    (async () => {
      const { error } = await supabase.rpc("mark_ready_tickets_seen" as never);
      if (cancelled) return;
      if (error) {
        console.error("[reception-queue] mark_ready_tickets_seen error:", error);
        return;
      }
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unseenKey, canCharge]);

  // Ultra-fast POS keyboard shortcuts (active while payment dialog is open).
  // 1=Efectivo, 2=SINPE, 3=Tarjeta, 4=Otro, M=Pago mixto, Enter=Confirmar.
  // Esc is handled by Radix Dialog.
  useEffect(() => {
    if (!detailId) return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isTyping =
        tag === "INPUT" || tag === "TEXTAREA" || !!target?.isContentEditable;
      if (e.key === "Enter") {
        const btn = document.querySelector<HTMLButtonElement>("[data-pos-confirm]");
        if (btn && !btn.disabled) {
          e.preventDefault();
          btn.click();
        }
        return;
      }
      if (isTyping) return;
      switch (e.key) {
        case "1":
          setMixedMode(false); setPayment("cash"); e.preventDefault(); break;
        case "2":
          setMixedMode(false); setPayment("sinpe"); e.preventDefault(); break;
        case "3":
          setMixedMode(false); setPayment("card"); setRemoveIva(false); e.preventDefault(); break;
        case "4":
          setMixedMode(false); setPayment("other"); e.preventDefault(); break;
        case "m":
        case "M":
          setMixedMode(true); setPayment(null); e.preventDefault(); break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [detailId]);

  // Last successful payment context for post-success quick actions toast
  const showPostSuccessToast = (info: { clientName: string; total: number }) => {
    toast.success(`Cobrado ${formatCRC(info.total)} · ${info.clientName}`, {
      duration: 6000,
      action: {
        label: "Nuevo ticket",
        onClick: () => navigate({ to: "/customers" }),
      },
      cancel: {
        label: "Imprimir",
        onClick: () => {
          try { window.print(); } catch { /* noop */ }
        },
      },
    });
  };

  const close = useMutation({
    mutationFn: async (ticketId: string) => {
      const ticket = (tickets ?? []).find((tk) => tk.id === ticketId);
      const gross = Number(ticket?.total_amount ?? 0);
      const discount = Number(ticket?.discount_amount ?? 0);
      const total = Math.max(0, gross - discount);
      const effectiveTotal = removeIva ? Math.round(total / 1.13) : total;

      let splitsPayload: Array<{ method: SplitMethod; amount: number }> | null = null;
      let methodToSend: Payment | null = payment;

      if (mixedMode) {
        const arr = SPLIT_METHODS
          .map((m) => ({ method: m.key, amount: Number(splits[m.key] || 0) }))
          .filter((s) => s.amount > 0);
        if (arr.length === 0) throw new Error("Indica al menos un monto en el pago mixto");
        const sum = arr.reduce((s, x) => s + x.amount, 0);
        if (Math.abs(sum - effectiveTotal) > 1) {
          throw new Error(`Los pagos (${formatCRC(sum)}) no coinciden con el total (${formatCRC(effectiveTotal)})`);
        }
        splitsPayload = arr;
        methodToSend = "cash"; // ignored when splits provided; server sets 'mixed'
      } else if (!payment) {
        throw new Error(t("pos_paymentRequired"));
      }

      console.log("[lifecycle] close_ticket_sale →", { ticket_id: ticketId, payment_method: methodToSend, removeIva, splits: splitsPayload });
      const { data, error } = await supabase.rpc("close_ticket_sale", {
        p_ticket_id: ticketId,
        p_payment_method: methodToSend!,
        p_remove_iva: removeIva,
        p_payment_splits: splitsPayload as never,
      } as never);
      if (error) {
        console.error("[lifecycle] close_ticket_sale failed", error);
        throw error;
      }
      console.log("[lifecycle] closed_sale created", data);
      return ticketId;
    },
    onSuccess: (ticketId) => {
      playSound("paymentSuccess");
      const tk = (tickets ?? []).find((t) => t.id === ticketId);
      const info = {
        clientName: tk?.clients?.full_name ?? "Cliente",
        total: Number(tk?.total_amount ?? 0),
      };
      // 1) Show success stamp inside dialog (~700ms)
      setShowSuccess(true);
      // 2) Mark card as exiting so it animates out from the grid
      setExitingId(ticketId);
      showPostSuccessToast(info);
      // 3) Close the dialog after the success stamp has played
      window.setTimeout(() => {
        setShowSuccess(false);
        resetCheckout();
        setDetailId(null);
      }, 700);
      // 4) After the card-out anim finishes, refetch (drops it from the list cleanly)
      window.setTimeout(() => {
        setExitingId(null);
        qc.invalidateQueries({ queryKey: ["reception-tickets"] });
        qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
        qc.invalidateQueries({ queryKey: ["active-ticket"] });
        qc.invalidateQueries({ queryKey: ["reception-today-closed"] });
        qc.invalidateQueries({ queryKey: ["products"] });
      }, 480);
    },
    onError: (e: Error) => {
      playSound("error");
      setShakeKey((k) => k + 1);
      toast.error(e.message);
    },
  });

  // === Pre-charge ticket editing ===
  const editDialogOpen = !!detailId;

  const { data: services } = useQuery({
    queryKey: ["pos-services-active"],
    enabled: editDialogOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("services")
        .select("id, name, category, price_colones, duration_minutes, is_active")
        .eq("is_active", true)
        .order("category").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: products } = useQuery({
    queryKey: ["pos-products-active"],
    enabled: editDialogOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, brand, price_colones, price, stock_qty, is_active")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  // Popular items in the last 30 days — used by "Más usados" tab.
  const { data: popularIds } = useQuery({
    queryKey: ["pos-popular-items"],
    enabled: editDialogOpen,
    queryFn: async () => {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from("closed_sale_items")
        .select("kind, service_id, product_id, qty, created_at")
        .gte("created_at", since)
        .limit(800);
      if (error) throw error;
      const svc = new Map<string, number>();
      const prd = new Map<string, number>();
      for (const r of data ?? []) {
        const q = Number(r.qty ?? 1) || 1;
        if (r.kind === "service" && r.service_id) svc.set(r.service_id, (svc.get(r.service_id) ?? 0) + q);
        if (r.kind === "product" && r.product_id) prd.set(r.product_id, (prd.get(r.product_id) ?? 0) + q);
      }
      const topServices = [...svc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id]) => id);
      const topProducts = [...prd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id);
      return { topServices, topProducts };
    },
  });

  const { data: barberOptions } = useQuery({
    queryKey: ["pos-barbers-recommender"],
    enabled: editDialogOpen,
    queryFn: async () => {
      const { data: roleRows } = await supabase
        .from("user_roles").select("user_id").eq("role", "barber");
      const ids = (roleRows ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("barbers").select("id, full_name").in("id", ids)
        .is("deleted_at", null).eq("is_active", true).order("full_name");
      return (data ?? []) as Array<{ id: string; full_name: string }>;
    },
  });

  const { data: adminOptions } = useQuery({
    queryKey: ["pos-admin-authorizers"],
    enabled: editDialogOpen,
    queryFn: async () => {
      const { data: roleRows } = await supabase
        .from("user_roles").select("user_id").eq("role", "admin");
      const ids = (roleRows ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("barbers").select("id, full_name").in("id", ids)
        .is("deleted_at", null).order("full_name");
      return (data ?? []) as Array<{ id: string; full_name: string }>;
    },
  });

  const isAdmin = hasAnyRole(["admin"]);

  const invalidateTickets = () => {
    qc.invalidateQueries({ queryKey: ["reception-tickets"] });
    qc.invalidateQueries({ queryKey: ["active-ticket"] });
  };

  const applyDiscount = useMutation({
    mutationFn: async (args: { ticketId: string }) => {
      const value = Number(discountValue);
      if (!Number.isFinite(value) || value <= 0) throw new Error("Valor de descuento inválido");
      if (discountType === "percent" && value > 100) throw new Error("El % no puede superar 100");
      if (!discountReason.trim() || discountReason.trim().length < 3) throw new Error("Indica una razón (mín 3 caracteres)");
      if (!discountAuthorizedBy) throw new Error("Selecciona un admin que autoriza");
      const { error } = await supabase.rpc("apply_ticket_discount", {
        p_ticket_id: args.ticketId,
        p_type: discountType,
        p_value: value,
        p_reason: discountReason.trim(),
        p_authorized_by: discountAuthorizedBy,
        p_affects_commission: discountAffectsCommission,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      setDiscountOpen(false);
      setDiscountValue(""); setDiscountReason(""); setDiscountAuthorizedBy("");
      setDiscountAffectsCommission(true);
      invalidateTickets();
      toast.success("Descuento aplicado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clearDiscount = useMutation({
    mutationFn: async (ticketId: string) => {
      const { error } = await supabase.rpc("clear_ticket_discount", {
        p_ticket_id: ticketId,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateTickets();
      toast.success("Descuento removido");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addItem = useMutation({
    mutationFn: async (args: { ticketId: string; kind: "service" | "product"; refId: string; recommendedBy?: string | null }) => {
      const { ticketId, kind, refId, recommendedBy } = args;
      const ticket = (tickets ?? []).find((t) => t.id === ticketId);
      if (kind === "service") {
        const svc = (services ?? []).find((s) => s.id === refId);
        if (!svc) throw new Error("Servicio no encontrado");
        const price = Number(svc.price_colones ?? 0);
        const { error } = await supabase.from("ticket_items").insert({
          ticket_id: ticketId, kind: "service", service_id: svc.id,
          label: svc.name, qty: 1, unit_price: price, line_total: price,
          commission_owner_barber_id: ticket?.barber_id ?? null,
        });
        if (error) throw error;
      } else {
        const p = (products ?? []).find((x) => x.id === refId);
        if (!p) throw new Error("Producto no encontrado");
        const price = Number(p.price_colones ?? p.price ?? 0);
        // Product commission is OPTIONAL. If reception picked a barber as
        // "Vendido por", that barber gets the commission. Default = null = no commission.
        const { error } = await supabase.from("ticket_items").insert({
          ticket_id: ticketId, kind: "product", product_id: p.id,
          label: p.brand ? `${p.name} (${p.brand})` : p.name,
          qty: 1, unit_price: price, line_total: price,
          recommended_by_barber_id: recommendedBy ?? null,
          commission_owner_barber_id: recommendedBy ?? null,
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      setAddingKind(null); setPickServiceId(""); setPickProductId(""); setPickRecommenderId("__none__");
      invalidateTickets();
      toast.success("Item agregado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setItemBarber = useMutation({
    mutationFn: async (args: { itemId: string; barberId: string | null }) => {
      const { error } = await supabase.rpc("set_ticket_item_barber", {
        p_item_id: args.itemId,
        p_barber_id: args.barberId,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateTickets();
      toast.success("Barbero actualizado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateItem = useMutation({
    mutationFn: async (args: { id: string; qty: number; unit_price: number }) => {
      if (args.qty < 1) throw new Error("La cantidad debe ser ≥ 1");
      if (args.unit_price < 0) throw new Error("El precio no puede ser negativo");
      const { error } = await supabase.from("ticket_items").update({
        qty: args.qty, unit_price: args.unit_price,
        line_total: args.qty * args.unit_price,
      }).eq("id", args.id);
      if (error) throw error;
    },
    onSuccess: () => {
      setEditingItemId(null);
      invalidateTickets();
      toast.success("Item actualizado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("ticket_items").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateTickets();
      toast.success("Item eliminado");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!canCharge) return null;

  const resetCheckout = () => {
    setPayment(null);
    setCashReceived("");
    setRemoveIva(false);
    setMixedMode(false);
    setSplits({ cash: "", sinpe: "", card: "", other: "", gift_card: "" });
    setEditMode(false);
    setEditingItemId(null);
    setAddingKind(null);
    setPickServiceId(""); setPickProductId(""); setPickRecommenderId("__none__");
  };
  const openDetail = (id: string) => {
    setDetailId(id);
    resetCheckout();
  };

  const beginEditItem = (it: { id: string; qty: number; unit_price: number }) => {
    setEditingItemId(it.id);
    setEditQty(String(it.qty));
    setEditPrice(String(it.unit_price));
  };

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tickets ?? [];
    if (!q) return list;
    return list.filter(
      (tk) =>
        (tk.clients?.full_name ?? "").toLowerCase().includes(q) ||
        (tk.barbers?.full_name ?? "").toLowerCase().includes(q),
    );
  }, [tickets, search]);

  return (
    <section className="space-y-5">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-display text-2xl md:text-3xl flex items-center gap-2">
            🧾 Cola de cobro
          </h2>
          <p className="text-sm text-muted-foreground">
            Clientes pendientes de cobro · más antiguos primero.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className="text-sm px-3 py-1.5 bg-amber-400/15 text-amber-400 border border-amber-400/40">
            {(tickets?.length ?? 0)} pendientes
          </Badge>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="🔍 Buscar cliente o barbero…"
            className="pl-9 h-12 text-base"
          />
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : filteredTickets.length === 0 ? (
        <Card className="p-12 text-center bg-card border-border border-dashed">
          <p className="text-base text-muted-foreground">
            {search ? "Sin resultados para tu búsqueda." : t("reception_noQueue")}
          </p>
        </Card>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredTickets.map((tk) => {
            const services = tk.ticket_items.filter((i) => i.kind === "service");
            const products = tk.ticket_items.filter((i) => i.kind === "product");
            const serviceCount = services.reduce((s, i) => s + (i.qty || 1), 0);
            const productCount = products.reduce((s, i) => s + (i.qty || 1), 0);
            const isNew = !tk.seen_by_reception_at;
            const isExiting = exitingId === tk.id;
            const readyTs = tk.ready_at ? new Date(tk.ready_at).getTime() : Date.now();
            const waitMin = Math.max(0, Math.round((Date.now() - readyTs) / 60000));
            return (
              <Card
                key={tk.id}
                className={cn(
                  "relative overflow-hidden border-2 bg-card p-6 shadow-lg flex flex-col gap-4 transition-shadow",
                  isExiting
                    ? "border-emerald-500/70 ring-2 ring-emerald-500/40 animate-card-out"
                    : isNew
                      ? "border-destructive/60 ring-2 ring-destructive/30 animate-ticket-in animate-pulse-ring"
                      : "border-amber-400/40 animate-ticket-in",
                )}
              >
                <div
                  className={cn(
                    "absolute inset-x-0 top-0 h-1.5 transition-colors",
                    isExiting ? "bg-emerald-500" : isNew ? "bg-destructive" : "bg-amber-400",
                  )}
                />

                {isNew && !isExiting && (
                  <span className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-destructive px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-destructive-foreground shadow-md">
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-destructive-foreground animate-pulse" />
                    {t("reception_newBadge")}
                  </span>
                )}

                {isExiting && (
                  <span className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-background shadow-md animate-check-pop">
                    <CheckCircle2 className="h-3 w-3" />
                    {t("ticket_charged")}
                  </span>
                )}

                <div className="flex items-start justify-between gap-3 pt-1">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <User className="h-5 w-5 text-muted-foreground shrink-0" />
                      <h3 className="font-display text-2xl truncate">
                        {tk.clients?.full_name ?? "—"}
                      </h3>
                    </div>
                    {tk.barbers?.full_name && (
                      <p className="text-sm text-muted-foreground truncate flex items-center gap-1.5">
                        <Scissors className="h-3.5 w-3.5" />
                        {tk.barbers.full_name}
                      </p>
                    )}
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      {tk.appointment_time && (
                        <span className="font-mono">
                          {tk.appointment_time.slice(0, 5)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <Clock className="h-3 w-3" />
                        {waitMin}m esperando
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <CountTile
                    icon={<Scissors className="h-4 w-4" />}
                    label={t("reception_servicesCount")}
                    value={serviceCount}
                  />
                  <CountTile
                    icon={<ShoppingBag className="h-4 w-4" />}
                    label={t("reception_productsCount")}
                    value={productCount}
                  />
                </div>

                <div className="rounded-xl bg-gold/10 border border-gold/30 p-4 flex items-baseline justify-between">
                  <span className="text-xs uppercase tracking-wider text-muted-foreground">
                    {t("ticket_total")}
                  </span>
                  <span className="font-display text-3xl text-gold">
                    <AnimatedNumber
                      value={Number(tk.total_amount ?? 0)}
                      format={(v) => formatCRC(Number(v))}
                    />
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 mt-auto">
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={() => openDetail(tk.id)}
                    disabled={isExiting}
                    className="h-14 text-base"
                  >
                    <Eye className="h-5 w-5" />
                  </Button>
                  <Button
                    size="lg"
                    onClick={() => openDetail(tk.id)}
                    disabled={isExiting}
                    className="col-span-2 h-14 text-base font-semibold bg-emerald-500 text-background hover:bg-emerald-500/90"
                  >
                    💳 Cobrar ahora
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) {
            setDetailId(null);
            resetCheckout();
          }
        }}
      >
        <DialogContent
          key={shakeKey}
          className={cn(
            "p-0 gap-0 w-[96vw] sm:w-full sm:max-w-[760px] md:max-w-[960px] lg:max-w-[1100px] max-h-[92vh] overflow-hidden flex flex-col rounded-2xl border border-gold/25 bg-gradient-to-br from-[#0d0d10] via-background to-[#0a0a0d] shadow-[0_25px_80px_-20px_rgba(0,0,0,0.85)]",
            shakeKey > 0 && "animate-shake",
          )}
        >
          {/* Success stamp overlay */}
          {showSuccess && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 rounded-2xl bg-card/95 backdrop-blur-sm">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500 text-background animate-check-pop shadow-[0_0_60px_-5px_rgba(16,185,129,0.7)]">
                <CheckCircle2 className="h-12 w-12" />
              </div>
              <div className="font-display text-2xl text-emerald-400 animate-check-pop">
                {t("ticket_charged")}
              </div>
            </div>
          )}

          {/* Compact header */}
          <DialogHeader className="shrink-0 border-b border-gold/15 bg-gradient-to-r from-gold/[0.08] via-transparent to-transparent px-5 py-3.5 text-left">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <DialogTitle className="font-display text-xl tracking-tight truncate">
                  {detail?.clients?.full_name ?? "—"}
                </DialogTitle>
                <div className="flex items-center gap-2.5 text-[11px] text-muted-foreground flex-wrap mt-0.5">
                  {detail?.barbers?.full_name && (
                    <span className="inline-flex items-center gap-1">
                      <Scissors className="h-3 w-3" />
                      {detail.barbers.full_name}
                    </span>
                  )}
                  {detail?.appointment_time && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="h-3 w-3" />
                      {detail.appointment_time.slice(0, 5)}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {detail?.edited_at && (
                  <Badge className="text-[10px] uppercase tracking-[0.16em] px-2 py-1 bg-amber-400/15 text-amber-300 border border-amber-400/40 rounded-full">
                    Editado
                  </Badge>
                )}
                <Badge className="text-[10px] uppercase tracking-[0.16em] px-2.5 py-1 bg-gold/15 text-gold border border-gold/40 rounded-full">
                  Para cobrar
                </Badge>
              </div>
            </div>
          </DialogHeader>

          {detail && (() => {
            const gross = Number(detail.total_amount ?? 0);
            const discountAmount = Number(detail.discount_amount ?? 0);
            const grossTotal = Math.max(0, gross - discountAmount);
            const cashLike = mixedMode
              ? (Number(splits.cash || 0) > 0 || Number(splits.sinpe || 0) > 0)
              : payment === "cash" || payment === "sinpe";
            const canRemoveIva = cashLike;
            const ivaActive = removeIva && canRemoveIva;
            const effectiveTotal = ivaActive ? Math.round(grossTotal / 1.13) : grossTotal;
            const base = Math.round(grossTotal / 1.13);
            const ivaIncluded = grossTotal - base;
            const splitsSum = mixedMode
              ? SPLIT_METHODS.reduce((s, m) => s + Number(splits[m.key] || 0), 0)
              : 0;
            const splitsRemaining = effectiveTotal - splitsSum;
            const splitsPaid = mixedMode && Math.abs(splitsRemaining) <= 1;
            const splitsOver = mixedMode && splitsRemaining < -1;
            const progressPct = effectiveTotal > 0
              ? Math.min(100, Math.max(0, (splitsSum / effectiveTotal) * 100))
              : 0;

            const svcItems = detail.ticket_items.filter((i) => i.kind === "service");
            const prodItems = detail.ticket_items.filter((i) => i.kind === "product");

            const fillWith = (k: SplitMethod) => {
              if (splitsRemaining <= 0) return;
              const current = Number(splits[k] || 0);
              setSplits((s) => ({ ...s, [k]: String(current + splitsRemaining) }));
            };

            const cashReceivedNum = Number(cashReceived);
            const cashHasValue = cashReceived !== "" && !Number.isNaN(cashReceivedNum);
            const cashShort = payment === "cash" && cashHasValue && cashReceivedNum < effectiveTotal;
            const cashChange = cashHasValue ? Math.max(0, cashReceivedNum - effectiveTotal) : 0;

            const serviceMissingBarber = svcItems.some(
              (it) => !(it.commission_owner_barber_id ?? detail.barber_id),
            );
            const confirmDisabled =
              close.isPending ||
              (mixedMode ? !splitsPaid : !payment) ||
              (payment === "cash" && cashHasValue && cashReceivedNum < effectiveTotal) ||
              serviceMissingBarber;

            return (
              <>
                <div className="flex-1 overflow-y-auto">
                  <div className="grid md:grid-cols-[0.95fr_1.05fr] gap-0">
                    {/* LEFT — ticket summary + pre-charge editor */}
                    <div className="px-5 py-4 space-y-3 md:border-r border-border/50">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                          Items del ticket
                        </div>
                        <Button
                          size="sm"
                          variant={editMode ? "default" : "outline"}
                          onClick={() => { setEditMode((v) => !v); setEditingItemId(null); setAddingKind(null); }}
                          className={cn("h-7 text-[11px] gap-1", editMode && "bg-amber-500 text-background hover:bg-amber-500/90")}
                        >
                          <Pencil className="h-3 w-3" />
                          {editMode ? "Listo" : "Editar"}
                        </Button>
                      </div>

                      {svcItems.length > 0 && (
                        <EditableSection
                          title="Servicios"
                          icon={<Scissors className="h-3.5 w-3.5" />}
                          items={svcItems}
                          editMode={editMode}
                          editingItemId={editingItemId}
                          editQty={editQty}
                          editPrice={editPrice}
                          setEditQty={setEditQty}
                          setEditPrice={setEditPrice}
                          onBeginEdit={beginEditItem}
                          onCancelEdit={() => setEditingItemId(null)}
                          onSaveEdit={(id: string) => updateItem.mutate({ id, qty: Number(editQty) || 0, unit_price: Number(editPrice) || 0 })}
                          onDelete={(id: string) => deleteItem.mutate(id)}
                          busy={updateItem.isPending || deleteItem.isPending || setItemBarber.isPending}
                          barbers={barberOptions ?? []}
                          ticketBarberId={detail.barber_id}
                          onChangeItemBarber={(itemId, barberId) =>
                            setItemBarber.mutate({ itemId, barberId })
                          }
                        />
                      )}
                      {prodItems.length > 0 && (
                        <EditableSection
                          title="Productos"
                          icon={<ShoppingBag className="h-3.5 w-3.5" />}
                          items={prodItems}
                          editMode={editMode}
                          editingItemId={editingItemId}
                          editQty={editQty}
                          editPrice={editPrice}
                          setEditQty={setEditQty}
                          setEditPrice={setEditPrice}
                          onBeginEdit={beginEditItem}
                          onCancelEdit={() => setEditingItemId(null)}
                          onSaveEdit={(id: string) => updateItem.mutate({ id, qty: Number(editQty) || 0, unit_price: Number(editPrice) || 0 })}
                          onDelete={(id: string) => deleteItem.mutate(id)}
                          busy={updateItem.isPending || deleteItem.isPending || setItemBarber.isPending}
                          barbers={barberOptions ?? []}
                          ticketBarberId={null}
                          onChangeItemBarber={(itemId, barberId) =>
                            setItemBarber.mutate({ itemId, barberId })
                          }
                        />
                      )}
                      {svcItems.length === 0 && prodItems.length === 0 && (
                        <p className="text-sm text-muted-foreground italic">
                          Sin items en el ticket.
                        </p>
                      )}


                      {editMode && (
                        <QuickAddPanel
                          services={(services ?? []) as QuickService[]}
                          products={(products ?? []) as QuickProduct[]}
                          popularServiceIds={popularIds?.topServices ?? []}
                          popularProductIds={popularIds?.topProducts ?? []}
                          barbers={barberOptions ?? []}
                          recommenderId={pickRecommenderId}
                          onRecommenderChange={setPickRecommenderId}
                          busy={addItem.isPending}
                          onAddService={(id) =>
                            addItem.mutate({ ticketId: detail.id, kind: "service", refId: id })
                          }
                          onAddProduct={(id) =>
                            addItem.mutate({
                              ticketId: detail.id,
                              kind: "product",
                              refId: id,
                              recommendedBy:
                                pickRecommenderId === "__none__" ? null : pickRecommenderId,
                            })
                          }
                        />
                      )}
                    </div>

                    {/* RIGHT — payment */}
                    <div className="px-5 py-4 space-y-3.5">
                      {/* Compact totals card */}
                      <div className="rounded-xl border border-gold/30 bg-gradient-to-br from-gold/[0.08] to-transparent p-3.5">
                        <div className="space-y-1">
                          {discountAmount > 0 && (
                            <Row label="Subtotal" value={gross} muted />
                          )}
                          {discountAmount > 0 && (
                            <Row
                              label={`Descuento${detail.discount_type === "percent" ? ` (${Number(detail.discount_value)}%)` : ""}`}
                              value={-discountAmount}
                              muted
                            />
                          )}
                          <Row label="Base sin IVA" value={base} muted />
                          <Row
                            label={ivaActive ? "IVA 13% (removido)" : "IVA 13% (incluido)"}
                            value={ivaIncluded}
                            muted
                            strike={ivaActive}
                          />
                        </div>
                        <div className="mt-3 pt-3 border-t border-gold/20 flex items-baseline justify-between">
                          <span className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                            Total
                          </span>
                          <span className="font-display text-4xl md:text-5xl text-gold tabular-nums leading-none">
                            <AnimatedNumber
                              value={effectiveTotal}
                              format={(v) => formatCRC(Number(v))}
                            />
                          </span>
                        </div>
                        {mixedMode && (
                          <div className="mt-2 pt-2 border-t border-gold/10 flex items-baseline justify-between">
                            <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                              {splitsPaid ? "Completo" : splitsOver ? "Sobrepago" : "Pendiente"}
                            </span>
                            <span className={cn(
                              "font-display text-2xl tabular-nums leading-none",
                              splitsPaid ? "text-emerald-400" : splitsOver ? "text-destructive" : "text-amber-400",
                            )}>
                              {formatCRC(Math.abs(splitsRemaining))}
                            </span>
                          </div>
                        )}
                      </div>

                      <DiscountPanel
                        ticketId={detail.id}
                        currentAmount={discountAmount}
                        currentType={detail.discount_type}
                        currentValue={Number(detail.discount_value || 0)}
                        currentReason={detail.discount_reason}
                        currentAffectsCommission={detail.discount_affects_commission ?? true}
                        open={discountOpen}
                        setOpen={setDiscountOpen}
                        type={discountType} setType={setDiscountType}
                        value={discountValue} setValue={setDiscountValue}
                        reason={discountReason} setReason={setDiscountReason}
                        authorizedBy={discountAuthorizedBy} setAuthorizedBy={setDiscountAuthorizedBy}
                        affectsCommission={discountAffectsCommission} setAffectsCommission={setDiscountAffectsCommission}
                        admins={adminOptions ?? []}
                        isAdmin={isAdmin}
                        busy={applyDiscount.isPending || clearDiscount.isPending}
                        onApply={() => applyDiscount.mutate({ ticketId: detail.id })}
                        onClear={() => clearDiscount.mutate(detail.id)}
                      />


                      {/* Payment methods — compact grid */}
                      <div>
                        <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground mb-2">
                          Método de pago
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          <MethodCard
                            active={!mixedMode && payment === "cash"}
                            tone="emerald"
                            onClick={() => { setMixedMode(false); setPayment("cash"); }}
                            icon={<Banknote className="h-5 w-5" />}
                            label="Efectivo"
                          />
                          <MethodCard
                            active={!mixedMode && payment === "sinpe"}
                            tone="blue"
                            onClick={() => { setMixedMode(false); setPayment("sinpe"); }}
                            icon={<Smartphone className="h-5 w-5" />}
                            label="SINPE"
                          />
                          <MethodCard
                            active={!mixedMode && payment === "card"}
                            tone="gold"
                            onClick={() => { setMixedMode(false); setPayment("card"); setRemoveIva(false); }}
                            icon={<CreditCard className="h-5 w-5" />}
                            label="Tarjeta"
                          />
                          <MethodCard
                            active={!mixedMode && payment === "other"}
                            tone="gray"
                            onClick={() => { setMixedMode(false); setPayment("other"); }}
                            icon={<MoreHorizontal className="h-5 w-5" />}
                            label="Otro"
                          />
                          <MethodCard
                            active={mixedMode}
                            tone="purple"
                            onClick={() => {
                              setMixedMode(true);
                              setPayment(null);
                            }}
                            icon={<span className="font-display text-base leading-none">±</span>}
                            label="Pago mixto"
                            wide
                          />
                        </div>
                        <div className="mt-1.5 text-[10px] text-muted-foreground/70 tracking-wide hidden md:block">
                          Atajos: <kbd className="px-1 rounded bg-background/60 border border-border/60">1</kbd> Efectivo · <kbd className="px-1 rounded bg-background/60 border border-border/60">2</kbd> SINPE · <kbd className="px-1 rounded bg-background/60 border border-border/60">3</kbd> Tarjeta · <kbd className="px-1 rounded bg-background/60 border border-border/60">4</kbd> Otro · <kbd className="px-1 rounded bg-background/60 border border-border/60">M</kbd> Mixto · <kbd className="px-1 rounded bg-background/60 border border-border/60">Enter</kbd> Confirmar
                        </div>
                      </div>

                      {/* IVA toggle — only when cash/sinpe selected */}
                      {canRemoveIva && (
                        <label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/40 px-3 py-2 cursor-pointer hover:border-gold/40 transition">
                          <div className="text-xs">
                            <span className="font-medium">Cobrar sin IVA</span>
                            <span className="text-muted-foreground ml-1.5">· efectivo / SINPE</span>
                          </div>
                          <input
                            type="checkbox"
                            checked={removeIva}
                            onChange={(e) => setRemoveIva(e.target.checked)}
                            className="h-4 w-4 accent-gold"
                          />
                        </label>
                      )}

                      {/* Cash change input */}
                      {!mixedMode && payment === "cash" && (
                        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4 space-y-2">
                          <label className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                            Efectivo recibido
                          </label>
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            value={cashReceived}
                            onChange={(e) => setCashReceived(e.target.value)}
                            placeholder={formatCRC(effectiveTotal)}
                            className="h-14 text-2xl tabular-nums font-display"
                          />
                          <div className="flex items-baseline justify-between pt-1">
                            <span className="text-xs uppercase tracking-wider text-muted-foreground">
                              Vuelto
                            </span>
                            <span className={cn(
                              "font-display text-2xl tabular-nums",
                              cashShort ? "text-destructive" : "text-emerald-400",
                            )}>
                              {cashHasValue ? formatCRC(cashChange) : "—"}
                            </span>
                          </div>
                          {cashShort && (
                            <p className="text-xs text-destructive font-medium">Efectivo insuficiente</p>
                          )}
                        </div>
                      )}

                      {/* Mixed splits — progressive */}
                      {mixedMode && (
                        <div className={cn(
                          "rounded-lg border p-3 space-y-2.5 transition-all",
                          splitsPaid
                            ? "border-emerald-500/50 bg-emerald-500/[0.06] shadow-[0_0_30px_-10px_rgba(16,185,129,0.5)]"
                            : "border-violet-500/30 bg-violet-500/[0.04]",
                        )}>
                          {/* Progress header */}
                          <div className="grid grid-cols-3 gap-2 text-[10px] uppercase tracking-wider">
                            <div>
                              <div className="text-muted-foreground">Total</div>
                              <div className="text-sm font-display text-foreground tabular-nums normal-case tracking-normal">
                                {formatCRC(effectiveTotal)}
                              </div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">Pagado</div>
                              <div className="text-sm font-display text-emerald-400 tabular-nums normal-case tracking-normal">
                                {formatCRC(splitsSum)}
                              </div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">Pendiente</div>
                              <div className={cn(
                                "text-sm font-display tabular-nums normal-case tracking-normal",
                                splitsPaid ? "text-emerald-400" : splitsOver ? "text-destructive" : "text-amber-400",
                              )}>
                                {formatCRC(Math.max(0, splitsRemaining))}
                              </div>
                            </div>
                          </div>
                          <div className="h-1.5 rounded-full bg-background/60 overflow-hidden">
                            <div
                              className={cn(
                                "h-full transition-all duration-300",
                                splitsPaid
                                  ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                                  : splitsOver
                                  ? "bg-destructive"
                                  : "bg-gradient-to-r from-violet-500 to-amber-400",
                              )}
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>

                          {/* Each split row with auto-fill */}
                          <div className="space-y-1.5">
                            {SPLIT_METHODS.map((m) => {
                              const val = Number(splits[m.key] || 0);
                              const showFill = splitsRemaining > 0;
                              const isGc = m.key === "gift_card";
                              return (
                                <div key={m.key} className="flex items-center gap-2">
                                  <div className={cn("flex items-center gap-1.5 text-sm w-24 shrink-0", TONE_DOT[m.tone])}>
                                    {m.icon}
                                    <span className="text-foreground/90 font-medium">{m.label}</span>
                                  </div>
                                  {isGc && !gcAttached ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      onClick={() => setGiftCardDialogOpen(true)}
                                      className="h-12 flex-1 text-sm font-medium border-violet-500/40 text-violet-200 hover:bg-violet-500/10"
                                    >
                                      Validar código…
                                    </Button>
                                  ) : (
                                    <div className="relative flex-1">
                                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">₡</span>
                                      <Input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        value={splits[m.key]}
                                        onChange={(e) =>
                                          setSplits((s) => ({ ...s, [m.key]: e.target.value }))
                                        }
                                        readOnly={isGc}
                                        placeholder="0"
                                        className={cn(
                                          "h-12 pl-7 text-lg tabular-nums font-medium",
                                          val > 0 && "border-emerald-500/40",
                                          isGc && "bg-violet-500/5 border-violet-500/40 text-violet-100 cursor-not-allowed",
                                        )}
                                      />
                                    </div>
                                  )}
                                  {isGc ? (
                                    gcAttached ? (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        onClick={async () => {
                                          if (!detail) return;
                                          const { error } = await supabase
                                            .from("tickets")
                                            .update({ gift_card_id: null, gift_card_amount_applied: 0 })
                                            .eq("id", detail.id);
                                          if (error) {
                                            toast.error(error.message);
                                            return;
                                          }
                                          qc.invalidateQueries({ queryKey: ["reception-tickets"] });
                                        }}
                                        className="h-12 px-3 text-xs uppercase tracking-wider shrink-0 text-destructive border-destructive/40 hover:bg-destructive/10"
                                        title="Quitar gift card"
                                      >
                                        Quitar
                                      </Button>
                                    ) : (
                                      <div className="w-[78px] shrink-0" />
                                    )
                                  ) : (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      onClick={() => fillWith(m.key)}
                                      disabled={!showFill}
                                      className="h-12 px-3 text-xs uppercase tracking-wider shrink-0 font-semibold"
                                      title="Completar restante"
                                    >
                                      Restante
                                    </Button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between pt-0.5">
                            <button
                              type="button"
                              onClick={() => setSplits({ cash: "", sinpe: "", card: "", other: "", gift_card: "" })}
                              className="text-[11px] text-muted-foreground hover:text-foreground transition"
                            >
                              Limpiar montos
                            </button>
                            {splitsOver && (
                              <span className="text-[11px] text-destructive">
                                Sobrepago {formatCRC(Math.abs(splitsRemaining))}
                              </span>
                            )}
                            {splitsPaid && (
                              <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3 w-3" /> Pago completo
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Bottom CTA — green confirm */}
                <DialogFooter className="shrink-0 border-t border-border/50 bg-background/85 backdrop-blur px-5 py-3 flex-row gap-2 justify-between items-center">
                  <Button
                    variant="ghost"
                    onClick={() => setCancelOpen(true)}
                    className="h-12 px-4 text-destructive hover:text-destructive hover:bg-destructive/10 text-sm font-medium"
                  >
                    Cancelar ticket
                  </Button>
                  <Button
                    data-pos-confirm
                    onClick={() => close.mutate(detail.id)}
                    disabled={confirmDisabled}
                    className={cn(
                      "flex-1 sm:flex-none sm:min-w-[320px] md:min-w-[400px] h-14 px-7 text-base font-semibold rounded-xl text-background transition-all",
                      "bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300",
                      "shadow-[0_8px_30px_-8px_rgba(16,185,129,0.7)] hover:shadow-[0_10px_40px_-8px_rgba(16,185,129,0.85)]",
                      "disabled:opacity-40 disabled:shadow-none disabled:from-muted disabled:to-muted",
                    )}
                  >
                    Confirmar cobro · {formatCRC(effectiveTotal)}
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      <CancelTicketDialog
        ticketId={detail?.id ?? null}
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        onCancelled={() => {
          setDetailId(null);
          setPayment(null);
        }}
      />

      {detail && (
        <ApplyGiftCardDialog
          open={giftCardDialogOpen}
          onOpenChange={setGiftCardDialogOpen}
          ticketId={detail.id}
          ticketTotal={Math.max(
            0,
            Number(detail.total_amount ?? 0) - Number(detail.discount_amount ?? 0),
          )}
        />
      )}
    </section>
  );
}

function CountTile({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="rounded-lg border border-border bg-background/40 px-3 py-2 flex items-center justify-between">
      <div className="flex items-center gap-2 text-muted-foreground text-xs uppercase tracking-wider">
        {icon}
        {label}
      </div>
      <span className="font-display text-lg">{value}</span>
    </div>
  );
}

function Row({
  label,
  value,
  muted,
  strike,
  tone,
}: {
  label: string;
  value: number;
  muted?: boolean;
  strike?: boolean;
  tone?: "emerald" | "destructive";
}) {
  const toneCls =
    tone === "emerald"
      ? "text-emerald-500"
      : tone === "destructive"
      ? "text-destructive"
      : muted
      ? "text-muted-foreground"
      : "text-foreground";
  return (
    <div className={cn("flex items-baseline justify-between text-sm", toneCls)}>
      <span>{label}</span>
      <span className={cn("tabular-nums", strike && "line-through opacity-60")}>
        {formatCRC(value)}
      </span>
    </div>
  );
}

function SectionGroup({
  title,
  icon,
  items,
}: {
  title: string;
  icon: React.ReactNode;
  items: Array<{ id: string; label: string; qty: number; unit_price: number; line_total: number }>;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        <span className="text-gold/80">{icon}</span>
        {title}
      </div>
      <div className="rounded-xl border border-border/60 bg-card/40 overflow-hidden divide-y divide-border/40">
        {items.map((it) => (
          <div
            key={it.id}
            className="flex items-center justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium truncate">{it.label}</div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {it.qty} × {formatCRC(Number(it.unit_price ?? 0))}
              </div>
            </div>
            <span className="font-display text-base text-gold shrink-0 tabular-nums">
              {formatCRC(Number(it.line_total ?? 0))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MethodCard({
  active,
  onClick,
  icon,
  label,
  wide,
  tone = "gold",
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  wide?: boolean;
  tone?: MethodTone;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border px-2 py-4 min-h-[68px] transition-all duration-200 ease-out hover:scale-[1.03] active:scale-[0.97]",
        wide && "col-span-4 flex-row gap-2.5 py-3 min-h-[56px]",
        active
          ? cn("scale-[1.03]", TONE_ACTIVE[tone], tone === "purple" && "animate-pulse-ring")
          : TONE_IDLE[tone],
      )}
    >
      {/* Top indicator bar */}
      <span
        className={cn(
          "pointer-events-none absolute inset-x-2 top-0 h-[2px] rounded-b-full transition-opacity duration-200",
          active ? cn("opacity-100", TONE_BAR[tone]) : "opacity-0",
        )}
      />
      <span
        className={cn(
          "transition-transform duration-200 [&_svg]:h-[26px] [&_svg]:w-[26px]",
          active ? cn(TONE_DOT[tone], "scale-110") : "opacity-80 group-hover:scale-105",
        )}
      >
        {icon}
      </span>
      <span className={cn("text-[13px] font-semibold tracking-wide", active && "text-current")}>
        {label}
      </span>
    </button>
  );
}

function EditableSection({
  title, icon, items, editMode, editingItemId, editQty, editPrice,
  setEditQty, setEditPrice, onBeginEdit, onCancelEdit, onSaveEdit, onDelete, busy,
  barbers, ticketBarberId, onChangeItemBarber,
}: {
  title: string;
  icon: React.ReactNode;
  items: Array<{
    id: string;
    kind?: "service" | "product";
    label: string;
    qty: number;
    unit_price: number;
    line_total: number;
    commission_owner_barber_id?: string | null;
  }>;
  editMode: boolean;
  editingItemId: string | null;
  editQty: string;
  editPrice: string;
  setEditQty: (v: string) => void;
  setEditPrice: (v: string) => void;
  onBeginEdit: (it: { id: string; qty: number; unit_price: number }) => void;
  onCancelEdit: () => void;
  onSaveEdit: (id: string) => void;
  onDelete: (id: string) => void;
  busy: boolean;
  barbers?: Array<{ id: string; full_name: string }>;
  ticketBarberId?: string | null;
  onChangeItemBarber?: (itemId: string, barberId: string | null) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        <span className="text-gold/80">{icon}</span>
        {title}
      </div>
      <div className="rounded-xl border border-border/60 bg-card/40 overflow-hidden divide-y divide-border/40">
        {items.map((it) => {
          const isEditing = editingItemId === it.id;
          if (isEditing) {
            const qtyNum = Number(editQty) || 0;
            const priceNum = Number(editPrice) || 0;
            const invalid = qtyNum < 1 || priceNum < 0;
            return (
              <div key={it.id} className="px-3 py-2.5 space-y-2 bg-amber-400/[0.04]">
                <div className="text-xs font-medium truncate">{it.label}</div>
                <div className="grid grid-cols-[70px_1fr_auto_auto] gap-1.5 items-center">
                  <Input type="number" min={1} value={editQty}
                    onChange={(e) => setEditQty(e.target.value)}
                    className="h-8 text-xs tabular-nums" placeholder="Cant" />
                  <Input type="number" min={0} value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className="h-8 text-xs tabular-nums" placeholder="Precio" />
                  <Button size="icon" variant="ghost" className="h-8 w-8"
                    onClick={onCancelEdit} disabled={busy}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="icon" className="h-8 w-8 bg-emerald-500 text-background hover:bg-emerald-500/90"
                    disabled={invalid || busy}
                    onClick={() => onSaveEdit(it.id)}>
                    <Check className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {invalid && <p className="text-[10px] text-destructive">Cantidad ≥ 1, precio ≥ 0</p>}
              </div>
            );
          }
          const isService = it.kind === "service";
          const isProduct = it.kind === "product";
          const effectiveBarberId =
            it.commission_owner_barber_id ?? (isService ? ticketBarberId ?? null : null);
          const barberMissing = isService && !effectiveBarberId;
          const assignedBarberName = it.commission_owner_barber_id
            ? barbers?.find((b) => b.id === it.commission_owner_barber_id)?.full_name ?? null
            : null;
          return (
            <div key={it.id} className="px-4 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{it.label}</div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {it.qty} × {formatCRC(Number(it.unit_price ?? 0))}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="font-display text-base text-gold tabular-nums mr-1">
                    {formatCRC(Number(it.line_total ?? 0))}
                  </span>
                  {editMode && (
                    <>
                      <Button size="icon" variant="ghost" className="h-7 w-7"
                        onClick={() => onBeginEdit(it)} disabled={busy}>
                        <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7"
                        onClick={() => onDelete(it.id)} disabled={busy}>
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {(isService || isProduct) && barbers && onChangeItemBarber && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground shrink-0">
                    {isService ? "Barbero" : "Vendido por"}
                  </span>
                  <Select
                    value={effectiveBarberId ?? "__none__"}
                    onValueChange={(v) =>
                      onChangeItemBarber(it.id, v === "__none__" ? null : v)
                    }
                    disabled={busy}
                  >
                    <SelectTrigger
                      className={cn(
                        "h-7 text-xs flex-1",
                        barberMissing && "border-destructive text-destructive",
                      )}
                    >
                      <SelectValue placeholder={isService ? "Seleccionar barbero" : "Recepción / Sin comisión"} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">
                        {isService ? "— Sin asignar —" : "Recepción / Sin comisión"}
                      </SelectItem>
                      {barbers.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.full_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {isProduct && (
                <p className="text-[10px] text-muted-foreground">
                  {assignedBarberName
                    ? <>Comisión: <span className="text-emerald-400 font-medium">{assignedBarberName}</span></>
                    : <span className="text-muted-foreground/80">Sin comisión (venta de recepción)</span>}
                </p>
              )}
              {barberMissing && (
                <p className="text-[10px] text-destructive">
                  Asigna un barbero antes de cobrar.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =============================================================
// QuickAddPanel — POS-style quick add for services & products
// =============================================================

export type QuickService = {
  id: string;
  name: string;
  category: string;
  price_colones: number | null;
  duration_minutes: number | null;
};
export type QuickProduct = {
  id: string;
  name: string;
  brand: string | null;
  price_colones: number | null;
  price: number | null;
  stock_qty: number;
};

type QuickTab = "popular" | "cabello" | "barba" | "combo" | "cara" | "productos";

const TABS: Array<{ key: QuickTab; label: string; emoji: string }> = [
  { key: "popular", label: "Más usados", emoji: "⭐" },
  { key: "cabello", label: "Cabello", emoji: "💇" },
  { key: "barba", label: "Barba", emoji: "🧔" },
  { key: "combo", label: "Combo", emoji: "✨" },
  { key: "cara", label: "Cara", emoji: "🧖" },
  { key: "productos", label: "Productos", emoji: "🛍️" },
];

function QuickAddPanel({
  services,
  products,
  popularServiceIds,
  popularProductIds,
  barbers,
  recommenderId,
  onRecommenderChange,
  busy,
  onAddService,
  onAddProduct,
}: {
  services: QuickService[];
  products: QuickProduct[];
  popularServiceIds: string[];
  popularProductIds: string[];
  barbers: Array<{ id: string; full_name: string }>;
  recommenderId: string;
  onRecommenderChange: (v: string) => void;
  busy: boolean;
  onAddService: (id: string) => void;
  onAddProduct: (id: string) => void;
}) {
  const [tab, setTab] = useState<QuickTab>("popular");
  const [q, setQ] = useState("");

  const search = q.trim().toLowerCase();
  const matchesSearch = (s: string) => !search || s.toLowerCase().includes(search);

  const filteredServices = useMemo(() => {
    if (search) {
      // Search across all services regardless of tab.
      return services.filter((s) => matchesSearch(s.name));
    }
    if (tab === "popular") {
      const map = new Map(services.map((s) => [s.id, s] as const));
      const top = popularServiceIds.map((id) => map.get(id)).filter(Boolean) as QuickService[];
      return top;
    }
    if (tab === "productos") return [];
    return services.filter((s) => (s.category ?? "").toLowerCase() === tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, tab, search, popularServiceIds]);

  const filteredProducts = useMemo(() => {
    if (search) {
      return products.filter((p) => matchesSearch(p.name) || matchesSearch(p.brand ?? ""));
    }
    if (tab === "popular") {
      const map = new Map(products.map((p) => [p.id, p] as const));
      return popularProductIds.map((id) => map.get(id)).filter(Boolean) as QuickProduct[];
    }
    if (tab === "productos") return products;
    return [];
  }, [products, tab, search, popularProductIds]);

  const showRecommender = filteredProducts.length > 0;

  return (
    <div className="rounded-xl border border-amber-400/30 bg-amber-400/[0.04] p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] uppercase tracking-[0.18em] text-amber-300/90 font-semibold">
          ⚡ Agregar rápido
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar servicio o producto…"
          className="pl-8 h-10"
        />
      </div>

      {/* Category tabs */}
      <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-1">
        {TABS.map((tb) => {
          const active = tab === tb.key && !search;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => { setTab(tb.key); setQ(""); }}
              className={cn(
                "shrink-0 h-10 px-3 rounded-lg border text-xs font-medium transition-all whitespace-nowrap",
                active
                  ? "border-amber-400/70 bg-amber-400/15 text-amber-200 shadow-[0_0_18px_-6px_rgba(251,191,36,0.6)]"
                  : "border-border/60 bg-background/40 text-foreground/80 hover:border-amber-400/40 hover:text-amber-200",
              )}
            >
              <span className="mr-1">{tb.emoji}</span>
              {tb.label}
            </button>
          );
        })}
      </div>

      {/* Product recommender selector — only when productos are visible */}
      {showRecommender && (
        <div className="rounded-lg border border-gold/25 bg-gold/[0.04] p-2 space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Producto recomendado por
          </div>
          <Select value={recommenderId} onValueChange={onRecommenderChange}>
            <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Sin comisión a barbero</SelectItem>
              {barbers.map((b) => (
                <SelectItem key={b.id} value={b.id}>✂️ {b.full_name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Grid of touch-friendly buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {filteredServices.map((s) => (
          <button
            key={`svc-${s.id}`}
            type="button"
            disabled={busy}
            onClick={() => onAddService(s.id)}
            className={cn(
              "group relative min-h-[64px] rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] p-2.5 text-left transition-all",
              "hover:border-emerald-400/70 hover:bg-emerald-500/[0.10] hover:scale-[1.02] active:scale-[0.98]",
              "disabled:opacity-50 disabled:cursor-not-allowed",
            )}
          >
            <div className="flex items-start gap-1.5">
              <Scissors className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold leading-tight line-clamp-2">{s.name}</div>
                <div className="mt-1 flex items-center justify-between gap-1">
                  <span className="text-sm font-display text-gold tabular-nums">
                    {s.price_colones != null ? formatCRC(Number(s.price_colones)) : "—"}
                  </span>
                  {s.duration_minutes != null && (
                    <span className="text-[10px] text-muted-foreground inline-flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5" />
                      {s.duration_minutes}m
                    </span>
                  )}
                </div>
              </div>
            </div>
          </button>
        ))}

        {filteredProducts.map((p) => {
          const price = p.price_colones ?? p.price;
          const lowStock = p.stock_qty <= 3;
          const noStock = p.stock_qty <= 0;
          return (
            <button
              key={`prd-${p.id}`}
              type="button"
              disabled={busy || noStock}
              onClick={() => onAddProduct(p.id)}
              className={cn(
                "group relative min-h-[64px] rounded-xl border border-sky-500/30 bg-sky-500/[0.05] p-2.5 text-left transition-all",
                "hover:border-sky-400/70 hover:bg-sky-500/[0.10] hover:scale-[1.02] active:scale-[0.98]",
                "disabled:opacity-50 disabled:cursor-not-allowed",
              )}
            >
              <div className="flex items-start gap-1.5">
                <ShoppingBag className="h-3.5 w-3.5 text-sky-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold leading-tight line-clamp-2">
                    {p.name}
                    {p.brand ? <span className="text-muted-foreground font-normal"> · {p.brand}</span> : null}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <span className="text-sm font-display text-gold tabular-nums">
                      {price != null ? formatCRC(Number(price)) : "—"}
                    </span>
                    <span className={cn(
                      "text-[10px] tabular-nums",
                      noStock ? "text-destructive" : lowStock ? "text-amber-400" : "text-muted-foreground",
                    )}>
                      {noStock ? "Sin stock" : `${p.stock_qty} u.`}
                    </span>
                  </div>
                </div>
              </div>
            </button>
          );
        })}

        {filteredServices.length === 0 && filteredProducts.length === 0 && (
          <div className="col-span-full text-center text-xs text-muted-foreground italic py-4">
            {search ? "Sin resultados" : "Nada en esta categoría"}
          </div>
        )}
      </div>
    </div>
  );
}

// ============= Discount Panel =============
interface DiscountPanelProps {
  ticketId: string;
  currentAmount: number;
  currentType: "percent" | "fixed" | null;
  currentValue: number;
  currentReason: string | null;
  currentAffectsCommission: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  type: "percent" | "fixed";
  setType: (v: "percent" | "fixed") => void;
  value: string;
  setValue: (v: string) => void;
  reason: string;
  setReason: (v: string) => void;
  authorizedBy: string;
  setAuthorizedBy: (v: string) => void;
  affectsCommission: boolean;
  setAffectsCommission: (v: boolean) => void;
  admins: Array<{ id: string; full_name: string }>;
  isAdmin: boolean;
  busy: boolean;
  onApply: () => void;
  onClear: () => void;
}

function DiscountPanel(props: DiscountPanelProps) {
  const {
    currentAmount, currentType, currentValue, currentReason, currentAffectsCommission,
    open, setOpen, type, setType, value, setValue, reason, setReason,
    authorizedBy, setAuthorizedBy, affectsCommission, setAffectsCommission,
    admins, isAdmin, busy, onApply, onClear,
  } = props;

  if (currentAmount > 0) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/[0.06] p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10px] uppercase tracking-[0.16em] text-amber-300">
            Descuento aplicado
            {currentType === "percent" ? ` · ${currentValue}%` : ""}
            {!currentAffectsCommission ? " · no afecta comisión" : ""}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClear}
            disabled={busy}
            className="h-6 px-2 text-[11px] text-destructive hover:text-destructive hover:bg-destructive/10"
          >
            Quitar
          </Button>
        </div>
        {currentReason && (
          <div className="text-xs text-foreground/80 italic truncate" title={currentReason}>
            "{currentReason}"
          </div>
        )}
        <div className="text-sm font-display text-amber-300 tabular-nums">
          −{formatCRC(currentAmount)}
        </div>
      </div>
    );
  }

  if (!open) {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="w-full h-9 text-xs border-amber-500/30 hover:bg-amber-500/10 hover:border-amber-400/60"
      >
        + Aplicar descuento
      </Button>
    );
  }

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/[0.04] p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="text-[10px] uppercase tracking-[0.16em] text-amber-300">
          Aplicar descuento
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-[auto_1fr] gap-2">
        <Select value={type} onValueChange={(v) => setType(v as "percent" | "fixed")}>
          <SelectTrigger className="h-9 w-[110px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="percent">%</SelectItem>
            <SelectItem value="fixed">₡ fijo</SelectItem>
          </SelectContent>
        </Select>
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={type === "percent" ? "10" : "5000"}
          className="h-9 text-sm tabular-nums"
        />
      </div>

      <Input
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Razón (ej: cliente VIP, error precio)"
        maxLength={200}
        className="h-9 text-xs"
      />

      <Select value={authorizedBy} onValueChange={setAuthorizedBy}>
        <SelectTrigger className="h-9 text-xs">
          <SelectValue placeholder="Autorizado por (admin)" />
        </SelectTrigger>
        <SelectContent>
          {admins.map((a) => (
            <SelectItem key={a.id} value={a.id}>{a.full_name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {isAdmin && (
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={!affectsCommission}
            onChange={(e) => setAffectsCommission(!e.target.checked)}
            className="h-3.5 w-3.5 accent-amber-500"
          />
          No afecta comisión del barbero (negocio absorbe)
        </label>
      )}

      <Button
        onClick={onApply}
        disabled={busy}
        size="sm"
        className="w-full h-9 bg-amber-500 text-background hover:bg-amber-400"
      >
        Aplicar descuento
      </Button>
    </div>
  );
}
