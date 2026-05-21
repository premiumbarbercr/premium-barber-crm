import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gift, Loader2, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCRC } from "@/lib/currency";

type Validation =
  | { ok: true; id: string; code: string; type: string; remaining_amount: number; expires_at: string; services_json: unknown }
  | { ok: false; error: string };

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  ticketId: string;
  ticketTotal: number;
}

export function ApplyGiftCardDialog({ open, onOpenChange, ticketId, ticketTotal }: Props) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<Validation | null>(null);

  const reset = () => {
    setCode("");
    setValidation(null);
  };
  const handleClose = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const validate = async () => {
    setValidating(true);
    setValidation(null);
    try {
      const trimmed = code.trim().toUpperCase();
      if (!trimmed) {
        setValidation({ ok: false, error: "Ingresa un código" });
        return;
      }
      const { data, error } = await supabase
        .from("gift_cards")
        .select("id, code, type, status, remaining_amount, expires_at, services_json")
        .eq("code", trimmed)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        setValidation({ ok: false, error: "Gift card no encontrada" });
        return;
      }
      if (data.status !== "active") {
        setValidation({ ok: false, error: `Estado: ${data.status}` });
        return;
      }
      if (new Date(data.expires_at) < new Date()) {
        setValidation({ ok: false, error: "Gift card expirada" });
        return;
      }
      if (Number(data.remaining_amount) <= 0) {
        setValidation({ ok: false, error: "Sin saldo disponible" });
        return;
      }
      setValidation({
        ok: true,
        id: data.id,
        code: data.code,
        type: data.type,
        remaining_amount: Number(data.remaining_amount),
        expires_at: data.expires_at,
        services_json: data.services_json,
      });
    } catch (e) {
      setValidation({ ok: false, error: (e as Error).message });
    } finally {
      setValidating(false);
    }
  };

  const apply = useMutation({
    mutationFn: async () => {
      if (!validation || !validation.ok) throw new Error("Valida la gift card primero");
      const applied = Math.min(validation.remaining_amount, ticketTotal);
      const { error } = await supabase
        .from("tickets")
        .update({
          gift_card_id: validation.id,
          gift_card_amount_applied: applied,
        })
        .eq("id", ticketId);
      if (error) throw error;
      return applied;
    },
    onSuccess: (applied) => {
      toast.success(`Gift card aplicada: ${formatCRC(applied)}`);
      qc.invalidateQueries({ queryKey: ["active-ticket"] });
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      handleClose(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-gold" />
            Aplicar gift card
          </DialogTitle>
          <DialogDescription>
            Ingresa el código. Si el saldo es menor al total, podrás cobrar el resto con otro
            método.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div>
            <Label>Código</Label>
            <div className="flex gap-2">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="GC-XXXXXX"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") validate();
                }}
                className="font-mono tracking-wider"
              />
              <Button type="button" variant="outline" onClick={validate} disabled={validating}>
                {validating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>

          {validation && !validation.ok && (
            <div className="rounded border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {validation.error}
            </div>
          )}

          {validation && validation.ok && (
            <div className="rounded border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Saldo disponible</span>
                <span className="font-semibold text-emerald-300">
                  {formatCRC(validation.remaining_amount)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Total del ticket</span>
                <span>{formatCRC(ticketTotal)}</span>
              </div>
              <div className="flex items-center justify-between border-t border-border/60 pt-1.5">
                <span className="text-muted-foreground">Se aplicará</span>
                <span className="font-semibold">
                  {formatCRC(Math.min(validation.remaining_amount, ticketTotal))}
                </span>
              </div>
              {validation.remaining_amount < ticketTotal && (
                <div className="text-xs text-amber-400 pt-1">
                  Falta {formatCRC(ticketTotal - validation.remaining_amount)} — se cobrará en
                  Caja con otro método.
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            Cancelar
          </Button>
          <Button
            onClick={() => apply.mutate()}
            disabled={apply.isPending || !validation || !validation.ok}
          >
            {apply.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
            Aplicar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
