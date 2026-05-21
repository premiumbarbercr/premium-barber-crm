import { type ReactNode, useState } from "react";
import { ChevronDown, Users, Scissors, ShoppingBag, Coins } from "lucide-react";

import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { formatCRC } from "@/lib/currency";

export interface DayGroupSummary {
  clients?: number;
  services?: number;
  products?: number;
  /** Optional money summary (revenue or earnings depending on role). */
  amount?: number;
  /** Label for the money chip e.g. "Facturado" or "Ganado". */
  amountLabel?: string;
}

interface Props {
  /** Heading text e.g. "Hoy" or "21 de abril". */
  title: string;
  /** Secondary heading e.g. weekday or full date. */
  subtitle?: string;
  summary?: DayGroupSummary;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function DayGroup({ title, subtitle, summary, defaultOpen, children }: Props) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <Card className="bg-card border-border overflow-hidden p-0">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className={cn(
            "w-full px-4 py-3 flex items-center justify-between gap-3 flex-wrap",
            "bg-background/50 border-b border-border hover:bg-background/70 transition-colors text-left",
          )}
        >
          <div className="min-w-0">
            <div className="font-display text-base text-foreground">{title}</div>
            {subtitle && (
              <div className="text-[11px] text-muted-foreground">{subtitle}</div>
            )}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {summary && (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                {summary.clients != null && (
                  <Chip icon={<Users className="h-3 w-3" />} value={summary.clients} />
                )}
                {summary.services != null && (
                  <Chip icon={<Scissors className="h-3 w-3" />} value={summary.services} />
                )}
                {summary.products != null && (
                  <Chip icon={<ShoppingBag className="h-3 w-3" />} value={summary.products} />
                )}
                {summary.amount != null && (
                  <Chip
                    icon={<Coins className="h-3 w-3 text-gold" />}
                    value={formatCRC(summary.amount)}
                    accent
                    title={summary.amountLabel}
                  />
                )}
              </div>
            )}
            <ChevronDown
              className={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
          </div>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="p-4 space-y-4">{children}</div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function Chip({
  icon,
  value,
  accent,
  title,
}: {
  icon: ReactNode;
  value: ReactNode;
  accent?: boolean;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5",
        accent
          ? "border-gold/40 bg-gold/5 text-gold"
          : "border-border bg-background/40 text-foreground",
      )}
    >
      {icon}
      <span className="text-[11px] font-medium">{value}</span>
    </span>
  );
}
