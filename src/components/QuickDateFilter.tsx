import { useState } from "react";
import { format, startOfDay, endOfDay, startOfWeek, endOfWeek, subDays } from "date-fns";
import { CalendarIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

export type QuickRange = "today" | "yesterday" | "week" | "custom" | "all";

export interface QuickDateValue {
  range: QuickRange;
  /** Inclusive bounds (local). When range === "all", both are null. */
  from: Date | null;
  to: Date | null;
}

export function quickRangeBounds(
  range: QuickRange,
  customFrom?: Date | null,
  customTo?: Date | null,
  now: Date = new Date(),
): { from: Date | null; to: Date | null } {
  switch (range) {
    case "today":
      return { from: startOfDay(now), to: endOfDay(now) };
    case "yesterday": {
      const y = subDays(now, 1);
      return { from: startOfDay(y), to: endOfDay(y) };
    }
    case "week":
      return {
        from: startOfWeek(now, { weekStartsOn: 1 }),
        to: endOfWeek(now, { weekStartsOn: 1 }),
      };
    case "custom":
      if (!customFrom || !customTo) return { from: null, to: null };
      return { from: startOfDay(customFrom), to: endOfDay(customTo) };
    case "all":
    default:
      return { from: null, to: null };
  }
}

interface Props {
  value: QuickDateValue;
  onChange: (next: QuickDateValue) => void;
  /** Show the "All" option (no filter). Defaults to true. */
  includeAll?: boolean;
  className?: string;
}

export function QuickDateFilter({ value, onChange, includeAll = true, className }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState<Date | undefined>(value.from ?? undefined);
  const [draftTo, setDraftTo] = useState<Date | undefined>(value.to ?? undefined);

  const select = (range: QuickRange) => {
    const b = quickRangeBounds(range, draftFrom, draftTo);
    onChange({ range, from: b.from, to: b.to });
  };

  return (
    <div className={cn("flex items-center gap-1 flex-wrap", className)}>
      <ChipButton active={value.range === "today"} onClick={() => select("today")}>
        {t("qdf_today")}
      </ChipButton>
      <ChipButton active={value.range === "yesterday"} onClick={() => select("yesterday")}>
        {t("qdf_yesterday")}
      </ChipButton>
      <ChipButton active={value.range === "week"} onClick={() => select("week")}>
        {t("qdf_thisWeek")}
      </ChipButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant={value.range === "custom" ? "default" : "outline"}
            className={cn(value.range === "custom" && "bg-gold text-background hover:bg-gold/90")}
          >
            <CalendarIcon className="h-3.5 w-3.5 mr-1" />
            {value.range === "custom" && value.from && value.to
              ? `${format(value.from, "PP")} – ${format(value.to, "PP")}`
              : t("qdf_custom")}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <Calendar
            mode="range"
            selected={{ from: draftFrom, to: draftTo }}
            onSelect={(r) => {
              setDraftFrom(r?.from);
              setDraftTo(r?.to);
              if (r?.from && r?.to) {
                onChange({
                  range: "custom",
                  from: startOfDay(r.from),
                  to: endOfDay(r.to),
                });
                setOpen(false);
              }
            }}
            numberOfMonths={1}
            className={cn("p-3 pointer-events-auto")}
          />
        </PopoverContent>
      </Popover>
      {includeAll && (
        <ChipButton active={value.range === "all"} onClick={() => select("all")}>
          {t("qdf_all")}
        </ChipButton>
      )}
    </div>
  );
}

function ChipButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      size="sm"
      variant={active ? "default" : "outline"}
      onClick={onClick}
      className={cn(active && "bg-gold text-background hover:bg-gold/90")}
    >
      {children}
    </Button>
  );
}
