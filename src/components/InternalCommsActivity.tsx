import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { es as esLocale, enUS } from "date-fns/locale";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT, useI18n } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Megaphone, Pencil, Archive } from "lucide-react";
import { cn } from "@/lib/utils";

interface ActivityRow {
  id: string;
  title: string;
  content: string;
  created_at: string;
  edited_at: string | null;
  archived_at: string | null;
  source: string | null;
  type: string;
  created_by: string | null;
  edited_by: string | null;
  archived_by: string | null;
}

/**
 * Shows internal-communication activity for a given user.
 * Reads are governed server-side by RLS — non-admins will only ever receive
 * messages they're allowed to see (visible_to_roles / visible_to_user_id /
 * archived hidden). Admins additionally see archived rows here.
 */
export function InternalCommsActivity({ userId }: { userId: string }) {
  const t = useT();
  const { lang } = useI18n();
  const { hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const dateLocale = lang === "en" ? enUS : esLocale;

  const { data, isLoading } = useQuery({
    queryKey: ["ic_profile_activity", userId, isAdmin],
    enabled: !!userId,
    queryFn: async () => {
      // Authored OR edited OR archived by the target user
      const { data, error } = await supabase
        .from("internal_messages")
        .select("id,title,content,created_at,edited_at,archived_at,source,type,created_by,edited_by,archived_by")
        .or(`created_by.eq.${userId},edited_by.eq.${userId},archived_by.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as ActivityRow[];
    },
  });

  const rows = data ?? [];

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 mb-4">
        <Megaphone className="h-4 w-4 text-gold" />
        <h3 className="text-base font-medium">{t("ic_recentActivity")}</h3>
      </div>
      {isLoading ? (
        <div className="text-sm text-muted-foreground">{t("loading")}</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-muted-foreground">{t("ic_noActivity")}</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((m) => {
            const isAuthor = m.created_by === userId;
            const isEditor = m.edited_by === userId && !isAuthor;
            const isArchiver = m.archived_by === userId && !isAuthor && !isEditor;
            const action = isAuthor ? "created" : isEditor ? "edited" : isArchiver ? "archived" : "created";
            const when =
              action === "edited" && m.edited_at
                ? m.edited_at
                : action === "archived" && m.archived_at
                  ? m.archived_at
                  : m.created_at;
            return (
              <li
                key={`${m.id}-${action}`}
                className={cn(
                  "rounded-md border p-3 text-sm",
                  m.archived_at && "opacity-60",
                )}
              >
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  {action === "created" && (
                    <Badge variant="outline" className="text-[10px] gap-1">
                      <Megaphone className="h-3 w-3" />
                      {t("ic_newMessage")}
                    </Badge>
                  )}
                  {action === "edited" && (
                    <Badge variant="outline" className="text-[10px] gap-1">
                      <Pencil className="h-3 w-3" />
                      {t("ic_edited")}
                    </Badge>
                  )}
                  {action === "archived" && (
                    <Badge variant="outline" className="text-[10px] gap-1">
                      <Archive className="h-3 w-3" />
                      {t("ic_archived")}
                    </Badge>
                  )}
                  {m.archived_at && action !== "archived" && (
                    <Badge variant="outline" className="text-[10px] gap-1 text-muted-foreground">
                      <Archive className="h-3 w-3" />
                      {t("ic_archived")}
                    </Badge>
                  )}
                  <span className="ml-auto text-[11px] text-muted-foreground/70">
                    {formatDistanceToNow(new Date(when), { addSuffix: true, locale: dateLocale })}
                  </span>
                </div>
                <p className={cn(
                  "whitespace-pre-wrap break-words text-foreground/90",
                  m.archived_at && "line-through",
                )}>
                  {m.content}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
