import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Bell, Check, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
  data: Record<string, unknown> | null;
}

export function NotificationsBell() {
  const { user, hasRole } = useAuth();
  const t = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const isAdmin = hasRole("admin");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const lastSeenIdRef = useRef<string | null>(null);

  const { data: rows } = useQuery({
    queryKey: ["notifications", user?.id, isAdmin ? scope : "mine"],
    enabled: !!user?.id,
    queryFn: async (): Promise<NotificationRow[]> => {
      let q = supabase
        .from("notifications")
        .select("id, type, title, body, read_at, created_at, data")
        .order("created_at", { ascending: false })
        .limit(30);
      if (!isAdmin || scope === "mine") {
        q = q.eq("user_id", user!.id);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as NotificationRow[];
    },
  });

  const unreadCount = useMemo(
    () => (rows ?? []).filter((r) => !r.read_at).length,
    [rows],
  );

  // Toast on new notification while online
  useEffect(() => {
    if (!rows || rows.length === 0) return;
    const newest = rows[0];
    if (lastSeenIdRef.current && lastSeenIdRef.current !== newest.id && !newest.read_at) {
      toast(newest.title, { description: newest.body ?? undefined });
    }
    lastSeenIdRef.current = newest.id;
  }, [rows]);

  // Realtime subscription — guarded against duplicate subscriptions
  // (React StrictMode double-mount, fast remounts, etc.)
  useEffect(() => {
    if (!user?.id) return;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      // Unique channel name per mount avoids "subscription already exists"
      const channelName = `notif:${user.id}:${Math.random().toString(36).slice(2, 10)}`;
      channel = supabase
        .channel(channelName)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            ...(isAdmin && scope === "all"
              ? {}
              : { filter: `user_id=eq.${user.id}` }),
          },
          () => {
            qc.invalidateQueries({ queryKey: ["notifications", user.id] });
          },
        )
        .subscribe((status, err) => {
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.warn("[notifications] realtime status:", status, err);
          }
        });
    } catch (err) {
      // Realtime must never crash the page
      console.warn("[notifications] realtime setup failed:", err);
    }
    return () => {
      try {
        if (channel) supabase.removeChannel(channel);
      } catch (err) {
        console.warn("[notifications] realtime cleanup failed:", err);
      }
    };
  }, [user?.id, qc, isAdmin, scope]);

  const markOne = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] }),
  });

  const markAll = useMutation({
    mutationFn: async () => {
      if (!user?.id) return;
      let q = supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .is("read_at", null);
      if (!isAdmin || scope === "mine") {
        q = q.eq("user_id", user.id);
      }
      const { error } = await q;
      if (error) throw error;
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] }),
  });

  if (!user) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative text-sidebar-foreground/70 hover:text-sidebar-foreground"
          aria-label={t("notif_title")}
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 h-4 min-w-[16px] px-1 rounded-full bg-gold text-background text-[10px] font-semibold flex items-center justify-center">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(20rem,calc(100vw-1rem))] max-w-[20rem] p-0 overflow-hidden"
      >
        <div className="flex flex-col gap-2 px-4 py-3 border-b border-border">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="font-display text-sm truncate">{t("notif_title")}</div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => markAll.mutate()}
              disabled={unreadCount === 0 || markAll.isPending}
              className="h-7 px-2 text-xs shrink-0 max-w-full"
            >
              <CheckCheck className="h-3 w-3 mr-1 shrink-0" />
              <span className="truncate">{t("notif_markAll")}</span>
            </Button>
          </div>
          {isAdmin && (
            <div className="flex items-center rounded-md border border-border overflow-hidden self-start">
              <button
                type="button"
                onClick={() => setScope("mine")}
                className={cn(
                  "text-[10px] px-2 py-1 transition-colors",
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
                  "text-[10px] px-2 py-1 transition-colors",
                  scope === "all"
                    ? "bg-gold text-background"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("notif_scope_all")}
              </button>
            </div>
          )}
        </div>
        <ScrollArea className="h-[320px]">
          {(rows ?? []).length === 0 ? (
            <p className="px-4 py-6 text-xs text-muted-foreground text-center">
              {t("notif_empty")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {(rows ?? []).map((n) => (
                <li
                  key={n.id}
                  className={cn(
                    "px-4 py-3 text-sm",
                    !n.read_at && "bg-gold/5",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-foreground text-sm">{n.title}</div>
                      {n.body && (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {n.body}
                        </div>
                      )}
                      <div className="text-[10px] text-muted-foreground mt-1">
                        {new Date(n.created_at).toLocaleString()}
                      </div>
                    </div>
                    {!n.read_at && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 shrink-0"
                        onClick={() => markOne.mutate(n.id)}
                        aria-label={t("notif_markOne")}
                      >
                        <Check className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        <div className="border-t border-border px-4 py-2 text-right">
          <Link
            to="/notifications"
            onClick={() => setOpen(false)}
            className="text-xs text-gold hover:underline"
          >
            {t("notif_viewAll")}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
