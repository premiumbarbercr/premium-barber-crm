import { supabase } from "@/integrations/supabase/client";

/**
 * Convert a JS Date into a YYYY-MM-DD string in America/Costa_Rica.
 * Used to translate user-facing date pickers (which produce local Date objects)
 * into the canonical "business day" date the v2 RPCs expect.
 */
function toCostaRicaDate(d: Date): string {
  // en-CA gives YYYY-MM-DD; timeZone forces CR-local interpretation.
  return d.toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
}

/** Per-sale row returned by get_my_earnings — NEVER includes raw prices. */
export interface MyEarningsSale {
  id: string;
  date: string;
  client_id: string;
  client_name: string | null;
  kind: "service" | "product";
  label: string | null;
  earned: number;
}

export interface MyEarnings {
  commission_rate: number;
  service_earnings: number;
  product_earnings: number;
  total: number;
  service_count: number;
  product_count: number;
  sales: MyEarningsSale[];
}

/**
 * Calls the v2 SECURITY DEFINER RPC that returns ONLY the caller's commission
 * amounts for the period, sourced from closed_sales (the official ledger).
 */
export async function fetchMyEarnings(input: {
  from: Date;
  to: Date;
}): Promise<MyEarnings> {
  const p_from = toCostaRicaDate(input.from);
  const p_to = toCostaRicaDate(input.to);
  // eslint-disable-next-line no-console
  console.log("[earnings] fetchMyEarnings range (CR)", { p_from, p_to });
  const { data, error } = await supabase.rpc("get_my_earnings_v2" as never, {
    p_from,
    p_to,
  } as never);
  if (error) {
    console.error("[earnings] get_my_earnings_v2 failed", error);
    throw error;
  }
  const obj = (data ?? {}) as Partial<MyEarnings>;
  // eslint-disable-next-line no-console
  console.log("[earnings] my-earnings v2 result", {
    total: obj.total,
    service_count: obj.service_count,
    product_count: obj.product_count,
  });
  return {
    commission_rate: Number(obj.commission_rate ?? 0),
    service_earnings: Number(obj.service_earnings ?? 0),
    product_earnings: Number(obj.product_earnings ?? 0),
    total: Number(obj.total ?? 0),
    service_count: Number(obj.service_count ?? 0),
    product_count: Number(obj.product_count ?? 0),
    sales: (obj.sales ?? []) as MyEarningsSale[],
  };
}

export interface AdminPerBarberRow {
  barber_id: string | null;
  barber_name: string | null;
  commission_rate: number;
  service_count: number;
  product_count: number;
  client_count: number;
  service_revenue: number;
  product_revenue: number;
  service_base: number;
  product_base: number;
  commissions_owed: number;
  ticket_count: number;
  ticket_avg: number;
}

export interface AdminFinancials {
  service_revenue: number;
  product_revenue: number;
  total_revenue: number;
  service_base: number;
  product_base: number;
  base_revenue: number;
  vat_amount: number;
  vat_rate: number;
  commissions_paid: number;
  business_net: number;
  ticket_count: number;
  ticket_avg: number;
  today_revenue: number;
  week_revenue: number;
  service_count: number;
  product_count: number;
  per_barber: AdminPerBarberRow[];
}

/** Admin-only: total revenue + commissions paid + per-barber breakdown (closed sales). */
export async function fetchAdminFinancials(input: {
  from: Date;
  to: Date;
}): Promise<AdminFinancials> {
  const p_from = toCostaRicaDate(input.from);
  const p_to = toCostaRicaDate(input.to);
  // eslint-disable-next-line no-console
  console.log("[earnings] fetchAdminFinancials range (CR)", { p_from, p_to });
  const { data, error } = await supabase.rpc("get_admin_financials_v2" as never, {
    p_from,
    p_to,
  } as never);
  if (error) {
    console.error("[earnings] get_admin_financials_v2 failed", error);
    throw error;
  }
  const obj = (data ?? {}) as Partial<AdminFinancials>;
  // eslint-disable-next-line no-console
  console.log("[earnings] admin financials v2 result", {
    total_revenue: obj.total_revenue,
    commissions_paid: obj.commissions_paid,
    service_count: obj.service_count,
    product_count: obj.product_count,
    per_barber: (obj.per_barber ?? []).length,
  });
  return {
    service_revenue: Number(obj.service_revenue ?? 0),
    product_revenue: Number(obj.product_revenue ?? 0),
    total_revenue: Number(obj.total_revenue ?? 0),
    service_base: Number(obj.service_base ?? 0),
    product_base: Number(obj.product_base ?? 0),
    base_revenue: Number(obj.base_revenue ?? 0),
    vat_amount: Number(obj.vat_amount ?? 0),
    vat_rate: Number(obj.vat_rate ?? 0.13),
    commissions_paid: Number(obj.commissions_paid ?? 0),
    business_net: Number(obj.business_net ?? 0),
    ticket_count: Number(obj.ticket_count ?? 0),
    ticket_avg: Number(obj.ticket_avg ?? 0),
    today_revenue: Number(obj.today_revenue ?? 0),
    week_revenue: Number(obj.week_revenue ?? 0),
    service_count: Number(obj.service_count ?? 0),
    product_count: Number(obj.product_count ?? 0),
    per_barber: (obj.per_barber ?? []) as AdminPerBarberRow[],
  };
}

/** Closed-sale line item shown in the daily-services panel. */
export interface DailyClosedItem {
  kind: "service" | "product";
  label: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface DailyServiceVisit {
  rec_id: string; // closed_sale id (legacy field name kept for UI compatibility)
  client_id: string;
  client_name: string | null;
  confirmed_at: string; // closed_at
  service_total: number;
  product_total: number;
  total_amount: number;
  items: DailyClosedItem[];
  /** @deprecated kept for old UI: first service item label */
  service_name: string | null;
  /** @deprecated kept for old UI: aggregate service total */
  service_price: number | null;
  /** @deprecated kept for old UI: legacy product list shape */
  products: Array<{
    product_id: string;
    product_name: string;
    brand: string | null;
    price: number | null;
    sold_status: "sold";
  }>;
}

export interface DailyServicesByBarber {
  barber_id: string | null;
  barber_name: string;
  service_count: number;
  product_count: number;
  visits: DailyServiceVisit[];
}

interface DailyV2Visit {
  rec_id: string;
  client_id: string;
  client_name: string | null;
  confirmed_at: string;
  service_total: number;
  product_total: number;
  total_amount: number;
  items: DailyClosedItem[];
}

interface DailyV2Barber {
  barber_id: string | null;
  barber_name: string;
  service_count: number;
  product_count: number;
  visits: DailyV2Visit[];
}

/**
 * Reception/Admin operational view sourced from closed_sales.
 * NO commissions or earnings included.
 */
export async function fetchDailyServicesByBarber(input: {
  from: Date;
  to: Date;
}): Promise<DailyServicesByBarber[]> {
  const p_from = toCostaRicaDate(input.from);
  const p_to = toCostaRicaDate(input.to);
  // eslint-disable-next-line no-console
  console.log("[earnings] fetchDailyServicesByBarber range (CR)", { p_from, p_to });
  const { data, error } = await supabase.rpc(
    "get_daily_services_by_barber_v2" as never,
    { p_from, p_to } as never,
  );
  if (error) {
    console.error("[earnings] get_daily_services_by_barber_v2 failed", error);
    throw error;
  }
  const raw = (data ?? []) as DailyV2Barber[];
  // eslint-disable-next-line no-console
  console.log("[earnings] daily v2 barbers", raw.length);

  // Map v2 closed-sale shape → legacy shape consumed by DailyServicesByBarberPanel.
  // Each closed sale becomes one "visit"; the first service item supplies the
  // legacy service_name/service_price; product items become the legacy products list.
  return raw.map((g) => ({
    barber_id: g.barber_id,
    barber_name: g.barber_name,
    service_count: g.service_count,
    product_count: g.product_count,
    visits: g.visits.map((v) => {
      const services = v.items.filter((it) => it.kind === "service");
      const products = v.items.filter((it) => it.kind === "product");
      const firstService = services[0] ?? null;
      return {
        ...v,
        service_name: firstService
          ? services.length > 1
            ? `${firstService.label} +${services.length - 1}`
            : firstService.label
          : null,
        service_price: v.service_total ?? null,
        products: products.map((p, idx) => ({
          product_id: `${v.rec_id}-${idx}`,
          product_name: p.label,
          brand: null,
          price: p.line_total,
          sold_status: "sold" as const,
        })),
      };
    }),
  }));
}

/** Per-barber detail row: a single service entry. */
export interface AdminBarberServiceEntry {
  id: string;
  date: string;
  client_id: string;
  client_name: string | null;
  service_name: string | null;
  price: number;
  commission: number;
}

/** Per-barber detail row: a single product sale entry. */
export interface AdminBarberProductEntry {
  id: string;
  date: string;
  client_id: string;
  client_name: string | null;
  product_name: string | null;
  brand: string | null;
  price: number;
  commission: number;
}

export interface AdminBarberDetail {
  barber_id: string;
  commission_rate: number;
  product_commission_rate: number;
  services: AdminBarberServiceEntry[];
  products: AdminBarberProductEntry[];
}

/**
 * Admin-only: per-barber drilldown (kept on legacy RPC for now — admin still
 * sees raw prices and commissions; the v2 ledger lacks brand/product_id linkage).
 */
export async function fetchAdminBarberDetail(input: {
  barberId: string;
  from: Date;
  to: Date;
}): Promise<AdminBarberDetail> {
  const { data, error } = await supabase.rpc("get_admin_barber_detail" as never, {
    p_barber_id: input.barberId,
    p_from: input.from.toISOString(),
    p_to: input.to.toISOString(),
  } as never);
  if (error) throw error;
  const obj = (data ?? {}) as Partial<AdminBarberDetail>;
  return {
    barber_id: String(obj.barber_id ?? input.barberId),
    commission_rate: Number(obj.commission_rate ?? 0.35),
    product_commission_rate: Number(obj.product_commission_rate ?? 0.1),
    services: (obj.services ?? []) as AdminBarberServiceEntry[],
    products: (obj.products ?? []) as AdminBarberProductEntry[],
  };
}
