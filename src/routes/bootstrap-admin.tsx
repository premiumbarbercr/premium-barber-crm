import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

export const Route = createFileRoute("/bootstrap-admin")({
  component: BootstrapAdminPage,
});

function BootstrapAdminPage() {
  const navigate = useNavigate();
  const t = useT();
  const [checking, setChecking] = useState(true);
  const [available, setAvailable] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/bootstrap-admin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        setAvailable(res.status !== 403);
      } catch {
        setAvailable(true);
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/bootstrap-admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || t("bootstrap_failed"));
      }
      const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
      if (signInErr) {
        toast.success(t("bootstrap_created_signin"));
        navigate({ to: "/login" });
        return;
      }
      toast.success(t("bootstrap_created_signedIn"));
      navigate({ to: "/dashboard" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("bootstrap_failed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="font-display text-2xl">{t("bootstrap_title")}</CardTitle>
          <CardDescription>{t("bootstrap_desc")}</CardDescription>
        </CardHeader>
        <CardContent>
          {checking ? (
            <p className="text-sm text-muted-foreground">{t("bootstrap_checking")}</p>
          ) : !available ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t("bootstrap_disabled")}</p>
              <Button asChild className="w-full">
                <Link to="/login">{t("bootstrap_goLogin")}</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">{t("login_email")}</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{t("login_password")}</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("bootstrap_minChars")}</p>
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? t("bootstrap_creating") : t("bootstrap_create")}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
