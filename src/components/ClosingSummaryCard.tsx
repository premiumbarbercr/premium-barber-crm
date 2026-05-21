import { Wallet, Coins, TrendingUp, Scissors, Package, Clock } from "lucide-react";
import { format } from "date-fns";
import { es as esLocale, enUS } from "date-fns/locale";
import { formatCRC } from "@/lib/currency";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type ClosingMetadata = {
  closing_type?: "general_closing" | "barber_closing" | string;
  date?: string;
  closing_date?: string;
  barber_name?: string;
  // General closing
  total_generated?: number;
  total_commissions?: number;
  neto_negocio?: number;
  total_services?: number;
  total_products?: number;
  // Barber personal closing
  total_commission?: number;
  service_commission?: number;
  product_commission?: number;
  services?: number;
  products?: number;
  service_subtotal?: number;
  product_subtotal?: number;
  rate?: number;
};

interface Props {
  title: string;
  metadata: ClosingMetadata;
  createdAt: string;
}

/**
 * Structured card for daily_closing system messages.
 * Reads numeric values from metadata so we don't depend on parsing the
 * free-text content. Falls back gracefully when fields are missing.
 */
export function ClosingSummaryCard({ title, metadata, createdAt }: Props) {
  const { lang } = useI18n();
  const locale = lang === "en" ? enUS : esLocale;
  const isGeneral = metadata.closing_type === "general_closing";
  const isBarberPersonal = !isGeneral; // barber_closing or per-barber summary

  const facturacion = Number(
    metadata.total_generated ?? (metadata.service_subtotal ?? 0) + (metadata.product_subtotal ?? 0),
  );
  const comisiones = Number(metadata.total_commissions ?? metadata.total_commission ?? 0);
  const neto = Number(
    metadata.neto_negocio ?? (Number.isFinite(facturacion - comisiones) ? facturacion - comisiones : 0),
  );
  const servicesCount = Number(metadata.total_services ?? metadata.services ?? 0);
  const productsCount = Number(metadata.total_products ?? metadata.products ?? 0);

  const dateStr = metadata.date ?? metadata.closing_date ?? createdAt;
  const dateLabel = (() => {
    try {
      return format(new Date(dateStr), "PPP", { locale });
    } catch {
      return dateStr;
    }
  })();

  return (
    <div className="mt-2 rounded-lg border border-gold/30 bg-gradient-to-br from-gold/5 via-background to-background p-4 shadow-sm">
      {/* Header */}
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xl leading-none" aria-hidden>💰</span>
        <div className="min-w-0 flex-1">
          <h4 className="font-display text-base text-foreground leading-tight truncate">
            {title || "Cierre del día"}
          </h4>
          <p className="text-[11px] text-muted-foreground mt-0.5">{dateLabel}</p>
        </div>
        {metadata.barber_name && isBarberPersonal && (
          <span className="text-[11px] text-muted-foreground/80 italic shrink-0">
            {metadata.barber_name}
          </span>
        )}
      </div>

      {/* Primary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <Metric
          icon={TrendingUp}
          label="Facturación"
          value={formatCRC(facturacion)}
          accent
        />
        <Metric
          icon={Coins}
          label="Comisiones"
          value={formatCRC(comisiones)}
        />
        <Metric
          icon={Wallet}
          label={isGeneral ? "Neto negocio" : "Neto barbero"}
          value={formatCRC(isGeneral ? neto : comisiones)}
          highlight
        />
      </div>

      {/* Secondary row */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground border-t border-border/60 pt-2.5">
        <span className="inline-flex items-center gap-1.5">
          <Scissors className="h-3 w-3 text-muted-foreground/70" />
          <span className="text-foreground font-medium">{servicesCount}</span>
          <span>Servicios</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Package className="h-3 w-3 text-muted-foreground/70" />
          <span className="text-foreground font-medium">{productsCount}</span>
          <span>Productos</span>
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
          <Clock className="h-3 w-3" />
          {format(new Date(createdAt), "Pp", { locale })}
        </span>
      </div>
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  accent,
  highlight,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  accent?: boolean;
  highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border p-2.5",
        highlight
          ? "border-gold/50 bg-gold/10"
          : accent
            ? "border-primary/30 bg-primary/5"
            : "border-border bg-background/40",
      )}
    >
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
        <Icon className={cn("h-3 w-3", highlight ? "text-gold" : accent ? "text-primary" : "text-muted-foreground")} />
        {label}
      </div>
      <div
        className={cn(
          "font-display text-lg sm:text-xl tabular-nums leading-tight",
          highlight ? "text-gold" : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}
