import { Card } from "@/components/ui/card";
import { useT } from "@/lib/i18n";
import { ArrowRight, Camera, Scissors, Target, Clock } from "lucide-react";

export interface EvolutionStep {
  title: string;
  description: string;
}

export interface EvolutionPlanData {
  current: EvolutionStep;
  next_visit: EvolutionStep;
  ideal: EvolutionStep | null;
  timeline_note: string | null;
}

interface Props {
  plan: EvolutionPlanData | null;
  /** When the consultation style intent was "refine_current" (or returning mode "adjust"),
   * we only show steps 1 + 2. Otherwise show the full 3 steps when ideal is provided. */
  refineOnly?: boolean;
  variant?: "staff" | "client";
}

export function StyleEvolutionPlan({ plan, refineOnly = false, variant = "staff" }: Props) {
  const t = useT();
  if (!plan) return null;

  const showIdeal = !refineOnly && !!plan.ideal;
  const isClient = variant === "client";

  const steps: Array<{
    eyebrow: string;
    icon: React.ReactNode;
    step: EvolutionStep;
    accent: boolean;
    final?: boolean;
  }> = [
    {
      eyebrow: t("rec_evolutionStep1"),
      icon: <Camera className="h-4 w-4" />,
      step: plan.current,
      accent: false,
    },
    {
      eyebrow: t("rec_evolutionStep2"),
      icon: <Scissors className="h-4 w-4" />,
      step: plan.next_visit,
      accent: true,
    },
  ];
  if (showIdeal && plan.ideal) {
    steps.push({
      eyebrow: t("rec_evolutionStep3"),
      icon: <Target className="h-4 w-4" />,
      step: plan.ideal,
      accent: false,
      final: true,
    });
  }

  return (
    <Card
      className={
        isClient
          ? "p-8 bg-card border-border"
          : "p-6 bg-card border-border lg:col-span-3"
      }
    >
      <div className={isClient ? "text-center mb-8" : "mb-5"}>
        <div className="text-[11px] uppercase tracking-[0.25em] text-gold mb-1 inline-flex items-center gap-2 justify-center">
          <Target className="h-3.5 w-3.5" />
          {t("rec_evolutionTitle")}
        </div>
        <p
          className={
            isClient
              ? "text-base text-muted-foreground italic mt-2"
              : "text-sm text-muted-foreground italic"
          }
        >
          {t("rec_evolutionSubtitle")}
        </p>
      </div>

      <div className="grid md:grid-cols-3 gap-4 md:gap-3 items-stretch">
        {steps.map((s, idx) => (
          <div key={idx} className="flex md:contents">
            <div
              className={
                "flex-1 rounded-xl p-5 border " +
                (s.accent
                  ? "border-gold/50 bg-gold/5"
                  : s.final
                    ? "border-emerald-500/30 bg-emerald-500/5"
                    : "border-border bg-background/40")
              }
            >
              <div
                className={
                  "text-[10px] uppercase tracking-[0.2em] mb-2 inline-flex items-center gap-1.5 " +
                  (s.accent
                    ? "text-gold"
                    : s.final
                      ? "text-emerald-400"
                      : "text-muted-foreground")
                }
              >
                {s.icon}
                {s.eyebrow}
              </div>
              <h4 className="font-display text-lg text-foreground leading-snug mb-2">
                {s.step.title}
              </h4>
              <p className="text-sm text-foreground/85 leading-relaxed">
                {s.step.description}
              </p>
            </div>
            {idx < steps.length - 1 && (
              <div className="hidden md:flex items-center justify-center px-1 text-gold/60">
                <ArrowRight className="h-5 w-5" />
              </div>
            )}
          </div>
        ))}
      </div>

      {plan.timeline_note && (
        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Clock className="h-3.5 w-3.5 text-gold" />
          <span className="italic">{plan.timeline_note}</span>
        </div>
      )}
    </Card>
  );
}

/** Extract the evolution plan from an ai_recommendations.raw_response payload. */
export function extractEvolutionPlan(raw: unknown): EvolutionPlanData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const parsed =
    obj.parsed && typeof obj.parsed === "object" ? (obj.parsed as Record<string, unknown>) : obj;
  const plan = parsed.evolution_plan;
  if (!plan || typeof plan !== "object") return null;
  const p = plan as Record<string, unknown>;
  const stepOf = (v: unknown): EvolutionStep | null => {
    if (!v || typeof v !== "object") return null;
    const s = v as Record<string, unknown>;
    if (typeof s.title === "string" && typeof s.description === "string") {
      return { title: s.title, description: s.description };
    }
    return null;
  };
  const current = stepOf(p.current);
  const next_visit = stepOf(p.next_visit);
  if (!current || !next_visit) return null;
  return {
    current,
    next_visit,
    ideal: stepOf(p.ideal),
    timeline_note: typeof p.timeline_note === "string" ? p.timeline_note : null,
  };
}

/** Determine whether the original consultation was "refine current" (only steps 1+2). */
export function isRefineOnlyFromRaw(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  if (obj.returning_mode === "adjust") return true;
  // The consultation answers are not stored on raw_response today; the customer profile
  // holds them in clients.consultation_summary. The recommendations page does not load
  // that here, so we fall back to "show full plan" unless returning mode is adjust.
  return false;
}
