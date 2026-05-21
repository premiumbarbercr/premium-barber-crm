import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/change-password")({
  component: ChangePasswordPage,
});

function ChangePasswordPage() {
  const t = useT();
  const navigate = useNavigate();
  const { isAuthenticated, loading, user, refresh } = useAuth();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (loading) return null;
  if (!isAuthenticated) return <Navigate to="/login" />;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) {
      toast.error(t("changePw_mismatch"));
      return;
    }
    if (pw.length < 8) {
      toast.error(t("staff_passwordHint"));
      return;
    }
    setSubmitting(true);
    try {
      const { error: pwErr } = await supabase.auth.updateUser({ password: pw });
      if (pwErr) throw pwErr;
      // Clear the must_change flag (RLS allows users to update own profile)
      const { error: flagErr } = await supabase
        .from("barbers")
        .update({ must_change_password: false })
        .eq("id", user!.id);
      if (flagErr) throw flagErr;
      await refresh();
      toast.success(t("changePw_success"));
      navigate({ to: "/dashboard" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("login_failed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 shadow-2xl">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-md bg-gold/10 ring-1 ring-gold/40 mb-4">
          <KeyRound className="h-6 w-6 text-gold" />
        </div>
        <h1 className="font-display text-2xl text-foreground mb-1">{t("changePw_title")}</h1>
        <p className="text-sm text-muted-foreground mb-6">{t("changePw_subtitle")}</p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="pw">{t("changePw_new")}</Label>
            <Input
              id="pw"
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pw2">{t("changePw_confirm")}</Label>
            <Input
              id="pw2"
              type="password"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? t("login_submitting") : t("changePw_submit")}
          </Button>
        </form>
      </div>
    </div>
  );
}
