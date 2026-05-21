import { useMemo, useRef } from "react";
import { format, parseISO } from "date-fns";
import { es as esLocale } from "date-fns/locale";
import jsPDF from "jspdf";
import * as XLSX from "xlsx";
import { Printer, Download, Mail, Receipt as ReceiptIcon, Scissors, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatCRC } from "@/lib/currency";
import { cn } from "@/lib/utils";

export interface PayrollReceiptItem {
  id?: string;
  kind: "service" | "product";
  label: string;
  qty: number;
  line_total: number;
  base_amount: number;
  commission_rate: number;
  commission_amount: number;
  closed_at?: string;
  client_name?: string | null;
  excluded?: boolean;
}

export interface PayrollReceiptTicket {
  id: string;
  closed_at: string;
  client_name: string | null;
  payment_method: string | null;
  total_amount: number;
  total_commission: number;
  base_amount: number;
  items: Array<{
    id?: string;
    kind: "service" | "product";
    label: string;
    qty: number;
    line_total: number;
    base_amount: number;
    commission_rate: number;
    commission_amount: number;
    excluded?: boolean;
  }>;
}

export interface PayrollReceiptAdjustment {
  id: string;
  type: string;
  type_label: string;
  amount: number;
  reason: string;
  created_at: string;
  excluded_item_label?: string | null;
}

export interface PayrollReceiptData {
  receipt_id: string;
  barber_name: string;
  barber_email?: string | null;
  period_from: string;
  period_to: string;
  paid_at: string;
  payment_method: string;
  amount_paid: number;
  service_commission: number;
  product_commission: number;
  total_commission: number;
  service_count: number;
  product_count: number;
  notes?: string | null;
  items: PayrollReceiptItem[];
  /** Optional grouped tickets — when provided, the report uses day/ticket grouping */
  tickets?: PayrollReceiptTicket[];
  // Adjustments overlay
  adjustments?: PayrollReceiptAdjustment[];
  excluded_item_ids?: string[];
  subtotal_original?: number;
  exclusions_total?: number;
  adjustments_total?: number;
  final_payout?: number;
}

const methodLabel: Record<string, string> = {
  cash: "Efectivo",
  sinpe: "SINPE",
  transfer: "Transferencia",
  card: "Tarjeta",
  mixed: "Mixto",
  other: "Otro",
};

/**
 * jsPDF's default Helvetica only supports WinAnsi (no ₡ glyph U+20A1).
 * Use a safe ASCII rendering for PDF: "CRC 10 600".
 * For HTML/print we use the real ₡ symbol with UTF-8.
 */
function formatCRCAscii(value: number | null | undefined): string {
  const n = Math.round(Number(value ?? 0));
  const formatted = new Intl.NumberFormat("es-CR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
  return `CRC ${formatted.replace(/\u00a0/g, " ").replace(/,/g, " ")}`;
}

/** HTML-safe colón formatting with thin spaces between thousands. */
function formatCRCHtml(value: number | null | undefined): string {
  const n = Math.round(Number(value ?? 0));
  const formatted = new Intl.NumberFormat("es-CR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
  return `₡\u202F${formatted.replace(/\u00a0/g, "\u202F").replace(/,/g, "\u202F")}`;
}

interface DayGroup {
  day: string; // yyyy-MM-dd
  tickets: PayrollReceiptTicket[];
  gross: number;
  commission: number;
  service_count: number;
  product_count: number;
}

function buildDays(tickets: PayrollReceiptTicket[]): DayGroup[] {
  const map = new Map<string, DayGroup>();
  for (const t of tickets) {
    const day = format(parseISO(t.closed_at), "yyyy-MM-dd");
    let g = map.get(day);
    if (!g) {
      g = { day, tickets: [], gross: 0, commission: 0, service_count: 0, product_count: 0 };
      map.set(day, g);
    }
    g.tickets.push(t);
    g.gross += Number(t.total_amount);
    g.commission += Number(t.total_commission);
    for (const it of t.items) {
      if (it.kind === "service") g.service_count += it.qty;
      else g.product_count += it.qty;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day));
}

export function PayrollReceiptDialog({
  open,
  onOpenChange,
  data,
  onSendEmail,
  emailEnabled = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: PayrollReceiptData | null;
  onSendEmail?: (data: PayrollReceiptData) => void;
  emailEnabled?: boolean;
}) {
  const printRef = useRef<HTMLDivElement>(null);

  const periodLabel = useMemo(() => {
    if (!data) return "";
    return `${format(parseISO(data.period_from), "d MMM", { locale: esLocale })} → ${format(parseISO(data.period_to), "d MMM yyyy", { locale: esLocale })}`;
  }, [data]);

  const days = useMemo(() => (data?.tickets ? buildDays(data.tickets) : []), [data]);

  const totals = useMemo(() => {
    if (!data) return { gross: 0, base: 0 };
    if (data.tickets && data.tickets.length) {
      let gross = 0, base = 0;
      for (const t of data.tickets) { gross += Number(t.total_amount); base += Number(t.base_amount); }
      return { gross, base };
    }
    let gross = 0, base = 0;
    for (const it of data.items) { gross += Number(it.line_total); base += Number(it.base_amount); }
    return { gross, base };
  }, [data]);

  if (!data) return null;

  const shortId = data.receipt_id.slice(0, 8).toUpperCase();
  const paidAtLong = format(parseISO(data.paid_at), "PPpp", { locale: esLocale });

  const handlePrint = () => {
    const w = window.open("", "_blank", "width=900,height=1000");
    if (!w) {
      toast.error("Permite ventanas emergentes para imprimir.");
      return;
    }

    const daysHtml = (days.length ? days : [])
      .map((g) => {
        const ticketsHtml = g.tickets
          .map((t) => {
            const itemsHtml = t.items
              .map(
                (it) => `
              <tr class="${it.excluded ? "excluded" : ""}">
                <td><span class="tag ${it.kind}">${it.kind === "service" ? "Servicio" : "Producto"}</span>${it.excluded ? ' <span class="tag excl">Excluido</span>' : ""}</td>
                <td class="desc">${escapeHtml(it.label)}</td>
                <td class="num">${it.qty}</td>
                <td class="num">${formatCRCHtml(it.line_total)}</td>
                <td class="num">${formatCRCHtml(it.base_amount)}</td>
                <td class="num">${Math.round(Number(it.commission_rate) * 100)}%</td>
                <td class="num gold strong">${formatCRCHtml(it.commission_amount)}</td>
              </tr>`,
              )
              .join("");
            return `
            <div class="ticket">
              <div class="ticket-head">
                <div>
                  <div class="ticket-client">${escapeHtml(t.client_name ?? "Cliente")}</div>
                  <div class="ticket-meta">${format(parseISO(t.closed_at), "p", { locale: esLocale })} · ${methodLabel[t.payment_method ?? "other"] ?? t.payment_method ?? "—"}</div>
                </div>
                <div class="ticket-tots">
                  <div>${formatCRCHtml(t.total_amount)}</div>
                  <div class="gold">Comisión ${formatCRCHtml(t.total_commission)}</div>
                </div>
              </div>
              <table class="items">
                <thead><tr>
                  <th>Tipo</th><th>Descripción</th><th class="num">Cant</th>
                  <th class="num">Total</th><th class="num">Base</th><th class="num">%</th><th class="num">Comisión</th>
                </tr></thead>
                <tbody>${itemsHtml}</tbody>
              </table>
            </div>`;
          })
          .join("");
        return `
        <section class="day">
          <header class="day-head">
            <div class="day-date">${format(parseISO(g.day + "T00:00:00"), "EEEE d 'de' MMMM yyyy", { locale: esLocale })}</div>
            <div class="day-tots">
              <span>${g.tickets.length} ticket${g.tickets.length === 1 ? "" : "s"}</span>
              <span>Bruto ${formatCRCHtml(g.gross)}</span>
              <span class="gold strong">Comisión ${formatCRCHtml(g.commission)}</span>
            </div>
          </header>
          ${ticketsHtml}
        </section>`;
      })
      .join("");

    const fallbackItemsHtml = !days.length
      ? data.items
          .map(
            (it) => `
        <tr>
          <td><span class="tag ${it.kind}">${it.kind === "service" ? "Servicio" : "Producto"}</span></td>
          <td class="desc">${escapeHtml(it.label)}</td>
          <td class="num">${formatCRCHtml(it.base_amount)}</td>
          <td class="num">${Math.round(Number(it.commission_rate) * 100)}%</td>
          <td class="num gold strong">${formatCRCHtml(it.commission_amount)}</td>
        </tr>`,
          )
          .join("")
      : "";

    const adjustments = data.adjustments ?? [];
    const subtotalOriginal = data.subtotal_original ?? data.total_commission;
    const adjustmentsTotal =
      (data.exclusions_total ?? 0) + (data.adjustments_total ?? 0);
    const finalPayout = data.final_payout ?? data.amount_paid;

    const adjustmentsHtml = adjustments.length
      ? `
    <div class="adj-section adj">
      <div class="adj-head">Ajustes (${adjustments.length})</div>
      <table>
        <thead><tr><th>Tipo</th><th>Razón</th><th class="num">Monto</th></tr></thead>
        <tbody>
          ${adjustments
            .map(
              (a) => `
            <tr>
              <td>${escapeHtml(a.type_label)}${a.excluded_item_label ? ` · <em>${escapeHtml(a.excluded_item_label)}</em>` : ""}</td>
              <td>${escapeHtml(a.reason)}</td>
              <td class="num ${a.amount >= 0 ? "pos" : "neg"}">${a.amount >= 0 ? "+" : ""}${formatCRCHtml(a.amount)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
      <div class="adj-totals">
        <div class="lbl">Subtotal original</div>
        <div class="val">${formatCRCHtml(subtotalOriginal)}</div>
        <div class="lbl">Ajustes</div>
        <div class="val ${adjustmentsTotal < 0 ? "neg" : "pos"}">${adjustmentsTotal >= 0 ? "+" : ""}${formatCRCHtml(adjustmentsTotal)}</div>
        <div class="lbl final">Total final a pagar</div>
        <div class="val final">${formatCRCHtml(finalPayout)}</div>
      </div>
    </div>`
      : "";

    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Reporte de pago ${shortId}</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@600;700&display=swap" rel="stylesheet">
<style>
  @page { size: Letter; margin: 12mm; }
  *,*::before,*::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Roboto, sans-serif;
    color: #1a1814; background: #f4f1ea;
    -webkit-font-smoothing: antialiased; font-feature-settings: "tnum" 1;
    padding: 18px;
  }
  .sheet { max-width: 820px; margin: 0 auto; background: #fff; border-radius: 14px; overflow: hidden;
    box-shadow: 0 30px 60px -30px rgba(0,0,0,.25); border: 1px solid #e9e1cd; }
  .head { background: linear-gradient(135deg, #15130f 0%, #2a2218 100%); color: #f1e7cf; padding: 22px 28px 18px; position: relative; }
  .head::after { content:""; position:absolute; left:0; right:0; bottom:0; height:2px;
    background: linear-gradient(90deg, transparent, #d4af37 30%, #f7d97b 50%, #d4af37 70%, transparent); }
  .head .row { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
  .brand { font-family:'Playfair Display',Georgia,serif; font-size:22px; font-weight:700; color:#d4af37; }
  .sub { font-size:10px; text-transform:uppercase; letter-spacing:.26em; color:#a89770; margin-top:4px; }
  .meta { text-align:right; font-size:11px; color:#c8b88c; line-height:1.5; }
  .meta .id { font-family:'JetBrains Mono',ui-monospace,monospace; color:#f7d97b; font-size:12px; }

  .body { padding: 22px 28px 26px; }
  .grid { display:grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; font-size: 12px; }
  .grid .k { color:#7a6f57; } .grid .v { text-align:right; font-weight:500; color:#1a1814; }
  .pill { display:inline-block; padding:1px 10px; border-radius:999px; background:#fff8e1; color:#8a6a14; border:1px solid #e7d28a; font-size:11px; font-weight:600; }

  .summary { display:grid; grid-template-columns: repeat(4, 1fr); gap:8px; margin: 14px 0 0; }
  .summary .box { padding:10px 12px; border:1px solid #ece3c8; border-radius:8px; background:#faf6ea; }
  .summary .box .l { font-size:9px; text-transform:uppercase; letter-spacing:.18em; color:#8a7d68; }
  .summary .box .v { font-size:14px; font-weight:600; color:#2a2218; margin-top:3px; font-feature-settings:"tnum" 1; }

  .total { margin: 16px 0 18px; padding: 16px 20px; border-radius:12px;
    background: linear-gradient(135deg, #fff8e1 0%, #fdecb8 100%); border:1px solid #e7c878;
    display:flex; align-items:center; justify-content:space-between; }
  .total .label { font-size:10px; text-transform:uppercase; letter-spacing:.28em; color:#8a6a14; }
  .total .amount { font-family:'Playfair Display',Georgia,serif; font-size:26px; font-weight:700; color:#6e4f0f; }

  .section-title { font-size:10px; text-transform:uppercase; letter-spacing:.24em; color:#8a7d68; margin: 16px 0 8px; font-weight:600; }

  .day { border:1px solid #e9e1cd; border-radius:10px; margin-bottom:12px; overflow:hidden; page-break-inside: avoid; }
  .day-head { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:8px 12px;
    background:#faf6ea; border-bottom:1px solid #ece3c8; }
  .day-date { font-weight:600; color:#2a2218; font-size:12px; text-transform: capitalize; }
  .day-tots { display:flex; gap:12px; font-size:11px; color:#5c5240; }
  .day-tots .gold { color:#8a6a14; }
  .ticket { padding: 10px 12px; border-top:1px dashed #ece3c8; }
  .ticket:first-of-type { border-top: none; }
  .ticket-head { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px; }
  .ticket-client { font-weight:600; font-size:12px; color:#2a2218; }
  .ticket-meta { font-size:10px; color:#7a6f57; margin-top:1px; }
  .ticket-tots { text-align:right; font-size:12px; font-weight:600; color:#2a2218; }
  .ticket-tots .gold { color:#8a6a14; font-size:10.5px; font-weight:500; margin-top:1px; }

  table { width:100%; border-collapse:collapse; font-size:11px; }
  thead th { text-align:left; font-weight:600; color:#8a7d68; text-transform:uppercase; letter-spacing:.1em; font-size:9px;
    padding:5px 4px; border-bottom:1px solid #e9e1cd; }
  thead th.num { text-align:right; }
  tbody td { padding:5px 4px; border-bottom:1px solid #f4ecd6; vertical-align:middle; }
  tbody td.desc { color:#2a2218; }
  tbody td.num { text-align:right; font-feature-settings:"tnum" 1; color:#2a2218; }
  tbody td.num.gold { color:#8a6a14; }
  tbody td.num.strong { font-weight:700; }
  tbody tr:last-child td { border-bottom:none; }
  .gold { color:#8a6a14; } .strong { font-weight:700; }

  .tag { display:inline-block; padding:1px 7px; border-radius:4px; font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:.08em; }
  .tag.service { background:#e0f2fe; color:#075985; }
  .tag.product { background:#f3e8ff; color:#6b21a8; }
  .tag.excl { background:#fee2e2; color:#991b1b; }
  tr.excluded td { text-decoration: line-through; color:#9b8e72; }
  tr.excluded td.num.gold.strong { color:#9b8e72; }

  .adj-section { margin-top:14px; border:1px solid #e7c878; border-radius:8px; overflow:hidden; }
  .adj-head { background:#fff8e1; padding:8px 12px; font-size:10px; text-transform:uppercase; letter-spacing:.22em; color:#8a6a14; font-weight:700; border-bottom:1px solid #e7c878; }
  .adj table { width:100%; }
  .adj th, .adj td { padding:6px 10px; font-size:11px; border-bottom:1px solid #f4ecd6; text-align:left; }
  .adj th { background:#faf6ea; color:#8a7d68; text-transform:uppercase; font-size:9px; letter-spacing:.1em; }
  .adj td.num { text-align:right; font-feature-settings:"tnum" 1; }
  .adj td.pos { color:#0f7a4a; font-weight:600; }
  .adj td.neg { color:#b42a2a; font-weight:600; }
  .adj-totals { display:grid; grid-template-columns: 1fr auto; gap:4px 24px; padding:10px 12px; background:#faf6ea; font-size:12px; }
  .adj-totals .lbl { color:#7a6f57; }
  .adj-totals .val { text-align:right; font-feature-settings:"tnum" 1; font-weight:600; }
  .adj-totals .final { color:#6e4f0f; font-size:14px; padding-top:6px; border-top:1px solid #e7c878; margin-top:4px; }

  .notes { margin-top:14px; padding:10px 12px; background:#faf6ea; border-left:3px solid #d4af37; font-size:11px; color:#5c5240; border-radius:4px; }
  .foot { border-top:1px dashed #e9e1cd; margin-top:18px; padding-top:12px; text-align:center; font-size:9px; letter-spacing:.22em; text-transform:uppercase; color:#a8997a; }

  @media print {
    body { background:#fff; padding:0; }
    .sheet { box-shadow:none; border:none; max-width:none; border-radius:0; }
    .no-print { display:none !important; }
  }
</style>
</head>
<body>
<div class="sheet">
  <div class="head">
    <div class="row">
      <div>
        <div class="brand">Premium Barber &amp; Atelier</div>
        <div class="sub">Reporte de pago de barbero</div>
      </div>
      <div class="meta">
        <div class="id">#${shortId}</div>
        <div>${escapeHtml(paidAtLong)}</div>
      </div>
    </div>
  </div>
  <div class="body">
    <div class="grid">
      <div class="k">Barbero</div><div class="v">${escapeHtml(data.barber_name)}</div>
      <div class="k">Período de pago</div><div class="v">${escapeHtml(periodLabel)}</div>
      <div class="k">Fecha de pago</div><div class="v">${format(parseISO(data.paid_at), "PP", { locale: esLocale })}</div>
      <div class="k">Método de pago</div><div class="v"><span class="pill">${methodLabel[data.payment_method] ?? data.payment_method}</span></div>
    </div>

    <div class="summary">
      <div class="box"><div class="l">Cobrado bruto</div><div class="v">${formatCRCHtml(totals.gross)}</div></div>
      <div class="box"><div class="l">Base sin IVA</div><div class="v">${formatCRCHtml(totals.base)}</div></div>
      <div class="box"><div class="l">Comisión servicios</div><div class="v">${formatCRCHtml(data.service_commission)}</div></div>
      <div class="box"><div class="l">Comisión productos</div><div class="v">${formatCRCHtml(data.product_commission)}</div></div>
      <div class="box"><div class="l">Servicios</div><div class="v">${data.service_count}</div></div>
      <div class="box"><div class="l">Productos</div><div class="v">${data.product_count}</div></div>
      <div class="box"><div class="l">Comisión total</div><div class="v">${formatCRCHtml(data.total_commission)}</div></div>
      <div class="box" style="background:linear-gradient(135deg,#fff8e1,#fdecb8);border-color:#e7c878;"><div class="l">Total pagado</div><div class="v" style="color:#6e4f0f;">${formatCRCHtml(data.amount_paid)}</div></div>
    </div>

    <div class="total">
      <div class="label">Total pagado al barbero</div>
      <div class="amount">${formatCRCHtml(data.amount_paid)}</div>
    </div>

    ${days.length ? `<div class="section-title">Detalle por día (${days.length} día${days.length === 1 ? "" : "s"} · ${data.tickets!.length} ticket${data.tickets!.length === 1 ? "" : "s"})</div>${daysHtml}` : `
      <div class="section-title">Detalle (${data.items.length})</div>
      <table>
        <thead><tr><th>Tipo</th><th>Descripción</th><th class="num">Base</th><th class="num">%</th><th class="num">Comisión</th></tr></thead>
        <tbody>${fallbackItemsHtml}</tbody>
      </table>
    `}

    ${adjustmentsHtml}

    ${data.notes ? `<div class="notes"><strong>Notas:</strong> ${escapeHtml(data.notes)}</div>` : ""}

    <div class="foot">Comprobante interno · Premium Barber &amp; Atelier</div>
  </div>
</div>
<script>
  window.addEventListener('load', function () { setTimeout(function(){ window.focus(); window.print(); }, 350); });
  window.addEventListener('afterprint', function () { window.close(); });
</script>
</body>
</html>`;

    w.document.open();
    w.document.write(html);
    w.document.close();
  };

  const handleDownloadPDF = () => {
    const doc = new jsPDF({ unit: "pt", format: "letter" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const M = 40;

    const drawHeader = () => {
      doc.setFillColor(21, 19, 15);
      doc.rect(0, 0, pageW, 96, "F");
      doc.setFillColor(212, 175, 55);
      doc.rect(0, 96, pageW, 2, "F");

      doc.setTextColor(212, 175, 55);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.text("Premium Barber & Atelier", M, 44);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(168, 151, 112);
      doc.text("REPORTE DE PAGO DE BARBERO", M, 64);

      doc.setFontSize(11);
      doc.setTextColor(247, 217, 123);
      doc.text(`#${shortId}`, pageW - M, 44, { align: "right" });
      doc.setFontSize(9);
      doc.setTextColor(200, 184, 140);
      doc.text(format(parseISO(data.paid_at), "Pp", { locale: esLocale }), pageW - M, 60, { align: "right" });
    };

    const ensure = (need: number, y: number) => {
      if (y + need > pageH - 50) {
        doc.addPage();
        drawHeader();
        return 132;
      }
      return y;
    };

    drawHeader();
    let y = 132;

    // Meta
    doc.setFontSize(10);
    const meta: [string, string][] = [
      ["Barbero", data.barber_name],
      ["Periodo de pago", periodLabel.replace("→", "-")],
      ["Fecha de pago", format(parseISO(data.paid_at), "PP", { locale: esLocale })],
      ["Metodo de pago", methodLabel[data.payment_method] ?? data.payment_method],
    ];
    meta.forEach(([k, v]) => {
      doc.setFont("helvetica", "normal");
      doc.setTextColor(122, 111, 87);
      doc.text(k, M, y);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(26, 24, 20);
      doc.text(String(v), pageW - M, y, { align: "right" });
      y += 16;
    });

    // Summary cards (2 rows of 4)
    y += 8;
    const summary: [string, string][] = [
      ["Cobrado bruto", formatCRCAscii(totals.gross)],
      ["Base sin IVA", formatCRCAscii(totals.base)],
      ["Comision servicios", formatCRCAscii(data.service_commission)],
      ["Comision productos", formatCRCAscii(data.product_commission)],
      ["Servicios", String(data.service_count)],
      ["Productos", String(data.product_count)],
      ["Comision total", formatCRCAscii(data.total_commission)],
      ["Total pagado", formatCRCAscii(data.amount_paid)],
    ];
    const cardW = (pageW - M * 2 - 9 * 3) / 4;
    summary.forEach((s, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = M + col * (cardW + 9);
      const yy = y + row * 44;
      const isTotal = s[0] === "Total pagado";
      doc.setFillColor(isTotal ? 253 : 250, isTotal ? 236 : 246, isTotal ? 184 : 234);
      doc.setDrawColor(isTotal ? 231 : 233, isTotal ? 200 : 225, isTotal ? 120 : 205);
      doc.roundedRect(x, yy, cardW, 38, 5, 5, "FD");
      doc.setFontSize(7);
      doc.setTextColor(138, 125, 104);
      doc.setFont("helvetica", "bold");
      doc.text(s[0].toUpperCase(), x + 8, yy + 13);
      doc.setFontSize(11);
      doc.setTextColor(isTotal ? 110 : 26, isTotal ? 79 : 24, isTotal ? 15 : 20);
      doc.text(s[1], x + 8, yy + 30);
    });
    y += 44 * 2 + 6;

    // Detail by day
    if (days.length) {
      doc.setFontSize(9);
      doc.setTextColor(138, 125, 104);
      doc.setFont("helvetica", "bold");
      doc.text(`DETALLE POR DIA (${days.length} dia${days.length === 1 ? "" : "s"} - ${data.tickets!.length} ticket${data.tickets!.length === 1 ? "" : "s"})`, M, y);
      y += 10;
      doc.setDrawColor(212, 175, 55);
      doc.setLineWidth(0.8);
      doc.line(M, y, pageW - M, y);
      y += 10;

      for (const g of days) {
        y = ensure(40, y);
        // Day header
        doc.setFillColor(250, 246, 234);
        doc.setDrawColor(233, 225, 205);
        doc.setLineWidth(0.5);
        doc.roundedRect(M, y, pageW - M * 2, 22, 3, 3, "FD");
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(42, 34, 24);
        doc.text(format(parseISO(g.day + "T00:00:00"), "EEEE d MMM yyyy", { locale: esLocale }), M + 8, y + 14);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(92, 82, 64);
        const dayInfo = `${g.tickets.length} ticket(s)  ·  Bruto ${formatCRCAscii(g.gross)}`;
        doc.text(dayInfo, pageW - M - 8, y + 10, { align: "right" });
        doc.setTextColor(138, 106, 20);
        doc.setFont("helvetica", "bold");
        doc.text(`Comision ${formatCRCAscii(g.commission)}`, pageW - M - 8, y + 19, { align: "right" });
        y += 28;

        for (const t of g.tickets) {
          y = ensure(34 + t.items.length * 12, y);

          // Ticket header
          doc.setFontSize(9);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(42, 34, 24);
          doc.text(`${t.client_name ?? "Cliente"}`, M + 4, y);
          doc.setFont("helvetica", "normal");
          doc.setTextColor(122, 111, 87);
          doc.setFontSize(8);
          doc.text(`${format(parseISO(t.closed_at), "p", { locale: esLocale })} · ${methodLabel[t.payment_method ?? "other"] ?? t.payment_method ?? "-"}`, M + 4, y + 11);
          doc.setFontSize(9);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(42, 34, 24);
          doc.text(formatCRCAscii(t.total_amount), pageW - M - 4, y, { align: "right" });
          doc.setFontSize(8);
          doc.setTextColor(138, 106, 20);
          doc.text(`Comision ${formatCRCAscii(t.total_commission)}`, pageW - M - 4, y + 11, { align: "right" });
          y += 18;

          // items table header
          doc.setFontSize(7);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(138, 125, 104);
          const cTipo = M + 4;
          const cDesc = M + 38;
          const cQty = pageW - M - 240;
          const cTotal = pageW - M - 180;
          const cBase = pageW - M - 120;
          const cPct = pageW - M - 70;
          const cCom = pageW - M - 4;
          doc.text("TIPO", cTipo, y);
          doc.text("DESCRIPCION", cDesc, y);
          doc.text("CANT", cQty, y, { align: "right" });
          doc.text("TOTAL", cTotal, y, { align: "right" });
          doc.text("BASE", cBase, y, { align: "right" });
          doc.text("%", cPct, y, { align: "right" });
          doc.text("COMISION", cCom, y, { align: "right" });
          y += 4;
          doc.setDrawColor(233, 225, 205);
          doc.setLineWidth(0.4);
          doc.line(M, y, pageW - M, y);
          y += 9;

          doc.setFont("helvetica", "normal");
          doc.setFontSize(8.5);
          for (const it of t.items) {
            y = ensure(14, y);
            doc.setTextColor(80, 80, 80);
            doc.text(it.kind === "service" ? "Serv" : "Prod", cTipo, y);
            doc.setTextColor(26, 24, 20);
            const label = it.label.length > 38 ? it.label.slice(0, 36) + "..." : it.label;
            doc.text(label, cDesc, y);
            doc.text(String(it.qty), cQty, y, { align: "right" });
            doc.text(formatCRCAscii(it.line_total), cTotal, y, { align: "right" });
            doc.text(formatCRCAscii(it.base_amount), cBase, y, { align: "right" });
            doc.text(`${Math.round(Number(it.commission_rate) * 100)}%`, cPct, y, { align: "right" });
            doc.setTextColor(138, 106, 20);
            doc.setFont("helvetica", "bold");
            doc.text(formatCRCAscii(it.commission_amount), cCom, y, { align: "right" });
            doc.setFont("helvetica", "normal");
            y += 12;
          }
          y += 6;
        }
        y += 4;
      }
    } else {
      // Fallback: flat items
      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(138, 125, 104);
      doc.text("DETALLE DE SERVICIOS / PRODUCTOS", M, y);
      y += 12;
      doc.setDrawColor(233, 225, 205);
      doc.setLineWidth(0.6);
      doc.line(M, y, pageW - M, y);
      y += 12;

      doc.setFontSize(8);
      doc.text("TIPO", M, y);
      doc.text("DESCRIPCION", M + 52, y);
      doc.text("BASE", pageW - 210, y, { align: "right" });
      doc.text("%", pageW - 140, y, { align: "right" });
      doc.text("COMISION", pageW - M, y, { align: "right" });
      y += 6;
      doc.line(M, y, pageW - M, y);
      y += 12;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      data.items.forEach((it) => {
        y = ensure(14, y);
        doc.setTextColor(60, 60, 60);
        doc.text(it.kind === "service" ? "Serv" : "Prod", M, y);
        doc.setTextColor(26, 24, 20);
        const label = it.label.length > 42 ? it.label.slice(0, 40) + "..." : it.label;
        doc.text(label, M + 52, y);
        doc.text(formatCRCAscii(it.base_amount), pageW - 210, y, { align: "right" });
        doc.text(`${Math.round(Number(it.commission_rate) * 100)}%`, pageW - 140, y, { align: "right" });
        doc.setTextColor(138, 106, 20);
        doc.setFont("helvetica", "bold");
        doc.text(formatCRCAscii(it.commission_amount), pageW - M, y, { align: "right" });
        doc.setFont("helvetica", "normal");
        y += 14;
      });
    }

    // Adjustments section
    const adjs = data.adjustments ?? [];
    if (adjs.length) {
      y = ensure(40, y) + 8;
      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(138, 106, 20);
      doc.text(`AJUSTES (${adjs.length})`, M, y);
      y += 8;
      doc.setDrawColor(231, 200, 120);
      doc.setLineWidth(0.6);
      doc.line(M, y, pageW - M, y);
      y += 12;

      doc.setFontSize(7);
      doc.setTextColor(138, 125, 104);
      doc.text("TIPO", M, y);
      doc.text("RAZON", M + 110, y);
      doc.text("MONTO", pageW - M, y, { align: "right" });
      y += 8;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      for (const a of adjs) {
        y = ensure(14, y);
        doc.setTextColor(60, 60, 60);
        const tlabel = a.excluded_item_label
          ? `${a.type_label} · ${a.excluded_item_label}`.slice(0, 28)
          : a.type_label.slice(0, 28);
        doc.text(tlabel, M, y);
        doc.setTextColor(26, 24, 20);
        const reason = a.reason.length > 60 ? a.reason.slice(0, 58) + "..." : a.reason;
        doc.text(reason, M + 110, y, { maxWidth: pageW - M - 110 - 80 });
        if (a.amount >= 0) doc.setTextColor(15, 122, 74);
        else doc.setTextColor(180, 42, 42);
        doc.setFont("helvetica", "bold");
        doc.text(`${a.amount >= 0 ? "+" : ""}${formatCRCAscii(a.amount)}`, pageW - M, y, { align: "right" });
        doc.setFont("helvetica", "normal");
        y += 12;
      }

      // Totals box
      y = ensure(60, y) + 4;
      const subtotalOriginal = data.subtotal_original ?? data.total_commission;
      const adjustmentsTotal = (data.exclusions_total ?? 0) + (data.adjustments_total ?? 0);
      const finalPayout = data.final_payout ?? data.amount_paid;

      doc.setFillColor(250, 246, 234);
      doc.setDrawColor(231, 200, 120);
      doc.roundedRect(M, y, pageW - M * 2, 56, 4, 4, "FD");
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(122, 111, 87);
      doc.text("Subtotal original", M + 10, y + 14);
      doc.setTextColor(26, 24, 20);
      doc.text(formatCRCAscii(subtotalOriginal), pageW - M - 10, y + 14, { align: "right" });

      doc.setTextColor(122, 111, 87);
      doc.text("Ajustes", M + 10, y + 28);
      if (adjustmentsTotal >= 0) doc.setTextColor(15, 122, 74);
      else doc.setTextColor(180, 42, 42);
      doc.text(
        `${adjustmentsTotal >= 0 ? "+" : ""}${formatCRCAscii(adjustmentsTotal)}`,
        pageW - M - 10,
        y + 28,
        { align: "right" },
      );

      doc.setDrawColor(231, 200, 120);
      doc.line(M + 10, y + 36, pageW - M - 10, y + 36);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(110, 79, 15);
      doc.text("Total final a pagar", M + 10, y + 50);
      doc.text(formatCRCAscii(finalPayout), pageW - M - 10, y + 50, { align: "right" });
      y += 62;
    }

    if (data.notes) {
      y = ensure(30, y) + 8;
      doc.setFontSize(9);
      doc.setTextColor(110, 110, 110);
      doc.text(`Notas: ${data.notes}`, M, y, { maxWidth: pageW - M * 2 });
    }

    // Footer on every page
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(168, 153, 122);
      doc.text(
        `Premium Barber & Atelier  ·  Pagina ${i} de ${pages}`,
        pageW / 2,
        pageH - 24,
        { align: "center" },
      );
    }

    doc.save(`reporte_pago_${data.barber_name.replace(/\s+/g, "_")}_${data.period_from}_${data.period_to}.pdf`);
    toast.success("PDF descargado");
  };

  const handleDownloadExcel = () => {
    const wb = XLSX.utils.book_new();

    // 1. Summary
    const adjs = data.adjustments ?? [];
    const subtotalOriginal = data.subtotal_original ?? data.total_commission;
    const adjustmentsTotal = (data.exclusions_total ?? 0) + (data.adjustments_total ?? 0);
    const finalPayout = data.final_payout ?? data.amount_paid;

    const summarySheet = XLSX.utils.aoa_to_sheet([
      ["Reporte de pago de barbero"],
      [],
      ["Barbero", data.barber_name],
      ["Período de pago", `${data.period_from} → ${data.period_to}`],
      ["Fecha de pago", format(parseISO(data.paid_at), "yyyy-MM-dd HH:mm")],
      ["Método de pago", methodLabel[data.payment_method] ?? data.payment_method],
      ["Comprobante", `#${shortId}`],
      [],
      ["Subtotal original (comisión)", Math.round(subtotalOriginal)],
      ["Ajustes (+/-)", Math.round(adjustmentsTotal)],
      ["Total final a pagar", Math.round(finalPayout)],
      ["Total pagado (registrado)", Math.round(data.amount_paid)],
      [],
      ["Comisión servicios", Math.round(data.service_commission)],
      ["Comisión productos", Math.round(data.product_commission)],
      ["Comisión total (sin ajustes)", Math.round(data.total_commission)],
      ["Cobrado bruto", Math.round(totals.gross)],
      ["Base comisionable (sin IVA)", Math.round(totals.base)],
      ["Servicios (cantidad)", data.service_count],
      ["Productos (cantidad)", data.product_count],
      ["Notas", data.notes ?? ""],
    ]);
    summarySheet["!cols"] = [{ wch: 32 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, summarySheet, "Resumen");

    if (adjs.length) {
      const adjHeader = ["Fecha", "Tipo", "Item", "Razón", "Monto"];
      const adjRows = adjs.map((a) => [
        format(parseISO(a.created_at), "yyyy-MM-dd HH:mm"),
        a.type_label,
        a.excluded_item_label ?? "",
        a.reason,
        Math.round(a.amount),
      ]);
      const adjSheet = XLSX.utils.aoa_to_sheet([adjHeader, ...adjRows]);
      adjSheet["!cols"] = [{ wch: 16 }, { wch: 24 }, { wch: 28 }, { wch: 40 }, { wch: 12 }];
      XLSX.utils.book_append_sheet(wb, adjSheet, "Ajustes");
    }


    if (days.length) {
      // 2. Detail by Day
      const dayHeader = ["Fecha", "Tickets", "Servicios", "Productos", "Bruto", "Base sin IVA", "Comisión"];
      const dayRows = days.map((g) => {
        const base = g.tickets.reduce((s, t) => s + Number(t.base_amount), 0);
        return [
          g.day,
          g.tickets.length,
          g.service_count,
          g.product_count,
          Math.round(g.gross),
          Math.round(base),
          Math.round(g.commission),
        ];
      });
      const daySheet = XLSX.utils.aoa_to_sheet([dayHeader, ...dayRows]);
      daySheet["!cols"] = [{ wch: 12 }, { wch: 8 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
      XLSX.utils.book_append_sheet(wb, daySheet, "Detalle por día");

      // 3. Detail by Ticket
      const ticketHeader = ["Fecha", "Hora", "Cliente", "Método", "Total ticket", "Base sin IVA", "Comisión"];
      const ticketRows = data.tickets!.map((t) => [
        format(parseISO(t.closed_at), "yyyy-MM-dd"),
        format(parseISO(t.closed_at), "HH:mm"),
        t.client_name ?? "Cliente",
        methodLabel[t.payment_method ?? "other"] ?? t.payment_method ?? "—",
        Math.round(t.total_amount),
        Math.round(t.base_amount),
        Math.round(t.total_commission),
      ]);
      const ticketSheet = XLSX.utils.aoa_to_sheet([ticketHeader, ...ticketRows]);
      ticketSheet["!cols"] = [{ wch: 12 }, { wch: 8 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
      XLSX.utils.book_append_sheet(wb, ticketSheet, "Detalle por ticket");

      // 4. Line Items
      const itemHeader = ["Fecha", "Hora", "Cliente", "Tipo", "Descripción", "Cant.", "Total", "Base sin IVA", "Comisión %", "Comisión", "Estado"];
      const itemRows: (string | number)[][] = [];
      for (const t of data.tickets!) {
        const date = format(parseISO(t.closed_at), "yyyy-MM-dd");
        const time = format(parseISO(t.closed_at), "HH:mm");
        const client = t.client_name ?? "Cliente";
        for (const it of t.items) {
          itemRows.push([
            date,
            time,
            client,
            it.kind === "service" ? "Servicio" : "Producto",
            it.label,
            it.qty,
            Math.round(it.line_total),
            Math.round(it.base_amount),
            `${Math.round(Number(it.commission_rate) * 100)}%`,
            Math.round(it.commission_amount),
            it.excluded ? "Excluido" : "Pagado",
          ]);
        }
      }
      const itemSheet = XLSX.utils.aoa_to_sheet([itemHeader, ...itemRows]);
      itemSheet["!cols"] = [
        { wch: 12 }, { wch: 8 }, { wch: 22 }, { wch: 10 }, { wch: 32 },
        { wch: 6 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 10 },
      ];
      XLSX.utils.book_append_sheet(wb, itemSheet, "Líneas");
    } else {
      // Fallback: flat items only
      const itemHeader = ["Tipo", "Descripción", "Cant.", "Total", "Base sin IVA", "Comisión %", "Comisión"];
      const itemRows = data.items.map((it) => [
        it.kind === "service" ? "Servicio" : "Producto",
        it.label,
        it.qty,
        Math.round(it.line_total),
        Math.round(it.base_amount),
        `${Math.round(Number(it.commission_rate) * 100)}%`,
        Math.round(it.commission_amount),
      ]);
      const itemSheet = XLSX.utils.aoa_to_sheet([itemHeader, ...itemRows]);
      XLSX.utils.book_append_sheet(wb, itemSheet, "Líneas");
    }

    XLSX.writeFile(wb, `reporte_pago_${data.barber_name.replace(/\s+/g, "_")}_${data.period_from}_${data.period_to}.xlsx`);
    toast.success("Excel descargado");
  };

  const handleEmail = () => {
    if (!emailEnabled) {
      toast.info("Configura el dominio de envío para activar emails de comprobantes.");
      return;
    }
    onSendEmail?.(data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ReceiptIcon className="h-5 w-5 text-gold" />
            Reporte de pago de barbero
          </DialogTitle>
        </DialogHeader>

        <div ref={printRef} className="rounded-xl border border-gold/30 bg-gradient-to-br from-card to-background p-5 space-y-4">
          <div className="flex items-start justify-between border-b border-gold/20 pb-3">
            <div>
              <div className="font-display text-lg text-gold">Premium Barber & Atelier</div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground mt-0.5">
                Reporte de pago de barbero
              </div>
            </div>
            <div className="text-right text-xs text-muted-foreground">
              <div className="font-mono text-gold">#{shortId}</div>
              <div>{format(parseISO(data.paid_at), "Pp", { locale: esLocale })}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-y-2 text-sm">
            <div className="text-muted-foreground">Barbero</div>
            <div className="text-right font-medium">{data.barber_name}</div>
            <div className="text-muted-foreground">Período de pago</div>
            <div className="text-right tabular-nums">{periodLabel}</div>
            <div className="text-muted-foreground">Fecha de pago</div>
            <div className="text-right tabular-nums">{format(parseISO(data.paid_at), "PP", { locale: esLocale })}</div>
            <div className="text-muted-foreground">Método</div>
            <div className="text-right">
              <Badge variant="outline" className="border-gold/30 text-gold">
                {methodLabel[data.payment_method] ?? data.payment_method}
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <SummaryBox label="Cobrado bruto" value={formatCRC(totals.gross)} />
            <SummaryBox label="Base sin IVA" value={formatCRC(totals.base)} />
            <SummaryBox label="Comisión servicios" value={formatCRC(data.service_commission)} />
            <SummaryBox label="Comisión productos" value={formatCRC(data.product_commission)} />
          </div>

          {(data.adjustments?.length ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 overflow-hidden">
              <div className="px-3 py-2 text-[11px] uppercase tracking-[0.2em] text-amber-600 font-semibold border-b border-amber-500/30">
                Ajustes ({data.adjustments!.length})
              </div>
              <div className="divide-y divide-border/40">
                {data.adjustments!.map((a) => (
                  <div key={a.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium">{a.type_label}{a.excluded_item_label ? ` · ${a.excluded_item_label}` : ""}</div>
                      <div className="text-muted-foreground">{a.reason}</div>
                    </div>
                    <div className={cn("tabular-nums font-semibold whitespace-nowrap", a.amount < 0 ? "text-destructive" : "text-emerald-500")}>
                      {a.amount >= 0 ? "+" : ""}{formatCRC(a.amount)}
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-y-1 px-3 py-2 text-xs bg-muted/30 border-t border-border/40">
                <div className="text-muted-foreground">Subtotal original</div>
                <div className="text-right tabular-nums">{formatCRC(data.subtotal_original ?? data.total_commission)}</div>
                <div className="text-muted-foreground">Ajustes</div>
                <div className={cn("text-right tabular-nums", ((data.exclusions_total ?? 0) + (data.adjustments_total ?? 0)) < 0 ? "text-destructive" : "text-emerald-500")}>
                  {((data.exclusions_total ?? 0) + (data.adjustments_total ?? 0)) >= 0 ? "+" : ""}
                  {formatCRC((data.exclusions_total ?? 0) + (data.adjustments_total ?? 0))}
                </div>
              </div>
            </div>
          )}

          <div className="rounded-lg p-4 bg-gradient-to-r from-gold/15 to-gold/5 border border-gold/40 flex items-center justify-between">
            <div className="text-xs uppercase tracking-[0.2em] text-gold/80">Total final pagado</div>
            <div className="text-2xl font-display text-gold tabular-nums">{formatCRC(data.amount_paid)}</div>
          </div>

          {days.length > 0 ? (
            <div className="space-y-3">
              <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground flex items-center gap-1.5">
                <Scissors className="h-3 w-3" /> Detalle por día ({days.length} · {data.tickets!.length} ticket{data.tickets!.length === 1 ? "" : "s"})
              </div>
              {days.map((g) => (
                <div key={g.day} className="rounded-md border border-border/60 overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-2 bg-muted/40 text-xs">
                    <div className="font-semibold capitalize">{format(parseISO(g.day + "T00:00:00"), "EEEE d MMM yyyy", { locale: esLocale })}</div>
                    <div className="flex gap-3 text-muted-foreground">
                      <span>{g.tickets.length} ticket{g.tickets.length === 1 ? "" : "s"}</span>
                      <span>Bruto <span className="tabular-nums text-foreground">{formatCRC(g.gross)}</span></span>
                      <span className="text-gold font-semibold">Comisión <span className="tabular-nums">{formatCRC(g.commission)}</span></span>
                    </div>
                  </div>
                  {g.tickets.map((t) => (
                    <div key={t.id} className="border-t border-border/40 p-3">
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <div className="font-medium text-sm">{t.client_name ?? "Cliente"}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {format(parseISO(t.closed_at), "p", { locale: esLocale })} · {methodLabel[t.payment_method ?? "other"] ?? t.payment_method ?? "—"}
                          </div>
                        </div>
                        <div className="text-right text-xs">
                          <div className="font-semibold tabular-nums">{formatCRC(t.total_amount)}</div>
                          <div className="text-gold tabular-nums">Com. {formatCRC(t.total_commission)}</div>
                        </div>
                      </div>
                      <table className="w-full text-[11px]">
                        <thead className="text-muted-foreground">
                          <tr>
                            <th className="text-left py-1">Tipo</th>
                            <th className="text-left py-1">Descripción</th>
                            <th className="text-right py-1">Cant.</th>
                            <th className="text-right py-1">Total</th>
                            <th className="text-right py-1">Base</th>
                            <th className="text-right py-1">%</th>
                            <th className="text-right py-1">Comisión</th>
                          </tr>
                        </thead>
                        <tbody>
                          {t.items.map((it, i) => (
                            <tr key={i} className={cn("border-t border-border/30", it.excluded && "opacity-60 line-through")}>
                              <td className="py-1">
                                <Badge variant="outline" className={cn("text-[9px]", it.kind === "service" ? "border-sky-500/40 text-sky-500" : "border-purple-500/40 text-purple-500")}>
                                  {it.kind === "service" ? "Serv" : "Prod"}
                                </Badge>
                                {it.excluded && <Badge variant="outline" className="ml-1 text-[9px] border-destructive/40 text-destructive no-underline">Excluido</Badge>}
                              </td>
                              <td className="py-1">{it.label}</td>
                              <td className="py-1 text-right tabular-nums">{it.qty}</td>
                              <td className="py-1 text-right tabular-nums">{formatCRC(it.line_total)}</td>
                              <td className="py-1 text-right tabular-nums text-muted-foreground">{formatCRC(it.base_amount)}</td>
                              <td className="py-1 text-right tabular-nums">{Math.round(Number(it.commission_rate) * 100)}%</td>
                              <td className="py-1 text-right tabular-nums text-gold font-medium">{formatCRC(it.commission_amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground mb-2 flex items-center gap-1.5">
                <Scissors className="h-3 w-3" /> Detalle ({data.items.length})
              </div>
              <div className="rounded-md border border-border/60 overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-2 py-1.5">Tipo</th>
                      <th className="text-left px-2 py-1.5">Descripción</th>
                      <th className="text-right px-2 py-1.5">Base</th>
                      <th className="text-right px-2 py-1.5">%</th>
                      <th className="text-right px-2 py-1.5">Comisión</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((it, i) => (
                      <tr key={i} className="border-t border-border/40">
                        <td className="px-2 py-1.5">
                          <Badge variant="outline" className={cn("text-[9px]", it.kind === "service" ? "border-sky-500/40 text-sky-500" : "border-purple-500/40 text-purple-500")}>
                            {it.kind === "service" ? "Serv" : "Prod"}
                          </Badge>
                        </td>
                        <td className="px-2 py-1.5">{it.label}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{formatCRC(it.base_amount)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{Math.round(Number(it.commission_rate) * 100)}%</td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-gold font-medium">{formatCRC(it.commission_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data.notes && (
            <div className="text-xs text-muted-foreground border-t border-border/60 pt-2">
              <span className="uppercase tracking-wider mr-2">Notas:</span>{data.notes}
            </div>
          )}

          <div className="pt-2 text-[10px] uppercase tracking-[0.2em] text-muted-foreground/60 text-center">
            Comprobante interno · Premium Barber & Atelier
          </div>
        </div>

        <DialogFooter className="gap-2 flex-wrap">
          <Button variant="outline" onClick={handlePrint}>
            <Printer className="h-4 w-4 mr-1.5" /> Imprimir
          </Button>
          <Button variant="outline" onClick={handleDownloadPDF}>
            <Download className="h-4 w-4 mr-1.5" /> PDF
          </Button>
          <Button variant="outline" onClick={handleDownloadExcel}>
            <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Excel
          </Button>
          <Button
            className="bg-gradient-to-r from-gold/90 to-gold text-sidebar hover:from-gold hover:to-gold/90"
            onClick={handleEmail}
          >
            <Mail className="h-4 w-4 mr-1.5" /> {emailEnabled ? "Enviar por email" : "Activar email"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SummaryBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2">
      <div className="text-[9px] uppercase tracking-[0.18em] text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold tabular-nums mt-0.5">{value}</div>
    </div>
  );
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
