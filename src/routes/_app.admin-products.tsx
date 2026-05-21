import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { format } from "date-fns";
import {
  ArrowLeft,
  ShoppingBag,
  Receipt,
  TrendingUp,
  Sparkles,
  AlertTriangle,
  Package,
  Plus,
  Upload,
  Layers,
  ScanLine,
  Search,
  Crown,
  Flame,
  ShoppingCart,
  CreditCard,
  Send,
  Save,
  Trash2,
  BarChart3,
  Award,
} from "lucide-react";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { AnimatedNumber } from "@/components/AnimatedNumber";
import { formatCRC } from "@/lib/currency";

const searchSchema = z.object({
  from: z.string().optional().default(""),
  to: z.string().optional().default(""),
  barberId: z.string().optional().default(""),
});

export const Route = createFileRoute("/_app/admin-products")({
  validateSearch: searchSchema,
  component: AdminProductsPage,
});

interface ProductSaleRow {
  id: string;
  sold_status: string;
  price_at_sale: number | null;
  confirmed_at: string | null;
  created_at: string;
  products: { id: string; name: string; brand: string | null } | null;
  sales_recommendations: {
    id: string;
    barber_id: string | null;
    confirmed_at: string | null;
    clients: { id: string; full_name: string } | null;
    barbers: { id: string; full_name: string } | null;
  } | null;
}

/* ---------------- Demo catalog (rendered immediately) ---------------- */

interface DemoProduct {
  id: string;
  name: string;
  brand: string;
  category: "cabello" | "barba" | "cara" | "otros";
  price: number;
  stock: number;
  threshold: number;
  commissionPct: number;
  aiRecommended?: boolean;
  emoji: string;
  gradient: string;
}

const DEMO_PRODUCTS: DemoProduct[] = [
  {
    id: "p1",
    name: "Matte Clay Pomade",
    brand: "House of Blades",
    category: "cabello",
    price: 14500,
    stock: 12,
    threshold: 4,
    commissionPct: 18,
    aiRecommended: true,
    emoji: "🪮",
    gradient: "from-amber-500/20 via-amber-500/5 to-transparent",
  },
  {
    id: "p2",
    name: "Argan Beard Oil",
    brand: "Wolf & Oak",
    category: "barba",
    price: 12900,
    stock: 5,
    threshold: 6,
    commissionPct: 22,
    aiRecommended: true,
    emoji: "🧔",
    gradient: "from-emerald-500/20 via-emerald-500/5 to-transparent",
  },
  {
    id: "p3",
    name: "Daily Strengthening Shampoo",
    brand: "Atlas Grooming",
    category: "cabello",
    price: 9800,
    stock: 18,
    threshold: 5,
    commissionPct: 15,
    emoji: "🧴",
    gradient: "from-sky-500/20 via-sky-500/5 to-transparent",
  },
  {
    id: "p4",
    name: "Texture Sea Salt Spray",
    brand: "Black District",
    category: "cabello",
    price: 11500,
    stock: 3,
    threshold: 5,
    commissionPct: 20,
    aiRecommended: true,
    emoji: "🌊",
    gradient: "from-violet-500/20 via-violet-500/5 to-transparent",
  },
  {
    id: "p5",
    name: "Cooling After-Shave Balm",
    brand: "Wolf & Oak",
    category: "cara",
    price: 13200,
    stock: 9,
    threshold: 4,
    commissionPct: 19,
    emoji: "❄️",
    gradient: "from-cyan-500/20 via-cyan-500/5 to-transparent",
  },
  {
    id: "p6",
    name: "Signature Eau de Barbier",
    brand: "Maison Royale",
    category: "otros",
    price: 28500,
    stock: 7,
    threshold: 3,
    commissionPct: 25,
    aiRecommended: true,
    emoji: "🥃",
    gradient: "from-rose-500/20 via-rose-500/5 to-transparent",
  },
  {
    id: "p7",
    name: "Charcoal Face Wash",
    brand: "Atlas Grooming",
    category: "cara",
    price: 8900,
    stock: 14,
    threshold: 5,
    commissionPct: 16,
    emoji: "🪨",
    gradient: "from-slate-500/20 via-slate-500/5 to-transparent",
  },
  {
    id: "p8",
    name: "Beard Sculpt Wax",
    brand: "House of Blades",
    category: "barba",
    price: 10800,
    stock: 0,
    threshold: 4,
    commissionPct: 18,
    emoji: "🪒",
    gradient: "from-orange-500/20 via-orange-500/5 to-transparent",
  },
];

const CATEGORIES = [
  { id: "all", label: "Todos" },
  { id: "cabello", label: "Cabello" },
  { id: "barba", label: "Barba" },
  { id: "cara", label: "Cara" },
  { id: "otros", label: "Premium" },
] as const;

const DEMO_BARBERS = [
  { id: "b1", name: "Diego R.", revenue: 84500, conv: 0.42 },
  { id: "b2", name: "Andrés M.", revenue: 62300, conv: 0.34 },
  { id: "b3", name: "Sebastián V.", revenue: 37700, conv: 0.21 },
];

const TOP_SELLERS = [
  { name: "Argan Beard Oil", units: 14, revenue: 180600 },
  { name: "Matte Clay Pomade", units: 11, revenue: 159500 },
  { name: "Texture Sea Salt Spray", units: 8, revenue: 92000 },
  { name: "Signature Eau de Barbier", units: 4, revenue: 114000 },
];

function AdminProductsPage() {
  const t = useT();
  const { hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const { from, to, barberId } = Route.useSearch();

  const [search, setSearch] = useState("");
  const [activeCat, setActiveCat] = useState<string>("all");
  const [activeBarber, setActiveBarber] = useState<string>("all");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<DemoProduct | null>(null);
  const [detail, setDetail] = useState<DemoProduct | null>(null);
  const [posBarber, setPosBarber] = useState<string>("b1");
  const [posClient, setPosClient] = useState<string>("walk-in");
  const [posPayment, setPosPayment] = useState<string>("card");

  const { data: realSales } = useQuery({
    queryKey: ["admin-products-list", from, to, barberId],
    enabled: isAdmin && !!from && !!to,
    queryFn: async (): Promise<ProductSaleRow[]> => {
      let q = supabase
        .from("sales_recommendation_items")
        .select(
          "id, sold_status, price_at_sale, confirmed_at, created_at, products(id, name, brand), sales_recommendations!inner(id, barber_id, confirmed_at, status, clients(id, full_name), barbers:barber_id(id, full_name))",
        )
        .eq("sales_recommendations.status", "confirmed")
        .gte("sales_recommendations.confirmed_at", from)
        .lte("sales_recommendations.confirmed_at", to)
        .order("created_at", { ascending: false });
      if (barberId) q = q.eq("sales_recommendations.barber_id", barberId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as ProductSaleRow[];
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return DEMO_PRODUCTS.filter((p) => {
      if (activeCat !== "all" && p.category !== activeCat) return false;
      if (q && !`${p.name} ${p.brand}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [search, activeCat]);

  const lowStock = DEMO_PRODUCTS.filter((p) => p.stock > 0 && p.stock <= p.threshold);
  const outOfStock = DEMO_PRODUCTS.filter((p) => p.stock === 0);

  // POS calculations
  const cartItems = Object.entries(cart)
    .map(([id, qty]) => {
      const p = DEMO_PRODUCTS.find((x) => x.id === id);
      return p ? { product: p, qty } : null;
    })
    .filter((x): x is { product: DemoProduct; qty: number } => !!x);
  const subtotal = cartItems.reduce((s, c) => s + c.product.price * c.qty, 0);
  const iva = Math.round(subtotal * 0.13);
  const total = subtotal + iva;

  function addToCart(id: string) {
    setCart((c) => ({ ...c, [id]: (c[id] ?? 0) + 1 }));
  }
  function removeFromCart(id: string) {
    setCart((c) => {
      const next = { ...c };
      delete next[id];
      return next;
    });
  }

  // KPI numbers (real if available, otherwise demo)
  const realRevenue =
    realSales?.reduce((s, r) => s + Number(r.price_at_sale ?? 0), 0) ?? 0;
  const kpiRevenue = realRevenue > 0 ? realRevenue : 184500;
  const kpiUnits = realSales?.length ?? 23;
  const kpiCommission = Math.round(kpiRevenue * 0.22);
  const kpiLow = lowStock.length + outOfStock.length;

  if (!isAdmin) return <Navigate to="/dashboard" />;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={t("perf_productsListTitle")}
        subtitle="Centro retail premium · POS · inventario · IA"
        actions={
          <Link
            to="/my-performance"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-gold"
          >
            <ArrowLeft className="h-4 w-4" /> {t("back")}
          </Link>
        }
      />

      {/* 1. KPI section */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          icon={<Receipt className="h-4 w-4" />}
          label="Ventas hoy"
          value={formatCRC(kpiRevenue)}
          trend="+12.4%"
          accent
        />
        <KpiCard
          icon={<ShoppingBag className="h-4 w-4" />}
          label="Productos vendidos"
          value={<AnimatedNumber value={kpiUnits} />}
          trend="+8 vs ayer"
        />
        <KpiCard
          icon={<TrendingUp className="h-4 w-4" />}
          label="Comisión generada"
          value={formatCRC(kpiCommission)}
          trend="+₡4.800"
        />
        <KpiCard
          icon={<AlertTriangle className="h-4 w-4" />}
          label="Inventario bajo"
          value={<AnimatedNumber value={kpiLow} />}
          trend={`${outOfStock.length} agotados`}
          warn
        />
      </div>

      {/* 2. Toolbar */}
      <Card className="p-3 md:p-4 bg-card/60 backdrop-blur border-border/60">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="flex-1 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto, marca, tipo…"
                className="pl-9 bg-background/50 border-border/60 h-10"
              />
            </div>
            <Select value={activeCat} onValueChange={setActiveCat}>
              <SelectTrigger className="w-full sm:w-44 h-10 bg-background/50">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={activeBarber} onValueChange={setActiveBarber}>
              <SelectTrigger className="w-full sm:w-44 h-10 bg-background/50">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los barberos</SelectItem>
                {DEMO_BARBERS.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Dialog open={createOpen} onOpenChange={setCreateOpen}>
              <DialogTrigger asChild>
                <Button className="bg-gradient-to-r from-gold to-amber-400 text-black hover:opacity-90 shadow-[0_0_24px_-6px_hsl(var(--gold)/0.6)]">
                  <Plus className="h-4 w-4 mr-1" /> Agregar producto
                </Button>
              </DialogTrigger>
              <ProductFormDialog initial={null} onClose={() => setCreateOpen(false)} />
            </Dialog>
            <Button variant="outline">
              <Upload className="h-4 w-4 mr-1" /> Importar Excel
            </Button>
            <Button variant="outline">
              <Layers className="h-4 w-4 mr-1" /> Crear combo
            </Button>
            <Button variant="outline">
              <ScanLine className="h-4 w-4 mr-1" /> Escanear código
            </Button>
          </div>
        </div>
      </Card>

      {/* Main grid: catalog + POS */}
      <div className="grid xl:grid-cols-[minmax(0,1fr)_340px] gap-5">
        {/* 3. Product grid */}
        <section className="space-y-4 min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
            {filtered.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                onAdd={() => addToCart(p.id)}
                onEdit={() => setEditing(p)}
                onView={() => setDetail(p)}
              />
            ))}
          </div>

          {/* 5. Analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
            <Card className="p-5 bg-gradient-to-br from-card to-card/40 border-border/60">
              <div className="flex items-center gap-2 mb-4">
                <BarChart3 className="h-4 w-4 text-gold" />
                <h3 className="font-display text-base text-foreground">Top productos</h3>
              </div>
              <div className="space-y-3">
                {TOP_SELLERS.map((s, i) => {
                  const max = TOP_SELLERS[0].revenue;
                  const pct = (s.revenue / max) * 100;
                  return (
                    <div key={s.name}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-foreground">
                          <span className="text-muted-foreground mr-1">#{i + 1}</span>
                          {s.name}
                        </span>
                        <span className="font-display text-gold">{formatCRC(s.revenue)}</span>
                      </div>
                      <div className="h-2 rounded-full bg-muted/40 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-gold to-amber-400 rounded-full transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">
                        {s.units} unidades
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card className="p-5 bg-gradient-to-br from-card to-card/40 border-border/60">
              <div className="flex items-center gap-2 mb-4">
                <Award className="h-4 w-4 text-gold" />
                <h3 className="font-display text-base text-foreground">Conversión por barbero</h3>
              </div>
              <div className="space-y-4">
                {DEMO_BARBERS.map((b) => (
                  <div key={b.id} className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-gradient-to-br from-gold/30 to-amber-700/20 border border-gold/40 flex items-center justify-center text-xs font-display text-gold">
                      {b.name
                        .split(" ")
                        .map((s) => s[0])
                        .join("")}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-foreground truncate">{b.name}</span>
                        <span className="text-muted-foreground">
                          {Math.round(b.conv * 100)}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted/40 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300"
                          style={{ width: `${b.conv * 100}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">
                        {formatCRC(b.revenue)} en ventas
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 bg-gradient-to-br from-violet-500/10 via-card to-card border-violet-500/20 lg:col-span-2">
              <div className="flex items-center gap-2 mb-4">
                <Sparkles className="h-4 w-4 text-violet-300" />
                <h3 className="font-display text-base text-foreground">Ventas IA</h3>
                <Badge className="ml-auto bg-violet-500/15 text-violet-300 border-violet-500/30">
                  +38% conversión
                </Badge>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: "Recomendaciones IA", value: 47, sub: "esta semana" },
                  { label: "Aceptadas", value: 18, sub: "38.3%" },
                  { label: "Ingresos IA", value: formatCRC(241800), sub: "+12% vs prom." },
                  { label: "Top sugerido", value: "Beard Oil", sub: "8 ventas" },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3"
                  >
                    <div className="text-[10px] uppercase tracking-widest text-violet-300/80">
                      {s.label}
                    </div>
                    <div className="font-display text-lg text-foreground mt-1">{s.value}</div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">{s.sub}</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* 6. Inventory alerts */}
          <Card className="p-5 bg-gradient-to-br from-amber-500/10 via-card to-card border-amber-500/20">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <h3 className="font-display text-base text-foreground">
                Alertas de inventario
              </h3>
              <Badge className="ml-auto bg-amber-500/15 text-amber-400 border-amber-500/30">
                {lowStock.length + outOfStock.length}
              </Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {[...outOfStock, ...lowStock].map((p) => {
                const isOut = p.stock === 0;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-3 rounded-lg border p-3 ${
                      isOut
                        ? "border-destructive/40 bg-destructive/5"
                        : "border-amber-500/30 bg-amber-500/5"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isOut
                            ? "bg-destructive animate-pulse"
                            : "bg-amber-400 animate-pulse"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-sm text-foreground truncate">{p.name}</div>
                        <div className="text-[10px] text-muted-foreground">{p.brand}</div>
                      </div>
                    </div>
                    <Badge
                      className={
                        isOut
                          ? "bg-destructive/15 text-destructive border-destructive/40"
                          : "bg-amber-500/15 text-amber-400 border-amber-500/40"
                      }
                    >
                      {isOut ? "Agotado" : `${p.stock} und.`}
                    </Badge>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Real history if there is any */}
          {realSales && realSales.length > 0 && (
            <Card className="p-5 bg-card border-border/60">
              <h3 className="font-display text-base text-foreground mb-3">
                Historial de ventas
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
                      <th className="text-left py-2 pr-3">Producto</th>
                      <th className="text-left py-2 pr-3">Cliente</th>
                      <th className="text-left py-2 pr-3">Barbero</th>
                      <th className="text-left py-2 pr-3">Fecha</th>
                      <th className="text-right py-2">Precio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {realSales.map((row) => {
                      const sr = row.sales_recommendations;
                      const date =
                        row.confirmed_at ?? sr?.confirmed_at ?? row.created_at;
                      return (
                        <tr key={row.id} className="border-b border-border/40">
                          <td className="py-2 pr-3 text-foreground">
                            {row.products?.name ?? "—"}
                          </td>
                          <td className="py-2 pr-3 text-muted-foreground">
                            {sr?.clients?.full_name ?? "—"}
                          </td>
                          <td className="py-2 pr-3 text-muted-foreground">
                            {sr?.barbers?.full_name ?? "—"}
                          </td>
                          <td className="py-2 pr-3 text-muted-foreground">
                            {format(new Date(date), "PP p")}
                          </td>
                          <td className="py-2 text-right font-display text-gold">
                            {formatCRC(Number(row.price_at_sale ?? 0))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </section>

        {/* 4. POS panel */}
        <aside className="xl:sticky xl:top-4 h-fit space-y-3">
          <Card className="p-5 bg-gradient-to-br from-card via-card to-background border-gold/20 shadow-[0_8px_40px_-16px_hsl(var(--gold)/0.4)]">
            <div className="flex items-center gap-2 mb-4">
              <ShoppingCart className="h-4 w-4 text-gold" />
              <h3 className="font-display text-base text-foreground">Punto de venta</h3>
              <Badge className="ml-auto bg-gold/15 text-gold border-gold/30 text-[10px]">
                {cartItems.length} ítems
              </Badge>
            </div>

            <div className="space-y-2 max-h-64 overflow-auto pr-1 mb-3">
              {cartItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/60 p-5 text-center">
                  <ShoppingCart className="h-6 w-6 text-muted-foreground/50 mx-auto mb-2" />
                  <p className="text-xs text-muted-foreground">
                    Agrega productos para iniciar una venta
                  </p>
                </div>
              ) : (
                cartItems.map(({ product, qty }) => (
                  <div
                    key={product.id}
                    className="flex items-center gap-2 rounded-md border border-border/40 p-2 bg-background/40"
                  >
                    <div className="text-lg">{product.emoji}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-foreground truncate">{product.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {qty} × {formatCRC(product.price)}
                      </div>
                    </div>
                    <div className="text-xs font-display text-gold">
                      {formatCRC(product.price * qty)}
                    </div>
                    <button
                      onClick={() => removeFromCart(product.id)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-1 text-xs border-t border-border/40 pt-3">
              <Row label="Subtotal" value={formatCRC(subtotal)} />
              <Row label="IVA 13%" value={formatCRC(iva)} />
              <div className="flex items-center justify-between pt-2 mt-1 border-t border-border/40">
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  Total
                </span>
                <span className="font-display text-2xl text-gold">{formatCRC(total)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 mt-4">
              <div className="space-y-1">
                <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  Barbero
                </Label>
                <Select value={posBarber} onValueChange={setPosBarber}>
                  <SelectTrigger className="h-9 bg-background/50">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DEMO_BARBERS.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  Cliente
                </Label>
                <Select value={posClient} onValueChange={setPosClient}>
                  <SelectTrigger className="h-9 bg-background/50">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="walk-in">Walk-in</SelectItem>
                    <SelectItem value="c1">Carlos Mora</SelectItem>
                    <SelectItem value="c2">Daniela Soto</SelectItem>
                    <SelectItem value="c3">Manuel Vargas</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  Pago
                </Label>
                <Select value={posPayment} onValueChange={setPosPayment}>
                  <SelectTrigger className="h-9 bg-background/50">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="card">Tarjeta</SelectItem>
                    <SelectItem value="cash">Efectivo</SelectItem>
                    <SelectItem value="sinpe">SINPE Móvil</SelectItem>
                    <SelectItem value="transfer">Transferencia</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 mt-4">
              <Button
                className="bg-gradient-to-r from-gold to-amber-400 text-black hover:opacity-90"
                disabled={cartItems.length === 0}
              >
                <CreditCard className="h-4 w-4 mr-1" /> Cobrar {formatCRC(total)}
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" disabled={cartItems.length === 0}>
                  <Send className="h-4 w-4 mr-1" /> Enviar a caja
                </Button>
                <Button variant="outline" disabled={cartItems.length === 0}>
                  <Save className="h-4 w-4 mr-1" /> Guardar
                </Button>
              </div>
            </div>
          </Card>

          <Card className="p-4 bg-card/60 backdrop-blur border-border/60">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
              <Crown className="h-3 w-3 text-gold" /> Top barbero hoy
            </div>
            <div className="font-display text-lg text-foreground">{DEMO_BARBERS[0].name}</div>
            <div className="text-xs text-gold">{formatCRC(DEMO_BARBERS[0].revenue)}</div>
          </Card>
        </aside>
      </div>

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && (
          <ProductFormDialog initial={editing} onClose={() => setEditing(null)} />
        )}
      </Dialog>

      {/* Detail dialog */}
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        {detail && (
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="font-display text-2xl">{detail.name}</DialogTitle>
            </DialogHeader>
            <div
              className={`h-40 rounded-xl bg-gradient-to-br ${detail.gradient} border border-border/60 flex items-center justify-center text-6xl`}
            >
              {detail.emoji}
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <Detail label="Marca" value={detail.brand} />
              <Detail label="Categoría" value={detail.category} />
              <Detail label="Precio" value={formatCRC(detail.price)} />
              <Detail label="Stock" value={`${detail.stock} und.`} />
              <Detail label="Comisión" value={`${detail.commissionPct}%`} />
              <Detail
                label="IA"
                value={detail.aiRecommended ? "Recomendado" : "—"}
              />
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

/* ---------------- Components ---------------- */

function KpiCard({
  icon,
  label,
  value,
  trend,
  accent,
  warn,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  trend?: string;
  accent?: boolean;
  warn?: boolean;
}) {
  return (
    <Card
      className={`relative overflow-hidden p-4 transition-all hover:-translate-y-0.5 ${
        accent
          ? "bg-gradient-to-br from-gold/15 via-card to-card border-gold/30 shadow-[0_8px_28px_-12px_hsl(var(--gold)/0.4)]"
          : warn
            ? "bg-gradient-to-br from-amber-500/10 via-card to-card border-amber-500/30"
            : "bg-card/60 backdrop-blur border-border/60"
      }`}
    >
      <div className="absolute -top-10 -right-10 h-24 w-24 rounded-full bg-gold/5 blur-2xl" />
      <div className="relative flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
        <span className={accent ? "text-gold" : warn ? "text-amber-400" : ""}>{icon}</span>
        {label}
      </div>
      <div
        className={`relative font-display text-xl md:text-2xl truncate ${
          accent ? "text-gold" : warn ? "text-amber-400" : "text-foreground"
        }`}
      >
        {value}
      </div>
      {trend && (
        <div className="relative text-[10px] text-emerald-400 mt-1 inline-flex items-center gap-1">
          <TrendingUp className="h-2.5 w-2.5" />
          {trend}
        </div>
      )}
    </Card>
  );
}

function ProductCard({
  product,
  onAdd,
  onEdit,
  onView,
}: {
  product: DemoProduct;
  onAdd: () => void;
  onEdit: () => void;
  onView: () => void;
}) {
  const isOut = product.stock === 0;
  const isLow = product.stock > 0 && product.stock <= product.threshold;
  return (
    <Card className="group relative overflow-hidden bg-gradient-to-br from-card to-card/40 border-border/60 transition-all hover:-translate-y-1 hover:border-gold/40 hover:shadow-[0_12px_40px_-12px_hsl(var(--gold)/0.4)]">
      <div
        className={`relative h-32 bg-gradient-to-br ${product.gradient} flex items-center justify-center text-5xl border-b border-border/40`}
      >
        <span className="drop-shadow-lg">{product.emoji}</span>
        {product.aiRecommended && (
          <Badge className="absolute top-2 left-2 bg-violet-500/20 text-violet-200 border-violet-400/40 text-[10px] backdrop-blur">
            <Sparkles className="h-2.5 w-2.5 mr-1" /> IA
          </Badge>
        )}
        {isOut && (
          <Badge className="absolute top-2 right-2 bg-destructive/20 text-destructive border-destructive/40 text-[10px] backdrop-blur">
            Agotado
          </Badge>
        )}
        {isLow && (
          <Badge className="absolute top-2 right-2 bg-amber-500/20 text-amber-300 border-amber-500/40 text-[10px] backdrop-blur">
            <Flame className="h-2.5 w-2.5 mr-1" /> Bajo
          </Badge>
        )}
      </div>
      <div className="p-4 space-y-2">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground">
            {product.brand}
          </div>
          <div className="font-display text-base leading-tight text-foreground truncate">
            {product.name}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <Badge
            variant="outline"
            className="text-[10px] capitalize border-border/60 text-muted-foreground"
          >
            {product.category}
          </Badge>
          <span className="text-[10px] text-emerald-400">
            +{product.commissionPct}% comisión
          </span>
        </div>
        <div className="flex items-end justify-between pt-1">
          <div>
            <div className="text-[10px] text-muted-foreground">Precio</div>
            <div className="font-display text-lg text-gold leading-none">
              {formatCRC(product.price)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] text-muted-foreground">Stock</div>
            <div
              className={`font-display text-base leading-none ${
                isOut ? "text-destructive" : isLow ? "text-amber-400" : "text-foreground"
              }`}
            >
              {product.stock}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1 pt-2 border-t border-border/40">
          <Button
            size="sm"
            className="h-8 text-xs bg-gradient-to-r from-gold to-amber-400 text-black hover:opacity-90"
            onClick={onAdd}
            disabled={isOut}
          >
            <ShoppingCart className="h-3 w-3 mr-1" /> Add
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={onEdit}>
            Editar
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={onView}>
            Detalle
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="text-foreground tabular-nums">{value}</span>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border/60 bg-background/40 p-3">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="text-sm text-foreground capitalize mt-0.5">{value}</div>
    </div>
  );
}

function ProductFormDialog({
  initial,
  onClose,
}: {
  initial: DemoProduct | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [brand, setBrand] = useState(initial?.brand ?? "");
  const [category, setCategory] = useState(initial?.category ?? "cabello");
  const [price, setPrice] = useState(String(initial?.price ?? ""));
  const [stock, setStock] = useState(String(initial?.stock ?? "0"));
  const [commission, setCommission] = useState(String(initial?.commissionPct ?? "15"));
  const [description, setDescription] = useState("");

  return (
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <DialogTitle className="font-display text-2xl">
          {initial ? "Editar producto" : "Nuevo producto"}
        </DialogTitle>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onClose();
        }}
        className="space-y-4"
      >
        <div className="rounded-lg border-2 border-dashed border-border/60 p-6 text-center bg-background/30">
          <Package className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
          <p className="text-xs text-muted-foreground">
            Sube una imagen del producto (PNG · JPG)
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-2">
            <Upload className="h-3.5 w-3.5 mr-1" /> Seleccionar
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label>Nombre</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label>Marca</Label>
            <Input value={brand} onChange={(e) => setBrand(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Categoría</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as DemoProduct["category"])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cabello">Cabello</SelectItem>
                <SelectItem value="barba">Barba</SelectItem>
                <SelectItem value="cara">Cara</SelectItem>
                <SelectItem value="otros">Premium</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Precio (₡)</Label>
            <Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Stock</Label>
            <Input type="number" value={stock} onChange={(e) => setStock(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Comisión (%)</Label>
            <Input
              type="number"
              value={commission}
              onChange={(e) => setCommission(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label>Descripción</Label>
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
        </div>
        <DialogFooter>
          <Button
            type="submit"
            className="bg-gradient-to-r from-gold to-amber-400 text-black"
          >
            {initial ? "Guardar cambios" : "Agregar producto"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
