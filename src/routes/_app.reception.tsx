import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { TicketsQueuePanel } from "@/components/TicketsQueuePanel";
import { ReceptionCashierDashboard } from "@/components/ReceptionCashierDashboard";

export const Route = createFileRoute("/_app/reception")({
  component: ReceptionPage,
});

function ReceptionPage() {
  const t = useT();
  const { hasAnyRole } = useAuth();
  const canView = hasAnyRole(["admin", "receptionist"]);

  if (!canView) return <Navigate to="/dashboard" />;

  return (
    <div className="space-y-8">
      <PageHeader
        title="💳 Caja / Recepción"
        subtitle="Cobros rápidos, pagos y cierre diario."
      />
      <TicketsQueuePanel />
      <ReceptionCashierDashboard />
    </div>
  );
}
