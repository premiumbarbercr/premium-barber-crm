import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useAuth, type AppRole } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { playSound } from "@/lib/sound";
import {
  LayoutDashboard,
  Users,
  Sparkles,
  Package,
  ShieldCheck,
  LogOut,
  Scissors,
  CalendarDays,
  Wallet,
  ClipboardCheck,
  BadgeDollarSign,
  MessagesSquare,
  ChartColumn,
  TrendingUp,
  PanelLeftClose,
  PanelLeftOpen,
  Gift,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { NotificationsBell } from "@/components/NotificationsBell";
import { QuickActionsBar } from "@/components/QuickActionsBar";
import { CommandPalette } from "@/components/CommandPalette";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: AppRole[]; // roles allowed to see this item
  badge?: number; // optional unread/notification count
  featured?: boolean; // visually prominent (primary action)
};

type NavSection = {
  id: string;
  label?: string; // undefined = no header (top section)
  items: NavItem[];
};

export function AppLayout() {
  const { profile, roles, hasAnyRole, signOut, user } = useAuth();
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();

  // Collapsible desktop/tablet sidebar — persisted in localStorage.
  const [collapsed, setCollapsed] = useState<boolean>(false);
  useEffect(() => {
    try {
      const v = localStorage.getItem("pb_sidebar_collapsed");
      if (v === "1") setCollapsed(true);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("pb_sidebar_collapsed", collapsed ? "1" : "0");
    } catch {}
  }, [collapsed]);

  // Total unread internal-comms count for the current user.
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ["internal_unread_count", user?.id],
    enabled: !!user?.id,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data: msgs, error } = await supabase
        .from("internal_messages")
        .select("id")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) return 0;
      const ids = (msgs ?? []).map((m) => m.id);
      if (ids.length === 0) return 0;
      const { data: reads } = await supabase
        .from("internal_message_reads")
        .select("message_id")
        .eq("user_id", user!.id)
        .in("message_id", ids);
      const readSet = new Set((reads ?? []).map((r) => r.message_id));
      return ids.filter((id) => !readSet.has(id)).length;
    },
  });

  // Role-specific sidebar configs. Single source of truth, ordered intentionally per role.
  const isAdmin = hasAnyRole(["admin"]);
  const isReceptionOnly = hasAnyRole(["receptionist"]) && !isAdmin && !hasAnyRole(["barber"]);
  const isBarberOnly = hasAnyRole(["barber"]) && !isAdmin && !hasAnyRole(["receptionist"]);

  // Unseen "ready_to_charge" tickets — only meaningful for reception/admin.
  const canSeeUnseen = isAdmin || hasAnyRole(["receptionist"]);
  const qc = useQueryClient();
  const prevUnseenRef = useRef<number>(0);
  const { data: unseenTicketsCount = 0 } = useQuery({
    queryKey: ["reception-unseen-tickets-count"],
    enabled: canSeeUnseen,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("tickets")
        .select("id", { count: "exact", head: true })
        .eq("status", "ready_to_charge")
        .is("seen_by_reception_at", null);
      if (error) {
        console.error("[sidebar] unseen tickets count error:", error);
        return 0;
      }
      return count ?? 0;
    },
  });

  // Toast + soft "ping" when unseen ticket count grows (new ticket sent),
  // unless we're already on /reception.
  useEffect(() => {
    if (!canSeeUnseen) return;
    const prev = prevUnseenRef.current;
    if (unseenTicketsCount > prev && location.pathname !== "/reception") {
      playSound("newTicket");
      toast.info(t("reception_newTicketToast"));
    }
    prevUnseenRef.current = unseenTicketsCount;
  }, [unseenTicketsCount, canSeeUnseen, location.pathname, t]);

  // Very soft notification chime when internal-comms unread count grows.
  const prevUnreadRef = useRef<number>(0);
  useEffect(() => {
    const prev = prevUnreadRef.current;
    if (unreadCount > prev && location.pathname !== "/comunicacion-interna") {
      playSound("internalComms");
    }
    prevUnreadRef.current = unreadCount;
  }, [unreadCount, location.pathname]);

  // When user lands on /reception, the queue panel will mark tickets seen; refresh badge then.
  useEffect(() => {
    if (canSeeUnseen && location.pathname === "/reception") {
      qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
    }
  }, [location.pathname, canSeeUnseen, qc]);

  // Strict, role-focused sidebars. All items are visible (no hidden "More" dropdown).
  // Admin uses grouped sections with labels; barber/reception use a single flat group.
  const adminSections: NavSection[] = [
    {
      id: "main",
      label: "Main",
      items: [
        { to: "/admin-dashboard", label: t("nav_dashboard"), icon: LayoutDashboard, roles: ["admin"] },
        { to: "/reception", label: "Caja / Recepción", icon: Wallet, roles: ["admin"], featured: true, badge: unseenTicketsCount },
        { to: "/gift-cards", label: "Gift Cards", icon: Gift, roles: ["admin"] },
        { to: "/agenda", label: "Agenda", icon: CalendarDays, roles: ["admin"] },
        { to: "/customers", label: "Clientes", icon: Users, roles: ["admin"] },
      ],
    },
    {
      id: "operacion",
      label: "Operación",
      items: [
        { to: "/admin-closings", label: "Cierres", icon: ClipboardCheck, roles: ["admin"] },
        { to: "/admin-payroll", label: "Nómina barberos", icon: BadgeDollarSign, roles: ["admin"] },
        { to: "/staff", label: "Barberos", icon: ShieldCheck, roles: ["admin"] },
      ],
    },
    {
      id: "catalogo",
      label: "Catálogo",
      items: [
        { to: "/catalog/services", label: "Servicios", icon: Scissors, roles: ["admin"] },
        { to: "/admin-products", label: "Productos", icon: Package, roles: ["admin"] },
        { to: "/style-references", label: "Estilos", icon: Sparkles, roles: ["admin"] },
      ],
    },
    {
      id: "inteligencia",
      label: "Inteligencia",
      items: [
        { to: "/analysis", label: "Análisis", icon: ChartColumn, roles: ["admin"] },
        { to: "/comunicacion-interna", label: "Comunicación interna", icon: MessagesSquare, roles: ["admin"], badge: unreadCount },
      ],
    },
  ];

  const barberSections: NavSection[] = [
    {
      id: "main",
      label: "Main",
      items: [
        { to: "/pos-barber", label: "Atención", icon: Wallet, roles: ["barber"], featured: true },
        { to: "/agenda", label: "Mi agenda", icon: CalendarDays, roles: ["barber"] },
        { to: "/customers", label: "Clientes", icon: Users, roles: ["barber"] },
      ],
    },
    {
      id: "inteligencia",
      label: "Inteligencia",
      items: [
        { to: "/analysis", label: "Análisis", icon: ChartColumn, roles: ["barber"] },
        { to: "/style-references", label: "Estilos", icon: Sparkles, roles: ["barber"] },
        { to: "/my-performance", label: "Mi rendimiento", icon: TrendingUp, roles: ["barber"] },
        { to: "/comunicacion-interna", label: "Comunicación interna", icon: MessagesSquare, roles: ["barber"], badge: unreadCount },
      ],
    },
  ];

  const receptionSections: NavSection[] = [
    {
      id: "main",
      label: "Main",
      items: [
        { to: "/reception", label: "Caja / Recepción", icon: Wallet, roles: ["receptionist"], featured: true, badge: unseenTicketsCount },
        { to: "/gift-cards", label: "Gift Cards", icon: Gift, roles: ["receptionist"] },
        { to: "/agenda", label: "Agenda", icon: CalendarDays, roles: ["receptionist"] },
        { to: "/customers", label: "Clientes", icon: Users, roles: ["receptionist"] },
      ],
    },
    {
      id: "inteligencia",
      label: "Inteligencia",
      items: [
        { to: "/comunicacion-interna", label: "Comunicación interna", icon: MessagesSquare, roles: ["receptionist"], badge: unreadCount },
      ],
    },
  ];

  const sections: NavSection[] = isAdmin
    ? adminSections
    : isBarberOnly
      ? barberSections
      : isReceptionOnly
        ? receptionSections
        : barberSections;

  // Filter items by current user's roles, drop empty sections.
  const visibleSections = sections
    .map((s) => ({ ...s, items: s.items.filter((i) => hasAnyRole(i.roles)) }))
    .filter((s) => s.items.length > 0);

  // Flat list for the tablet/mobile bottom tab bar.
  // Per UX brief: limit to 5 core tabs (Dashboard · Agenda · POS · Clients · Gift Cards).
  // We pick the 5 most-used items per role, with POS (featured) always present and centered.
  const allItems = visibleSections.flatMap((s) => s.items);
  const tabPriority = ["/reception", "/pos-barber", "/agenda", "/gift-cards", "/customers", "/admin-dashboard", "/my-agenda"];
  const ranked = [...allItems].sort((a, b) => {
    const ai = tabPriority.indexOf(a.to);
    const bi = tabPriority.indexOf(b.to);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  const flatItems = ranked.slice(0, 5);

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: "/login" });
  };

  const primaryRole = roles[0] ?? "staff";
  const roleLabel =
    primaryRole === "admin"
      ? t("staff_role_admin")
      : primaryRole === "barber"
        ? t("staff_role_barber")
        : primaryRole === "receptionist"
          ? t("staff_role_receptionist")
          : primaryRole;

  const isActive = (to: string) => location.pathname === to || location.pathname.startsWith(`${to}/`);

  return (
    <div className="flex min-h-screen bg-background">
      <CommandPalette />
      <aside
        className={cn(
          "hidden xl:flex flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200",
          collapsed ? "w-16" : "w-[220px]",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-2.5 border-b border-sidebar-border py-3.5",
            collapsed ? "px-3 justify-center" : "px-4",
          )}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-gold/10 ring-1 ring-gold/40 shrink-0">
            <Scissors className="h-4 w-4 text-gold" />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="font-display text-sm leading-tight text-sidebar-foreground truncate">Premium Barber</div>
              <div className="text-[9px] uppercase tracking-[0.2em] text-gold">& Atelier</div>
            </div>
          )}
        </div>

        <nav className="flex-1 px-2.5 py-3 overflow-y-auto">
          {visibleSections.map((section, idx) => (
            <div key={section.id} className={cn(idx > 0 && "mt-3 pt-3 border-t border-sidebar-border/60")}>
              {section.label && !collapsed && (
                <div className="px-2 pb-1.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-sidebar-foreground/35">
                  {section.label}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const active = isActive(item.to);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-md text-[13px] min-h-9 transition-all duration-150",
                        collapsed ? "px-2 justify-center py-2" : "px-2.5 py-2",
                        "hover:translate-x-[2px] hover:ring-1 hover:ring-gold/30",
                        item.featured && !active
                          ? "bg-gradient-to-r from-gold/15 to-gold/[0.04] text-gold ring-1 ring-gold/40 hover:from-gold/25 hover:to-gold/10 font-medium shadow-[0_0_18px_-8px_var(--gold)]"
                          : item.featured && active
                            ? "bg-gold text-sidebar font-semibold ring-1 ring-gold shadow-[0_0_24px_-6px_var(--gold)]"
                            : active
                              ? "bg-sidebar-accent text-gold font-medium shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--gold)_35%,transparent)] [text-shadow:0_0_12px_color-mix(in_oklab,var(--gold)_55%,transparent)]"
                              : "text-sidebar-foreground/65 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                      )}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                      {item.badge && item.badge > 0 ? (
                        <span
                          className={cn(
                            "inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-destructive-foreground",
                            collapsed && "absolute top-1 right-1",
                          )}
                        >
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-sidebar-border p-3 space-y-3">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-center text-sidebar-foreground/70"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expandir menú" : "Colapsar menú"}
          >
            {collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
          </Button>
          {!collapsed && (
            <>
              <div className="flex items-center justify-between gap-2">
                <Link to="/profile" search={{ user: undefined }} className="min-w-0 group">
                  <div className="text-sm font-medium text-sidebar-foreground truncate group-hover:text-gold">
                    {profile?.full_name ?? "Staff"}
                  </div>
                  <div className="text-xs uppercase tracking-wider text-gold">{roleLabel}</div>
                </Link>
                <div className="flex items-center gap-1">
                  <NotificationsBell />
                  <LanguageSwitcher />
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-sidebar-foreground/70"
                onClick={handleSignOut}
              >
                <LogOut className="h-4 w-4 mr-2" /> {t("signOut")}
              </Button>
            </>
          )}
          {collapsed && (
            <Button
              variant="ghost"
              size="icon"
              className="w-full text-sidebar-foreground/70"
              onClick={handleSignOut}
              aria-label={t("signOut")}
            >
              <LogOut className="h-5 w-5" />
            </Button>
          )}
        </div>
      </aside>

      {/* Tablet/mobile top bar — visible up through iPad landscape (<xl) */}
      <div className="xl:hidden fixed top-0 inset-x-0 z-30 flex items-center justify-between border-b border-border bg-sidebar/95 backdrop-blur px-4 h-14">
        <Link to="/profile" search={{ user: undefined }} className="flex items-center gap-2 min-w-0 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-gold/10 ring-1 ring-gold/40 shrink-0">
            <Scissors className="h-4 w-4 text-gold" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[13px] font-medium truncate group-hover:text-gold">
              {profile?.full_name ?? "Staff"}
            </div>
            <div className="text-[9px] uppercase tracking-[0.2em] text-gold">{roleLabel}</div>
          </div>
        </Link>
        <div className="flex items-center gap-1">
          <NotificationsBell />
          <LanguageSwitcher />
          <Button variant="ghost" size="icon" className="h-11 w-11" onClick={handleSignOut} aria-label={t("signOut")}>
            <LogOut className="h-5 w-5" />
          </Button>
        </div>
      </div>

      <main className="flex-1 min-w-0 pt-14 xl:pt-0">
        <div className="p-4 md:p-6 xl:p-8 max-w-7xl mx-auto pb-24 xl:pb-8">
          <QuickActionsBar />
          <Outlet />
        </div>

        {/* Tablet/mobile bottom tab bar — iPad-optimized */}
        <nav
          className={cn(
            "xl:hidden fixed bottom-0 inset-x-0 z-30 grid border-t border-border bg-sidebar/95 backdrop-blur",
            "h-[68px] pb-[env(safe-area-inset-bottom)]",
          )}
          style={{ gridTemplateColumns: `repeat(${flatItems.length || 1}, minmax(0, 1fr))` }}
        >
          {flatItems.map((item) => {
            const active = isActive(item.to);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-0.5 text-[11px] px-1 transition-colors",
                  "active:bg-sidebar-accent/70 select-none",
                  item.featured && active
                    ? "text-gold"
                    : active
                      ? "text-gold"
                      : "text-sidebar-foreground/65 hover:text-sidebar-foreground",
                )}
              >
                {/* Active indicator pill on top */}
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 h-[3px] w-10 rounded-b-full bg-gold shadow-[0_0_12px_var(--gold)]" />
                )}
                {item.featured ? (
                  <span
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-xl mb-0.5 transition-all",
                      active
                        ? "bg-gold text-sidebar ring-2 ring-gold/40 shadow-[0_0_24px_-4px_var(--gold)]"
                        : "bg-gold/15 text-gold ring-1 ring-gold/40",
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                ) : (
                  <Icon className="h-6 w-6 mb-0.5" />
                )}
                <span className="truncate max-w-full font-medium leading-tight">{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span className="absolute top-1.5 right-[20%] inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground ring-2 ring-sidebar">
                    {item.badge > 9 ? "9+" : item.badge}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </main>
    </div>
  );
}
