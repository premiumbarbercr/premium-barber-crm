import { createFileRoute, Navigate } from "@tanstack/react-router";

import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import { getDefaultRouteForRoles } from "@/lib/role-routes";

export const Route = createFileRoute("/_app/dashboard")({
  component: DashboardRoute,
  errorComponent: ({ error, reset }) => {
    console.error("[dashboard] route error", error);
    return (
      <div>
        <PageHeader title="Dashboard" subtitle="" />
        <Card className="p-6 bg-card border-destructive/30">
          <h3 className="font-display text-lg text-foreground mb-2">Dashboard</h3>
          <p className="text-sm text-muted-foreground mb-4">{error.message}</p>
          <Button onClick={reset}>Retry</Button>
        </Card>
      </div>
    );
  },
});

function DashboardRoute() {
  const { roles } = useAuth();
  return <Navigate to={getDefaultRouteForRoles(roles)} replace />;
}
