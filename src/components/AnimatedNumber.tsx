import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Re-mounts the value with a soft "flip" animation whenever it changes.
 * Use for live totals (price, count, totals) so the change is visible
 * without being distracting.
 */
export function AnimatedNumber({
  value,
  format,
  className,
}: {
  value: number | string;
  format?: (v: number | string) => string;
  className?: string;
}) {
  const [animKey, setAnimKey] = useState(0);
  const prev = useRef(value);

  useEffect(() => {
    if (prev.current !== value) {
      prev.current = value;
      setAnimKey((k) => k + 1);
    }
  }, [value]);

  const display = format ? format(value) : String(value);
  return (
    <span
      key={animKey}
      className={cn("inline-block tabular-nums animate-number-flip", className)}
    >
      {display}
    </span>
  );
}
