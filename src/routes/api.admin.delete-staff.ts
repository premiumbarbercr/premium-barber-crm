import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

type Mode = "soft" | "hard";

export const Route = createFileRoute("/api/admin/delete-staff")({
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
          const callerId = claims?.claims?.sub;
          if (!callerId) return new Response("Unauthorized", { status: 401 });

          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", callerId);
          const isAdmin = roles?.some((r) => r.role === "admin");
          if (!isAdmin) return new Response("Forbidden: admin only", { status: 403 });

          const body = await request.json();
          const { user_id, mode } = body as { user_id: string; mode: Mode };

          if (!user_id) return new Response("Missing user_id", { status: 400 });
          if (!["soft", "hard"].includes(mode)) {
            return new Response("Invalid mode", { status: 400 });
          }
          if (user_id === callerId) {
            return new Response("Cannot delete your own account", { status: 400 });
          }

          if (mode === "soft") {
            // Soft delete: deactivate + mark deleted_at/by. Preserves history.
            const { error: updErr } = await supabaseAdmin
              .from("barbers")
              .update({
                is_active: false,
                deleted_at: new Date().toISOString(),
                deleted_by: callerId,
                last_updated_by: callerId,
              } as never)
              .eq("id", user_id);
            if (updErr) {
              console.error("[delete-staff soft] update error:", updErr);
              return new Response(updErr.message, { status: 500 });
            }
            // Revoke ability to log in by signing out and disabling auth user
            // We "ban" the user by updating with a far-future ban duration.
            try {
              await supabaseAdmin.auth.admin.updateUserById(user_id, {
                ban_duration: "876000h", // ~100 years
              } as never);
            } catch (e) {
              console.warn("[delete-staff soft] ban warn:", e);
            }
            console.log("[delete-staff] soft", { user_id, by: callerId });
            return Response.json({ ok: true, mode: "soft" });
          }

          // Hard delete: only allowed if no historical data exists.
          const [visits, sales, recs, photos] = await Promise.all([
            supabaseAdmin.from("visits").select("id", { count: "exact", head: true }).eq("barber_id", user_id),
            supabaseAdmin.from("product_sales").select("id", { count: "exact", head: true }).eq("sold_by", user_id),
            supabaseAdmin.from("ai_recommendations").select("id", { count: "exact", head: true }).eq("created_by", user_id),
            supabaseAdmin.from("client_photos").select("id", { count: "exact", head: true }).eq("uploaded_by", user_id),
          ]);

          const total =
            (visits.count ?? 0) +
            (sales.count ?? 0) +
            (recs.count ?? 0) +
            (photos.count ?? 0);

          if (total > 0) {
            return new Response("HAS_HISTORY", { status: 409 });
          }

          // Safe to hard-delete: remove roles, barber row, then auth user
          await supabaseAdmin.from("user_roles").delete().eq("user_id", user_id);
          await supabaseAdmin.from("barbers").delete().eq("id", user_id);
          const { error: delAuthErr } = await supabaseAdmin.auth.admin.deleteUser(user_id);
          if (delAuthErr) {
            console.error("[delete-staff hard] auth delete error:", delAuthErr);
            return new Response(delAuthErr.message, { status: 500 });
          }

          console.log("[delete-staff] hard", { user_id, by: callerId });
          return Response.json({ ok: true, mode: "hard" });
        } catch (err) {
          console.error("delete-staff error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
