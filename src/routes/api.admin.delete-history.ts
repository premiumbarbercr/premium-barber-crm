import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

type Scope = "single_recommendation" | "all_recommendations" | "visits" | "all_history";

export const Route = createFileRoute("/api/admin/delete-history")({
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

          // SERVER-SIDE admin enforcement
          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", userId);
          const isAdmin = roles?.some((r) => r.role === "admin");
          if (!isAdmin) return new Response("Forbidden: admin only", { status: 403 });

          const body = await request.json();
          const { scope, clientId, recommendationId } = body as {
            scope: Scope;
            clientId: string;
            recommendationId?: string;
          };

          if (!clientId) return new Response("Missing clientId", { status: 400 });
          if (!["single_recommendation", "all_recommendations", "visits", "all_history"].includes(scope)) {
            return new Response("Invalid scope", { status: 400 });
          }

          const deleteRecommendationsByIds = async (recIds: string[]) => {
            if (recIds.length === 0) return;
            // Children first to avoid FK issues
            await supabaseAdmin.from("recommended_products").delete().in("recommendation_id", recIds);
            await supabaseAdmin.from("product_sales").delete().in("recommendation_id", recIds);
            await supabaseAdmin.from("ai_recommendations").delete().in("id", recIds);
          };

          const deleteAllRecommendationsForClient = async () => {
            const { data: recs } = await supabaseAdmin
              .from("ai_recommendations")
              .select("id")
              .eq("client_id", clientId);
            const ids = (recs ?? []).map((r) => r.id);
            await deleteRecommendationsByIds(ids);
          };

          const deleteVisits = async () => {
            // product_sales reference visit_id; null them out (visit_id is nullable)
            await supabaseAdmin
              .from("product_sales")
              .update({ visit_id: null })
              .eq("client_id", clientId);
            await supabaseAdmin
              .from("ai_recommendations")
              .update({ visit_id: null })
              .eq("client_id", clientId);
            await supabaseAdmin
              .from("client_photos")
              .update({ visit_id: null })
              .eq("client_id", clientId);
            await supabaseAdmin.from("visits").delete().eq("client_id", clientId);
          };

          // Clears consultation/onboarding summary AND learned client_memory,
          // and strips any legacy "[Consulta inicial …]" / "[Initial consultation …]"
          // blocks that were historically appended into clients.notes.
          const clearConsultationSummary = async () => {
            const { data: c } = await supabaseAdmin
              .from("clients")
              .select("notes")
              .eq("id", clientId)
              .maybeSingle();
            const cleanedNotes =
              c?.notes
                ?.replace(/\n*\[(Consulta inicial|Initial consultation)[^\]]*\][^\n]*/g, "")
                .trim() || null;
            await supabaseAdmin
              .from("clients")
              .update({
                consultation_summary: null,
                notes: cleanedNotes,
                client_memory: null,
              } as never)
              .eq("id", clientId);
          };

          if (scope === "single_recommendation") {
            if (!recommendationId) return new Response("Missing recommendationId", { status: 400 });
            // Confirm it belongs to this client
            const { data: rec } = await supabaseAdmin
              .from("ai_recommendations")
              .select("id, client_id")
              .eq("id", recommendationId)
              .maybeSingle();
            if (!rec || rec.client_id !== clientId) {
              return new Response("Recommendation not found for this client", { status: 404 });
            }
            await deleteRecommendationsByIds([recommendationId]);
          } else if (scope === "all_recommendations") {
            await deleteAllRecommendationsForClient();
            await clearConsultationSummary();
          } else if (scope === "visits") {
            await deleteVisits();
          } else if (scope === "all_history") {
            await deleteAllRecommendationsForClient();
            await deleteVisits();
            await clearConsultationSummary();
          }

          console.log("[delete-history] completed", { scope, clientId, recommendationId });
          return Response.json({ ok: true, scope });
        } catch (err) {
          console.error("delete-history error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
