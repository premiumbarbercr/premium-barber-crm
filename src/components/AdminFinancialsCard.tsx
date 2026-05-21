import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { startOfDay, endOfDay, startOfWeek, endOfWeek } from "date-fns";
import { Coins, TrendingUp, Receipt, Wallet, Percent, Calculator } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { fetchAdminFinancials } from "@/lib/earnings";
import { biweeklyRange } from "@/lib/period";
import { formatCRC } from "@/lib/currency";

type Mode = "today" | "week" | "cycle";

export function AdminFinancialsCard({ anchorDate }: { anchorDate: string | null }) {
  const t = useT();
  const [mode, setMode] = useState<Mode>("today");

  const range = useMemo(() => {
    const now = new Date();
    if (mode === "today") return { from: startOfDay(now), to: endOfDay(now) };
    if (mode === "week")
      return {
        from: startOfWeek(now, { weekStartsOn: 1 }),
        to: endOfWeek(now, { weekStartsOn: 1 }),
      };
    if (anchorDate) return biweeklyRange(anchorDate, now);
    return { from: startOfDay(now), to: endOfDay(now) };
  }, [mode, anchorDate]);

  const { data, isLoading } = useQuery({
    queryKey: ["admin-financials", range.from.toISOString(), range.to.toISOString()],
    queryFn: () => fetchAdminFinancials(range),
  });

  return (
    <Card className="p-5 bg-card border-border">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <h3 className="font-display text-lg flex items-center gap-2">
          <Wallet className="h-4 w-4 text-gold" /> {t("admin_fin_title")}
        </h3>
        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant={mode === "today" ? "default" : "outline"} onClick={() => setMode("today")}>
            {t("admin_fin_today")}
          </Button>
          <Button size="sm" variant={mode === "week" ? "default" : "outline"} onClick={() => setMode("week")}>
            {t("admin_fin_thisWeek")}
          </Button>
          {anchorDate && (
            <Button size="sm" variant={mode === "cycle" ? "default" : "outline"} onClick={() => setMode("cycle")}>
              {t("admin_fin_thisCycle")}
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : !data ? null : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Kpi icon={TrendingUp} label={t("admin_fin_totalRevenue")} value={data.total_revenue} accent />
            <Kpi icon={Percent} label={`IVA (${Math.round((data.vat_rate || 0.13) * 100)}%)`} value={data.vat_amount} />
            <Kpi icon={Calculator} label="Base imponible" value={data.base_revenue} />
            <Kpi icon={Receipt} label={t("admin_fin_serviceRevenue")} value={data.service_revenue} count={data.service_count} />
            <Kpi icon={Receipt} label={t("admin_fin_productRevenue")} value={data.product_revenue} count={data.product_count} />
            <Kpi icon={Coins} label={t("admin_fin_commissionsPaid")} value={data.commissions_paid} />
          </div>
          {data.per_barber.length > 0 && (
            <div className="mt-5">
              <h4 className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
                {t("admin_fin_perBarber")}
              </h4>
              <div className="space-y-2">
                {data.per_barber.map((row) => (
                  <div
                    key={row.barber_id ?? row.barber_name ?? Math.random()}
                    className="rounded-md border border-border bg-background/30 p-3 flex items-center justify-between gap-2 flex-wrap"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-foreground truncate">{row.barber_name ?? "—"}</div>
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {row.service_count} · {row.product_count}
                      </div>
                    </div>
                    <div className="text-right text-xs text-muted-foreground space-y-0.5">
                      <div>
                        {t("admin_fin_grossSvc")}:{" "}
                        <span className="text-foreground">{formatCRC(row.service_revenue)}</span>
                        <span className="text-muted-foreground/70"> · base {formatCRC(row.service_base)}</span>
                      </div>
                      <div>
                        {t("admin_fin_grossProd")}:{" "}
                        <span className="text-foreground">{formatCRC(row.product_revenue)}</span>
                        <span className="text-muted-foreground/70"> · base {formatCRC(row.product_base)}</span>
                      </div>
                      <div className="text-gold">
                        {t("admin_fin_owed")}: {formatCRC(row.commissions_owed)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {data.service_count === 0 && data.product_count === 0 && (
            <p className="text-xs text-muted-foreground mt-3 text-center">{t("admin_fin_empty")}</p>
          )}
        </>
      )}
    </Card>
  );
}

function Kpi({
  icon: Icon, label, value, count, accent,
}: { icon: typeof Coins; label: string; value: number; count?: number; accent?: boolean }) {
  return (
    <div className={`rounded-md border p-3 ${accent ? "border-gold/40 bg-gold/5" : "border-border bg-background/30"}`}>
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
        <Icon className="h-3 w-3 text-gold" />
        {label}
      </div>
      <div className="font-display text-2xl text-foreground">{formatCRC(value)}</div>
      {count != null && <div className="text-[10px] text-muted-foreground mt-0.5">{count}</div>}
    </div>
  );
}
