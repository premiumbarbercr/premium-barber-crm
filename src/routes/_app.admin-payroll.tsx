import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Navigate, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { addDays, format, parseISO, startOfMonth, endOfMonth, startOfWeek, endOfWeek } from "date-fns";
import { biweeklyRange } from "@/lib/period";
import { fetchAnchorInfo } from "@/lib/dashboard";
import { es as esLocale } from "date-fns/locale";
import {
  CalendarIcon,
  Loader2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Wallet,
  Coins,
  Receipt,
  Eye,
  Printer,
  Scissors,
  FileSpreadsheet,
  Clock,
  History,
  MoreHorizontal,
  Mail,
} from "lucide-react";
import { toast } from "sonner";
import { PayrollReceiptDialog, type PayrollReceiptData } from "@/components/PayrollReceiptDialog";
import { PayrollAdjustmentsPanel } from "@/components/PayrollAdjustmentsPanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { formatCRC } from "@/lib/currency";
import { fetchLivePayrollSummary } from "@/lib/payroll-live";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_app/admin-payroll")({
  component: AdminPayrollPage,
});

type PeriodPreset = "today" | "week" | "current" | "previous" | "next" | "month" | "custom";

function getBiweeklyCycle(anchorISO: string, offsetCycles: number): { from: Date; to: Date } {
  const current = biweeklyRange(anchorISO);
  if (offsetCycles === 0) return current;
  const from = addDays(current.from, offsetCycles * 14);
  const to = addDays(current.to, offsetCycles * 14);
  return { from, to };
}

interface PayrollBarberRow {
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
  sale_line_count?: number;
  already_paid: boolean;
  subtotal_original?: number;
  exclusions_total?: number;
  adjustments_total?: number;
  override_amount?: number | null;
  final_payout?: number;
  adjustment_count?: number;
}
interface PayrollResult {
  period_from: string;
  period_to: string;
  sale_count?: number;
  sale_item_count?: number;
  payment_count?: number;
  payroll_source?: string;
  barbers: PayrollBarberRow[];
}

interface DailyRow {
  day: string;
  ticket_count: number;
  service_total: number;
  product_total: number;
  total_generated: number;
  base_amount: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
}

interface DetailItem {
  id?: string;
  kind: "service" | "product";
  label: string;
  qty: number;
  unit_price: number;
  line_total: number;
  base_amount: number;
  vat_amount: number;
  commission_rate: number;
  commission_amount: number;
}
interface DetailTicket {
  id: string;
  closed_at: string;
  client_id: string;
  client_name: string | null;
  service_total: number;
  product_total: number;
  total_amount: number;
  base_amount: number;
  vat_amount: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
  payment_method: string | null;
  items: DetailItem[];
}

function AdminPayrollPage() {
  const { hasAnyRole, user } = useAuth();
  const qc = useQueryClient();

  const anchorQuery = useQuery({
    queryKey: ["business_settings", "anchor"],
    queryFn: fetchAnchorInfo,
  });
  const anchorISO = anchorQuery.data?.date ?? null;

  const [preset, setPreset] = useState<PeriodPreset>("current");
  const [{ from, to }, setRange] = useState<{ from: Date; to: Date }>(() => {
    const now = new Date();
    return { from: now, to: now };
  });

  useEffect(() => {
    if (preset === "custom") return;
    const now = new Date();
    if (preset === "today") {
      setRange({ from: now, to: now });
      return;
    }
    if (preset === "week") {
      setRange({ from: startOfWeek(now, { weekStartsOn: 1 }), to: endOfWeek(now, { weekStartsOn: 1 }) });
      return;
    }
    if (preset === "month") {
      setRange({ from: startOfMonth(now), to: endOfMonth(now) });
      return;
    }
    if (!anchorISO) return;
    const offset = preset === "previous" ? -1 : preset === "next" ? 1 : 0;
    setRange(getBiweeklyCycle(anchorISO, offset));
  }, [anchorISO, preset]);

  const [expandedBarber, setExpandedBarber] = useState<string | null>(null);
  const [detailBarber, setDetailBarber] = useState<{ id: string; name: string } | null>(null);
  const [payDialog, setPayDialog] = useState<PayrollBarberRow | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("transfer");
  const [paymentDate, setPaymentDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [receiptData, setReceiptData] = useState<PayrollReceiptData | null>(null);
  const [historyBarber, setHistoryBarber] = useState<{ id: string; name: string } | null>(null);
  const [barberFilter, setBarberFilter] = useState<string>("all");
  // History modal filters
  type HistoryPeriod = "current" | "previous" | "month" | "custom";
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>("current");
  const [historyRange, setHistoryRange] = useState<{ from: Date; to: Date }>(() => {
    const now = new Date();
    return { from: startOfMonth(now), to: endOfMonth(now) };
  });
  const [historyBarberId, setHistoryBarberId] = useState<string>("all");
  const [historyCustomFrom, setHistoryCustomFrom] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [historyCustomTo, setHistoryCustomTo] = useState<string>(format(new Date(), "yyyy-MM-dd"));

  // Derive history range from preset
  useEffect(() => {
    if (historyPeriod === "custom") {
      const f = parseISO(historyCustomFrom);
      const t = parseISO(historyCustomTo);
      if (!isNaN(f.getTime()) && !isNaN(t.getTime())) setHistoryRange({ from: f, to: t });
      return;
    }
    if (historyPeriod === "month") {
      const now = new Date();
      setHistoryRange({ from: startOfMonth(now), to: endOfMonth(now) });
      return;
    }
    if (!anchorISO) return;
    const offset = historyPeriod === "previous" ? -1 : 0;
    setHistoryRange(getBiweeklyCycle(anchorISO, offset));
  }, [historyPeriod, historyCustomFrom, historyCustomTo, anchorISO]);

  // Seed barber filter when opening dialog from a row
  useEffect(() => {
    if (historyBarber) {
      setHistoryBarberId(historyBarber.id);
      setHistoryPeriod("current");
    }
  }, [historyBarber]);

  if (!hasAnyRole(["admin"])) {
    return <Navigate to="/" replace />;
  }

  const fromStr = format(from, "yyyy-MM-dd");
  const toStr = format(to, "yyyy-MM-dd");

  const payrollQuery = useQuery({
    queryKey: ["admin-payroll", fromStr, toStr],
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<PayrollResult> => fetchLivePayrollSummary({ from: fromStr, to: toStr }),
  });

  const dailyQuery = useQuery({
    queryKey: ["admin-payroll-daily", expandedBarber, fromStr, toStr],
    enabled: !!expandedBarber,
    queryFn: async (): Promise<DailyRow[]> => {
      const { data, error } = await supabase.rpc("get_barber_payroll_daily" as never, {
        p_barber_id: expandedBarber,
        p_from: fromStr,
        p_to: toStr,
      } as never);
      if (error) throw error;
      return (data ?? []) as DailyRow[];
    },
  });

  const detailQuery = useQuery({
    queryKey: ["admin-payroll-detail", detailBarber?.id, fromStr, toStr],
    enabled: !!detailBarber,
    queryFn: async (): Promise<DetailTicket[]> => {
      const { data, error } = await supabase.rpc("get_barber_payroll_detail" as never, {
        p_barber_id: detailBarber!.id,
        p_from: fromStr,
        p_to: toStr,
      } as never);
      if (error) throw error;
      return (data ?? []) as DetailTicket[];
    },
  });

  const detailAdjustmentsQuery = useQuery({
    queryKey: ["payroll-adjustments", detailBarber?.id, fromStr, toStr],
    enabled: !!detailBarber,
    staleTime: 0,
    queryFn: async () => {
      const { fetchAdjustments } = await import("@/lib/payroll-adjustments");
      return fetchAdjustments({ barberId: detailBarber!.id, from: fromStr, to: toStr });
    },
  });
  const detailExcludedIds = useMemo(() => {
    const s = new Set<string>();
    for (const a of detailAdjustmentsQuery.data ?? []) {
      if ((a.adjustment_type === "exclude_service" || a.adjustment_type === "exclude_product") && a.closed_sale_item_id) {
        s.add(a.closed_sale_item_id);
      }
    }
    return s;
  }, [detailAdjustmentsQuery.data]);
  // Payment history (filterable by period + barber)
  const historyFromStr = format(historyRange.from, "yyyy-MM-dd");
  const historyToStr = format(historyRange.to, "yyyy-MM-dd");
  const historyQuery = useQuery({
    queryKey: ["barber-payments-history", historyFromStr, historyToStr, historyBarberId],
    enabled: !!historyBarber,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      let q = supabase
        .from("barber_payments" as never)
        .select("*")
        // Only include payments whose period overlaps the selected window
        .lte("period_from", historyToStr)
        .gte("period_to", historyFromStr)
        .order("period_from", { ascending: false })
        .limit(500);
      if (historyBarberId !== "all") {
        q = q.eq("barber_id", historyBarberId);
      }
      const { data, error } = await q;
      if (error) throw error;
      type Row = {
        id: string;
        barber_id: string;
        period_from: string;
        period_to: string;
        paid_at: string;
        amount_paid: number;
        service_commission: number;
        product_commission: number;
        total_commission: number;
        service_count: number;
        product_count: number;
        notes: string | null;
      };
      const rows = (data ?? []) as Row[];
      // Group by (barber_id + period_from + period_to). One payroll period = one entry.
      const groups = new Map<string, Row & { tx_count: number; tx_ids: string[] }>();
      for (const r of rows) {
        const key = `${r.barber_id}__${r.period_from}__${r.period_to}`;
        const existing = groups.get(key);
        if (!existing) {
          groups.set(key, { ...r, amount_paid: Number(r.amount_paid), service_commission: Number(r.service_commission), product_commission: Number(r.product_commission), total_commission: Number(r.total_commission), service_count: Number(r.service_count), product_count: Number(r.product_count), tx_count: 1, tx_ids: [r.id] });
        } else {
          existing.amount_paid += Number(r.amount_paid);
          existing.service_commission += Number(r.service_commission);
          existing.product_commission += Number(r.product_commission);
          existing.total_commission += Number(r.total_commission);
          existing.service_count += Number(r.service_count);
          existing.product_count += Number(r.product_count);
          existing.tx_count += 1;
          existing.tx_ids.push(r.id);
          if (new Date(r.paid_at) > new Date(existing.paid_at)) {
            existing.paid_at = r.paid_at;
            existing.id = r.id;
            existing.notes = r.notes;
          }
        }
      }
      return Array.from(groups.values()).sort((a, b) =>
        b.period_from.localeCompare(a.period_from),
      );
    },
  });

  // Fetch tickets + flattened items + adjustments for receipt
  const fetchReceiptPayload = async (barberId: string, pFrom: string, pTo: string) => {
    const [{ data, error }, adjRes] = await Promise.all([
      supabase.rpc("get_barber_payroll_detail" as never, {
        p_barber_id: barberId,
        p_from: pFrom,
        p_to: pTo,
      } as never),
      import("@/lib/payroll-adjustments").then((m) =>
        m.fetchAdjustments({ barberId, from: pFrom, to: pTo }),
      ),
    ]);
    if (error) throw error;
    const tickets = (data ?? []) as DetailTicket[];
    const adjustments = adjRes ?? [];
    const { ADJUSTMENT_LABEL, summarizeAdjustments, getExcludedItemIds } = await import(
      "@/lib/payroll-adjustments"
    );
    const excludedIds = getExcludedItemIds(adjustments);
    const itemLabelById = new Map<string, string>();
    for (const t of tickets) for (const it of t.items) if (it.id) itemLabelById.set(it.id, it.label);

    const items: PayrollReceiptData["items"] = [];
    const receiptTickets: NonNullable<PayrollReceiptData["tickets"]> = [];
    let baseCommission = 0;
    for (const t of tickets) {
      receiptTickets.push({
        id: t.id,
        closed_at: t.closed_at,
        client_name: t.client_name,
        payment_method: t.payment_method,
        total_amount: Number(t.total_amount),
        total_commission: Number(t.total_commission),
        base_amount: Number(t.base_amount),
        items: t.items.map((it) => ({
          id: it.id,
          kind: it.kind,
          label: it.label,
          qty: it.qty,
          line_total: Number(it.line_total),
          base_amount: Number(it.base_amount),
          commission_rate: Number(it.commission_rate),
          commission_amount: Number(it.commission_amount),
          excluded: it.id ? excludedIds.has(it.id) : false,
        })),
      });
      baseCommission += Number(t.total_commission);
      for (const it of t.items) {
        items.push({
          id: it.id,
          kind: it.kind,
          label: it.label,
          qty: it.qty,
          line_total: it.line_total,
          base_amount: it.base_amount,
          commission_rate: it.commission_rate,
          commission_amount: it.commission_amount,
          closed_at: t.closed_at,
          client_name: t.client_name,
          excluded: it.id ? excludedIds.has(it.id) : false,
        });
      }
    }
    const summary = summarizeAdjustments(baseCommission, adjustments);
    const receiptAdjustments = adjustments.map((a) => ({
      id: a.id,
      type: a.adjustment_type,
      type_label: ADJUSTMENT_LABEL[a.adjustment_type],
      amount: Number(a.amount),
      reason: a.reason,
      created_at: a.created_at,
      excluded_item_label: a.closed_sale_item_id ? itemLabelById.get(a.closed_sale_item_id) ?? null : null,
    }));
    return {
      items,
      tickets: receiptTickets,
      adjustments: receiptAdjustments,
      excluded_item_ids: Array.from(excludedIds),
      subtotal_original: summary.subtotal_original,
      exclusions_total: summary.exclusions_total,
      adjustments_total: summary.adjustments_total,
      final_payout: summary.final_payout,
    };
  };

  const markPaidMutation = useMutation({
    mutationFn: async (input: {
      row: PayrollBarberRow;
      amount: number;
      notes: string;
      method: string;
      paidAt: string;
    }) => {
      const { row, amount, notes, method, paidAt } = input;
      if (!row.barber_id) throw new Error("Barbero inválido");

      // Strict duplicate guard: one payment per (barber, period_from, period_to)
      const { data: existing, error: checkErr } = await supabase
        .from("barber_payments" as never)
        .select("id")
        .eq("barber_id", row.barber_id)
        .eq("period_from", fromStr)
        .eq("period_to", toStr)
        .limit(1);
      if (checkErr) throw checkErr;
      if ((existing ?? []).length > 0) {
        throw new Error(
          "Este período ya fue pagado. Usa Ver comprobante / Reimprimir / Reenviar email.",
        );
      }

      const composedNotes = [
        `Método: ${method}`,
        notes ? `Notas: ${notes}` : null,
      ].filter(Boolean).join(" · ");
      const { data: inserted, error } = await supabase
        .from("barber_payments" as never)
        .insert({
          barber_id: row.barber_id,
          period_from: fromStr,
          period_to: toStr,
          service_commission: row.service_commission,
          product_commission: row.product_commission,
          total_commission: row.total_commission,
          amount_paid: amount,
          service_count: row.service_item_count,
          product_count: row.product_item_count,
          total_revenue: row.total_generated,
          base_revenue: row.base_amount,
          notes: composedNotes,
          paid_by: user?.id,
          paid_at: new Date(paidAt).toISOString(),
        } as never)
        .select("id, paid_at")
        .single();
      if (error) throw error;

      const payload = await fetchReceiptPayload(row.barber_id, fromStr, toStr);
      const insertedRow = inserted as { id: string; paid_at: string };
      const receipt: PayrollReceiptData = {
        receipt_id: insertedRow.id,
        barber_name: row.barber_name,
        period_from: fromStr,
        period_to: toStr,
        paid_at: insertedRow.paid_at,
        payment_method: method,
        amount_paid: amount,
        service_commission: row.service_commission,
        product_commission: row.product_commission,
        total_commission: row.total_commission,
        service_count: row.service_item_count,
        product_count: row.product_item_count,
        notes: notes || null,
        items: payload.items,
        tickets: payload.tickets,
        adjustments: payload.adjustments,
        excluded_item_ids: payload.excluded_item_ids,
        subtotal_original: payload.subtotal_original,
        adjustments_total: payload.adjustments_total,
        exclusions_total: payload.exclusions_total,
        final_payout: payload.final_payout,
      };
      return receipt;
    },
    onSuccess: (receipt) => {
      toast.success("✅ Pago registrado · comprobante listo");
      setPayDialog(null);
      setPaymentAmount("");
      setPaymentNotes("");
      setReceiptData(receipt);
      qc.invalidateQueries({ queryKey: ["admin-payroll"] });
      qc.invalidateQueries({ queryKey: ["barber-payments-history"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cleanupDupesMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("cleanup_duplicate_barber_payments" as never);
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (removed) => {
      toast.success(removed > 0 ? `🧹 ${removed} pago(s) duplicado(s) eliminados` : "No se encontraron duplicados");
      qc.invalidateQueries({ queryKey: ["admin-payroll"] });
      qc.invalidateQueries({ queryKey: ["barber-payments-history"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Open receipt for an existing payment (from history)
  const openReceiptForPayment = async (
    payment: {
      id: string;
      barber_id: string;
      period_from: string;
      period_to: string;
      paid_at: string;
      amount_paid: number;
      service_commission: number;
      product_commission: number;
      total_commission: number;
      service_count: number;
      product_count: number;
      notes: string | null;
    },
    barberName: string,
  ) => {
    const payload = await fetchReceiptPayload(payment.barber_id, payment.period_from, payment.period_to);
    // payment_method is encoded in notes "Método: cash · Notas: ..."
    const m = (payment.notes ?? "").match(/Método:\s*(\w+)/i);
    setReceiptData({
      receipt_id: payment.id,
      barber_name: barberName,
      period_from: payment.period_from,
      period_to: payment.period_to,
      paid_at: payment.paid_at,
      payment_method: m?.[1] ?? "other",
      amount_paid: Number(payment.amount_paid),
      service_commission: Number(payment.service_commission),
      product_commission: Number(payment.product_commission),
      total_commission: Number(payment.total_commission),
      service_count: payment.service_count,
      product_count: payment.product_count,
      notes: payment.notes,
      items: payload.items,
      tickets: payload.tickets,
      adjustments: payload.adjustments,
      excluded_item_ids: payload.excluded_item_ids,
      subtotal_original: payload.subtotal_original,
      adjustments_total: payload.adjustments_total,
        exclusions_total: payload.exclusions_total,
      final_payout: payload.final_payout,
    });
  };


  const allBarberRows = payrollQuery.data?.barbers ?? [];
  const filteredBarberRows = useMemo(
    () => barberFilter === "all" ? allBarberRows : allBarberRows.filter((r) => r.barber_id === barberFilter),
    [allBarberRows, barberFilter],
  );

  const totals = useMemo(() => {
    return filteredBarberRows.reduce(
      (acc, r) => ({
        total_generated: acc.total_generated + Number(r.total_generated),
        base_amount: acc.base_amount + Number(r.base_amount),
        total_commission: acc.total_commission + Number(r.total_commission),
        ticket_count: acc.ticket_count + Number(r.ticket_count),
        service_item_count: acc.service_item_count + Number(r.service_item_count),
      }),
      { total_generated: 0, base_amount: 0, total_commission: 0, ticket_count: 0, service_item_count: 0 },
    );
  }, [filteredBarberRows]);

  const periodLabel = `${format(from, "d MMM", { locale: esLocale })} → ${format(to, "d MMM yyyy", { locale: esLocale })}`;

  const exportCSV = () => {
    const rows = filteredBarberRows;
    const lines: string[] = [];
    lines.push(`"Período de pago","${fromStr} → ${toStr}"`);
    if (barberFilter !== "all") {
      const name = rows[0]?.barber_name ?? barberFilter;
      lines.push(`"Barbero","${name}"`);
    }
    lines.push("");
    const header = ["Barbero", "Servicios", "Productos", "Tickets", "Facturación", "Base sin IVA", "IVA", "Comisión servicios", "Comisión productos", "Comisión total", "Estado"];
    lines.push(header.join(","));
    for (const r of rows) {
      lines.push([
        `"${r.barber_name}"`,
        r.service_item_count,
        r.product_item_count,
        r.ticket_count,
        Math.round(r.total_generated),
        Math.round(r.base_amount),
        Math.round(r.vat_amount),
        Math.round(r.service_commission),
        Math.round(r.product_commission),
        Math.round(r.total_commission),
        r.already_paid ? "Pagado" : "Pendiente",
      ].join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nomina_${fromStr}_${toStr}${barberFilter !== "all" ? "_" + (rows[0]?.barber_name ?? "").replace(/\s+/g, "_") : ""}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exportado a CSV (Excel)");
  };

  return (
    <div className="container mx-auto px-4 py-6 max-w-7xl">
      <PageHeader
        title="✂️ Nómina barbería"
        subtitle="Resumen de pagos y comisiones generadas por servicios y productos vendidos."
      />

      {!anchorQuery.isLoading && !anchorISO && (
        <Card className="p-4 mb-4 border-warning/50 bg-warning/10">
          <p className="text-sm">
            Falta configurar la <strong>fecha ancla de pagos</strong> (un domingo) en{" "}
            <Link to="/staff" className="underline text-gold">
              Configuración de personal
            </Link>
            . Sin ancla no se pueden calcular las bisemanas.
          </p>
        </Card>
      )}

      {/* Premium filter panel */}
      <Card className="p-4 mb-4 bg-gradient-to-br from-card to-muted/20 border-border">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Chip active={preset === "today"} onClick={() => setPreset("today")} label="Hoy" />
          <Chip active={preset === "week"} onClick={() => setPreset("week")} label="Semana" />
          <Chip active={preset === "current"} onClick={() => setPreset("current")} label="Quincena actual" />
          <Chip active={preset === "previous"} onClick={() => setPreset("previous")} label="Quincena anterior" />
          <Chip active={preset === "month"} onClick={() => setPreset("month")} label="Mes" />
          <div className="flex-1" />
          <Button size="sm" variant="outline" onClick={exportCSV}>
            <FileSpreadsheet className="h-4 w-4 mr-1.5" />
            Exportar Excel
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="h-4 w-4 mr-1.5" />
            Exportar PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="border-destructive/40 text-destructive hover:bg-destructive/10"
            onClick={() => {
              if (window.confirm("¿Eliminar pagos duplicados? Solo se conservará el más reciente por período.")) {
                cleanupDupesMutation.mutate();
              }
            }}
            disabled={cleanupDupesMutation.isPending}
          >
            {cleanupDupesMutation.isPending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}
            Eliminar pagos duplicados
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 min-w-[200px]">
            <label className="text-xs text-muted-foreground">Período</label>
            <Select value={preset} onValueChange={(v) => setPreset(v as PeriodPreset)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Hoy</SelectItem>
                <SelectItem value="week">Semana</SelectItem>
                <SelectItem value="current">Quincena actual</SelectItem>
                <SelectItem value="previous">Quincena anterior</SelectItem>
                <SelectItem value="next">Próxima quincena</SelectItem>
                <SelectItem value="month">Mes</SelectItem>
                <SelectItem value="custom">Personalizado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DateField label="Desde" date={from} onChange={(d) => { setRange((r) => ({ ...r, from: d })); setPreset("custom"); }} />
          <DateField label="Hasta" date={to} onChange={(d) => { setRange((r) => ({ ...r, to: d })); setPreset("custom"); }} />
          <div className="flex flex-col gap-1 min-w-[200px]">
            <label className="text-xs text-muted-foreground">Barbero</label>
            <Select value={barberFilter} onValueChange={setBarberFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los barberos</SelectItem>
                {allBarberRows
                  .filter((r) => r.barber_id)
                  .map((r) => (
                    <SelectItem key={r.barber_id!} value={r.barber_id!}>
                      {r.barber_name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground ml-auto">
            <Clock className="h-3.5 w-3.5" />
            <span className="tabular-nums">{periodLabel}</span>
          </div>
        </div>
      </Card>

      {/* KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <Kpi
          icon={<Wallet className="h-4 w-4" />}
          label="💰 Cobrado bruto"
          value={formatCRC(totals.total_generated)}
          tone="gold"
        />
        <Kpi
          icon={<Receipt className="h-4 w-4" />}
          label="🧾 Base comisión"
          value={formatCRC(totals.base_amount)}
          tone="muted"
        />
        <Kpi
          icon={<Coins className="h-4 w-4" />}
          label="✂️ Comisión total"
          value={formatCRC(totals.total_commission)}
          tone="gold"
        />
        <Kpi
          icon={<Scissors className="h-4 w-4" />}
          label="🎟 Servicios cobrados"
          value={String(totals.service_item_count)}
          tone="blue"
        />
      </div>

      {/* Admin debug strip */}
      <div className="mb-4 rounded-md border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          🛠 Mostrando datos desde <strong className="text-foreground">{fromStr}</strong> hasta{" "}
          <strong className="text-foreground">{toStr}</strong>
        </span>
        <span>·</span>
        <span>
          closed_sales:{" "}
          <strong className="text-foreground">{payrollQuery.data?.sale_count ?? 0}</strong>
        </span>
        <span>·</span>
        <span>
          sale_items: <strong className="text-foreground">{payrollQuery.data?.sale_item_count ?? 0}</strong>
        </span>
        <span>·</span>
        <span>
          payroll_payments: <strong className="text-foreground">{payrollQuery.data?.payment_count ?? 0}</strong>
        </span>
        <span>·</span>
        <span>
          fuente: <strong className="text-foreground">{payrollQuery.data?.payroll_source ?? "live"}</strong>
        </span>
      </div>

      {/* Payroll table */}
      <Card className="overflow-hidden">
        {payrollQuery.isLoading ? (
          <div className="p-8 text-center text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
            Cargando…
          </div>
        ) : payrollQuery.isError ? (
          <div className="p-8 text-center text-destructive">
            Error: {(payrollQuery.error as Error).message}
          </div>
        ) : filteredBarberRows.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">
            No hay datos de nómina para este período.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-3 py-3 w-8"></th>
                  <th className="text-left px-3 py-3">Barbero</th>
                  <th className="text-right px-3 py-3">Servicios</th>
                  <th className="text-right px-3 py-3">Facturación</th>
                  <th className="text-right px-3 py-3">Comisión</th>
                  <th className="text-center px-3 py-3">Estado</th>
                  <th className="text-center px-3 py-3">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredBarberRows.map((row) => {
                  const key = row.barber_id ?? "_null";
                  const isOpen = expandedBarber === key;
                  return (
                    <BarberRows
                      key={key}
                      row={row}
                      isOpen={isOpen}
                      fromStr={fromStr}
                      toStr={toStr}
                      periodLabel={periodLabel}
                      onToggle={() => setExpandedBarber(isOpen ? null : key)}
                      onView={() =>
                        row.barber_id &&
                        setDetailBarber({ id: row.barber_id, name: row.barber_name })
                      }
                      onPay={() => {
                        setPayDialog(row);
                        setPaymentAmount(String(Math.round(row.final_payout ?? row.total_commission)));
                      }}
                      onHistory={() =>
                        row.barber_id &&
                        setHistoryBarber({ id: row.barber_id, name: row.barber_name })
                      }
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Detail dialog */}
      <Dialog open={!!detailBarber} onOpenChange={(o) => !o && setDetailBarber(null)}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Detalle de {detailBarber?.name} — {format(from, "PP", { locale: esLocale })} a{" "}
              {format(to, "PP", { locale: esLocale })}
            </DialogTitle>
          </DialogHeader>
          {detailQuery.isLoading ? (
            <div className="p-8 text-center"><Loader2 className="h-6 w-6 animate-spin mx-auto" /></div>
          ) : (detailQuery.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-center py-6">Sin tickets.</p>
          ) : (
            <div className="space-y-3">
              {(detailQuery.data ?? []).map((t) => (
                <Card key={t.id} className="p-3">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <div className="font-medium">{t.client_name ?? "Cliente"}</div>
                      <div className="text-xs text-muted-foreground">
                        {format(parseISO(t.closed_at), "Pp", { locale: esLocale })} · {t.payment_method ?? "—"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular-nums">{formatCRC(t.total_amount)}</div>
                      <div className="text-xs text-gold tabular-nums">Comisión: {formatCRC(t.total_commission)}</div>
                    </div>
                  </div>
                  <div className="border-t border-border/60 pt-2">
                    <table className="w-full text-xs">
                      <thead className="text-muted-foreground">
                        <tr>
                          <th className="text-left py-1">Tipo</th>
                          <th className="text-left py-1">Descripción</th>
                          <th className="text-right py-1">Cant.</th>
                          <th className="text-right py-1">Total</th>
                          <th className="text-right py-1">Base</th>
                          <th className="text-right py-1">% Com.</th>
                          <th className="text-right py-1">Comisión</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.items.map((it, i) => {
                          const excluded = it.id ? detailExcludedIds.has(it.id) : false;
                          return (
                          <tr key={i} className={cn("border-t border-border/40", excluded && "bg-destructive/5")}>
                            <td className="py-1">
                              <Badge variant="outline" className={cn("text-[10px]", it.kind === "service" ? "border-sky-500/40 text-sky-500" : "border-purple-500/40 text-purple-500")}>
                                {it.kind === "service" ? "Serv" : "Prod"}
                              </Badge>
                            </td>
                            <td className={cn("py-1", excluded && "line-through text-muted-foreground")}>
                              {it.label}
                              {excluded && (
                                <Badge variant="outline" className="ml-2 text-[10px] border-destructive/50 text-destructive">Excluido</Badge>
                              )}
                            </td>
                            <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{it.qty}</td>
                            <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{formatCRC(it.line_total)}</td>
                            <td className={cn("py-1 text-right tabular-nums text-muted-foreground", excluded && "line-through")}>{formatCRC(it.base_amount)}</td>
                            <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{(Number(it.commission_rate) * 100).toFixed(0)}%</td>
                            <td className={cn("py-1 text-right tabular-nums font-medium", excluded ? "line-through text-muted-foreground" : "text-gold")}>{formatCRC(it.commission_amount)}</td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              ))}
            </div>
          )}
          {detailBarber && (
            <PayrollAdjustmentsPanel
              barberId={detailBarber.id}
              barberName={detailBarber.name}
              periodFrom={fromStr}
              periodTo={toStr}
              baseCommission={
                allBarberRows.find((r) => r.barber_id === detailBarber.id)?.total_commission ?? 0
              }
              items={(detailQuery.data ?? []).flatMap((t) =>
                t.items.map((it) => ({
                  id: it.id,
                  kind: it.kind,
                  label: it.label,
                  commission_amount: Number(it.commission_amount),
                  ticket_id: t.id,
                })),
              )}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Payment modal */}
      <Dialog open={!!payDialog} onOpenChange={(o) => !o && setPayDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-gold" />
              Registrar pago a {payDialog?.barber_name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-sm p-3 rounded bg-muted/30">
              <div>Período:</div>
              <div className="text-right tabular-nums">{periodLabel}</div>
              <div>Comisión servicios:</div>
              <div className="text-right tabular-nums">{formatCRC(payDialog?.service_commission ?? 0)}</div>
              <div>Comisión productos:</div>
              <div className="text-right tabular-nums">{formatCRC(payDialog?.product_commission ?? 0)}</div>
              <div className="font-semibold border-t border-border pt-2">Subtotal comisión:</div>
              <div className="text-right tabular-nums font-semibold border-t border-border pt-2">
                {formatCRC(payDialog?.total_commission ?? 0)}
              </div>
              {payDialog && (payDialog.adjustment_count ?? 0) > 0 && (
                <>
                  <div className="text-amber-500">Ajustes ({payDialog.adjustment_count}):</div>
                  <div className="text-right tabular-nums text-amber-500">
                    {((payDialog.final_payout ?? payDialog.total_commission) - payDialog.total_commission) >= 0 ? "+" : ""}
                    {formatCRC((payDialog.final_payout ?? payDialog.total_commission) - payDialog.total_commission)}
                  </div>
                  <div className="font-bold border-t border-amber-500/40 pt-2">Total final a pagar:</div>
                  <div className="text-right tabular-nums font-bold border-t border-amber-500/40 pt-2 text-gold font-display">
                    {formatCRC(payDialog.final_payout ?? payDialog.total_commission)}
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground">Monto a pagar (CRC)</label>
                <Input type="number" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} placeholder="0" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Método de pago</label>
                <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">💵 Efectivo</SelectItem>
                    <SelectItem value="sinpe">📲 SINPE</SelectItem>
                    <SelectItem value="transfer">🏦 Transferencia</SelectItem>
                    <SelectItem value="other">Otro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Fecha de pago</label>
                <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Notas (opcional)</label>
              <Textarea value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} rows={2} placeholder="Ej: Pagado por transferencia" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(null)}>Cancelar</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => {
                if (!payDialog) return;
                const amt = Number(paymentAmount);
                if (!Number.isFinite(amt) || amt <= 0) {
                  toast.error("Monto inválido");
                  return;
                }
                markPaidMutation.mutate({
                  row: payDialog,
                  amount: amt,
                  notes: paymentNotes,
                  method: paymentMethod,
                  paidAt: paymentDate,
                });
              }}
              disabled={markPaidMutation.isPending}
            >
              {markPaidMutation.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Confirmar pago
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt dialog */}
      <PayrollReceiptDialog
        open={!!receiptData}
        onOpenChange={(o) => !o && setReceiptData(null)}
        data={receiptData}
        emailEnabled={false}
      />

      {/* Payment history dialog */}
      <Dialog open={!!historyBarber} onOpenChange={(o) => !o && setHistoryBarber(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-5 w-5 text-gold" />
              Historial de pagos
            </DialogTitle>
          </DialogHeader>

          {/* Filters */}
          <div className="flex flex-wrap items-end gap-3 pb-2 border-b border-border/60">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Periodo</label>
              <Select value={historyPeriod} onValueChange={(v) => setHistoryPeriod(v as HistoryPeriod)}>
                <SelectTrigger className="h-9 w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="current">Quincena actual</SelectItem>
                  <SelectItem value="previous">Quincena anterior</SelectItem>
                  <SelectItem value="month">Mes</SelectItem>
                  <SelectItem value="custom">Personalizado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Barbero</label>
              <Select value={historyBarberId} onValueChange={setHistoryBarberId}>
                <SelectTrigger className="h-9 w-[200px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los barberos</SelectItem>
                  {(payrollQuery.data?.barbers ?? [])
                    .filter((b) => !!b.barber_id)
                    .map((b) => (
                      <SelectItem key={b.barber_id as string} value={b.barber_id as string}>
                        {b.barber_name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {historyPeriod === "custom" && (
              <>
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Desde</label>
                  <Input type="date" className="h-9 w-[150px]" value={historyCustomFrom} onChange={(e) => setHistoryCustomFrom(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Hasta</label>
                  <Input type="date" className="h-9 w-[150px]" value={historyCustomTo} onChange={(e) => setHistoryCustomTo(e.target.value)} />
                </div>
              </>
            )}
            <div className="ml-auto text-[11px] text-muted-foreground tabular-nums">
              {format(historyRange.from, "d MMM", { locale: esLocale })} → {format(historyRange.to, "d MMM yyyy", { locale: esLocale })}
            </div>
          </div>

          {historyQuery.isLoading ? (
            <div className="p-8 text-center"><Loader2 className="h-6 w-6 animate-spin mx-auto" /></div>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-center py-6">No hay pagos registrados para este periodo</p>
          ) : (
            <div className="space-y-2">
              {(historyQuery.data ?? []).map((p) => {
                const method = (p.notes ?? "").match(/Método:\s*(\w+)/i)?.[1] ?? "—";
                const periodHeader = `Quincena ${format(parseISO(p.period_from), "d MMM", { locale: esLocale })} – ${format(parseISO(p.period_to), "d MMM yyyy", { locale: esLocale })}`;
                const barberName =
                  (payrollQuery.data?.barbers ?? []).find((b) => b.barber_id === p.barber_id)?.barber_name
                  ?? (historyBarber?.id === p.barber_id ? historyBarber?.name : "Barbero");
                return (
                <Card key={`${p.barber_id}-${p.period_from}-${p.period_to}`} className="p-3 flex items-center justify-between gap-3 border-border/60 hover:border-gold/40 transition-colors">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{periodHeader}</div>
                    <div className="text-xs text-muted-foreground">
                      {barberName} · Pagado {format(parseISO(p.paid_at), "Pp", { locale: esLocale })} · Método: {method}
                    </div>
                    <div className="mt-1 flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/30">Pagado</span>
                      {p.tx_count > 1 && (
                        <span className="text-[11px] text-muted-foreground italic">Pago compuesto ({p.tx_count} transacciones)</span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-display text-lg text-gold tabular-nums">{formatCRC(Number(p.amount_paid))}</div>
                    <div className="text-[11px] text-muted-foreground">
                      Comisión: {formatCRC(Number(p.total_commission))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-gold/40 text-gold hover:bg-gold/10"
                      onClick={() => openReceiptForPayment(p, barberName)}
                    >
                      <Receipt className="h-3.5 w-3.5 mr-1" /> Comprobante
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await openReceiptForPayment(p, barberName);
                        toast.info("Usa los botones del comprobante para reimprimir o reenviar.");
                      }}
                    >
                      <Mail className="h-3.5 w-3.5 mr-1" /> Reenviar / reimprimir
                    </Button>
                  </div>
                </Card>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BarberRows({
  row, isOpen, onToggle, onView, onPay, onHistory, fromStr, toStr, periodLabel,
}: {
  row: PayrollBarberRow;
  isOpen: boolean;
  onToggle: () => void;
  onView: () => void;
  onPay: () => void;
  onHistory: () => void;
  fromStr: string;
  toStr: string;
  periodLabel: string;
}) {
  const key = row.barber_id ?? "_null";
  return (
    <>
      <tr className={cn("border-t border-border/50 hover:bg-muted/30 transition-colors", row.already_paid && "bg-emerald-500/5")}>
        <td className="px-3 py-3">
          <button onClick={onToggle} className="p-1 hover:bg-muted rounded" aria-label="Detalle">
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3 font-medium">{row.barber_name}</td>
        <td className="text-right px-3 py-3 tabular-nums">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-500 text-xs">
            <Scissors className="h-3 w-3" />
            {row.service_item_count}
          </span>
        </td>
        <td className="text-right px-3 py-3 tabular-nums">{formatCRC(row.total_generated)}</td>
        <td className="text-right px-3 py-3 font-semibold text-gold tabular-nums">
          {formatCRC(row.total_commission)}
        </td>
        <td className="px-3 py-3 text-center">
          {row.already_paid ? (
            <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/20">
              <CheckCircle2 className="h-3 w-3 mr-1" />🟢 Pagado
            </Badge>
          ) : (
            <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30 hover:bg-amber-500/20">
              🟡 Pendiente
            </Badge>
          )}
        </td>
        <td className="px-3 py-3">
          <div className="flex items-center justify-center gap-1">
            <Button size="sm" variant="ghost" onClick={onToggle} disabled={!row.barber_id} title="Expandir detalle">
              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </Button>
            {row.already_paid ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onHistory}
                  disabled={!row.barber_id}
                  className="border-gold/40 text-gold hover:bg-gold/10"
                  title="Ver comprobante"
                >
                  <Receipt className="h-3.5 w-3.5 mr-1" /> Ver comprobante
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="ghost" disabled={!row.barber_id} aria-label="Más acciones">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={onHistory}>
                      <History className="h-3.5 w-3.5 mr-2" /> Historial de pagos
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <Button
                size="sm"
                onClick={onPay}
                disabled={!row.barber_id}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Wallet className="h-3 w-3 mr-1" /> Marcar pagado
              </Button>
            )}
          </div>
        </td>
      </tr>
      {isOpen && row.barber_id && (
        <tr key={`${key}-d`}>
          <td colSpan={7} className="bg-muted/20 px-6 py-4">
            <ExpandedBarberDetail
              row={row}
              fromStr={fromStr}
              toStr={toStr}
              periodLabel={periodLabel}
              onView={onView}
              onPay={onPay}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function ExpandedBarberDetail({
  row, fromStr, toStr, periodLabel, onView, onPay,
}: {
  row: PayrollBarberRow;
  fromStr: string;
  toStr: string;
  periodLabel: string;
  onView: () => void;
  onPay: () => void;
}) {
  const barberId = row.barber_id!;

  const detailQ = useQuery({
    queryKey: ["admin-payroll-inline-detail", barberId, fromStr, toStr],
    staleTime: 0,
    queryFn: async (): Promise<DetailTicket[]> => {
      const { data, error } = await supabase.rpc("get_barber_payroll_detail" as never, {
        p_barber_id: barberId,
        p_from: fromStr,
        p_to: toStr,
      } as never);
      if (error) throw error;
      return (data ?? []) as DetailTicket[];
    },
  });

  const adjQ = useQuery({
    queryKey: ["payroll-adjustments-inline", barberId, fromStr, toStr],
    staleTime: 0,
    queryFn: async () => {
      const { fetchAdjustments } = await import("@/lib/payroll-adjustments");
      return fetchAdjustments({ barberId, from: fromStr, to: toStr });
    },
  });

  const excludedIds = useMemo(() => {
    const s = new Set<string>();
    for (const a of adjQ.data ?? []) {
      if ((a.adjustment_type === "exclude_service" || a.adjustment_type === "exclude_product") && a.closed_sale_item_id) {
        s.add(a.closed_sale_item_id);
      }
    }
    return s;
  }, [adjQ.data]);

  const tickets = detailQ.data ?? [];

  const grouped = useMemo(() => {
    const map = new Map<string, DetailTicket[]>();
    for (const t of tickets) {
      const k = format(parseISO(t.closed_at), "yyyy-MM-dd");
      const arr = map.get(k) ?? [];
      arr.push(t);
      map.set(k, arr);
    }
    return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [tickets]);

  const totals = useMemo(() => {
    let gross = 0;
    let baseCom = 0;
    for (const t of tickets) {
      gross += Number(t.total_amount);
      for (const it of t.items) {
        if (it.id && excludedIds.has(it.id)) continue;
        baseCom += Number(it.commission_amount);
      }
    }
    const adjustments_total = (adjQ.data ?? [])
      .filter((a) => a.adjustment_type !== "commission_override" && a.adjustment_type !== "exclude_service" && a.adjustment_type !== "exclude_product")
      .reduce((s, a) => s + Number(a.amount), 0);
    const override = (adjQ.data ?? []).find((a) => a.adjustment_type === "commission_override");
    const final_payout = override ? Number(override.amount) : baseCom + adjustments_total;
    return { gross, baseCom, adjustments_total, final_payout, override: override ? Number(override.amount) : null };
  }, [tickets, adjQ.data, excludedIds]);

  const exportBarberCSV = () => {
    const lines: string[] = [];
    lines.push(`"Barbero","${row.barber_name}"`);
    lines.push(`"Período","${fromStr} → ${toStr}"`);
    lines.push("");
    lines.push(["Fecha", "Cliente", "Método", "Tipo", "Descripción", "Cant.", "Total", "Base", "% Com.", "Comisión", "Estado"].join(","));
    for (const t of tickets) {
      for (const it of t.items) {
        const excluded = it.id ? excludedIds.has(it.id) : false;
        lines.push([
          format(parseISO(t.closed_at), "yyyy-MM-dd HH:mm"),
          `"${(t.client_name ?? "").replace(/"/g, '""')}"`,
          t.payment_method ?? "",
          it.kind,
          `"${it.label.replace(/"/g, '""')}"`,
          it.qty,
          Math.round(it.line_total),
          Math.round(it.base_amount),
          `${Math.round(Number(it.commission_rate) * 100)}%`,
          Math.round(it.commission_amount),
          excluded ? "Excluido" : "Incluido",
        ].join(","));
      }
    }
    lines.push("");
    lines.push(`"Total bruto cobrado",${Math.round(totals.gross)}`);
    lines.push(`"Comisión base",${Math.round(totals.baseCom)}`);
    lines.push(`"Ajustes",${Math.round(totals.adjustments_total)}`);
    lines.push(`"Pago final",${Math.round(totals.final_payout)}`);
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nomina_${row.barber_name.replace(/\s+/g, "_")}_${fromStr}_${toStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exportado a CSV (Excel)");
  };

  if (detailQ.isLoading) {
    return (
      <div className="text-center py-6 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin inline mr-2" /> Cargando detalle…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground flex items-center gap-2">
        <Clock className="h-3 w-3" /> {periodLabel} · {tickets.length} ticket{tickets.length === 1 ? "" : "s"}
      </div>

      {tickets.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">Sin tickets para este período.</p>
      ) : (
        <div className="space-y-4">
          {grouped.map(([dayKey, dayTickets]) => {
            const dayDate = parseISO(dayKey);
            const dayTotal = dayTickets.reduce((s, t) => s + Number(t.total_amount), 0);
            const dayCom = dayTickets.reduce(
              (s, t) =>
                s +
                t.items.reduce(
                  (ss, it) => ss + (it.id && excludedIds.has(it.id) ? 0 : Number(it.commission_amount)),
                  0,
                ),
              0,
            );
            return (
              <div key={dayKey} className="rounded-lg border border-border/60 overflow-hidden">
                <div className="bg-muted/30 px-3 py-2 flex items-center justify-between text-xs">
                  <span className="font-semibold capitalize">
                    {format(dayDate, "EEEE d 'de' MMMM", { locale: esLocale })}
                  </span>
                  <span className="text-muted-foreground">
                    {dayTickets.length} ticket{dayTickets.length === 1 ? "" : "s"} ·{" "}
                    <span className="tabular-nums">{formatCRC(dayTotal)}</span> ·{" "}
                    <span className="tabular-nums text-gold">{formatCRC(dayCom)}</span>
                  </span>
                </div>
                <div className="divide-y divide-border/40">
                  {dayTickets.map((t) => {
                    const ticketCom = t.items.reduce(
                      (ss, it) => ss + (it.id && excludedIds.has(it.id) ? 0 : Number(it.commission_amount)),
                      0,
                    );
                    return (
                      <div key={t.id} className="p-3 bg-card/30">
                        <div className="flex items-center justify-between mb-2 text-xs">
                          <div>
                            <div className="font-medium text-sm">{t.client_name ?? "Cliente"}</div>
                            <div className="text-muted-foreground">
                              {format(parseISO(t.closed_at), "HH:mm")} ·{" "}
                              <span className="uppercase">{t.payment_method ?? "—"}</span> · #
                              {t.id.slice(0, 6).toUpperCase()}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-semibold tabular-nums">{formatCRC(t.total_amount)}</div>
                            <div className="text-gold tabular-nums">Com: {formatCRC(ticketCom)}</div>
                          </div>
                        </div>
                        <table className="w-full text-xs">
                          <thead className="text-muted-foreground">
                            <tr className="border-b border-border/40">
                              <th className="text-left py-1 font-normal">Tipo</th>
                              <th className="text-left py-1 font-normal">Descripción</th>
                              <th className="text-right py-1 font-normal">Cant.</th>
                              <th className="text-right py-1 font-normal">Total</th>
                              <th className="text-right py-1 font-normal">Base s/IVA</th>
                              <th className="text-right py-1 font-normal">% Com.</th>
                              <th className="text-right py-1 font-normal">Comisión</th>
                            </tr>
                          </thead>
                          <tbody>
                            {t.items.map((it, i) => {
                              const excluded = it.id ? excludedIds.has(it.id) : false;
                              return (
                                <tr key={it.id ?? i} className={cn("border-b border-border/20 last:border-0", excluded && "bg-destructive/5")}>
                                  <td className="py-1">
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        "text-[10px]",
                                        it.kind === "service"
                                          ? "border-sky-500/40 text-sky-500"
                                          : "border-purple-500/40 text-purple-500",
                                      )}
                                    >
                                      {it.kind === "service" ? "Serv" : "Prod"}
                                    </Badge>
                                  </td>
                                  <td className={cn("py-1", excluded && "line-through text-muted-foreground")}>
                                    {it.label}
                                    {excluded && (
                                      <Badge variant="outline" className="ml-2 text-[10px] border-destructive/50 text-destructive">
                                        Excluido
                                      </Badge>
                                    )}
                                  </td>
                                  <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{it.qty}</td>
                                  <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{formatCRC(it.line_total)}</td>
                                  <td className={cn("py-1 text-right tabular-nums text-muted-foreground", excluded && "line-through")}>{formatCRC(it.base_amount)}</td>
                                  <td className={cn("py-1 text-right tabular-nums", excluded && "line-through text-muted-foreground")}>{(Number(it.commission_rate) * 100).toFixed(0)}%</td>
                                  <td className={cn("py-1 text-right tabular-nums font-medium", excluded ? "line-through text-muted-foreground" : "text-gold")}>{formatCRC(it.commission_amount)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-lg border border-gold/30 bg-gradient-to-br from-gold/5 to-transparent p-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Mini label="Total bruto cobrado" value={formatCRC(totals.gross)} />
          <Mini label="Comisión base" value={formatCRC(totals.baseCom)} />
          <Mini
            label={`Ajustes ${totals.override !== null ? "(override)" : ""}`}
            value={
              totals.override !== null
                ? formatCRC(totals.override)
                : `${totals.adjustments_total >= 0 ? "+" : ""}${formatCRC(totals.adjustments_total)}`
            }
          />
          <div className="p-2 rounded bg-gold/10 border border-gold/40">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Pago final</div>
            <div className="font-display text-xl tabular-nums text-gold">{formatCRC(totals.final_payout)}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={onView}>
          <Eye className="h-3.5 w-3.5 mr-1" /> Ver detalle completo
        </Button>
        <Button size="sm" variant="outline" onClick={onView} className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10">
          ⚙ Ajustar nómina
        </Button>
        <Button size="sm" variant="outline" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5 mr-1" /> Exportar PDF
        </Button>
        <Button size="sm" variant="outline" onClick={exportBarberCSV}>
          <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Exportar Excel
        </Button>
        <div className="flex-1" />
        {!row.already_paid && (
          <Button
            size="sm"
            onClick={onPay}
            disabled={!row.barber_id}
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            <Wallet className="h-3.5 w-3.5 mr-1" /> Marcar pagado
          </Button>
        )}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-2 rounded bg-card border border-border/40">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="font-display text-base tabular-nums">{value}</div>
    </div>
  );
}

function Chip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "px-3 py-1.5 rounded-full text-xs font-medium transition-colors border",
        active
          ? "bg-gold text-background border-gold"
          : "bg-card text-muted-foreground border-border hover:bg-muted",
      )}
    >
      {label}
    </button>
  );
}

function DateField({ label, date, onChange }: { label: string; date: Date; onChange: (d: Date) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs text-muted-foreground">{label}</label>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" className="justify-start min-w-[170px] font-normal">
            <CalendarIcon className="h-4 w-4 mr-2" />
            {format(date, "PPP", { locale: esLocale })}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0">
          <Calendar mode="single" selected={date} onSelect={(d) => d && onChange(d)} initialFocus />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Kpi({
  icon, label, value, tone,
}: { icon: React.ReactNode; label: string; value: string; tone: "gold" | "blue" | "muted" | "green" }) {
  const toneClasses: Record<string, string> = {
    gold: "border-gold/30 bg-gradient-to-br from-gold/10 to-transparent",
    blue: "border-sky-500/30 bg-sky-500/5",
    green: "border-emerald-500/30 bg-emerald-500/5",
    muted: "border-border bg-muted/20",
  };
  const iconTones: Record<string, string> = {
    gold: "text-gold", blue: "text-sky-400", green: "text-emerald-500", muted: "text-muted-foreground",
  };
  return (
    <Card className={cn("p-4 border", toneClasses[tone])}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
        <span className={iconTones[tone]}>{icon}</span>
        {label}
      </div>
      <div className={cn("mt-1 font-display text-2xl tabular-nums leading-tight", tone === "gold" && "text-gold")}>
        {value}
      </div>
    </Card>
  );
}

function DailyBreakdown({ loading, rows }: { loading: boolean; rows: DailyRow[] }) {
  if (loading) {
    return (
      <div className="text-center py-4 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin inline mr-2" />Cargando…
      </div>
    );
  }
  if (rows.length === 0) {
    return <p className="text-xs text-muted-foreground py-2">Sin movimientos.</p>;
  }
  return (
    <div className="overflow-x-auto rounded border border-border/40">
      <table className="w-full text-xs">
        <thead className="text-muted-foreground uppercase tracking-wider bg-muted/30">
          <tr>
            <th className="text-left py-1.5 px-2">Fecha</th>
            <th className="text-right py-1.5 px-2">Tickets</th>
            <th className="text-right py-1.5 px-2">Servicios</th>
            <th className="text-right py-1.5 px-2">Productos</th>
            <th className="text-right py-1.5 px-2">Total</th>
            <th className="text-right py-1.5 px-2">Base</th>
            <th className="text-right py-1.5 px-2">Comisión</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day} className="border-t border-border/40">
              <td className="py-1.5 px-2">{format(parseISO(r.day), "PP", { locale: esLocale })}</td>
              <td className="text-right py-1.5 px-2 tabular-nums">{r.ticket_count}</td>
              <td className="text-right py-1.5 px-2 tabular-nums">{formatCRC(r.service_total)}</td>
              <td className="text-right py-1.5 px-2 tabular-nums">{formatCRC(r.product_total)}</td>
              <td className="text-right py-1.5 px-2 tabular-nums">{formatCRC(r.total_generated)}</td>
              <td className="text-right py-1.5 px-2 tabular-nums text-muted-foreground">{formatCRC(r.base_amount)}</td>
              <td className="text-right py-1.5 px-2 tabular-nums text-gold font-medium">{formatCRC(r.total_commission)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
