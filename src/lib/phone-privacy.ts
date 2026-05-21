import type { AppRole } from "@/lib/auth-context";

/** Returns "•••• 1234" with the last 4 digits, or "••••" if fewer digits. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 0) return "";
  const last4 = digits.slice(-4);
  return `•••• ${last4}`;
}

/**
 * Barbers must NOT see full client phone numbers.
 * Admin and receptionists see the full phone.
 */
export function shouldMaskPhoneForRoles(roles: AppRole[]): boolean {
  const isAdmin = roles.includes("admin");
  const isReceptionist = roles.includes("receptionist");
  if (isAdmin || isReceptionist) return false;
  return roles.includes("barber");
}

/** Returns the phone formatted according to the viewer's roles. */
export function displayPhone(
  phone: string | null | undefined,
  roles: AppRole[],
): string {
  if (!phone) return "";
  return shouldMaskPhoneForRoles(roles) ? maskPhone(phone) : phone;
}
