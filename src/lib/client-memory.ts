// Shared types + helpers for the Client Memory System.
// Memory is stored as JSONB on clients.client_memory and personalizes
// future AI recommendations beyond per-visit consultation answers.

export type PreferredStyle =
  | "fade"
  | "buzz"
  | "crew"
  | "crop"
  | "classic"
  | "pompadour"
  | "slick_back"
  | "side_part"
  | "long";

export type PreferredLength = "short" | "medium" | "long";
export type MaintenancePref = "low" | "medium" | "high";
export type VolumePref = "low" | "neutral" | "high";
export type BeardPref = "clean" | "defined" | "full";
export type ChangeBehavior = "conservative" | "moderate" | "experimental";

// Counters track how many times we have detected the same value.
// We treat 2+ as "soft", 3+ as "reinforced" (overrides generic trends).
export interface MemoryCounters {
  style?: Partial<Record<PreferredStyle, number>>;
  length?: Partial<Record<PreferredLength, number>>;
  maintenance?: Partial<Record<MaintenancePref, number>>;
  volume?: Partial<Record<VolumePref, number>>;
  beard?: Partial<Record<BeardPref, number>>;
}

// Manual overrides set by admin/barber take priority over learned values.
export interface MemoryOverrides {
  preferred_style?: PreferredStyle | null;
  preferred_length?: PreferredLength | null;
  maintenance_preference?: MaintenancePref | null;
  volume_preference?: VolumePref | null;
  beard_preference?: BeardPref | null;
  change_behavior?: ChangeBehavior | null;
  disliked_styles?: string[] | null;
}

export interface ClientMemory {
  preferred_style: PreferredStyle | null;
  preferred_length: PreferredLength | null;
  maintenance_preference: MaintenancePref | null;
  volume_preference: VolumePref | null;
  beard_preference: BeardPref | null;
  change_behavior: ChangeBehavior;
  disliked_styles: string[];
  counters: MemoryCounters;
  manual_overrides: MemoryOverrides;
  total_analyses: number;
  updated_at: string;
}

export const EMPTY_MEMORY: ClientMemory = {
  preferred_style: null,
  preferred_length: null,
  maintenance_preference: null,
  volume_preference: null,
  beard_preference: null,
  change_behavior: "moderate",
  disliked_styles: [],
  counters: {},
  manual_overrides: {},
  total_analyses: 0,
  updated_at: new Date(0).toISOString(),
};

// Detect a coarse style family from free haircut text.
const STYLE_PATTERNS: Array<{ key: PreferredStyle; rx: RegExp }> = [
  { key: "buzz", rx: /\b(buzz|rapado|al ras)\b/i },
  { key: "crew", rx: /\b(crew cut|corte militar)\b/i },
  { key: "crop", rx: /\b(crop|caesar|french crop|texturizado corto)\b/i },
  { key: "fade", rx: /\b(fade|degradado|taper|skin fade|low fade|mid fade|high fade)\b/i },
  { key: "pompadour", rx: /\b(pompadour|quiff|copete|tup[eé])\b/i },
  { key: "slick_back", rx: /\b(slick[\s-]*back|peinado hacia atr[aá]s)\b/i },
  { key: "side_part", rx: /\b(side part|raya al lado)\b/i },
  { key: "long", rx: /\b(curtains|mullet|long hair|pelo largo|media melena|long layers)\b/i },
  { key: "classic", rx: /\b(classic|cl[aá]sico|business cut|gentleman)\b/i },
];

export function detectStyleKey(text: string | null | undefined): PreferredStyle | null {
  if (!text) return null;
  for (const p of STYLE_PATTERNS) if (p.rx.test(text)) return p.key;
  return null;
}

// Extract a beard preference from beard recommendation text.
export function detectBeardKey(text: string | null | undefined): BeardPref | null {
  if (!text) return null;
  if (/\b(clean shave|afeitado|rasurado completo|sin barba)\b/i.test(text)) return "clean";
  if (/\b(full beard|barba completa|barba poblada|barba larga)\b/i.test(text)) return "full";
  if (/\b(stubble|defined|sculpted|definida|recortada|short beard|barba corta|cheek line|neckline|l[ií]nea)\b/i.test(text))
    return "defined";
  return null;
}

function topKey<K extends string>(counts: Partial<Record<K, number>> | undefined, minCount = 2): K | null {
  if (!counts) return null;
  let best: K | null = null;
  let bestN = 0;
  for (const [k, n] of Object.entries(counts) as [K, number][]) {
    if (n >= minCount && n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

export interface AnalysisSignals {
  haircut_recommendation: string;
  beard_recommendation?: string | null;
  observed_length?: "short" | "medium" | "long" | null;
  consultation_maintenance?: MaintenancePref | null;
  consultation_length?: "maintain" | "shorter" | "longer" | null;
  consultation_intent?:
    | "fresh_change"
    | "refine_current"
    | "first_impression"
    | "low_effort"
    | null;
  returning_mode?: "keep" | "adjust" | "change" | null;
  volume_required?: boolean;
  hair_density?: "very_low" | "low" | "medium" | "high" | null;
  hairline?: "normal" | "mild_recession" | "strong_recession" | null;
}

// Apply a single new analysis to memory and return the updated copy.
export function updateMemoryFromAnalysis(
  prev: ClientMemory | null | undefined,
  signals: AnalysisSignals,
): ClientMemory {
  const m: ClientMemory = {
    ...EMPTY_MEMORY,
    ...(prev ?? {}),
    counters: { ...(prev?.counters ?? {}) },
    manual_overrides: { ...(prev?.manual_overrides ?? {}) },
    disliked_styles: [...(prev?.disliked_styles ?? [])],
  };

  const bump = <K extends string>(
    bag: Partial<Record<K, number>> | undefined,
    key: K | null,
  ): Partial<Record<K, number>> => {
    const next = { ...(bag ?? {}) } as Partial<Record<K, number>>;
    if (key) next[key] = (next[key] ?? 0) + 1;
    return next;
  };

  const styleKey = detectStyleKey(signals.haircut_recommendation);
  const beardKey = detectBeardKey(signals.beard_recommendation);
  const lengthKey: PreferredLength | null = signals.observed_length ?? null;
  const maintKey = signals.consultation_maintenance ?? null;
  const volumeKey: VolumePref | null = signals.volume_required
    ? "high"
    : signals.hair_density === "low" || signals.hair_density === "very_low" || signals.hairline !== "normal"
      ? "low"
      : "neutral";

  m.counters = {
    style: bump(m.counters.style, styleKey),
    length: bump(m.counters.length, lengthKey),
    maintenance: bump(m.counters.maintenance, maintKey),
    volume: bump(m.counters.volume, volumeKey),
    beard: bump(m.counters.beard, beardKey),
  };

  m.total_analyses = (m.total_analyses ?? 0) + 1;

  // Reinforced learned values (require at least 2 occurrences). Manual overrides win.
  m.preferred_style = m.manual_overrides.preferred_style ?? topKey(m.counters.style, 2);
  m.preferred_length = m.manual_overrides.preferred_length ?? topKey(m.counters.length, 2);
  m.maintenance_preference =
    m.manual_overrides.maintenance_preference ?? topKey(m.counters.maintenance, 2);
  m.volume_preference = m.manual_overrides.volume_preference ?? topKey(m.counters.volume, 2);
  m.beard_preference = m.manual_overrides.beard_preference ?? topKey(m.counters.beard, 2);

  // Change behavior derived from total recorded analyses + manual override.
  if (m.manual_overrides.change_behavior) {
    m.change_behavior = m.manual_overrides.change_behavior;
  } else if (signals.consultation_intent === "fresh_change" || signals.returning_mode === "change") {
    m.change_behavior =
      m.change_behavior === "experimental" ? "experimental" : "moderate";
  } else if (signals.consultation_intent === "refine_current" || signals.returning_mode === "keep") {
    m.change_behavior = "conservative";
  }

  if (m.manual_overrides.disliked_styles) {
    m.disliked_styles = m.manual_overrides.disliked_styles ?? [];
  }

  m.updated_at = new Date().toISOString();
  return m;
}

// Apply manual overrides from admin/barber UI. Overrides immediately become
// the active value while learned counters keep accumulating in the background.
export function applyManualOverrides(
  prev: ClientMemory | null | undefined,
  overrides: MemoryOverrides,
): ClientMemory {
  const base: ClientMemory = { ...EMPTY_MEMORY, ...(prev ?? {}) };
  const merged: MemoryOverrides = { ...(base.manual_overrides ?? {}), ...overrides };

  return {
    ...base,
    manual_overrides: merged,
    preferred_style: merged.preferred_style ?? topKey(base.counters?.style, 2),
    preferred_length: merged.preferred_length ?? topKey(base.counters?.length, 2),
    maintenance_preference:
      merged.maintenance_preference ?? topKey(base.counters?.maintenance, 2),
    volume_preference: merged.volume_preference ?? topKey(base.counters?.volume, 2),
    beard_preference: merged.beard_preference ?? topKey(base.counters?.beard, 2),
    change_behavior: merged.change_behavior ?? base.change_behavior ?? "moderate",
    disliked_styles: merged.disliked_styles ?? base.disliked_styles ?? [],
    updated_at: new Date().toISOString(),
  };
}

// Build the AI prompt block. Returns "" when memory is empty or when the
// client is explicitly going for a fresh change (relax memory influence).
export function buildMemoryPromptBlock(
  memory: ClientMemory | null | undefined,
  ctx: { language: "es" | "en"; relax: boolean },
): string {
  if (!memory) return "";
  const hasAny =
    memory.preferred_style ||
    memory.preferred_length ||
    memory.maintenance_preference ||
    memory.volume_preference ||
    memory.beard_preference ||
    (memory.disliked_styles?.length ?? 0) > 0;
  if (!hasAny) return "";

  const traits: string[] = [];
  if (memory.maintenance_preference === "low") {
    traits.push(ctx.language === "es" ? "prefiere estilos de bajo mantenimiento" : "prefers low-maintenance styles");
  } else if (memory.maintenance_preference === "high") {
    traits.push(ctx.language === "es" ? "le gusta peinarse con varios productos" : "enjoys higher-effort styling");
  }
  if (memory.volume_preference === "low") {
    traits.push(ctx.language === "es" ? "evita volumen arriba" : "avoids volume on top");
  } else if (memory.volume_preference === "high") {
    traits.push(ctx.language === "es" ? "le gusta el volumen arriba" : "likes volume on top");
  }
  if (memory.preferred_length === "short") {
    traits.push(ctx.language === "es" ? "mantiene cortes cortos" : "keeps short hair");
  } else if (memory.preferred_length === "long") {
    traits.push(ctx.language === "es" ? "prefiere mantener largo" : "prefers longer length");
  }
  if (memory.preferred_style) {
    traits.push(
      ctx.language === "es"
        ? `tiende al estilo ${memory.preferred_style}`
        : `tends toward ${memory.preferred_style} styles`,
    );
  }
  if (memory.beard_preference === "clean") {
    traits.push(ctx.language === "es" ? "barba afeitada o muy corta" : "clean-shaven or very short beard");
  } else if (memory.beard_preference === "full") {
    traits.push(ctx.language === "es" ? "barba completa" : "full beard");
  } else if (memory.beard_preference === "defined") {
    traits.push(ctx.language === "es" ? "barba definida y recortada" : "defined trimmed beard");
  }
  const disliked = (memory.disliked_styles ?? []).filter(Boolean);

  const summary =
    ctx.language === "es"
      ? `El cliente ${traits.join(", ")}.`
      : `The client ${traits.join(", ")}.`;

  const dislikedLine = disliked.length
    ? ctx.language === "es"
      ? `\n- Evita expresamente: ${disliked.join(", ")}.`
      : `\n- Explicitly avoids: ${disliked.join(", ")}.`
    : "";

  if (ctx.relax) {
    return `\n\nCLIENT MEMORY (this client asked for a fresh change — RELAX memory influence; you may diverge from these preferences if the new direction is clearly different and still realistic, but never reintroduce traits explicitly disliked):\n- ${summary}${dislikedLine}`;
  }

  return `\n\nCLIENT MEMORY (HIGHEST-PRIORITY personalization — overrides generic trends; only realism rules outrank this):\n- ${summary}${dislikedLine}\n- Behavior: ${memory.change_behavior}.\n- Adapt the recommendation to these preferences. In "reasoning", briefly mention which memory traits shaped the choice.`;
}

// Validate + sanitize a manual override payload from the UI.
const STYLE_VALUES: PreferredStyle[] = [
  "fade", "buzz", "crew", "crop", "classic", "pompadour", "slick_back", "side_part", "long",
];
const LENGTH_VALUES: PreferredLength[] = ["short", "medium", "long"];
const MAINT_VALUES: MaintenancePref[] = ["low", "medium", "high"];
const VOLUME_VALUES: VolumePref[] = ["low", "neutral", "high"];
const BEARD_VALUES: BeardPref[] = ["clean", "defined", "full"];
const BEHAVIOR_VALUES: ChangeBehavior[] = ["conservative", "moderate", "experimental"];

function pick<T extends string>(allowed: T[], v: unknown): T | null {
  if (v === null) return null;
  return typeof v === "string" && (allowed as string[]).includes(v) ? (v as T) : null;
}

export function sanitizeOverridesInput(raw: unknown): MemoryOverrides {
  const o = (raw ?? {}) as Record<string, unknown>;
  const disliked = Array.isArray(o.disliked_styles)
    ? (o.disliked_styles as unknown[])
        .filter((x): x is string => typeof x === "string")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20)
        .map((s) => s.slice(0, 60))
    : null;
  return {
    preferred_style: pick(STYLE_VALUES, o.preferred_style),
    preferred_length: pick(LENGTH_VALUES, o.preferred_length),
    maintenance_preference: pick(MAINT_VALUES, o.maintenance_preference),
    volume_preference: pick(VOLUME_VALUES, o.volume_preference),
    beard_preference: pick(BEARD_VALUES, o.beard_preference),
    change_behavior: pick(BEHAVIOR_VALUES, o.change_behavior),
    disliked_styles: disliked,
  };
}
