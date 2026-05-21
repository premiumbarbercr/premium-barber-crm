import { useState } from "react";
import { format } from "date-fns";
import { CalendarIcon, AlertTriangle } from "lucide-react";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  type DateRange,
  type PeriodPreset,
  rangeFromPreset,
} from "@/lib/period";

interface Props {
  preset: PeriodPreset;
  onPresetChange: (p: PeriodPreset) => void;
  custom: DateRange | null;
  onCustomChange: (r: DateRange | null) => void;
  biWeeklyAnchor: string | null;
}

export function DateRangeFilter({
  preset,
  onPresetChange,
  custom,
  onCustomChange,
  biWeeklyAnchor,
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);

  const presets: { key: PeriodPreset; label: string }[] = [
    { key: "today", label: t("period_today") },
    { key: "week", label: t("period_week") },
    { key: "biweekly", label: t("period_biweekly") },
    { key: "custom", label: t("period_custom") },
  ];

  const range = rangeFromPreset(preset, biWeeklyAnchor, custom ?? undefined);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1 flex-wrap">
        {presets.map((p) => (
          <Button
            key={p.key}
            size="sm"
            variant={preset === p.key ? "default" : "outline"}
            className={cn(
              preset === p.key && "bg-gold text-background hover:bg-gold/90",
            )}
            onClick={() => onPresetChange(p.key)}
          >
            {p.label}
          </Button>
        ))}

        {preset === "custom" && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm">
                <CalendarIcon className="h-3.5 w-3.5 mr-2" />
                {custom
                  ? `${format(custom.from, "PP")} – ${format(custom.to, "PP")}`
                  : t("period_pickRange")}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="range"
                selected={
                  custom ? { from: custom.from, to: custom.to } : undefined
                }
                onSelect={(r) => {
                  if (r?.from && r?.to) {
                    onCustomChange({ from: r.from, to: r.to });
                  }
                }}
                numberOfMonths={1}
                className={cn("p-3 pointer-events-auto")}
              />
            </PopoverContent>
          </Popover>
        )}
      </div>

      {preset === "biweekly" && !biWeeklyAnchor && (
        <div className="flex items-start gap-2 p-3 rounded-md bg-warning/10 border border-warning/30 text-xs text-warning-foreground">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{t("period_biweeklyNotConfigured")}</span>
        </div>
      )}

      {range && (
        <p className="text-xs text-muted-foreground">
          {format(range.from, "PP")} – {format(range.to, "PP")}
        </p>
      )}
    </div>
  );
}
