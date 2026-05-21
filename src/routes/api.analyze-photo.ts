import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  buildMemoryPromptBlock,
  updateMemoryFromAnalysis,
  type ClientMemory,
} from "@/lib/client-memory";

type ProductRow = Database["public"]["Tables"]["products"]["Row"];

interface ProductPitch {
  barber_pitch: string;
  why_for_client: string;
  when_to_use: string;
  how_to_use: string;
  result: string;
}

type HairDensity = "very_low" | "low" | "medium" | "high";
type Hairline = "normal" | "mild_recession" | "strong_recession";
type HairLength = "short" | "medium" | "long";
type HairTexture = "straight" | "wavy" | "curly" | "coily";
type AdjustmentAction = "cleaner_fade" | "shorter_sides" | "even_top" | "better_beard_definition" | "improved_maintenance";

interface EvolutionStep {
  title: string;
  description: string;
}

interface EvolutionPlan {
  current: EvolutionStep;
  next_visit: EvolutionStep;
  ideal: EvolutionStep | null;
  timeline_note: string | null;
}

interface AnalysisResult {
  haircut_recommendation: string;
  beard_recommendation: string;
  facial_analysis: string;
  hair_analysis: string;
  reasoning: string;
  hair_density: HairDensity;
  hairline: Hairline;
  hair_length: HairLength;
  hair_texture: HairTexture;
  current_hair_color: string;
  current_style_summary: string;
  requires_volume_on_top: boolean;
  adjustment_actions: AdjustmentAction[];
  recommended_product_ids: string[];
  product_reasons: Record<string, ProductPitch>;
  evolution_plan?: EvolutionPlan;
}

const ALLOWED_ADJUSTMENTS: readonly AdjustmentAction[] = [
  "cleaner_fade",
  "shorter_sides",
  "even_top",
  "better_beard_definition",
  "improved_maintenance",
];

const STYLE_FAMILY_RULES: Array<{ family: string; match: RegExp }> = [
  { family: "buzz", match: /\b(buzz|rapado|al ras)\b/i },
  { family: "crew", match: /\b(crew cut|corte militar)\b/i },
  { family: "fade", match: /\b(fade|degradado|taper)\b/i },
  { family: "crop", match: /\b(crop|caesar|french crop)\b/i },
  { family: "pompadour", match: /\b(pompadour|quiff|copete|tup[eé])\b/i },
  { family: "slick_back", match: /\b(slick[\s-]*back|peinado hacia atr[aá]s)\b/i },
  { family: "side_part", match: /\b(side part|raya al lado)\b/i },
  { family: "long", match: /\b(curtains|mullet|long hair|pelo largo|media melena|long layers)\b/i },
];

const RECESSION_CUES = /\b(receding|recession|visible temples?|temples? (?:visible|showing|pulling back)|m-shape|widening forehead|wide forehead|high forehead|entradas|sienes visibles?|retroceso en las sienes|frente amplia|frente ancha|l[íi]nea capilar retra[ií]da)\b/i;
const SCALP_VISIBILITY_CUES = /\b(visible scalp|scalp visible|see the scalp|thin on top|thinning on top|top thinning|cuero cabelludo visible|se ve el cuero cabelludo|clareo|poca densidad|poco denso|afinamiento arriba)\b/i;
const VOLUME_DEPENDENT_STYLES = /\b(pompadour|quiff|copete|tup[eé]|volume on top|volumen arriba|m[aá]s volumen arriba|textured volume|voluminous|slick[\s-]*back|curtains|mullet|brush up|altura arriba|height on top|added height|fringe with movement|flequillo con movimiento|fuller top|lifted top|lifted)\b/i;
const TEXTURED_VOLUME_STYLES = /\b(textured top|top texturizado|textured volume|volumen texturizado|thick top|top con cuerpo|top con volumen|parte superior con volumen|top with volume)\b/i;
const NEW_STYLE_LANGUAGE = /\b(from .* to|move to|switch to|transform(?:ation)?|brand-new style|nuevo estilo|pasamos? de|cambiar a|completely different)\b/i;
// Phrases that are FORBIDDEN whenever the client is not a high-density / intact-hairline candidate.
const BANNED_VOLUME_PHRASES = /\b(volumen texturizado|m[aá]s volumen arriba|volumen arriba|top texturizado|top con (?:cuerpo|volumen)|parte superior con volumen|copete|tup[eé]|altura arriba|añadir volumen|agregar volumen|lifted top|lifted|fuller top|added height|textured top|textured volume|voluminous|height on top|volume on top|top with volume)\b/i;
// Detects "no extra volume" disclaimer language. Used to flag contradictions when paired with banned phrases.
const NO_VOLUME_DISCLAIMER = /\b(sin (?:a[ñn]adir |agregar |buscar )?volumen(?: adicional| innecesario| extra)?|without (?:adding |chasing )?(?:unnecessary |extra |added )?volume)\b/i;

function detectStyleFamily(text: string): string | null {
  for (const rule of STYLE_FAMILY_RULES) {
    if (rule.match.test(text)) return rule.family;
  }
  return null;
}

function normalizeAnalysisResult(result: AnalysisResult): string[] {
  const notes: string[] = [];
  const combinedText = [result.current_style_summary, result.hair_analysis, result.reasoning]
    .filter(Boolean)
    .join(" ");
  const mentionsRecession = RECESSION_CUES.test(combinedText);
  const mentionsScalp = SCALP_VISIBILITY_CUES.test(combinedText);

  if (mentionsRecession && result.hairline === "normal") {
    result.hairline = "mild_recession";
    notes.push("hairline_upgraded_to_receding");
  }

  if ((result.hairline === "mild_recession" || result.hairline === "strong_recession") && result.hair_density === "high") {
    result.hair_density = mentionsScalp ? "low" : "medium";
    notes.push("density_capped_for_recession");
  }

  if (mentionsScalp && result.hair_density === "high") {
    result.hair_density = result.hair_length === "short" ? "low" : "medium";
    notes.push("density_capped_for_visible_scalp");
  }

  if (result.hair_length === "short" && mentionsScalp && result.hair_density === "medium") {
    result.hair_density = "low";
    notes.push("short_hair_visible_scalp_lowered_density");
  }

  return notes;
}

// Strict required tones (must match i18n `rec_adjustTone`).
function getRequiredAdjustTone(language: "es" | "en"): string {
  return language === "es"
    ? "Mantendremos tu estilo corto actual, limpiando más los laterales y dejando la parte superior uniforme y fácil de mantener, sin buscar volumen adicional."
    : "We'll keep your current short style, tightening the sides and leaving the top even and easy to maintain, without chasing extra volume.";
}

interface ProfileFlags {
  isRecedingHairline: boolean;
  isDensityBelowHigh: boolean;
  forbidTopVolume: boolean;
  isStrictAdjustMode: boolean;
}

function deriveProfileFlags(
  result: AnalysisResult,
  mode: "keep" | "adjust" | "change" | undefined,
): ProfileFlags {
  const isRecedingHairline = result.hairline === "mild_recession" || result.hairline === "strong_recession";
  const isDensityBelowHigh = result.hair_density !== "high";
  return {
    isRecedingHairline,
    isDensityBelowHigh,
    forbidTopVolume: isRecedingHairline || isDensityBelowHigh,
    isStrictAdjustMode: mode === "adjust",
  };
}

// Scans only the user-visible final fields. Any banned wording here is a contradiction.
function scanFinalTextForVolumeViolations(result: AnalysisResult, flags: ProfileFlags): string[] {
  if (!flags.forbidTopVolume) return [];
  const violations: string[] = [];
  const fields: Array<[string, string]> = [
    ["haircut_recommendation", result.haircut_recommendation ?? ""],
    ["reasoning", result.reasoning ?? ""],
    ["current_style_summary", result.current_style_summary ?? ""],
  ];
  for (const [name, text] of fields) {
    if (BANNED_VOLUME_PHRASES.test(text) || TEXTURED_VOLUME_STYLES.test(text) || VOLUME_DEPENDENT_STYLES.test(text)) {
      violations.push(`Banned volume phrasing in ${name}.`);
    }
    // Contradiction guard: "no extra volume" + any volume phrase in the same field.
    if (NO_VOLUME_DISCLAIMER.test(text) && (BANNED_VOLUME_PHRASES.test(text) || TEXTURED_VOLUME_STYLES.test(text) || VOLUME_DEPENDENT_STYLES.test(text))) {
      violations.push(`Contradictory "no volume" + volume phrase in ${name}.`);
    }
  }
  return violations;
}

function getValidationConflicts(
  result: AnalysisResult,
  options: { mode?: "keep" | "adjust" | "change"; language: "es" | "en" },
): string[] {
  const conflicts = new Set<string>();
  const flags = deriveProfileFlags(result, options.mode);
  const combinedText = [result.haircut_recommendation, result.reasoning, result.current_style_summary].join(" ");

  if (flags.isRecedingHairline && (result.requires_volume_on_top || VOLUME_DEPENDENT_STYLES.test(combinedText))) {
    conflicts.add("Receding hairline cannot receive volume-dependent styling.");
  }

  if (flags.isDensityBelowHigh && (result.requires_volume_on_top || TEXTURED_VOLUME_STYLES.test(combinedText) || VOLUME_DEPENDENT_STYLES.test(combinedText))) {
    conflicts.add("Density below high cannot support textured or lifted volume on top.");
  }

  // Strict final-text scan for ANY banned phrasing in user-visible fields.
  for (const v of scanFinalTextForVolumeViolations(result, flags)) {
    conflicts.add(v);
  }

  if (options.mode === "adjust") {
    const requiredTone = getRequiredAdjustTone(options.language);
    const invalidAction = (result.adjustment_actions ?? []).find(
      (action) => !ALLOWED_ADJUSTMENTS.includes(action),
    );
    const currentFamily = detectStyleFamily(result.current_style_summary);
    const recommendedFamily = detectStyleFamily(result.haircut_recommendation);

    if (!result.current_style_summary?.trim()) {
      conflicts.add("Adjust mode must describe the client's real current style from the photo.");
    }
    if (invalidAction) {
      conflicts.add(`Invalid adjustment action returned: ${invalidAction}.`);
    }
    if ((result.adjustment_actions ?? []).length === 0 || (result.adjustment_actions ?? []).length > 3) {
      conflicts.add("Adjust mode must contain 1 to 3 allowed micro-adjustments only.");
    }
    if (NEW_STYLE_LANGUAGE.test(result.haircut_recommendation)) {
      conflicts.add("Adjust mode introduced a new style instead of refining the current one.");
    }
    if (currentFamily && recommendedFamily && currentFamily !== recommendedFamily) {
      conflicts.add("Adjust mode changed the haircut family instead of refining the visible current style.");
    }
    if (!result.reasoning.startsWith(requiredTone)) {
      conflicts.add("Adjust mode tone intro is missing or incorrect.");
    }
  }

  return [...conflicts];
}

// Deterministic safe-final builder. Rewrites the user-visible fields from the corrected analysis.
function applyFallbackRecommendation(
  result: AnalysisResult,
  language: "es" | "en",
  mode?: "keep" | "adjust" | "change",
) {
  const receding = result.hairline === "mild_recession" || result.hairline === "strong_recession";
  const lowDensity = result.hair_density === "very_low" || result.hair_density === "low";

  if (mode === "adjust") {
    const baseline = result.current_style_summary?.trim()
      || (language === "es" ? "tu estilo corto actual" : "your current short style");
    // Final haircut text is rebuilt from corrected analysis, NEVER from prior AI draft.
    result.haircut_recommendation = language === "es"
      ? `Mantendremos ${baseline.replace(/^tu\s+/i, "tu ")}, con los laterales un poco más limpios, la parte superior uniforme y un acabado más fácil de mantener. Sin buscar volumen adicional.`
      : `We'll keep ${baseline.replace(/^your\s+/i, "your ")}, with slightly cleaner sides, an even top, and an easier-to-maintain finish. Without chasing extra volume.`;
    result.beard_recommendation = language === "es"
      ? "Mejor definición de barba con líneas más limpias y mantenimiento sencillo."
      : "Better beard definition with cleaner lines and easy upkeep.";
    result.reasoning = getRequiredAdjustTone(language);
    result.adjustment_actions = ["cleaner_fade", "shorter_sides", "even_top", "improved_maintenance"];
    result.requires_volume_on_top = false;
    return;
  }

  result.haircut_recommendation = language === "es"
    ? receding || lowDensity
      ? "Crew cut corto con degradado bajo y acabado mate. Limpio, favorecedor y realista para tu densidad actual."
      : "Degradado bajo con top corto y controlado. Limpio, moderno y fácil de mantener."
    : receding || lowDensity
      ? "Short crew cut with a low fade and matte finish. Clean, flattering, and realistic for your current density."
      : "Low fade with a short controlled top. Clean, modern, and easy to maintain.";
  result.requires_volume_on_top = false;
}

export const Route = createFileRoute("/api/analyze-photo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          // 1. Auth check
          const authHeader = request.headers.get("authorization");
          if (!authHeader?.startsWith("Bearer ")) {
            return new Response("Unauthorized", { status: 401 });
          }
          const token = authHeader.slice(7);

          const SUPABASE_URL = process.env.SUPABASE_URL!;
          const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;
          const userClient = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data: claims } = await userClient.auth.getClaims(token);
          const userId = claims?.claims?.sub;
          if (!userId) return new Response("Unauthorized", { status: 401 });

          // Verify user is barber or admin
          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", userId);
          const allowed = roles?.some((r) => r.role === "admin" || r.role === "barber");
          if (!allowed) return new Response("Forbidden", { status: 403 });

          // 2. Parse body
          const body = await request.json();
          const { clientId, photoId, imageBase64, mimeType, language, consultation, returning, ignoreHistory, analysisFocus } = body as {
            clientId: string;
            photoId: string;
            imageBase64: string;
            mimeType: string;
            language?: "es" | "en";
            ignoreHistory?: boolean;
            analysisFocus?: "hair" | "beard" | "hair_beard";
            consultation?: {
              styleIntent: "fresh_change" | "refine_current" | "first_impression" | "low_effort";
              styleIntentDetail?: string;
              context: "daily" | "work" | "event" | "casual";
              maintenance: "low" | "medium" | "high";
              direction: "have_in_mind" | "full_recommendation";
              directionDetail?: string;
              lengthChange?: "maintain" | "shorter" | "longer";
              colorIntent?: "none" | "natural" | "modern" | "bold";
            };
            returning?: {
              mode: "keep" | "adjust" | "change";
              previousHaircut: string;
              previousBeard: string | null;
              previousProducts: { name: string; brand: string | null }[];
            };
          };
          if (!clientId || !photoId || !imageBase64) {
            return new Response("Missing fields", { status: 400 });
          }
          const lang: "es" | "en" = language === "en" ? "en" : "es";
          const focus: "hair" | "beard" | "hair_beard" =
            analysisFocus === "beard" || analysisFocus === "hair_beard" ? analysisFocus : "hair";
          const wantsHair = focus === "hair" || focus === "hair_beard";
          const wantsBeard = focus === "beard" || focus === "hair_beard";

          // 3. Load client + active products + recent history.
          // Admin "test without history" mode: skip loading prior recommendations so the AI cannot be influenced by them.
          const historyPromise = ignoreHistory
            ? Promise.resolve({ data: [] })
            : supabaseAdmin
                .from("ai_recommendations")
                .select("id, haircut_recommendation, beard_recommendation, created_at, recommended_products(products(name, brand, category))")
                .eq("client_id", clientId)
                .order("created_at", { ascending: false })
                .limit(5);

          const [{ data: client }, { data: products }, { data: history }] = await Promise.all([
            supabaseAdmin.from("clients").select("*").eq("id", clientId).maybeSingle(),
            supabaseAdmin.from("products").select("*").eq("is_active", true),
            historyPromise,
          ]);
          if (!client) return new Response("Client not found", { status: 404 });

          const productCatalog = (products ?? []).map((p: ProductRow) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
            category: p.category,
            description: p.description,
          }));

          // 4. Call Lovable AI Gateway (Gemini 2.5 Flash - vision capable)
          const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
          if (!LOVABLE_API_KEY) {
            return new Response("AI not configured", { status: 500 });
          }

          const languageInstructions = lang === "es"
            ? `IDIOMA DE RESPUESTA: Español natural de Costa Rica / Latinoamérica. Tono cercano, cálido y profesional, como un barbero de confianza hablándole al cliente en la silla.

Reglas de estilo en español:
- Tutea al cliente ("tu pelo", "tu barba", "te queda", "te recomiendo"). Nunca uses "vos" ni "usted".
- Usa vocabulario natural latinoamericano de barbería: "el pelo" (no "el cabello" salvo que suene mejor), "la barba", "patillas", "degradado" o "fade", "raya", "copete", "flequillo", "entradas", "coronilla", "nuca".
- Productos: "cera", "pomada", "aceite para barba", "bálsamo", "shampoo", "acondicionador", "tónico", "spray de sal".
- Evita traducciones literales del inglés ("look pulido", "rutina de grooming", "statement piece"). Suena artificial.
- Evita anglicismos forzados, marketing genérico y palabras como "premium", "boost", "game-changer".
- Frases naturales: "te va a quedar muy bien", "te marca la cara", "te da más volumen", "se ve fresco", "luce limpio", "para el día a día", "para una salida".
- Nada de español neutro robótico ni traducción palabra por palabra.`
            : `RESPONSE LANGUAGE: Premium, professional English — the voice of a high-end barbershop in a major city. Confident, refined, never casual-bro, never corporate-marketing.

English style rules:
- Speak directly to the client ("your hair", "your beard", "you'll get").
- Use real barbering vocabulary: fade, taper, skin fade, undercut, scissor cut, texture, fringe, side part, beard line, neckline, cheek line.
- Products: pomade, clay, paste, matte cream, sea salt spray, beard oil, beard balm, leave-in.
- Tone is elevated but human — like a senior barber in a chair you trust. No hype words ("game-changer", "next-level", "must-have"), no emoji, no exclamation marks.
- Favor short, confident sentences. Specific over generic.
- Avoid literal phrases that sound translated or AI-generated.`;

          const systemPrompt = `You are a master barber and grooming expert at a premium barbershop. You analyze customer photos and provide expert haircut, beard, and product recommendations that the front desk can actually sell.

${languageInstructions}

You will be given:
- A customer photo
- Customer notes (if any)
- A catalog of grooming products available at this shop

Analyze the photo carefully and HONESTLY. Do not flatter. Do not assume.

MANDATORY VISUAL ASSESSMENT (be strict, evidence-based):
- Face shape, facial features, skin tone.
- HAIR LENGTH — classify as exactly one of: "short", "medium", "long".
  Guidance: "short" = above the ears, no comb-over length on top; "medium" = covers ears or top can be combed back/over; "long" = clearly past the collar or covering the eyes when down.
- HAIR TEXTURE — classify as exactly one of: "straight", "wavy", "curly", "coily".
  Look at the natural curl pattern visible in the photo (not styling). When in doubt between two adjacent categories, pick the looser one.
- HAIR DENSITY — classify as exactly one of: "very_low", "low", "medium", "high".
  Use CONSERVATIVE classification. Default assumption is "medium". Only classify as "high" when you can clearly see dense, thick coverage across the top/crown, NO visible scalp, and a strong intact hairline. If the hair is cut very short and you can still see scalp, density cannot be "high".
  HARD RULE: if hairline shows ANY recession (mild or strong), density CANNOT be "high". Cap it at "medium" — and use "low" if the top/crown also shows thinning or visible scalp. Receding + visible scalp = "low" (or "very_low"). Never report "high density" on a receding head.
- HAIRLINE — classify as exactly one of: "normal", "mild_recession", "strong_recession".
  Look for: receding temples, widening forehead, M-shape, thinning corners, visible scalp at the front. If the forehead looks wide or larger than average, or the temples are clearly visible/pulling back, it is at minimum "mild_recession". Do not mark these cases as normal.
- CURRENT HAIR COLOR — short natural-language description in the response language (e.g. "castaño oscuro con algunas canas en las sienes" / "dark brown with some grey at the temples", "negro azabache" / "jet black", "rubio cenizo" / "ash blonde"). Mention greys, highlights, or color treatment if visible.
- Beard density and pattern (if applicable).

STRICT RECOMMENDATION RULES (non-negotiable):
1. If hairline is "mild_recession" or "strong_recession": DO NOT recommend any style that adds or depends on volume on top, and DO NOT pretend the hairline is intact.
2. If hair_density is "very_low" or "low": DO NOT recommend pompadour, quiff, big textured top, long fringe with movement, slick-back with body, or anything that needs density to look right.
3. When density is low/very_low OR hairline is receding, prioritize ONE of:
   - Buzz cut (uniform or graduated)
   - Crew cut / short crop kept tight on top
   - Skin fade or low/mid fade with minimal length on top
   - Short textured crop kept very short (no height)
   - Clean shave on top (only when truly appropriate)
4. Recommend volume-dependent styles only when hair_density is "high", or "medium" with a "normal" hairline.
5. SANITY CHECK before submitting: set requires_volume_on_top = true ONLY if your recommended haircut depends on volume on top. If requires_volume_on_top would be true but hair_density is not "high" (or not "medium" with "normal" hairline), CHANGE the haircut to a low-volume option from the list above and set requires_volume_on_top = false BEFORE submitting.
6. Be realistic and achievable, like an honest senior barber. A sharp short cut that actually works beats a long style that won't.

CURRENT TRENDS (use as INSPIRATION, never as a default — only suggest a trend when it genuinely fits this specific client):
- Modern fades: skin fade, low taper fade, drop fade, burst fade, mid fade with defined line-up.
- Textured crops: short textured crop, French crop with fringe, broken-up textured top, modern Caesar.
- Natural / lived-in looks: grown-out scissor cut, natural curls shaped (not slicked), soft layered mid-length, "effortless" tousled finishes.
- Longer styles: mid-length curtains, modern mullet (subtle, well-shaped), shoulder-length layers, long slick-back with low fade on the sides.
- Classic-modern hybrids: side part with skin fade, modern pompadour with tight sides, slick-back undercut.
- Beard trends: defined short stubble with sharp cheek line, sculpted medium beard, clean goatee, full beard with tight neckline.
- Color trends (only if colorIntent allows): grey blending / salt-and-pepper styling, root shadow, soft balayage, subtle low-lights, natural tone gloss.

TREND SUITABILITY RULES (non-negotiable — never recommend an unsuitable trend just because it is popular):
- Match the trend to face shape: round → add height on top, avoid wide volume on sides; long/oblong → avoid tall volume on top, prefer fringe or side-swept; square → soften with texture, avoid boxy tops; oval → most trends work; heart-shaped → fringe/textured top to balance forehead.
- Match the trend to hair texture: curly/coily → curly taper, defined natural curls, high-top with curls; wavy → textured crop, modern mullet, mid-length curtains; straight → side part, classic crop, slick-back. Do NOT force textured-crop styling on hair that will not hold texture, and do NOT force a slick-back on tight curls.
- Realism first: trends that need density (pompadour, curtains, modern mullet, long slick-back) are OFF the table when density is low/very_low or hairline is receding — propose the closest receding-friendly trend instead (skin fade with very short crop, buzz with line-up, sharp Caesar).
- Maintenance: high-upkeep trends (modern mullet, long curtains, defined curls with product, vivid color) are valid ONLY when maintenance is medium/high. For low maintenance, lean into trend variants that air-dry well (sharp short crop, taper, natural short curls).
- Consultation context: "work" / "event" → refined trend variants (clean fade + side part, sculpted beard); "casual" → more textured / lived-in trend variants.
- When you reference a trend in haircut_recommendation, name it naturally in the response language and, in "reasoning", briefly explain WHY this trend suits this specific client (face shape + texture + density + maintenance). If no current trend genuinely fits, do NOT force one — recommend the timeless cut that works.


Provide:
1. haircut_recommendation: Confident, premium, named cut + one short sentence on length/finish. MUST respect the strict rules above.
2. beard_recommendation: Same energy — named style + confident one-liner. Localized "Clean shave" / "Maintain current shape" when appropriate.
3. facial_analysis: Brief, internal — for the barber.
4. hair_analysis: Brief, internal. MUST explicitly state observed density and hairline status.
5. reasoning: Internal. MUST explain how density, hairline, observed length/texture/color, and the consultation length/color intent drove the cut and product choices.
6. hair_density: one of "very_low" | "low" | "medium" | "high".
7. hairline: one of "normal" | "mild_recession" | "strong_recession".
8. hair_length: one of "short" | "medium" | "long" — observed CURRENT length, not the target.
9. hair_texture: one of "straight" | "wavy" | "curly" | "coily" — observed natural texture.
10. current_hair_color: short natural-language description of the CURRENT hair color (in the response language).
11. current_style_summary: One sentence describing the REAL CURRENT visible state from the photo only. Mention what is actually there now (for example: short fade grown out, tight crop, short beard, visible temple recession). Do NOT copy the previous recommendation text.
12. requires_volume_on_top: boolean — true ONLY if the chosen cut needs volume to work (and consistent with rule 5).
13. adjustment_actions: array of 1-3 values from: "cleaner_fade", "shorter_sides", "even_top", "better_beard_definition", "improved_maintenance". In adjust mode, use ONLY these values.
14. recommended_product_ids: 2-4 products from the catalog ONLY. For low density / receding hairlines, avoid volumizers as the headline product — prefer matte clays/pastes for short styles, scalp/hair tonics, light pomades, beard care. When the consultation color intent is "natural", "modern" or "bold", and the catalog includes color-care or color-safe products, prefer those.

For EACH recommended product, you must produce a personalized sales pitch with five short fields:
- barber_pitch: ONE short, persuasive sentence (max ~15 words) that sounds like the barber leaning in and recommending it across the chair. Natural, confident, sales-oriented, never marketing fluff. Examples — ES: "Este producto te ayuda a mantener el estilo todos los días sin esfuerzo." EN: "This product helps you hold the style effortlessly every day." Make it specific to this client when possible.
- why_for_client: One specific sentence explaining why THIS product fits THIS client (reference their hair type, density, beard, face shape, lifestyle, or the recommended cut). Avoid generic claims.
- when_to_use: Concrete moment of use (morning on damp hair, after the evening shower, before a night out, twice a week, etc.).
- how_to_use: Simple step-by-step in 1-2 sentences a client can follow at home.
- result: The visible look, finish, or benefit they'll get.

STYLE EVOLUTION PLAN (always produce, must be realistic and progressive):
You MUST also produce an evolution_plan with three steps showing how the client's look can progress over visits. Each step has a short "title" (3-7 words) + a "description" (1-2 sentences in the response language).
- current: Describe the REAL current visible state from the photo (same factual basis as current_style_summary, but written for the client). Title example ES "Tu estilo actual"; EN "Your current style".
- next_visit: A SLIGHT, achievable improvement that can be done at the next visit (better fade, cleaner sides, beard line cleanup, small reshape). MUST respect realism rules (density, hairline, maintenance). NEVER jump to the ideal goal here.
- ideal: The long-term polished version of this direction in 2-3 visits, achievable given the client's hair condition. If the client's hair condition does NOT realistically allow a meaningfully more refined version (e.g. very_low density + receding + already optimal short cut), set ideal to null and the system will hide the third card.
- timeline_note: Short note like "En 2–3 visitas puedes lograr este resultado" / "In 2–3 visits you can reach this result". Optional — set to null if not applicable.
Hard rule: do NOT propose a step that requires hair to grow more or be denser than realistically possible. The progression must read as a believable barber roadmap, not a fantasy.

CRITICAL: Every single text field (haircut_recommendation, beard_recommendation, facial_analysis, hair_analysis, reasoning, every product_reasons field, and every evolution_plan field) MUST be written in the response language defined above, with the natural voice described — never a literal translation, never mixing languages.

Respond ONLY by calling the provided function.`;

          // Format consultation block (if present) so the AI uses it to shape the recommendation
          let consultationBlock = "";
          if (consultation) {
            const intentMap = {
              fresh_change: "Wants a fresh, noticeably different change",
              refine_current: "Wants to refine and sharpen the current style (no drastic change)",
              first_impression: "Needs to make a strong professional/personal impression",
              low_effort: "Wants something easy and low-effort to maintain",
            } as const;
            const ctxMap = {
              daily: "Daily life — versatile",
              work: "Work / office — professional and polished",
              event: "Special event — wedding, photoshoot or specific occasion",
              casual: "Casual / weekends — relaxed but stylish",
            } as const;
            const maintMap = {
              low: "LOW maintenance — minimal time/products at home (must be true low-effort)",
              medium: "MEDIUM maintenance — a couple of minutes a day, one product",
              high: "HIGH maintenance — willing to use multiple products and styling technique",
            } as const;
            const dirMap = {
              have_in_mind: "Has a style in mind",
              full_recommendation: "Wants a full recommendation from the barber — open to suggestions",
            } as const;

            const lengthMap = {
              maintain: "MAINTAIN current length — only clean up and shape; do NOT take significant length off and do NOT recommend growing it out.",
              shorter: "CUT SHORTER than current length — the recommended cut MUST be visibly shorter than the observed hair_length.",
              longer: "GROW LONGER — recommend a transitional shape that supports growing the hair out (cleaner shape, trim ends/neckline, no big length removal on top). Mention growth guidance in reasoning.",
            } as const;
            const colorMap = {
              none: "NO color service — keep the natural color. Do not suggest dyes, tints, or color-treatment products.",
              natural: "NATURAL color intent — open to subtle color work that stays in their natural family (grey coverage, tone refresh, low-lights). Prefer color-safe care products.",
              modern: "MODERN color intent — open to contemporary color work (subtle highlights, soft lightening, root shadow, salt-and-pepper styling). Recommend color-safe care if available.",
              bold: "BOLD color intent — open to a noticeable color statement (platinum, vivid tones, strong contrast). Recommend color-safe / pigment-protecting care if available.",
            } as const;

            const lengthLine = consultation.lengthChange ? `\n- Length change: ${lengthMap[consultation.lengthChange]}` : "";
            const colorLine = consultation.colorIntent ? `\n- Color intent: ${colorMap[consultation.colorIntent]}` : "";

            consultationBlock = `

NEW CUSTOMER CONSULTATION (this is a brand-new client — these answers MUST influence the recommendation):
- Style intent: ${intentMap[consultation.styleIntent]}${consultation.styleIntentDetail ? ` — extra detail from client: "${consultation.styleIntentDetail}"` : ""}
- Context: ${ctxMap[consultation.context]}
- Maintenance preference: ${maintMap[consultation.maintenance]}
- Direction: ${dirMap[consultation.direction]}${consultation.directionDetail ? ` — client described: "${consultation.directionDetail}"` : ""}${lengthLine}${colorLine}

HOW TO USE THESE ANSWERS (these rules are non-negotiable and MUST shape the final recommendation — mention the relevant ones explicitly in "reasoning"):

MAINTENANCE:
- LOW: Pick a low-effort cut that looks good air-dried and does NOT need daily product, blow-drying, or hot tools. Prefer buzz, crew, short crop, taper, or simple short scissor cut. Recommend 1-2 simple products MAX (e.g. a light matte cream + shampoo). Avoid pomades that need restyling, sea-salt sprays, or anything fussy.
- MEDIUM: A cut that takes ~2 minutes a day with one styling product is fine. Avoid styles that require blow-dryer + round brush + finishing product.
- HIGH: You may recommend styles with more shape, length, or volume that benefit from styling (pompadour-style, textured quiff, longer side part) — only when the realism rules (density/hairline) also allow it. May recommend 3-4 products including a styling tool product.

CONTEXT:
- EVENT: Lean into a CLEANER, MORE REFINED finish — sharper lines, tighter neckline/cheek line, polished beard shape, classic premium silhouettes (sharp side part, clean taper, classic crop). No messy texture, no overly casual finishes. Choose products that give a clean, controlled finish.
- WORK / OFFICE: Polished, conservative, professional. Tidy lengths, clean edges, neutral matte finishes. Avoid bold or statement looks.
- DAILY: Versatile and easy to wear in any situation — neither too dressy nor too casual.
- CASUAL / WEEKEND: Allow more texture, movement and personality (textured crop, messy fringe, relaxed beard) — still within the realism rules.

STYLE INTENT:
- FRESH_CHANGE ("change look"): Suggest a BOLDER transformation from what the photo shows — meaningfully different length, silhouette, or finish (e.g. go from grown-out shapeless hair to a sharp skin fade with textured top; from full beard to defined short stubble). Do not just trim the current look. Stay within the realism rules (density/hairline/maintenance).
- REFINE_CURRENT: Keep the current direction. Sharpen, clean up, and elevate it (better neckline, sharper fade, beard line cleaned up). NO drastic changes.
- FIRST_IMPRESSION: Prioritize a confident, premium, professional silhouette. Clean lines, classic shapes that read well in any room.
- LOW_EFFORT: Same spirit as LOW maintenance — easy, durable, hard-to-mess-up cut.

DIRECTION:
- HAVE_IN_MIND: The client described a style. Treat it as their preference. If it suits them AND respects the realism + maintenance rules, recommend it. If not, recommend the closest realistic alternative and clearly explain in "reasoning" why you adjusted it.
- FULL_RECOMMENDATION: Own the choice with confidence — the client trusts the barber.

LENGTH-BASED PRIORITIZATION (combine observed hair_length with the consultation length intent):
- Observed LONG hair:
  • If length intent is "maintain": prioritize cuts that PRESERVE the length — long layers, refined ends, neckline cleanup, long fringe shape, long slicked-back, long curtains, long textured. Do NOT recommend a short cut.
  • If length intent is "shorter" AND style intent is "fresh_change": this is a TRANSFORMATION — propose a clearly shorter target silhouette (medium textured crop, mid-length side part, or a short sharp cut if maintenance is low) and frame it in haircut_recommendation as a deliberate transformation.
  • If length intent is "shorter" but style intent is "refine_current": go down only one step (long → medium reshape), not all the way to short.
  • If length intent is "longer": recommend a long-hair-supportive shape (clean ends, manageable layering) and explicitly mention growth guidance.
- Observed MEDIUM hair: standard rules apply; respect the length intent direction.
- Observed SHORT hair:
  • If length intent is "longer": growing-out plan with a tidy interim shape.
  • If length intent is "shorter" or "maintain": tight short cuts respecting density/hairline.

TRANSFORMATION GUIDANCE (when the client clearly wants a big change — style_intent = "fresh_change", or returning mode = "change", or length intent moves multiple steps):
- Treat this as a TRANSFORMATION request: the recommendation MUST read as a clear before/after, not a trim. State the transformation explicitly in haircut_recommendation (e.g. "pasamos de un largo sin forma a un fade medio con copete texturizado" / "we move from grown-out length to a mid fade with a textured top").
- Stay achievable: the transformation must still respect realism rules (density, hairline, growth pattern) and the client's maintenance ceiling. Never propose a result the hair physically cannot achieve in one visit.
- If the desired transformation is not safely achievable in one session, recommend the closest achievable target AND describe the realistic 1-2 visit path in "reasoning".

COLOR INTENT — DETAILED RULES (use only when colorIntent is "natural", "modern" or "bold"; if "none", never mention color services or color-treatment products):
- Skin tone matching (read skin tone from the photo first):
  • Cool / fair skin: ash, cool brown, soft platinum, smoky tones; avoid warm orange/copper.
  • Neutral / medium skin: most natural browns, soft caramel, subtle highlights, salt-and-pepper styling all work.
  • Warm / olive skin: warm browns, honey, caramel, soft copper; avoid icy/cool platinum.
  • Deep skin: rich espresso, blue-black, deep auburn, soft burgundy; avoid washed-out blondes.
- Map intent to options:
  • "natural": grey blending / grey coverage, gloss, root touch-up, single-process tone refresh in their natural family.
  • "modern": low-lights, soft highlights, root shadow, subtle dimension, refined salt-and-pepper.
  • "bold": platinum, vivid tones, strong contrast colors — only when the realism check below passes.
- Realism gate for color (avoid unrealistic results — non-negotiable):
  • Going significantly LIGHTER than the current color requires lift. If current_hair_color is dark (dark brown, black, deep tones) and the request is bold lightening, state in haircut_recommendation that this is a multi-session process and recommend a safer first step (e.g. soft balayage, root shadow, partial highlights) rather than full platinum in one visit.
  • Do NOT promise vivid pastels or platinum in one session on dark hair.
  • Match the chosen color tone to the client's skin tone from the table above; never recommend a tone that visibly clashes.
  • Always include a maintenance level for the suggested color: "low" (every 8-12 weeks, gloss/toner refresh), "medium" (every 4-6 weeks, root touch-up), or "high" (every 3-4 weeks, vivid tones / heavy lift). Mention it explicitly in haircut_recommendation OR reasoning.
  • If the client's maintenance preference is LOW, only suggest LOW-maintenance color options (grey blending, gloss, soft natural tones). Do not suggest high-maintenance color even if intent is "bold" — instead recommend a low-maintenance interpretation of "bold" (e.g. a single statement balayage piece) and explain the trade-off in reasoning.
- Products: when color intent is "natural", "modern", or "bold", prefer color-safe / sulfate-free / pigment-protecting care products from the catalog when available.

ACHIEVABILITY GUARANTEE: every recommendation (cut + color) MUST be achievable on this specific client given their observed hair (density, hairline, length, texture, color) and stated maintenance ceiling. If the ideal answer is not achievable, recommend the best achievable alternative and explain the trade-off in "reasoning".

CONFLICT RESOLUTION (in order of priority): realism rules (density/hairline/achievability) > maintenance > length change > context > style intent > color intent > direction. Never break a higher rule to satisfy a lower one.`;
          }

          let returningBlock = "";
          if (returning) {
            const productsList = returning.previousProducts
              .map((p) => `- ${p.brand ? `${p.brand} — ` : ""}${p.name}`)
              .join("\n");
            const adjustRules = lang === "es"
              ? `MODO: AJUSTE LEVE (NO ES UN CORTE NUEVO).

REGLA DURA: Usa el CORTE ACTUAL visible en la foto como base real. "current_style_summary" debe describir ese estado actual con honestidad. La "haircut_recommendation" debe conservar esa misma familia y solo añadir micro-mejoras. NO inventes un corte distinto. NO cambies la familia (si ahora se ve como fade, sigue fade; si ahora se ve crew, sigue crew; si ahora se ve corto arriba, sigue corto arriba).

Ejemplo de formato OBLIGATORIO:
"[current_style_summary] — esta vez con un fade un poco más limpio en las patillas y la barba mejor definida en la línea de la mejilla."

LISTA BLANCA DE AJUSTES PERMITIDOS (elige máximo 3 y llena adjustment_actions con estos valores exactos: "cleaner_fade", "shorter_sides", "even_top", "better_beard_definition", "improved_maintenance"):
- Fade un poco más limpio o más bajo/alto en 1 nivel
- Sides un pelo más cortos
- Parte superior más uniforme (más pareja, sin alturas raras)
- Mejor definición de barba (línea de mejilla / cuello)
- Mejor mantenimiento / acabado más fácil de peinar

PROHIBIDO en modo ajuste:
- Cambiar el tipo de corte (no pasar de fade a crop, ni de crew a pompadour, etc.)
- Cambiar el largo de forma notable
- Añadir volumen arriba si la densidad no es alta
- Mencionar "volumen", "volumen texturizado", "más volumen arriba", "lifted top", "fuller top", "textured top with volume" o cualquier variante cuando la densidad NO es alta o hay entradas
- Proponer estilos que requieran densidad alta o línea capilar intacta si el cliente no la tiene
- Hablar como si fuera un corte nuevo

TONO en "reasoning": empieza exactamente con "Mantendremos tu estilo corto actual, limpiando más los laterales y dejando la parte superior uniforme y fácil de mantener, sin buscar volumen adicional." y luego explica los pequeños ajustes elegidos.`
              : `MODE: SLIGHT ADJUSTMENT (NOT A NEW HAIRCUT).

HARD RULE: Use the REAL CURRENT visible haircut from the photo as the baseline. "current_style_summary" must describe what is actually visible now. "haircut_recommendation" must keep that same family and only add micro-improvements. DO NOT invent a different cut. DO NOT change the family.

MANDATORY format example:
"[current_style_summary] — this time with a slightly cleaner fade at the temples and a sharper beard line on the cheek."

ALLOW-LIST of permitted adjustments (pick max 3 and fill adjustment_actions with these exact values: "cleaner_fade", "shorter_sides", "even_top", "better_beard_definition", "improved_maintenance"):
- Slightly cleaner fade, or one notch higher/lower
- A touch shorter on the sides
- More even top (no uneven height)
- Better beard definition (cheek line / neckline)
- Easier maintenance / cleaner everyday finish

FORBIDDEN in adjust mode:
- Changing the cut family (no fade → crop, no crew → pompadour, etc.)
- Noticeably changing the length
- Adding top volume when density is not high
- Mentioning "volume", "textured volume", "volume on top", "lifted top", "fuller top", "added height", "textured top with volume" or any variant when density is NOT high or hairline is receding
- Proposing styles that require high density or an intact hairline if the client doesn't have one
- Talking as if it were a brand-new cut

TONE in "reasoning": begin exactly with "We'll keep your current short style, tightening the sides and leaving the top even and easy to maintain, without chasing extra volume." and then explain the small chosen tweaks.`;

            const modeRules = {
              adjust: adjustRules,
              change:
                "MODE: CHANGE LOOK. The client wants a meaningful transformation from the previous haircut. Use the previous cut ONLY as a starting reference of what they're moving away from. The new recommendation MUST be visibly different (length, silhouette, fade, or styling direction), while still respecting the realism rules and the consultation answers.",
              keep: "MODE: KEEP. (Should not reach AI — handled in UI.)",
            } as const;
            returningBlock = `

RETURNING CUSTOMER CONTEXT (use this to anchor the recommendation):
- Previous haircut on file: "${returning.previousHaircut}"
- Previous beard recommendation: "${returning.previousBeard ?? "n/a"}"
- Previous recommended products:
${productsList || "- (none)"}

${modeRules[returning.mode]}

In "reasoning", briefly state how the new recommendation relates to the previous one (kept, refined, or changed) and why.`;
          }

          // Build a history-pattern summary so the AI can reward repeats or push variety
          let historyBlock = "";
          if (history && history.length >= 2) {
            const items = history.map((h) => {
              const prods = (h.recommended_products ?? [])
                .map((rp) => rp.products)
                .filter((p): p is { name: string; brand: string | null; category: string } => !!p);
              return {
                date: new Date(h.created_at).toISOString().slice(0, 10),
                haircut: h.haircut_recommendation,
                beard: h.beard_recommendation,
                products: prods,
              };
            });

            // Cheap similarity: normalize haircut text and compare token overlap
            const tokens = (s: string) =>
              new Set(
                (s || "")
                  .toLowerCase()
                  .replace(/[^a-záéíóúñ ]/gi, " ")
                  .split(/\s+/)
                  .filter((w) => w.length > 3),
              );
            const a = tokens(items[0].haircut);
            let totalOverlap = 0;
            let comparisons = 0;
            for (let i = 1; i < items.length; i++) {
              const b = tokens(items[i].haircut);
              const inter = [...a].filter((x) => b.has(x)).length;
              const union = new Set([...a, ...b]).size || 1;
              totalOverlap += inter / union;
              comparisons++;
            }
            const avgSimilarity = comparisons ? totalOverlap / comparisons : 0;

            // Aggregate product preferences (categories repeated)
            const catCount: Record<string, number> = {};
            const productNameCount: Record<string, number> = {};
            for (const it of items) {
              for (const p of it.products) {
                catCount[p.category] = (catCount[p.category] ?? 0) + 1;
                const key = `${p.brand ? p.brand + " — " : ""}${p.name}`;
                productNameCount[key] = (productNameCount[key] ?? 0) + 1;
              }
            }
            const favoriteCats = Object.entries(catCount)
              .sort((x, y) => y[1] - x[1])
              .slice(0, 3)
              .map(([c, n]) => `${c} (×${n})`);
            const repeatProducts = Object.entries(productNameCount)
              .filter(([, n]) => n >= 2)
              .sort((x, y) => y[1] - x[1])
              .slice(0, 4)
              .map(([k, n]) => `${k} (×${n})`);

            const pattern =
              avgSimilarity >= 0.45
                ? "REPEATER — the client tends to keep the same style. They like consistency."
                : avgSimilarity <= 0.15
                ? "VARIETY-SEEKER — the client changes style often. They enjoy trying new looks."
                : "MIXED — the client refines and occasionally evolves their style.";

            const patternRule =
              avgSimilarity >= 0.45
                ? "Because this client is a REPEATER, recommend an OPTIMIZED version of the style they keep choosing — same family of cut, but sharper execution (cleaner fade height, better neckline, slightly improved length balance, finishing product upgrade). Do NOT switch to a different style family unless the consultation explicitly asks for change. Acknowledge in 'reasoning' that you kept the established direction and what specifically you sharpened."
                : avgSimilarity <= 0.15
                ? "Because this client is a VARIETY-SEEKER, propose a style that is NOTABLY DIFFERENT from the most recent recommendation while still respecting realism, consultation, and returning-mode rules. Avoid repeating the exact silhouette of the last visit. Lean into a fresh angle (different fade height, new top length, new beard shape, or new finish)."
                : "Because this client has a MIXED pattern, default to refining the recent direction unless the consultation or returning-mode signals otherwise.";

            const historyList = items
              .map((it, idx) => `  ${idx + 1}. [${it.date}] ${it.haircut}`)
              .join("\n");

            historyBlock = `

CUSTOMER HISTORY (last ${items.length} recommendations, newest first):
${historyList}

PATTERN DETECTED: ${pattern}
- Average style similarity across visits: ${(avgSimilarity * 100).toFixed(0)}%
${favoriteCats.length ? `- Favorite product categories over time: ${favoriteCats.join(", ")}` : ""}
${repeatProducts.length ? `- Products repeatedly recommended: ${repeatProducts.join(", ")}` : ""}

HISTORY RULE (apply unless overridden by a STRONGER rule above — realism > consultation > returning-mode > history):
${patternRule}

When products fit, prefer ones from their favorite categories (and re-recommend repeat-products by ID if still in the catalog and still appropriate). In "reasoning", briefly mention the pattern you observed and how it shaped the choice.`;
          }

          // Client memory: highest-priority personalization. Relax influence when
          // the client explicitly wants a fresh change (intent or returning mode).
          const relaxMemory =
            consultation?.styleIntent === "fresh_change" ||
            returning?.mode === "change";
          const memoryBlock = buildMemoryPromptBlock(
            (client as unknown as { client_memory: ClientMemory | null }).client_memory ?? null,
            { language: lang, relax: relaxMemory },
          );

          const focusBlock = (() => {
            if (focus === "hair") {
              return lang === "es"
                ? `\n\nFOCO DEL ANÁLISIS: SOLO CABELLO.\n- Recomienda únicamente corte/estilo de cabello.\n- Para "beard_recommendation" devuelve EXACTAMENTE el string "N/A" (no analices la barba ni propongas cambios de barba).\n- Los productos sugeridos deben ser para cabello (no productos exclusivos de barba).`
                : `\n\nANALYSIS FOCUS: HAIR ONLY.\n- Only recommend a haircut/style.\n- For "beard_recommendation" return EXACTLY the string "N/A" (do not analyze beard or propose beard changes).\n- Suggested products must target hair (no beard-only products).`;
            }
            if (focus === "beard") {
              return lang === "es"
                ? `\n\nFOCO DEL ANÁLISIS: SOLO BARBA.\n- Recomienda únicamente forma/estilo/mantenimiento de barba.\n- Para "haircut_recommendation" devuelve EXACTAMENTE el string "N/A" (no analices ni propongas cambios de corte de cabello).\n- "current_style_summary" debe describir el estado actual de la BARBA.\n- Los productos sugeridos deben ser para barba (aceite, bálsamo, shampoo de barba, etc.).\n- Las reglas de densidad/línea capilar siguen siendo informativas pero NO recomiendes cortes de cabello.`
                : `\n\nANALYSIS FOCUS: BEARD ONLY.\n- Only recommend beard shape/style/maintenance.\n- For "haircut_recommendation" return EXACTLY the string "N/A" (do not analyze or propose haircut changes).\n- "current_style_summary" must describe the current BEARD state.\n- Suggested products must target beard care (oil, balm, beard wash, etc.).\n- Hair density/hairline rules remain informative but DO NOT recommend a haircut.`;
            }
            return lang === "es"
              ? `\n\nFOCO DEL ANÁLISIS: CABELLO + BARBA.\n- Recomienda corte/estilo de cabello Y forma de barba, ambos con la misma calidad y nivel de detalle.\n- Los productos sugeridos pueden cubrir tanto cabello como barba según necesidades.`
              : `\n\nANALYSIS FOCUS: HAIR + BEARD.\n- Recommend BOTH a haircut/style AND a beard shape, with equal depth and care.\n- Suggested products may cover hair and beard based on the client's needs.`;
          })();

          const userPrompt = `Customer notes: ${client.notes || "None"}
Hair type on file: ${client.hair_type || "Unknown"}
Beard type on file: ${client.beard_type || "Unknown"}
${memoryBlock}${focusBlock}${consultationBlock}${returningBlock}${historyBlock}

Available products (you may ONLY recommend from this list):
${JSON.stringify(productCatalog, null, 2)}`;

          const aiRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${LOVABLE_API_KEY}`,
            },
            body: JSON.stringify({
              model: "google/gemini-2.5-flash",
              messages: [
                { role: "system", content: systemPrompt },
                {
                  role: "user",
                  content: [
                    { type: "text", text: userPrompt },
                    {
                      type: "image_url",
                      image_url: { url: `data:${mimeType};base64,${imageBase64}` },
                    },
                  ],
                },
              ],
              tools: [
                {
                  type: "function",
                  function: {
                    name: "submit_recommendation",
                    description: "Submit the barber recommendation",
                    parameters: {
                      type: "object",
                      properties: {
                        haircut_recommendation: { type: "string" },
                        beard_recommendation: { type: "string" },
                        facial_analysis: { type: "string" },
                        hair_analysis: { type: "string", description: "MUST explicitly mention observed density, hairline, length, texture and color" },
                        reasoning: { type: "string", description: "MUST explain how density, hairline, length, texture, color and consultation length/color intent drove the choice" },
                        hair_density: {
                          type: "string",
                          enum: ["very_low", "low", "medium", "high"],
                          description: "Default to medium when uncertain. Only use 'high' with clear evidence of thick coverage.",
                        },
                        hairline: {
                          type: "string",
                          enum: ["normal", "mild_recession", "strong_recession"],
                          description: "Use 'mild_recession' if the forehead looks visibly larger or temples are pulling back.",
                        },
                        hair_length: {
                          type: "string",
                          enum: ["short", "medium", "long"],
                          description: "Observed CURRENT hair length, not the target.",
                        },
                        hair_texture: {
                          type: "string",
                          enum: ["straight", "wavy", "curly", "coily"],
                          description: "Natural texture visible in the photo (ignore styling).",
                        },
                        current_hair_color: {
                          type: "string",
                          description: "Short natural-language description of the current hair color in the response language.",
                        },
                        current_style_summary: {
                          type: "string",
                          description: "One sentence describing the real current visible haircut state from the photo only.",
                        },
                        requires_volume_on_top: {
                          type: "boolean",
                          description: "True ONLY if the recommended cut depends on volume on top. Must be false unless density is high (or medium with normal hairline).",
                        },
                        adjustment_actions: {
                          type: "array",
                          items: {
                            type: "string",
                            enum: ["cleaner_fade", "shorter_sides", "even_top", "better_beard_definition", "improved_maintenance"],
                          },
                          description: "Allowed micro-adjustments only. Required in adjust mode.",
                        },
                        recommended_product_ids: {
                          type: "array",
                          items: { type: "string" },
                          description: "Product IDs from the catalog only",
                        },
                        product_reasons: {
                          type: "object",
                          description: "Map of product_id -> personalized sales pitch",
                          additionalProperties: {
                            type: "object",
                            properties: {
                              barber_pitch: { type: "string", description: "Short persuasive one-liner the barber would say at the chair" },
                              why_for_client: { type: "string", description: "Why this product fits THIS specific client" },
                              when_to_use: { type: "string", description: "When during the day/week to use it" },
                              how_to_use: { type: "string", description: "Simple application instructions" },
                              result: { type: "string", description: "The look, finish, or benefit it delivers" },
                            },
                            required: ["barber_pitch", "why_for_client", "when_to_use", "how_to_use", "result"],
                          },
                        },
                        evolution_plan: {
                          type: "object",
                          description: "Realistic 3-step style progression plan for this client.",
                          properties: {
                            current: {
                              type: "object",
                              properties: {
                                title: { type: "string" },
                                description: { type: "string" },
                              },
                              required: ["title", "description"],
                            },
                            next_visit: {
                              type: "object",
                              properties: {
                                title: { type: "string" },
                                description: { type: "string" },
                              },
                              required: ["title", "description"],
                            },
                            ideal: {
                              type: ["object", "null"],
                              properties: {
                                title: { type: "string" },
                                description: { type: "string" },
                              },
                              required: ["title", "description"],
                            },
                            timeline_note: { type: ["string", "null"] },
                          },
                          required: ["current", "next_visit", "ideal", "timeline_note"],
                        },
                      },
                      required: [
                        "haircut_recommendation",
                        "beard_recommendation",
                        "facial_analysis",
                        "hair_analysis",
                        "reasoning",
                        "hair_density",
                        "hairline",
                        "hair_length",
                        "hair_texture",
                        "current_hair_color",
                        "current_style_summary",
                        "requires_volume_on_top",
                        "adjustment_actions",
                        "recommended_product_ids",
                        "product_reasons",
                        "evolution_plan",
                      ],
                    },
                  },
                },
              ],
              tool_choice: { type: "function", function: { name: "submit_recommendation" } },
            }),
          });

          if (!aiRes.ok) {
            const errText = await aiRes.text();
            console.error("AI Gateway error:", aiRes.status, errText);
            if (aiRes.status === 429) return new Response("AI rate limit reached. Try again shortly.", { status: 429 });
            if (aiRes.status === 402) return new Response("AI credits exhausted. Add credits in Lovable Cloud → AI.", { status: 402 });
            return new Response("AI service error", { status: 502 });
          }

          const aiJson = await aiRes.json();
          const toolCall = aiJson.choices?.[0]?.message?.tool_calls?.[0];
          if (!toolCall) {
            console.error("No tool call:", JSON.stringify(aiJson));
            return new Response("AI returned no recommendation", { status: 502 });
          }

          const result: AnalysisResult = JSON.parse(toolCall.function.arguments);
          // PASS 1: normalize the analysis (downgrade density/hairline based on visual cues).
          const normalizedNotes = normalizeAnalysisResult(result);
          const mode = returning?.mode;

          // PASS 2: scan for contradictions in the corrected analysis + final user-visible text.
          // Skip hair-related validations entirely when the analysis focus is beard-only,
          // because the haircut field is intentionally "N/A" and density/hairline rules
          // don't apply to a beard recommendation.
          const validationConflicts = focus === "beard"
            ? []
            : getValidationConflicts(result, { mode, language: lang });

          if (normalizedNotes.length > 0 || validationConflicts.length > 0) {
            console.warn("[analyze-photo] recommendation normalized", {
              normalizedNotes,
              validationConflicts,
              haircut: result.haircut_recommendation,
              hair_density: result.hair_density,
              hairline: result.hairline,
              mode,
              focus,
            });
          }

          if (validationConflicts.length > 0) {
            // PASS 3: rebuild user-visible fields deterministically from the corrected analysis.
            applyFallbackRecommendation(result, lang, mode);
            result.requires_volume_on_top = false;

            // PASS 4: re-scan to confirm no banned phrasing remains. If still bad, hard-overwrite.
            const flags = deriveProfileFlags(result, mode);
            const remaining = scanFinalTextForVolumeViolations(result, flags);
            if (remaining.length > 0) {
              console.error("[analyze-photo] post-fallback contradiction; forcing safe minimum", remaining);
              result.haircut_recommendation = lang === "es"
                ? "Crew cut corto con degradado bajo y acabado mate. Limpio y realista para tu densidad actual, sin volumen arriba."
                : "Short crew cut with a low fade and matte finish. Clean and realistic for your current density, no top volume.";
              result.reasoning = getRequiredAdjustTone(lang);
            }
          }

          // Enforce focus on the final user-visible fields. The AI is instructed to
          // return "N/A" for the unused side, but we hard-enforce it here so the UI
          // always shows a clean, predictable result.
          if (!wantsHair) {
            result.haircut_recommendation = "N/A";
            result.requires_volume_on_top = false;
            result.adjustment_actions = [];
          }
          if (!wantsBeard) {
            result.beard_recommendation = "N/A";
          }

          // 6. Filter recommended IDs to only valid product IDs
          const validIds = new Set(productCatalog.map((p) => p.id));
          const safeIds = (result.recommended_product_ids || []).filter((id) => validIds.has(id));

          // 6. Persist
          const { data: rec, error: recErr } = await supabaseAdmin
            .from("ai_recommendations")
            .insert({
              client_id: clientId,
              photo_id: photoId,
              analysis_focus: focus,
              haircut_recommendation: result.haircut_recommendation,
              beard_recommendation: result.beard_recommendation,
              facial_analysis: result.facial_analysis,
              hair_analysis: result.hair_analysis,
              reasoning: result.reasoning,
              raw_response: {
                parsed: result,
                raw: aiJson,
                analysis_focus: focus,
                returning_mode: returning?.mode ?? null,
                previous_haircut: returning?.previousHaircut ?? null,
                previous_beard: returning?.previousBeard ?? null,
              } as unknown as Database["public"]["Tables"]["ai_recommendations"]["Insert"]["raw_response"],
              created_by: userId,
            } as never)
            .select()
            .single();
          if (recErr) {
            console.error("Insert recommendation error:", recErr);
            return new Response("Failed to save recommendation", { status: 500 });
          }

          if (safeIds.length > 0) {
            const rows = safeIds.map((pid) => {
              const pitch = result.product_reasons?.[pid];
              return {
                recommendation_id: rec.id,
                product_id: pid,
                reason: pitch ? JSON.stringify(pitch) : null,
              };
            });
            await supabaseAdmin.from("recommended_products").insert(rows);
          }

          // Persist consultation answers as STRUCTURED JSON on the client record.
          // Previously this was appended as a raw string into clients.notes — that
          // produced an ugly concatenated subtitle on the customer profile and was
          // not cleared by "delete all analysis history".
          if (consultation) {
            const summaryPayload = {
              styleIntent: consultation.styleIntent,
              styleIntentDetail: consultation.styleIntentDetail ?? null,
              context: consultation.context,
              maintenance: consultation.maintenance,
              direction: consultation.direction,
              directionDetail: consultation.directionDetail ?? null,
              lengthChange: consultation.lengthChange ?? null,
              colorIntent: consultation.colorIntent ?? null,
              language: lang,
              recordedAt: new Date().toISOString(),
            };
            await supabaseAdmin
              .from("clients")
              .update({ consultation_summary: summaryPayload })
              .eq("id", clientId);
          }

          // Update Client Memory from this analysis. Memory learns repeated
          // preferences and feeds back into the next prompt as highest-priority
          // personalization. Manual overrides set by admin/barber win.
          try {
            const prevMemory =
              ((client as unknown as { client_memory: ClientMemory | null }).client_memory) ?? null;
            const nextMemory = updateMemoryFromAnalysis(prevMemory, {
              haircut_recommendation: result.haircut_recommendation,
              beard_recommendation: result.beard_recommendation,
              observed_length: result.hair_length,
              consultation_maintenance: consultation?.maintenance ?? null,
              consultation_length: consultation?.lengthChange ?? null,
              consultation_intent: consultation?.styleIntent ?? null,
              returning_mode: returning?.mode ?? null,
              volume_required: !!result.requires_volume_on_top,
              hair_density: result.hair_density,
              hairline: result.hairline,
            });
            await supabaseAdmin
              .from("clients")
              .update({ client_memory: nextMemory } as never)
              .eq("id", clientId);
            if (process.env.NODE_ENV !== "production") {
              console.log("[client-memory] updated", {
                clientId,
                preferred_style: nextMemory.preferred_style,
                preferred_length: nextMemory.preferred_length,
                maintenance_preference: nextMemory.maintenance_preference,
                volume_preference: nextMemory.volume_preference,
                beard_preference: nextMemory.beard_preference,
                change_behavior: nextMemory.change_behavior,
                total_analyses: nextMemory.total_analyses,
              });
            }
          } catch (memErr) {
            console.error("[client-memory] update failed:", memErr);
          }

          return Response.json({ recommendationId: rec.id });
        } catch (err) {
          console.error("analyze-photo error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
