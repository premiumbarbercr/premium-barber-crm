import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Loader2, Cake, Instagram } from "lucide-react";

interface NewClientDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: (client: { id: string; full_name: string; phone: string | null }) => void;
  initialPhone?: string;
  initialName?: string;
  existingPhones?: Array<{ id: string; full_name: string; phone: string | null }>;
  /** Kept for backward compatibility but no longer changes the form. Email is always shown. */
  quickMode?: boolean;
}

const normalizePhone = (p: string) => p.replace(/\D/g, "");
const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const cleanInstagram = (raw: string) => raw.trim().replace(/^@+/, "").replace(/\s+/g, "");

export function NewClientDialog({
  open,
  onOpenChange,
  onCreated,
  initialPhone = "",
  initialName = "",
  existingPhones = [],
}: NewClientDialogProps) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [email, setEmail] = useState("");
  const [dob, setDob] = useState("");
  const [instagram, setInstagram] = useState("");
  const [notes, setNotes] = useState("");
  const [assignedBarberId, setAssignedBarberId] = useState<string>("none");
  const [saving, setSaving] = useState(false);
  const [emailDuplicate, setEmailDuplicate] = useState<{ id: string; full_name: string } | null>(null);

  const { data: barbers } = useQuery({
    queryKey: ["barbers-assignable"],
    enabled: open,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      const ids = (roleRows ?? []).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("barbers")
        .select("id, full_name")
        .in("id", ids)
        .is("deleted_at", null)
        .eq("is_active", true)
        .order("full_name");
      return data ?? [];
    },
  });

  useEffect(() => {
    if (open) {
      setName(initialName);
      setPhone(initialPhone);
      setEmail("");
      setDob("");
      setInstagram("");
      setNotes("");
      setAssignedBarberId("none");
      setEmailDuplicate(null);
    }
  }, [open, initialName, initialPhone]);

  const phoneDigits = normalizePhone(phone);
  const phoneDuplicate = phoneDigits.length >= 4
    ? existingPhones.find((c) => c.phone && normalizePhone(c.phone) === phoneDigits)
    : undefined;

  const checkEmailDuplicate = async () => {
    const e = email.trim().toLowerCase();
    if (!e || !isEmail(e)) {
      setEmailDuplicate(null);
      return;
    }
    const { data } = await supabase
      .from("clients")
      .select("id, full_name")
      .ilike("email", e)
      .limit(1)
      .maybeSingle();
    setEmailDuplicate(data ?? null);
  };

  const duplicate = phoneDuplicate || emailDuplicate;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { toast.error("El nombre es obligatorio"); return; }
    if (!phone.trim()) { toast.error("El teléfono es obligatorio"); return; }
    if (email.trim() && !isEmail(email.trim())) {
      toast.error("Correo electrónico inválido"); return;
    }
    if (instagram.trim().length > 60) {
      toast.error("Instagram demasiado largo"); return;
    }
    if (notes.trim().length > 1000) {
      toast.error("Las notas no pueden superar 1000 caracteres"); return;
    }
    if (duplicate) {
      toast.error(`Ya existe un cliente similar: ${duplicate.full_name}`); return;
    }

    setSaving(true);
    try {
      const ig = cleanInstagram(instagram);
      const { data, error } = await supabase
        .from("clients")
        .insert({
          full_name: name.trim(),
          phone: phone.trim(),
          email: email.trim() || null,
          date_of_birth: dob || null,
          instagram: ig || null,
          notes: notes.trim() || null,
          assigned_barber_id: assignedBarberId === "none" ? null : assignedBarberId,
        })
        .select("id, full_name, phone")
        .single();
      if (error) throw error;
      toast.success("Cliente creado");
      onCreated(data as { id: string; full_name: string; phone: string | null });
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo crear el cliente");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">✨ Nuevo cliente</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="nc-name">Nombre completo *</Label>
            <Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Juan Pérez" autoFocus required maxLength={120} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="nc-phone">Teléfono *</Label>
            <Input id="nc-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="8888-8888" inputMode="tel" required maxLength={20} />
            {phoneDuplicate && (
              <p className="text-xs text-destructive">⚠️ Ya existe un cliente similar: <strong>{phoneDuplicate.full_name}</strong></p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="nc-email">Correo electrónico (opcional)</Label>
            <Input id="nc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={checkEmailDuplicate} placeholder="cliente@email.com" maxLength={255} />
            {emailDuplicate && (
              <p className="text-xs text-destructive">⚠️ Ya existe un cliente similar: <strong>{emailDuplicate.full_name}</strong></p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="nc-dob" className="flex items-center gap-1.5">
                <Cake className="h-3.5 w-3.5 text-gold" /> Fecha de nacimiento
              </Label>
              <Input id="nc-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nc-ig" className="flex items-center gap-1.5">
                <Instagram className="h-3.5 w-3.5 text-gold" /> Instagram
              </Label>
              <Input id="nc-ig" value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@usuario" maxLength={60} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="nc-barber">Barbero asignado</Label>
            <Select value={assignedBarberId} onValueChange={setAssignedBarberId}>
              <SelectTrigger id="nc-barber"><SelectValue placeholder="Sin asignar" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sin asignar</SelectItem>
                {(barbers ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>✂ {b.full_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="nc-notes">Notas internas (opcional)</Label>
            <Textarea id="nc-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Preferencias, alergias, observaciones privadas…" rows={3} maxLength={1000} />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || !!duplicate} className="bg-gold text-gold-foreground hover:bg-gold/90">
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Crear y seleccionar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
