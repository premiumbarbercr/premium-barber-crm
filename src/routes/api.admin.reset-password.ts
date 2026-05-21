import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

export const Route = createFileRoute("/api/admin/reset-password")({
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

          // Verify caller is admin
          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", callerId);
          const isAdmin = roles?.some((r) => r.role === "admin");
          if (!isAdmin) return new Response("Forbidden: admin only", { status: 403 });

          const body = await request.json();
          const { user_id, password, force_change } = body as {
            user_id: string;
            password: string;
            force_change?: boolean;
          };

          if (!user_id || !password) {
            return new Response("Missing fields", { status: 400 });
          }
          if (password.length < 8) {
            return new Response("Password must be at least 8 characters", { status: 400 });
          }

          // Update password via admin API. Never echoed back.
          const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(user_id, {
            password,
          });
          if (updErr) {
            console.error("reset-password updateUserById error:", updErr);
            return new Response(updErr.message || "Failed to reset password", { status: 400 });
          }

          // Persist force-change flag
          await supabaseAdmin
            .from("barbers")
            .update({
              must_change_password: !!force_change,
              last_updated_by: callerId,
            })
            .eq("id", user_id);

          // Do NOT return the password.
          return Response.json({ success: true, force_change: !!force_change });
        } catch (err) {
          console.error("reset-password error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
