import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth-context";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Plus, Search, User, Users, Star, Sparkles, UserPlus, UserX, Cake, Phone,
  MessageCircle, Calendar, Pencil, Wallet, Copy, History, ExternalLink, Flame, Instagram,
} from "lucide-react";
import { toast } from "sonner";
import { ClientStatusBadge } from "@/components/ClientStatusBadge";
import { fetchClientStats, clientHealth, type ClientStats, type HealthStatus } from "@/lib/client-status";
import { formatCRC } from "@/lib/currency";
import { displayPhone } from "@/lib/phone-privacy";
import { getBirthdayInfo } from "@/lib/birthday";
import { BirthdayWidget } from "@/components/BirthdayWidget";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { AppointmentDialog } from "@/components/AppointmentDialog";

export const Route = createFileRoute("/_app/customers/")({
  component: CustomersList,
});

type ClientRow = {
  id: string;
  full_name: string;
  phone: string | null;
  phone_masked: string | null;
  email: string | null;
  notes: string | null;
};

type FilterKey = "all" | "vip" | "frequent" | "new" | "inactive" | "birthday";

const filterDefs: { key: FilterKey; label: string; icon: typeof Users }[] = [
  { key: "all", label: "Todos", icon: Users },
  { key: "vip", label: "VIP", icon: Star },
  { key: "frequent", label: "Frecuentes", icon: Flame },
  { key: "new", label: "Nuevos", icon: UserPlus },
  { key: "inactive", label: "Inactivos", icon: UserX },
  { key: "birthday", label: "Cumpleaños", icon: Cake },
];

function CustomersList() {
  const t = useT();
  const navigate = useNavigate();
  const { roles } = useAuth();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [barberFilter, setBarberFilter] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [drawerClient, setDrawerClient] = useState<ClientRow | null>(null);
  const [apptClient, setApptClient] = useState<{
    id: string;
    name: string;
    favBarberId?: string | null;
  } | null>(null);
  const qc = useQueryClient();

  const { data: clients, isLoading } = useQuery({
    queryKey: ["clients", search],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("search_clients", {
        p_search: search.trim() || undefined,
        p_limit: 300,
      });
      if (error) throw error;
      return (data as ClientRow[]) ?? [];
    },
  });

  // Birthdays need DOB → fetch in parallel
  const { data: dobMap } = useQuery({
    queryKey: ["clients-dobs", (clients ?? []).map((c) => c.id).join(",")],
    enabled: (clients?.length ?? 0) > 0,
    queryFn: async () => {
      const ids = (clients ?? []).map((c) => c.id);
      const { data } = await supabase.from("clients").select("id, date_of_birth").in("id", ids);
      const m = new Map<string, string | null>();
      for (const r of data ?? []) m.set(r.id, r.date_of_birth);
      return m;
    },
    staleTime: 5 * 60_000,
  });

  const ids = (clients ?? []).map((c) => c.id);
  const { data: stats } = useQuery({
    queryKey: ["clients-tier-stats", ids.join(",")],
    enabled: ids.length > 0,
    queryFn: () => fetchClientStats(ids),
    staleTime: 60_000,
  });

  const { data: barbers } = useQuery({
    queryKey: ["barbers-min"],
    queryFn: async () => {
      // Only staff with the 'barber' role appear in the customer filters —
      // admins, receptionists and other internal users are excluded so the CRM
      // stays focused on client-facing professionals.
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      const barberIds = (roleRows ?? []).map((r) => r.user_id);
      if (barberIds.length === 0) return [];
      const { data } = await supabase
        .from("barbers")
        .select("id, full_name")
        .in("id", barberIds)
        .is("deleted_at", null)
        .eq("is_active", true)
        .order("full_name");
      return data ?? [];
    },
    staleTime: 5 * 60_000,
  });
  const barberName = (id: string | null) =>
    id ? (barbers?.find((b) => b.id === id)?.full_name ?? "—") : "—";

  // KPIs
  const kpis = useMemo(() => {
    const total = clients?.length ?? 0;
    let vip = 0, fresh = 0, inactive = 0, active = 0, birthdays = 0;
    const today = new Date();
    const m = today.getMonth(), d = today.getDate();
    for (const c of clients ?? []) {
      const s = stats?.get(c.id);
      if (s?.tier === "vip") vip++;
      const tierFresh = s?.tier === "new" || s?.tier === "recent";
      if (tierFresh && (!s?.visitCount || s.visitCount <= 1)) fresh++;
      const h: HealthStatus = clientHealth(s?.lastVisit ?? null);
      if (h === "active") active++;
      if (h === "lost") inactive++;
      const dob = dobMap?.get(c.id);
      if (dob) {
        const dt = new Date(dob);
        const diff = (new Date(today.getFullYear(), dt.getMonth(), dt.getDate()).getTime() - new Date(today.getFullYear(), m, d).getTime()) / 86400000;
        if (diff >= 0 && diff <= 14) birthdays++;
      }
    }
    return { total, vip, fresh, inactive, active, birthdays };
  }, [clients, stats, dobMap]);

  const filtered = useMemo(() => {
    return (clients ?? []).filter((c) => {
      const s = stats?.get(c.id);
      const h = clientHealth(s?.lastVisit ?? null);
      if (barberFilter !== "all" && s?.favBarberId !== barberFilter) return false;
      switch (filter) {
        case "vip": return s?.tier === "vip";
        case "frequent": return s?.tier === "returning" || s?.tier === "vip";
        case "new": return s?.tier === "new" || s?.tier === "recent";
        case "inactive": return h === "lost";
        case "birthday": {
          const dob = dobMap?.get(c.id);
          if (!dob) return false;
          const today = new Date();
          const dt = new Date(dob);
          const diff = (new Date(today.getFullYear(), dt.getMonth(), dt.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000;
          return diff >= 0 && diff <= 14;
        }
        default: return true;
      }
    });
  }, [clients, stats, dobMap, filter, barberFilter]);

  const createClient = useMutation({
    mutationFn: async (form: {
      full_name: string; phone: string; email: string; notes: string;
      date_of_birth: string; instagram: string; assigned_barber_id: string;
    }) => {
      const ig = form.instagram.trim().replace(/^@+/, "").replace(/\s+/g, "");
      const fullName = form.full_name.trim();
      const phoneDigits = form.phone.replace(/\D/g, "");
      const emailNorm = form.email.trim().toLowerCase();

      // Duplicate prevention — phone, then email, then exact full name
      if (phoneDigits) {
        const { data: dupPhone } = await supabase
          .from("clients")
          .select("id, full_name, phone")
          .ilike("phone", `%${phoneDigits.slice(-8)}%`)
          .limit(1);
        if (dupPhone && dupPhone.length > 0) {
          throw new Error(`Ya existe un cliente con ese teléfono: ${dupPhone[0].full_name}`);
        }
      }
      if (emailNorm) {
        const { data: dupEmail } = await supabase
          .from("clients")
          .select("id, full_name")
          .ilike("email", emailNorm)
          .limit(1);
        if (dupEmail && dupEmail.length > 0) {
          throw new Error(`Ya existe un cliente con ese correo: ${dupEmail[0].full_name}`);
        }
      }
      if (fullName) {
        const { data: dupName } = await supabase
          .from("clients")
          .select("id, full_name, phone")
          .ilike("full_name", fullName)
          .limit(1);
        if (dupName && dupName.length > 0) {
          throw new Error(`Ya existe un cliente con ese nombre exacto: ${dupName[0].full_name}. Revisa antes de crear duplicado.`);
        }
      }

      const { data, error } = await supabase.from("clients").insert({
        full_name: fullName,
        phone: form.phone || null,
        email: form.email || null,
        notes: form.notes || null,
        date_of_birth: form.date_of_birth || null,
        instagram: ig || null,
        assigned_barber_id: form.assigned_barber_id || null,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clients"] });
      setOpen(false);
      toast.success(t("customers_added"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("customers_addFailed")),
  });

  const [newAssignedBarber, setNewAssignedBarber] = useState<string>("none");

  const handleAdd = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    createClient.mutate({
      full_name: String(fd.get("full_name") || ""),
      phone: String(fd.get("phone") || ""),
      email: String(fd.get("email") || ""),
      notes: String(fd.get("notes") || ""),
      date_of_birth: String(fd.get("date_of_birth") || ""),
      instagram: String(fd.get("instagram") || ""),
      assigned_barber_id: newAssignedBarber === "none" ? "" : newAssignedBarber,
    });
  };


  return (
    <div>
      <PageHeader
        title="👥 Clientes"
        subtitle="CRM premium · gestión, fidelización y comunicación con tus clientes."
        actions={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="h-12 px-5 text-base bg-gold text-gold-foreground hover:bg-gold/90 shadow-[var(--shadow-gold)] font-semibold">
                <Plus className="h-5 w-5 mr-2" />{t("customers_new")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px] lg:max-w-[680px]">
              <DialogHeader><DialogTitle className="font-display text-2xl">✨ {t("customers_new")}</DialogTitle></DialogHeader>
              <form onSubmit={handleAdd} className="space-y-4">
                <div className="space-y-2"><Label htmlFor="full_name" className="text-sm">{t("customers_fullName")} *</Label><Input id="full_name" name="full_name" required maxLength={120} className="h-12 text-base" autoFocus /></div>
                <div className="space-y-2"><Label htmlFor="phone" className="text-sm">{t("customers_phone")} *</Label><Input id="phone" name="phone" inputMode="tel" required maxLength={20} className="h-12 text-base" /></div>
                <div className="space-y-2"><Label htmlFor="email" className="text-sm">Correo electrónico (opcional)</Label><Input id="email" name="email" type="email" maxLength={255} className="h-12 text-base" /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="date_of_birth" className="flex items-center gap-1.5 text-sm"><Cake className="h-3.5 w-3.5 text-gold" /> Cumpleaños</Label>
                    <Input id="date_of_birth" name="date_of_birth" type="date" max={new Date().toISOString().slice(0, 10)} className="h-12 text-base" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="instagram" className="flex items-center gap-1.5 text-sm"><Instagram className="h-3.5 w-3.5 text-gold" /> Instagram</Label>
                    <Input id="instagram" name="instagram" placeholder="@usuario" maxLength={60} className="h-12 text-base" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="assigned_barber" className="text-sm">Barbero asignado</Label>
                  <Select value={newAssignedBarber} onValueChange={setNewAssignedBarber}>
                    <SelectTrigger id="assigned_barber" className="h-12 text-base"><SelectValue placeholder="Sin asignar" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin asignar</SelectItem>
                      {(barbers ?? []).map((b) => (
                        <SelectItem key={b.id} value={b.id}>✂ {b.full_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2"><Label htmlFor="notes" className="text-sm">Notas internas (opcional)</Label><Textarea id="notes" name="notes" rows={3} maxLength={1000} placeholder="Preferencias, alergias, observaciones privadas…" className="text-base min-h-[96px]" /></div>
                <DialogFooter>
                  <Button type="submit" disabled={createClient.isPending} className="h-12 px-6 text-base bg-gold text-gold-foreground hover:bg-gold/90 w-full sm:w-auto">
                    {createClient.isPending ? t("saving") : t("customers_addBtn")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

        }
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-6">
        <KpiCard icon={<Users className="h-4 w-4" />} label="Totales" value={kpis.total} tone="default" />
        <KpiCard icon={<Sparkles className="h-4 w-4" />} label="Activos" value={kpis.active} tone="emerald" />
        <KpiCard icon={<Star className="h-4 w-4" />} label="VIP" value={kpis.vip} tone="gold" />
        <KpiCard icon={<UserPlus className="h-4 w-4" />} label="Nuevos" value={kpis.fresh} tone="sky" />
        <KpiCard icon={<UserX className="h-4 w-4" />} label="Inactivos" value={kpis.inactive} tone="muted" />
        <KpiCard icon={<Cake className="h-4 w-4" />} label="🎂 Próximos" value={kpis.birthdays} tone="violet" />
      </div>

      {/* Unified premium filter bar — sticky on scroll */}
      <div className="sticky top-0 z-20 -mx-4 px-4 py-3 mb-6 backdrop-blur-xl bg-background/70 border-b border-border/40">
        <div className="relative max-w-3xl mx-auto">
          <div className="absolute inset-0 -z-10 rounded-2xl bg-gradient-to-r from-gold/10 via-transparent to-gold/10 blur-xl opacity-60" />
          <Search className="h-5 w-5 absolute left-4 top-1/2 -translate-y-1/2 text-gold/70" />
          <Input
            placeholder="Buscar cliente por nombre o teléfono…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-12 h-14 text-base rounded-2xl bg-card/80 border-border/60 focus-visible:ring-gold/40 focus-visible:border-gold/60 shadow-[0_4px_24px_-12px_rgba(0,0,0,0.4)]"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {filterDefs.map((f) => {
            const Icon = f.icon;
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full text-sm font-medium border transition-all ${
                  active
                    ? "bg-gradient-to-b from-gold to-gold/80 text-gold-foreground border-gold shadow-[0_0_20px_-4px_var(--gold)]"
                    : "bg-card/60 text-muted-foreground border-border/60 hover:border-gold/40 hover:text-foreground hover:bg-card"
                }`}
              >
                <Icon className="h-4 w-4" /> {f.label}
              </button>
            );
          })}
        </div>


        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          <BarberChip
            active={barberFilter === "all"}
            onClick={() => setBarberFilter("all")}
            label="Todos"
            icon="👥"
          />
          {barbers?.map((b) => (
            <BarberChip
              key={b.id}
              active={barberFilter === b.id}
              onClick={() => setBarberFilter(b.id)}
              label={b.full_name.split(" ")[0]}
              icon="✂"
            />
          ))}
        </div>
      </div>

      {/* Birthday cockpit — surfaces clients to celebrate this month */}
      {kpis.birthdays > 0 && (
        <div className="mb-6 max-w-3xl mx-auto">
          <BirthdayWidget limit={6} />
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-muted-foreground">{t("loading")}</div>
      ) : filtered.length > 0 ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5 max-w-[1600px] mx-auto">
          {filtered.map((c) => {
            const s = stats?.get(c.id);
            return (
              <ClientCard
                key={c.id}
                client={c}
                stats={s}
                dob={dobMap?.get(c.id) ?? null}
                barberName={s?.favBarberId ? barberName(s.favBarberId) : null}
                onOpen={() => setDrawerClient(c)}
                onSchedule={() =>
                  setApptClient({
                    id: c.id,
                    name: c.full_name,
                    favBarberId: s?.favBarberId ?? null,
                  })
                }
                roles={roles}
              />
            );
          })}
        </div>
      ) : search.trim().length > 0 ? (
        <Card className="p-8 text-center bg-card border-dashed border-gold/40 bg-gold/5 max-w-md mx-auto space-y-3">
          <p className="text-sm font-medium">No existe cliente</p>
          <p className="text-xs text-muted-foreground">No se encontró ningún cliente con "{search.trim()}".</p>
          <Button size="lg" onClick={() => setOpen(true)} className="bg-gold text-gold-foreground hover:bg-gold/90 shadow-[var(--shadow-gold)] font-semibold">
            <Plus className="h-5 w-5 mr-2" /> Crear nuevo cliente
          </Button>
        </Card>
      ) : (
        <Card className="p-12 text-center bg-card border-border border-dashed">
          <User className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">
            {filter === "all" ? t("customers_empty") : "Sin clientes en este filtro."}
          </p>
        </Card>
      )}

      <ClientDrawer
        client={drawerClient}
        stats={drawerClient ? stats?.get(drawerClient.id) : undefined}
        barberName={drawerClient && stats?.get(drawerClient.id)?.favBarberId
          ? barberName(stats.get(drawerClient.id)!.favBarberId)
          : null}
        onClose={() => setDrawerClient(null)}
        onOpenFull={(id) => { setDrawerClient(null); navigate({ to: "/customers/$clientId", params: { clientId: id } }); }}
        roles={roles}
      />

      <AppointmentDialog
        open={!!apptClient}
        onOpenChange={(o) => { if (!o) setApptClient(null); }}
        defaultDate={new Date().toISOString().slice(0, 10)}
        defaultClientId={apptClient?.id}
        defaultClientName={apptClient?.name}
        defaultBarberId={apptClient?.favBarberId ?? undefined}
      />
    </div>
  );
}

function KpiCard({
  icon, label, value, tone,
}: { icon: React.ReactNode; label: string; value: number; tone: "gold" | "emerald" | "sky" | "violet" | "muted" | "default" }) {
  const toneClasses: Record<typeof tone, string> = {
    gold: "text-gold border-gold/40 bg-gold/5",
    emerald: "text-emerald-400 border-emerald-500/30 bg-emerald-500/5",
    sky: "text-sky-400 border-sky-500/30 bg-sky-500/5",
    violet: "text-violet-400 border-violet-500/30 bg-violet-500/5",
    muted: "text-muted-foreground border-border bg-muted/20",
    default: "text-foreground border-border bg-card",
  } as const;
  return (
    <Card className={`p-3 border ${toneClasses[tone]}`}>
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider opacity-80">
        {icon}<span>{label}</span>
      </div>
      <div className="mt-1 text-2xl font-display font-semibold text-foreground">{value}</div>
    </Card>
  );
}

function HealthDot({ h }: { h: HealthStatus }) {
  if (h === "none") return null;
  const map = { active: "bg-emerald-500", risk: "bg-amber-500", lost: "bg-rose-500" } as const;
  const label = { active: "Activo", risk: "En riesgo", lost: "Perdido" } as const;
  return (
    <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
      <span className={`h-2 w-2 rounded-full ${map[h]}`} />
      {label[h]}
    </span>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
}

function formatRelativeDays(iso: string | null): string {
  if (!iso) return "Sin visitas";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (d === 0) return "Hoy";
  if (d === 1) return "Ayer";
  if (d < 30) return `Hace ${d}d`;
  if (d < 365) return `Hace ${Math.floor(d / 30)}m`;
  return `Hace ${Math.floor(d / 365)}a`;
}

function whatsappHref(phone: string | null) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const withCC = digits.length <= 9 ? `506${digits}` : digits;
  return `https://wa.me/${withCC}`;
}

function ClientCard({
  client, stats, dob, barberName, onOpen, onSchedule, roles,
}: {
  client: ClientRow;
  stats: ClientStats | undefined;
  dob: string | null;
  barberName: string | null;
  onOpen: () => void;
  onSchedule: () => void;
  roles: ReturnType<typeof useAuth>["roles"];
}) {
  const birthday = getBirthdayInfo(dob);
  const tier = stats?.tier ?? "new";
  const h = clientHealth(stats?.lastVisit ?? null);
  const phoneDisplay = client.phone
    ? displayPhone(client.phone, roles)
    : (client.phone_masked ? `•••• ${client.phone_masked.slice(-4)}` : (client.email || "Sin contacto"));
  const wa = whatsappHref(client.phone);
  const highSpend = (stats?.totalSpend ?? 0) >= 100_000;

  // Visual hierarchy by tier
  const tierStyles: Record<string, string> = {
    vip: "border-gold/60 bg-gradient-to-br from-card via-card to-gold/5 shadow-[0_0_30px_-12px_var(--gold)] hover:shadow-[0_0_40px_-8px_var(--gold)]",
    returning: "border-sky-500/30 hover:border-sky-400/60",
    recent: "border-emerald-500/30 hover:border-emerald-400/60",
    new: "border-emerald-500/30 hover:border-emerald-400/60",
  };
  const cardTone = tierStyles[tier] ?? "border-border hover:border-gold/50";
  const isInactive = h === "lost";

  // Frequency label derived from tier (humanized)
  const freqLabel: Record<string, string> = {
    vip: "⭐ Habitual",
    returning: "🔁 Frecuente",
    recent: "🌱 Ocasional",
    new: "🆕 Nuevo",
  };

  return (
    <Card
      onClick={onOpen}
      className={`group relative p-6 cursor-pointer transition-all duration-300 hover:-translate-y-1 ${cardTone} ${isInactive ? "opacity-60 hover:opacity-100" : ""}`}
    >
      {tier === "vip" && (
        <div className="absolute top-3 right-3 text-[10px] uppercase tracking-[0.2em] text-gold/80 font-semibold">VIP</div>
      )}

      <div className="flex items-start gap-4">
        <div className={`h-14 w-14 rounded-2xl flex items-center justify-center shrink-0 font-display text-lg font-semibold ${
          tier === "vip"
            ? "bg-gradient-to-br from-gold/30 to-gold/10 ring-2 ring-gold/40 text-gold"
            : "bg-gradient-to-br from-gold/15 to-gold/5 ring-1 ring-gold/20 text-gold"
        }`}>
          {initials(client.full_name) || <User className="h-6 w-6" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-display text-lg text-foreground truncate leading-tight">{client.full_name}</div>
          <div className="text-xs text-muted-foreground truncate flex items-center gap-1.5 mt-1">
            <Phone className="h-3 w-3 text-gold/70" /> {phoneDisplay}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
            <ClientStatusBadge tier={tier} />
            <HealthDot h={h} />
            {highSpend && (
              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30">
                🔥 Alto gasto
              </span>
            )}
            {birthday?.isToday && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-gradient-to-r from-gold/30 to-gold/10 text-gold border border-gold/50 shadow-[0_0_14px_-4px_var(--gold)] font-semibold">
                🎂 Cumple hoy
              </span>
            )}
            {birthday && !birthday.isToday && birthday.isUpcoming && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-gold/10 text-gold border border-gold/30">
                🎂 {birthday.label}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Humanized metrics */}
      <div className="mt-5 space-y-2">
        <MetricRow label="Última visita" value={formatRelativeDays(stats?.lastVisit ?? null)} />
        <MetricRow label="Total gastado" value={formatCRC(stats?.totalSpend ?? 0)} highlight={highSpend} />
        <MetricRow label="Frecuencia" value={freqLabel[tier] ?? "—"} />
        <MetricRow label="Barbero" value={barberName ? `✂ ${barberName}` : "Sin asignar"} />
      </div>

      {/* Premium quick actions */}
      <div
        className="mt-5 grid grid-cols-4 gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <QuickBtn icon={<Calendar className="h-4 w-4" />} label="Crear cita" onClick={onSchedule} />
        <QuickBtn
          icon={<MessageCircle className="h-4 w-4" />}
          label="WhatsApp"
          disabled={!wa}
          onClick={() => wa && window.open(wa, "_blank", "noopener,noreferrer")}
        />
        <QuickBtn icon={<History className="h-4 w-4" />} label="Historial" onClick={onOpen} />
        <QuickBtn icon={<Pencil className="h-4 w-4" />} label="Editar" onClick={onOpen} />
      </div>
    </Card>
  );
}

function BarberChip({ active, onClick, label, icon }: { active: boolean; onClick: () => void; label: string; icon: string }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-all ${
        active
          ? "bg-foreground/10 text-foreground border-gold/50 shadow-[0_0_12px_-4px_var(--gold)]"
          : "bg-transparent text-muted-foreground border-border/50 hover:border-gold/30 hover:text-foreground"
      }`}
    >
      <span>{icon}</span> {label}
    </button>
  );
}

function MetricRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-background/40 border border-border/40">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-medium truncate ml-2 ${highlight ? "text-gold" : "text-foreground"}`}>{value}</span>
    </div>
  );
}

function QuickBtn({
  icon, label, onClick, disabled,
}: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center justify-center gap-1 min-h-[56px] py-3 rounded-xl border border-border/60 bg-background/60 text-xs font-medium text-muted-foreground hover:border-gold/60 hover:text-gold hover:bg-gold/5 hover:shadow-[0_4px_16px_-6px_var(--gold)] disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-[0.97]"
    >
      <span className="[&_svg]:h-[18px] [&_svg]:w-[18px]">{icon}</span>
      <span>{label}</span>
    </button>
  );
}


function ClientDrawer({
  client, stats, barberName, onClose, onOpenFull, roles,
}: {
  client: ClientRow | null;
  stats: ClientStats | undefined;
  barberName: string | null;
  onClose: () => void;
  onOpenFull: (id: string) => void;
  roles: ReturnType<typeof useAuth>["roles"];
}) {
  return (
    <Sheet open={!!client} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        {client && (
          <>
            <SheetHeader>
              <SheetTitle className="font-display text-xl">{client.full_name}</SheetTitle>
            </SheetHeader>

            <div className="mt-4 flex items-center gap-3">
              <div className="h-14 w-14 rounded-full bg-gradient-to-br from-gold/20 to-gold/5 ring-1 ring-gold/30 flex items-center justify-center text-gold font-display text-lg">
                {initials(client.full_name) || <User className="h-6 w-6" />}
              </div>
              <div className="flex-1">
                <ClientStatusBadge tier={stats?.tier ?? "new"} />
                <div className="mt-1 text-xs text-muted-foreground">
                  {client.phone ? displayPhone(client.phone, roles) : "Sin teléfono"}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 mt-5">
              <DrawerStat label="Visitas" value={String(stats?.visitCount ?? 0)} />
              <DrawerStat label="Gastado" value={formatCRC(stats?.totalSpend ?? 0)} />
              <DrawerStat label="Ticket avg" value={formatCRC(stats?.avgTicket ?? 0)} />
            </div>

            <div className="mt-4 space-y-1 text-xs">
              <Row label="Última visita" value={formatRelativeDays(stats?.lastVisit ?? null)} />
              {barberName && <Row label="Barbero favorito" value={`✂️ ${barberName}`} />}
              <Row label="Estado" value={
                <span className="capitalize">{clientHealth(stats?.lastVisit ?? null)}</span>
              } />
            </div>

            {client.notes && (
              <div className="mt-5 p-3 rounded-md bg-gold/5 border border-gold/20">
                <div className="text-[10px] uppercase tracking-wider text-gold mb-1">Notas privadas</div>
                <p className="text-sm text-foreground whitespace-pre-wrap">{client.notes}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 mt-6">
              <Button
                variant="outline"
                className="h-12 text-base"
                onClick={() => {
                  if (client.phone) {
                    navigator.clipboard.writeText(client.phone);
                    toast.success("Teléfono copiado");
                  }
                }}
                disabled={!client.phone}
              >
                <Copy className="h-4 w-4 mr-2" /> Copiar tel.
              </Button>
              <Button
                variant="outline"
                className="h-12 text-base"
                onClick={() => {
                  const wa = whatsappHref(client.phone);
                  if (wa) window.open(wa, "_blank", "noopener,noreferrer");
                }}
                disabled={!whatsappHref(client.phone)}
              >
                <MessageCircle className="h-4 w-4 mr-2" /> WhatsApp
              </Button>
              <Button
                className="col-span-2 h-14 text-base bg-gold text-gold-foreground hover:bg-gold/90 shadow-[var(--shadow-gold)] font-semibold"
                onClick={() => onOpenFull(client.id)}
              >
                <Wallet className="h-5 w-5 mr-2" /> Crear / abrir ticket
              </Button>
              <Button
                variant="outline"
                className="col-span-2 h-12 text-base"
                onClick={() => onOpenFull(client.id)}
              >
                <ExternalLink className="h-4 w-4 mr-2" /> Abrir ficha completa
              </Button>
            </div>

          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function DrawerStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-background/40 border border-border/60 p-2 text-center">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold text-foreground truncate">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-border/50 py-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}
