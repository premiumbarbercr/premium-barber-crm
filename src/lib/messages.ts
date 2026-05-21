import { supabase } from "@/integrations/supabase/client";

export type ThreadAnchor = {
  client_id: string;
  visit_id?: string | null;
  barber_id?: string | null;
  recommendation_id?: string | null;
};

/**
 * Get-or-create a message thread for a visit. We anchor 1 thread per visit
 * (DB unique index enforces it). When no visit exists yet, fall back to a
 * thread keyed by recommendation_id only.
 */
export async function ensureThread(anchor: ThreadAnchor): Promise<string> {
  const { client_id, visit_id, barber_id, recommendation_id } = anchor;

  if (visit_id) {
    const { data: existing } = await supabase
      .from("message_threads")
      .select("id")
      .eq("visit_id", visit_id)
      .maybeSingle();
    if (existing) return existing.id;
  } else if (recommendation_id) {
    const { data: existing } = await supabase
      .from("message_threads")
      .select("id")
      .is("visit_id", null)
      .eq("recommendation_id", recommendation_id)
      .maybeSingle();
    if (existing) return existing.id;
  }

  const { data, error } = await supabase
    .from("message_threads")
    .insert({
      client_id,
      visit_id: visit_id ?? null,
      barber_id: barber_id ?? null,
      recommendation_id: recommendation_id ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export type Role = "admin" | "barber" | "receptionist";

export function roleLabelKey(role: Role | string | null | undefined) {
  if (role === "admin") return "msg_role_admin" as const;
  if (role === "receptionist") return "msg_role_reception" as const;
  return "msg_role_barber" as const;
}
