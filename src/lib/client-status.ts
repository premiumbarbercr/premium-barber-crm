import { supabase } from "@/integrations/supabase/client";

export type ClientTier = "new" | "recent" | "returning" | "vip";

export interface ClientStats {
  visitCount: number;
  totalSpend: number;
  tier: ClientTier;
  lastVisit: string | null; // ISO
  favBarberId: string | null;
  avgTicket: number;
}

export type HealthStatus = "active" | "risk" | "lost" | "none";

/** Active <30d, Risk 30-60d, Lost >60d. None if never visited. */
export function clientHealth(lastVisitISO: string | null): HealthStatus {
  if (!lastVisitISO) return "none";
  const days = Math.floor((Date.now() - new Date(lastVisitISO).getTime()) / 86400000);
  if (days <= 30) return "active";
  if (days <= 60) return "risk";
  return "lost";
}

// Segmentation thresholds (based on completed/closed visits)
// 0 → new · 1–3 → recent · 4–10 → returning · 11+ → vip
export const RECENT_MIN = 1;
export const RETURNING_MIN = 4;
export const VIP_MIN = 11;

/**
 * Classify a client purely by completed visits (closed sales).
 * Spend is intentionally ignored — segmentation is visit-driven so it can
 * power smarter recommendations as the relationship grows.
 */
export function classifyClient(visitCount: number, _totalSpend = 0): ClientTier {
  if (visitCount >= VIP_MIN) return "vip";
  if (visitCount >= RETURNING_MIN) return "returning";
  if (visitCount >= RECENT_MIN) return "recent";
  return "new";
}

export const tierLabel: Record<ClientTier, string> = {
  new: "🆕 Nuevo",
  recent: "🌱 Cliente reciente",
  returning: "🔁 Recurrente",
  vip: "⭐ VIP",
};

export const TIER_HELPER_TEXT =
  "El tipo de cliente se basa en el número de visitas completadas.";

/**
 * Fetch tier stats for a list of client ids in one round-trip.
 * Counts closed_sales rows per client (a closed sale === a confirmed visit
 * with money exchanged). visits_count increments only when a sale is closed.
 */
export async function fetchClientStats(
  clientIds: string[],
): Promise<Map<string, ClientStats>> {
  const map = new Map<string, ClientStats>();
  if (clientIds.length === 0) return map;

  const { data: sales } = await supabase
    .from("closed_sales")
    .select("client_id, total_amount, barber_id, closed_at")
    .in("client_id", clientIds);

  const barberCounts = new Map<string, Map<string, number>>(); // clientId -> (barberId -> n)

  for (const id of clientIds) {
    map.set(id, { visitCount: 0, totalSpend: 0, tier: "new", lastVisit: null, favBarberId: null, avgTicket: 0 });
    barberCounts.set(id, new Map());
  }
  for (const row of sales ?? []) {
    const cur = map.get(row.client_id);
    if (!cur) continue;
    cur.visitCount += 1;
    cur.totalSpend += Number(row.total_amount ?? 0);
    if (row.closed_at && (!cur.lastVisit || row.closed_at > cur.lastVisit)) {
      cur.lastVisit = row.closed_at;
    }
    if (row.barber_id) {
      const bc = barberCounts.get(row.client_id)!;
      bc.set(row.barber_id, (bc.get(row.barber_id) ?? 0) + 1);
    }
  }

  for (const [id, s] of map) {
    const bc = barberCounts.get(id)!;
    let favBarberId: string | null = null;
    let max = 0;
    for (const [bid, n] of bc) {
      if (n > max) { max = n; favBarberId = bid; }
    }
    map.set(id, {
      ...s,
      tier: classifyClient(s.visitCount, s.totalSpend),
      favBarberId,
      avgTicket: s.visitCount > 0 ? s.totalSpend / s.visitCount : 0,
    });
  }
  return map;
}
