import type { AppRole } from "@/lib/auth-context";

/** Default landing route for each role (priority order: admin > barber > receptionist) */
export function getDefaultRouteForRoles(roles: AppRole[]): string {
  if (roles.includes("admin")) return "/admin-dashboard";
  if (roles.includes("barber")) return "/pos-barber";
  if (roles.includes("receptionist")) return "/reception";
  return "/dashboard";
}

/**
 * Route access matrix. Each entry: pathname prefix → roles allowed.
 * Order matters: more specific prefixes first.
 * If a route isn't listed, it's allowed for any authenticated user.
 */
const ROUTE_ACCESS: Array<{ prefix: string; roles: AppRole[] }> = [
  // Admin-only
  { prefix: "/admin-dashboard", roles: ["admin"] },
  { prefix: "/admin-closings", roles: ["admin"] },
  { prefix: "/admin-payroll", roles: ["admin"] },
  { prefix: "/admin-catalog", roles: ["admin"] },
  { prefix: "/catalog", roles: ["admin"] },
  { prefix: "/admin-services", roles: ["admin"] },
  { prefix: "/admin-products", roles: ["admin"] },
  { prefix: "/staff", roles: ["admin"] },
  { prefix: "/dashboard-debug", roles: ["admin"] },

  // Barber + admin
  { prefix: "/pos-barber", roles: ["admin", "barber"] },
  { prefix: "/my-agenda", roles: ["admin", "barber"] },
  { prefix: "/my-performance", roles: ["admin", "barber"] },
  { prefix: "/analysis", roles: ["admin", "barber"] },
  { prefix: "/recommendations", roles: ["admin", "barber"] },
  { prefix: "/style-references", roles: ["admin", "barber"] },

  // Agenda is shared across all staff roles
  { prefix: "/agenda", roles: ["admin", "barber", "receptionist"] },

  // Reception + admin
  { prefix: "/reception", roles: ["admin", "receptionist"] },

  // Open to all authenticated staff (admin/barber/receptionist):
  // /customers, /products, /comunicacion-interna, /messages,
  // /notifications, /profile, /dashboard
];

/** Returns true if the given path is allowed for the given roles. */
export function isRouteAllowed(pathname: string, roles: AppRole[]): boolean {
  const match = ROUTE_ACCESS.find((r) => pathname.startsWith(r.prefix));
  if (!match) return true; // not restricted
  return match.roles.some((r) => roles.includes(r));
}
