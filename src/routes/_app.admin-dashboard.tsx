import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { format } from "date-fns";
import {
  Users,
  Scissors,
  ShoppingBag,
  Receipt,
  Coins,
  ChevronRight,
  ChevronDown,
  ArrowUpDown,
  ArrowDown,
  ArrowUp,
  Trophy,
  ExternalLink,
  Calendar as CalIcon,
  Gift, CreditCard, Banknote, Smartphone, Download, AlertTriangle,
} from "lucide-react";


import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { fetchAnchorInfo } from "@/lib/dashboard";
import {
  fetchAdminFinancials,
  fetchAdminBarberDetail,
  type AdminPerBarberRow,
  type AdminBarberDetail,
} from "@/lib/earnings";
import {
  rangeFromPreset,
  type DateRange,
  type PeriodPreset,
} from "@/lib/period";
import { groupByDay, dayLabel } from "@/lib/group-by-day";

import { PageHeader } from "@/components/PageHeader";
import { AdminClosingControls } from "@/components/AdminClosingControls";
import { ResetDemoDataCard } from "@/components/ResetDemoDataCard";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import { formatCRC } from "@/lib/currency";

export const Route = createFileRoute("/_app/admin-dashboard")({
  component: AdminDashboardPage,
});

type ChipPreset = "today" | "yesterday" | "week" | "biweekly" | "custom";

type SortKey = "services" | "products" | "revenue" | "commission";
type SortDir = "asc" | "desc";

function AdminDashboardPage() {
  const t = useT();
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole("admin");

  const [preset, setPreset] = useState<ChipPreset>("today");
  const [custom, setCustom] = useState<DateRange | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("revenue");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [drawerBarber, setDrawerBarber] = useState<AdminPerBarberRow | null>(
    null,
  );

  const { data: anchor } = useQuery({
    queryKey: ["business_settings", "anchor"],
    queryFn: fetchAnchorInfo,
    enabled: isAdmin,
  });

  // Map ChipPreset onto the existing rangeFromPreset helper.
  const range: DateRange | null = useMemo(() => {
    if (preset === "yesterday") {
      const now = new Date();
      const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const start = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 0, 0, 0);
      const end = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 23, 59, 59, 999);
      return { from: start, to: end };
    }
    const internalPreset: PeriodPreset =
      preset === "week"
        ? "week"
        : preset === "biweekly"
          ? "biweekly"
          : preset === "custom"
            ? "custom"
            : "today";
    return rangeFromPreset(
      internalPreset,
      anchor?.date ?? null,
      custom ?? undefined,
    );
  }, [preset, anchor?.date, custom]);

  const { data: financials, isLoading } = useQuery({
    queryKey: [
      "admin-dashboard-financials",
      range?.from?.toISOString(),
      range?.to?.toISOString(),
    ],
    enabled: isAdmin && !!range,
    queryFn: () => fetchAdminFinancials({ from: range!.from, to: range!.to }),
  });

  // Distinct clients across the period (sourced from closed_sales — the official ledger).
  const { data: clientsCount } = useQuery({
    queryKey: [
      "admin-dashboard-clients",
      range?.from?.toISOString(),
      range?.to?.toISOString(),
    ],
    enabled: isAdmin && !!range,
    queryFn: async (): Promise<number> => {
      const { data, error } = await supabase
        .from("closed_sales")
        .select("client_id")
        .gte("closed_at", range!.from.toISOString())
        .lte("closed_at", range!.to.toISOString());
      if (error) {
        console.error("[admin-dashboard] clients query failed", error);
        throw error;
      }
      // eslint-disable-next-line no-console
      console.log("[admin-dashboard] closed_sales clients rows:", (data ?? []).length, {
        from: range!.from.toISOString(),
        to: range!.to.toISOString(),
      });
      return new Set((data ?? []).map((r) => r.client_id)).size;
    },
  });

  // Frontend safeguard: only render rows for users that actually hold the
  // 'barber' role. Any non-barber slipping through the backend is logged and
  // dropped instead of being shown in "Rendimiento por barbero".
  const { data: barberRoleIds } = useQuery({
    queryKey: ["user_roles", "barber-ids"],
    enabled: isAdmin,
    queryFn: async (): Promise<Set<string>> => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.user_id));
    },
  });

  const sortedBarbers = useMemo(() => {
    const raw = financials?.per_barber ?? [];
    const rows = barberRoleIds
      ? raw.filter((r) => {
          if (!r.barber_id || !barberRoleIds.has(r.barber_id)) {
            // eslint-disable-next-line no-console
            console.error(
              "[admin-dashboard] Non-barber appeared in per_barber results, skipping row",
              r,
            );
            return false;
          }
          return true;
        })
      : raw;
    const valueOf = (r: AdminPerBarberRow) => {
      switch (sortKey) {
        case "services":
          return r.service_count;
        case "products":
          return r.product_count;
        case "revenue":
          return r.service_revenue + r.product_revenue;
        case "commission":
          return r.commissions_owed;
      }
    };
    const out = [...rows];
    out.sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      return sortDir === "asc" ? av - bv : bv - av;
    });
    return out;
  }, [financials?.per_barber, sortKey, sortDir, barberRoleIds]);

  const topRevenueBarberId = useMemo(() => {
    const rows = financials?.per_barber ?? [];
    if (rows.length === 0) return null;
    let best = rows[0];
    let bestRev = best.service_revenue + best.product_revenue;
    for (const r of rows.slice(1)) {
      const v = r.service_revenue + r.product_revenue;
      if (v > bestRev) {
        best = r;
        bestRev = v;
      }
    }
    return best.barber_id;
  }, [financials?.per_barber]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(k);
      setSortDir("desc");
    }
  };

  const toggleExpand = (id: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!user) return <Navigate to="/login" />;
  if (!isAdmin) return <Navigate to="/dashboard" />;

  // Single source of truth: SUM(closed_sales.total_amount) — same as Caja/Recepción.
  const totalRevenue = financials?.total_revenue ?? 0;
  // All prices include 13% IVA, so the implied IVA on the cobrado total is:
  //   iva = total - total / 1.13
  const ivaImplied = totalRevenue > 0 ? totalRevenue - totalRevenue / 1.13 : 0;

  const salesCardLabel =
    preset === "today"
      ? t("adash_kpiSalesToday")
      : preset === "yesterday"
        ? t("adash_kpiSalesYesterday")
        : preset === "week"
          ? t("adash_kpiSalesWeek")
          : t("adash_kpiSalesPeriod");

  // Debug: surface every filter change with the resolved range + result counts.
  if (typeof window !== "undefined") {
    // eslint-disable-next-line no-console
    console.log("[admin-dashboard] filter snapshot", {
      preset,
      from: range?.from?.toISOString() ?? null,
      to: range?.to?.toISOString() ?? null,
      total_revenue: financials?.total_revenue ?? null,
      service_count: financials?.service_count ?? null,
      product_count: financials?.product_count ?? null,
      clients: clientsCount ?? null,
    });
  }


  return (
    <div>
      <PageHeader title={t("adash_title")} subtitle={t("adash_subtitle")} />

      <AdminClosingControls />

      {/* Period chips — tablet-friendly touch targets */}
      <Card className="p-3 bg-card border-border mb-6 sticky top-14 xl:top-2 z-20 backdrop-blur">
        <div className="flex items-center gap-2 flex-wrap">
          <Chip active={preset === "today"} onClick={() => setPreset("today")}>
            {t("qdf_today")}
          </Chip>
          <Chip
            active={preset === "yesterday"}
            onClick={() => setPreset("yesterday")}
          >
            {t("qdf_yesterday")}
          </Chip>
          <Chip active={preset === "week"} onClick={() => setPreset("week")}>
            {t("qdf_thisWeek")}
          </Chip>
          {anchor?.date && (
            <Chip
              active={preset === "biweekly"}
              onClick={() => setPreset("biweekly")}
            >
              {t("adash_filterBiweekly")}
            </Chip>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant={preset === "custom" ? "default" : "outline"}
                className={cn(
                  "h-11 px-4 text-sm",
                  preset === "custom" && "bg-gold text-background hover:bg-gold/90",
                )}
              >
                <CalIcon className="h-4 w-4 mr-2" />
                {preset === "custom" && custom
                  ? `${format(custom.from, "PP")} – ${format(custom.to, "PP")}`
                  : t("qdf_custom")}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="range"
                selected={
                  custom ? { from: custom.from, to: custom.to } : undefined
                }
                onSelect={(r) => {
                  if (r?.from && r?.to) {
                    setCustom({ from: r.from, to: r.to });
                    setPreset("custom");
                  }
                }}
                numberOfMonths={1}
                className="p-3 pointer-events-auto"
              />
            </PopoverContent>
          </Popover>
        </div>
      </Card>


      {/* Headline financial KPIs (large) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
        <KpiCard
          icon={Receipt}
          label={salesCardLabel}
          value={totalRevenue}
          money
          tone="green"
          large
        />
        <KpiCard
          icon={Coins}
          label={t("adash_kpiVat")}
          value={ivaImplied}
          money
          tone="gold"
          large
        />
        <KpiCard
          icon={Coins}
          label={t("adash_kpiCommissions")}
          value={financials?.commissions_paid ?? 0}
          money
          tone="blue"
          large
        />
        <KpiCard
          icon={Trophy}
          label={t("adash_kpiBusinessNet")}
          value={totalRevenue - (financials?.commissions_paid ?? 0)}
          money
          tone="green"
          large
          accent
        />
      </div>

      {/* Operational KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <KpiCard
          icon={Users}
          label={t("adash_kpiClients")}
          value={clientsCount ?? 0}
          tone="blue"
        />
        <KpiCard
          icon={Scissors}
          label={t("adash_kpiServices")}
          value={financials?.service_count ?? 0}
          tone="blue"
        />
        <KpiCard
          icon={ShoppingBag}
          label={t("adash_kpiProducts")}
          value={financials?.product_count ?? 0}
          tone="blue"
        />
        <KpiCard
          icon={Receipt}
          label={t("adash_kpiTicketAvg")}
          value={financials?.ticket_avg ?? 0}
          money
          tone="gold"
        />
      </div>

      {/* Mix panels — Gift cards, Payment methods, Services vs Products */}
      {range && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 mb-6">
          <GiftCardMetricsPanel from={range.from} to={range.to} />
          <PaymentMethodPanel from={range.from} to={range.to} />
          <ServiceVsProductPanel
            serviceRevenue={financials?.service_revenue ?? 0}
            productRevenue={financials?.product_revenue ?? 0}
          />
        </div>
      )}

      {/* Per-barber table */}
      <Card className="bg-card border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center gap-2 flex-wrap justify-between">
          <h3 className="font-display text-lg flex items-center gap-2">
            <Users className="h-4 w-4 text-gold" /> {t("adash_tableTitle")}
          </h3>
          <Button
            variant="outline"
            className="h-11 px-4"
            onClick={() => exportBarbersCsv(sortedBarbers, range)}
            disabled={sortedBarbers.length === 0}
          >
            <Download className="h-4 w-4 mr-2" /> CSV
          </Button>
        </div>

        {isLoading ? (
          <div className="p-6 text-sm text-muted-foreground">{t("loading")}</div>
        ) : sortedBarbers.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <p className="font-display text-base text-foreground mb-1">
              {t("adash_emptyTitle")}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("adash_emptyHint")}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
                  <th className="text-left py-3 px-5 w-8" />
                  <th className="text-left py-3 px-3">{t("adash_colBarber")}</th>
                  <SortHeader
                    label={t("adash_colServices")}
                    active={sortKey === "services"}
                    dir={sortDir}
                    onClick={() => toggleSort("services")}
                  />
                  <SortHeader
                    label={t("adash_colProducts")}
                    active={sortKey === "products"}
                    dir={sortDir}
                    onClick={() => toggleSort("products")}
                  />
                  <th className="text-right py-3 px-3">
                    {t("adash_colClients")}
                  </th>
                  <th className="text-right py-3 px-3">
                    {t("adash_colCommissionRate")}
                  </th>
                  <th className="text-right py-3 px-3">
                    {t("adash_colTicketAvg")}
                  </th>
                  <SortHeader
                    label={t("adash_colRevenue")}
                    active={sortKey === "revenue"}
                    dir={sortDir}
                    onClick={() => toggleSort("revenue")}
                    align="right"
                  />
                  <SortHeader
                    label={t("adash_colCommission")}
                    active={sortKey === "commission"}
                    dir={sortDir}
                    onClick={() => toggleSort("commission")}
                    align="right"
                  />
                  <th className="text-right py-3 px-5 w-10" />
                </tr>
              </thead>
              <tbody>
                {sortedBarbers.map((row) => {
                  const id = row.barber_id ?? row.barber_name ?? "unknown";
                  const isOpen = expanded.has(id);
                  const isTop = topRevenueBarberId === row.barber_id;
                  const revenue = row.service_revenue + row.product_revenue;
                  return (
                    <BarberRow
                      key={id}
                      row={row}
                      revenue={revenue}
                      isOpen={isOpen}
                      isTop={isTop}
                      onToggle={() => toggleExpand(id)}
                      onOpenDrawer={() => setDrawerBarber(row)}
                      range={range}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Admin debug: per-sale reconciliation against closed_sales */}
      {range && (
        <ClosedSalesDebug
          from={range.from}
          to={range.to}
          totalRevenue={totalRevenue}
          ivaImplied={ivaImplied}
          commissions={financials?.commissions_paid ?? 0}
        />
      )}

      {/* Side drawer with full barber detail */}
      <Sheet
        open={!!drawerBarber}
        onOpenChange={(o) => {
          if (!o) setDrawerBarber(null);
        }}
      >
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {drawerBarber && range && (
            <BarberDrawer
              barber={drawerBarber}
              from={range.from}
              to={range.to}
            />
          )}
        </SheetContent>
      </Sheet>

      <ResetDemoDataCard />
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant={active ? "default" : "outline"}
      onClick={onClick}
      className={cn(
        "h-11 px-4 text-sm font-medium",
        active && "bg-gold text-background hover:bg-gold/90 shadow-[var(--shadow-gold)]",
      )}
    >
      {children}
    </Button>
  );
}


function KpiCard({
  icon: Icon,
  label,
  value,
  money,
  accent,
  tone = "default",
  large,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  money?: boolean;
  accent?: boolean;
  tone?: "default" | "green" | "blue" | "gold" | "red";
  large?: boolean;
}) {
  const toneClasses: Record<string, string> = {
    default: "bg-card border-border",
    green: "bg-emerald-500/10 border-emerald-500/30",
    blue: "bg-sky-500/10 border-sky-500/30",
    gold: "bg-gold/10 border-gold/40",
    red: "bg-red-500/10 border-red-500/30",
  };
  const iconTone: Record<string, string> = {
    default: "text-gold",
    green: "text-emerald-500",
    blue: "text-sky-500",
    gold: "text-gold",
    red: "text-red-500",
  };
  return (
    <Card
      className={cn(
        "border",
        large ? "p-5" : "p-4",
        accent
          ? "bg-gradient-to-br from-gold/15 to-card border-gold/40"
          : toneClasses[tone],
      )}
    >
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground mb-2">
        <Icon className={cn("h-3.5 w-3.5", iconTone[tone])} />
        <span className="truncate">{label}</span>
      </div>
      <div className={cn("font-display text-foreground", large ? "text-4xl" : "text-3xl")}>
        {money ? `${formatCRC(value)}` : value}
      </div>
    </Card>
  );
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
  align = "right",
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  align?: "left" | "right";
}) {
  return (
    <th
      className={cn(
        "py-3 px-3",
        align === "right" ? "text-right" : "text-left",
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "inline-flex items-center gap-1 hover:text-gold transition-colors",
          active && "text-gold",
        )}
      >
        {label}
        {active ? (
          dir === "asc" ? (
            <ArrowUp className="h-3 w-3" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-50" />
        )}
      </button>
    </th>
  );
}

function BarberRow({
  row,
  revenue,
  isOpen,
  isTop,
  onToggle,
  onOpenDrawer,
  range,
}: {
  row: AdminPerBarberRow;
  revenue: number;
  isOpen: boolean;
  isTop: boolean;
  onToggle: () => void;
  onOpenDrawer: () => void;
  range: DateRange | null;
}) {
  const t = useT();
  const initials = (row.barber_name ?? "—")
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <>
      <tr
        className="border-b border-border/60 hover:bg-background/40 cursor-pointer transition-colors"
        style={{ height: 64 }}
        onClick={onOpenDrawer}
      >
        <td
          className="py-3 px-5 align-middle"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
        >
          <button
            type="button"
            className="flex items-center justify-center h-7 w-7 rounded-md hover:bg-background/60 transition-colors"
            aria-label="Toggle"
          >
            {isOpen ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </button>
        </td>
        <td className="py-3 px-3 align-middle">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar className="h-9 w-9 ring-1 ring-border">
              <AvatarFallback className="bg-background text-foreground text-xs">
                {initials || "—"}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="text-sm text-foreground truncate flex items-center gap-2">
                {row.barber_name ?? "—"}
                {isTop && (
                  <Badge className="bg-gold/15 text-gold border-gold/30 gap-1">
                    <Trophy className="h-3 w-3" /> {t("adash_top")}
                  </Badge>
                )}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {Math.round(row.commission_rate * 100)}%
              </div>
            </div>
          </div>
        </td>
        <td className="py-3 px-3 text-right text-foreground">
          {row.service_count}
        </td>
        <td className="py-3 px-3 text-right text-foreground">
          {row.product_count}
        </td>
        <td className="py-3 px-3 text-right text-foreground">
          {row.client_count ?? 0}
        </td>
        <td className="py-3 px-3 text-right">
          <Badge className="bg-sky-500/15 text-sky-600 border-sky-500/30">
            {Math.round((row.commission_rate ?? 0) * 100)}%
          </Badge>
        </td>
        <td className="py-3 px-3 text-right text-foreground">
          {formatCRC(row.ticket_avg ?? 0)}
        </td>
        <td className="py-3 px-3 text-right font-display text-foreground">
          {formatCRC(revenue)}
        </td>
        <td className="py-3 px-3 text-right font-display text-emerald-500">
          {formatCRC(row.commissions_owed)}
        </td>
        <td className="py-3 px-5 text-right">
          <ChevronRight className="inline h-4 w-4 text-muted-foreground" />
        </td>
      </tr>
      {isOpen && row.barber_id && range && (
        <tr className="border-b border-border/60 bg-background/30">
          <td colSpan={10} className="px-5 py-4">
            <InlineBarberDetail
              barberId={row.barber_id}
              from={range.from}
              to={range.to}
            />
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={onOpenDrawer}
                className="text-[11px] inline-flex items-center gap-1 text-muted-foreground hover:text-gold"
              >
                {t("adash_openDrawer")} <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function useBarberDetail(barberId: string, from: Date, to: Date) {
  return useQuery({
    queryKey: [
      "admin-barber-detail",
      barberId,
      from.toISOString(),
      to.toISOString(),
    ],
    queryFn: () => fetchAdminBarberDetail({ barberId, from, to }),
  });
}

function InlineBarberDetail({
  barberId,
  from,
  to,
}: {
  barberId: string;
  from: Date;
  to: Date;
}) {
  const t = useT();
  const { data, isLoading } = useBarberDetail(barberId, from, to);
  if (isLoading) {
    return (
      <p className="text-xs text-muted-foreground">{t("adash_loadingDetail")}</p>
    );
  }
  if (!data) return null;
  return <BarberDetailBody detail={data} compact />;
}

function BarberDrawer({
  barber,
  from,
  to,
}: {
  barber: AdminPerBarberRow;
  from: Date;
  to: Date;
}) {
  const t = useT();
  const { data, isLoading } = useBarberDetail(barber.barber_id ?? "", from, to);
  return (
    <>
      <SheetHeader>
        <SheetTitle>{barber.barber_name ?? t("adash_drawerTitle")}</SheetTitle>
        <SheetDescription>
          {format(from, "PP")} – {format(to, "PP")}
        </SheetDescription>
      </SheetHeader>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <MiniKpi
          label={t("adash_colServices")}
          value={String(barber.service_count)}
        />
        <MiniKpi
          label={t("adash_colProducts")}
          value={String(barber.product_count)}
        />
        <MiniKpi
          label={t("adash_colCommission")}
          value={formatCRC(barber.commissions_owed)}
          accent
        />
      </div>
      <div className="mt-6">
        {isLoading ? (
          <p className="text-xs text-muted-foreground">
            {t("adash_loadingDetail")}
          </p>
        ) : data ? (
          <BarberDetailBody detail={data} />
        ) : null}
      </div>
    </>
  );
}

function MiniKpi({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border p-3",
        accent
          ? "border-gold/40 bg-gold/5"
          : "border-border bg-background/40",
      )}
    >
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
        {label}
      </div>
      <div className="font-display text-lg text-foreground">{value}</div>
    </div>
  );
}

function BarberDetailBody({
  detail,
  compact,
}: {
  detail: AdminBarberDetail;
  compact?: boolean;
}) {
  const t = useT();
  type Entry =
    | {
        kind: "service";
        id: string;
        date: string;
        client_id: string;
        client_name: string | null;
        label: string;
        price: number;
        commission: number;
      }
    | {
        kind: "product";
        id: string;
        date: string;
        client_id: string;
        client_name: string | null;
        label: string;
        price: number;
        commission: number;
      };

  const allEntries: Entry[] = [
    ...detail.services.map<Entry>((s) => ({
      kind: "service",
      id: `svc-${s.id}`,
      date: s.date,
      client_id: s.client_id,
      client_name: s.client_name,
      label: s.service_name ?? "—",
      price: Number(s.price ?? 0),
      commission: Number(s.commission ?? 0),
    })),
    ...detail.products.map<Entry>((p) => ({
      kind: "product",
      id: `prod-${p.id}`,
      date: p.date,
      client_id: p.client_id,
      client_name: p.client_name,
      label: p.product_name ?? "—",
      price: Number(p.price ?? 0),
      commission: Number(p.commission ?? 0),
    })),
  ];

  if (allEntries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4 text-center">
        {t("adash_noServices")}
      </p>
    );
  }

  const buckets = groupByDay(allEntries, (e) => e.date);

  return (
    <div className="space-y-3">
      {buckets.map((b, idx) => {
        const services = b.items.filter((e) => e.kind === "service");
        const products = b.items.filter((e) => e.kind === "product");
        return (
          <DayBlock
            key={b.dayKey}
            title={dayLabel(b.day, t("day_today"), t("day_yesterday"))}
            defaultOpen={idx === 0}
            compact={compact}
          >
            {services.length > 0 && (
              <div className="space-y-1.5">
                <SectionLabel>{t("adash_servicesSection")}</SectionLabel>
                {services.map((s) => (
                  <DetailRow
                    key={s.id}
                    icon={<Scissors className="h-3.5 w-3.5 text-gold" />}
                    title={s.label}
                    clientId={s.client_id}
                    clientName={s.client_name}
                    price={s.price}
                    commission={s.commission}
                  />
                ))}
              </div>
            )}
            {products.length > 0 && (
              <div className="space-y-1.5 mt-3">
                <SectionLabel>{t("adash_productsSection")}</SectionLabel>
                {products.map((p) => (
                  <DetailRow
                    key={p.id}
                    icon={<ShoppingBag className="h-3.5 w-3.5 text-gold" />}
                    title={p.label}
                    clientId={p.client_id}
                    clientName={p.client_name}
                    price={p.price}
                    commission={p.commission}
                  />
                ))}
              </div>
            )}
          </DayBlock>
        );
      })}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
      {children}
    </div>
  );
}

function DayBlock({
  title,
  defaultOpen,
  compact,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  compact?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div
      className={cn(
        "rounded-lg border border-border overflow-hidden",
        compact ? "bg-background/40" : "bg-card",
      )}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-background/60 transition-colors text-left">
          <span className="font-display text-sm text-foreground">{title}</span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="p-3 pt-2">{children}</div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function DetailRow({
  icon,
  title,
  clientId,
  clientName,
  price,
  commission,
}: {
  icon: React.ReactNode;
  title: string;
  clientId: string;
  clientName: string | null;
  price: number;
  commission: number;
}) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap rounded-md border border-border/60 bg-background/30 px-3 py-2">
      <div className="min-w-0">
        <div className="text-sm text-foreground inline-flex items-center gap-2">
          {icon}
          {title}
        </div>
        <Link
          to="/customers/$clientId"
          params={{ clientId }}
          className="text-xs text-muted-foreground hover:text-gold inline-flex items-center gap-1"
        >
          {clientName ?? "—"} <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
      <div className="text-right">
        <div className="text-xs text-muted-foreground">
          {t("adash_priceLabel")}: {formatCRC(price)}
        </div>
        <div className="text-sm text-gold inline-flex items-center gap-1">
          <Coins className="h-3 w-3" />
          {t("adash_commissionLabel")}: {formatCRC(commission)}
        </div>
      </div>
    </div>
  );
}

interface DebugSaleRow {
  id: string;
  closed_at: string;
  payment_method: string | null;
  total_amount: number;
  base_amount: number;
  vat_amount: number;
  apply_tax: boolean;
  total_commission: number;
  payment_splits: unknown;
}

function ClosedSalesDebug({
  from,
  to,
  totalRevenue,
  ivaImplied,
  commissions,
}: {
  from: Date;
  to: Date;
  totalRevenue: number;
  ivaImplied: number;
  commissions: number;
}) {
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["admin-debug-closed-sales", from.toISOString(), to.toISOString(), open],
    enabled: open,
    queryFn: async (): Promise<DebugSaleRow[]> => {
      const { data, error } = await supabase
        .from("closed_sales")
        .select(
          "id, closed_at, payment_method, total_amount, base_amount, vat_amount, apply_tax, total_commission, payment_splits",
        )
        .gte("closed_at", from.toISOString())
        .lte("closed_at", to.toISOString())
        .order("closed_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as DebugSaleRow[];
    },
  });

  const sumTotal = (data ?? []).reduce((a, r) => a + Number(r.total_amount || 0), 0);
  const sumIvaImplied = (data ?? []).reduce(
    (a, r) => a + (Number(r.total_amount || 0) - Number(r.total_amount || 0) / 1.13),
    0,
  );
  const sumCommission = (data ?? []).reduce(
    (a, r) => a + Number(r.total_commission || 0),
    0,
  );

  return (
    <Card className="mt-6 bg-card border-dashed border-border">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-gold" />
              <span className="font-display text-sm">
                Debug · reconciliación closed_sales (admin)
              </span>
            </div>
            {open ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            )}
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="px-5 pb-5 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
              <DebugStat label="KPI · Cobrado" value={formatCRC(totalRevenue)} />
              <DebugStat label="Σ total_amount" value={formatCRC(sumTotal)} match={Math.abs(sumTotal - totalRevenue) < 1} />
              <DebugStat label="KPI · IVA implícito" value={formatCRC(ivaImplied)} />
              <DebugStat label="Σ IVA (total − total/1.13)" value={formatCRC(sumIvaImplied)} match={Math.abs(sumIvaImplied - ivaImplied) < 1} />
              <DebugStat label="KPI · Comisiones" value={formatCRC(commissions)} />
              <DebugStat label="Σ total_commission" value={formatCRC(sumCommission)} match={Math.abs(sumCommission - commissions) < 1} />
            </div>
            <div className="overflow-x-auto rounded border border-border">
              <table className="w-full text-[11px]">
                <thead className="text-muted-foreground bg-background/50">
                  <tr>
                    <th className="text-left p-2">closed_sale_id</th>
                    <th className="text-left p-2">payment</th>
                    <th className="text-right p-2">final_total</th>
                    <th className="text-right p-2">subtotal_sin_iva</th>
                    <th className="text-right p-2">iva</th>
                    <th className="text-right p-2">commission</th>
                    <th className="text-left p-2">breakdown</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="p-3 text-center text-muted-foreground">
                        Cargando…
                      </td>
                    </tr>
                  ) : (data ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-3 text-center text-muted-foreground">
                        Sin ventas en el rango.
                      </td>
                    </tr>
                  ) : (
                    (data ?? []).map((r) => {
                      const total = Number(r.total_amount || 0);
                      const subtotal = total / 1.13;
                      const iva = total - subtotal;
                      return (
                        <tr key={r.id} className="border-t border-border/60 align-top">
                          <td className="p-2 font-mono text-[10px] text-muted-foreground">
                            {r.id.slice(0, 8)}…
                          </td>
                          <td className="p-2">{r.payment_method ?? "—"}</td>
                          <td className="p-2 text-right tabular-nums">{formatCRC(total)}</td>
                          <td className="p-2 text-right tabular-nums">{formatCRC(subtotal)}</td>
                          <td className="p-2 text-right tabular-nums">{formatCRC(iva)}</td>
                          <td className="p-2 text-right tabular-nums">
                            {formatCRC(Number(r.total_commission || 0))}
                          </td>
                          <td className="p-2 font-mono text-[10px] text-muted-foreground max-w-[240px] truncate">
                            {JSON.stringify(r.payment_splits ?? [])}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function DebugStat({ label, value, match }: { label: string; value: string; match?: boolean }) {
  return (
    <div className="rounded border border-border bg-background/40 p-2">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          "font-mono text-sm tabular-nums",
          match === true && "text-emerald-500",
          match === false && "text-amber-500",
        )}
      >
        {value}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Tablet-friendly mix panels (Gift cards, Payment methods, Service vs Product)
// All additive — they query independently and never alter existing calculations.
// -----------------------------------------------------------------------------

function PanelShell({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Users;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="bg-card border-border p-5">
      <div className="flex items-center gap-2 mb-4">
        <Icon className="h-4 w-4 text-gold" />
        <h3 className="font-display text-base text-foreground">{title}</h3>
      </div>
      {children}
    </Card>
  );
}

function PanelRow({
  label,
  value,
  accent,
  warn,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  accent?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2 border-b border-border/40 last:border-b-0">
      <span className="text-sm text-muted-foreground flex items-center gap-2">
        {label}
      </span>
      <span
        className={cn(
          "font-display text-base tabular-nums",
          accent && "text-gold",
          warn && "text-amber-500",
          !accent && !warn && "text-foreground",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function GiftCardMetricsPanel({ from, to }: { from: Date; to: Date }) {
  const { data } = useQuery({
    queryKey: ["admin-giftcard-metrics", from.toISOString(), to.toISOString()],
    queryFn: async () => {
      const sevenDays = new Date();
      sevenDays.setDate(sevenDays.getDate() + 7);

      // Sold in period
      const { data: sold } = await supabase
        .from("gift_cards")
        .select("id, initial_amount, remaining_amount, status, expires_at")
        .gte("sold_at", from.toISOString())
        .lte("sold_at", to.toISOString());

      // Redeemed in period
      const { data: redemptions } = await supabase
        .from("gift_card_redemptions")
        .select("amount_redeemed")
        .gte("redeemed_at", from.toISOString())
        .lte("redeemed_at", to.toISOString());

      // Outstanding balance (all-time, active cards)
      const { data: outstanding } = await supabase
        .from("gift_cards")
        .select("remaining_amount")
        .eq("status", "active");

      // Expiring soon (next 7 days, active)
      const { data: expiringSoon } = await supabase
        .from("gift_cards")
        .select("id")
        .eq("status", "active")
        .gt("remaining_amount", 0)
        .lte("expires_at", sevenDays.toISOString())
        .gte("expires_at", new Date().toISOString());

      return {
        sold_count: sold?.length ?? 0,
        sold_total: (sold ?? []).reduce((s, r) => s + Number(r.initial_amount ?? 0), 0),
        redeemed_total: (redemptions ?? []).reduce((s, r) => s + Number(r.amount_redeemed ?? 0), 0),
        outstanding_total: (outstanding ?? []).reduce((s, r) => s + Number(r.remaining_amount ?? 0), 0),
        expiring_count: expiringSoon?.length ?? 0,
      };
    },
  });

  return (
    <PanelShell icon={Gift} title="Gift cards">
      <PanelRow
        label={<><Gift className="h-3.5 w-3.5" /> Vendidas (período)</>}
        value={`${data?.sold_count ?? 0}`}
      />
      <PanelRow label="Total vendido" value={formatCRC(data?.sold_total ?? 0)} accent />
      <PanelRow label="Total canjeado" value={formatCRC(data?.redeemed_total ?? 0)} />
      <PanelRow label="Saldo pendiente (activo)" value={formatCRC(data?.outstanding_total ?? 0)} />
      <PanelRow
        label={<><AlertTriangle className="h-3.5 w-3.5 text-amber-500" /> Vencen en 7 días</>}
        value={data?.expiring_count ?? 0}
        warn={(data?.expiring_count ?? 0) > 0}
      />
    </PanelShell>
  );
}

function PaymentMethodPanel({ from, to }: { from: Date; to: Date }) {
  const { data } = useQuery({
    queryKey: ["admin-payment-methods", from.toISOString(), to.toISOString()],
    queryFn: async () => {
      const { data: rows } = await supabase
        .from("closed_sales")
        .select("payment_method, total_amount, payment_splits")
        .gte("closed_at", from.toISOString())
        .lte("closed_at", to.toISOString());

      const totals = new Map<string, number>();
      for (const r of rows ?? []) {
        const splits = (r.payment_splits as Array<{ method?: string; amount?: number }> | null) ?? [];
        if (Array.isArray(splits) && splits.length > 0) {
          for (const s of splits) {
            const m = String(s.method ?? r.payment_method ?? "otro").toLowerCase();
            totals.set(m, (totals.get(m) ?? 0) + Number(s.amount ?? 0));
          }
        } else {
          const m = String(r.payment_method ?? "otro").toLowerCase();
          totals.set(m, (totals.get(m) ?? 0) + Number(r.total_amount ?? 0));
        }
      }
      const list = Array.from(totals.entries())
        .map(([method, amount]) => ({ method, amount }))
        .sort((a, b) => b.amount - a.amount);
      const grand = list.reduce((s, r) => s + r.amount, 0);
      return { list, grand };
    },
  });

  const iconFor = (m: string) => {
    if (m.includes("efect") || m.includes("cash")) return Banknote;
    if (m.includes("sinpe") || m.includes("transfer")) return Smartphone;
    if (m.includes("gift")) return Gift;
    return CreditCard;
  };
  const labelFor = (m: string) => m.charAt(0).toUpperCase() + m.slice(1);

  return (
    <PanelShell icon={CreditCard} title="Ventas por método de pago">
      {(data?.list ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Sin ventas en el período.</p>
      ) : (
        <>
          {(data?.list ?? []).map((row) => {
            const Icon = iconFor(row.method);
            const pct = data!.grand > 0 ? Math.round((row.amount / data!.grand) * 100) : 0;
            return (
              <div key={row.method} className="py-2 border-b border-border/40 last:border-b-0">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-sm text-foreground flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 text-gold" /> {labelFor(row.method)}
                  </span>
                  <span className="font-display text-sm tabular-nums text-foreground">
                    {formatCRC(row.amount)} <span className="text-xs text-muted-foreground">({pct}%)</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-background/60 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-gold to-gold/60"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </>
      )}
    </PanelShell>
  );
}

function ServiceVsProductPanel({
  serviceRevenue,
  productRevenue,
}: {
  serviceRevenue: number;
  productRevenue: number;
}) {
  const total = serviceRevenue + productRevenue;
  const svcPct = total > 0 ? Math.round((serviceRevenue / total) * 100) : 0;
  const prdPct = total > 0 ? 100 - svcPct : 0;
  return (
    <PanelShell icon={Scissors} title="Servicios vs Productos">
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Scissors className="h-3 w-3 text-emerald-500" /> Servicios
          </div>
          <div className="font-display text-xl text-foreground mt-1 tabular-nums">
            {formatCRC(serviceRevenue)}
          </div>
          <div className="text-xs text-emerald-500">{svcPct}%</div>
        </div>
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <ShoppingBag className="h-3 w-3 text-sky-500" /> Productos
          </div>
          <div className="font-display text-xl text-foreground mt-1 tabular-nums">
            {formatCRC(productRevenue)}
          </div>
          <div className="text-xs text-sky-500">{prdPct}%</div>
        </div>
      </div>
      <div className="h-3 rounded-full overflow-hidden flex bg-background/60">
        <div className="bg-emerald-500" style={{ width: `${svcPct}%` }} />
        <div className="bg-sky-500" style={{ width: `${prdPct}%` }} />
      </div>
      <div className="mt-3 text-xs text-muted-foreground text-center">
        Total: <span className="text-foreground font-semibold">{formatCRC(total)}</span>
      </div>
    </PanelShell>
  );
}

// ---- CSV export -------------------------------------------------------------

function exportBarbersCsv(rows: AdminPerBarberRow[], range: DateRange | null) {
  const periodLabel = range
    ? `${format(range.from, "yyyy-MM-dd")}_${format(range.to, "yyyy-MM-dd")}`
    : "periodo";
  const header = [
    "Barbero",
    "Servicios",
    "Productos",
    "Clientes",
    "Comisión %",
    "Ticket promedio",
    "Ingresos servicios",
    "Ingresos productos",
    "Ingresos totales",
    "Comisión a pagar",
  ];
  const escape = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.map(escape).join(",")];
  for (const r of rows) {
    const revenue = r.service_revenue + r.product_revenue;
    lines.push(
      [
        r.barber_name ?? "—",
        r.service_count,
        r.product_count,
        r.client_count ?? 0,
        `${Math.round((r.commission_rate ?? 0) * 100)}%`,
        Math.round(r.ticket_avg ?? 0),
        Math.round(r.service_revenue),
        Math.round(r.product_revenue),
        Math.round(revenue),
        Math.round(r.commissions_owed),
      ].map(escape).join(","),
    );
  }
  const csv = "\uFEFF" + lines.join("\n"); // BOM for Excel
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rendimiento_barberos_${periodLabel}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
