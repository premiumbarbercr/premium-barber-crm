import { useEffect, useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT, useI18n } from "@/lib/i18n";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Sparkles,
  Scissors,
  Calendar,
  Clock,
  MessageSquare,
  Wand2,
} from "lucide-react";

export type StyleIntent = "fresh_change" | "refine_current" | "first_impression" | "low_effort";
export type Context = "daily" | "work" | "event" | "casual";
export type Maintenance = "low" | "medium" | "high";
export type Direction = "have_in_mind" | "full_recommendation";
export type LengthChange = "maintain" | "shorter" | "longer";
export type ColorIntent = "none" | "natural" | "modern" | "bold";

export interface ConsultationAnswers {
  styleIntent: StyleIntent;
  styleIntentDetail?: string;
  context: Context;
  maintenance: Maintenance;
  direction: Direction;
  directionDetail?: string;
  lengthChange: LengthChange;
  colorIntent: ColorIntent;
}

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  clientName?: string;
  onComplete: (answers: ConsultationAnswers) => void;
}

const TOTAL_STEPS = 6;

export function ConsultationFlow({ open, onOpenChange, clientName, onComplete }: Props) {
  const t = useT();
  const { lang } = useI18n();
  const [step, setStep] = useState(1);
  const [transitioning, setTransitioning] = useState(false);
  const [styleIntent, setStyleIntent] = useState<StyleIntent | null>(null);
  const [styleIntentDetail, setStyleIntentDetail] = useState("");
  const [context, setContext] = useState<Context | null>(null);
  const [maintenance, setMaintenance] = useState<Maintenance | null>(null);
  const [direction, setDirection] = useState<Direction | null>(null);
  const [directionDetail, setDirectionDetail] = useState("");
  const [lengthChange, setLengthChange] = useState<LengthChange | null>(null);
  const [colorIntent, setColorIntent] = useState<ColorIntent | null>(null);

  const reset = () => {
    setStep(1);
    setStyleIntent(null);
    setStyleIntentDetail("");
    setContext(null);
    setMaintenance(null);
    setDirection(null);
    setDirectionDetail("");
    setLengthChange(null);
    setColorIntent(null);
  };

  const handleClose = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const goTo = (next: number) => {
    if (next === step) return;
    setTransitioning(true);
    setTimeout(() => {
      setStep(next);
      setTransitioning(false);
    }, 180);
  };

  const canAdvance =
    step === 1 ||
    (step === 2 && !!styleIntent) ||
    (step === 3 && !!context) ||
    (step === 4 && !!maintenance) ||
    (step === 5 && !!direction) ||
    (step === 6 && !!lengthChange && !!colorIntent);

  const finish = () => {
    if (!styleIntent || !context || !maintenance || !direction || !lengthChange || !colorIntent) return;
    onComplete({
      styleIntent,
      styleIntentDetail: styleIntentDetail.trim() || undefined,
      context,
      maintenance,
      direction,
      directionDetail: directionDetail.trim() || undefined,
      lengthChange,
      colorIntent,
    });
    reset();
    onOpenChange(false);
  };

  const stepTitles: Record<number, string> = {
    1: t("consult_s1_title"),
    2: t("consult_s2_title"),
    3: t("consult_s3_title"),
    4: t("consult_s4_title"),
    5: t("consult_s5_title"),
    6: t("consult_s6_title"),
  };

  const stepEyebrow = (n: number) =>
    lang === "es"
      ? ["Bienvenida", "Intención", "Contexto", "Ritual", "Dirección", "Estética"][n - 1]
      : ["Welcome", "Intent", "Context", "Ritual", "Direction", "Aesthetic"][n - 1];

  const lengthOptions: { value: LengthChange; label: string; desc: string }[] = [
    { value: "maintain", label: t("consult_len_maintain"), desc: t("consult_len_maintain_desc") },
    { value: "shorter", label: t("consult_len_shorter"), desc: t("consult_len_shorter_desc") },
    { value: "longer", label: t("consult_len_longer"), desc: t("consult_len_longer_desc") },
  ];

  const colorOptions: { value: ColorIntent; label: string; desc: string }[] = [
    { value: "none", label: t("consult_color_none"), desc: t("consult_color_none_desc") },
    { value: "natural", label: t("consult_color_natural"), desc: t("consult_color_natural_desc") },
    { value: "modern", label: t("consult_color_modern"), desc: t("consult_color_modern_desc") },
    { value: "bold", label: t("consult_color_bold"), desc: t("consult_color_bold_desc") },
  ];

  const intentOptions: { value: StyleIntent; label: string; desc: string; icon: typeof Sparkles }[] = [
    { value: "fresh_change", label: t("consult_intent_fresh"), desc: t("consult_intent_fresh_desc"), icon: Sparkles },
    { value: "refine_current", label: t("consult_intent_refine"), desc: t("consult_intent_refine_desc"), icon: Scissors },
    { value: "first_impression", label: t("consult_intent_impression"), desc: t("consult_intent_impression_desc"), icon: Wand2 },
    { value: "low_effort", label: t("consult_intent_low_effort"), desc: t("consult_intent_low_effort_desc"), icon: Clock },
  ];

  const contextOptions: { value: Context; label: string; desc: string; icon: typeof Calendar }[] = [
    { value: "daily", label: t("consult_ctx_daily"), desc: t("consult_ctx_daily_desc"), icon: Calendar },
    { value: "work", label: t("consult_ctx_work"), desc: t("consult_ctx_work_desc"), icon: Calendar },
    { value: "event", label: t("consult_ctx_event"), desc: t("consult_ctx_event_desc"), icon: Sparkles },
    { value: "casual", label: t("consult_ctx_casual"), desc: t("consult_ctx_casual_desc"), icon: Calendar },
  ];

  const maintOptions: { value: Maintenance; label: string; desc: string }[] = [
    { value: "low", label: t("consult_maint_low"), desc: t("consult_maint_low_desc") },
    { value: "medium", label: t("consult_maint_medium"), desc: t("consult_maint_medium_desc") },
    { value: "high", label: t("consult_maint_high"), desc: t("consult_maint_high_desc") },
  ];

  // Reset transition flag when step changes externally
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => setTransitioning(false), 200);
    return () => clearTimeout(id);
  }, [open, step]);

  const welcomeLine =
    clientName
      ? lang === "es"
        ? `Bienvenido, ${clientName}.`
        : `Welcome, ${clientName}.`
      : lang === "es"
      ? "Bienvenido."
      : "Welcome.";

  const welcomeSub =
    lang === "es"
      ? "Tu próxima imagen empieza con una conversación. Tomémonos un momento."
      : "Your next look begins with a conversation. Let's take a moment.";

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className="max-w-3xl w-[95vw] sm:w-full p-0 overflow-hidden border-gold/20 bg-gradient-to-b from-background via-background to-background/95"
        style={{ maxHeight: "92vh" }}
      >
        {/* Ambient cinematic background */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-40 -left-40 h-[28rem] w-[28rem] rounded-full bg-gold/10 blur-3xl animate-pulse" />
          <div
            className="absolute -bottom-40 -right-40 h-[28rem] w-[28rem] rounded-full bg-gold/[0.07] blur-3xl animate-pulse"
            style={{ animationDelay: "1.4s" }}
          />
          <div
            className="absolute inset-0 opacity-[0.04] mix-blend-overlay"
            style={{
              backgroundImage:
                "linear-gradient(hsl(var(--gold)/0.6) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--gold)/0.6) 1px, transparent 1px)",
              backgroundSize: "44px 44px",
            }}
          />
        </div>

        <div className="relative flex flex-col max-h-[92vh]">
          {/* Header */}
          <div className="px-6 sm:px-10 pt-8 sm:pt-10 pb-4">
            <div className="flex items-center justify-between mb-5">
              <span className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.4em] text-gold/90 font-semibold">
                <span className="h-px w-6 bg-gold/60" />
                {t("consult_eyebrow")}
              </span>
              <span className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                {String(step).padStart(2, "0")}
                <span className="text-muted-foreground/40"> · {String(TOTAL_STEPS).padStart(2, "0")}</span>
              </span>
            </div>

            {/* Cinematic stepper */}
            <div className="relative mb-6">
              <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-border/60" />
              <div
                className="absolute left-0 top-1/2 -translate-y-1/2 h-[1px] bg-gradient-to-r from-gold/40 via-gold to-gold/60 shadow-[0_0_10px_hsl(var(--gold))] transition-all duration-700"
                style={{ width: `${((step - 1) / (TOTAL_STEPS - 1)) * 100}%` }}
              />
              <ol className="relative flex items-center justify-between">
                {Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1).map((n) => {
                  const done = n < step;
                  const active = n === step;
                  return (
                    <li key={n}>
                      <div
                        className={[
                          "relative flex items-center justify-center rounded-full transition-all duration-500",
                          active
                            ? "h-8 w-8 bg-gold text-background shadow-[0_0_22px_hsl(var(--gold))] scale-110"
                            : done
                            ? "h-6 w-6 bg-gold/80 text-background"
                            : "h-6 w-6 bg-card border border-border text-muted-foreground/60",
                        ].join(" ")}
                      >
                        {active && (
                          <span className="absolute inset-0 rounded-full border border-gold/40 animate-ping" />
                        )}
                        {done ? <Check className="h-3 w-3" /> : <span className="text-[10px] font-semibold">{n}</span>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div>
              <p className="text-[10px] uppercase tracking-[0.45em] text-gold/70 mb-2">
                {stepEyebrow(step)}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl text-foreground tracking-wide leading-tight">
                {step === 1 ? welcomeLine : stepTitles[step]}
              </h2>
              {step === 1 && (
                <p className="mt-3 text-base text-muted-foreground max-w-xl leading-relaxed">
                  {welcomeSub}
                </p>
              )}
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-6 sm:px-10 pb-4">
            <div
              className={[
                "transition-all duration-300",
                transitioning ? "opacity-0 translate-y-2" : "opacity-100 translate-y-0",
              ].join(" ")}
            >
              {step === 1 && (
                <div className="space-y-6 py-2">
                  <p className="text-[15px] leading-relaxed text-muted-foreground max-w-2xl">
                    {t("consult_s1_p1")}
                  </p>
                  <p className="text-[15px] leading-relaxed text-muted-foreground max-w-2xl">
                    {t("consult_s1_p2")}
                  </p>
                  <ul className="space-y-3 pt-2">
                    {[t("consult_s1_li1"), t("consult_s1_li2"), t("consult_s1_li3")].map((item, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-3 text-[15px] text-foreground/90"
                        style={{ animation: `consultFade 0.5s ease-out ${i * 0.1}s both` }}
                      >
                        <span className="mt-1 flex h-5 w-5 items-center justify-center rounded-full bg-gold/15 border border-gold/40">
                          <Check className="h-3 w-3 text-gold" />
                        </span>
                        <span className="leading-relaxed">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <p className="text-base text-muted-foreground max-w-xl">{t("consult_s2_desc")}</p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {intentOptions.map((opt, i) => (
                      <PremiumCard
                        key={opt.value}
                        active={styleIntent === opt.value}
                        onClick={() => setStyleIntent(opt.value)}
                        icon={opt.icon}
                        label={opt.label}
                        desc={opt.desc}
                        delay={i}
                      />
                    ))}
                  </div>
                  <Textarea
                    value={styleIntentDetail}
                    onChange={(e) => setStyleIntentDetail(e.target.value)}
                    placeholder={t("consult_s2_placeholder")}
                    className="min-h-[80px] text-sm bg-card/40 border-border/60 focus-visible:ring-gold/40"
                    maxLength={300}
                  />
                </div>
              )}

              {step === 3 && (
                <div className="space-y-5">
                  <p className="text-base text-muted-foreground max-w-xl">{t("consult_s3_desc")}</p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {contextOptions.map((opt, i) => (
                      <PremiumCard
                        key={opt.value}
                        active={context === opt.value}
                        onClick={() => setContext(opt.value)}
                        icon={opt.icon}
                        label={opt.label}
                        desc={opt.desc}
                        delay={i}
                      />
                    ))}
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="space-y-5">
                  <p className="text-base text-muted-foreground max-w-xl">{t("consult_s4_desc")}</p>
                  <div className="space-y-3">
                    {maintOptions.map((opt, i) => (
                      <PremiumCard
                        key={opt.value}
                        active={maintenance === opt.value}
                        onClick={() => setMaintenance(opt.value)}
                        label={opt.label}
                        desc={opt.desc}
                        delay={i}
                        wide
                      />
                    ))}
                  </div>
                </div>
              )}

              {step === 5 && (
                <div className="space-y-5">
                  <p className="text-base text-muted-foreground max-w-xl">{t("consult_s5_desc")}</p>
                  <div className="space-y-3">
                    {(
                      [
                        { value: "have_in_mind" as const, label: t("consult_dir_have"), desc: t("consult_dir_have_desc") },
                        { value: "full_recommendation" as const, label: t("consult_dir_full"), desc: t("consult_dir_full_desc") },
                      ]
                    ).map((opt, i) => (
                      <PremiumCard
                        key={opt.value}
                        active={direction === opt.value}
                        onClick={() => setDirection(opt.value)}
                        icon={MessageSquare}
                        label={opt.label}
                        desc={opt.desc}
                        delay={i}
                        wide
                      />
                    ))}
                  </div>
                  {direction === "have_in_mind" && (
                    <Textarea
                      value={directionDetail}
                      onChange={(e) => setDirectionDetail(e.target.value)}
                      placeholder={t("consult_s5_placeholder")}
                      className="min-h-[90px] text-sm bg-card/40 border-border/60 focus-visible:ring-gold/40 animate-in fade-in slide-in-from-top-2 duration-300"
                      maxLength={300}
                    />
                  )}
                </div>
              )}

              {step === 6 && (
                <div className="space-y-8">
                  <div className="space-y-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.35em] text-gold/70 mb-1.5">
                        {lang === "es" ? "Longitud" : "Length"}
                      </p>
                      <p className="font-display text-xl text-foreground">{t("consult_s6_length_q")}</p>
                      <p className="text-sm text-muted-foreground mt-1">{t("consult_s6_length_desc")}</p>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-3">
                      {lengthOptions.map((opt, i) => (
                        <PremiumCard
                          key={opt.value}
                          active={lengthChange === opt.value}
                          onClick={() => setLengthChange(opt.value)}
                          label={opt.label}
                          desc={opt.desc}
                          delay={i}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.35em] text-gold/70 mb-1.5">
                        {lang === "es" ? "Color" : "Color"}
                      </p>
                      <p className="font-display text-xl text-foreground">{t("consult_s6_color_q")}</p>
                      <p className="text-sm text-muted-foreground mt-1">{t("consult_s6_color_desc")}</p>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {colorOptions.map((opt, i) => (
                        <PremiumCard
                          key={opt.value}
                          active={colorIntent === opt.value}
                          onClick={() => setColorIntent(opt.value)}
                          label={opt.label}
                          desc={opt.desc}
                          delay={i}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 sm:px-10 py-5 border-t border-border/40 bg-background/60 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="ghost"
                disabled={step === 1}
                onClick={() => goTo(Math.max(1, step - 1))}
                className="text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4 mr-1.5" /> {t("consult_back")}
              </Button>

              {step < TOTAL_STEPS ? (
                <Button
                  disabled={!canAdvance}
                  onClick={() => goTo(Math.min(TOTAL_STEPS, step + 1))}
                  className="bg-gradient-to-r from-gold to-gold/80 text-background hover:shadow-[0_0_24px_hsl(var(--gold)/0.5)] transition-all duration-300 px-6"
                >
                  {step === 1 ? t("consult_start") : t("consult_next")}
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              ) : (
                <Button
                  disabled={!canAdvance}
                  onClick={finish}
                  className="bg-gradient-to-r from-gold to-gold/80 text-background hover:shadow-[0_0_30px_hsl(var(--gold)/0.6)] transition-all duration-300 px-6"
                >
                  <Sparkles className="h-4 w-4 mr-1.5" /> {t("consult_finish")}
                </Button>
              )}
            </div>
          </div>
        </div>

        <style>{`
          @keyframes consultFade {
            from { opacity: 0; transform: translateY(8px); }
            to { opacity: 1; transform: translateY(0); }
          }
        `}</style>
      </DialogContent>
    </Dialog>
  );
}

function PremiumCard({
  active,
  onClick,
  icon: Icon,
  label,
  desc,
  delay = 0,
  wide = false,
}: {
  active: boolean;
  onClick: () => void;
  icon?: typeof Sparkles;
  label: string;
  desc: string;
  delay?: number;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ animation: `consultFade 0.4s ease-out ${delay * 0.06}s both` }}
      className={[
        "group relative text-left rounded-xl border transition-all duration-300 overflow-hidden",
        wide ? "p-5" : "p-5",
        active
          ? "border-gold bg-gradient-to-br from-gold/15 via-gold/5 to-transparent shadow-[0_0_30px_-8px_hsl(var(--gold)/0.5)] -translate-y-0.5"
          : "border-border/60 bg-card/30 hover:border-gold/40 hover:bg-card/60 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)]",
      ].join(" ")}
    >
      {active && (
        <span className="absolute top-3 right-3 flex h-5 w-5 items-center justify-center rounded-full bg-gold text-background shadow-[0_0_12px_hsl(var(--gold))]">
          <Check className="h-3 w-3" />
        </span>
      )}
      <div className="flex items-start gap-3 pr-6">
        {Icon && (
          <span
            className={[
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-all duration-300",
              active
                ? "border-gold/60 bg-gold/15 text-gold shadow-[0_0_16px_-4px_hsl(var(--gold)/0.6)]"
                : "border-border/60 bg-background/40 text-muted-foreground group-hover:text-gold group-hover:border-gold/40",
            ].join(" ")}
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="flex-1 min-w-0">
          <div
            className={[
              "font-display text-base sm:text-lg tracking-wide transition-colors leading-tight",
              active ? "text-gold" : "text-foreground",
            ].join(" ")}
          >
            {label}
          </div>
          <div className="text-xs sm:text-[13px] text-muted-foreground mt-1.5 leading-relaxed">{desc}</div>
        </div>
      </div>
    </button>
  );
}
