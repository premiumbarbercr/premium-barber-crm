import { supabase } from "@/integrations/supabase/client";
import {
  fetchAdjustmentsForPeriod,
  summarizeAdjustments,
  type PayrollAdjustment,
} from "@/lib/payroll-adjustments";

export interface LivePayrollBarberRow {
  barber_id: string | null;
  barber_name: string;
  ticket_count: number;
  service_total: number;
  product_total: number;
  total_generated: number;
  base_amount: number;
  vat_amount: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
  service_item_count: number;
  product_item_count: number;
  sale_line_count: number;
  already_paid: boolean;
  // Adjustments overlay
  subtotal_original: number;
  exclusions_total: number;
  adjustments_total: number;
  override_amount: number | null;
  final_payout: number;
  adjustment_count: number;
}

export interface LivePayrollResult {
  period_from: string;
  period_to: string;
  sale_count: number;
  sale_item_count: number;
  payment_count: number;
  payroll_source: string;
  barbers: LivePayrollBarberRow[];
}

type ClosedSaleRow = {
  id: string;
  barber_id: string | null;
  total_amount: number | string | null;
  base_amount: number | string | null;
  vat_amount: number | string | null;
  service_total: number | string | null;
  product_total: number | string | null;
  service_commission: number | string | null;
  product_commission: number | string | null;
  total_commission: number | string | null;
};

type ClosedSaleItemRow = {
  closed_sale_id: string;
  kind: "service" | "product" | string;
  qty: number | null;
  commission_owner_barber_id: string | null;
};

function toNumber(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildCostaRicaDateRange(from: string, to: string) {
  return {
    fromIso: new Date(`${from}T00:00:00-06:00`).toISOString(),
    toIso: new Date(`${to}T23:59:59.999-06:00`).toISOString(),
  };
}

export async function fetchLivePayrollSummary({
  from,
  to,
}: {
  from: string;
  to: string;
}): Promise<LivePayrollResult> {
  const { fromIso, toIso } = buildCostaRicaDateRange(from, to);

  const { data: salesData, error: salesError } = await supabase
    .from("closed_sales")
    .select(
      "id, barber_id, total_amount, base_amount, vat_amount, service_total, product_total, service_commission, product_commission, total_commission",
    )
    .gte("closed_at", fromIso)
    .lte("closed_at", toIso)
    .order("closed_at", { ascending: false });

  if (salesError) throw salesError;

  const sales = ((salesData ?? []) as ClosedSaleRow[]).map((sale) => ({
    ...sale,
    total_amount: toNumber(sale.total_amount),
    base_amount: toNumber(sale.base_amount),
    vat_amount: toNumber(sale.vat_amount),
    service_total: toNumber(sale.service_total),
    product_total: toNumber(sale.product_total),
    service_commission: toNumber(sale.service_commission),
    product_commission: toNumber(sale.product_commission),
    total_commission: toNumber(sale.total_commission),
  }));

  const saleIds = sales.map((sale) => sale.id);

  const [
    { data: itemsData, error: itemsError },
    { data: paymentsData, error: paymentsError },
    adjustmentsAll,
  ] = await Promise.all([
    saleIds.length > 0
      ? supabase
          .from("closed_sale_items")
          .select("closed_sale_id, kind, qty, commission_owner_barber_id")
          .in("closed_sale_id", saleIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("barber_payments")
      .select("barber_id")
      .eq("period_from", from)
      .eq("period_to", to),
    fetchAdjustmentsForPeriod({ from, to }).catch(() => [] as PayrollAdjustment[]),
  ]);

  if (itemsError) throw itemsError;
  if (paymentsError) throw paymentsError;

  const items = (itemsData ?? []) as ClosedSaleItemRow[];
  const payments = (paymentsData ?? []) as Array<{ barber_id: string | null }>;

  const itemsBySaleId = new Map<string, ClosedSaleItemRow[]>();
  for (const item of items) {
    const group = itemsBySaleId.get(item.closed_sale_id) ?? [];
    group.push(item);
    itemsBySaleId.set(item.closed_sale_id, group);
  }

  const paidBarberIds = new Set(
    payments
      .map((payment) => payment.barber_id)
      .filter((barberId): barberId is string => Boolean(barberId)),
  );

  const adjustmentBarberIds = (adjustmentsAll ?? []).map((a) => a.barber_id);

  const barberIds = Array.from(
    new Set(
      [
        ...sales.flatMap((sale) => {
          const saleItems = itemsBySaleId.get(sale.id) ?? [];
          return [
            sale.barber_id,
            ...saleItems.map((item) => item.commission_owner_barber_id),
          ];
        }),
        ...adjustmentBarberIds,
      ].filter((id): id is string => Boolean(id)),
    ),
  );

  const barberNameMap = new Map<string, string>();
  if (barberIds.length > 0) {
    const { data: barbersData, error: barbersError } = await supabase
      .from("barbers")
      .select("id, full_name")
      .in("id", barberIds);

    if (barbersError) throw barbersError;

    for (const barber of (barbersData ?? []) as Array<{ id: string; full_name: string }>) {
      barberNameMap.set(barber.id, barber.full_name);
    }
  }

  const rowsByBarber = new Map<string, LivePayrollBarberRow>();

  for (const sale of sales) {
    const saleItems = itemsBySaleId.get(sale.id) ?? [];
    const effectiveBarberId =
      sale.barber_id ?? saleItems.find((item) => item.commission_owner_barber_id)?.commission_owner_barber_id ?? null;

    if (!effectiveBarberId) continue;

    const existing: LivePayrollBarberRow = rowsByBarber.get(effectiveBarberId) ?? {
      barber_id: effectiveBarberId,
      barber_name: barberNameMap.get(effectiveBarberId) ?? "Sin barbero",
      ticket_count: 0,
      service_total: 0,
      product_total: 0,
      total_generated: 0,
      base_amount: 0,
      vat_amount: 0,
      service_commission: 0,
      product_commission: 0,
      total_commission: 0,
      service_item_count: 0,
      product_item_count: 0,
      sale_line_count: 0,
      already_paid: paidBarberIds.has(effectiveBarberId),
      subtotal_original: 0,
      exclusions_total: 0,
      adjustments_total: 0,
      override_amount: null,
      final_payout: 0,
      adjustment_count: 0,
    };

    existing.ticket_count += 1;
    existing.service_total += sale.service_total;
    existing.product_total += sale.product_total;
    existing.total_generated += sale.total_amount;
    existing.base_amount += sale.base_amount;
    existing.vat_amount += sale.vat_amount;
    existing.service_commission += sale.service_commission;
    existing.product_commission += sale.product_commission;
    existing.total_commission += sale.total_commission;
    existing.sale_line_count += saleItems.length;

    for (const item of saleItems) {
      if (item.kind === "service") existing.service_item_count += Math.max(1, Number(item.qty ?? 1));
      if (item.kind === "product") existing.product_item_count += Math.max(1, Number(item.qty ?? 1));
    }

    rowsByBarber.set(effectiveBarberId, existing);
  }

  // Apply adjustments overlay per barber
  const adjustments = (adjustmentsAll ?? []) as PayrollAdjustment[];
  const adjByBarber = new Map<string, PayrollAdjustment[]>();
  for (const adj of adjustments) {
    const list = adjByBarber.get(adj.barber_id) ?? [];
    list.push(adj);
    adjByBarber.set(adj.barber_id, list);
  }

  for (const [barberId, row] of rowsByBarber) {
    const list = (adjByBarber.get(barberId) ?? []).slice().sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
    const summary = summarizeAdjustments(row.total_commission, list);
    row.subtotal_original = summary.subtotal_original;
    row.exclusions_total = summary.exclusions_total;
    row.adjustments_total = summary.adjustments_total;
    row.override_amount = summary.override_amount;
    row.final_payout = summary.final_payout;
    row.adjustment_count = list.length;
  }

  // Include barbers with adjustments but no sales in the period
  for (const [barberId, list] of adjByBarber) {
    if (rowsByBarber.has(barberId)) continue;
    const summary = summarizeAdjustments(0, list);
    rowsByBarber.set(barberId, {
      barber_id: barberId,
      barber_name: barberNameMap.get(barberId) ?? "Sin barbero",
      ticket_count: 0,
      service_total: 0,
      product_total: 0,
      total_generated: 0,
      base_amount: 0,
      vat_amount: 0,
      service_commission: 0,
      product_commission: 0,
      total_commission: 0,
      service_item_count: 0,
      product_item_count: 0,
      sale_line_count: 0,
      already_paid: paidBarberIds.has(barberId),
      subtotal_original: summary.subtotal_original,
      exclusions_total: summary.exclusions_total,
      adjustments_total: summary.adjustments_total,
      override_amount: summary.override_amount,
      final_payout: summary.final_payout,
      adjustment_count: list.length,
    });
  }

  return {
    period_from: from,
    period_to: to,
    sale_count: sales.length,
    sale_item_count: items.length,
    payment_count: payments.length,
    payroll_source: "live: closed_sales + closed_sale_items + adjustments",
    barbers: Array.from(rowsByBarber.values()).sort((a, b) => a.barber_name.localeCompare(b.barber_name, "es")),
  };
}