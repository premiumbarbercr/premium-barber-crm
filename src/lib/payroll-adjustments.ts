import { supabase } from "@/integrations/supabase/client";

export type PayrollAdjustmentType =
  | "exclude_service"
  | "exclude_product"
  | "add_service_adjustment"
  | "add_product_adjustment"
  | "bonus"
  | "deduction"
  | "commission_override";

export interface PayrollAdjustment {
  id: string;
  barber_id: string;
  period_from: string;
  period_to: string;
  closed_sale_item_id: string | null;
  adjustment_type: PayrollAdjustmentType;
  amount: number;
  reason: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
}

export const ADJUSTMENT_LABEL: Record<PayrollAdjustmentType, string> = {
  exclude_service: "Servicio excluido",
  exclude_product: "Producto excluido",
  add_service_adjustment: "Servicio adicional",
  add_product_adjustment: "Producto adicional",
  bonus: "Bono",
  deduction: "Deducción",
  commission_override: "Comisión manual (override)",
};

const TABLE = "payroll_adjustments" as never;

export async function fetchAdjustments(params: {
  barberId: string;
  from: string;
  to: string;
}): Promise<PayrollAdjustment[]> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("barber_id", params.barberId)
    .eq("period_from", params.from)
    .eq("period_to", params.to)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as PayrollAdjustment[];
}

export async function fetchAdjustmentsForPeriod(params: {
  from: string;
  to: string;
}): Promise<PayrollAdjustment[]> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("period_from", params.from)
    .eq("period_to", params.to);
  if (error) throw error;
  return (data ?? []) as unknown as PayrollAdjustment[];
}

export async function createAdjustment(input: {
  barber_id: string;
  period_from: string;
  period_to: string;
  closed_sale_item_id?: string | null;
  adjustment_type: PayrollAdjustmentType;
  amount: number;
  reason: string;
  old_value?: Record<string, unknown> | null;
  new_value?: Record<string, unknown> | null;
  created_by: string;
}): Promise<PayrollAdjustment> {
  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      barber_id: input.barber_id,
      period_from: input.period_from,
      period_to: input.period_to,
      closed_sale_item_id: input.closed_sale_item_id ?? null,
      adjustment_type: input.adjustment_type,
      amount: input.amount,
      reason: input.reason,
      old_value: input.old_value ?? null,
      new_value: input.new_value ?? null,
      created_by: input.created_by,
    } as never)
    .select("*")
    .single();
  if (error) throw error;
  return data as unknown as PayrollAdjustment;
}

export async function deleteAdjustment(id: string): Promise<void> {
  const { error } = await supabase.from(TABLE).delete().eq("id", id);
  if (error) throw error;
}

/**
 * Compute the final payout from base commission, list of adjustments, and the
 * set of excluded item commission amounts already removed by exclusions.
 *
 * Rules:
 * - exclude_*: amount stored is the negative of the excluded commission
 * - add_*, bonus, deduction: signed amount applied to subtotal
 * - commission_override: replaces subtotal with `amount` (absolute value),
 *   ignoring the rest. If multiple overrides exist, the most recent one wins.
 */
export interface PayrollSummary {
  subtotal_original: number;
  exclusions_total: number;
  adjustments_total: number;
  override_amount: number | null;
  final_payout: number;
}

export function summarizeAdjustments(
  baseCommission: number,
  adjustments: PayrollAdjustment[],
): PayrollSummary {
  // Most recent override wins; assume sorted desc by created_at
  const override = adjustments.find((a) => a.adjustment_type === "commission_override");
  let exclusions_total = 0;
  let adjustments_total = 0;
  for (const a of adjustments) {
    if (a.adjustment_type === "commission_override") continue;
    const amt = Number(a.amount) || 0;
    if (a.adjustment_type === "exclude_service" || a.adjustment_type === "exclude_product") {
      exclusions_total += amt;
    } else {
      adjustments_total += amt;
    }
  }
  const subtotal_original = Number(baseCommission) || 0;
  const final_payout = override
    ? Number(override.amount) || 0
    : subtotal_original + exclusions_total + adjustments_total;
  return {
    subtotal_original,
    exclusions_total,
    adjustments_total,
    override_amount: override ? Number(override.amount) || 0 : null,
    final_payout,
  };
}

export function getExcludedItemIds(adjustments: PayrollAdjustment[]): Set<string> {
  const set = new Set<string>();
  for (const a of adjustments) {
    if (
      (a.adjustment_type === "exclude_service" || a.adjustment_type === "exclude_product") &&
      a.closed_sale_item_id
    ) {
      set.add(a.closed_sale_item_id);
    }
  }
  return set;
}
