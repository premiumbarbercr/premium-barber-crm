import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export type HairType = "liso" | "ondulado" | "rizado" | "afro";
export type HairCondition = "normal" | "seco" | "graso" | "danado";
export type ScalpCondition = "normal" | "sensible" | "caspa" | "irritacion";
export type RecentTreatment = "ninguno" | "tinte" | "keratina" | "decoloracion";

export interface HairProfile {
  hair_type?: HairType | null;
  hair_condition?: HairCondition | null;
  scalp_condition?: ScalpCondition | null;
  recent_treatment?: RecentTreatment | null;
  notes?: string | null;
}

const HAIR_TYPES: { value: HairType; label: string }[] = [
  { value: "liso", label: "Liso" },
  { value: "ondulado", label: "Ondulado" },
  { value: "rizado", label: "Rizado" },
  { value: "afro", label: "Afro" },
];
const HAIR_CONDS: { value: HairCondition; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "seco", label: "Seco" },
  { value: "graso", label: "Graso" },
  { value: "danado", label: "Dañado" },
];
const SCALP_CONDS: { value: ScalpCondition; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "sensible", label: "Sensible" },
  { value: "caspa", label: "Caspa" },
  { value: "irritacion", label: "Irritación" },
];
const TREATMENTS: { value: RecentTreatment; label: string }[] = [
  { value: "ninguno", label: "Ninguno" },
  { value: "tinte", label: "Tinte" },
  { value: "keratina", label: "Keratina" },
  { value: "decoloracion", label: "Decoloración" },
];

function ChipGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T | null | undefined;
  onChange: (v: T | null) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(active ? null : opt.value)}
            className={cn(
              "px-3 py-1.5 rounded-full border text-sm transition-colors",
              active
                ? "bg-gold text-background border-gold shadow-[var(--shadow-gold)]"
                : "border-border bg-card hover:border-gold/60 hover:bg-gold/5",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial?: HairProfile | null;
  onSave: (profile: HairProfile) => void | Promise<void>;
  saving?: boolean;
}

export function QuickHairProfileDialog({ open, onOpenChange, initial, onSave, saving }: Props) {
  const [hairType, setHairType] = useState<HairType | null>(null);
  const [hairCond, setHairCond] = useState<HairCondition | null>(null);
  const [scalpCond, setScalpCond] = useState<ScalpCondition | null>(null);
  const [treatment, setTreatment] = useState<RecentTreatment | null>(null);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (open) {
      setHairType((initial?.hair_type as HairType) ?? null);
      setHairCond((initial?.hair_condition as HairCondition) ?? null);
      setScalpCond((initial?.scalp_condition as ScalpCondition) ?? null);
      setTreatment((initial?.recent_treatment as RecentTreatment) ?? null);
      setNotes(initial?.notes ?? "");
    }
  }, [open, initial]);

  const handleSave = async () => {
    await onSave({
      hair_type: hairType,
      hair_condition: hairCond,
      scalp_condition: scalpCond,
      recent_treatment: treatment,
      notes: notes.trim() ? notes.trim().slice(0, 200) : null,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>🧠 Perfil rápido (opcional)</DialogTitle>
          <DialogDescription>
            Información observacional para personalizar futuras visitas. No es diagnóstico.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="text-xs uppercase tracking-wider text-muted-foreground mb-2 block">
              Tipo de cabello
            </Label>
            <ChipGroup options={HAIR_TYPES} value={hairType} onChange={setHairType} />
          </div>
          <div>
            <Label className="text-xs uppercase tracking-wider text-muted-foreground mb-2 block">
              Condición del cabello
            </Label>
            <ChipGroup options={HAIR_CONDS} value={hairCond} onChange={setHairCond} />
          </div>
          <div>
            <Label className="text-xs uppercase tracking-wider text-muted-foreground mb-2 block">
              Cuero cabelludo
            </Label>
            <ChipGroup options={SCALP_CONDS} value={scalpCond} onChange={setScalpCond} />
          </div>
          <div>
            <Label className="text-xs uppercase tracking-wider text-muted-foreground mb-2 block">
              Tratamiento reciente
            </Label>
            <ChipGroup options={TREATMENTS} value={treatment} onChange={setTreatment} />
          </div>
          <div>
            <Label className="text-xs uppercase tracking-wider text-muted-foreground mb-2 block">
              Notas
            </Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 200))}
              placeholder="Observación rápida (opcional)"
              maxLength={200}
              rows={2}
            />
            <p className="text-[11px] text-muted-foreground mt-1">{notes.length}/200</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving} className="bg-gold text-background hover:bg-gold/90">
            {saving ? "Guardando..." : "Guardar y continuar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Helpers consumed by the analysis page
export const HAIR_TYPE_LABEL: Record<HairType, string> = {
  liso: "Liso",
  ondulado: "Ondulado",
  rizado: "Rizado",
  afro: "Afro",
};
export const HAIR_COND_LABEL: Record<HairCondition, string> = {
  normal: "Normal",
  seco: "Seco",
  graso: "Graso",
  danado: "Dañado",
};
export const SCALP_COND_LABEL: Record<ScalpCondition, string> = {
  normal: "Normal",
  sensible: "Sensible",
  caspa: "Caspa",
  irritacion: "Irritación",
};
export const TREATMENT_LABEL: Record<RecentTreatment, string> = {
  ninguno: "Ninguno",
  tinte: "Tinte",
  keratina: "Keratina",
  decoloracion: "Decoloración",
};

export function summarizeHairProfile(p?: HairProfile | null): string {
  if (!p) return "";
  const parts: string[] = [];
  if (p.hair_type) parts.push(HAIR_TYPE_LABEL[p.hair_type]);
  if (p.hair_condition) parts.push(HAIR_COND_LABEL[p.hair_condition]);
  if (p.scalp_condition) parts.push(SCALP_COND_LABEL[p.scalp_condition]);
  if (p.recent_treatment && p.recent_treatment !== "ninguno") parts.push(TREATMENT_LABEL[p.recent_treatment]);
  return parts.join(" · ");
}

export function hairProfileWarnings(p?: HairProfile | null): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.scalp_condition === "sensible") out.push("⚠️ Cuero cabelludo sensible");
  if (p.scalp_condition === "caspa") out.push("⚠️ Caspa");
  if (p.scalp_condition === "irritacion") out.push("⚠️ Irritación");
  if (p.hair_condition === "danado") out.push("⚠️ Cabello dañado");
  if (p.recent_treatment === "decoloracion") out.push("⚠️ Decoloración reciente");
  return out;
}
