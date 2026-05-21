/**
 * Costa Rica colón formatter.
 * Renders amounts as ₡1.234,56 using es-CR locale.
 */
export function formatCRC(value: number | null | undefined, opts?: { decimals?: number }): string {
  const n = Number(value ?? 0);
  const decimals = opts?.decimals ?? 0;
  try {
    return new Intl.NumberFormat("es-CR", {
      style: "currency",
      currency: "CRC",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  } catch {
    return `₡${n.toFixed(decimals)}`;
  }
}

/** Format a percentage delta with sign and arrow. */
export function formatDelta(curr: number, prev: number): { label: string; tone: "up" | "down" | "flat" } {
  if (!isFinite(curr) || !isFinite(prev)) return { label: "—", tone: "flat" };
  if (prev === 0 && curr === 0) return { label: "0%", tone: "flat" };
  if (prev === 0) return { label: "+100%", tone: "up" };
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return { label: "0%", tone: "flat" };
  const sign = rounded > 0 ? "+" : "";
  return { label: `${sign}${rounded}%`, tone: rounded > 0 ? "up" : "down" };
}
