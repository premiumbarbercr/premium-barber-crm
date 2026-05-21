import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const Route = createFileRoute("/api/bootstrap-admin")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const { email, password } = body as { email?: string; password?: string };

          if (!email || !password) {
            return new Response("Email and password required", { status: 400 });
          }
          if (password.length < 8) {
            return new Response("Password must be at least 8 characters", { status: 400 });
          }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return new Response("Invalid email", { status: 400 });
          }

          // Guard: only allowed if no users exist yet
          const { data: list, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
            page: 1,
            perPage: 1,
          });
          if (listErr) {
            console.error("listUsers error:", listErr);
            return new Response("Failed to verify user count", { status: 500 });
          }
          if ((list?.users?.length ?? 0) > 0) {
            return new Response("Bootstrap disabled: users already exist", { status: 403 });
          }

          // Create the admin user (trigger auto-creates barber row + admin role for first user)
          const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name: email.split("@")[0], role: "admin" },
          });
          if (createErr) {
            console.error("createUser error:", createErr);
            return new Response(createErr.message || "Failed to create user", { status: 400 });
          }

          const newUserId = created.user!.id;

          // Safety: ensure admin role exists (in case trigger logic changes)
          const { data: existingRoles } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", newUserId);
          const hasAdmin = existingRoles?.some((r) => r.role === "admin");
          if (!hasAdmin) {
            await supabaseAdmin.from("user_roles").delete().eq("user_id", newUserId);
            await supabaseAdmin
              .from("user_roles")
              .insert({ user_id: newUserId, role: "admin" });
          }

          return Response.json({ id: newUserId, email });
        } catch (err) {
          console.error("bootstrap-admin error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", {
            status: 500,
          });
        }
      },
    },
  },
});
