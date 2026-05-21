import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

export const Route = createFileRoute("/api/admin/create-staff")({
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

          // Verify caller is admin
          const { data: roles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", userId);
          const isAdmin = roles?.some((r) => r.role === "admin");
          if (!isAdmin) return new Response("Forbidden: admin only", { status: 403 });

          const body = await request.json();
          const { email, password, full_name, role } = body as {
            email: string;
            password: string;
            full_name: string;
            role: "admin" | "barber" | "receptionist";
          };

          if (!email || !password || !full_name || !role) {
            return new Response("Missing fields", { status: 400 });
          }
          if (!["admin", "barber", "receptionist"].includes(role)) {
            return new Response("Invalid role", { status: 400 });
          }
          if (password.length < 8) {
            return new Response("Password must be at least 8 characters", { status: 400 });
          }

          // Create the auth user
          const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name, role },
          });
          if (createErr) {
            console.error("createUser error:", createErr);
            return new Response(createErr.message || "Failed to create user", { status: 400 });
          }

          // The on_auth_user_created trigger creates barber row + role.
          // But for safety (and to override role), upsert role explicitly.
          const newUserId = created.user!.id;
          // Replace any auto-created roles with the requested one
          await supabaseAdmin.from("user_roles").delete().eq("user_id", newUserId);
          const { error: roleErr } = await supabaseAdmin
            .from("user_roles")
            .insert({ user_id: newUserId, role });
          if (roleErr) {
            console.error("role insert error:", roleErr);
          }

          // Ensure barber profile name is correct
          await supabaseAdmin.from("barbers").update({ full_name, email }).eq("id", newUserId);

          return Response.json({ id: newUserId, email, role });
        } catch (err) {
          console.error("create-staff error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
