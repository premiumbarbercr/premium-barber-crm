import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Users, ShoppingBag, Scissors } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/lib/i18n";
import { fetchDailyServicesByBarber } from "@/lib/earnings";
import { groupByDay, dayLabel } from "@/lib/group-by-day";
import { DayGroup } from "@/components/DayGroup";
import { formatCRC } from "@/lib/currency";
import {
  QuickDateFilter,
  quickRangeBounds,
  type QuickDateValue,
} from "@/components/QuickDateFilter";

export function DailyServicesByBarberPanel() {
  const t = useT();
  const [filter, setFilter] = useState<QuickDateValue>(() => {
    const b = quickRangeBounds("today");
    return { range: "today", from: b.from, to: b.to };
  });

  const range = useMemo(() => {
    if (filter.from && filter.to) return { from: filter.from, to: filter.to };
    const b = quickRangeBounds("today");
    return { from: b.from!, to: b.to! };
  }, [filter]);

  const { data, isLoading } = useQuery({
    queryKey: [
      "daily-services",
      range.from.toISOString(),
      range.to.toISOString(),
    ],
    queryFn: () => fetchDailyServicesByBarber(range),
  });

  const groups = data ?? [];

  // Flatten into day-keyed buckets (visit dates may span the selected range).
  const dayBuckets = useMemo(() => {
    type Row = {
      barber_name: string;
      barber_id: string | null;
      service_count: number;
      product_count: number;
      visit: (typeof groups)[number]["visits"][number];
    };
    const flat: Row[] = [];
    for (const g of groups) {
      for (const v of g.visits) {
        flat.push({
          barber_name: g.barber_name,
          barber_id: g.barber_id,
          service_count: 1,
          product_count: v.products.length,
          visit: v,
        });
      }
    }
    return groupByDay(flat, (r) => r.visit.confirmed_at);
  }, [groups]);

  return (
    <Card className="p-5 bg-card border-border">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div>
          <h3 className="font-display text-lg flex items-center gap-2">
            <Scissors className="h-4 w-4 text-gold" /> {t("recp_today_title")}
          </h3>
          <p className="text-xs text-muted-foreground mt-1">{t("recp_today_subtitle")}</p>
        </div>
        <QuickDateFilter value={filter} onChange={setFilter} includeAll={false} />
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : dayBuckets.length === 0 ? (
        <div className="text-sm text-muted-foreground py-6 text-center">
          {t("recp_today_noActivity")}
        </div>
      ) : (
        <div className="space-y-3">
          {dayBuckets.map((bucket, idx) => {
            // Per-day aggregates (group by barber inside)
            const byBarber = new Map<string, { name: string; visits: typeof bucket.items }>();
            const clients = new Set<string>();
            let serviceCount = 0;
            let productCount = 0;
            let revenue = 0;
            for (const row of bucket.items) {
              clients.add(row.visit.client_id);
              serviceCount += 1;
              productCount += row.product_count;
              revenue += Number(row.visit.service_price ?? 0);
              for (const p of row.visit.products) {
                if (p.sold_status === "sold") revenue += Number(p.price ?? 0);
              }
              const key = row.barber_id ?? row.barber_name;
              const existing = byBarber.get(key);
              if (existing) existing.visits.push(row);
              else byBarber.set(key, { name: row.barber_name, visits: [row] });
            }

            return (
              <DayGroup
                key={bucket.dayKey}
                title={dayLabel(bucket.day, t("day_today"), t("day_yesterday"))}
                defaultOpen={idx === 0}
                summary={{
                  clients: clients.size,
                  services: serviceCount,
                  products: productCount,
                  amount: revenue > 0 ? revenue : undefined,
                  amountLabel: t("day_revenueLabel"),
                }}
              >
                {Array.from(byBarber.values()).map((b) => (
                  <div
                    key={b.name}
                    className="rounded-md border border-border bg-background/30 p-4"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                      <div className="font-display text-base flex items-center gap-2">
                        <Users className="h-4 w-4 text-gold" />
                        {b.name}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span>
                          <span className="text-foreground font-medium">{b.visits.length}</span>{" "}
                          {t("recp_today_servicesCount")}
                        </span>
                        <span>·</span>
                        <span>
                          <span className="text-foreground font-medium">
                            {b.visits.reduce((a, r) => a + r.product_count, 0)}
                          </span>{" "}
                          {t("recp_today_productsCount")}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {b.visits.map((row) => {
                        const v = row.visit;
                        return (
                          <div
                            key={v.rec_id}
                            className="rounded-md border border-border/60 bg-background/40 p-3"
                          >
                            <div className="flex items-start justify-between gap-2 flex-wrap">
                              <div className="min-w-0">
                                <div className="text-sm text-foreground">
                                  {v.service_name ?? "—"}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {v.client_name ?? "—"} ·{" "}
                                  {format(new Date(v.confirmed_at), "p")}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                  {t("recp_today_servicePrice")}
                                </div>
                                <div className="text-sm text-foreground font-medium">
                                  {v.service_price != null
                                    ? formatCRC(Number(v.service_price))
                                    : "—"}
                                </div>
                              </div>
                            </div>
                            {v.products.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-border/60">
                                <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
                                  <ShoppingBag className="h-3 w-3" />
                                  {t("recp_today_productsLabel")}
                                </div>
                                <div className="space-y-1">
                                  {v.products.map((p) => (
                                    <div
                                      key={p.product_id}
                                      className="flex items-center justify-between gap-2 text-xs"
                                    >
                                      <span className="text-foreground truncate">
                                        {p.product_name}
                                        {p.brand ? (
                                          <span className="text-muted-foreground">
                                            {" "}
                                            · {p.brand}
                                          </span>
                                        ) : null}
                                      </span>
                                      <span className="flex items-center gap-2 shrink-0">
                                        <Badge
                                          variant="outline"
                                          className={
                                            p.sold_status === "sold"
                                              ? "border-emerald-500/40 text-emerald-400"
                                              : p.sold_status === "not_sold"
                                                ? "border-destructive/40 text-destructive"
                                                : "border-border text-muted-foreground"
                                          }
                                        >
                                          {p.sold_status === "sold"
                                            ? t("recp_today_productSold")
                                            : p.sold_status === "not_sold"
                                              ? t("recp_today_productNotSold")
                                              : t("recp_today_productPending")}
                                        </Badge>
                                        <span className="text-foreground">
                                          {p.price != null ? formatCRC(Number(p.price)) : "—"}
                                        </span>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </DayGroup>
            );
          })}
        </div>
      )}
    </Card>
  );
}
