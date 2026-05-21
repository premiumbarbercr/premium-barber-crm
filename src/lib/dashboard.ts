import { format, subDays } from "date-fns";

import { supabase } from "@/integrations/supabase/client";
import { fetchMyEarnings } from "@/lib/earnings";
import { biweeklyRange } from "@/lib/period";

export type SectionStatus = "idle" | "loading" | "success" | "error";

export interface PerformanceSummary {
  visitsCount: number;
  confirmedServices: number;
  soldProducts: number;
}

export interface EarningsSummary {
  periodLabel: string;
  serviceEarnings: number;
  productEarnings: number;
  total: number;
  serviceCount: number;
  productCount: number;
  hasData: boolean;
}

export interface ChartPoint {
  day: string;
  visits: number;
}

export interface ActivityItem {
  id: string;
  type: "visit" | "sale";
  title: string;
  subtitle: string;
  timestamp: string;
}

export interface AnchorInfo {
  date: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  source: string;
}

interface BusinessSettingsRow {
  id: string;
  anchor_date: string | null;
  updated_at: string | null;
  updated_by: string | null;
  created_at: string;
}

const BUSINESS_SETTINGS_SELECT = "id, anchor_date, updated_at, updated_by, created_at";

function pickAnchorSettingsRow(rows: BusinessSettingsRow[]): BusinessSettingsRow | null {
  return rows.find((row) => row.anchor_date !== null) ?? rows[0] ?? null;
}

function toAnchorInfo(row: BusinessSettingsRow | null): AnchorInfo {
  return {
    date: row?.anchor_date ?? null,
    updatedAt: row?.updated_at ?? null,
    updatedBy: row?.updated_by ?? null,
    source: "business_settings.anchor_date",
  };
}

async function fetchBusinessSettingsRows(): Promise<BusinessSettingsRow[]> {
  const { data, error } = await supabase
    .from("business_settings")
    .select(BUSINESS_SETTINGS_SELECT)
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    console.error("[anchor] failed to fetch business_settings", error);
    throw error;
  }

  const rows = (data ?? []) as BusinessSettingsRow[];
  if (import.meta.env.DEV) {
    console.log("[anchor] fetched business_settings row", pickAnchorSettingsRow(rows));
  }
  return rows;
}

export async function fetchAnchorInfo(): Promise<AnchorInfo> {
  const rows = await fetchBusinessSettingsRows();
  return toAnchorInfo(pickAnchorSettingsRow(rows));
}

export async function fetchAnchorDate(): Promise<string | null> {
  const info = await fetchAnchorInfo();
  return info.date;
}

export async function saveAnchorDate(input: {
  date: string;
  updatedBy: string | null;
}): Promise<AnchorInfo> {
  const rows = await fetchBusinessSettingsRows();
  const targetRow = pickAnchorSettingsRow(rows);
  const payload = {
    anchor_date: input.date,
    updated_by: input.updatedBy,
  };

  if (import.meta.env.DEV) {
    console.log("[anchor] DB save payload", {
      selected_anchor_date: input.date,
      target_row_id: targetRow?.id ?? null,
      payload,
    });
  }

  let savedRow: BusinessSettingsRow | null = null;

  if (targetRow?.id) {
    const { data, error } = await supabase
      .from("business_settings")
      .update(payload)
      .eq("id", targetRow.id)
      .select(BUSINESS_SETTINGS_SELECT)
      .single();

    if (error) {
      console.error("[anchor] failed to update business_settings", error);
      throw error;
    }

    savedRow = data as BusinessSettingsRow;
  } else {
    const { data, error } = await supabase
      .from("business_settings")
      .insert(payload)
      .select(BUSINESS_SETTINGS_SELECT)
      .single();

    if (error) {
      console.error("[anchor] failed to insert business_settings", error);
      throw error;
    }

    savedRow = data as BusinessSettingsRow;
  }

  if (import.meta.env.DEV) {
    console.log("[anchor] DB save result", savedRow);
  }

  return toAnchorInfo(savedRow);
}

export async function fetchBarberCommission(barberId: string): Promise<{
  commissionRate: number | null;
}> {
  const { data, error } = await supabase
    .from("barbers")
    .select("service_commission_rate")
    .eq("id", barberId)
    .maybeSingle();

  if (error) throw error;
  return {
    commissionRate:
      typeof data?.service_commission_rate === "number"
        ? data.service_commission_rate
        : data?.service_commission_rate != null
          ? Number(data.service_commission_rate)
          : null,
  };
}

export async function fetchUnreadNotificationsCount(userId: string): Promise<{
  unreadCount: number;
}> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);

  if (error) throw error;
  return { unreadCount: count ?? 0 };
}

export async function fetchPendingReceptionCount(barberId: string): Promise<{ pendingCount: number }> {
  // Use tickets ready_to_charge so dashboard matches the Reception queue.
  const { count, error } = await supabase
    .from("tickets")
    .select("id", { count: "exact", head: true })
    .eq("barber_id", barberId)
    .eq("status", "ready_to_charge");

  if (error) throw error;
  return { pendingCount: count ?? 0 };
}

export async function fetchPerformanceSummary(barberId: string): Promise<PerformanceSummary> {
  // Source of truth: closed_sales (paid) + their items. Visits remains historical.
  const [visitsRes, closedRes] = await Promise.all([
    supabase
      .from("visits")
      .select("id", { count: "exact", head: true })
      .eq("barber_id", barberId),
    supabase
      .from("closed_sales")
      .select("id, closed_sale_items(kind, qty)")
      .eq("barber_id", barberId),
  ]);

  if (visitsRes.error) throw visitsRes.error;
  if (closedRes.error) throw closedRes.error;

  let confirmedServices = 0;
  let soldProducts = 0;
  for (const row of closedRes.data ?? []) {
    for (const it of (row.closed_sale_items ?? []) as Array<{ kind: string; qty: number }>) {
      if (it.kind === "service") confirmedServices += Number(it.qty ?? 0);
      else if (it.kind === "product") soldProducts += Number(it.qty ?? 0);
    }
  }
  // eslint-disable-next-line no-console
  console.log("[dashboard] performance summary (closed_sales)", {
    barberId,
    visits: visitsRes.count ?? 0,
    confirmedServices,
    soldProducts,
  });
  return {
    visitsCount: visitsRes.count ?? 0,
    confirmedServices,
    soldProducts,
  };
}

export async function fetchBiweeklyEarnings(input: {
  anchorDate: string | null;
  barberId: string;
  commissionRate: number;
}): Promise<EarningsSummary> {
  const { anchorDate } = input;
  if (!anchorDate) {
    return {
      periodLabel: "",
      serviceEarnings: 0,
      productEarnings: 0,
      total: 0,
      serviceCount: 0,
      productCount: 0,
      hasData: false,
    };
  }

  const range = biweeklyRange(anchorDate, new Date());
  // Use the SECURITY DEFINER RPC so barbers only ever receive
  // their commission amounts — never raw service/product prices.
  try {
    const data = await fetchMyEarnings({ from: range.from, to: range.to });
    return {
      periodLabel: `${format(range.from, "PP")} – ${format(range.to, "PP")}`,
      serviceEarnings: data.service_earnings,
      productEarnings: data.product_earnings,
      total: data.total,
      serviceCount: data.service_count,
      productCount: data.product_count,
      hasData: data.service_count > 0 || data.product_count > 0,
    };
  } catch (err) {
    console.error("[dashboard] earnings RPC failed", err);
    return {
      periodLabel: `${format(range.from, "PP")} – ${format(range.to, "PP")}`,
      serviceEarnings: 0,
      productEarnings: 0,
      total: 0,
      serviceCount: 0,
      productCount: 0,
      hasData: false,
    };
  }
}

export async function fetchChartSeries(barberId: string): Promise<ChartPoint[]> {
  const start = subDays(new Date(), 6);
  const { data, error } = await supabase
    .from("visits")
    .select("visit_date")
    .eq("barber_id", barberId)
    .gte("visit_date", start.toISOString())
    .order("visit_date", { ascending: true });

  if (error) throw error;

  const byDay = new Map<string, number>();
  for (let i = 0; i < 7; i++) {
    const day = format(subDays(new Date(), 6 - i), "yyyy-MM-dd");
    byDay.set(day, 0);
  }

  for (const row of data ?? []) {
    const key = row.visit_date.slice(0, 10);
    byDay.set(key, (byDay.get(key) ?? 0) + 1);
  }

  return Array.from(byDay.entries()).map(([day, visits]) => ({ day, visits }));
}

export async function fetchRecentActivity(input: {
  barberId: string | null;
  userId: string;
}): Promise<ActivityItem[]> {
  const [visitsRes, notificationsRes] = await Promise.all([
    input.barberId
      ? supabase
          .from("visits")
          .select("id, visit_date, clients(full_name)")
          .eq("barber_id", input.barberId)
          .order("visit_date", { ascending: false })
          .limit(4)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("notifications")
      .select("id, title, body, created_at")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: false })
      .limit(4),
  ]);

  if (visitsRes.error) throw visitsRes.error;
  if (notificationsRes.error) throw notificationsRes.error;

  const items: ActivityItem[] = [
    ...(visitsRes.data ?? []).map((visit) => ({
      id: `visit-${visit.id}`,
      type: "visit" as const,
      title: visit.clients?.full_name ?? "—",
      subtitle: "Visit",
      timestamp: visit.visit_date,
    })),
    ...(notificationsRes.data ?? []).map((notice) => ({
      id: `notice-${notice.id}`,
      type: "sale" as const,
      title: notice.title,
      subtitle: notice.body ?? "",
      timestamp: notice.created_at,
    })),
  ];

  return items.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)).slice(0, 6);
}
