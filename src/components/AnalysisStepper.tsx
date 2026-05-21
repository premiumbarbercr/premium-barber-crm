import { Check } from "lucide-react";

export interface StepDef {
  id: number;
  label: string;
  helper: string;
}

interface AnalysisStepperProps {
  steps: StepDef[];
  current: number;
  completed: Set<number>;
  onStepClick?: (id: number) => void;
}

export function AnalysisStepper({ steps, current, completed, onStepClick }: AnalysisStepperProps) {
  const total = steps.length;
  const active = steps.find((s) => s.id === current);
  const progressPct = ((Math.max(current, 1) - 1) / Math.max(total - 1, 1)) * 100;

  return (
    <div className="mb-8 space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase tracking-[0.35em] text-gold/80 font-semibold">
            Experiencia IA
          </span>
          <h2 className="font-display text-2xl sm:text-3xl text-foreground mt-1 tracking-wide">
            {active?.label ?? "Análisis"}
          </h2>
          {active && (
            <p className="text-sm text-muted-foreground mt-1 max-w-xl">{active.helper}</p>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">Paso</div>
          <div className="font-display text-3xl text-gold leading-none">
            {current}<span className="text-muted-foreground/60 text-xl">/{total}</span>
          </div>
        </div>
      </div>

      {/* Cinematic progress rail */}
      <div className="relative">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] bg-border/60 rounded-full" />
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 h-[2px] bg-gradient-to-r from-gold/60 via-gold to-gold/80 rounded-full shadow-[0_0_12px_hsl(var(--gold))] transition-all duration-700"
          style={{ width: `${progressPct}%` }}
        />
        <ol className="relative flex items-center justify-between">
          {steps.map((s) => {
            const isDone = completed.has(s.id);
            const isActive = s.id === current;
            const reachable = isDone || isActive || s.id < current;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={!reachable || !onStepClick}
                  onClick={() => reachable && onStepClick?.(s.id)}
                  className="group flex flex-col items-center gap-2"
                  aria-current={isActive ? "step" : undefined}
                >
                  <span
                    className={[
                      "relative flex items-center justify-center rounded-full font-semibold transition-all duration-500",
                      isActive
                        ? "h-11 w-11 bg-gold text-background shadow-[0_0_24px_hsl(var(--gold))] scale-110"
                        : isDone
                        ? "h-9 w-9 bg-emerald-500 text-background shadow-[0_0_12px_hsl(160_70%_45%/0.6)]"
                        : "h-9 w-9 bg-card border border-border text-muted-foreground/70",
                    ].join(" ")}
                  >
                    {isActive && (
                      <span className="absolute inset-0 rounded-full border border-gold/40 animate-ping" />
                    )}
                    {isDone ? <Check className="h-4 w-4" /> : <span className="text-sm">{s.id}</span>}
                  </span>
                  <span
                    className={[
                      "hidden md:block text-[11px] uppercase tracking-wider whitespace-nowrap transition-colors",
                      isActive ? "text-gold font-semibold" : isDone ? "text-emerald-400/80" : "text-muted-foreground/60",
                    ].join(" ")}
                  >
                    {s.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
