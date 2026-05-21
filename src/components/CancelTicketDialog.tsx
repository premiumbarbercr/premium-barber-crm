import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";

type ReasonKey = "client" | "error" | "notDone" | "other";

interface Props {
  ticketId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCancelled?: () => void;
}

export function CancelTicketDialog({ ticketId, open, onOpenChange, onCancelled }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const [reasonKey, setReasonKey] = useState<ReasonKey | null>(null);
  const [otherText, setOtherText] = useState("");

  useEffect(() => {
    if (!open) {
      setReasonKey(null);
      setOtherText("");
    }
  }, [open]);

  const reasonLabels: Record<ReasonKey, string> = {
    client: t("ticket_cancelReason_client"),
    error: t("ticket_cancelReason_error"),
    notDone: t("ticket_cancelReason_notDone"),
    other: t("ticket_cancelReason_other"),
  };

  const buildReason = (): string | null => {
    if (!reasonKey) return null;
    if (reasonKey === "other") {
      const txt = otherText.trim();
      if (!txt) return null;
      return `Otro: ${txt}`;
    }
    return reasonLabels[reasonKey];
  };

  const cancel = useMutation({
    mutationFn: async () => {
      if (!ticketId) throw new Error("No ticket");
      const reason = buildReason();
      if (!reason) throw new Error(t("ticket_cancelReasonRequired"));
      const { error } = await supabase.rpc("cancel_ticket", {
        p_ticket_id: ticketId,
        p_reason: reason,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("ticket_cancelled"));
      qc.invalidateQueries({ queryKey: ["active-ticket"] });
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      onCancelled?.();
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const canConfirm =
    !!reasonKey && (reasonKey !== "other" || otherText.trim().length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            {t("ticket_cancelTitle")}
          </DialogTitle>
          <DialogDescription>{t("ticket_cancelHelper")}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2">
          {(Object.keys(reasonLabels) as ReasonKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setReasonKey(key)}
              className={
                "w-full text-left rounded-md border px-3 py-2 text-sm transition " +
                (reasonKey === key
                  ? "border-gold bg-gold/15 text-foreground"
                  : "border-border bg-background/40 hover:bg-background/60")
              }
            >
              {reasonLabels[key]}
            </button>
          ))}
        </div>

        {reasonKey === "other" && (
          <Textarea
            value={otherText}
            onChange={(e) => setOtherText(e.target.value)}
            placeholder={t("ticket_cancelReason_otherPlaceholder")}
            rows={3}
          />
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={cancel.isPending}
          >
            {t("ticket_cancelKeep")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => cancel.mutate()}
            disabled={!canConfirm || cancel.isPending}
          >
            {t("ticket_cancelConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
