import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Sparkles, Pencil, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import type {
  ClientMemory,
  MemoryOverrides,
  PreferredStyle,
  PreferredLength,
  MaintenancePref,
  VolumePref,
  BeardPref,
  ChangeBehavior,
} from "@/lib/client-memory";

type T = ReturnType<typeof useT>;

const STYLE_OPTS: PreferredStyle[] = [
  "fade", "buzz", "crew", "crop", "classic", "pompadour", "slick_back", "side_part", "long",
];
const LENGTH_OPTS: PreferredLength[] = ["short", "medium", "long"];
const MAINT_OPTS: MaintenancePref[] = ["low", "medium", "high"];
const VOLUME_OPTS: VolumePref[] = ["low", "neutral", "high"];
const BEARD_OPTS: BeardPref[] = ["clean", "defined", "full"];
const BEHAVIOR_OPTS: ChangeBehavior[] = ["conservative", "moderate", "experimental"];

const NONE = "__none__";

function chipLabel(t: T, kind: string, value: string): string {
  const tx = t as unknown as (k: string) => string;
  return tx(`memory_${kind}_${value}`) || value;
}

interface Props {
  clientId: string;
  memory: ClientMemory | null;
  canEdit: boolean;
}

export function ClientMemoryCard({ clientId, memory, canEdit }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const overrides = memory?.manual_overrides ?? {};

  const chips = useMemo(() => {
    if (!memory) return [];
    const list: { key: string; label: string; manual: boolean }[] = [];
    const push = (kind: string, value: string | null | undefined, manual: boolean) => {
      if (!value) return;
      list.push({ key: `${kind}-${value}`, label: chipLabel(t, kind, value), manual });
    };
    push("maint", memory.maintenance_preference, !!overrides.maintenance_preference);
    push("length", memory.preferred_length, !!overrides.preferred_length);
    push("volume", memory.volume_preference, !!overrides.volume_preference);
    push("style", memory.preferred_style, !!overrides.preferred_style);
    push("beard", memory.beard_preference, !!overrides.beard_preference);
    push("behavior", memory.change_behavior, !!overrides.change_behavior);
    return list;
  }, [memory, overrides, t]);

  const disliked = memory?.disliked_styles ?? [];

  const isEmpty = chips.length === 0 && disliked.length === 0;

  // Local form state mirrors current overrides.
  const [form, setForm] = useState<MemoryOverrides>({
    preferred_style: overrides.preferred_style ?? null,
    preferred_length: overrides.preferred_length ?? null,
    maintenance_preference: overrides.maintenance_preference ?? null,
    volume_preference: overrides.volume_preference ?? null,
    beard_preference: overrides.beard_preference ?? null,
    change_behavior: overrides.change_behavior ?? null,
    disliked_styles: overrides.disliked_styles ?? null,
  });
  const [dislikedInput, setDislikedInput] = useState<string>(
    (overrides.disliked_styles ?? []).join(", "),
  );

  const openEdit = () => {
    setForm({
      preferred_style: overrides.preferred_style ?? null,
      preferred_length: overrides.preferred_length ?? null,
      maintenance_preference: overrides.maintenance_preference ?? null,
      volume_preference: overrides.volume_preference ?? null,
      beard_preference: overrides.beard_preference ?? null,
      change_behavior: overrides.change_behavior ?? null,
      disliked_styles: overrides.disliked_styles ?? null,
    });
    setDislikedInput((overrides.disliked_styles ?? []).join(", "));
    setOpen(true);
  };

  const save = useMutation({
    mutationFn: async () => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const dislikedList = dislikedInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: MemoryOverrides = {
        ...form,
        disliked_styles: dislikedList.length > 0 ? dislikedList : null,
      };
      const res = await fetch("/api/client-memory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ clientId, overrides: payload }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => {
      toast.success(t("memory_saved"));
      qc.invalidateQueries({ queryKey: ["client", clientId] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("memory_saveFailed")),
  });

  const renderSelect = <V extends string>(
    label: string,
    kind: string,
    opts: V[],
    value: V | null | undefined,
    onChange: (v: V | null) => void,
  ) => (
    <div className="space-y-1.5">
      <Label className="text-xs uppercase tracking-wider text-muted-foreground">{label}</Label>
      <Select
        value={value ?? NONE}
        onValueChange={(v) => onChange(v === NONE ? null : (v as V))}
      >
        <SelectTrigger>
          <SelectValue placeholder={t("memory_clearOverride")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("memory_clearOverride")}</SelectItem>
          {opts.map((o) => (
            <SelectItem key={o} value={o}>
              {chipLabel(t, kind, o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Card className="p-6 bg-card border-border lg:col-span-3">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <h3 className="font-display text-lg flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-gold" /> {t("memory_title")}
        </h3>
        <div className="flex items-center gap-3">
          {memory?.total_analyses ? (
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              {t("memory_totalAnalyses")}: {memory.total_analyses}
            </span>
          ) : null}
          {canEdit && (
            <Button size="sm" variant="outline" onClick={openEdit}>
              <Pencil className="h-3.5 w-3.5 mr-1.5" /> {t("memory_edit")}
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground mb-4">{t("memory_subtitle")}</p>

      {isEmpty ? (
        <p className="text-sm text-muted-foreground">{t("memory_empty")}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <Badge
              key={c.key}
              variant="secondary"
              className={
                c.manual
                  ? "bg-gold/20 text-foreground border border-gold px-3 py-1 text-xs"
                  : "bg-gold/10 text-foreground border border-gold/30 px-3 py-1 text-xs"
              }
              title={c.manual ? t("memory_manual_badge") : t("memory_learned_badge")}
            >
              {c.label}
              {c.manual && (
                <span className="ml-1.5 text-[9px] uppercase tracking-wider text-gold">
                  · {t("memory_manual_badge")}
                </span>
              )}
            </Badge>
          ))}
          {disliked.map((d) => (
            <Badge
              key={`dislike-${d}`}
              variant="outline"
              className="border-destructive/40 text-destructive px-3 py-1 text-xs line-through"
              title={t("memory_field_disliked")}
            >
              {d}
            </Badge>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("memory_edit")}</DialogTitle>
            <DialogDescription>{t("memory_overrideHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid sm:grid-cols-2 gap-3">
            {renderSelect(t("memory_field_style"), "style", STYLE_OPTS, form.preferred_style, (v) =>
              setForm((f) => ({ ...f, preferred_style: v })),
            )}
            {renderSelect(t("memory_field_length"), "length", LENGTH_OPTS, form.preferred_length, (v) =>
              setForm((f) => ({ ...f, preferred_length: v })),
            )}
            {renderSelect(
              t("memory_field_maintenance"),
              "maint",
              MAINT_OPTS,
              form.maintenance_preference,
              (v) => setForm((f) => ({ ...f, maintenance_preference: v })),
            )}
            {renderSelect(t("memory_field_volume"), "volume", VOLUME_OPTS, form.volume_preference, (v) =>
              setForm((f) => ({ ...f, volume_preference: v })),
            )}
            {renderSelect(t("memory_field_beard"), "beard", BEARD_OPTS, form.beard_preference, (v) =>
              setForm((f) => ({ ...f, beard_preference: v })),
            )}
            {renderSelect(
              t("memory_field_behavior"),
              "behavior",
              BEHAVIOR_OPTS,
              form.change_behavior,
              (v) => setForm((f) => ({ ...f, change_behavior: v })),
            )}
          </div>
          <div className="space-y-1.5 mt-2">
            <Label className="text-xs uppercase tracking-wider text-muted-foreground">
              {t("memory_field_disliked")}
            </Label>
            <Input
              value={dislikedInput}
              onChange={(e) => setDislikedInput(e.target.value)}
              placeholder={t("memory_disliked_placeholder")}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t("memory_save")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
