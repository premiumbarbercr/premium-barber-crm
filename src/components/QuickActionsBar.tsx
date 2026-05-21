import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Wallet,
  CalendarDays,
  Users,
  UserPlus,
  ClipboardCheck,
  Scissors,
  TrendingUp,
  User,
  Clock,
  Receipt,
  Gift,
  type LucideIcon,
} from "lucide-react";
import { SellGiftCardDialog } from "@/components/SellGiftCardDialog";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCRC } from "@/lib/currency";
import { AppointmentDialog } from "@/components/AppointmentDialog";
import { QuickPickClientDialog } from "@/components/QuickPickClientDialog";

type Variant = "primary" | "secondary";
type ActionKind = "link" | "pay" | "ticket" | "appointment" | "gift_card";

type QuickAction = {
  id: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  to?: string;
  kind: ActionKind;
  variant?: Variant;
  badge?: number;
  hint?: string;
};

type ReadyTicket = {
  id: string;
  total: number;
  ready_at: string | null;
  client_name: string;
  barber_name: string;
  services_count: number;
  products_count: number;
};

/**
 * Context-aware quick actions. Action buttons trigger flows directly:
 * - Cobrar: 0 tickets → toast; 1 → open payment; >1 → picker dialog
 * - Nuevo ticket → QuickPickClientDialog
 * - Nueva cita → AppointmentDialog
 */
export function QuickActionsBar() {
  const { hasAnyRole } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;

  const isAdmin = hasAnyRole(["admin"]);
  const isReception = hasAnyRole(["receptionist"]);
  const isBarber = hasAnyRole(["barber"]) && !isAdmin && !isReception;

  const [ticketOpen, setTicketOpen] = useState(false);
  const [apptOpen, setApptOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [giftCardOpen, setGiftCardOpen] = useState(false);

  const showReadyBadge = isAdmin || isReception;
  const { data: readyTickets = [], refetch: refetchReady } = useQuery({
    queryKey: ["quickbar-ready-tickets"],
    enabled: showReadyBadge,
    refetchInterval: 15_000,
    queryFn: async (): Promise<ReadyTicket[]> => {
      const { data, error } = await supabase
        .from("tickets")
        .select("id, client_id, barber_id, total_amount, ready_at, appointment_time, ticket_items(id, kind)")
        .eq("status", "ready_to_charge")
        .order("ready_at", { ascending: true });
      if (error) throw error;
      const rows = data ?? [];
      if (rows.length === 0) return [];
      const clientIds = Array.from(new Set(rows.map((r) => r.client_id)));
      const barberIds = Array.from(
        new Set(rows.map((r) => r.barber_id).filter((x): x is string => !!x)),
      );
      const [c, b] = await Promise.all([
        supabase.from("clients").select("id, full_name").in("id", clientIds),
        barberIds.length
          ? supabase.from("barbers").select("id, full_name").in("id", barberIds)
          : Promise.resolve({ data: [] as Array<{ id: string; full_name: string }> }),
      ]);
      const cmap = new Map((c.data ?? []).map((r) => [r.id, r.full_name]));
      const bmap = new Map((b.data ?? []).map((r) => [r.id, r.full_name]));
      return rows.map((r) => {
        const items = (r as { ticket_items?: Array<{ kind: string }> }).ticket_items ?? [];
        return {
          id: r.id,
          total: Number(r.total_amount ?? 0),
          ready_at: r.ready_at as string | null,
          client_name: cmap.get(r.client_id) ?? "—",
          barber_name: r.barber_id ? (bmap.get(r.barber_id) ?? "—") : "—",
          services_count: items.filter((i) => i.kind === "service").length,
          products_count: items.filter((i) => i.kind === "product").length,
        };
      });
    },
  });
  const readyCount = readyTickets.length;

  const openPayment = (ticketId: string) => {
    console.log("[QuickAction] Opening payment modal for ticket:", ticketId);
    setPickerOpen(false);
    navigate({ to: "/reception", search: { ticket: ticketId } as never });
  };

  const handleCobrar = async () => {
    console.log("[QuickAction] Cobrar clicked");
    // Re-fetch fresh state so we don't act on stale cache
    const fresh = await refetchReady();
    const tickets = fresh.data ?? readyTickets;
    console.log("[QuickAction] Ready tickets found:", tickets.length);

    if (tickets.length === 0) {
      toast("No hay tickets pendientes de cobro", {
        action: {
          label: "Crear nuevo ticket",
          onClick: () => setTicketOpen(true),
        },
      });
      return;
    }
    if (tickets.length === 1) {
      openPayment(tickets[0].id);
      return;
    }
    setPickerOpen(true);
  };

  const actions = useMemo<QuickAction[]>(() => {
    if (isReception || isAdmin) {
      const base: QuickAction[] = [
        {
          id: "cobrar",
          label: readyCount > 0 ? `Cobrar (${readyCount})` : "Cobrar",
          shortLabel: "Cobrar",
          icon: Wallet,
          kind: "pay",
          variant: "primary",
          badge: readyCount,
          hint: readyCount > 0 ? "Tickets listos para cobro" : "Sin tickets pendientes",
        },
        {
          id: "nuevo-ticket",
          label: "Nuevo ticket",
          shortLabel: "Ticket",
          icon: UserPlus,
          kind: "ticket",
          variant: "primary",
          hint: "Selecciona o crea un cliente",
        },
        {
          id: "nueva-cita",
          label: "Nueva cita",
          shortLabel: "Cita",
          icon: CalendarDays,
          kind: "appointment",
          variant: "primary",
        },
        {
          id: "clientes",
          label: "Clientes",
          icon: Users,
          to: "/customers",
          kind: "link",
          variant: "secondary",
        },
        {
          id: "gift-card",
          label: "Vender gift card",
          shortLabel: "Gift card",
          icon: Gift,
          kind: "gift_card",
          variant: "secondary",
          hint: "Vender una gift card (cuenta como ingreso del día)",
        },
      ];

      if (isAdmin) {
        base.push({
          id: "cierres",
          label: "Cierres",
          icon: ClipboardCheck,
          to: "/admin-closings",
          kind: "link",
          variant: "secondary",
        });
      } else {
        base.push({
          id: "cierre-dia",
          label: "Cierre del día",
          shortLabel: "Cierre",
          icon: ClipboardCheck,
          to: "/reception",
          kind: "link",
          variant: "secondary",
        });
      }
      return base.slice(0, 5);
    }

    if (isBarber) {
      return [
        { id: "atender", label: "Atender cliente", shortLabel: "Atender", icon: Scissors, to: "/pos-barber", kind: "link", variant: "primary" },
        { id: "mi-agenda", label: "Mi agenda", shortLabel: "Agenda", icon: CalendarDays, to: "/agenda", kind: "link", variant: "primary" },
        { id: "clientes", label: "Clientes", icon: Users, to: "/customers", kind: "link", variant: "secondary" },
        { id: "mi-rendimiento", label: "Mi rendimiento", shortLabel: "Rendimiento", icon: TrendingUp, to: "/my-performance", kind: "link", variant: "secondary" },
      ];
    }

    return [];
  }, [isAdmin, isReception, isBarber, readyCount]);

  const isActive = (to?: string) => !!to && (path === to || path.startsWith(`${to}/`));

  if (actions.length === 0) return null;

  const renderSlot = (a: QuickAction, size: "md" | "lg") => (
    <ActionSlot
      key={a.id}
      action={a}
      active={isActive(a.to)}
      size={size}
      onCobrar={handleCobrar}
      onOpenTicketDialog={() => setTicketOpen(true)}
      onOpenAppointmentDialog={() => setApptOpen(true)}
      onOpenGiftCardDialog={() => setGiftCardOpen(true)}
    />
  );

  return (
    <>
      {/* Desktop top bar (lg+) */}
      <div className="hidden lg:block sticky top-0 z-20 -mx-4 md:-mx-8 px-4 md:px-8 mb-6 border-b border-border/60 bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="max-w-7xl mx-auto flex items-center gap-2 py-2.5">
          <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground pr-2">
            Acciones rápidas
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((a) => renderSlot(a, "md"))}
          </div>
        </div>
      </div>

      {/* Tablet bottom dock (md → lg) */}
      <div
        className="hidden md:flex lg:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-2rem)]"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center gap-2 rounded-2xl border border-gold/30 bg-sidebar/95 backdrop-blur px-2.5 py-2 shadow-[0_10px_40px_-10px_rgba(0,0,0,0.7)]">
          {actions.map((a) => renderSlot(a, "lg"))}
        </div>
      </div>

      {/* Spacer so dock doesn't cover content on tablet */}
      <div className="hidden md:block lg:hidden h-20" aria-hidden />

      {/* Ticket picker (only when >1 ready) */}
      <TicketPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        tickets={readyTickets}
        onPick={openPayment}
      />

      {/* Shared dialogs */}
      <QuickPickClientDialog open={ticketOpen} onOpenChange={setTicketOpen} />
      <AppointmentDialog
        open={apptOpen}
        onOpenChange={setApptOpen}
        defaultDate={new Date().toISOString().slice(0, 10)}
      />
      <SellGiftCardDialog open={giftCardOpen} onOpenChange={setGiftCardOpen} />
    </>
  );
}

function ActionSlot(props: {
  action: QuickAction;
  active: boolean;
  size: "md" | "lg";
  onCobrar: () => void;
  onOpenTicketDialog: () => void;
  onOpenAppointmentDialog: () => void;
  onOpenGiftCardDialog: () => void;
}) {
  const { action, active, size, onCobrar, onOpenTicketDialog, onOpenAppointmentDialog, onOpenGiftCardDialog } = props;

  if (action.kind === "link") {
    return (
      <Link
        to={action.to!}
        title={action.hint ?? action.label}
        className={buttonClasses(action, size, active)}
      >
        <ActionInner action={action} size={size} />
      </Link>
    );
  }

  const onClick =
    action.kind === "ticket"
      ? onOpenTicketDialog
      : action.kind === "appointment"
        ? onOpenAppointmentDialog
        : action.kind === "gift_card"
          ? onOpenGiftCardDialog
          : onCobrar;

  return (
    <button
      type="button"
      onClick={onClick}
      title={action.hint ?? action.label}
      className={buttonClasses(action, size, false)}
    >
      <ActionInner action={action} size={size} />
    </button>
  );
}

function TicketPickerDialog(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tickets: ReadyTicket[];
  onPick: (id: string) => void;
}) {
  const { open, onOpenChange, tickets, onPick } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0 overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 border-b border-border/60">
          <DialogTitle>Seleccionar ticket para cobrar</DialogTitle>
          <DialogDescription>
            {tickets.length} ticket{tickets.length === 1 ? "" : "s"} listo
            {tickets.length === 1 ? "" : "s"} para cobro
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto divide-y divide-border/60">
          {tickets.map((tk) => {
            const waitMin = tk.ready_at
              ? Math.max(0, Math.round((Date.now() - new Date(tk.ready_at).getTime()) / 60000))
              : 0;
            return (
              <div
                key={tk.id}
                className="px-5 py-3 flex items-start justify-between gap-3 hover:bg-accent/50 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <div className="text-sm font-medium truncate">{tk.client_name}</div>
                  </div>
                  <div className="mt-1 flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Scissors className="h-3 w-3" /> {tk.barber_name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-amber-500">
                      <Clock className="h-3 w-3" /> {waitMin}m
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Receipt className="h-3 w-3" />
                      {tk.services_count}s · {tk.products_count}p
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-gold">
                    {formatCRC(tk.total)}
                  </div>
                </div>
                <Button size="sm" onClick={() => onPick(tk.id)} className="shrink-0">
                  Cobrar
                </Button>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ActionInner({ action, size }: { action: QuickAction; size: "md" | "lg" }) {
  const Icon = action.icon;
  return (
    <>
      <Icon className={cn(size === "lg" ? "h-5 w-5" : "h-4 w-4", "shrink-0")} />
      <span className={size === "lg" ? "" : "hidden xl:inline"}>{action.label}</span>
      {size === "md" && (
        <span className="xl:hidden">{action.shortLabel ?? action.label}</span>
      )}
      {action.badge && action.badge > 0 ? (
        <span className="ml-1 inline-flex min-w-[20px] h-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-destructive-foreground">
          {action.badge > 99 ? "99+" : action.badge}
        </span>
      ) : null}
    </>
  );
}

function buttonClasses(action: QuickAction, size: "md" | "lg", active: boolean) {
  const isPrimary = action.variant !== "secondary";
  const sizeClasses =
    size === "lg"
      ? "min-h-14 px-4 text-sm gap-2"
      : "h-10 px-3.5 text-[13px] gap-2";
  return cn(
    "relative inline-flex items-center rounded-lg font-medium transition-all duration-150 select-none whitespace-nowrap",
    sizeClasses,
    isPrimary
      ? active
        ? "bg-gold text-background ring-1 ring-gold shadow-[0_0_24px_-6px_var(--gold)]"
        : "bg-gradient-to-r from-gold/95 to-gold text-background hover:from-gold hover:to-gold/90 shadow-[0_4px_14px_-4px_color-mix(in_oklab,var(--gold)_60%,transparent)]"
      : active
        ? "bg-sidebar-accent text-gold ring-1 ring-gold/40"
        : "bg-sidebar-accent/40 text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-gold ring-1 ring-border/60",
  );
}
