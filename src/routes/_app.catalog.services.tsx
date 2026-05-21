import { createFileRoute, Navigate } from "@tanstack/react-router";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Plus,
  Pencil,
  Trash2,
  Upload,
  Scissors,
  Copy,
  Archive,
  Search,
  LayoutGrid,
  Table as TableIcon,
  Flame,
  Sparkles,
  Zap,
  Clock,
  TrendingUp,
  DollarSign,
  Star,
  Package,
  Droplets,
  Eye,
  EyeOff,
  Globe,
  MoreHorizontal,
  BarChart3,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { formatCRC } from "@/lib/currency";
import { ImportCatalogDialog } from "@/components/ImportCatalogDialog";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/catalog/services")({
  component: AdminCatalogPage,
});

interface ServiceCategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  is_active: boolean;
}

interface ServiceRow {
  id: string;
  name: string;
  category: string;
  category_id: string | null;
  description: string | null;
  price_colones: number | null;
  default_price: number;
  duration_minutes: number | null;
  commission_percent: number;
  is_active: boolean;
  online_booking: boolean;
  visible_in_agenda: boolean;
  color_tag: string | null;
  is_combo: boolean;
  archived_at: string | null;
  created_at?: string;
}

type ActiveFilter = "all" | "active" | "inactive" | "archived";
type QuickFilter = "all" | "online" | "premium" | "combos" | "popular" | "archived";
type ViewMode = "table" | "cards";

// Category icon mapping by slug keyword
function categoryIcon(slug: string | null | undefined, name: string) {
  const k = `${slug ?? ""} ${name}`.toLowerCase();
  if (/(combo|paquete)/.test(k)) return <Package className="h-4 w-4" />;
  if (/(barba|beard)/.test(k)) return <span className="text-base leading-none">🧔</span>;
  if (/(cara|facial|face)/.test(k)) return <Sparkles className="h-4 w-4" />;
  if (/(trat|treatment|tonic|color)/.test(k)) return <Droplets className="h-4 w-4" />;
  if (/(premium|vip|gold)/.test(k)) return <Flame className="h-4 w-4" />;
  if (/(cabello|hair|corte|haircut)/.test(k)) return <Scissors className="h-4 w-4" />;
  return <LayoutGrid className="h-4 w-4" />;
}

// Status from three flags
function statusOf(s: ServiceRow): { key: string; label: string; dot: string; ring: string; text: string } {
  if (s.archived_at) return { key: "archived", label: "Archivado", dot: "bg-zinc-500", ring: "ring-zinc-500/30", text: "text-zinc-400" };
  if (!s.is_active) return { key: "hidden", label: "Oculto", dot: "bg-zinc-600", ring: "ring-zinc-600/30", text: "text-zinc-400" };
  if (s.online_booking && s.visible_in_agenda)
    return { key: "online", label: "Activo online", dot: "bg-emerald-400", ring: "ring-emerald-400/40", text: "text-emerald-300" };
  return { key: "internal", label: "Solo interno", dot: "bg-amber-400", ring: "ring-amber-400/40", text: "text-amber-300" };
}

function AdminCatalogPage() {
  const t = useT();
  const { hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceRow | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>("active");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("table");

  const { data: categories } = useQuery({
    queryKey: ["service-categories"],
    enabled: isAdmin,
    queryFn: async (): Promise<ServiceCategory[]> => {
      const { data, error } = await supabase
        .from("service_categories" as never)
        .select("id, slug, name, icon, color, sort_order, is_active")
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as unknown as ServiceCategory[];
    },
  });

  const { data: services, isLoading } = useQuery({
    queryKey: ["services-admin"],
    enabled: isAdmin,
    queryFn: async (): Promise<ServiceRow[]> => {
      const { data, error } = await supabase
        .from("services")
        .select(
          "id, name, category, category_id, description, price_colones, default_price, duration_minutes, commission_percent, is_active, online_booking, visible_in_agenda, color_tag, is_combo, archived_at, created_at",
        )
        .order("name");
      if (error) throw error;
      return (data ?? []) as unknown as ServiceRow[];
    },
  });

  // Sales analytics by service (last 30 days)
  const { data: salesByService } = useQuery({
    queryKey: ["services-sales-30d"],
    enabled: isAdmin,
    queryFn: async () => {
      const since = new Date();
      since.setDate(since.getDate() - 30);
      const { data, error } = await supabase
        .from("closed_sale_items")
        .select("service_id, line_total, label, closed_sales:closed_sale_id(closed_at)")
        .eq("kind", "service")
        .gte("closed_sales.closed_at", since.toISOString());
      if (error) throw error;
      const map = new Map<string, { count: number; revenue: number; label: string }>();
      const byLabel = new Map<string, { count: number; revenue: number; label: string }>();
      (data ?? []).forEach((r: any) => {
        if (!r.closed_sales) return;
        const amt = Number(r.line_total) || 0;
        if (r.service_id) {
          const cur = map.get(r.service_id) ?? { count: 0, revenue: 0, label: r.label };
          cur.count += 1; cur.revenue += amt;
          map.set(r.service_id, cur);
        } else if (r.label) {
          const cur = byLabel.get(r.label) ?? { count: 0, revenue: 0, label: r.label };
          cur.count += 1; cur.revenue += amt;
          byLabel.set(r.label, cur);
        }
      });
      return { byId: map, byLabel };
    },
  });

  function statsFor(s: ServiceRow) {
    return (
      salesByService?.byId.get(s.id) ??
      salesByService?.byLabel.get(s.name) ?? { count: 0, revenue: 0, label: s.name }
    );
  }

  const upsert = useMutation({
    mutationFn: async (v: ServiceFormValues & { id?: string }) => {
      const payload = {
        name: v.name,
        category: v.categorySlug,
        category_id: v.category_id,
        description: v.description,
        price_colones: v.price_colones,
        duration_minutes: v.duration_minutes,
        commission_percent: v.commission_percent,
        is_active: v.is_active,
        online_booking: v.online_booking,
        visible_in_agenda: v.visible_in_agenda,
        color_tag: v.color_tag,
        is_combo: v.is_combo,
      } as never;
      if (v.id) {
        const { error } = await supabase.from("services").update(payload).eq("id", v.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("services").insert(payload);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services-admin"] });
      setCreateOpen(false);
      setEditing(null);
      toast.success(t("services_updated"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("services_failed")),
  });

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "online" | "internal" | "hidden" | "archived" }) => {
      const patch =
        status === "online"
          ? { is_active: true, online_booking: true, visible_in_agenda: true, archived_at: null }
          : status === "internal"
          ? { is_active: true, online_booking: false, visible_in_agenda: true, archived_at: null }
          : status === "hidden"
          ? { is_active: false, archived_at: null }
          : { is_active: false, archived_at: new Date().toISOString() };
      const { error } = await supabase.from("services").update(patch as never).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services-admin"] });
      toast.success(t("services_updated"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("services_failed")),
  });

  const duplicate = useMutation({
    mutationFn: async (s: ServiceRow) => {
      const { error } = await supabase.from("services").insert({
        name: `${s.name} (copia)`,
        category: s.category,
        category_id: s.category_id,
        description: s.description,
        price_colones: s.price_colones ?? s.default_price,
        duration_minutes: s.duration_minutes,
        commission_percent: s.commission_percent,
        is_active: false,
        online_booking: s.online_booking,
        visible_in_agenda: s.visible_in_agenda,
        color_tag: s.color_tag,
        is_combo: s.is_combo,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services-admin"] });
      toast.success(t("services_added"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("services_failed")),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("services").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["services-admin"] });
      toast.success(t("services_deleted"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("services_failed")),
  });

  // Counts by category for cards
  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    (services ?? []).forEach((s) => {
      const key = s.category_id ?? `slug:${s.category}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return map;
  }, [services]);

  // KPIs
  const popularThreshold = useMemo(() => {
    if (!salesByService) return 0;
    const counts = Array.from(salesByService.byId.values()).map((v) => v.count);
    if (counts.length === 0) return 0;
    counts.sort((a, b) => b - a);
    return counts[Math.floor(counts.length * 0.25)] ?? 0;
  }, [salesByService]);

  const kpis = useMemo(() => {
    const list = (services ?? []).filter((s) => !s.archived_at && s.is_active);
    let topSold: { svc: ServiceRow; revenue: number } | null = null;
    let topPop: { svc: ServiceRow; count: number } | null = null;
    let fast: ServiceRow | null = null;
    let long: ServiceRow | null = null;
    list.forEach((s) => {
      const st = statsFor(s);
      if (st.revenue > 0 && (!topSold || st.revenue > topSold.revenue)) topSold = { svc: s, revenue: st.revenue };
      if (st.count > 0 && (!topPop || st.count > topPop.count)) topPop = { svc: s, count: st.count };
      const d = s.duration_minutes ?? 0;
      if (d > 0 && (!fast || (fast.duration_minutes ?? 0) > d)) fast = s;
      if (d > 0 && (!long || (long.duration_minutes ?? 0) < d)) long = s;
    });
    return { topSold, topPop, fast, long };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, salesByService]);

  const filtered = useMemo(() => {
    const list = services ?? [];
    return list.filter((s) => {
      if (quickFilter !== "archived") {
        if (activeFilter === "active" && (!s.is_active || s.archived_at)) return false;
        if (activeFilter === "inactive" && (s.is_active || s.archived_at)) return false;
        if (activeFilter === "archived" && !s.archived_at) return false;
        if (activeFilter === "all" && s.archived_at) return false;
      }
      if (quickFilter === "online" && !(s.online_booking && s.is_active && !s.archived_at)) return false;
      if (quickFilter === "premium" && !/premium|vip|gold/i.test(s.name)) return false;
      if (quickFilter === "combos" && !s.is_combo) return false;
      if (quickFilter === "popular" && statsFor(s).count < Math.max(1, popularThreshold)) return false;
      if (quickFilter === "archived" && !s.archived_at) return false;

      if (categoryFilter) {
        const matches =
          s.category_id === categoryFilter ||
          (categories?.find((c) => c.id === categoryFilter)?.slug ?? "") === s.category;
        if (!matches) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const cat = categories?.find((c) => c.id === s.category_id || c.slug === s.category)?.name ?? "";
        const hay = `${s.name} ${s.description ?? ""} ${cat} ${s.price_colones ?? s.default_price} ${s.duration_minutes ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [services, activeFilter, quickFilter, categoryFilter, search, categories, popularThreshold, salesByService]);

  if (!isAdmin) return <Navigate to="/dashboard" />;

  const totalActive = (services ?? []).filter((s) => s.is_active && !s.archived_at).length;
  const totalAll = (services ?? []).filter((s) => !s.archived_at).length;
  const drawerService = (services ?? []).find((s) => s.id === drawerId) ?? null;

  return (
    <div>
      <PageHeader
        title={t("services_manageTitle")}
        subtitle={t("services_manageSubtitle")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="lg" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4 mr-2" />
              {t("import_button")}
            </Button>
            <Dialog open={createOpen} onOpenChange={setCreateOpen}>
              <DialogTrigger asChild>
                <Button size="lg" className="bg-gold text-background hover:bg-gold/90 shadow-[0_0_24px_-6px_hsl(var(--gold)/0.6)]">
                  <Plus className="h-4 w-4 mr-2" />
                  {t("services_add")}
                </Button>
              </DialogTrigger>
              <ServiceForm
                initial={null}
                categories={categories ?? []}
                pending={upsert.isPending}
                onSubmit={(v) => upsert.mutate(v)}
              />
            </Dialog>
          </div>
        }
      />

      {/* Insight KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <KpiTile
          icon={<DollarSign className="h-4 w-4" />}
          label="Más vendido (30d)"
          value={kpis.topSold ? (kpis.topSold as any).svc.name : "—"}
          sub={kpis.topSold ? formatCRC((kpis.topSold as any).revenue) : ""}
          tone="gold"
        />
        <KpiTile
          icon={<Flame className="h-4 w-4" />}
          label="Más popular"
          value={kpis.topPop ? (kpis.topPop as any).svc.name : "—"}
          sub={kpis.topPop ? `${(kpis.topPop as any).count} servicios` : ""}
          tone="rose"
        />
        <KpiTile
          icon={<Zap className="h-4 w-4" />}
          label="Más rápido"
          value={(kpis.fast as ServiceRow | null)?.name ?? "—"}
          sub={kpis.fast ? `${(kpis.fast as ServiceRow).duration_minutes} min` : ""}
          tone="emerald"
        />
        <KpiTile
          icon={<Clock className="h-4 w-4" />}
          label="Más largo"
          value={(kpis.long as ServiceRow | null)?.name ?? "—"}
          sub={kpis.long ? `${(kpis.long as ServiceRow).duration_minutes} min` : ""}
          tone="sky"
        />
      </div>

      {/* Category cards */}
      {categories && categories.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
          <CategoryCard
            label={t("services_allCategories")}
            count={totalAll}
            color="hsl(var(--muted-foreground))"
            icon={<LayoutGrid className="h-4 w-4" />}
            active={categoryFilter === null}
            onClick={() => setCategoryFilter(null)}
          />
          {categories
            .filter((c) => c.is_active)
            .map((c) => {
              const count =
                (categoryCounts.get(c.id) ?? 0) +
                (categoryCounts.get(`slug:${c.slug}`) ?? 0);
              if (count === 0 && categoryFilter !== c.id) return null;
              return (
                <CategoryCard
                  key={c.id}
                  label={c.name}
                  count={count}
                  color={c.color ?? "hsl(var(--primary))"}
                  icon={categoryIcon(c.slug, c.name)}
                  active={categoryFilter === c.id}
                  onClick={() => setCategoryFilter(categoryFilter === c.id ? null : c.id)}
                />
              );
            })}
        </div>
      )}

      {/* Filter bar */}
      <Card className="p-3 mb-4 bg-card/80 border-border">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, categoría, precio, duración…"
              className="pl-9 h-11 bg-background/50"
            />
          </div>
          <Select value={activeFilter} onValueChange={(v) => setActiveFilter(v as ActiveFilter)}>
            <SelectTrigger className="w-[160px] h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{t("services_filterActive")}</SelectItem>
              <SelectItem value="inactive">{t("services_filterInactive")}</SelectItem>
              <SelectItem value="all">{t("services_filterAll")}</SelectItem>
              <SelectItem value="archived">{t("services_filterArchived")}</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1 bg-background/40 rounded-md p-1 ring-1 ring-border">
            <button
              onClick={() => setViewMode("table")}
              className={cn("p-1.5 rounded transition-all", viewMode === "table" ? "bg-gold/20 text-gold" : "text-muted-foreground hover:text-foreground")}
              title="Tabla"
            >
              <TableIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode("cards")}
              className={cn("p-1.5 rounded transition-all", viewMode === "cards" ? "bg-gold/20 text-gold" : "text-muted-foreground hover:text-foreground")}
              title="Tarjetas"
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
          <div className="text-xs text-muted-foreground whitespace-nowrap">
            {filtered.length} / {totalActive} {t("active").toLowerCase()}
          </div>
        </div>

        {/* Quick chips */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {([
            { k: "all", label: "Todos", icon: <LayoutGrid className="h-3 w-3" /> },
            { k: "online", label: "Online", icon: <Globe className="h-3 w-3" /> },
            { k: "premium", label: "Premium", icon: <Flame className="h-3 w-3" /> },
            { k: "combos", label: "Combos", icon: <Package className="h-3 w-3" /> },
            { k: "popular", label: "Populares", icon: <TrendingUp className="h-3 w-3" /> },
            { k: "archived", label: "Archivados", icon: <Archive className="h-3 w-3" /> },
          ] as { k: QuickFilter; label: string; icon: React.ReactNode }[]).map((f) => (
            <button
              key={f.k}
              onClick={() => setQuickFilter(f.k)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs ring-1 transition-all",
                quickFilter === f.k
                  ? "bg-gold/15 text-gold ring-gold/40 shadow-[0_0_12px_-4px_hsl(var(--gold)/0.6)]"
                  : "bg-card/60 text-muted-foreground ring-border hover:text-foreground hover:ring-gold/30",
              )}
            >
              {f.icon}
              {f.label}
            </button>
          ))}
        </div>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && (
          <ServiceForm
            initial={editing}
            categories={categories ?? []}
            pending={upsert.isPending}
            onSubmit={(v) => upsert.mutate({ ...v, id: editing.id })}
          />
        )}
      </Dialog>

      <ImportCatalogDialog
        kind="services"
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={() => qc.invalidateQueries({ queryKey: ["services-admin"] })}
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : !services || services.length === 0 ? (
        <Card className="p-12 text-center bg-card border-dashed border-border">
          <Scissors className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground mb-4">{t("services_empty")}</p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4 mr-2" />
              {t("import_button")}
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              {t("services_add")}
            </Button>
          </div>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="p-10 text-center bg-card border-dashed border-border">
          <p className="text-sm text-muted-foreground">{t("services_noMatch")}</p>
        </Card>
      ) : viewMode === "table" ? (
        <ServiceTable
          rows={filtered}
          categories={categories ?? []}
          statsFor={statsFor}
          popularThreshold={popularThreshold}
          onOpen={setDrawerId}
          onEdit={setEditing}
          onDuplicate={(s) => duplicate.mutate(s)}
          onDelete={(id) => del.mutate(id)}
          onSetStatus={(id, status) => setStatus.mutate({ id, status })}
        />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((s) => (
            <ServiceCard
              key={s.id}
              s={s}
              category={categories?.find((c) => c.id === s.category_id || c.slug === s.category) ?? null}
              stats={statsFor(s)}
              popular={statsFor(s).count >= Math.max(1, popularThreshold) && popularThreshold > 0}
              onOpen={() => setDrawerId(s.id)}
            />
          ))}
        </div>
      )}

      {/* Service drawer */}
      <Sheet open={!!drawerService} onOpenChange={(o) => !o && setDrawerId(null)}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {drawerService && (
            <ServiceDrawer
              s={drawerService}
              category={categories?.find((c) => c.id === drawerService.category_id || c.slug === drawerService.category) ?? null}
              stats={statsFor(drawerService)}
              onEdit={() => { setEditing(drawerService); setDrawerId(null); }}
              onDuplicate={() => duplicate.mutate(drawerService)}
              onSetStatus={(status) => setStatus.mutate({ id: drawerService.id, status })}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function KpiTile({ icon, label, value, sub, tone }: { icon: React.ReactNode; label: string; value: string; sub?: string; tone: "gold" | "rose" | "emerald" | "sky" }) {
  const toneCls =
    tone === "gold" ? "from-gold/15 text-gold ring-gold/30" :
    tone === "rose" ? "from-rose-500/15 text-rose-300 ring-rose-500/30" :
    tone === "emerald" ? "from-emerald-500/15 text-emerald-300 ring-emerald-500/30" :
    "from-sky-500/15 text-sky-300 ring-sky-500/30";
  return (
    <Card className={cn("p-4 bg-gradient-to-br to-transparent border-border ring-1", toneCls)}>
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider opacity-90">
        {icon}<span>{label}</span>
      </div>
      <div className="mt-1.5 font-display text-base text-foreground truncate">{value}</div>
      {sub && <div className="text-xs text-muted-foreground truncate">{sub}</div>}
    </Card>
  );
}

function ServiceTable({
  rows, categories, statsFor, popularThreshold, onOpen, onEdit, onDuplicate, onDelete, onSetStatus,
}: {
  rows: ServiceRow[];
  categories: ServiceCategory[];
  statsFor: (s: ServiceRow) => { count: number; revenue: number; label: string };
  popularThreshold: number;
  onOpen: (id: string) => void;
  onEdit: (s: ServiceRow) => void;
  onDuplicate: (s: ServiceRow) => void;
  onDelete: (id: string) => void;
  onSetStatus: (id: string, status: "online" | "internal" | "hidden" | "archived") => void;
}) {
  const t = useT();
  return (
    <Card className="p-0 bg-card/80 border-border overflow-hidden">
      <TooltipProvider delayDuration={300}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="text-left py-3 px-4">{t("services_name")}</th>
                <th className="text-left py-3 px-4">{t("services_category")}</th>
                <th className="text-right py-3 px-4">{t("services_duration")}</th>
                <th className="text-right py-3 px-4">{t("services_priceCRC")}</th>
                <th className="text-center py-3 px-3">Comisión</th>
                <th className="text-left py-3 px-3">Estado</th>
                <th className="text-right py-3 px-3">Ventas 30d</th>
                <th className="py-3 px-3 w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const price = s.price_colones ?? s.default_price;
                const cat = categories.find((c) => c.id === s.category_id || c.slug === s.category);
                const st = statusOf(s);
                const stats = statsFor(s);
                const popular = stats.count >= Math.max(1, popularThreshold) && popularThreshold > 0;
                const isNew = s.created_at && (Date.now() - new Date(s.created_at).getTime()) < 14 * 86400000;
                const isPremium = /premium|vip|gold/i.test(s.name);

                return (
                  <Tooltip key={s.id}>
                    <TooltipTrigger asChild>
                      <tr
                        onClick={() => onOpen(s.id)}
                        className="border-b border-border/40 hover:bg-gold/[0.03] cursor-pointer transition-colors group"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0 ring-2 ring-background"
                              style={{ backgroundColor: s.color_tag ?? cat?.color ?? "hsl(var(--muted-foreground))" }}
                            />
                            <div className="min-w-0">
                              <div className="text-foreground font-medium truncate flex items-center gap-1.5">
                                {s.name}
                                {popular && <Flame className="h-3 w-3 text-rose-400" />}
                                {isPremium && <Sparkles className="h-3 w-3 text-gold" />}
                                {isNew && <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30">NUEVO</span>}
                                {s.is_combo && <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 ring-1 ring-violet-500/30">COMBO</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {cat ? (
                            <span
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] ring-1"
                              style={{
                                color: cat.color ?? "hsl(var(--foreground))",
                                borderColor: "transparent",
                                backgroundColor: `color-mix(in oklab, ${cat.color ?? "hsl(var(--gold))"} 10%, transparent)`,
                              }}
                            >
                              {categoryIcon(cat.slug, cat.name)}
                              {cat.name}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{s.category}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right text-muted-foreground tabular-nums">
                          {s.duration_minutes ? `${s.duration_minutes} min` : "—"}
                        </td>
                        <td className="py-3 px-4 text-right font-display text-gold tabular-nums">
                          {formatCRC(Number(price))}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="inline-flex items-center gap-1 rounded-full bg-gold/15 text-gold ring-1 ring-gold/40 px-2 py-0.5 text-[11px] font-medium tabular-nums">
                            {Math.round(s.commission_percent ?? 0)}%
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] ring-1 bg-background/40", st.ring, st.text)}>
                            <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />
                            {st.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="font-display text-foreground text-sm">{stats.count}</div>
                          <div className="text-[10px] text-muted-foreground">{formatCRC(stats.revenue, { decimals: 0 })}</div>
                        </td>
                        <td className="py-3 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="icon" variant="ghost" className="h-8 w-8 opacity-60 group-hover:opacity-100">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                              <DropdownMenuItem onSelect={() => onEdit(s)}>
                                <Pencil className="h-4 w-4 mr-2" />Editar
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => onDuplicate(s)}>
                                <Copy className="h-4 w-4 mr-2" />Duplicar
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => onSetStatus(s.id, "online")}>
                                <Globe className="h-4 w-4 mr-2" />Activo online
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => onSetStatus(s.id, "internal")}>
                                <Eye className="h-4 w-4 mr-2" />Solo interno
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => onSetStatus(s.id, "hidden")}>
                                <EyeOff className="h-4 w-4 mr-2" />Ocultar
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => onSetStatus(s.id, "archived")}>
                                <Archive className="h-4 w-4 mr-2" />Archivar
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onSelect={() => { if (confirm(t("services_deleteConfirm"))) onDelete(s.id); }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />Eliminar
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    </TooltipTrigger>
                    <TooltipContent side="left" className="max-w-xs">
                      <div className="font-medium mb-1">{s.name}</div>
                      {s.description && <div className="text-xs opacity-80 mb-2">{s.description}</div>}
                      <div className="text-xs space-y-0.5">
                        <div>⏱ {s.duration_minutes ?? "—"} min · 💰 {formatCRC(Number(price))}</div>
                        <div>🟡 {Math.round(s.commission_percent)}% comisión</div>
                        <div>📈 {stats.count} ventas / {formatCRC(stats.revenue, { decimals: 0 })} (30d)</div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </tbody>
          </table>
        </div>
      </TooltipProvider>
    </Card>
  );
}

function ServiceCard({
  s, category, stats, popular, onOpen,
}: {
  s: ServiceRow;
  category: ServiceCategory | null;
  stats: { count: number; revenue: number };
  popular: boolean;
  onOpen: () => void;
}) {
  const price = s.price_colones ?? s.default_price;
  const st = statusOf(s);
  const isPremium = /premium|vip|gold/i.test(s.name);
  return (
    <Card
      onClick={onOpen}
      className="group p-5 bg-card/80 border-border hover:border-gold/40 hover:shadow-[0_8px_30px_-12px_hsl(var(--gold)/0.35)] hover:-translate-y-0.5 transition-all cursor-pointer relative overflow-hidden"
    >
      <div className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 bg-gradient-to-br from-gold/5 to-transparent transition-opacity" />
      <div className="flex items-start justify-between gap-2 relative">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="h-9 w-9 rounded-lg flex items-center justify-center ring-1"
            style={{
              backgroundColor: `color-mix(in oklab, ${category?.color ?? "hsl(var(--gold))"} 12%, transparent)`,
              color: category?.color ?? "hsl(var(--gold))",
            }}
          >
            {categoryIcon(category?.slug, category?.name ?? s.category)}
          </div>
          <div className="min-w-0">
            <div className="font-display text-base text-foreground truncate flex items-center gap-1.5">
              {s.name}
              {popular && <Flame className="h-3.5 w-3.5 text-rose-400" />}
              {isPremium && <Sparkles className="h-3.5 w-3.5 text-gold" />}
            </div>
            <div className="text-xs text-muted-foreground truncate">{category?.name ?? s.category}</div>
          </div>
        </div>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ring-1 bg-background/40 shrink-0", st.ring, st.text)}>
          <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />
          {st.label}
        </span>
      </div>

      {s.description && <p className="mt-3 text-xs text-muted-foreground line-clamp-2 relative">{s.description}</p>}

      <div className="mt-4 grid grid-cols-3 gap-2 relative">
        <div className="rounded-md bg-background/40 ring-1 ring-border p-2 text-center">
          <div className="font-display text-sm text-gold">{formatCRC(price, { decimals: 0 })}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Precio</div>
        </div>
        <div className="rounded-md bg-background/40 ring-1 ring-border p-2 text-center">
          <div className="font-display text-sm text-foreground">{s.duration_minutes ?? "—"}<span className="text-xs text-muted-foreground">min</span></div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Duración</div>
        </div>
        <div className="rounded-md bg-gold/10 ring-1 ring-gold/30 p-2 text-center">
          <div className="font-display text-sm text-gold">{Math.round(s.commission_percent)}%</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Comisión</div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground relative">
        <div className="flex items-center gap-1"><BarChart3 className="h-3 w-3" />{stats.count} ventas (30d)</div>
        <div className="text-gold">{formatCRC(stats.revenue, { decimals: 0 })}</div>
      </div>
    </Card>
  );
}

function ServiceDrawer({
  s, category, stats, onEdit, onDuplicate, onSetStatus,
}: {
  s: ServiceRow;
  category: ServiceCategory | null;
  stats: { count: number; revenue: number };
  onEdit: () => void;
  onDuplicate: () => void;
  onSetStatus: (status: "online" | "internal" | "hidden" | "archived") => void;
}) {
  const price = s.price_colones ?? s.default_price;
  const avg = stats.count > 0 ? stats.revenue / stats.count : 0;
  const st = statusOf(s);
  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-3">
          <div
            className="h-12 w-12 rounded-xl flex items-center justify-center ring-1"
            style={{
              backgroundColor: `color-mix(in oklab, ${category?.color ?? "hsl(var(--gold))"} 15%, transparent)`,
              color: category?.color ?? "hsl(var(--gold))",
            }}
          >
            {categoryIcon(category?.slug, category?.name ?? s.category)}
          </div>
          <div className="min-w-0">
            <SheetTitle className="font-display text-xl truncate">{s.name}</SheetTitle>
            <SheetDescription className="flex items-center gap-2 flex-wrap">
              <span>{category?.name ?? s.category}</span>
              <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ring-1 bg-background/40", st.ring, st.text)}>
                <span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />
                {st.label}
              </span>
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="mt-4 flex items-center gap-2">
        <Button onClick={onEdit} size="sm" variant="outline"><Pencil className="h-4 w-4 mr-2" />Editar</Button>
        <Button onClick={onDuplicate} size="sm" variant="outline"><Copy className="h-4 w-4 mr-2" />Duplicar</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">Estado</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onSetStatus("online")}><Globe className="h-4 w-4 mr-2" />Activo online</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onSetStatus("internal")}><Eye className="h-4 w-4 mr-2" />Solo interno</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onSetStatus("hidden")}><EyeOff className="h-4 w-4 mr-2" />Ocultar</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onSetStatus("archived")}><Archive className="h-4 w-4 mr-2" />Archivar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Tabs defaultValue="general" className="mt-6">
        <TabsList className="grid grid-cols-4 w-full">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="pricing">Precios</TabsTrigger>
          <TabsTrigger value="barbers">Barberos</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-4 space-y-3">
          <Card className="p-4 bg-card/60">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Descripción</div>
            <p className="text-sm text-foreground">{s.description || "—"}</p>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Card className="p-3 bg-card/60">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Duración</div>
              <div className="font-display text-lg text-foreground">{s.duration_minutes ?? "—"} min</div>
            </Card>
            <Card className="p-3 bg-card/60">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Combo</div>
              <div className="font-display text-lg text-foreground">{s.is_combo ? "Sí" : "No"}</div>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="pricing" className="mt-4 space-y-3">
          <Card className="p-4 bg-card/60">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Precio</div>
            <div className="font-display text-2xl text-gold">{formatCRC(price)}</div>
          </Card>
          <Card className="p-4 bg-gold/5 ring-1 ring-gold/30">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Comisión barbero</div>
            <div className="font-display text-2xl text-gold">{Math.round(s.commission_percent)}%</div>
            <div className="text-xs text-muted-foreground mt-1">Al cobrar este servicio: {formatCRC(price * (s.commission_percent / 100))}</div>
          </Card>
        </TabsContent>

        <TabsContent value="barbers" className="mt-4">
          <Card className="p-6 bg-card/60 text-center text-sm text-muted-foreground">
            <Star className="h-6 w-6 text-gold mx-auto mb-2" />
            La asignación por barbero estará disponible próximamente.
          </Card>
        </TabsContent>

        <TabsContent value="analytics" className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Card className="p-3 bg-card/60">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Servicios (30d)</div>
              <div className="font-display text-2xl text-foreground">{stats.count}</div>
            </Card>
            <Card className="p-3 bg-card/60">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Ingresos (30d)</div>
              <div className="font-display text-2xl text-gold">{formatCRC(stats.revenue, { decimals: 0 })}</div>
            </Card>
            <Card className="p-3 bg-card/60 col-span-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Ticket promedio</div>
              <div className="font-display text-xl text-foreground">{formatCRC(avg, { decimals: 0 })}</div>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}

function CategoryCard({
  label, count, color, icon, active, onClick,
}: {
  label: string;
  count: number;
  color: string;
  icon?: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "text-left p-4 rounded-lg border transition-all relative overflow-hidden group",
        active
          ? "border-gold bg-gold/5 shadow-[0_0_20px_-8px_hsl(var(--gold)/0.5)]"
          : "border-border bg-card/80 hover:border-gold/40 hover:bg-muted/30",
      )}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{ background: `radial-gradient(circle at top right, ${color}22, transparent 60%)` }}
      />
      <div className="flex items-center gap-2 mb-2 relative">
        <span
          className="h-7 w-7 rounded-md flex items-center justify-center ring-1"
          style={{
            backgroundColor: `color-mix(in oklab, ${color} 15%, transparent)`,
            color,
          }}
        >
          {icon}
        </span>
        <span className="text-sm font-medium text-foreground truncate">{label}</span>
      </div>
      <div className="text-2xl font-display text-foreground relative">{count}</div>
    </button>
  );
}

interface ServiceFormValues {
  name: string;
  categorySlug: string;
  category_id: string | null;
  description: string | null;
  price_colones: number;
  duration_minutes: number | null;
  commission_percent: number;
  is_active: boolean;
  online_booking: boolean;
  visible_in_agenda: boolean;
  color_tag: string | null;
  is_combo: boolean;
}

function ServiceForm({
  initial, categories, pending, onSubmit,
}: {
  initial: ServiceRow | null;
  categories: ServiceCategory[];
  pending: boolean;
  onSubmit: (v: ServiceFormValues) => void;
}) {
  const t = useT();
  const [name, setName] = useState(initial?.name ?? "");
  const [categoryId, setCategoryId] = useState<string>(
    initial?.category_id ??
      categories.find((c) => c.slug === initial?.category)?.id ??
      categories[0]?.id ??
      "",
  );
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState<string>(
    String(initial?.price_colones ?? initial?.default_price ?? 0),
  );
  const [duration, setDuration] = useState<string>(
    initial?.duration_minutes != null ? String(initial.duration_minutes) : "30",
  );
  const [commission, setCommission] = useState<string>(
    String(initial?.commission_percent ?? 35),
  );
  const [active, setActive] = useState<boolean>(initial?.is_active ?? true);
  const [onlineBooking, setOnlineBooking] = useState<boolean>(initial?.online_booking ?? true);
  const [inAgenda, setInAgenda] = useState<boolean>(initial?.visible_in_agenda ?? true);
  const [isCombo, setIsCombo] = useState<boolean>(initial?.is_combo ?? false);
  const [colorTag, setColorTag] = useState<string>(initial?.color_tag ?? "");

  return (
    <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{initial ? t("services_edit") : t("services_new")}</DialogTitle>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const priceNum = Number(price);
          const cat = categories.find((c) => c.id === categoryId);
          if (!name.trim() || !cat || !Number.isFinite(priceNum) || priceNum < 0) {
            toast.error(t("services_failed"));
            return;
          }
          const commissionNum = Math.max(0, Math.min(100, Number(commission) || 0));
          onSubmit({
            name: name.trim(),
            categorySlug: cat.slug,
            category_id: cat.id,
            description: description.trim() || null,
            price_colones: priceNum,
            duration_minutes: duration ? Math.max(0, Math.round(Number(duration))) : null,
            commission_percent: commissionNum,
            is_active: active,
            online_booking: onlineBooking,
            visible_in_agenda: inAgenda,
            color_tag: colorTag || null,
            is_combo: isCombo,
          });
        }}
        className="space-y-4"
      >
        <div className="space-y-2">
          <Label>{t("services_name")}</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="space-y-2">
          <Label>{t("services_category")}</Label>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger>
              <SelectValue placeholder={t("services_categoryPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {categories
                .filter((c) => c.is_active)
                .map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>{t("services_descriptionLabel")}</Label>
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-2">
            <Label>{t("services_priceCRC")}</Label>
            <Input type="number" min="0" step="1" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>{t("services_duration")}</Label>
            <Input type="number" min="0" value={duration} onChange={(e) => setDuration(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>{t("services_commission")}</Label>
            <Input type="number" min="0" max="100" step="0.5" value={commission} onChange={(e) => setCommission(e.target.value)} />
          </div>
        </div>
        <div className="space-y-2">
          <Label>{t("services_colorTag")}</Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={colorTag || "#d4a574"}
              onChange={(e) => setColorTag(e.target.value)}
              className="h-10 w-16 rounded border border-border bg-card cursor-pointer"
            />
            <Input value={colorTag} onChange={(e) => setColorTag(e.target.value)} placeholder="#d4a574" className="flex-1" />
            {colorTag && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setColorTag("")}>
                {t("clear") ?? "—"}
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
          <ToggleRow label={t("active")} checked={active} onChange={setActive} />
          <ToggleRow label={t("services_online")} checked={onlineBooking} onChange={setOnlineBooking} />
          <ToggleRow label={t("services_inAgenda")} checked={inAgenda} onChange={setInAgenda} />
          <ToggleRow label={t("services_isCombo")} checked={isCombo} onChange={setIsCombo} />
        </div>

        <DialogFooter>
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? t("saving") : initial ? t("save") : t("add")}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ToggleRow({
  label, checked, onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 p-3 rounded-md border border-border bg-card cursor-pointer">
      <span className="text-sm">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}
