import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { getDefaultRouteForRoles } from "@/lib/role-routes";

export const Route = createFileRoute("/")({
  component: IndexRedirect,
});

function IndexRedirect() {
  const { isAuthenticated, loading, roles } = useAuth();
  const t = useT();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">{t("loading")}</div>
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" />;
  return <Navigate to={getDefaultRouteForRoles(roles)} />;
}
