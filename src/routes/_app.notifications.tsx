import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Check, CheckCheck, Bell } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/notifications")({
  component: NotificationsPage,
});

interface Row {
  id: string;
  type: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
  user_id?: string;
}

function NotificationsPage() {
  const t = useT();
  const { user, hasRole } = useAuth();
  const qc = useQueryClient();
  const admin = hasRole("admin");
  const [scope, setScope] = useState<"mine" | "all">("mine");

  const { data: rows, isLoading } = useQuery({
    queryKey: ["notifications-page", user?.id, admin ? scope : "mine"],
    enabled: !!user?.id,
    queryFn: async (): Promise<Row[]> => {
      let q = supabase
        .from("notifications")
        .select("id, type, title, body, read_at, created_at, user_id")
        .order("created_at", { ascending: false })
        .limit(200);
      if (!admin || scope === "mine") {
        q = q.eq("user_id", user!.id);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const markOne = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications-page", user?.id] });
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
  });

  const markAll = useMutation({
    mutationFn: async () => {
      let q = supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .is("read_at", null);
      if (!admin || scope === "mine") {
        q = q.eq("user_id", user!.id);
      }
      const { error } = await q;
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications-page", user?.id] });
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
  });

  if (!user) return <Navigate to="/login" />;

  const unread = (rows ?? []).filter((r) => !r.read_at).length;

  return (
    <div>
      <PageHeader
        title={t("notif_title")}
        subtitle={t("notif_subtitle")}
        actions={
          <div className="flex items-center gap-2">
            {admin && (
              <div className="flex items-center rounded-md border border-border overflow-hidden">
                <button
                  type="button"
                  onClick={() => setScope("mine")}
                  className={cn(
                    "text-xs px-3 py-1.5 transition-colors",
                    scope === "mine"
                      ? "bg-gold text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t("notif_scope_mine")}
                </button>
                <button
                  type="button"
                  onClick={() => setScope("all")}
                  className={cn(
                    "text-xs px-3 py-1.5 transition-colors",
                    scope === "all"
                      ? "bg-gold text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t("notif_scope_all")}
                </button>
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => markAll.mutate()}
              disabled={unread === 0 || markAll.isPending}
            >
              <CheckCheck className="h-4 w-4 mr-2" />
              {t("notif_markAll")}
            </Button>
          </div>
        }
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
      ) : (rows ?? []).length === 0 ? (
        <Card className="p-10 text-center bg-card border-border">
          <Bell className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
          <p className="text-sm text-muted-foreground">{t("notif_empty")}</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {(rows ?? []).map((n) => (
            <Card
              key={n.id}
              className={cn(
                "p-4 bg-card border-border flex items-start justify-between gap-3",
                !n.read_at && "border-gold/30 bg-gold/5",
              )}
            >
              <div className="min-w-0">
                <div className="text-sm text-foreground">{n.title}</div>
                {n.body && (
                  <div className="text-xs text-muted-foreground mt-1">{n.body}</div>
                )}
                <div className="text-[10px] text-muted-foreground mt-2">
                  {new Date(n.created_at).toLocaleString()}
                </div>
              </div>
              {!n.read_at && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => markOne.mutate(n.id)}
                  disabled={markOne.isPending}
                >
                  <Check className="h-3.5 w-3.5 mr-1" /> {t("notif_markOne")}
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
