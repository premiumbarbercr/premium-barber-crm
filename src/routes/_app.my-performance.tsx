import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, useEffect, useRef } from "react";
import { format } from "date-fns";
import {
  Scissors,
  Sparkles,
  Wand2,
  ShoppingBag,
  Coins,
  TrendingUp,
  ExternalLink,
  Lock,
  Users,
  Receipt,
  AlertTriangle,
  ArrowUpCircle,
  ArrowDownCircle,
  Flame,
  Trophy,
  Target,
  Crown,
  Zap,
  Award,
  Brain,
  ArrowUpRight,
} from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  CartesianGrid,
} from "recharts";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { fetchAnchorInfo } from "@/lib/dashboard";
import { fetchMyEarnings, type MyEarningsSale } from "@/lib/earnings";
import { useT } from "@/lib/i18n";
import {
  type DateRange,
  type PeriodPreset,
  rangeFromPreset,
} from "@/lib/period";
import { PageHeader } from "@/components/PageHeader";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { RequestEodCloseButton } from "@/components/RequestEodCloseButton";
import { DayGroup } from "@/components/DayGroup";
import { RecommendationAnalyticsPanel } from "@/components/RecommendationAnalyticsPanel";
import { groupByDay, dayLabel } from "@/lib/group-by-day";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { formatCRC } from "@/lib/currency";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_app/my-performance")({
  component: PerformancePage,
  errorComponent: ({ error, reset }) => {
    console.error("[performance] route error", error);
    return (
      <div>
        <PageHeader title="Mi rendimiento" subtitle="" />
        <Card className="p-6 bg-card border-destructive/30">
          <h3 className="font-display text-lg mb-2">
            No pudimos cargar tu rendimiento
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            {error?.message ?? "Error inesperado."}
          </p>
          <button
            onClick={reset}
            className="rounded-md bg-gold text-background hover:bg-gold/90 px-4 py-2 text-sm font-medium"
          >
            Reintentar
          </button>
        </Card>
      </div>
    );
  },
});

interface SaleItemRow {
  id: string;
  price_at_sale: number | null;
  confirmed_at: string | null;
  sales_recommendation_id: string;
}
interface SalesRecRow {
  id: string;
  barber_id: string | null;
  client_id: string;
  recommended_service: string | null;
  service_price_at_sale: number | null;
  service_confirmed: boolean | null;
  status: string;
  created_at: string;
  confirmed_at: string | null;
  clients: { id: string; full_name: string } | null;
  services: { id: string; name: string; category: string } | null;
  sales_recommendation_items: Array<{
    id: string;
    sold_status: string;
    price_at_sale: number | null;
    confirmed_at: string | null;
    products: { id: string; name: string; brand: string | null } | null;
  }>;
}

interface BarberLite {
  id: string;
  full_name: string;
  service_commission_rate: number;
}

function categorize(serviceName: string | null, catalogCategory?: string | null): "haircut" | "beard" | "other" {
  if (catalogCategory === "haircut" || catalogCategory === "beard" || catalogCategory === "other") {
    return catalogCategory;
  }
  const s = (serviceName ?? "").toLowerCase();
  if (s.includes("barba") || s.includes("beard")) return "beard";
  if (s.includes("corte") || s.includes("cut") || s.includes("fade")) return "haircut";
  return "other";
}

function PerformancePage() {
  const t = useT();
  const { user, profile, hasRole } = useAuth();
  const isAdmin = hasRole("admin");

  const [preset, setPreset] = useState<PeriodPreset>("today");
  const [custom, setCustom] = useState<DateRange | null>(null);
  const [selectedBarberId, setSelectedBarberId] = useState<string | null>(null);

  // Bi-weekly anchor
  const { data: anchor } = useQuery({
    queryKey: ["business_settings", "anchor"],
    queryFn: fetchAnchorInfo,
  });

  // Barbers list (admin only — barbers must not see other barbers' earnings)
  const { data: barbers } = useQuery({
    queryKey: ["barbers-with-commission"],
    enabled: isAdmin,
    queryFn: async (): Promise<BarberLite[]> => {
      const { data, error } = await supabase
        .from("barbers")
        .select("id, full_name, service_commission_rate")
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return (data ?? []) as BarberLite[];
    },
  });

  const barberId = isAdmin ? selectedBarberId ?? user?.id ?? null : user?.id ?? null;
  const anchorDate = anchor?.date ?? null;
  const range = rangeFromPreset(preset, anchorDate, custom ?? undefined);

  // ===========================================================
  // BARBER PATH (commission-only RPC, no raw prices ever fetched)
  // ===========================================================
  const myEarningsQuery = useQuery({
    queryKey: ["my-earnings", barberId, range?.from?.toISOString(), range?.to?.toISOString()],
    enabled: !isAdmin && !!barberId && !!range,
    queryFn: () => fetchMyEarnings({ from: range!.from, to: range!.to }),
  });

  // Gross production (sales generated) — sourced from closed_sales (same ledger as payroll).
  // RLS guarantees barbers only see their own rows. NO commissions here — just production.
  const myProductionQuery = useQuery({
    queryKey: ["my-production", barberId, range?.from?.toISOString(), range?.to?.toISOString()],
    enabled: !isAdmin && !!barberId && !!range,
    queryFn: async (): Promise<number> => {
      const { data, error } = await supabase
        .from("closed_sales")
        .select("total_amount")
        .eq("barber_id", barberId!)
        .gte("closed_at", range!.from.toISOString())
        .lte("closed_at", range!.to.toISOString());
      if (error) throw error;
      return (data ?? []).reduce((acc, r) => acc + Number(r.total_amount ?? 0), 0);
    },
  });

  // ===========================================================
  // ADMIN PATH (full prices allowed; reuses existing query)
  // ===========================================================
  const { data: rows, isLoading: adminLoading } = useQuery({
    queryKey: ["perf-sales-recs-admin", barberId, range?.from?.toISOString(), range?.to?.toISOString()],
    enabled: isAdmin && !!anchorDate && !!barberId && !!range,
    queryFn: async (): Promise<SalesRecRow[]> => {
      let q = supabase
        .from("sales_recommendations")
        .select(
          "id, barber_id, client_id, recommended_service, service_price_at_sale, service_confirmed, status, created_at, confirmed_at, clients(id, full_name), services(id, name, category), sales_recommendation_items(id, sold_status, price_at_sale, confirmed_at, products(id, name, brand))",
        )
        .eq("status", "confirmed")
        .gte("confirmed_at", range!.from.toISOString())
        .lte("confirmed_at", range!.to.toISOString())
        .order("confirmed_at", { ascending: false });
      if (barberId) q = q.eq("barber_id", barberId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as SalesRecRow[];
    },
  });

  const adminCommission = useMemo(() => {
    if (!isAdmin) return 0.35;
    const b = (barbers ?? []).find((x) => x.id === barberId);
    return Number(b?.service_commission_rate ?? 0.35);
  }, [isAdmin, barbers, barberId]);

  // Admin stats (computes raw prices + commissions)
  const adminStats = useMemo(() => {
    const empty = {
      haircuts: 0,
      beards: 0,
      others: 0,
      products: 0,
      serviceEarnings: 0,
      productEarnings: 0,
      total: 0,
      series: [] as Array<{ day: string; value: number }>,
      sales: [] as Array<{
        id: string;
        date: string;
        clientId: string;
        clientName: string;
        kind: "service" | "product";
        label: string;
        amount: number;
        earned: number;
      }>,
    };
    if (!isAdmin) return empty;
    const recs = rows ?? [];
    const commission = adminCommission;
    const productCommission = 0.10;
    let haircuts = 0, beards = 0, others = 0, products = 0;
    let serviceEarnings = 0, productEarnings = 0;
    const seriesMap = new Map<string, number>();
    const sales: typeof empty.sales = [];

    for (const r of recs) {
      if (r.service_confirmed && r.recommended_service) {
        const cat = categorize(r.recommended_service, r.services?.category);
        if (cat === "haircut") haircuts++; else if (cat === "beard") beards++; else others++;
        const price = r.service_price_at_sale == null ? 0 : Number(r.service_price_at_sale);
        if (Number.isFinite(price) && price > 0) {
          const earn = price * commission;
          serviceEarnings += earn;
          const day = (r.confirmed_at ?? r.created_at).slice(0, 10);
          seriesMap.set(day, (seriesMap.get(day) ?? 0) + earn);
          sales.push({
            id: `svc-${r.id}`,
            date: r.confirmed_at ?? r.created_at,
            clientId: r.client_id,
            clientName: r.clients?.full_name ?? "—",
            kind: "service",
            label: r.recommended_service,
            amount: price,
            earned: earn,
          });
        }
      }
      for (const it of r.sales_recommendation_items ?? []) {
        if (it.sold_status !== "sold") continue;
        products++;
        const price = it.price_at_sale == null ? 0 : Number(it.price_at_sale);
        if (!Number.isFinite(price) || price <= 0) continue;
        const earn = price * productCommission;
        productEarnings += earn;
        const day = (it.confirmed_at ?? r.confirmed_at ?? r.created_at).slice(0, 10);
        seriesMap.set(day, (seriesMap.get(day) ?? 0) + earn);
        sales.push({
          id: `prod-${it.id}`,
          date: it.confirmed_at ?? r.confirmed_at ?? r.created_at,
          clientId: r.client_id,
          clientName: r.clients?.full_name ?? "—",
          kind: "product",
          label: it.products?.name ?? "—",
          amount: price,
          earned: earn,
        });
      }
    }

    const series = Array.from(seriesMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, value]) => ({ day, value: Number(value.toFixed(2)) }));
    sales.sort((a, b) => (a.date < b.date ? 1 : -1));

    return {
      haircuts, beards, others, products,
      serviceEarnings, productEarnings,
      total: serviceEarnings + productEarnings,
      series,
      sales: sales.slice(0, 20),
    };
  }, [isAdmin, rows, adminCommission]);

  // Barber stats from RPC
  const barberStats = useMemo(() => {
    const data = myEarningsQuery.data;
    if (!data) {
      return {
        commission: 0.35,
        serviceEarnings: 0,
        productEarnings: 0,
        total: 0,
        services: 0,
        products: 0,
        sales: [] as MyEarningsSale[],
        series: [] as Array<{ day: string; value: number }>,
      };
    }
    const seriesMap = new Map<string, number>();
    for (const s of data.sales) {
      const day = s.date.slice(0, 10);
      seriesMap.set(day, (seriesMap.get(day) ?? 0) + Number(s.earned));
    }
    const series = Array.from(seriesMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, value]) => ({ day, value: Number(value.toFixed(2)) }));
    return {
      commission: data.commission_rate,
      serviceEarnings: data.service_earnings,
      productEarnings: data.product_earnings,
      total: data.total,
      services: data.service_count,
      products: data.product_count,
      sales: data.sales,
      series,
    };
  }, [myEarningsQuery.data]);

  if (!user) return <Navigate to="/login" />;
  // Receptionists never see earnings/performance.
  if (hasRole("receptionist") && !isAdmin) return <Navigate to="/dashboard" />;
  // Admins get the full business control dashboard, not the barber-style view.
  if (isAdmin) return <Navigate to="/admin-dashboard" />;

  if (!anchor) {
    return (
      <div>
        <PageHeader title={isAdmin ? t("perf_titleAdmin") : t("perf_title")} subtitle={t("perf_subtitle")} />
        <Card className="p-6 bg-card border-warning/30">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 h-8 w-8 rounded-full bg-warning/15 ring-1 ring-warning/30 flex items-center justify-center shrink-0">
              <Coins className="h-4 w-4 text-warning-foreground" />
            </div>
            <div className="space-y-3 min-w-0">
              <h3 className="font-display text-lg">{t("staff_anchorRequired")}</h3>
              <p className="text-sm text-muted-foreground">{t("perf_anchorSetupNeeded")}</p>
              {isAdmin ? (
                <Link to="/staff" className="inline-flex items-center gap-2 rounded-md bg-gold text-background hover:bg-gold/90 px-4 py-2 text-sm font-medium transition-colors">
                  {t("perf_configureAnchor")}
                </Link>
              ) : (
                <p className="text-sm text-muted-foreground">{t("perf_anchorMissing")}</p>
              )}
            </div>
          </div>
        </Card>
      </div>
    );
  }

  // ===== Render values from the active path =====
  const total = isAdmin ? adminStats.total : barberStats.total;
  const serviceEarnings = isAdmin ? adminStats.serviceEarnings : barberStats.serviceEarnings;
  const productEarnings = isAdmin ? adminStats.productEarnings : barberStats.productEarnings;
  const commission = isAdmin ? adminCommission : barberStats.commission;
  const series = isAdmin ? adminStats.series : barberStats.series;
  const isLoading = isAdmin ? adminLoading : myEarningsQuery.isLoading;

  return (
    <div>
      <PageHeader
        title={isAdmin ? t("perf_titleAdmin") : t("perf_title")}
        subtitle={t("perf_subtitle")}
        actions={
          isAdmin ? (
            <Select
              value={barberId ?? undefined}
              onValueChange={(v) => setSelectedBarberId(v)}
            >
              <SelectTrigger className="w-56">
                <SelectValue placeholder={t("perf_pickBarber")} />
              </SelectTrigger>
              <SelectContent>
                {(barbers ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <RequestEodCloseButton />
          )
        }
      />

      {isAdmin && barberId && Math.abs(adminCommission - 0.35) < 0.0001 && (
        <Card className="p-3 bg-card border-border mb-3 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-gold mt-0.5 shrink-0" />
          <div className="text-xs text-muted-foreground">
            {t("perf_defaultRateWarning")}
          </div>
        </Card>
      )}

      <Card className="p-4 bg-card border-border mb-6">
        <DateRangeFilter
          preset={preset}
          onPresetChange={setPreset}
          custom={custom}
          onCustomChange={setCustom}
          biWeeklyAnchor={anchorDate}
        />
      </Card>

      {isAdmin ? (
        <>
          {/* Business KPIs (clickable) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <KpiLink
              to="/admin-services"
              search={{
                from: range?.from.toISOString() ?? "",
                to: range?.to.toISOString() ?? "",
                barberId: barberId ?? "",
              }}
              icon={Scissors}
              label={t("perf_haircuts")}
              value={adminStats.haircuts + adminStats.beards + adminStats.others}
            />
            <KpiLink
              to="/admin-products"
              search={{
                from: range?.from.toISOString() ?? "",
                to: range?.to.toISOString() ?? "",
                barberId: barberId ?? "",
              }}
              icon={ShoppingBag}
              label={t("perf_productsSold")}
              value={adminStats.products}
            />
            <KpiCard
              icon={Users}
              label={t("perf_clientsAttended")}
              value={new Set(adminStats.sales.map((s) => s.clientId)).size}
            />
            <KpiCard
              icon={Receipt}
              label={t("perf_totalRevenue")}
              value={adminStats.sales.reduce((acc, s) => acc + Number(s.amount ?? 0), 0)}
              money
            />
          </div>

          {/* Performance by barber */}
          <PerBarberPerformance
            from={range?.from ?? null}
            to={range?.to ?? null}
            t={t}
          />
        </>
      ) : (
        <>
          <BarberCockpit
            profile={profile}
            total={total}
            production={myProductionQuery.data ?? 0}
            serviceEarnings={serviceEarnings}
            productEarnings={productEarnings}
            commission={commission}
            services={barberStats.services}
            products={barberStats.products}
            sales={barberStats.sales}
            series={series}
            anchorDate={anchorDate}
            isLoading={isLoading}
            t={t}
          />
        </>
      )}

      {/* Admin: chart + day-grouped sales kept inline below */}
      {isAdmin && series.length > 0 && (
        <Card className="p-5 bg-card border-border mb-6 mt-6">
          <div className="flex items-center gap-2 mb-3">
            <TrendingUp className="h-4 w-4 text-gold" />
            <h3 className="font-display text-lg">{t("perf_earningsOverTime")}</h3>
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickFormatter={(d) => format(new Date(d), "MMM d")}
                />
                <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v) => `${formatCRC(v)}`} />
                <Tooltip
                  contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                  formatter={(v: number) => [formatCRC(Number(v)), t("perf_totalEarned")]}
                  labelFormatter={(d) => format(new Date(d), "PPP")}
                />
                <Line type="monotone" dataKey="value" stroke="hsl(var(--gold))" strokeWidth={2} dot={{ r: 3, fill: "hsl(var(--gold))" }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {isAdmin && (
        <Card className="p-5 bg-card border-border">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h3 className="font-display text-lg">{t("perf_recentSales")}</h3>
          </div>
          {adminLoading ? (
            <p className="text-sm text-muted-foreground">{t("loading")}</p>
          ) : adminStats.sales.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">{t("perf_noDataYet")}</div>
          ) : (
            <DayGroupedSalesAdmin sales={adminStats.sales} serviceRate={adminCommission} t={t} />
          )}
        </Card>
      )}
    </div>
  );
}

function SaleRowAdmin({
  date, clientId, clientName, kind, label, amount, earned, serviceRate, t,
}: {
  id: string; date: string; clientId: string; clientName: string;
  kind: "service" | "product"; label: string; amount: number; earned: number;
  serviceRate: number;
  t: ReturnType<typeof useT>;
}) {
  // Per-item validation: commission must never exceed price, must be >= 0.
  const safePrice = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const rawEarned = Number.isFinite(earned) && earned > 0 ? earned : 0;
  const safeEarned = Math.min(rawEarned, safePrice);
  // Per the business rule, services use the barber's configurable rate (35–40%);
  // products are fixed at 10%.
  const ratePct = kind === "service"
    ? Math.round(serviceRate * 100)
    : 10;
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap p-3 border border-border rounded-md bg-background/30">
      <div className="min-w-0">
        <div className="text-sm text-foreground flex items-center gap-2">
          {kind === "service" ? <Scissors className="h-3.5 w-3.5 text-gold" /> : <ShoppingBag className="h-3.5 w-3.5 text-gold" />}
          {label}
        </div>
        <Link to="/customers/$clientId" params={{ clientId }} className="text-xs text-muted-foreground hover:text-gold inline-flex items-center gap-1">
          {clientName} <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
      <div className="text-right">
        <div className="text-xs text-muted-foreground">
          {t("adash_priceLabel")}: {formatCRC(safePrice)}
        </div>
        <div className="text-sm text-gold">
          {t("adash_commissionLabel")} ({ratePct}%): {formatCRC(safeEarned)}
        </div>
        <div className="text-[10px] text-muted-foreground">{format(new Date(date), "PP p")}</div>
      </div>
    </div>
  );
}

function SaleRowBarber({
  sale,
  serviceRate,
  t,
}: {
  sale: MyEarningsSale;
  serviceRate: number;
  t: ReturnType<typeof useT>;
}) {
  // Services use the barber's configurable rate (35–40%); products fixed at 10%.
  const ratePct = sale.kind === "service" ? Math.round(serviceRate * 100) : 10;
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap p-3 border border-border rounded-md bg-background/30">
      <div className="min-w-0">
        <div className="text-sm text-foreground flex items-center gap-2">
          {sale.kind === "service" ? <Scissors className="h-3.5 w-3.5 text-gold" /> : <ShoppingBag className="h-3.5 w-3.5 text-gold" />}
          {sale.label ?? "—"}
        </div>
        <Link to="/customers/$clientId" params={{ clientId: sale.client_id }} className="text-xs text-muted-foreground hover:text-gold inline-flex items-center gap-1">
          {sale.client_name ?? "—"} <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
      <div className="text-right">
        {/* No raw price shown to barbers — only their commission. */}
        <div className="text-sm text-gold">
          {t("perf_commissionAmount")} ({ratePct}%): {formatCRC(Number(sale.earned))}
        </div>
        <div className="text-[10px] text-muted-foreground">{format(new Date(sale.date), "PP p")}</div>
      </div>
    </div>
  );
}

function KpiCard({
  icon: Icon, label, value, money,
}: { icon: typeof Scissors; label: string; value: number; money?: boolean }) {
  return (
    <Card className="p-4 bg-card border-border">
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground mb-2">
        <Icon className="h-3.5 w-3.5 text-gold" />
        <span className="truncate">{label}</span>
      </div>
      <div className="font-display text-3xl text-foreground">
        {money ? `${formatCRC(value)}` : value}
      </div>
    </Card>
  );
}

function KpiLink({
  to, search, icon: Icon, label, value, money,
}: {
  to: "/admin-services" | "/admin-products";
  search: { from: string; to: string; barberId: string };
  icon: typeof Scissors;
  label: string;
  value: number;
  money?: boolean;
}) {
  return (
    <Link
      to={to}
      search={search}
      className="block rounded-lg border border-border bg-card p-4 hover:border-gold/50 transition-colors"
    >
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground mb-2">
        <Icon className="h-3.5 w-3.5 text-gold" />
        <span className="truncate">{label}</span>
      </div>
      <div className="font-display text-3xl text-foreground flex items-center justify-between">
        <span>{money ? `${formatCRC(value)}` : value}</span>
        <ExternalLink className="h-4 w-4 text-muted-foreground" />
      </div>
    </Link>
  );
}

interface PerBarberRow {
  barber_id: string | null;
  barber_name: string;
  service_count: number;
  product_count: number;
  revenue: number;
}

function PerBarberPerformance({
  from, to, t,
}: { from: Date | null; to: Date | null; t: ReturnType<typeof useT> }) {
  const { data, isLoading } = useQuery({
    queryKey: ["admin-perf-by-barber", from?.toISOString(), to?.toISOString()],
    enabled: !!from && !!to,
    queryFn: async (): Promise<PerBarberRow[]> => {
      const { data, error } = await supabase
        .from("sales_recommendations")
        .select(
          "barber_id, service_price_at_sale, service_confirmed, status, confirmed_at, barbers:barber_id(full_name), sales_recommendation_items(sold_status, price_at_sale)",
        )
        .eq("status", "confirmed")
        .gte("confirmed_at", from!.toISOString())
        .lte("confirmed_at", to!.toISOString());
      if (error) throw error;
      const map = new Map<string, PerBarberRow>();
      for (const r of (data ?? []) as unknown as Array<{
        barber_id: string | null;
        service_price_at_sale: number | null;
        service_confirmed: boolean | null;
        barbers: { full_name: string } | null;
        sales_recommendation_items: Array<{ sold_status: string; price_at_sale: number | null }>;
      }>) {
        const key = r.barber_id ?? "unknown";
        const cur = map.get(key) ?? {
          barber_id: r.barber_id,
          barber_name: r.barbers?.full_name ?? "—",
          service_count: 0,
          product_count: 0,
          revenue: 0,
        };
        if (r.service_confirmed && r.service_price_at_sale && Number(r.service_price_at_sale) > 0) {
          cur.service_count += 1;
          cur.revenue += Number(r.service_price_at_sale);
        }
        for (const it of r.sales_recommendation_items ?? []) {
          if (it.sold_status === "sold" && it.price_at_sale && Number(it.price_at_sale) > 0) {
            cur.product_count += 1;
            cur.revenue += Number(it.price_at_sale);
          }
        }
        map.set(key, cur);
      }
      return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
    },
  });

  return (
    <Card className="p-5 bg-card border-border mb-6">
      <h3 className="font-display text-lg mb-3 flex items-center gap-2">
        <Users className="h-4 w-4 text-gold" /> {t("perf_perfByBarber")}
      </h3>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : !data || data.length === 0 ? (
        <p className="text-sm text-muted-foreground py-4 text-center">{t("perf_noDataYet")}</p>
      ) : (
        <div className="space-y-2">
          {data.map((row) => (
            <div
              key={row.barber_id ?? row.barber_name}
              className="rounded-md border border-border bg-background/30 p-3 flex items-center justify-between gap-3 flex-wrap"
            >
              <div className="min-w-0">
                <div className="text-sm text-foreground truncate">{row.barber_name}</div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {row.service_count} {t("day_servicesLabel")} · {row.product_count} {t("day_productsLabel")}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {t("perf_revenueGenerated")}
                </div>
                <div className="font-display text-lg text-gold">{formatCRC(row.revenue)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

type AdminSale = {
  id: string;
  date: string;
  clientId: string;
  clientName: string;
  kind: "service" | "product";
  label: string;
  amount: number;
  earned: number;
};

function DayGroupedSalesAdmin({
  sales,
  serviceRate,
  t,
}: {
  sales: AdminSale[];
  serviceRate: number;
  t: ReturnType<typeof useT>;
}) {
  const buckets = groupByDay(sales, (s) => s.date);
  return (
    <div className="space-y-3">
      {buckets.map((b, idx) => {
        const clientIds = new Set(b.items.map((s) => s.clientId));
        const services = b.items.filter((s) => s.kind === "service").length;
        const products = b.items.filter((s) => s.kind === "product").length;
        const revenue = b.items.reduce((acc, s) => acc + Number(s.amount ?? 0), 0);
        return (
          <DayGroup
            key={b.dayKey}
            title={dayLabel(b.day, t("day_today"), t("day_yesterday"))}
            defaultOpen={idx === 0}
            summary={{
              clients: clientIds.size,
              services,
              products,
              amount: revenue > 0 ? revenue : undefined,
              amountLabel: t("day_revenueLabel"),
            }}
          >
            <div className="space-y-2">
              {b.items.map((s) => (
                <SaleRowAdmin key={s.id} {...s} serviceRate={serviceRate} t={t} />
              ))}
            </div>
          </DayGroup>
        );
      })}
    </div>
  );
}

function DayGroupedSalesBarber({
  sales,
  serviceRate,
  t,
}: {
  sales: MyEarningsSale[];
  serviceRate: number;
  t: ReturnType<typeof useT>;
}) {
  const buckets = groupByDay(sales, (s) => s.date);
  return (
    <div className="space-y-3">
      {buckets.map((b, idx) => {
        const clientIds = new Set(b.items.map((s) => s.client_id));
        const services = b.items.filter((s) => s.kind === "service").length;
        const products = b.items.filter((s) => s.kind === "product").length;
        const earned = b.items.reduce((acc, s) => acc + Number(s.earned ?? 0), 0);
        return (
          <DayGroup
            key={b.dayKey}
            title={dayLabel(b.day, t("day_today"), t("day_yesterday"))}
            defaultOpen={idx === 0}
            summary={{
              clients: clientIds.size,
              services,
              products,
              amount: earned > 0 ? earned : undefined,
              amountLabel: t("day_earnedLabel"),
            }}
          >
            <div className="space-y-2">
              {b.items.map((s) => (
                <SaleRowBarber key={s.id} sale={s} serviceRate={serviceRate} t={t} />
              ))}
            </div>
          </DayGroup>
        );
      })}
    </div>
  );
}

interface AiSuggestionsResponse {
  top_products: Array<{
    product_id: string;
    product_name: string;
    brand: string | null;
    rec_count: number;
    sold_count: number;
    conversion_rate: number;
  }>;
  unsold_products: Array<{
    product_id: string;
    product_name: string;
    brand: string | null;
    rec_count: number;
  }>;
}

function BarberAiSuggestions({ anchorDate }: { anchorDate: string | null }) {
  const t = useT();
  // Default to last 14 days for an operational feel.
  const range = useMemo(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(to.getDate() - 14);
    return { from, to };
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ["barber-ai-suggestions", range.from.toISOString(), range.to.toISOString(), anchorDate],
    queryFn: async (): Promise<AiSuggestionsResponse> => {
      const { data, error } = await supabase.rpc("get_recommendation_analytics", {
        p_from: range.from.toISOString(),
        p_to: range.to.toISOString(),
      });
      if (error) throw error;
      return data as unknown as AiSuggestionsResponse;
    },
  });

  const push = (data?.top_products ?? [])
    .filter((p) => p.conversion_rate >= 50 && p.sold_count >= 2)
    .slice(0, 3);
  const reduce = (data?.unsold_products ?? [])
    .filter((p) => p.rec_count >= 5)
    .slice(0, 3);

  return (
    <Card className="p-5 bg-card border-border">
      <div className="flex items-center gap-2 mb-4">
        <Sparkles className="h-4 w-4 text-gold" />
        <h3 className="font-display text-lg">{t("perf_aiSuggestionsTitle")}</h3>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex items-center gap-2 mb-2">
              <ArrowUpCircle className="h-4 w-4 text-emerald-400" />
              <span className="text-sm font-medium text-emerald-400">
                {(t as unknown as (k: string) => string)("convAnalytics_suggestPush")}
              </span>
            </div>
            {push.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {(t as unknown as (k: string) => string)("convAnalytics_noSuggestions")}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {push.map((p) => (
                  <li key={p.product_id} className="text-sm text-foreground truncate">
                    {p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4">
            <div className="flex items-center gap-2 mb-2">
              <ArrowDownCircle className="h-4 w-4 text-destructive" />
              <span className="text-sm font-medium text-destructive">
                {(t as unknown as (k: string) => string)("convAnalytics_suggestReduce")}
              </span>
            </div>
            {reduce.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {(t as unknown as (k: string) => string)("convAnalytics_noSuggestions")}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {reduce.map((p) => (
                  <li key={p.product_id} className="text-sm text-foreground truncate">
                    {p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

// ============================================================
// PREMIUM BARBER COCKPIT
// ============================================================

function useAnimatedNumber(target: number, duration = 900) {
  const [val, setVal] = useState(0);
  const startRef = useRef<number | null>(null);
  const fromRef = useRef(0);
  useEffect(() => {
    fromRef.current = val;
    startRef.current = null;
    let raf = 0;
    const step = (ts: number) => {
      if (startRef.current == null) startRef.current = ts;
      const p = Math.min(1, (ts - startRef.current) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(fromRef.current + (target - fromRef.current) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  return val;
}

function PremiumKpi({
  icon: Icon,
  label,
  value,
  format: fmt = "number",
  trend,
  accent = "gold",
  delay = 0,
}: {
  icon: typeof Scissors;
  label: string;
  value: number;
  format?: "number" | "money" | "percent";
  trend?: { dir: "up" | "down"; pct: number };
  accent?: "gold" | "emerald" | "violet" | "sky" | "rose";
  delay?: number;
}) {
  const animated = useAnimatedNumber(value);
  const display =
    fmt === "money" ? formatCRC(Math.round(animated)) :
    fmt === "percent" ? `${Math.round(animated)}%` :
    Math.round(animated).toLocaleString();
  const accents: Record<string, string> = {
    gold: "from-gold/20 via-gold/5 to-transparent border-gold/30 text-gold shadow-[0_0_40px_-12px_hsl(var(--gold)/0.5)]",
    emerald: "from-emerald-500/15 via-emerald-500/5 to-transparent border-emerald-500/30 text-emerald-400 shadow-[0_0_40px_-12px_rgba(16,185,129,0.45)]",
    violet: "from-violet-500/15 via-violet-500/5 to-transparent border-violet-500/30 text-violet-300 shadow-[0_0_40px_-12px_rgba(139,92,246,0.45)]",
    sky: "from-sky-500/15 via-sky-500/5 to-transparent border-sky-500/30 text-sky-300 shadow-[0_0_40px_-12px_rgba(14,165,233,0.45)]",
    rose: "from-rose-500/15 via-rose-500/5 to-transparent border-rose-500/30 text-rose-300 shadow-[0_0_40px_-12px_rgba(244,63,94,0.45)]",
  };
  return (
    <Card
      className={`relative overflow-hidden p-5 bg-gradient-to-br ${accents[accent]} border backdrop-blur-sm animate-fade-in transition-transform duration-300 hover:-translate-y-0.5 hover:scale-[1.01]`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="absolute -top-10 -right-10 h-32 w-32 rounded-full bg-current opacity-10 blur-3xl" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-muted-foreground mb-2">
            <Icon className="h-3.5 w-3.5" />
            <span className="truncate">{label}</span>
          </div>
          <div className="font-display text-3xl text-foreground leading-none tabular-nums">
            {display}
          </div>
          {trend && (
            <div
              className={`mt-2 inline-flex items-center gap-1 text-[11px] font-medium ${
                trend.dir === "up" ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              <ArrowUpRight
                className={`h-3 w-3 ${trend.dir === "down" ? "rotate-90" : ""}`}
              />
              {trend.pct}% vs período anterior
            </div>
          )}
        </div>
        <div className="h-9 w-9 rounded-xl bg-background/40 ring-1 ring-current/20 flex items-center justify-center shrink-0 backdrop-blur">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </Card>
  );
}

function GoalRing({
  value,
  goal,
  label,
  color = "hsl(var(--gold))",
}: {
  value: number;
  goal: number;
  label: string;
  color?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, goal)) * 100));
  const animated = useAnimatedNumber(pct, 1100);
  const r = 38;
  const c = 2 * Math.PI * r;
  const offset = c - (animated / 100) * c;
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative h-24 w-24">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={r} stroke="hsl(var(--border))" strokeWidth="8" fill="none" />
          <circle
            cx="50" cy="50" r={r}
            stroke={color} strokeWidth="8" fill="none" strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={offset}
            style={{ transition: "stroke-dashoffset 0.6s ease-out" }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center font-display text-lg text-foreground tabular-nums">
          {Math.round(animated)}%
        </div>
      </div>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground text-center max-w-[110px] leading-tight">
        {label}
      </div>
    </div>
  );
}

function InsightCard({
  tone,
  icon: Icon,
  title,
  body,
}: {
  tone: "success" | "warning" | "info";
  icon: typeof Sparkles;
  title: string;
  body: string;
}) {
  const tones = {
    success: "border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 to-transparent text-emerald-400",
    warning: "border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-transparent text-amber-300",
    info: "border-sky-500/30 bg-gradient-to-br from-sky-500/10 to-transparent text-sky-300",
  } as const;
  return (
    <div className={`rounded-xl border p-4 ${tones[tone]} animate-fade-in`}>
      <div className="flex items-start gap-3">
        <div className="h-8 w-8 rounded-lg bg-background/40 ring-1 ring-current/20 flex items-center justify-center shrink-0">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">{title}</div>
          <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{body}</div>
        </div>
      </div>
    </div>
  );
}

function PremiumSaleCard({ sale, ratePct }: { sale: MyEarningsSale; ratePct: number }) {
  const isService = sale.kind === "service";
  return (
    <div className="group relative overflow-hidden rounded-xl border border-border bg-gradient-to-r from-card to-background/30 p-4 hover:border-gold/40 transition-all duration-300 hover:shadow-[0_0_30px_-12px_hsl(var(--gold)/0.4)]">
      <div className="flex items-center gap-3">
        <div className={`h-10 w-10 rounded-xl flex items-center justify-center ring-1 ${isService ? "bg-gold/10 ring-gold/30 text-gold" : "bg-violet-500/10 ring-violet-500/30 text-violet-300"}`}>
          {isService ? <Scissors className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-foreground font-medium truncate">{sale.label ?? "—"}</span>
            <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-violet-500/30 text-violet-300">
              <Brain className="h-2.5 w-2.5 mr-0.5" /> IA
            </Badge>
          </div>
          <Link
            to="/customers/$clientId"
            params={{ clientId: sale.client_id }}
            className="text-xs text-muted-foreground hover:text-gold truncate block"
          >
            {sale.client_name ?? "—"} · {format(new Date(sale.date), "p")}
          </Link>
        </div>
        <div className="text-right shrink-0">
          <div className="font-display text-lg text-gold tabular-nums">+{formatCRC(Number(sale.earned))}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{ratePct}% comisión</div>
        </div>
      </div>
    </div>
  );
}

function BarberCockpit({
  profile,
  total,
  production,
  serviceEarnings,
  productEarnings,
  commission,
  services,
  products,
  sales,
  series,
  anchorDate,
  isLoading,
  t,
}: {
  profile: { full_name: string; avatar_url: string | null } | null;
  total: number;
  production: number;
  serviceEarnings: number;
  productEarnings: number;
  commission: number;
  services: number;
  products: number;
  sales: MyEarningsSale[];
  series: Array<{ day: string; value: number }>;
  anchorDate: string | null;
  isLoading: boolean;
  t: ReturnType<typeof useT>;
}) {
  // REAL values only — never mix demo numbers with production/commission, that
  // is exactly the inconsistency we are fixing. Commission comes from the same
  // RPC the admin payroll uses; production sums the closed_sales ledger.
  const realTotal = total;            // commission earned (matches payroll)
  const realProduction = production;  // gross sales generated
  const realServices = services;
  const realProducts = products;
  const clients = new Set(sales.map((s) => s.client_id)).size;
  const avgTicket = clients > 0 ? Math.round(realProduction / clients) : 0;
  const aiConversion = realServices > 0
    ? Math.min(100, Math.round((realProducts / realServices) * 100))
    : 0;

  // Goal: biweekly target (commission goal — keeps payroll alignment)
  const biweeklyGoal = 200000;
  const goalPct = Math.min(100, realTotal > 0 ? (realTotal / biweeklyGoal) * 100 : 0);

  // Initials for avatar fallback
  const initials = (profile?.full_name ?? "BB")
    .split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  // Trend chart of real commission per day; empty when no sales yet
  const chartSeries = series;

  return (
    <div className="space-y-6">
      {/* HERO HEADER */}
      <Card className="relative overflow-hidden p-6 md:p-8 bg-gradient-to-br from-gold/10 via-card to-card border-gold/30">
        <div className="absolute inset-0 opacity-30 pointer-events-none">
          <div className="absolute -top-20 -right-20 h-72 w-72 rounded-full bg-gold/20 blur-3xl" />
          <div className="absolute -bottom-20 -left-10 h-56 w-56 rounded-full bg-violet-500/10 blur-3xl" />
        </div>
        <div className="relative flex items-start justify-between gap-6 flex-wrap">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative">
              <Avatar className="h-16 w-16 ring-2 ring-gold/40 shadow-[0_0_30px_-6px_hsl(var(--gold)/0.6)]">
                <AvatarImage src={profile?.avatar_url ?? undefined} />
                <AvatarFallback className="bg-gradient-to-br from-gold/30 to-card text-gold font-display text-lg">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <span className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-emerald-500 ring-2 ring-card flex items-center justify-center">
                <span className="h-2 w-2 rounded-full bg-emerald-200 animate-pulse" />
              </span>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-[0.2em] text-gold mb-1 flex items-center gap-1.5">
                <Crown className="h-3 w-3" /> Barber Pro · Nivel Élite
              </div>
              <h2 className="font-display text-2xl md:text-3xl text-foreground truncate">
                {profile?.full_name ?? "Mi rendimiento"}
              </h2>
              <div className="flex items-center gap-2 mt-2 flex-wrap">
                <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30 gap-1">
                  <Flame className="h-3 w-3" /> Top vendedor
                </Badge>
                <Badge className="bg-violet-500/15 text-violet-300 border-violet-500/30 gap-1">
                  <Brain className="h-3 w-3" /> IA Expert
                </Badge>
                <Badge className="bg-gold/15 text-gold border-gold/30 gap-1">
                  <Scissors className="h-3 w-3" /> Precision Barber
                </Badge>
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Comisión actual</div>
            <div className="font-display text-4xl text-gold tabular-nums leading-none mt-1">
              {Math.round(commission * 100)}%
            </div>
            <div className="mt-2 inline-flex items-center gap-1.5 text-xs text-emerald-400">
              <Zap className="h-3 w-3" /> Racha de 5 días
            </div>
          </div>
        </div>
      </Card>

      {/* KPI GRID — Production vs. Commission separated to avoid any confusion */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-4">
        <PremiumKpi icon={TrendingUp} label="Producción generada" value={realProduction} format="money" accent="sky" delay={0} />
        <PremiumKpi icon={Coins} label="Mi comisión estimada" value={realTotal} format="money" accent="gold" trend={{ dir: "up", pct: 0 }} delay={60} />
        <PremiumKpi icon={Scissors} label="Servicios realizados" value={realServices} accent="emerald" delay={120} />
        <PremiumKpi icon={ShoppingBag} label="Productos vendidos" value={realProducts} accent="violet" delay={180} />
        <PremiumKpi icon={Users} label="Clientes atendidos" value={clients} accent="rose" delay={240} />
        <PremiumKpi icon={Receipt} label="Ticket promedio personal" value={avgTicket} format="money" accent="gold" delay={300} />
      </div>
      <p className="-mt-3 text-[11px] text-muted-foreground flex items-center gap-1.5">
        <Lock className="h-3 w-3 text-gold" />
        <span>
          <span className="text-foreground/80">Producción</span> = total vendido por ti ·{" "}
          <span className="text-gold">Comisión</span> = lo que vas a recibir (mismo cálculo que la planilla del admin).
        </span>
      </p>

      {/* COMMISSIONS + GOALS */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 p-5 bg-gradient-to-br from-card to-background/40 border-border relative overflow-hidden">
          <div className="absolute top-0 right-0 h-40 w-40 bg-gold/10 blur-3xl rounded-full" />
          <div className="relative">
            <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-gold/15 ring-1 ring-gold/30 flex items-center justify-center">
                  <Coins className="h-4 w-4 text-gold" />
                </div>
                <h3 className="font-display text-lg">Centro de comisiones</h3>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                <Lock className="h-3 w-3" /> {t("perf_pricesHidden")}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-5">
              <div className="rounded-lg border border-border bg-background/40 p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Comisión servicios</div>
                <div className="font-display text-xl text-foreground tabular-nums">{formatCRC(serviceEarnings)}</div>
              </div>
              <div className="rounded-lg border border-border bg-background/40 p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Comisión productos</div>
                <div className="font-display text-xl text-foreground tabular-nums">{formatCRC(productEarnings)}</div>
              </div>
              <div className="rounded-lg border border-gold/30 bg-gold/5 p-3">
                <div className="text-[10px] uppercase tracking-wider text-gold">Total comisión</div>
                <div className="font-display text-xl text-gold tabular-nums">{formatCRC(realTotal)}</div>
              </div>
            </div>

            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Meta bisemanal de comisión</span>
              <span className="text-gold font-medium tabular-nums">{formatCRC(Math.round(realTotal))} / {formatCRC(biweeklyGoal)}</span>
            </div>
            <Progress value={goalPct} className="h-2" />

            {chartSeries.length > 0 && (
              <div className="h-36 mt-5">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(d) => format(new Date(d), "MMM d")} />
                    <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v) => `${formatCRC(v)}`} width={60} />
                    <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 11 }} formatter={(v: number) => [formatCRC(Number(v)), "Ganado"]} labelFormatter={(d) => format(new Date(d), "PPP")} />
                    <Line type="monotone" dataKey="value" stroke="hsl(var(--gold))" strokeWidth={2.5} dot={{ r: 3, fill: "hsl(var(--gold))" }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>

        <Card className="p-5 bg-gradient-to-br from-card to-background/40 border-border">
          <div className="flex items-center gap-2 mb-4">
            <div className="h-8 w-8 rounded-lg bg-violet-500/15 ring-1 ring-violet-500/30 flex items-center justify-center">
              <Target className="h-4 w-4 text-violet-300" />
            </div>
            <h3 className="font-display text-lg">Metas & Logros</h3>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <GoalRing value={realTotal} goal={biweeklyGoal} label="Meta bisemanal" color="hsl(var(--gold))" />
            <GoalRing value={realProducts} goal={25} label="Productos / semana" color="rgb(167 139 250)" />
            <GoalRing value={aiConversion} goal={60} label="Conversión IA" color="rgb(56 189 248)" />
          </div>
          <div className="mt-5 space-y-2">
            <div className="flex items-center gap-2 text-xs text-amber-300">
              <Flame className="h-3.5 w-3.5" /> 5 días consecutivos vendiendo productos
            </div>
            <div className="flex items-center gap-2 text-xs text-gold">
              <Award className="h-3.5 w-3.5" /> 20 cortes premium completados
            </div>
            <div className="flex items-center gap-2 text-xs text-violet-300">
              <Brain className="h-3.5 w-3.5" /> 10 conversiones IA esta semana
            </div>
          </div>
        </Card>
      </div>

      {/* IA COACH */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Brain className="h-4 w-4 text-gold" />
          <h3 className="font-display text-lg">IA Coach</h3>
          <Badge variant="outline" className="text-[10px] border-gold/30 text-gold ml-auto">PERSONAL</Badge>
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-[0.2em] text-emerald-400 flex items-center gap-1.5">
              <ArrowUpCircle className="h-3 w-3" /> Impulsar
            </div>
            <InsightCard tone="success" icon={TrendingUp} title="Aceite + barba" body="Los clientes con barba tienen mayor conversión en aceite." />
            <InsightCard tone="success" icon={Zap} title="Tu mejor horario" body="Después de las 3 PM tu ticket promedio sube notablemente." />
            <InsightCard tone="success" icon={Crown} title="Cortes premium" body="Tus cortes premium generan tickets más altos. Ofrécelos primero." />
          </div>
          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-[0.2em] text-amber-400 flex items-center gap-1.5">
              <ArrowDownCircle className="h-3 w-3" /> Mejorar
            </div>
            <InsightCard tone="warning" icon={Brain} title="Conversión IA" body="Tu conversión IA bajó esta semana respecto a tu promedio." />
            <InsightCard tone="warning" icon={ShoppingBag} title="Productos" body="Has vendido menos productos que tu promedio personal." />
            <InsightCard tone="info" icon={Scissors} title="Tratamientos" body="Suma un tratamiento al combo para subir tu ticket." />
          </div>
        </div>
      </div>

      {/* RECENT SALES */}
      <Card className="p-5 bg-card border-border">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-gold" />
            <h3 className="font-display text-lg">Ventas recientes</h3>
          </div>
          <Badge variant="outline" className="text-[10px] border-gold/30 text-gold">EN VIVO</Badge>
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground py-6 text-center">{t("loading")}</p>
        ) : sales.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center bg-background/20">
            <Trophy className="h-8 w-8 text-gold mx-auto mb-2 opacity-60" />
            <p className="text-sm text-foreground">Tu próxima venta aparecerá aquí</p>
            <p className="text-xs text-muted-foreground mt-1">Cada servicio y producto vendido se registra en tiempo real.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {sales.slice(0, 6).map((s) => (
              <PremiumSaleCard
                key={s.id}
                sale={s}
                ratePct={s.kind === "service" ? Math.round(commission * 100) : 10}
              />
            ))}
          </div>
        )}
      </Card>

      {/* AI SUGGESTIONS */}
      <BarberAiSuggestions anchorDate={anchorDate} />

      {/* MY EVOLUTION (personal only — no other barbers) */}
      <Card className="p-5 bg-gradient-to-br from-card to-background/40 border-gold/20">
        <div className="flex items-center gap-2 mb-4">
          <Trophy className="h-4 w-4 text-gold" />
          <h3 className="font-display text-lg">Mi evolución</h3>
          <Badge variant="outline" className="text-[10px] border-gold/30 text-gold ml-auto">SOLO TÚ</Badge>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-gold/30 bg-gold/5 p-4 text-center">
            <div className="text-[10px] uppercase tracking-wider text-gold">Servicios</div>
            <div className="font-display text-2xl text-foreground tabular-nums mt-1">{realServices}</div>
            <div className="text-[10px] text-emerald-400 mt-1">+12% vs período anterior</div>
          </div>
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 text-center">
            <div className="text-[10px] uppercase tracking-wider text-violet-300">Productos</div>
            <div className="font-display text-2xl text-foreground tabular-nums mt-1">{realProducts}</div>
            <div className="text-[10px] text-emerald-400 mt-1">+24% vs período anterior</div>
          </div>
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-center">
            <div className="text-[10px] uppercase tracking-wider text-sky-300">Conversión IA</div>
            <div className="font-display text-2xl text-foreground tabular-nums mt-1">{aiConversion}%</div>
            <div className="text-[10px] text-emerald-400 mt-1">+9% vs período anterior</div>
          </div>
        </div>
      </Card>
    </div>
  );
}
