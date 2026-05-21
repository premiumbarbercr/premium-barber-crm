import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import {
  fetchAnchorDate,
  fetchBarberCommission,
  fetchPerformanceSummary,
} from "@/lib/dashboard";

export const Route = createFileRoute("/_app/dashboard-debug")({
  component: DashboardDebugPage,
});

function DashboardDebugPage() {
  const t = useT();
  const { user, roles, hasRole } = useAuth();
  const role = roles[0] ?? null;
  const barberId = hasRole("admin") || hasRole("barber") ? user?.id ?? null : null;

  const anchorQuery = useQuery({
    queryKey: ["dashboard-debug-anchor"],
    enabled: !!user?.id,
    queryFn: fetchAnchorDate,
  });

  const commissionQuery = useQuery({
    queryKey: ["dashboard-debug-commission", barberId],
    enabled: !!barberId,
    queryFn: () => fetchBarberCommission(barberId!),
  });

  const perfQuery = useQuery({
    queryKey: ["dashboard-debug-performance", barberId],
    enabled: !!barberId,
    queryFn: () => fetchPerformanceSummary(barberId!),
  });

  return (
    <div>
      <PageHeader title="Dashboard Debug" subtitle={t("dash_subtitle")} />
      <Card className="p-5 bg-card border-border">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <DebugRow label="user id" value={user?.id ?? null} />
          <DebugRow label="role" value={role} />
          <DebugRow label="barber id" value={barberId} />
          <DebugRow label="anchor date" value={anchorQuery.data ?? null} />
          <DebugRow label="commission rate" value={commissionQuery.data?.commissionRate ?? null} />
          <DebugRow label="sales count" value={perfQuery.data?.confirmedServices ?? null} />
          <DebugRow label="visits count" value={perfQuery.data?.visitsCount ?? null} />
        </dl>
      </Card>
    </div>
  );
}

function DebugRow({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="rounded-md border border-border bg-background/40 p-3">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-mono text-sm text-foreground break-all">{String(value)}</dd>
    </div>
  );
}
