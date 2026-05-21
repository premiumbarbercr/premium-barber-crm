import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ArrowLeft, Scissors } from "lucide-react";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { formatCRC } from "@/lib/currency";

const searchSchema = z.object({
  from: z.string().optional().default(""),
  to: z.string().optional().default(""),
  barberId: z.string().optional().default(""),
});

export const Route = createFileRoute("/_app/admin-services")({
  validateSearch: searchSchema,
  component: AdminServicesPage,
});

interface ServiceRow {
  id: string;
  closed_at: string;
  label: string;
  line_total: number;
  client_name: string | null;
  client_id: string | null;
  barber_name: string | null;
}

function AdminServicesPage() {
  const t = useT();
  const { hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const { from, to, barberId } = Route.useSearch();

  const { data, isLoading } = useQuery({
    queryKey: ["admin-services-performed", from, to, barberId],
    enabled: isAdmin && !!from && !!to,
    queryFn: async (): Promise<ServiceRow[]> => {
      // Source of truth: closed_sale_items (kind='service') joined with closed_sales.
      let q = supabase
        .from("closed_sale_items")
        .select(
          "id, label, line_total, kind, closed_sales:closed_sale_id(id, closed_at, barber_id, client_id, clients:client_id(id, full_name), barbers:barber_id(id, full_name))",
        )
        .eq("kind", "service")
        .gte("closed_sales.closed_at", from)
        .lte("closed_sales.closed_at", to);
      const { data, error } = await q;
      if (error) throw error;
      const rows: ServiceRow[] = (data ?? [])
        .filter((r: any) => r.closed_sales)
        .filter((r: any) => !barberId || r.closed_sales?.barber_id === barberId)
        .map((r: any) => ({
          id: r.id,
          closed_at: r.closed_sales.closed_at,
          label: r.label,
          line_total: Number(r.line_total ?? 0),
          client_name: r.closed_sales.clients?.full_name ?? null,
          client_id: r.closed_sales.clients?.id ?? null,
          barber_name: r.closed_sales.barbers?.full_name ?? null,
        }))
        .sort((a, b) => b.closed_at.localeCompare(a.closed_at));
      return rows;
    },
  });

  if (!isAdmin) return <Navigate to="/dashboard" />;

  return (
    <div>
      <PageHeader
        title={t("perf_servicesListTitle")}
        subtitle={t("perf_adminBizSubtitle")}
        actions={
          <Link
            to="/my-performance"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-gold"
          >
            <ArrowLeft className="h-4 w-4" /> {t("back")}
          </Link>
        }
      />
      <Card className="p-5 bg-card border-border">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        ) : !data || data.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            {t("perf_noSales")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
                  <th className="text-left py-2 pr-3">{t("perf_colClient")}</th>
                  <th className="text-left py-2 pr-3">{t("perf_colService")}</th>
                  <th className="text-left py-2 pr-3">{t("perf_colBarber")}</th>
                  <th className="text-left py-2 pr-3">{t("perf_colDate")}</th>
                  <th className="text-right py-2">{t("perf_colPrice")}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => (
                  <tr key={row.id} className="border-b border-border/40">
                    <td className="py-2 pr-3">
                      {row.client_id && row.client_name ? (
                        <Link
                          to="/customers/$clientId"
                          params={{ clientId: row.client_id }}
                          className="text-foreground hover:text-gold"
                        >
                          {row.client_name}
                        </Link>
                      ) : (
                        row.client_name ?? "—"
                      )}
                    </td>
                    <td className="py-2 pr-3 text-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <Scissors className="h-3 w-3 text-gold" />
                        {row.label}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {row.barber_name ?? "—"}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {format(new Date(row.closed_at), "PP p")}
                    </td>
                    <td className="py-2 text-right font-display text-gold">
                      {formatCRC(row.line_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
