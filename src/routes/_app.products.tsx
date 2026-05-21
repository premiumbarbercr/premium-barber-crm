import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Plus,
  Package,
  Pencil,
  Trash2,
  Upload,
  Search,
  Sparkles,
  TrendingUp,
  AlertTriangle,
  Crown,
  Boxes,
  Receipt,
  Flame,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import { formatCRC } from "@/lib/currency";
import { ImportCatalogDialog } from "@/components/ImportCatalogDialog";
import { AnimatedNumber } from "@/components/AnimatedNumber";

export const Route = createFileRoute("/_app/products")({
  component: ProductsCatalog,
});

const PRODUCT_CATEGORIES = ["cabello", "barba", "cara", "otros"] as const;
type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  product_type: string | null;
  description: string | null;
  price_colones: number | null;
  price: number | null;
  stock_qty: number;
  low_stock_threshold: number;
  is_active: boolean;
}

type StockFilter = "all" | "in_stock" | "low" | "out";

function todayCRStartISO(): string {
  const now = new Date();
  const cr = new Date(now.toLocaleString("en-US", { timeZone: "America/Costa_Rica" }));
  cr.setHours(0, 0, 0, 0);
  return cr.toISOString();
}

function ProductsCatalog() {
  const { hasRole } = useAuth();
  const t = useT();
  const isAdmin = hasRole("admin");
  const isReception = hasRole("receptionist");
  const canManageStock = isAdmin || isReception;
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<"all" | ProductCategory>("all");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [activeBrand, setActiveBrand] = useState<string>("all");
  const qc = useQueryClient();

  const { data: products, isLoading } = useQuery({
    queryKey: ["products"],
    queryFn: async (): Promise<ProductRow[]> => {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id, name, brand, category, product_type, description, price_colones, price, stock_qty, low_stock_threshold, is_active",
        )
        .order("category")
        .order("name");
      if (error) throw error;
      return (data ?? []) as unknown as ProductRow[];
    },
  });

  // Live retail KPIs from closed_sale_items (today)
  const todayISO = todayCRStartISO();
  const kpis = useQuery({
    queryKey: ["products_kpis_today", todayISO],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("closed_sale_items")
        .select("kind, label, line_total, qty, commission_amount, created_at")
        .eq("kind", "product")
        .gte("created_at", todayISO);
      if (error) throw error;
      const rows = data ?? [];
      const revenue = rows.reduce((s, r) => s + Number(r.line_total ?? 0), 0);
      const units = rows.reduce((s, r) => s + Number(r.qty ?? 0), 0);
      const commission = rows.reduce((s, r) => s + Number(r.commission_amount ?? 0), 0);
      const counts = new Map<string, number>();
      for (const r of rows) {
        const k = r.label ?? "—";
        counts.set(k, (counts.get(k) ?? 0) + Number(r.qty ?? 0));
      }
      const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
      const avgTicket = units > 0 ? revenue / units : 0;
      return {
        revenue,
        units,
        commission,
        avgTicket,
        topProduct: top?.[0] ?? null,
        topProductUnits: top?.[1] ?? 0,
      };
    },
    refetchInterval: 60_000,
  });

  const upsertProduct = useMutation({
    mutationFn: async (p: {
      id?: string;
      name: string;
      brand: string | null;
      category: ProductCategory;
      product_type: string | null;
      description: string | null;
      price_colones: number | null;
      stock_qty: number;
      low_stock_threshold: number;
      is_active?: boolean;
    }) => {
      if (p.id) {
        const { error } = await supabase
          .from("products")
          .update({
            name: p.name,
            brand: p.brand,
            category: p.category,
            product_type: p.product_type,
            description: p.description,
            price_colones: p.price_colones,
            stock_qty: p.stock_qty,
            low_stock_threshold: p.low_stock_threshold,
            is_active: p.is_active ?? true,
          } as never)
          .eq("id", p.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("products").insert({
          name: p.name,
          brand: p.brand,
          category: p.category,
          product_type: p.product_type,
          description: p.description,
          price_colones: p.price_colones,
          stock_qty: p.stock_qty,
          low_stock_threshold: p.low_stock_threshold,
        } as never);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      setCreateOpen(false);
      setEditing(null);
      toast.success(t("products_added"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("products_failed")),
  });

  const toggleActive = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase
        .from("products")
        .update({ is_active: active })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }),
  });

  const deleteProduct = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("products").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(t("products_deleted"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("products_failed")),
  });

  const updateStock = useMutation({
    mutationFn: async ({
      id,
      stock_qty,
      low_stock_threshold,
    }: {
      id: string;
      stock_qty: number;
      low_stock_threshold: number;
    }) => {
      const { error } = await supabase
        .from("products")
        .update({ stock_qty, low_stock_threshold } as never)
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      toast.success(t("products_stockUpdated"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Error"),
  });

  // Aggregations
  const allProducts = products ?? [];
  const brands = useMemo(() => {
    const s = new Set<string>();
    for (const p of allProducts) if (p.brand) s.add(p.brand);
    return Array.from(s).sort();
  }, [allProducts]);

  const categoryCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of allProducts) c[p.category] = (c[p.category] ?? 0) + 1;
    return c;
  }, [allProducts]);

  const lowStockList = useMemo(
    () =>
      allProducts
        .filter((p) => p.is_active && (p.stock_qty ?? 0) <= (p.low_stock_threshold ?? 3))
        .sort((a, b) => (a.stock_qty ?? 0) - (b.stock_qty ?? 0))
        .slice(0, 6),
    [allProducts],
  );

  const inventoryValue = useMemo(
    () =>
      allProducts.reduce(
        (s, p) => s + Number(p.price_colones ?? p.price ?? 0) * Number(p.stock_qty ?? 0),
        0,
      ),
    [allProducts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allProducts.filter((p) => {
      if (activeCategory !== "all" && p.category !== activeCategory) return false;
      if (activeBrand !== "all" && (p.brand ?? "") !== activeBrand) return false;
      const stock = p.stock_qty ?? 0;
      const thr = p.low_stock_threshold ?? 3;
      if (stockFilter === "out" && stock !== 0) return false;
      if (stockFilter === "low" && !(stock > 0 && stock <= thr)) return false;
      if (stockFilter === "in_stock" && stock <= thr) return false;
      if (q) {
        const hay = `${p.name} ${p.brand ?? ""} ${p.product_type ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allProducts, search, activeCategory, activeBrand, stockFilter]);

  const k = kpis.data;

  return (
    <div className="space-y-6">
      {/* Cinematic header */}
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-br from-background via-card to-background p-6 md:p-8">
        <div className="absolute -top-20 -right-20 h-60 w-60 rounded-full bg-gold/10 blur-3xl" />
        <div className="absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-gold/5 blur-3xl" />
        <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-5">
          <div>
            <div className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.25em] text-gold/80 mb-2">
              <Sparkles className="h-3 w-3" /> Premium Retail
            </div>
            <h1 className="font-display text-3xl md:text-4xl text-foreground leading-tight">
              {t("products_title")}
            </h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-xl">
              {t("products_subtitle")}
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4 mr-2" />
                {t("import_button")}
              </Button>
              <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                <DialogTrigger asChild>
                  <Button className="bg-gradient-to-r from-gold to-amber-400 text-black hover:opacity-90 shadow-[0_0_24px_-6px_hsl(var(--gold)/0.6)]">
                    <Plus className="h-4 w-4 mr-2" />
                    {t("products_add")}
                  </Button>
                </DialogTrigger>
                <ProductFormDialog
                  initial={null}
                  onSubmit={(values) => upsertProduct.mutate(values)}
                  pending={upsertProduct.isPending}
                />
              </Dialog>
            </div>
          )}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          icon={<Receipt className="h-4 w-4" />}
          label="Ventas hoy"
          value={k ? formatCRC(k.revenue) : "—"}
          accent
        />
        <KpiCard
          icon={<ShoppingBag className="h-4 w-4" />}
          label="Productos vendidos"
          value={k ? <AnimatedNumber value={k.units} /> : "—"}
        />
        <KpiCard
          icon={<TrendingUp className="h-4 w-4" />}
          label="Ticket promedio"
          value={k ? formatCRC(k.avgTicket) : "—"}
        />
        <KpiCard
          icon={<Crown className="h-4 w-4" />}
          label="Producto top"
          value={
            k?.topProduct ? (
              <span className="truncate block" title={k.topProduct}>
                {k.topProduct}
              </span>
            ) : (
              "—"
            )
          }
          subtitle={k?.topProductUnits ? `${k.topProductUnits} und.` : undefined}
        />
      </div>

      {/* Main 3-column grid */}
      <div className="grid lg:grid-cols-[240px_minmax(0,1fr)_300px] gap-5">
        {/* LEFT: filters */}
        <aside className="space-y-4">
          <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
              Categorías
            </div>
            <div className="space-y-1">
              <FilterPill
                active={activeCategory === "all"}
                onClick={() => setActiveCategory("all")}
                label="Todas"
                count={allProducts.length}
              />
              {PRODUCT_CATEGORIES.map((c) => (
                <FilterPill
                  key={c}
                  active={activeCategory === c}
                  onClick={() => setActiveCategory(c)}
                  label={t(`products_cat_${c}` as never) ?? c}
                  count={categoryCounts[c] ?? 0}
                />
              ))}
            </div>
          </Card>

          <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
              Inventario
            </div>
            <div className="space-y-1">
              {(
                [
                  ["all", "Todo"],
                  ["in_stock", "En stock"],
                  ["low", "Stock bajo"],
                  ["out", "Agotados"],
                ] as Array<[StockFilter, string]>
              ).map(([k2, label]) => (
                <FilterPill
                  key={k2}
                  active={stockFilter === k2}
                  onClick={() => setStockFilter(k2)}
                  label={label}
                />
              ))}
            </div>
          </Card>

          {brands.length > 0 && (
            <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
                Marcas
              </div>
              <div className="space-y-1 max-h-56 overflow-auto pr-1">
                <FilterPill
                  active={activeBrand === "all"}
                  onClick={() => setActiveBrand("all")}
                  label="Todas"
                />
                {brands.map((b) => (
                  <FilterPill
                    key={b}
                    active={activeBrand === b}
                    onClick={() => setActiveBrand(b)}
                    label={b}
                  />
                ))}
              </div>
            </Card>
          )}
        </aside>

        {/* CENTER: catalog */}
        <section className="space-y-4 min-w-0">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, marca, tipo…"
              className="pl-9 bg-card/60 border-border/60 h-11"
            />
          </div>

          {isLoading ? (
            <Card className="p-12 text-center bg-card/40 border-dashed border-border">
              <p className="text-sm text-muted-foreground">{t("loading")}</p>
            </Card>
          ) : filtered.length === 0 ? (
            <Card className="p-12 text-center bg-gradient-to-b from-card to-card/40 border-dashed border-border">
              <Package className="h-10 w-10 text-gold/70 mx-auto mb-3" />
              <p className="font-display text-lg text-foreground mb-1">
                Empieza tu retail premium
              </p>
              <p className="text-sm text-muted-foreground mb-4 max-w-sm mx-auto">
                Agrega productos exclusivos para tus clientes y empieza a generar comisiones.
              </p>
              {isAdmin && (
                <Button
                  className="bg-gradient-to-r from-gold to-amber-400 text-black"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="h-4 w-4 mr-2" /> {t("products_add")}
                </Button>
              )}
            </Card>
          ) : (
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {filtered.map((p) => {
                const stock = p.stock_qty ?? 0;
                const threshold = p.low_stock_threshold ?? 3;
                const isOut = stock === 0;
                const isLow = stock > 0 && stock <= threshold;
                const displayPrice = p.price_colones ?? p.price;
                return (
                  <Card
                    key={p.id}
                    className={`group relative overflow-hidden p-5 bg-gradient-to-br from-card to-card/40 border-border/60 transition-all hover:-translate-y-0.5 hover:border-gold/40 hover:shadow-[0_8px_32px_-12px_hsl(var(--gold)/0.35)] ${
                      !p.is_active ? "opacity-50" : ""
                    }`}
                  >
                    {/* badges row */}
                    <div className="flex items-center gap-1.5 mb-3 flex-wrap">
                      {isOut && (
                        <Badge className="bg-destructive/15 text-destructive border-destructive/40 text-[10px]">
                          Agotado
                        </Badge>
                      )}
                      {isLow && (
                        <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/40 text-[10px]">
                          <Flame className="h-2.5 w-2.5 mr-1" /> Stock bajo
                        </Badge>
                      )}
                      {!isOut && !isLow && (
                        <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-[10px]">
                          {stock} en stock
                        </Badge>
                      )}
                      {p.brand && (
                        <Badge
                          variant="outline"
                          className="text-[10px] tracking-wider uppercase border-border/60 text-muted-foreground"
                        >
                          {p.brand}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div className="min-w-0">
                        <div className="font-display text-lg leading-snug text-foreground truncate">
                          {p.name}
                        </div>
                        {p.product_type && (
                          <div className="text-[11px] text-muted-foreground/80 mt-0.5 capitalize">
                            {p.product_type}
                          </div>
                        )}
                      </div>
                      {displayPrice != null && (
                        <div className="text-right shrink-0">
                          <div className="font-display text-gold text-lg leading-none">
                            {formatCRC(displayPrice)}
                          </div>
                        </div>
                      )}
                    </div>

                    {p.description && (
                      <p className="text-xs text-muted-foreground/90 mb-3 line-clamp-2">
                        {p.description}
                      </p>
                    )}

                    {/* stock controls */}
                    {canManageStock && (
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-border/40">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Inventario
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 w-7 px-0"
                            onClick={() =>
                              updateStock.mutate({
                                id: p.id,
                                stock_qty: Math.max(0, stock - 1),
                                low_stock_threshold: threshold,
                              })
                            }
                            disabled={stock === 0}
                          >
                            −
                          </Button>
                          <span className="min-w-8 text-center text-sm font-display text-foreground">
                            {stock}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 w-7 px-0"
                            onClick={() =>
                              updateStock.mutate({
                                id: p.id,
                                stock_qty: stock + 1,
                                low_stock_threshold: threshold,
                              })
                            }
                          >
                            +
                          </Button>
                        </div>
                      </div>
                    )}

                    {isAdmin && (
                      <div className="flex items-center gap-1 pt-2 mt-2 border-t border-border/40">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs"
                          onClick={() => setEditing(p)}
                        >
                          <Pencil className="h-3.5 w-3.5 mr-1" />
                          {t("edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-xs"
                          onClick={() => toggleActive.mutate({ id: p.id, active: !p.is_active })}
                        >
                          {p.is_active ? t("active") : t("inactive")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2 text-destructive hover:text-destructive ml-auto"
                          onClick={() => {
                            if (confirm(t("products_deleteConfirm"))) deleteProduct.mutate(p.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT: insights */}
        <aside className="space-y-4">
          <Card className="p-4 bg-gradient-to-br from-gold/10 via-card to-card border-gold/20">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-gold/90 mb-3">
              <Sparkles className="h-3 w-3" /> Comisión hoy
            </div>
            <div className="font-display text-2xl text-gold">
              {k ? formatCRC(k.commission) : "—"}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              Generada por ventas de productos
            </p>
          </Card>

          <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
              <Boxes className="h-3 w-3" /> Valor de inventario
            </div>
            <div className="font-display text-xl text-foreground">{formatCRC(inventoryValue)}</div>
            <p className="text-[11px] text-muted-foreground mt-1">
              {allProducts.length} productos · {allProducts.reduce((s, p) => s + p.stock_qty, 0)}{" "}
              unidades
            </p>
          </Card>

          <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                <AlertTriangle className="h-3 w-3 text-amber-400" /> Alertas de stock
              </div>
              <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">
                {lowStockList.length}
              </Badge>
            </div>
            {lowStockList.length === 0 ? (
              <p className="text-xs text-muted-foreground">Inventario saludable ✦</p>
            ) : (
              <ul className="space-y-2">
                {lowStockList.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between gap-2 text-xs border-b border-border/30 pb-2 last:border-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="text-foreground truncate">{p.name}</div>
                      {p.brand && (
                        <div className="text-[10px] text-muted-foreground truncate">{p.brand}</div>
                      )}
                    </div>
                    <Badge
                      className={
                        p.stock_qty === 0
                          ? "bg-destructive/15 text-destructive border-destructive/40 text-[10px]"
                          : "bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]"
                      }
                    >
                      {p.stock_qty}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>

      {/* Edit dialog */}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        {editing && (
          <ProductFormDialog
            initial={editing}
            onSubmit={(values) =>
              upsertProduct.mutate({ ...values, id: editing.id, is_active: editing.is_active })
            }
            pending={upsertProduct.isPending}
          />
        )}
      </Dialog>

      <ImportCatalogDialog
        kind="products"
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={() => qc.invalidateQueries({ queryKey: ["products"] })}
      />
    </div>
  );
}

/* ----------------------------- KPI + Pill ----------------------------- */

function KpiCard({
  icon,
  label,
  value,
  subtitle,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  accent?: boolean;
}) {
  return (
    <Card
      className={`relative overflow-hidden p-4 border-border/60 ${
        accent
          ? "bg-gradient-to-br from-gold/15 via-card to-card border-gold/30"
          : "bg-card/60 backdrop-blur"
      }`}
    >
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
        <span className={accent ? "text-gold" : "text-muted-foreground"}>{icon}</span>
        {label}
      </div>
      <div
        className={`font-display text-xl md:text-2xl truncate ${
          accent ? "text-gold" : "text-foreground"
        }`}
      >
        {value}
      </div>
      {subtitle && <div className="text-[10px] text-muted-foreground mt-1">{subtitle}</div>}
    </Card>
  );
}

function FilterPill({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-all ${
        active
          ? "bg-gold/15 text-gold border border-gold/40 shadow-[inset_0_0_12px_-6px_hsl(var(--gold)/0.6)]"
          : "text-muted-foreground hover:text-foreground hover:bg-muted/40 border border-transparent"
      }`}
    >
      <span className="capitalize truncate">{label}</span>
      {count != null && (
        <span
          className={`text-[10px] tabular-nums ${active ? "text-gold/90" : "text-muted-foreground/70"}`}
        >
          {count}
        </span>
      )}
    </button>
  );
}

/* ----------------------------- Form ----------------------------- */

interface ProductFormValues {
  name: string;
  brand: string | null;
  category: ProductCategory;
  product_type: string | null;
  description: string | null;
  price_colones: number | null;
  stock_qty: number;
  low_stock_threshold: number;
}

function ProductFormDialog({
  initial,
  onSubmit,
  pending,
}: {
  initial: ProductRow | null;
  onSubmit: (v: ProductFormValues) => void;
  pending: boolean;
}) {
  const t = useT();
  const [name, setName] = useState(initial?.name ?? "");
  const [brand, setBrand] = useState(initial?.brand ?? "");
  const [category, setCategory] = useState<ProductCategory>(
    (initial?.category as ProductCategory) ?? "cabello",
  );
  const [productType, setProductType] = useState(initial?.product_type ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState<string>(
    initial?.price_colones != null
      ? String(initial.price_colones)
      : initial?.price != null
        ? String(initial.price)
        : "",
  );
  const [stockQty, setStockQty] = useState<string>(String(initial?.stock_qty ?? 0));
  const [threshold, setThreshold] = useState<string>(String(initial?.low_stock_threshold ?? 3));

  return (
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <DialogTitle className="font-display text-2xl">
          {initial ? t("products_edit") : t("products_new")}
        </DialogTitle>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const priceNum = price ? Number(price) : null;
          if (price && (!Number.isFinite(priceNum) || (priceNum ?? 0) < 0)) {
            toast.error(t("products_invalidPrice"));
            return;
          }
          onSubmit({
            name: name.trim(),
            brand: brand.trim() || null,
            category,
            product_type: productType.trim() || null,
            description: description.trim() || null,
            price_colones: priceNum,
            stock_qty: Number(stockQty) || 0,
            low_stock_threshold: Number(threshold) || 0,
          });
        }}
        className="space-y-4"
      >
        <div className="space-y-2">
          <Label htmlFor="name">{t("products_name")}</Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="brand">{t("products_brand")}</Label>
            <Input id="brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="category">{t("products_category")}</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as ProductCategory)}>
              <SelectTrigger id="category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {t(`products_cat_${c}` as never) ?? c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="product_type">{t("products_type")}</Label>
            <Input
              id="product_type"
              value={productType}
              onChange={(e) => setProductType(e.target.value)}
              placeholder={t("products_typePlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="price">{t("products_priceCRC")}</Label>
            <Input
              id="price"
              type="number"
              min="0"
              step="1"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="stock_qty">{t("products_stock")}</Label>
            <Input
              id="stock_qty"
              type="number"
              min="0"
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="low_stock_threshold">{t("products_lowStockThreshold")}</Label>
            <Input
              id="low_stock_threshold"
              type="number"
              min="0"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">{t("products_description")}</Label>
          <Textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
        </div>
        <DialogFooter>
          <Button
            type="submit"
            disabled={pending}
            className="bg-gradient-to-r from-gold to-amber-400 text-black"
          >
            {pending ? t("saving") : initial ? t("save") : t("add")}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
