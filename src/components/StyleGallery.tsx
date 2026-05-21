import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { X, ImageOff, Loader2 } from "lucide-react";

/**
 * StyleGallery
 *
 * Tag-based hairstyle reference gallery, backed by the `style_references`
 * table and the public `style-references` storage bucket.
 *
 * 1. Pick a category from the AI haircut text (fade, crop, long, etc.).
 * 2. Query the curated library matching the client's profile
 *    (hair_length, hair_texture, color_tone) ranked by best fit.
 * 3. If fewer than `MIN_MATCHES` curated images exist, request the server
 *    to generate one with Gemini and cache it back into the library.
 */

const MIN_MATCHES = 4;
const MIN_REALISTIC_FALLBACK = 1; // when realistic matches are scarce, show as few as 1
const MAX_REALISTIC_FALLBACK = 2; // ...up to 2, prioritizing accuracy over variety
const MAX_INSPIRATION = 3; // inspiration section is intentionally limited (2-3)
// Diversity: rotate among the top-K candidates instead of always picking the same first N.
const REALISTIC_TOP_K = 10;
const INSPIRATION_TOP_K = 8;
const IS_DEV = import.meta.env.DEV;

// Deterministic hash → seeded shuffle so each recommendation gets a stable but varied selection.
function hashSeed(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  return h >>> 0;
}
function seededShuffle<T>(arr: T[], seed: number): T[] {
  const a = arr.slice();
  let s = seed || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Pick `count` items from the top-K, rotated by seed so different recommendations don't reuse the same set.
function rotateTopK<T>(ranked: T[], count: number, topK: number, seed: number): T[] {
  if (ranked.length <= count) return ranked.slice(0, count);
  const pool = ranked.slice(0, Math.min(topK, ranked.length));
  return seededShuffle(pool, seed).slice(0, count);
}

type StyleRef = {
  id: string;
  title: string;
  storage_path: string;
  category: string;
  hair_length: string;
  hair_texture: string;
  color_tone: string;
  hair_density: string;
  hairline: string;
  realism_level: string;
  tags: string[];
  source: string;
};

export type StyleProfile = {
  hair_length?: "short" | "medium" | "long" | null;
  hair_texture?: "straight" | "wavy" | "curly" | "coily" | null;
  color_intent?: "none" | "natural" | "modern" | "bold" | null;
  hair_density?: "low" | "medium" | "high" | null;
  hairline?: "normal" | "receding" | null;
};

const CATEGORY_RULES: { match: RegExp; category: string; tags: string[] }[] = [
  { match: /skin\s*fade|fade\s*a\s*piel/i, category: "fade", tags: ["skin_fade"] },
  { match: /low\s*fade|fade\s*bajo|degradado\s*bajo/i, category: "fade", tags: ["low_fade"] },
  { match: /high\s*fade|fade\s*alto|degradado\s*alto/i, category: "fade", tags: ["high_fade"] },
  { match: /mid\s*fade|fade\s*medio|degradado\s*medio/i, category: "fade", tags: ["mid_fade"] },
  { match: /drop\s*fade/i, category: "fade", tags: ["drop_fade"] },
  { match: /burst\s*fade/i, category: "fade", tags: ["burst_fade"] },
  { match: /taper/i, category: "fade", tags: ["taper"] },
  { match: /undercut|nuca\s*rapada/i, category: "undercut", tags: ["undercut"] },
  { match: /buzz|rapado|al\s*ras/i, category: "buzz", tags: ["buzz"] },
  { match: /crew\s*cut|corte\s*militar/i, category: "crew", tags: ["crew_cut"] },
  { match: /pompadour|tup[eé]/i, category: "pompadour", tags: ["pompadour"] },
  { match: /quiff|copete/i, category: "quiff", tags: ["quiff"] },
  { match: /side\s*part|raya\s*(al\s*)?lado/i, category: "side_part", tags: ["side_part"] },
  { match: /slick\s*back|peinado\s*hacia\s*atr[aá]s/i, category: "slick_back", tags: ["slick_back"] },
  { match: /curtains|cortina/i, category: "long", tags: ["curtains"] },
  { match: /mullet/i, category: "long", tags: ["mullet"] },
  { match: /french\s*crop|crop/i, category: "textured_crop", tags: ["french_crop", "crop"] },
  { match: /textur(ed|izad[oa])/i, category: "textured_crop", tags: ["textured"] },
  { match: /fringe|flequillo/i, category: "textured_crop", tags: ["fringe"] },
  { match: /curl(s|y)|rizad[oa]|rizos/i, category: "natural", tags: ["curly"] },
  { match: /long|largo/i, category: "long", tags: ["long_hair"] },
  { match: /classic|cl[aá]sic[oa]/i, category: "classic", tags: ["classic"] },
];

// Categories that REQUIRE high density / intact hairline. Suppressed for low/medium/receding clients.
const DENSITY_HEAVY_CATEGORIES = new Set([
  "pompadour",
  "quiff",
  "slick_back",
  "long",
]);
const DENSITY_HEAVY_TAGS = new Set([
  "pompadour",
  "quiff",
  "slick_back",
  "curtains",
  "mullet",
  "long_hair",
  "textured",
  "fringe",
]);

function detectCategory(haircut: string): { category: string; tags: string[] } {
  for (const rule of CATEGORY_RULES) {
    if (rule.match.test(haircut)) return { category: rule.category, tags: rule.tags };
  }
  return { category: "classic", tags: [] };
}

/**
 * Suppress categories/tags that imply height, thick top, or dense polished volume
 * when the client's real profile cannot support them. This is a hard guard that
 * runs even if the recommendation text drifts toward volume language.
 */
function applyProfileSuppression(
  detected: { category: string; tags: string[] },
  profile: StyleProfile,
): { category: string; tags: string[] } {
  const lowOrMediumDensity = profile.hair_density === "low" || profile.hair_density === "medium";
  const receding = profile.hairline === "receding";
  if (!lowOrMediumDensity && !receding) return detected;
  const suppressedCategory = DENSITY_HEAVY_CATEGORIES.has(detected.category)
    ? (receding || profile.hair_density === "low" ? "buzz" : "crew")
    : detected.category;
  const safeTags = detected.tags.filter((t) => !DENSITY_HEAVY_TAGS.has(t));
  return { category: suppressedCategory, tags: safeTags };
}

function publicUrl(path: string): string {
  const { data } = supabase.storage.from("style-references").getPublicUrl(path);
  return data.publicUrl;
}

/**
 * Hard filter: rejects references that violate real hair conditions.
 * - Density mismatch (low client cannot see high-density styles, etc.)
 * - Receding client cannot see "normal" hairline styles.
 */
function isCompatible(ref: StyleRef, profile: StyleProfile): boolean {
  if (profile.hair_density && ref.hair_density !== "any") {
    if (profile.hair_density === "low" && ref.hair_density !== "low") return false;
    if (profile.hair_density === "medium" && !["low", "medium"].includes(ref.hair_density)) return false;
    if (profile.hair_density === "high" && ref.hair_density === "low") return false;
  }
  if (profile.hairline && ref.hairline !== "any") {
    if (profile.hairline === "receding" && ref.hairline !== "receding") return false;
    if (profile.hairline === "normal" && ref.hairline === "receding") return false;
  }
  return true;
}

function scoreMatch(ref: StyleRef, want: { category: string; profile: StyleProfile; tags: string[] }): number {
  let s = 0;
  if (ref.category === want.category) s += 10;
  if (want.profile.hair_length && (ref.hair_length === want.profile.hair_length || ref.hair_length === "any")) s += 4;
  if (want.profile.hair_texture && (ref.hair_texture === want.profile.hair_texture || ref.hair_texture === "any")) s += 3;
  if (want.profile.color_intent && (ref.color_tone === want.profile.color_intent || ref.color_tone === "any")) s += 2;
  // Reward exact hair-condition matches (compatibility already enforced upstream).
  if (want.profile.hair_density && ref.hair_density === want.profile.hair_density) s += 5;
  if (want.profile.hairline && ref.hairline === want.profile.hairline) s += 5;
  // Realistic photos preferred; idealized only when truly nothing else fits.
  if (ref.realism_level === "realistic") s += 2;
  for (const tag of want.tags) {
    if (ref.tags.includes(tag)) s += 2;
  }
  if (ref.source === "curated") s += 1; // prefer curated over AI when tied
  return s;
}

const TAG_KEYS = [
  "rec_tagHDFade",
  "rec_tagModernLook",
  "rec_tagProfessional",
  "rec_tagLowMaintenance",
] as const;

export function StyleGallery({
  haircut,
  profile,
  large = false,
  recId,
}: {
  haircut: string;
  profile?: StyleProfile;
  large?: boolean;
  recId?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [refs, setRefs] = useState<StyleRef[]>([]);
  const [inspiration, setInspiration] = useState<StyleRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [debug, setDebug] = useState<{
    candidateCount: number;
    realisticCount: number;
    approxCount: number;
    pickedIds: string[];
    inspoIds: string[];
    seed: number;
  } | null>(null);

  // Per-recommendation deterministic seed → diversity across different recs, stable for same rec.
  const seed = useMemo(
    () => hashSeed(`${recId ?? ""}|${haircut}|${profile?.hair_density ?? ""}|${profile?.hairline ?? ""}`),
    [recId, haircut, profile?.hair_density, profile?.hairline],
  );

  const want = useMemo(() => {
    const safeProfile = profile ?? {};
    const detected = detectCategory(haircut);
    const safe = applyProfileSuppression(detected, safeProfile);
    return { category: safe.category, tags: safe.tags, profile: safeProfile };
  }, [haircut, profile]);

  // Determine whether a ref is a true realistic match for the client's hair conditions.
  const isRealisticForProfile = (ref: StyleRef, profile: StyleProfile): boolean => {
    if (ref.realism_level !== "realistic") return false;
    if (profile.hair_density && ref.hair_density !== "any" && ref.hair_density !== profile.hair_density) return false;
    if (profile.hairline && ref.hairline !== "any" && ref.hairline !== profile.hairline) return false;
    return true;
  };

  // Fetch tagged matches
  useEffect(() => {
    let mounted = true;
    setLoading(true);
    (async () => {
      // Pull a generous candidate set, then hard-filter + rank client-side.
      const lengths = ["any", ...(want.profile.hair_length ? [want.profile.hair_length] : [])];
      const { data, error } = await supabase
        .from("style_references")
        .select("id, title, storage_path, category, hair_length, hair_texture, color_tone, hair_density, hairline, realism_level, tags, source")
        .eq("is_active", true)
        .or(`category.eq.${want.category},hair_length.in.(${lengths.join(",")})`)
        .limit(60);
      if (!mounted) return;
      if (error) {
        console.error("[StyleGallery] fetch error", error);
        setRefs([]);
        setInspiration([]);
      } else {
        const ranked = (data ?? [])
          .filter((r) => isCompatible(r as StyleRef, want.profile))
          .map((r) => ({ r, s: scoreMatch(r as StyleRef, want) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map((x) => x.r as StyleRef);

        // REALISM FILTER: primary section must stay strict to the real hair condition.
        const realistic = ranked.filter((r) => isRealisticForProfile(r, want.profile));
        const approximate = ranked.filter((r) => !isRealisticForProfile(r, want.profile));

        let final: StyleRef[];
        if (realistic.length >= MIN_MATCHES) {
          // Plenty of realistic matches — rotate within the top-K so different recs see different sets.
          final = rotateTopK(realistic, MIN_MATCHES, REALISTIC_TOP_K, seed);
        } else if (realistic.length >= MIN_REALISTIC_FALLBACK) {
          // Some realistic matches but not enough — rotate among them, capped at MAX_REALISTIC_FALLBACK.
          final = rotateTopK(realistic, MAX_REALISTIC_FALLBACK, REALISTIC_TOP_K, seed);
        } else {
          // No realistic matches yet — keep primary empty so AI fallback can generate accurate examples.
          final = [];
        }
        setRefs(final);

        // INSPIRATION SECTION: idealized-but-compatible matches shown separately,
        // only when we already have at least one realistic match (so we don't mislead).
        let inspo: StyleRef[] = [];
        if (realistic.length >= MIN_REALISTIC_FALLBACK) {
          const candidates = approximate.filter((r) => !final.some((f) => f.id === r.id));
          inspo = rotateTopK(candidates, MAX_INSPIRATION, INSPIRATION_TOP_K, seed ^ 0x9e3779b9);
          setInspiration(inspo);
        } else {
          setInspiration([]);
        }

        if (IS_DEV) {
          setDebug({
            candidateCount: ranked.length,
            realisticCount: realistic.length,
            approxCount: approximate.length,
            pickedIds: final.map((r) => r.id),
            inspoIds: inspo.map((r) => r.id),
            seed,
          });
          console.info("[StyleGallery] match debug", {
            recId,
            haircut,
            want,
            profile: want.profile,
            seed,
            candidates: ranked.length,
            realistic: realistic.map((r) => ({ id: r.id, title: r.title, density: r.hair_density, hairline: r.hairline, tags: r.tags })),
            picked: final.map((r) => ({ id: r.id, title: r.title })),
            inspiration: inspo.map((r) => ({ id: r.id, title: r.title })),
          });
        }
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [want, seed, recId, haircut]);

  // AI fallback only when we have ZERO realistic matches and approximate is also empty/low.
  // This preserves "accuracy over variety": if we already have 1-2 realistic, we don't pad.
  useEffect(() => {
    if (loading) return;
    const realisticCount = refs.filter((r) => isRealisticForProfile(r, want.profile)).length;
    if (realisticCount >= MIN_REALISTIC_FALLBACK) return; // already accurate, don't dilute
    if (generating) return;
    let mounted = true;
    setGenerating(true);
    (async () => {
      try {
        const { data: session } = await supabase.auth.getSession();
        const token = session.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/generate-style-reference", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            haircut,
            category: want.category,
            tags: want.tags,
            hair_length: want.profile.hair_length ?? "any",
            hair_texture: want.profile.hair_texture ?? "any",
            color_tone: want.profile.color_intent ?? "any",
            hair_density: want.profile.hair_density ?? "any",
            hairline: want.profile.hairline ?? "any",
            count: MAX_REALISTIC_FALLBACK,
          }),
        });
        if (!res.ok) {
          console.warn("[StyleGallery] AI fallback failed", await res.text());
          return;
        }
        const json = (await res.json()) as { references: StyleRef[] };
        if (!mounted) return;
          setRefs((prev) => {
            // After AI fill, re-apply realism filter and keep the result intentionally small.
          const merged = [...prev, ...json.references];
          const realistic = merged.filter((r) => isRealisticForProfile(r, want.profile));
          if (realistic.length >= MIN_REALISTIC_FALLBACK) {
              return realistic.slice(0, MAX_REALISTIC_FALLBACK);
          }
            return [];
        });
      } catch (e) {
        console.warn("[StyleGallery] AI fallback error", e);
      } finally {
        if (mounted) setGenerating(false);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, refs.length]);

  const tileBase = large
    ? "w-[220px] h-[280px] md:w-[240px] md:h-[300px]"
    : "w-[160px] h-[200px] md:w-[180px] md:h-[230px]";

  const hasDualSections = inspiration.length > 0 && refs.length > 0;
  const primaryEyebrow = hasDualSections ? t("rec_realisticForYou") : t("rec_styleExamples");

  const renderCarousel = (items: StyleRef[], opts: { forceAdapted?: boolean; idealBadge?: boolean }) => (
    <div className="-mx-1 overflow-x-auto pb-2">
      <div className="flex gap-3 px-1 snap-x snap-mandatory">
        {items.map((ref, i) => {
          const url = publicUrl(ref.storage_path);
          const tagKey = TAG_KEYS[i % TAG_KEYS.length];
          const failedKey = ref.id;
          if (failed[failedKey]) {
            return (
              <div
                key={ref.id}
                className={`relative shrink-0 snap-start overflow-hidden rounded-xl border border-border bg-muted flex items-center justify-center ${tileBase}`}
              >
                <ImageOff className="h-6 w-6 text-gold/60" />
              </div>
            );
          }
          const adapted = opts.forceAdapted ? false : !isRealisticForProfile(ref, want.profile);
          return (
            <button
              key={ref.id}
              type="button"
              onClick={() => setOpen(url)}
              className={`relative shrink-0 snap-start overflow-hidden rounded-xl border bg-muted transition-transform hover:scale-[1.02] ${
                opts.idealBadge ? "border-dashed border-muted-foreground/40 hover:border-gold/40" : "border-border hover:border-gold/50"
              } ${tileBase}`}
            >
              <img
                src={url}
                alt={ref.title}
                loading="lazy"
                className={`w-full h-full object-cover ${opts.idealBadge ? "opacity-90" : ""}`}
                onError={() => {
                  console.warn("[StyleGallery] image failed", url);
                  setFailed((p) => ({ ...p, [failedKey]: true }));
                }}
              />
              {opts.idealBadge ? (
                <div className="absolute top-2 left-2 right-2 flex justify-start">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border border-muted-foreground/40 bg-background/85 backdrop-blur-sm text-muted-foreground font-medium ${
                      large ? "text-[10px] px-2 py-0.5" : "text-[9px] px-1.5 py-0.5"
                    }`}
                  >
                    {t("rec_idealResult")}
                  </span>
                </div>
              ) : adapted ? (
                <div className="absolute top-2 left-2 right-2 flex justify-start">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border border-gold/50 bg-background/85 backdrop-blur-sm text-gold font-medium ${
                      large ? "text-[10px] px-2 py-0.5" : "text-[9px] px-1.5 py-0.5"
                    }`}
                  >
                    {t("rec_adaptedExample")}
                  </span>
                </div>
              ) : null}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-background/95 via-background/40 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-2.5 flex justify-start">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border backdrop-blur-sm font-medium ${
                    opts.idealBadge
                      ? "border-muted-foreground/40 bg-background/80 text-muted-foreground"
                      : "border-gold/40 bg-background/80 text-gold"
                  } ${large ? "text-[11px] px-2.5 py-1" : "text-[10px] px-2 py-0.5"}`}
                >
                  <span className={`h-1 w-1 rounded-full ${opts.idealBadge ? "bg-muted-foreground" : "bg-gold"}`} />
                  {t(tagKey)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div>
      <div className={`flex items-baseline justify-between mb-3 ${hasDualSections ? "border-l-2 border-gold pl-3" : ""}`}>
        <div>
          <div className={`uppercase tracking-[0.25em] text-gold font-semibold ${large ? "text-[12px]" : "text-[11px]"}`}>
            {primaryEyebrow}
          </div>
          <div className="text-xs text-muted-foreground italic mt-1">{t("rec_styleExamplesHint")}</div>
        </div>
      </div>

      {IS_DEV && debug && (
        <details className="mb-3 rounded-md border border-dashed border-muted-foreground/30 bg-muted/30 p-2 text-[10px] text-muted-foreground">
          <summary className="cursor-pointer font-mono">
            🔍 match debug · cand={debug.candidateCount} · realistic={debug.realisticCount} · approx={debug.approxCount} · seed={debug.seed}
          </summary>
          <div className="mt-2 space-y-1 font-mono">
            <div>category: <span className="text-foreground">{want.category}</span></div>
            <div>tags: <span className="text-foreground">[{want.tags.join(", ") || "—"}]</span></div>
            <div>profile: density=<span className="text-foreground">{want.profile.hair_density ?? "—"}</span> · hairline=<span className="text-foreground">{want.profile.hairline ?? "—"}</span> · length=<span className="text-foreground">{want.profile.hair_length ?? "—"}</span> · texture=<span className="text-foreground">{want.profile.hair_texture ?? "—"}</span></div>
            <div>picked realistic: [{debug.pickedIds.join(", ") || "—"}]</div>
            <div>picked inspiration: [{debug.inspoIds.join(", ") || "—"}]</div>
          </div>
        </details>
      )}

      {loading && refs.length === 0 ? (
        <div className="-mx-1 overflow-x-auto pb-2">
          <div className="flex gap-3 px-1 snap-x snap-mandatory">
            {Array.from({ length: MIN_MATCHES }).map((_, i) => (
              <div
                key={`sk-${i}`}
                className={`shrink-0 snap-start rounded-xl border border-border bg-muted animate-pulse ${tileBase}`}
              />
            ))}
          </div>
        </div>
      ) : refs.length === 0 ? (
        <div className="-mx-1 overflow-x-auto pb-2">
          <div className="flex gap-3 px-1 snap-x snap-mandatory">
            <div className={`shrink-0 snap-start rounded-xl border border-border bg-muted flex flex-col items-center justify-center gap-2 ${tileBase}`}>
              {generating ? (
                <>
                  <Loader2 className={`text-gold animate-spin ${large ? "h-8 w-8" : "h-6 w-6"}`} />
                  <div className={`text-gold/80 font-medium text-center px-3 ${large ? "text-xs" : "text-[11px]"}`}>
                    {t("rec_generatingExamples")}
                  </div>
                </>
              ) : (
                <>
                  <ImageOff className={`text-gold/60 ${large ? "h-8 w-8" : "h-6 w-6"}`} />
                  <div className={`text-gold/80 font-medium text-center px-3 ${large ? "text-xs" : "text-[11px]"}`}>
                    {t("rec_imageUnavailable")}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {renderCarousel(refs, {})}
          {generating && refs.length < MIN_MATCHES && (
            <div className="text-[10px] text-gold/70 italic mt-1 flex items-center gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("rec_generatingExamples")}
            </div>
          )}
          {hasDualSections && (
            <div className="mt-6 pt-5 border-t border-dashed border-border/60">
              <p className={`text-muted-foreground italic mb-4 ${large ? "text-xs" : "text-[11px]"}`}>
                {t("rec_dualSectionsBridge")}
              </p>
              <div className="flex items-baseline justify-between mb-3">
                <div>
                  <div className={`uppercase tracking-[0.25em] text-muted-foreground ${large ? "text-[11px]" : "text-[10px]"}`}>
                    {t("rec_inspirationIdeal")}
                  </div>
                </div>
              </div>
              {renderCarousel(inspiration, { forceAdapted: true, idealBadge: true })}
            </div>
          )}
        </>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 bg-background/90 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpen(null)}
        >
          <button
            type="button"
            aria-label={t("rec_close")}
            onClick={() => setOpen(null)}
            className="absolute top-4 right-4 h-10 w-10 rounded-full bg-background/80 border border-border flex items-center justify-center hover:bg-background"
          >
            <X className="h-5 w-5 text-foreground" />
          </button>
          <img
            src={open}
            alt=""
            className="max-h-[90vh] max-w-[90vw] rounded-xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
