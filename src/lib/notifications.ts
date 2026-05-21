import { supabase } from "@/integrations/supabase/client";

export interface NotifyArgs {
  user_id: string;
  type: string;
  title: string;
  body?: string | null;
  data?: Record<string, unknown> | null;
}

/**
 * Best-effort notification insert. Failures are logged but never thrown,
 * so they don't block the primary action (e.g. confirming a sale).
 */
export async function notifyUser(args: NotifyArgs): Promise<void> {
  if (!args.user_id) return;
  const { error } = await supabase.from("notifications").insert({
    user_id: args.user_id,
    type: args.type,
    title: args.title,
    body: args.body ?? null,
    data: (args.data ?? null) as never,
  });
  if (error) {
    // eslint-disable-next-line no-console
    console.warn("[notifications] insert failed:", error.message);
  }
}
