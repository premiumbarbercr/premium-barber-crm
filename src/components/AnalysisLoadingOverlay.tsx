import { useEffect, useState } from "react";
import { Sparkles, ScanFace, Activity, Layers, Wand2 } from "lucide-react";

interface Phase {
  icon: React.ElementType;
  title: string;
  hint: string;
}

const PHASES_ES: Phase[] = [
  { icon: ScanFace, title: "Analizando rostro…", hint: "Detectando geometría facial y proporciones" },
  { icon: Activity, title: "Detectando densidad…", hint: "Evaluando cabello, línea capilar y textura" },
  { icon: Layers, title: "Comparando estilos…", hint: "Cruzando con biblioteca premium de referencias" },
  { icon: Wand2, title: "Componiendo recomendación…", hint: "Refinando un look hecho a tu medida" },
];

const PHASES_EN: Phase[] = [
  { icon: ScanFace, title: "Analyzing face…", hint: "Detecting facial geometry & proportions" },
  { icon: Activity, title: "Detecting density…", hint: "Evaluating hair, hairline & texture" },
  { icon: Layers, title: "Comparing styles…", hint: "Matching against premium reference library" },
  { icon: Wand2, title: "Composing recommendation…", hint: "Crafting a look tailored to you" },
];

export function AnalysisLoadingOverlay({
  open,
  preview,
  lang = "es",
}: {
  open: boolean;
  preview?: string | null;
  lang?: "es" | "en";
}) {
  const phases = lang === "en" ? PHASES_EN : PHASES_ES;
  const [phaseIdx, setPhaseIdx] = useState(0);

  useEffect(() => {
    if (!open) {
      setPhaseIdx(0);
      return;
    }
    const id = setInterval(() => {
      setPhaseIdx((i) => Math.min(i + 1, phases.length - 1));
    }, 2400);
    return () => clearInterval(id);
  }, [open, phases.length]);

  if (!open) return null;
  const Active = phases[phaseIdx];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 backdrop-blur-xl animate-in fade-in duration-300">
      {/* Ambient gradient orbs */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-32 h-96 w-96 rounded-full bg-gold/20 blur-3xl animate-pulse" />
        <div
          className="absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-gold/10 blur-3xl animate-pulse"
          style={{ animationDelay: "1s" }}
        />
      </div>

      <div className="relative w-full max-w-md px-6">
        {/* Photo with scanning beam */}
        {preview && (
          <div className="relative mx-auto mb-8 h-56 w-44 overflow-hidden rounded-2xl border border-gold/40 shadow-[0_0_60px_-10px_hsl(var(--gold)/0.6)]">
            <img src={preview} alt="" className="h-full w-full object-cover" />
            {/* Scan line */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-transparent via-gold to-transparent shadow-[0_0_20px_hsl(var(--gold))] scan-beam" />
            {/* Grid overlay */}
            <div
              className="pointer-events-none absolute inset-0 opacity-40 mix-blend-overlay"
              style={{
                backgroundImage:
                  "linear-gradient(hsl(var(--gold)/0.3) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--gold)/0.3) 1px, transparent 1px)",
                backgroundSize: "20px 20px",
              }}
            />
            {/* Corner brackets */}
            {[
              "top-2 left-2 border-t-2 border-l-2",
              "top-2 right-2 border-t-2 border-r-2",
              "bottom-2 left-2 border-b-2 border-l-2",
              "bottom-2 right-2 border-b-2 border-r-2",
            ].map((c) => (
              <div key={c} className={`absolute h-4 w-4 border-gold ${c}`} />
            ))}
          </div>
        )}

        {/* Active phase */}
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-gold/40 bg-gold/10 text-gold shadow-[0_0_30px_-5px_hsl(var(--gold)/0.7)]">
            <Active.icon className="h-7 w-7 animate-pulse" />
          </div>
          <h2 className="font-display text-2xl text-foreground tracking-wide">
            {Active.title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{Active.hint}</p>
        </div>

        {/* Phase progress dots */}
        <div className="mt-8 flex items-center justify-center gap-2">
          {phases.map((p, i) => {
            const done = i < phaseIdx;
            const active = i === phaseIdx;
            return (
              <div key={i} className="flex items-center gap-2">
                <div
                  className={[
                    "h-2 rounded-full transition-all duration-500",
                    active
                      ? "w-10 bg-gold shadow-[0_0_12px_hsl(var(--gold))]"
                      : done
                      ? "w-2 bg-gold/70"
                      : "w-2 bg-muted",
                  ].join(" ")}
                />
              </div>
            );
          })}
        </div>

        <p className="mt-6 text-center text-[11px] uppercase tracking-[0.3em] text-muted-foreground/70 flex items-center justify-center gap-2">
          <Sparkles className="h-3 w-3 text-gold" /> Premium AI Engine
        </p>
      </div>

      <style>{`
        @keyframes scanBeam {
          0% { transform: translateY(0); opacity: 0; }
          10% { opacity: 1; }
          90% { opacity: 1; }
          100% { transform: translateY(220px); opacity: 0; }
        }
        .scan-beam { animation: scanBeam 2.2s ease-in-out infinite; }
      `}</style>
    </div>
  );
}
