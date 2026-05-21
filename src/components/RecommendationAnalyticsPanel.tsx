import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Sparkles,
  ShoppingBag,
  Award,
  AlertTriangle,
  Users,
  Lightbulb,
  ArrowUpCircle,
  ArrowDownCircle,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { type DateRange, type PeriodPreset, rangeFromPreset } from "@/lib/period";
import { formatCRC, formatDelta } from "@/lib/currency";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DateRangeFilter } from "@/components/DateRangeFilter";

interface AnalyticsResponse {
  is_admin: boolean;
  is_barber_scope: boolean;
  totals: {
    style_recommendations: number;
    product_recommendations: number;
    confirmed_product_sales: number;
    product_revenue: number;
    product_conversion_rate: number;
  };
  top_styles: Array<{
    style_id: string;
    title: string;
    category: string;
    storage_path: string;
    rec_count: number;
    sales_count: number;
    conversion_rate: number;
  }>;
  top_products: Array<{
    product_id: string;
    product_name: string;
    brand: string | null;
    rec_count: number;
    sold_count: number;
    revenue: number;
    conversion_rate: number;
  }>;
  best_barbers: Array<{
    barber_id: string;
    barber_name: string;
    rec_count: number;
    sold_count: number;
    revenue: number;
    conversion_rate: number;
  }>;
  unsold_products: Array<{
    product_id: string;
    product_name: string;
    brand: string | null;
    rec_count: number;
  }>;
}

interface Props {
  /** When true, hides revenue figures (reception view). Default false. */
  hideRevenue?: boolean;
  /** Optional anchor date for biweekly preset. */
  anchorDate?: string | null;
}

function styleConvRate(d: AnalyticsResponse): number {
  // Aggregate style conv rate from top_styles weighted by rec_count
  if (!d.top_styles.length) return 0;
  const totalRecs = d.top_styles.reduce((a, s) => a + s.rec_count, 0);
  const totalSales = d.top_styles.reduce((a, s) => a + s.sales_count, 0);
  if (totalRecs === 0) return 0;
  return Math.round((totalSales / totalRecs) * 1000) / 10;
}

function overallConvRate(d: AnalyticsResponse): number {
  const recs = d.totals.style_recommendations + d.totals.product_recommendations;
  const sales =
    d.totals.confirmed_product_sales +
    d.top_styles.reduce((a, s) => a + s.sales_count, 0);
  if (recs === 0) return 0;
  return Math.round((sales / recs) * 1000) / 10;
}

export function RecommendationAnalyticsPanel({ hideRevenue = false, anchorDate = null }: Props) {
  const t = useT();
  const tx = t as unknown as (k: string) => string;
  const [preset, setPreset] = useState<PeriodPreset>("week");
  const [custom, setCustom] = useState<DateRange | null>(null);
  const range = rangeFromPreset(preset, anchorDate, custom ?? undefined);

  // Compute previous-period range of equal length
  const prevRange = range
    ? (() => {
        const span = range.to.getTime() - range.from.getTime();
        return {
          from: new Date(range.from.getTime() - span),
          to: new Date(range.from.getTime()),
        };
      })()
    : null;

  const { data, isLoading } = useQuery({
    queryKey: ["rec-analytics", range?.from?.toISOString(), range?.to?.toISOString()],
    enabled: !!range,
    queryFn: async (): Promise<AnalyticsResponse> => {
      const { data, error } = await supabase.rpc("get_recommendation_analytics", {
        p_from: range!.from.toISOString(),
        p_to: range!.to.toISOString(),
      });
      if (error) throw error;
      return data as unknown as AnalyticsResponse;
    },
  });

  const { data: prevData } = useQuery({
    queryKey: ["rec-analytics-prev", prevRange?.from?.toISOString(), prevRange?.to?.toISOString()],
    enabled: !!prevRange,
    queryFn: async (): Promise<AnalyticsResponse> => {
      const { data, error } = await supabase.rpc("get_recommendation_analytics", {
        p_from: prevRange!.from.toISOString(),
        p_to: prevRange!.to.toISOString(),
      });
      if (error) throw error;
      return data as unknown as AnalyticsResponse;
    },
  });

  const overall = data ? overallConvRate(data) : 0;
  const prevOverall = prevData ? overallConvRate(prevData) : 0;
  const overallDelta = formatDelta(overall, prevOverall);

  const styleConv = data ? styleConvRate(data) : 0;
  const prevStyleConv = prevData ? styleConvRate(prevData) : 0;
  const styleDelta = formatDelta(styleConv, prevStyleConv);

  const prodConv = data?.totals.product_conversion_rate ?? 0;
  const prevProdConv = prevData?.totals.product_conversion_rate ?? 0;
  const prodDelta = formatDelta(prodConv, prevProdConv);

  const revenue = data?.totals.product_revenue ?? 0;
  const prevRevenue = prevData?.totals.product_revenue ?? 0;
  const revenueDelta = formatDelta(revenue, prevRevenue);

  // Low conversion: products with rec_count >= 3 and conversion_rate < 20%
  const lowConv = (data?.top_products ?? []).filter(
    (p) => p.rec_count >= 3 && p.conversion_rate < 20,
  );

  // Suggestions
  const pushSuggestions = (data?.top_products ?? [])
    .filter((p) => p.conversion_rate >= 50 && p.sold_count >= 2)
    .slice(0, 3);
  const reduceSuggestions = (data?.unsold_products ?? [])
    .filter((p) => p.rec_count >= 5)
    .slice(0, 3);

  return (
    <Card className="p-5 bg-card border-border">
      <div className="flex items-center gap-2 mb-4">
        <Sparkles className="h-4 w-4 text-gold" />
        <h3 className="font-display text-lg">{tx("convAnalytics_title")}</h3>
      </div>

      <div className="mb-4">
        <DateRangeFilter
          preset={preset}
          onPresetChange={setPreset}
          custom={custom}
          onCustomChange={setCustom}
          biWeeklyAnchor={anchorDate}
        />
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : !data ? (
        <p className="text-sm text-muted-foreground">{tx("convAnalytics_empty")}</p>
      ) : (
        <div className="space-y-5">
          {/* Hero KPI: Overall conversion */}
          <div className="rounded-lg border border-gold/30 bg-gradient-to-br from-gold/10 to-transparent p-5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              {tx("convAnalytics_overallConv")}
            </div>
            <div className="flex items-baseline gap-3 flex-wrap">
              <div className="font-display text-4xl text-gold">{overall}%</div>
              <DeltaBadge delta={overallDelta} t={tx} />
            </div>
          </div>

          {/* KPIs row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiWithDelta
              label={tx("convAnalytics_styleConv")}
              value={`${styleConv}%`}
              delta={styleDelta}
              t={tx}
            />
            <KpiWithDelta
              label={tx("convAnalytics_productConvRate")}
              value={`${prodConv}%`}
              delta={prodDelta}
              t={tx}
            />
            <Kpi label={tx("convAnalytics_styleRecs")} value={data.totals.style_recommendations} />
            <Kpi
              label={tx("convAnalytics_productRecs")}
              value={data.totals.product_recommendations}
            />
            <Kpi
              label={tx("convAnalytics_confirmedSales")}
              value={data.totals.confirmed_product_sales}
            />
            {!hideRevenue && (
              <KpiWithDelta
                label={tx("convAnalytics_aiRevenue")}
                value={formatCRC(revenue)}
                delta={revenueDelta}
                t={tx}
                wide
              />
            )}
          </div>

          {/* System suggestions */}
          {!hideRevenue && (pushSuggestions.length > 0 || reduceSuggestions.length > 0) && (
            <Section icon={Lightbulb} title={tx("convAnalytics_suggestions")}>
              <div className="grid md:grid-cols-2 gap-3">
                <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <ArrowUpCircle className="h-4 w-4 text-emerald-400" />
                    <span className="text-sm font-medium text-emerald-400">
                      {tx("convAnalytics_suggestPush")}
                    </span>
                  </div>
                  {pushSuggestions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {tx("convAnalytics_noSuggestions")}
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {pushSuggestions.map((p) => (
                        <li key={p.product_id} className="text-xs text-foreground">
                          <span className="font-medium">
                            {p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                          </span>
                          <span className="text-muted-foreground"> — {p.conversion_rate}%</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[10px] text-muted-foreground mt-2 italic">
                    {tx("convAnalytics_pushReason")}
                  </p>
                </div>
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <ArrowDownCircle className="h-4 w-4 text-destructive" />
                    <span className="text-sm font-medium text-destructive">
                      {tx("convAnalytics_suggestReduce")}
                    </span>
                  </div>
                  {reduceSuggestions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {tx("convAnalytics_noSuggestions")}
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {reduceSuggestions.map((p) => (
                        <li key={p.product_id} className="text-xs text-foreground">
                          <span className="font-medium">
                            {p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                          </span>
                          <span className="text-muted-foreground">
                            {" "}
                            — {p.rec_count} {tx("convAnalytics_recs")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[10px] text-muted-foreground mt-2 italic">
                    {tx("convAnalytics_reduceReason")}
                  </p>
                </div>
              </div>
            </Section>
          )}

          {/* Top styles */}
          <Section icon={TrendingUp} title={tx("convAnalytics_topStyles")}>
            {data.top_styles.length === 0 ? (
              <Empty t={tx} />
            ) : (
              <div className="space-y-2">
                {data.top_styles.map((s) => (
                  <Row
                    key={s.style_id}
                    title={s.title}
                    subtitle={`${s.rec_count} ${tx("convAnalytics_recs")} · ${s.sales_count} ${tx("convAnalytics_sales")}`}
                    rate={s.conversion_rate}
                    t={tx}
                  />
                ))}
              </div>
            )}
          </Section>

          {/* Top products */}
          <Section icon={ShoppingBag} title={tx("convAnalytics_topProducts")}>
            {data.top_products.length === 0 ? (
              <Empty t={tx} />
            ) : (
              <div className="space-y-2">
                {data.top_products.map((p) => (
                  <Row
                    key={p.product_id}
                    title={p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                    subtitle={`${p.rec_count} ${tx("convAnalytics_recs")} · ${p.sold_count} ${tx("convAnalytics_sales")}${
                      hideRevenue ? "" : ` · ${formatCRC(p.revenue)}`
                    }`}
                    rate={p.conversion_rate}
                    t={tx}
                  />
                ))}
              </div>
            )}
          </Section>

          {/* Low conversion products */}
          {lowConv.length > 0 && (
            <Section icon={TrendingDown} title={tx("convAnalytics_lowConv")}>
              <div className="space-y-2">
                {lowConv.map((p) => (
                  <Row
                    key={p.product_id}
                    title={p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                    subtitle={`${p.rec_count} ${tx("convAnalytics_recs")} · ${p.sold_count} ${tx("convAnalytics_sales")}`}
                    rate={p.conversion_rate}
                    t={tx}
                  />
                ))}
              </div>
            </Section>
          )}

          {/* Best barbers (admin only) */}
          {data.is_admin && (
            <Section icon={Award} title={tx("convAnalytics_bestBarbers")}>
              {data.best_barbers.length === 0 ? (
                <Empty t={tx} />
              ) : (
                <div className="space-y-2">
                  {data.best_barbers.map((b) => (
                    <Row
                      key={b.barber_id}
                      title={b.barber_name}
                      subtitle={`${b.rec_count} ${tx("convAnalytics_recs")} · ${b.sold_count} ${tx("convAnalytics_sales")} · ${formatCRC(b.revenue)}`}
                      rate={b.conversion_rate}
                      t={tx}
                    />
                  ))}
                </div>
              )}
            </Section>
          )}

          {/* Recommended but never sold */}
          <Section icon={AlertTriangle} title={tx("convAnalytics_unsold")}>
            {data.unsold_products.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">{tx("convAnalytics_noUnsold")}</p>
            ) : (
              <div className="space-y-2">
                {data.unsold_products.map((p) => (
                  <div
                    key={p.product_id}
                    className="rounded-md border border-border bg-background/30 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-foreground truncate">
                        {p.brand ? `${p.product_name} · ${p.brand}` : p.product_name}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {p.rec_count} {tx("convAnalytics_recs")}
                      </div>
                    </div>
                    <Badge variant="outline" className="border-destructive/40 text-destructive text-[10px]">
                      0%
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
    </Card>
  );
}

function DeltaBadge({
  delta,
  t,
}: {
  delta: { label: string; tone: "up" | "down" | "flat" };
  t: (k: string) => string;
}) {
  const Icon = delta.tone === "up" ? TrendingUp : delta.tone === "down" ? TrendingDown : Minus;
  const tone =
    delta.tone === "up"
      ? "border-emerald-500/40 text-emerald-400"
      : delta.tone === "down"
        ? "border-destructive/40 text-destructive"
        : "border-border text-muted-foreground";
  return (
    <div className="flex items-center gap-1.5">
      <Badge variant="outline" className={`${tone} text-xs flex items-center gap-1`}>
        <Icon className="h-3 w-3" />
        {delta.label}
      </Badge>
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {t("convAnalytics_vsPrev")}
      </span>
    </div>
  );
}

function Kpi({ label, value, wide = false }: { label: string; value: string | number; wide?: boolean }) {
  return (
    <div
      className={`rounded-md border border-border bg-background/30 p-3 ${
        wide ? "col-span-2 md:col-span-1" : ""
      }`}
    >
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 truncate">
        {label}
      </div>
      <div className="font-display text-2xl text-foreground">{value}</div>
    </div>
  );
}

function KpiWithDelta({
  label,
  value,
  delta,
  t,
  wide = false,
}: {
  label: string;
  value: string | number;
  delta: { label: string; tone: "up" | "down" | "flat" };
  t: (k: string) => string;
  wide?: boolean;
}) {
  const Icon = delta.tone === "up" ? TrendingUp : delta.tone === "down" ? TrendingDown : Minus;
  const toneCls =
    delta.tone === "up"
      ? "text-emerald-400"
      : delta.tone === "down"
        ? "text-destructive"
        : "text-muted-foreground";
  return (
    <div
      className={`rounded-md border border-border bg-background/30 p-3 ${
        wide ? "col-span-2 md:col-span-1" : ""
      }`}
    >
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 truncate">
        {label}
      </div>
      <div className="font-display text-2xl text-foreground">{value}</div>
      <div className={`flex items-center gap-1 text-[10px] mt-1 ${toneCls}`} title={t("convAnalytics_vsPrev")}>
        <Icon className="h-3 w-3" />
        {delta.label}
      </div>
    </div>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Sparkles;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <Icon className="h-3.5 w-3.5 text-gold" />
        <h4 className="text-sm font-medium text-foreground">{title}</h4>
      </div>
      {children}
    </div>
  );
}

function Row({
  title,
  subtitle,
  rate,
  t,
}: {
  title: string;
  subtitle: string;
  rate: number;
  t: (k: string) => string;
}) {
  const tone =
    rate >= 50
      ? "border-emerald-500/40 text-emerald-400"
      : rate >= 20
        ? "border-gold/40 text-gold"
        : "border-border text-muted-foreground";
  return (
    <div className="rounded-md border border-border bg-background/30 p-3 flex items-center justify-between gap-3 flex-wrap">
      <div className="min-w-0">
        <div className="text-sm text-foreground truncate">{title}</div>
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{subtitle}</div>
      </div>
      <div className="text-right">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
          {t("convAnalytics_conversion")}
        </div>
        <Badge variant="outline" className={`${tone} text-sm`}>
          {rate}%
        </Badge>
      </div>
    </div>
  );
}

function Empty({ t }: { t: (k: string) => string }) {
  return (
    <p className="text-xs text-muted-foreground py-2 flex items-center gap-1">
      <Users className="h-3 w-3" /> {t("convAnalytics_empty")}
    </p>
  );
}
