import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import {
  Plus, KeyRound, MoreHorizontal, Trash2, EyeOff, AlertTriangle, UserCheck, UserX,
  Users, Scissors, Wallet, CalendarCheck, Search, Settings2, ChevronDown,
  TrendingUp, BadgeCheck, Coffee, Plane, Activity, History,
} from "lucide-react";
import { toast } from "sonner";
import { AnchorSettingsCard } from "@/components/AnchorSettingsCard";
import { formatCRC } from "@/lib/currency";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/staff")({
  component: StaffManagement,
});

type RoleKey = "admin" | "barber" | "receptionist";
type StaffStatus = "active" | "busy" | "off" | "vacation" | "break";

const ROLE_META: Record<RoleKey, { label: string; dot: string; bg: string; ring: string; text: string }> = {
  admin: { label: "Administrador", dot: "bg-amber-400", bg: "bg-amber-400/10", ring: "ring-amber-400/30", text: "text-amber-300" },
  receptionist: { label: "Recepción", dot: "bg-sky-400", bg: "bg-sky-400/10", ring: "ring-sky-400/30", text: "text-sky-300" },
  barber: { label: "Barbero", dot: "bg-emerald-400", bg: "bg-emerald-400/10", ring: "ring-emerald-400/30", text: "text-emerald-300" },
};

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((n) => n[0]?.toUpperCase() ?? "").join("");
}

function StaffManagement() {
  const { user: currentUser } = useAuth();
  const t = useT();
  const qc = useQueryClient();

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | RoleKey>("all");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [pwTarget, setPwTarget] = useState<{ id: string; name: string } | null>(null);
  const [newPw, setNewPw] = useState("");
  const [forceChange, setForceChange] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; mode: "soft" | "hard" } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { data: staff, isLoading } = useQuery({
    queryKey: ["staff"],
    queryFn: async () => {
      const [{ data: barbers }, { data: roleRows }] = await Promise.all([
        supabase.from("barbers").select("*").is("deleted_at", null).order("created_at", { ascending: false }),
        supabase.from("user_roles").select("user_id, role"),
      ]);
      const rolesByUser = new Map<string, string[]>();
      (roleRows ?? []).forEach((r) => {
        const arr = rolesByUser.get(r.user_id) ?? [];
        arr.push(r.role);
        rolesByUser.set(r.user_id, arr);
      });
      return (barbers ?? []).map((b) => ({ ...b, roles: rolesByUser.get(b.id) ?? [] }));
    },
  });

  // Today's performance per barber (from closed_sales)
  const today = new Date();
  const todayISO = today.toISOString().slice(0, 10);
  const { data: todayMetrics } = useQuery({
    queryKey: ["staff-today-metrics", todayISO],
    queryFn: async () => {
      const start = `${todayISO}T00:00:00`;
      const { data } = await supabase
        .from("closed_sales")
        .select("barber_id,total_amount,service_total,product_total,total_commission")
        .gte("closed_at", start);
      const map = new Map<string, { sales: number; commission: number; tickets: number; service: number; product: number }>();
      (data ?? []).forEach((r) => {
        if (!r.barber_id) return;
        const cur = map.get(r.barber_id) ?? { sales: 0, commission: 0, tickets: 0, service: 0, product: 0 };
        cur.sales += Number(r.total_amount) || 0;
        cur.commission += Number(r.total_commission) || 0;
        cur.service += Number(r.service_total) || 0;
        cur.product += Number(r.product_total) || 0;
        cur.tickets += 1;
        map.set(r.barber_id, cur);
      });
      return map;
    },
  });

  // Today's appointments per barber for "trabajando hoy"
  const { data: todayAppts } = useQuery({
    queryKey: ["staff-today-appts", todayISO],
    queryFn: async () => {
      const { data } = await supabase
        .from("appointments")
        .select("barber_id,status")
        .eq("appointment_date", todayISO);
      const map = new Map<string, { total: number; inService: number }>();
      (data ?? []).forEach((a) => {
        const cur = map.get(a.barber_id) ?? { total: 0, inService: 0 };
        cur.total += 1;
        if (a.status === "in_service") cur.inService += 1;
        map.set(a.barber_id, cur);
      });
      return map;
    },
  });

  const createStaff = useMutation({
    mutationFn: async (form: { email: string; password: string; full_name: string; role: string }) => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const res = await fetch("/api/admin/create-staff", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error((await res.text()) || t("staff_failed"));
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      setOpen(false);
      toast.success(t("staff_created"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  const toggleActive = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.from("barbers").update({ is_active: active }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["staff"] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  const changeRole = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: RoleKey }) => {
      const { error: delErr } = await supabase.from("user_roles").delete().eq("user_id", userId);
      if (delErr) throw delErr;
      const { error: insErr } = await supabase.from("user_roles").insert({ user_id: userId, role });
      if (insErr) throw insErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success(t("staff_roleUpdated"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  const updateCommission = useMutation({
    mutationFn: async ({ id, rate }: { id: string; rate: number }) => {
      const { error } = await supabase.from("barbers").update({ service_commission_rate: rate }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success(t("staff_biweeklySaved"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  const resetPassword = useMutation({
    mutationFn: async (vars: { user_id: string; password: string; force_change: boolean }) => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const res = await fetch("/api/admin/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(vars),
      });
      if (!res.ok) throw new Error((await res.text()) || t("staff_failed"));
      return res.json();
    },
    onSuccess: () => {
      toast.success(t("staff_passwordResetSuccess"));
      setPwTarget(null); setNewPw(""); setForceChange(true);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  const deleteStaff = useMutation({
    mutationFn: async ({ user_id, mode }: { user_id: string; mode: "soft" | "hard" }) => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const res = await fetch("/api/admin/delete-staff", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ user_id, mode }),
      });
      if (!res.ok) {
        const txt = await res.text();
        if (res.status === 409 || txt === "HAS_HISTORY") throw new Error(t("staff_hardDeleteBlocked"));
        throw new Error(txt || t("staff_failed"));
      }
      return res.json() as Promise<{ ok: true; mode: "soft" | "hard" }>;
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success(data.mode === "hard" ? t("staff_deleted") : t("staff_softDeleted"));
      setDeleteTarget(null);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("staff_failed")),
  });

  // Derived
  const filtered = useMemo(() => {
    return (staff ?? []).filter((s) => {
      const role = (s.roles[0] as RoleKey | undefined) ?? "barber";
      if (roleFilter !== "all" && role !== roleFilter) return false;
      if (search && !`${s.full_name} ${s.email}`.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [staff, roleFilter, search]);

  const kpis = useMemo(() => {
    const list = staff ?? [];
    const activeStaff = list.filter((s) => s.is_active).length;
    const activeBarbers = list.filter((s) => s.is_active && (s.roles[0] ?? "barber") === "barber").length;
    let commission = 0;
    todayMetrics?.forEach((v) => { commission += v.commission; });
    const workingToday = new Set<string>();
    todayAppts?.forEach((_v, k) => workingToday.add(k));
    return { activeStaff, activeBarbers, commission, working: workingToday.size };
  }, [staff, todayMetrics, todayAppts]);

  const profileStaff = useMemo(
    () => (staff ?? []).find((s) => s.id === profileId) ?? null,
    [staff, profileId],
  );

  function statusFor(s: { is_active: boolean; id: string }): StaffStatus {
    if (!s.is_active) return "off";
    const m = todayAppts?.get(s.id);
    if (m && m.inService > 0) return "busy";
    return "active";
  }

  const STATUS_META: Record<StaffStatus, { label: string; dot: string; ring: string; text: string }> = {
    active: { label: "Activo", dot: "bg-emerald-400", ring: "ring-emerald-400/30", text: "text-emerald-300" },
    busy: { label: "Ocupado", dot: "bg-orange-400", ring: "ring-orange-400/30", text: "text-orange-300" },
    off: { label: "Ausente", dot: "bg-rose-400", ring: "ring-rose-400/30", text: "text-rose-300" },
    break: { label: "Descanso", dot: "bg-indigo-300", ring: "ring-indigo-300/30", text: "text-indigo-200" },
    vacation: { label: "Vacaciones", dot: "bg-cyan-300", ring: "ring-cyan-300/30", text: "text-cyan-200" },
  };

  return (
    <div>
      <PageHeader
        title={"✂️ Equipo & rendimiento"}
        subtitle={"Gestión profesional del personal, roles, comisiones y desempeño en tiempo real."}
        actions={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="bg-gold text-background hover:bg-gold/90 shadow-[0_0_24px_-6px_hsl(var(--gold)/0.6)]">
                <Plus className="h-4 w-4 mr-2" />{t("staff_invite")}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("staff_newAccount")}</DialogTitle>
                <DialogDescription>{t("staff_newAccountDesc")}</DialogDescription>
              </DialogHeader>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  createStaff.mutate({
                    email: String(fd.get("email")),
                    password: String(fd.get("password")),
                    full_name: String(fd.get("full_name")),
                    role: String(fd.get("role")),
                  });
                }}
                className="space-y-4"
              >
                <div className="space-y-2"><Label htmlFor="full_name">{t("staff_fullName")}</Label><Input id="full_name" name="full_name" required /></div>
                <div className="space-y-2"><Label htmlFor="email">{t("staff_email")}</Label><Input id="email" name="email" type="email" required /></div>
                <div className="space-y-2">
                  <Label htmlFor="password">{t("staff_tempPassword")}</Label>
                  <Input id="password" name="password" type="text" required minLength={8} />
                  <p className="text-xs text-muted-foreground">{t("staff_passwordHint")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role">{t("staff_role")}</Label>
                  <Select name="role" defaultValue="barber">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">{t("staff_role_admin")}</SelectItem>
                      <SelectItem value="barber">{t("staff_role_barber")}</SelectItem>
                      <SelectItem value="receptionist">{t("staff_role_receptionist")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={createStaff.isPending}>
                    {createStaff.isPending ? t("staff_creating") : t("staff_create")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <KpiTile icon={<Users className="h-4 w-4" />} label="Staff activo" value={String(kpis.activeStaff)} tone="gold" />
        <KpiTile icon={<Scissors className="h-4 w-4" />} label="Barberos activos" value={String(kpis.activeBarbers)} tone="emerald" />
        <KpiTile icon={<Wallet className="h-4 w-4" />} label="Comisión hoy" value={formatCRC(kpis.commission)} tone="gold" />
        <KpiTile icon={<CalendarCheck className="h-4 w-4" />} label="Trabajando hoy" value={String(kpis.working)} tone="sky" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center gap-2 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por nombre o email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 bg-card/60"
          />
        </div>
        <div className="flex items-center gap-2">
          {(["all", "admin", "barber", "receptionist"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRoleFilter(r)}
              className={cn(
                "px-3 py-1.5 rounded-full text-xs ring-1 transition-all",
                roleFilter === r
                  ? "bg-gold/15 text-gold ring-gold/40"
                  : "bg-card/60 text-muted-foreground ring-border hover:text-foreground",
              )}
            >
              {r === "all" ? "Todos" : ROLE_META[r as RoleKey].label}
            </button>
          ))}
        </div>
      </div>

      {/* Staff grid */}
      {isLoading ? (
        <div className="text-sm text-muted-foreground">{t("loading")}</div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((s) => {
            const isSelf = s.id === currentUser?.id;
            const role = (s.roles[0] as RoleKey | undefined) ?? "barber";
            const roleMeta = ROLE_META[role];
            const status = statusFor(s);
            const sm = STATUS_META[status];
            const m = todayMetrics?.get(s.id);
            const a = todayAppts?.get(s.id);
            const avgTicket = m && m.tickets > 0 ? m.sales / m.tickets : 0;
            const commissionPct = Math.round(Number(s.service_commission_rate) * 100);

            return (
              <Card
                key={s.id}
                className="group relative p-5 bg-card/80 border-border hover:border-gold/40 transition-all duration-300 hover:shadow-[0_8px_40px_-12px_hsl(var(--gold)/0.35)] hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                onClick={() => setProfileId(s.id)}
              >
                {/* glow accent */}
                <div className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity bg-gradient-to-br from-gold/5 via-transparent to-transparent" />

                <div className="flex items-start gap-3 relative">
                  <div className="relative shrink-0">
                    <Avatar className="h-14 w-14 ring-2 ring-gold/20">
                      {s.avatar_url ? <AvatarImage src={s.avatar_url} alt={s.full_name} /> : null}
                      <AvatarFallback className="bg-gradient-to-br from-gold/30 to-gold/5 text-gold font-display">
                        {initials(s.full_name)}
                      </AvatarFallback>
                    </Avatar>
                    <span
                      className={cn(
                        "absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full ring-2 ring-card",
                        sm.dot,
                      )}
                      title={sm.label}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="font-display text-base text-foreground truncate">{s.full_name}</div>
                      {isSelf && <Badge variant="secondary" className="text-[10px]">{t("you")}</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">{s.email}</div>

                    <div className="mt-2 flex items-center gap-2 flex-wrap">
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] ring-1", roleMeta.bg, roleMeta.ring, roleMeta.text)}>
                        <span className={cn("h-1.5 w-1.5 rounded-full", roleMeta.dot)} />
                        {roleMeta.label}
                      </span>
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] ring-1 bg-background/40", sm.ring, sm.text)}>
                        <span className={cn("h-1.5 w-1.5 rounded-full", sm.dot)} />
                        {sm.label}
                      </span>
                      {role === "barber" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-gold/15 text-gold ring-1 ring-gold/40 px-2 py-0.5 text-[10px] font-medium">
                          <BadgeCheck className="h-3 w-3" />
                          {commissionPct}% comisión
                        </span>
                      )}
                    </div>
                  </div>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                      <Button size="icon" variant="ghost" className="h-8 w-8">
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenuLabel className="truncate">{s.full_name}</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem asChild>
                        <Link to="/profile" search={{ user: s.id }}>Editar perfil</Link>
                      </DropdownMenuItem>
                      {!isSelf && (
                        <DropdownMenuItem onSelect={() => { setPwTarget({ id: s.id, name: s.full_name }); setNewPw(""); setForceChange(true); }}>
                          <KeyRound className="h-4 w-4 mr-2" />{t("staff_resetPassword")}
                        </DropdownMenuItem>
                      )}
                      {!isSelf && (
                        <DropdownMenuItem onSelect={() => toggleActive.mutate({ id: s.id, active: !s.is_active })}>
                          {s.is_active ? <><UserX className="h-4 w-4 mr-2" />{t("staff_deactivate")}</> : <><UserCheck className="h-4 w-4 mr-2" />{t("staff_activate")}</>}
                        </DropdownMenuItem>
                      )}
                      {!isSelf && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => setDeleteTarget({ id: s.id, name: s.full_name, mode: "soft" })}>
                            <EyeOff className="h-4 w-4 mr-2" />{t("staff_softDelete")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setDeleteTarget({ id: s.id, name: s.full_name, mode: "hard" })} className="text-destructive focus:text-destructive">
                            <Trash2 className="h-4 w-4 mr-2" />{t("staff_hardDelete")}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {/* Today metrics */}
                <div className="mt-4 grid grid-cols-4 gap-2 relative">
                  <Metric label="Servicios" value={String(a?.total ?? 0)} />
                  <Metric label="Ventas" value={formatCRC(m?.sales ?? 0, { decimals: 0 })} />
                  <Metric label="Comisión" value={formatCRC(m?.commission ?? 0, { decimals: 0 })} highlight />
                  <Metric label="Ticket prom." value={formatCRC(avgTicket, { decimals: 0 })} />
                </div>

                {/* Inline role / commission controls */}
                <div className="mt-4 flex items-center gap-2 relative" onClick={(e) => e.stopPropagation()}>
                  <Select
                    value={role}
                    onValueChange={(v) => changeRole.mutate({ userId: s.id, role: v as RoleKey })}
                    disabled={isSelf}
                  >
                    <SelectTrigger className="h-8 text-xs flex-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">{t("staff_role_admin")}</SelectItem>
                      <SelectItem value="barber">{t("staff_role_barber")}</SelectItem>
                      <SelectItem value="receptionist">{t("staff_role_receptionist")}</SelectItem>
                    </SelectContent>
                  </Select>

                  {role === "barber" && (
                    <Select
                      value={String(commissionPct)}
                      onValueChange={(v) => updateCommission.mutate({ id: s.id, rate: Number(v) / 100 })}
                    >
                      <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {[35, 36, 37, 38, 39, 40].map((p) => (
                          <SelectItem key={p} value={String(p)}>{p}%</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </Card>
            );
          })}
          {filtered.length === 0 && (
            <Card className="p-8 text-center col-span-full bg-card/60 border-dashed">
              <Users className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
              <div className="text-sm text-muted-foreground">No se encontró personal con esos filtros.</div>
            </Card>
          )}
        </div>
      )}

      {/* Payroll settings — collapsed secondary section */}
      <div className="mt-8">
        <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen}>
          <CollapsibleTrigger asChild>
            <button className="w-full flex items-center justify-between px-4 py-3 rounded-lg bg-card/60 border border-border hover:border-gold/30 transition-all group">
              <div className="flex items-center gap-2 text-sm">
                <Settings2 className="h-4 w-4 text-gold" />
                <span className="font-medium">Configuración de pagos & ciclos</span>
                <span className="text-xs text-muted-foreground">(avanzado)</span>
              </div>
              <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", settingsOpen && "rotate-180")} />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3">
            <AnchorSettingsCard />
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Profile drawer */}
      <Sheet open={!!profileStaff} onOpenChange={(o) => !o && setProfileId(null)}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {profileStaff && (() => {
            const role = (profileStaff.roles[0] as RoleKey | undefined) ?? "barber";
            const m = todayMetrics?.get(profileStaff.id);
            const a = todayAppts?.get(profileStaff.id);
            const avg = m && m.tickets > 0 ? m.sales / m.tickets : 0;
            return (
              <>
                <SheetHeader>
                  <div className="flex items-center gap-3">
                    <Avatar className="h-16 w-16 ring-2 ring-gold/30">
                      {profileStaff.avatar_url ? <AvatarImage src={profileStaff.avatar_url} /> : null}
                      <AvatarFallback className="bg-gradient-to-br from-gold/30 to-gold/5 text-gold font-display text-xl">
                        {initials(profileStaff.full_name)}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <SheetTitle className="font-display text-xl">{profileStaff.full_name}</SheetTitle>
                      <SheetDescription className="flex items-center gap-2">
                        <span>{profileStaff.email}</span>
                        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ring-1", ROLE_META[role].bg, ROLE_META[role].ring, ROLE_META[role].text)}>
                          {ROLE_META[role].label}
                        </span>
                      </SheetDescription>
                    </div>
                  </div>
                </SheetHeader>

                <Tabs defaultValue="performance" className="mt-6">
                  <TabsList className="grid grid-cols-4 w-full">
                    <TabsTrigger value="performance">Rendimiento</TabsTrigger>
                    <TabsTrigger value="schedule">Agenda</TabsTrigger>
                    <TabsTrigger value="payments">Pagos</TabsTrigger>
                    <TabsTrigger value="time-off">Ausencias</TabsTrigger>
                  </TabsList>

                  <TabsContent value="performance" className="space-y-3 mt-4">
                    <div className="grid grid-cols-2 gap-3">
                      <DrawerStat icon={<Activity className="h-4 w-4 text-emerald-400" />} label="Servicios hoy" value={String(a?.total ?? 0)} />
                      <DrawerStat icon={<TrendingUp className="h-4 w-4 text-gold" />} label="Ventas hoy" value={formatCRC(m?.sales ?? 0)} />
                      <DrawerStat icon={<Wallet className="h-4 w-4 text-gold" />} label="Comisión hoy" value={formatCRC(m?.commission ?? 0)} />
                      <DrawerStat icon={<History className="h-4 w-4 text-sky-300" />} label="Ticket promedio" value={formatCRC(avg)} />
                    </div>
                    <Card className="p-4 bg-card/60">
                      <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">Meta mensual (servicios)</div>
                      <div className="h-2 rounded-full bg-background/60 overflow-hidden">
                        <div className="h-full bg-gradient-to-r from-gold to-amber-300" style={{ width: `${Math.min(100, ((a?.total ?? 0) / 100) * 100)}%` }} />
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">{a?.total ?? 0} / 100</div>
                    </Card>
                    <Link to="/profile" search={{ user: profileStaff.id }} className="block">
                      <Button variant="outline" className="w-full">Ver perfil completo</Button>
                    </Link>
                  </TabsContent>

                  <TabsContent value="schedule" className="mt-4">
                    <Card className="p-4 bg-card/60 text-sm text-muted-foreground">
                      <div className="flex items-center gap-2 text-foreground mb-2">
                        <CalendarCheck className="h-4 w-4 text-gold" /> Citas hoy
                      </div>
                      <div className="text-2xl font-display text-foreground">{a?.total ?? 0}</div>
                      <div className="text-xs mt-1">En servicio: {a?.inService ?? 0}</div>
                    </Card>
                  </TabsContent>

                  <TabsContent value="payments" className="mt-4">
                    <Card className="p-4 bg-card/60 text-sm">
                      <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Comisión configurada</div>
                      <div className="text-2xl font-display text-gold">{Math.round(Number(profileStaff.service_commission_rate) * 100)}%</div>
                      <p className="text-xs text-muted-foreground mt-2">El historial completo de pagos y nómina vive en la sección Nómina.</p>
                    </Card>
                  </TabsContent>

                  <TabsContent value="time-off" className="mt-4 space-y-2">
                    <Card className="p-4 bg-card/60 text-sm flex items-center gap-3">
                      <Coffee className="h-4 w-4 text-indigo-300" />
                      <div className="flex-1">Marcar descanso temporal</div>
                      <Button size="sm" variant="outline" disabled>Próximamente</Button>
                    </Card>
                    <Card className="p-4 bg-card/60 text-sm flex items-center gap-3">
                      <Plane className="h-4 w-4 text-cyan-300" />
                      <div className="flex-1">Programar vacaciones</div>
                      <Button size="sm" variant="outline" disabled>Próximamente</Button>
                    </Card>
                  </TabsContent>
                </Tabs>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Reset password dialog */}
      <Dialog open={!!pwTarget} onOpenChange={(o) => !o && setPwTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("staff_resetPassword")}</DialogTitle>
            <DialogDescription>{pwTarget?.name} — {t("staff_resetPasswordDesc")}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pwTarget) return;
              resetPassword.mutate({ user_id: pwTarget.id, password: newPw, force_change: forceChange });
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="new_pw">{t("staff_assignTempPassword")}</Label>
              <Input id="new_pw" type="text" value={newPw} onChange={(e) => setNewPw(e.target.value)} required minLength={8} autoComplete="new-password" />
              <p className="text-xs text-muted-foreground">{t("staff_passwordHint")}</p>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border p-3">
              <Label htmlFor="force_change" className="text-sm">{t("staff_forceChangeOnLogin")}</Label>
              <Switch id="force_change" checked={forceChange} onCheckedChange={setForceChange} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={resetPassword.isPending}>
                {resetPassword.isPending ? t("staff_creating") : t("staff_resetPassword")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {deleteTarget?.mode === "hard" && <AlertTriangle className="h-5 w-5 text-destructive" />}
              {t("staff_deleteConfirmTitle")}
            </DialogTitle>
            <DialogDescription asChild>
              <div>
                <div className="font-medium text-foreground">{deleteTarget?.name}</div>
                <div className="mt-1">
                  {deleteTarget?.mode === "hard" ? t("staff_hardDeleteDesc") : t("staff_softDeleteDesc")}
                </div>
                {deleteTarget?.mode === "hard" && (
                  <div className="mt-2 text-destructive font-medium">{t("staff_irreversible")}</div>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>{t("cancel")}</Button>
            <Button
              variant="destructive"
              disabled={deleteStaff.isPending}
              onClick={() => deleteTarget && deleteStaff.mutate({ user_id: deleteTarget.id, mode: deleteTarget.mode })}
            >
              {deleteStaff.isPending ? t("loading") : deleteTarget?.mode === "hard" ? t("staff_hardDelete") : t("staff_softDelete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function KpiTile({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: "gold" | "emerald" | "sky" }) {
  const toneCls =
    tone === "gold" ? "from-gold/15 to-transparent text-gold ring-gold/30" :
    tone === "emerald" ? "from-emerald-500/15 to-transparent text-emerald-300 ring-emerald-500/30" :
    "from-sky-500/15 to-transparent text-sky-300 ring-sky-500/30";
  return (
    <Card className={cn("p-4 bg-gradient-to-br border-border ring-1", toneCls)}>
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider opacity-90">
        {icon}<span>{label}</span>
      </div>
      <div className="mt-2 font-display text-2xl text-foreground">{value}</div>
    </Card>
  );
}

function Metric({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={cn(
      "rounded-md px-2 py-2 text-center ring-1",
      highlight ? "bg-gold/10 ring-gold/30" : "bg-background/40 ring-border",
    )}>
      <div className={cn("font-display text-sm truncate", highlight ? "text-gold" : "text-foreground")}>{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mt-0.5">{label}</div>
    </div>
  );
}

function DrawerStat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <Card className="p-3 bg-card/60">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">{icon}<span>{label}</span></div>
      <div className="mt-1 font-display text-lg text-foreground">{value}</div>
    </Card>
  );
}
