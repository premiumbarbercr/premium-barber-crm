import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
} from "@/components/ui/command";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, type AppRole } from "@/lib/auth-context";
import { isRouteAllowed } from "@/lib/role-routes";
import {
  LayoutDashboard,
  Users,
  Wallet,
  CalendarDays,
  ClipboardCheck,
  BadgeDollarSign,
  ShieldCheck,
  Scissors,
  Package,
  Sparkles,
  ChartColumn,
  MessagesSquare,
  TrendingUp,
  Plus,
  Search,
  Send,
  CreditCard,
  Receipt,
  User as UserIcon,
  type LucideIcon,
} from "lucide-react";

type RouteEntry = { to: string; label: string; icon: LucideIcon; roles: AppRole[] };

const ROUTES: RouteEntry[] = [
  { to: "/admin-dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin"] },
  { to: "/reception", label: "Caja / Recepción", icon: Wallet, roles: ["admin", "receptionist"] },
  { to: "/agenda", label: "Agenda", icon: CalendarDays, roles: ["admin", "receptionist", "barber"] },
  { to: "/customers", label: "Clientes", icon: Users, roles: ["admin", "receptionist", "barber"] },
  { to: "/admin-closings", label: "Cierres", icon: ClipboardCheck, roles: ["admin"] },
  { to: "/admin-payroll", label: "Nómina barberos", icon: BadgeDollarSign, roles: ["admin"] },
  { to: "/staff", label: "Barberos", icon: ShieldCheck, roles: ["admin"] },
  { to: "/catalog/services", label: "Servicios", icon: Scissors, roles: ["admin"] },
  { to: "/admin-products", label: "Productos", icon: Package, roles: ["admin"] },
  { to: "/style-references", label: "Estilos", icon: Sparkles, roles: ["admin", "barber"] },
  { to: "/analysis", label: "Análisis", icon: ChartColumn, roles: ["admin", "barber"] },
  { to: "/comunicacion-interna", label: "Comunicación interna", icon: MessagesSquare, roles: ["admin", "receptionist", "barber"] },
  { to: "/pos-barber", label: "Atención (POS Barbero)", icon: Wallet, roles: ["admin", "barber"] },
  { to: "/my-performance", label: "Mi rendimiento", icon: TrendingUp, roles: ["admin", "barber"] },
  { to: "/profile", label: "Mi perfil", icon: UserIcon, roles: ["admin", "receptionist", "barber"] },
];

export function CommandPalette() {
  const { roles, hasAnyRole, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  // Global Ctrl/Cmd+K hotkey
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const isAdmin = hasAnyRole(["admin"]);
  const isReception = hasAnyRole(["receptionist"]);
  const isBarber = hasAnyRole(["barber"]);

  const q = query.trim();
  const enableSearch = open && q.length >= 2 && isAuthenticated;

  // Clients search (name/phone). RLS already restricts to staff.
  const { data: clients = [] } = useQuery({
    queryKey: ["cmdk_clients", q],
    enabled: enableSearch,
    queryFn: async () => {
      const { data } = await supabase
        .from("clients")
        .select("id, full_name, phone")
        .or(`full_name.ilike.%${q}%,phone.ilike.%${q}%`)
        .limit(6);
      return data ?? [];
    },
  });

  // Helper: fetch client names for a set of ids
  const fetchClientNames = async (ids: string[]) => {
    if (ids.length === 0) return new Map<string, string>();
    const { data } = await supabase.from("clients").select("id, full_name").in("id", ids);
    return new Map((data ?? []).map((c) => [c.id, c.full_name as string]));
  };

  // Tickets by client name / status
  const { data: tickets = [] } = useQuery({
    queryKey: ["cmdk_tickets", q],
    enabled: enableSearch,
    queryFn: async () => {
      const { data } = await supabase
        .from("tickets")
        .select("id, status, total_amount, client_id")
        .in("status", ["open", "ready_to_charge"])
        .order("created_at", { ascending: false })
        .limit(50);
      const rows = (data ?? []) as Array<{ id: string; status: string; total_amount: number; client_id: string }>;
      const names = await fetchClientNames(rows.map((r) => r.client_id));
      const lower = q.toLowerCase();
      return rows
        .map((r) => ({ ...r, client_name: names.get(r.client_id) ?? "" }))
        .filter((r) => r.status.toLowerCase().includes(lower) || r.client_name.toLowerCase().includes(lower))
        .slice(0, 6);
    },
  });

  // Appointments — search by client name (today + future)
  const { data: appointments = [] } = useQuery({
    queryKey: ["cmdk_appointments", q],
    enabled: enableSearch,
    queryFn: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data } = await supabase
        .from("appointments")
        .select("id, appointment_date, start_time, status, client_id")
        .gte("appointment_date", today)
        .neq("status", "cancelled")
        .order("appointment_date", { ascending: true })
        .limit(50);
      const rows = (data ?? []) as Array<{
        id: string;
        appointment_date: string;
        start_time: string;
        status: string;
        client_id: string;
      }>;
      const names = await fetchClientNames(rows.map((r) => r.client_id));
      const lower = q.toLowerCase();
      return rows
        .map((r) => ({ ...r, client_name: names.get(r.client_id) ?? "" }))
        .filter((r) => r.client_name.toLowerCase().includes(lower))
        .slice(0, 6);
    },
  });

  const visibleRoutes = useMemo(
    () => ROUTES.filter((r) => r.roles.some((role) => roles.includes(role)) && isRouteAllowed(r.to, roles)),
    [roles],
  );

  const go = (to: string, search?: Record<string, unknown>) => {
    setOpen(false);
    setQuery("");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    navigate({ to, search: search as any });
  };

  // Quick actions per role
  const quickActions: Array<{ id: string; label: string; icon: LucideIcon; run: () => void; hint?: string }> = [];
  if (isAdmin || isReception) {
    quickActions.push(
      { id: "qa_new_ticket", label: "Nuevo ticket", icon: Plus, run: () => go("/customers"), hint: "Elegir cliente" },
      { id: "qa_charge", label: "Cobrar (ir a Caja)", icon: CreditCard, run: () => go("/reception") },
      { id: "qa_new_appt", label: "Nueva cita", icon: CalendarDays, run: () => go("/agenda") },
    );
  }
  if (isBarber && !isAdmin) {
    quickActions.push(
      { id: "qa_attend", label: "Atender cliente", icon: Scissors, run: () => go("/pos-barber") },
      { id: "qa_send_caja", label: "Enviar a caja", icon: Send, run: () => go("/pos-barber"), hint: "Desde ticket activo" },
    );
  }
  quickActions.push({ id: "qa_find_client", label: "Buscar cliente", icon: Search, run: () => go("/customers") });

  if (!isAuthenticated) return null;

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput
        placeholder="Buscar clientes, tickets, citas o acciones…  (Ctrl+K)"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>Sin resultados.</CommandEmpty>

        <CommandGroup heading="Acciones rápidas">
          {quickActions.map((a) => {
            const Icon = a.icon;
            return (
              <CommandItem key={a.id} value={`accion ${a.label}`} onSelect={a.run}>
                <Icon className="text-gold" />
                <span>{a.label}</span>
                {a.hint && <CommandShortcut>{a.hint}</CommandShortcut>}
              </CommandItem>
            );
          })}
        </CommandGroup>

        {clients.length > 0 && (
          <CommandGroup heading="Clientes">
            {clients.map((c) => (
              <CommandItem
                key={`client_${c.id}`}
                value={`cliente ${c.full_name} ${c.phone ?? ""}`}
                onSelect={() => go("/customers/$clientId", { clientId: c.id } as never)}
              >
                <UserIcon />
                <div className="flex flex-col">
                  <span>{c.full_name}</span>
                  {c.phone && <span className="text-xs text-muted-foreground">{c.phone}</span>}
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {tickets.length > 0 && (
          <CommandGroup heading="Tickets activos">
            {tickets.map((t) => (
              <CommandItem
                key={`ticket_${t.id}`}
                value={`ticket ${t.client_name} ${t.status}`}
                onSelect={() => go(isAdmin || isReception ? "/reception" : "/pos-barber")}
              >
                <Receipt className="text-gold" />
                <div className="flex flex-col">
                  <span>{t.client_name || "Cliente"}</span>
                  <span className="text-xs text-muted-foreground">
                    {t.status === "ready_to_charge" ? "Listo para cobrar" : "Abierto"} · ₡{Math.round(Number(t.total_amount) || 0).toLocaleString("es-CR")}
                  </span>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {appointments.length > 0 && (
          <CommandGroup heading="Citas">
            {appointments.map((a) => (
              <CommandItem
                key={`appt_${a.id}`}
                value={`cita ${a.client_name}`}
                onSelect={() => go("/agenda")}
              >
                <CalendarDays />
                <div className="flex flex-col">
                  <span>{a.client_name || "Cliente"}</span>
                  <span className="text-xs text-muted-foreground">
                    {a.appointment_date} · {a.start_time?.slice(0, 5)}
                  </span>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Navegación">
          {visibleRoutes.map((r) => {
            const Icon = r.icon;
            return (
              <CommandItem
                key={r.to}
                value={`ir ${r.label}`}
                onSelect={() => go(r.to)}
              >
                <Icon />
                <span>{r.label}</span>
                <CommandShortcut>{r.to}</CommandShortcut>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
