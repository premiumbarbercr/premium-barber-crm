import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  applyManualOverrides,
  sanitizeOverridesInput,
  type ClientMemory,
} from "@/lib/client-memory";

// Admin/Barber endpoint to manually override personalization preferences.
// Manual overrides win over learned counters but counters keep accumulating.
export const Route = createFileRoute("/api/client-memory")({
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
          const { clientId, overrides } = body as {
            clientId?: string;
            overrides?: unknown;
          };
          if (!clientId) return new Response("Missing clientId", { status: 400 });

          const safeOverrides = sanitizeOverridesInput(overrides);

          const { data: c } = await supabaseAdmin
            .from("clients")
            .select("client_memory")
            .eq("id", clientId)
            .maybeSingle();
          if (!c) return new Response("Client not found", { status: 404 });

          const prev = (c as unknown as { client_memory: ClientMemory | null }).client_memory ?? null;
          const next = applyManualOverrides(prev, safeOverrides);

          const { error } = await supabaseAdmin
            .from("clients")
            .update({ client_memory: next } as never)
            .eq("id", clientId);
          if (error) {
            console.error("[client-memory] save error:", error);
            return new Response("Failed to save memory", { status: 500 });
          }

          return Response.json({ ok: true, memory: next });
        } catch (err) {
          console.error("client-memory error:", err);
          return new Response(err instanceof Error ? err.message : "Server error", { status: 500 });
        }
      },
    },
  },
});
