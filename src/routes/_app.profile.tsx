import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { SoundSettingsCard } from "@/components/SoundSettingsCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { ShieldCheck, User as UserIcon, Settings, Coins } from "lucide-react";
import { toast } from "sonner";
import { InternalCommsActivity } from "@/components/InternalCommsActivity";

export const Route = createFileRoute("/_app/profile")({
  component: ProfilePage,
  validateSearch: (s: Record<string, unknown>) => ({
    user: typeof s.user === "string" ? s.user : undefined,
  }),
});

interface BarberRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  is_active: boolean;
  service_commission_rate: number;
  language_preference: string;
  notification_preferences: { email?: boolean; in_app?: boolean } | null;
  last_updated_by: string | null;
  updated_at: string;
}

function ProfilePage() {
  const t = useT();
  const qc = useQueryClient();
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const search = useSearch({ from: "/_app/profile" }) as { user?: string };
  // Admins can target another user via ?user=<id>; everyone else edits self.
  const targetId = isAdmin && search.user ? search.user : user?.id ?? null;
  const isSelf = targetId === user?.id;

  const { data: row, isLoading } = useQuery({
    queryKey: ["profile", targetId],
    enabled: !!targetId,
    queryFn: async (): Promise<BarberRow | null> => {
      const { data, error } = await supabase
        .from("barbers")
        .select(
          "id, full_name, email, phone, avatar_url, is_active, service_commission_rate, language_preference, notification_preferences, last_updated_by, updated_at",
        )
        .eq("id", targetId!)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as BarberRow) ?? null;
    },
  });

  const { data: roleRow } = useQuery({
    queryKey: ["profile-role", targetId],
    enabled: !!targetId,
    queryFn: async () => {
      const { data } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", targetId!)
        .maybeSingle();
      return data?.role ?? null;
    },
  });

  // Form state
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [language, setLanguage] = useState<"es" | "en">("es");
  const [emailNotif, setEmailNotif] = useState(true);
  const [inAppNotif, setInAppNotif] = useState(true);
  const [active, setActive] = useState(true);
  const [commission, setCommission] = useState(0.35);
  const [role, setRole] = useState<"admin" | "barber" | "receptionist">("barber");

  useEffect(() => {
    if (!row) return;
    setFullName(row.full_name);
    setPhone(row.phone ?? "");
    setEmail(row.email);
    setLanguage((row.language_preference as "es" | "en") ?? "es");
    setEmailNotif(row.notification_preferences?.email ?? true);
    setInAppNotif(row.notification_preferences?.in_app ?? true);
    setActive(row.is_active);
    setCommission(Number(row.service_commission_rate));
  }, [row]);

  useEffect(() => {
    if (roleRow) setRole(roleRow as "admin" | "barber" | "receptionist");
  }, [roleRow]);

  const saveSelf = useMutation({
    mutationFn: async () => {
      if (!targetId) throw new Error("no target");
      const { error } = await supabase
        .from("barbers")
        .update({
          full_name: fullName,
          phone: phone || null,
          language_preference: language,
          notification_preferences: { email: emailNotif, in_app: inAppNotif },
          last_updated_by: user?.id ?? null,
        })
        .eq("id", targetId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("profile_updated"));
      qc.invalidateQueries({ queryKey: ["profile", targetId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveAdmin = useMutation({
    mutationFn: async () => {
      if (!targetId || !isAdmin) throw new Error(t("profile_noPermission"));
      const updatePayload = {
        full_name: fullName,
        phone: phone || null,
        email,
        is_active: active,
        language_preference: language,
        notification_preferences: { email: emailNotif, in_app: inAppNotif },
        last_updated_by: user?.id ?? null,
        // Commission applies only to barbers; keep existing value for others
        ...(role === "barber" ? { service_commission_rate: commission } : {}),
      };
      const { error: bErr } = await supabase
        .from("barbers")
        .update(updatePayload)
        .eq("id", targetId);
      if (bErr) throw bErr;
      // Role
      if (roleRow !== role) {
        const { error: dErr } = await supabase
          .from("user_roles")
          .delete()
          .eq("user_id", targetId);
        if (dErr) throw dErr;
        const { error: iErr } = await supabase
          .from("user_roles")
          .insert({ user_id: targetId, role });
        if (iErr) throw iErr;
      }
    },
    onSuccess: () => {
      toast.success(t("profile_updated"));
      qc.invalidateQueries({ queryKey: ["profile", targetId] });
      qc.invalidateQueries({ queryKey: ["profile-role", targetId] });
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!targetId) return null;
  if (isLoading) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (!row) return <p className="text-sm text-muted-foreground">{t("notFound")}</p>;

  const canEditAdminFields = isAdmin;

  return (
    <div>
      <PageHeader
        title={isSelf ? t("profile_myProfile") : `${t("profile_editingOther")} ${row.full_name}`}
        subtitle={isSelf ? t("profile_subtitle") : row.email}
      />

      {/* Personal section */}
      <Card className="p-5 bg-card border-border mb-4">
        <div className="flex items-center gap-2 mb-4">
          <UserIcon className="h-4 w-4 text-gold" />
          <h3 className="font-display text-base">{t("profile_personalSection")}</h3>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="full_name">{t("profile_fullName")}</Label>
            <Input
              id="full_name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">{t("profile_phone")}</Label>
            <Input
              id="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">{t("profile_email")}</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={!canEditAdminFields}
            />
            {!canEditAdminFields && (
              <p className="text-xs text-muted-foreground">{t("profile_emailAdminOnly")}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="language">{t("profile_language")}</Label>
            <Select value={language} onValueChange={(v) => setLanguage(v as "es" | "en")}>
              <SelectTrigger id="language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="es">{t("spanish")}</SelectItem>
                <SelectItem value="en">{t("english")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            {t("profile_preferencesSection")} · {t("profile_notifications")}
          </div>
          <div className="flex items-center justify-between rounded-md border border-border p-3">
            <Label htmlFor="notif-email">{t("profile_notif_email")}</Label>
            <Switch id="notif-email" checked={emailNotif} onCheckedChange={setEmailNotif} />
          </div>
          <div className="flex items-center justify-between rounded-md border border-border p-3">
            <Label htmlFor="notif-inapp">{t("profile_notif_inapp")}</Label>
            <Switch id="notif-inapp" checked={inAppNotif} onCheckedChange={setInAppNotif} />
          </div>
        </div>

        {!canEditAdminFields && (
          <div className="mt-5 flex justify-end">
            <Button
              onClick={() => saveSelf.mutate()}
              disabled={saveSelf.isPending}
              className="bg-gold text-background hover:bg-gold/90"
            >
              <Settings className="h-4 w-4 mr-2" />
              {saveSelf.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        )}
      </Card>

      {/* Sound preferences (only on self) */}
      {isSelf && <SoundSettingsCard />}

      {/* Admin section */}
      {canEditAdminFields && (
        <Card className="p-5 bg-card border-border mb-4">
          <div className="flex items-center gap-2 mb-4">
            <ShieldCheck className="h-4 w-4 text-gold" />
            <h3 className="font-display text-base">{t("profile_adminSection")}</h3>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="role">{t("staff_role")}</Label>
              <Select
                value={role}
                onValueChange={(v) =>
                  setRole(v as "admin" | "barber" | "receptionist")
                }
                disabled={isSelf}
              >
                <SelectTrigger id="role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">{t("staff_role_admin")}</SelectItem>
                  <SelectItem value="barber">{t("staff_role_barber")}</SelectItem>
                  <SelectItem value="receptionist">{t("staff_role_receptionist")}</SelectItem>
                </SelectContent>
              </Select>
              {isSelf && (
                <p className="text-xs text-muted-foreground">{t("profile_cantChangeOwnRole")}</p>
              )}
            </div>

            {role === "barber" ? (
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <Coins className="h-3.5 w-3.5 text-gold" />
                  {t("staff_commissionRate")}: {(commission * 100).toFixed(0)}%
                </Label>
                <Slider
                  value={[commission * 100]}
                  onValueChange={(v) => setCommission(v[0] / 100)}
                  min={35}
                  max={40}
                  step={1}
                  disabled={isSelf}
                />
                <p className="text-xs text-muted-foreground">{t("staff_commissionHelp")}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-muted-foreground">
                  <Coins className="h-3.5 w-3.5" />
                  {t("staff_commissionRate")}
                </Label>
                <p className="text-xs text-muted-foreground">{t("staff_commissionBarberOnly")}</p>
              </div>
            )}

            <div className="flex items-center justify-between rounded-md border border-border p-3 sm:col-span-2">
              <div>
                <Label htmlFor="active">{t("profile_active")}</Label>
                <p className="text-xs text-muted-foreground">
                  {active ? t("active") : t("inactive")}
                </p>
              </div>
              <Switch
                id="active"
                checked={active}
                onCheckedChange={setActive}
                disabled={isSelf}
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <Button
              onClick={() => saveAdmin.mutate()}
              disabled={saveAdmin.isPending}
              className="bg-gold text-background hover:bg-gold/90"
            >
              <ShieldCheck className="h-4 w-4 mr-2" />
              {saveAdmin.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </Card>
      )}

      {row.last_updated_by && (
        <div className="text-xs text-muted-foreground flex items-center gap-2">
          <Badge variant="secondary" className="text-[10px]">
            {t("profile_lastEditedBy")}
          </Badge>
          <span>{row.last_updated_by}</span>
          <span>·</span>
          <span>{new Date(row.updated_at).toLocaleString()}</span>
        </div>
      )}

      {targetId && <InternalCommsActivity userId={targetId} />}
    </div>
  );
}
