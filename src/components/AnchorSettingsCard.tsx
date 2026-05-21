import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import {
  CalendarDays,
  AlertTriangle,
  CalendarIcon,
  CheckCircle2,
  Pencil,
  Database,
} from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/lib/auth-context";
import { useT, useI18n } from "@/lib/i18n";
import { isSunday, previewBiweeklyCycles } from "@/lib/period";
import { fetchAnchorInfo, saveAnchorDate } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export function AnchorSettingsCard() {
  const t = useT();
  const { lang } = useI18n();
  const locale = lang === "es" ? es : undefined;
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const canManageAnchor = isAdmin;
  const qc = useQueryClient();

  const { data: anchorInfo } = useQuery({
    queryKey: ["business_settings", "anchor"],
    queryFn: fetchAnchorInfo,
  });
  const currentAnchor = anchorInfo?.date ?? null;

  const [editing, setEditing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draft, setDraft] = useState<Date | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Initialize draft when entering edit mode
  function startEdit() {
    setDraft(currentAnchor ? parseISO(currentAnchor) : null);
    setEditing(true);
  }

  const currentAnchorDate = currentAnchor ? parseISO(currentAnchor) : null;
  const draftIsSunday = draft ? isSunday(draft) : false;
  const draftISO = draft ? format(draft, "yyyy-MM-dd") : null;
  const isChanged = draftISO !== null && draftISO !== currentAnchor;
  const previewDate = draft ?? currentAnchorDate;
  const previewISO = draftISO ?? currentAnchor;
  const previewIsSunday = previewDate ? isSunday(previewDate) : false;

  const cycles = useMemo(
    () => (previewISO && previewIsSunday ? previewBiweeklyCycles(previewISO, 3) : []),
    [previewISO, previewIsSunday],
  );
  const validationPreview = draftISO && draftIsSunday ? (cycles[0] ?? null) : null;

  const saveAnchor = useMutation({
    mutationFn: async (date: string) => {
      if (!canManageAnchor) throw new Error("Not authorized to save anchor date");
      return saveAnchorDate({ date, updatedBy: user?.id ?? null });
    },
    onSuccess: (savedAnchor) => {
      qc.setQueryData(["business_settings", "anchor"], savedAnchor);
      qc.setQueryData(["dashboard-anchor"], savedAnchor.date);
      qc.invalidateQueries({ queryKey: ["business_settings", "anchor"] });
      qc.invalidateQueries({ queryKey: ["dashboard-anchor"] });
      toast.success(t("staff_anchorSaved"));
      setDraft(savedAnchor.date ? parseISO(savedAnchor.date) : null);
      setConfirmOpen(false);
      setEditing(false);
    },
    onError: (e) => {
      console.error("[anchor] save failed", e);
      toast.error(t("staff_anchorSaveFailed"));
    },
  });

  function handleSubmit() {
    if (!canManageAnchor) {
      toast.error(t("staff_anchorSaveFailed"));
      return;
    }
    if (!draftISO) return;
    if (!draftIsSunday) {
      toast.error(t("staff_anchorMustBeSunday"));
      return;
    }
    if (import.meta.env.DEV) {
      console.log("[anchor] selected anchor_date", draftISO);
    }
    if (currentAnchor) {
      setConfirmOpen(true);
    } else {
      saveAnchor.mutate(draftISO);
    }
  }

  const showEditor = canManageAnchor && (editing || !currentAnchor);
  const isDev = import.meta.env.DEV;

  return (
    <Card className="p-5 bg-card border-border mb-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-gold" />
          <h3 className="font-display text-base">{t("staff_settingsTitle")}</h3>
        </div>
        {currentAnchor && !editing && isAdmin && (
          <Button size="sm" variant="outline" onClick={startEdit}>
            <Pencil className="h-3.5 w-3.5 mr-1" />
            {t("staff_anchorEdit")}
          </Button>
        )}
      </div>

      {currentAnchor && !editing && (
        <div className="space-y-3">
          <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {t("staff_currentAnchor")}
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-gold/15 text-gold ring-1 ring-gold/30 px-2 py-0.5 text-[10px] font-medium">
                <CheckCircle2 className="h-3 w-3" />
                {t("staff_anchorSavedBadge")}
              </span>
            </div>
            <div className="text-foreground font-medium">
              {format(parseISO(currentAnchor), "EEEE d 'de' MMMM yyyy", { locale })}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              {t("staff_biweeklyAnchorHelp")}
            </p>
          </div>
          {cycles.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">
                {t("staff_anchorPreviewTitle")}
              </div>
              <div className="space-y-1">
                {cycles.map((c, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 text-sm text-foreground p-2 rounded-md bg-background/40 border border-border"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-gold shrink-0" />
                    <span className="text-muted-foreground">
                      {t("period_cycle")} {i + 1}:
                    </span>
                    <span>
                      {format(c.from, "EEEE d MMM", { locale })} –{" "}
                      {format(c.to, "EEEE d MMM", { locale })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!currentAnchor && (
        <div className="flex items-start gap-2 p-3 rounded-md bg-warning/10 border border-warning/30 text-xs text-warning-foreground mb-3">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{t("staff_anchorRequired")}</span>
        </div>
      )}

      {showEditor && (
        <div className="space-y-2">
          <Label>{t("staff_biweeklyAnchor")}</Label>
          <div className="flex items-center gap-2 flex-wrap">
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-64 justify-start text-left font-normal",
                    !draft && "text-muted-foreground",
                  )}
                >
                  <CalendarIcon className="h-4 w-4 mr-2" />
                  {draft
                    ? format(draft, "PPP", { locale })
                    : t("staff_anchorPickSunday")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={draft ?? undefined}
                  onSelect={(d) => {
                    if (d) setDraft(d);
                    setPickerOpen(false);
                  }}
                  disabled={(d) => !isSunday(d)}
                  initialFocus
                  locale={locale}
                  className={cn("p-3 pointer-events-auto")}
                />
              </PopoverContent>
            </Popover>

            <Button
              onClick={handleSubmit}
              disabled={!draft || !draftIsSunday || !isChanged || saveAnchor.isPending}
              className="bg-gold text-background hover:bg-gold/90"
            >
              {currentAnchor ? t("staff_anchorEdit") : t("staff_anchorSet")}
            </Button>

            {currentAnchor && (
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setDraft(null);
                }}
              >
                {t("cancel")}
              </Button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">{t("staff_biweeklyAnchorHelp")}</p>

          {validationPreview && (
            <div className="rounded-md border border-border bg-background/40 p-3 text-sm text-foreground">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                {t("staff_anchorValidationPreview")}
              </div>
              <div>
                {format(validationPreview.from, "EEEE d MMM", { locale })} –{" "}
                {format(validationPreview.to, "EEEE d MMM", { locale })}
              </div>
            </div>
          )}

          {draft && !draftIsSunday && (
            <p className="text-xs text-destructive flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" />
              {t("staff_anchorMustBeSunday")}
            </p>
          )}

          {cycles.length > 0 && (
            <div className="mt-4 space-y-2">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">
                {t("staff_anchorPreviewTitle")}
              </div>
              <div className="space-y-1">
                {cycles.map((c, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 text-sm text-foreground p-2 rounded-md bg-background/40 border border-border"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-gold shrink-0" />
                    <span className="text-muted-foreground">
                      {t("period_cycle")} {i + 1}:
                    </span>
                    <span>
                      {format(c.from, "EEEE d MMM", { locale })} –{" "}
                      {format(c.to, "EEEE d MMM", { locale })}
                    </span>
                  </div>
                ))}
              </div>
              {currentAnchor && isChanged && (
                <p className="text-xs text-warning-foreground flex items-start gap-1 mt-2">
                  <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                  {t("staff_anchorWarning")}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {isDev && anchorInfo && (
        <div className="mt-4 pt-3 border-t border-border text-[10px] text-muted-foreground space-y-0.5">
          <div className="flex items-center gap-1">
            <Database className="h-3 w-3" /> dev info
          </div>
          <div>source: {anchorInfo.source}</div>
          <div>anchor_date: {anchorInfo.date ?? "null"}</div>
          <div>updated_at: {anchorInfo.updatedAt ?? "—"}</div>
          <div>updated_by: {anchorInfo.updatedBy ?? "—"}</div>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("staff_anchorChangeTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("staff_anchorChangeConfirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => draftISO && saveAnchor.mutate(draftISO)}
              disabled={saveAnchor.isPending}
            >
              {t("staff_anchorConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
