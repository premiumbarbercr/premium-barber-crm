import { createFileRoute, Navigate, useLocation } from "@tanstack/react-router";
import { AppLayout } from "@/components/AppLayout";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { getDefaultRouteForRoles, isRouteAllowed } from "@/lib/role-routes";

export const Route = createFileRoute("/_app")({
  component: ProtectedLayout,
});

function ProtectedLayout() {
  const { isAuthenticated, loading, profile, mustChangePassword, roles } = useAuth();
  const t = useT();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-muted-foreground text-sm">{t("loading")}</div>
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" />;
  if (mustChangePassword) return <Navigate to="/change-password" />;
  if (profile && !profile.is_active) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="max-w-md text-center">
          <h1 className="font-display text-2xl text-foreground">{t("account_deactivated")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("account_deactivated_desc")}
          </p>
        </div>
      </div>
    );
  }

  // Role-based access enforcement: silently redirect to the user's default
  // route if they try to visit a path their role cannot access.
  if (roles.length > 0 && !isRouteAllowed(location.pathname, roles)) {
    return <Navigate to={getDefaultRouteForRoles(roles)} replace />;
  }

  return <AppLayout />;
}
