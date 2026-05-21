import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

type Body = {
  haircut: string;
  category: string;
  tags: string[];
  hair_length: "short" | "medium" | "long" | "any";
  hair_texture: "straight" | "wavy" | "curly" | "coily" | "any";
  color_tone: "none" | "natural" | "modern" | "bold" | "any";
  hair_density?: "low" | "medium" | "high" | "any";
  hairline?: "normal" | "receding" | "any";
  count?: number;
};

const ALLOWED_LENGTHS = new Set(["short", "medium", "long", "any"]);
const ALLOWED_TEXTURES = new Set(["straight", "wavy", "curly", "coily", "any"]);
const ALLOWED_COLORS = new Set(["none", "natural", "modern", "bold", "any"]);
const ALLOWED_DENSITY = new Set(["low", "medium", "high", "any"]);
const ALLOWED_HAIRLINE = new Set(["normal", "receding", "any"]);

export const Route = createFileRoute("/api/generate-style-reference")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          // Auth: must be logged-in barber/admin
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

          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", userId);
          const allowed = roles?.some((r) => r.role === "admin" || r.role === "barber");
          if (!allowed) return new Response("Forbidden", { status: 403 });

          const raw = (await request.json()) as Body;
          if (!raw.haircut || !raw.category) {
            return new Response("Missing fields", { status: 400 });
          }
          const haircut = String(raw.haircut).slice(0, 500);
          const category = String(raw.category).slice(0, 80).replace(/[^a-z0-9_]/gi, "");
          const tags = Array.isArray(raw.tags) ? raw.tags.slice(0, 10).map((s) => String(s).slice(0, 40).replace(/[^a-z0-9_]/gi, "")) : [];
          const hair_length = ALLOWED_LENGTHS.has(raw.hair_length) ? raw.hair_length : "any";
          const hair_texture = ALLOWED_TEXTURES.has(raw.hair_texture) ? raw.hair_texture : "any";
          const color_tone = ALLOWED_COLORS.has(raw.color_tone) ? raw.color_tone : "any";
          const hair_density = raw.hair_density && ALLOWED_DENSITY.has(raw.hair_density) ? raw.hair_density : "any";
          const hairline = raw.hairline && ALLOWED_HAIRLINE.has(raw.hairline) ? raw.hairline : "any";
          const count = Math.min(Math.max(Number(raw.count) || 1, 1), 4);

          const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
          if (!LOVABLE_API_KEY) return new Response("AI not configured", { status: 500 });

          const colorClause =
            color_tone === "none" || color_tone === "any"
              ? ""
              : color_tone === "natural"
                ? " with a natural hair color refresh"
                : color_tone === "modern"
                  ? " with subtle modern color highlights"
                  : " with a bold contemporary hair color";

          const lengthClause =
            hair_length === "any"
              ? ""
              : hair_length === "short"
                ? " short length"
                : hair_length === "medium"
                  ? " medium length"
                  : " long length";

          const textureClause =
            hair_texture === "any" ? "" : ` ${hair_texture} hair texture`;

          // Strict realism: the generated reference MUST match the client's hair conditions.
          const densityClause =
            hair_density === "low"
              ? " with visibly LOW hair density (thinner coverage on top, scalp slightly visible — never thick)"
              : hair_density === "high"
                ? " with HIGH hair density (thick, full coverage)"
                : hair_density === "medium"
                  ? " with medium hair density"
                  : "";

          const hairlineClause =
            hairline === "receding"
              ? " AND a clearly RECEDING hairline (visible temple recession / M-shape, higher forehead). The style must be designed to flatter a receding hairline. Do NOT show a perfect intact hairline."
              : hairline === "normal"
                ? " with a normal intact hairline"
                : "";

          const promptBase = `Premium barbershop reference photograph: a man with a ${category.replace(/_/g, " ")} haircut${lengthClause}${textureClause}${densityClause}${hairlineClause}${colorClause}. The cut is: ${haircut}. Studio lighting, neutral background, sharp focus on the hairstyle, high-end editorial style, no text, no watermark, photorealistic. The reference must look REALISTIC and ACHIEVABLE for a real client with these exact hair conditions — do not idealize density or hairline.`;

          const created: Array<Record<string, unknown>> = [];

          for (let i = 0; i < count; i++) {
            const variation = i === 0 ? "front view" : i === 1 ? "three-quarter side view" : i === 2 ? "left profile view" : "right profile view";
            const prompt = `${promptBase} ${variation}.`;

            const aiRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${LOVABLE_API_KEY}`,
              },
              body: JSON.stringify({
                model: "google/gemini-2.5-flash-image",
                messages: [{ role: "user", content: prompt }],
                modalities: ["image", "text"],
              }),
            });

            if (!aiRes.ok) {
              console.warn("[generate-style-reference] AI error", aiRes.status, await aiRes.text());
              continue;
            }
            const aiJson = await aiRes.json();
            const dataUrl: string | undefined = aiJson?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
            if (!dataUrl?.startsWith("data:image/")) {
              console.warn("[generate-style-reference] no image in response");
              continue;
            }

            const m = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
            if (!m) continue;
            const mime = m[1];
            const ext = mime.split("/")[1].replace("+xml", "");
            const b64 = m[2];
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

            const filename = `ai/${category}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
            const { error: upErr } = await supabaseAdmin.storage
              .from("style-references")
              .upload(filename, bytes, { contentType: mime, upsert: false });
            if (upErr) {
              console.warn("[generate-style-reference] upload error", upErr);
              continue;
            }

            const { data: row, error: insErr } = await supabaseAdmin
              .from("style_references")
              .insert({
                title: haircut.slice(0, 120),
                storage_path: filename,
                source: "ai_generated",
                category,
                hair_length,
                hair_texture,
                color_tone,
                hair_density,
                hairline,
                realism_level: "realistic",
                tags,
                created_by: userId,
                submitted_by: userId,
                status: "approved",
                approved_at: new Date().toISOString(),
              })
              .select("id, title, storage_path, category, hair_length, hair_texture, color_tone, hair_density, hairline, realism_level, tags, source")
              .single();
            if (insErr) {
              console.warn("[generate-style-reference] insert error", insErr);
              continue;
            }
            created.push(row);
          }

          return Response.json({ references: created });
        } catch (e) {
          console.error("[generate-style-reference] unexpected", e);
          return new Response("Internal error", { status: 500 });
        }
      },
    },
  },
});
