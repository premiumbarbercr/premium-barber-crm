import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

export const Route = createFileRoute("/api/suggest-style-tags")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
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

          const body = await request.json();
          const { imageBase64, mimeType } = body as {
            imageBase64: string;
            mimeType: string;
          };
          if (!imageBase64 || !mimeType) {
            return new Response("Missing fields", { status: 400 });
          }

          const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
          if (!LOVABLE_API_KEY) return new Response("AI not configured", { status: 500 });

          const aiRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${LOVABLE_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "google/gemini-3-flash-preview",
              messages: [
                {
                  role: "system",
                  content:
                    "You are a barbershop style tagger. Analyze a haircut/style reference image and propose 5 to 8 short, lowercase, snake_case English tags useful for searching and AI recommendations. Examples: fade, textured, short, clean_neckline, modern, side_part, mid_fade, taper, fringe, beard_trim. Avoid sentences. Avoid duplicates.",
                },
                {
                  role: "user",
                  content: [
                    { type: "text", text: "Suggest tags for this style reference image." },
                    { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
                  ],
                },
              ],
              tools: [
                {
                  type: "function",
                  function: {
                    name: "return_tags",
                    description: "Return suggested style tags",
                    parameters: {
                      type: "object",
                      properties: {
                        tags: {
                          type: "array",
                          items: { type: "string" },
                          minItems: 3,
                          maxItems: 10,
                        },
                      },
                      required: ["tags"],
                      additionalProperties: false,
                    },
                  },
                },
              ],
              tool_choice: { type: "function", function: { name: "return_tags" } },
            }),
          });

          if (aiRes.status === 429) {
            return new Response(JSON.stringify({ error: "rate_limited" }), {
              status: 429,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (aiRes.status === 402) {
            return new Response(JSON.stringify({ error: "credits_exhausted" }), {
              status: 402,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (!aiRes.ok) {
            const t = await aiRes.text();
            console.error("[suggest-style-tags] gateway error", aiRes.status, t);
            return new Response("AI error", { status: 500 });
          }

          const aiJson = await aiRes.json();
          const call = aiJson?.choices?.[0]?.message?.tool_calls?.[0];
          let tags: string[] = [];
          try {
            const parsed = call?.function?.arguments
              ? JSON.parse(call.function.arguments)
              : null;
            if (Array.isArray(parsed?.tags)) tags = parsed.tags;
          } catch (e) {
            console.warn("[suggest-style-tags] parse error", e);
          }

          // Normalize: lowercase, snake_case, dedupe, strip empties
          const normalized = Array.from(
            new Set(
              tags
                .map((t) =>
                  String(t)
                    .trim()
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "_")
                    .replace(/^_+|_+$/g, "")
                )
                .filter((t) => t.length > 0 && t.length <= 32)
            )
          ).slice(0, 10);

          return Response.json({ tags: normalized });
        } catch (e) {
          console.error("[suggest-style-tags] unexpected", e);
          return new Response("Internal error", { status: 500 });
        }
      },
    },
  },
});
