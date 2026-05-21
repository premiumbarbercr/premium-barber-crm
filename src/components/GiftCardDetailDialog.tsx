import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Gift,
  Copy,
  Check,
  Printer,
  Send,
  Ban,
  CalendarPlus,
  Wallet,
  Loader2,
} from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { formatCRC } from "@/lib/currency";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";

export type GiftCardRow = {
  id: string;
  code: string;
  type: "amount" | "services";
  initial_amount: number;
  remaining_amount: number;
  services_json: Array<{ name: string; qty: number; used_qty?: number; price?: number }> | null;
  status: "active" | "redeemed" | "expired" | "cancelled";
  expires_at: string;
  sold_at: string;
  sold_by: string | null;
  sold_payment_method: string | null;
  sold_to_client_id: string | null;
  redeemed_at: string | null;
  redeemed_by: string | null;
  notes: string | null;
  derived_status?: "active" | "redeemed" | "expired" | "cancelled";
  sold_by_name?: string | null;
  redeemed_by_name?: string | null;
  client_name?: string | null;
};

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  card: GiftCardRow | null;
}

function fmtDate(s: string | null) {
  if (!s) return "—";
  return new Date(s).toLocaleString("es-CR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "active"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
      : status === "redeemed"
        ? "bg-zinc-500/15 text-zinc-300 border-zinc-500/40"
        : status === "expired"
          ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
          : "bg-destructive/15 text-destructive border-destructive/40";
  return (
    <Badge variant="outline" className={`uppercase tracking-wider ${tone}`}>
      {status}
    </Badge>
  );
}

export function GiftCardDetailDialog({ open, onOpenChange, card }: Props) {
  const qc = useQueryClient();
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(["admin"]);
  const [copied, setCopied] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [showExtend, setShowExtend] = useState(false);
  const [newExpiry, setNewExpiry] = useState("");
  const [extendReason, setExtendReason] = useState("");
  const [showAdjust, setShowAdjust] = useState(false);
  const [newBalance, setNewBalance] = useState("");
  const [adjustReason, setAdjustReason] = useState("");

  const { data: redemptions } = useQuery({
    queryKey: ["gc-redemptions", card?.id],
    enabled: open && !!card?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gift_card_redemptions")
        .select("id, amount_redeemed, redeemed_at, redeemed_by, ticket_id, closed_sale_id")
        .eq("gift_card_id", card!.id)
        .order("redeemed_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const reset = () => {
    setShowCancel(false);
    setShowExtend(false);
    setShowAdjust(false);
    setCancelReason("");
    setExtendReason("");
    setAdjustReason("");
    setNewExpiry("");
    setNewBalance("");
    setCopied(false);
  };
  const handleClose = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["gift-cards"] });
    qc.invalidateQueries({ queryKey: ["gc-redemptions", card?.id] });
  };

  const cancelMut = useMutation({
    mutationFn: async () => {
      if (!card) return;
      const { error } = await supabase.rpc("cancel_gift_card" as never, {
        p_card_id: card.id,
        p_reason: cancelReason || null,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Gift card cancelada");
      invalidateAll();
      handleClose(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const extendMut = useMutation({
    mutationFn: async () => {
      if (!card || !newExpiry) throw new Error("Selecciona nueva fecha");
      const { error } = await supabase.rpc("extend_gift_card_expiration" as never, {
        p_card_id: card.id,
        p_new_expires_at: new Date(`${newExpiry}T23:59:59`).toISOString(),
        p_reason: extendReason || null,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Expiración extendida");
      invalidateAll();
      setShowExtend(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const adjustMut = useMutation({
    mutationFn: async () => {
      if (!card) return;
      const v = Number(newBalance);
      if (Number.isNaN(v) || v < 0) throw new Error("Saldo inválido");
      const { error } = await supabase.rpc("adjust_gift_card_balance" as never, {
        p_card_id: card.id,
        p_new_remaining: v,
        p_reason: adjustReason || null,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Saldo ajustado");
      invalidateAll();
      setShowAdjust(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const copyCode = async () => {
    if (!card) return;
    await navigator.clipboard.writeText(card.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const sendWhatsApp = () => {
    if (!card) return;
    const remaining =
      card.type === "amount"
        ? formatCRC(Number(card.remaining_amount))
        : `${(card.services_json ?? []).map((s) => `${s.name} ×${s.qty - (s.used_qty ?? 0)}`).join(", ")}`;
    const msg = encodeURIComponent(
      `🎁 Gift Card Premium Barber\nCódigo: ${card.code}\nSaldo: ${remaining}\nExpira: ${new Date(card.expires_at).toLocaleDateString("es-CR")}`,
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank");
  };

  const print = () => {
    if (!card) return;
    const w = window.open("", "_blank", "width=420,height=600");
    if (!w) return;
    const remaining =
      card.type === "amount"
        ? formatCRC(Number(card.remaining_amount))
        : (card.services_json ?? [])
            .map((s) => `${s.name} (${s.qty - (s.used_qty ?? 0)}/${s.qty})`)
            .join(", ");
    w.document.write(`<!doctype html><html><head><title>Gift Card ${card.code}</title>
      <style>
        body{font-family:-apple-system,sans-serif;padding:24px;color:#111;}
        h1{font-size:28px;letter-spacing:.05em;margin:0 0 4px;}
        .code{font-size:32px;font-weight:700;letter-spacing:.15em;text-align:center;
          padding:16px;border:2px dashed #b8860b;border-radius:12px;margin:18px 0;color:#7a5b00;}
        .row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #eee;font-size:13px;}
        .muted{color:#888}
      </style></head><body>
      <h1>🎁 Premium Barber & Atelier</h1>
      <div class="muted">Gift Card</div>
      <div class="code">${card.code}</div>
      <div class="row"><span class="muted">Tipo</span><span>${card.type === "amount" ? "Monto" : "Servicios"}</span></div>
      <div class="row"><span class="muted">Valor original</span><span>${formatCRC(Number(card.initial_amount))}</span></div>
      <div class="row"><span class="muted">Saldo / servicios</span><span>${remaining}</span></div>
      <div class="row"><span class="muted">Vendida</span><span>${new Date(card.sold_at).toLocaleDateString("es-CR")}</span></div>
      <div class="row"><span class="muted">Expira</span><span>${new Date(card.expires_at).toLocaleDateString("es-CR")}</span></div>
      <div class="row"><span class="muted">Estado</span><span>${card.derived_status ?? card.status}</span></div>
      <p style="margin-top:24px;font-size:11px;color:#888;text-align:center">
        Presenta este código en la barbería para canjear.
      </p>
      <script>window.print();</script>
      </body></html>`);
    w.document.close();
  };

  const remainingServices = useMemo(() => {
    if (!card?.services_json) return [];
    return card.services_json.map((s) => ({
      name: s.name,
      remaining: (s.qty ?? 0) - (s.used_qty ?? 0),
      total: s.qty ?? 0,
    }));
  }, [card]);

  if (!card) return null;
  const status = card.derived_status ?? card.status;
  const canMutate = status === "active" || status === "expired";

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-gold" />
            Gift Card
            <StatusBadge status={status} />
          </DialogTitle>
          <DialogDescription>
            Historial, saldo y acciones para esta gift card.
          </DialogDescription>
        </DialogHeader>

        {/* Code block */}
        <div className="rounded-lg border border-gold/40 bg-gold/5 p-4 text-center">
          <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            Código
          </div>
          <div className="mt-1 text-3xl font-bold tracking-[0.15em] text-gold font-mono">
            {card.code}
          </div>
          <div className="mt-3 flex justify-center gap-2">
            <Button size="sm" variant="outline" onClick={copyCode}>
              {copied ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
              {copied ? "Copiado" : "Copiar"}
            </Button>
            <Button size="sm" variant="outline" onClick={print}>
              <Printer className="h-4 w-4 mr-1" /> Imprimir
            </Button>
            <Button size="sm" variant="outline" onClick={sendWhatsApp}>
              <Send className="h-4 w-4 mr-1" /> Re-enviar
            </Button>
          </div>
        </div>

        {/* Details grid */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">Tipo</div>
            <div className="font-medium">
              {card.type === "amount" ? "Por monto" : "Por servicios"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Valor original</div>
            <div className="font-medium">{formatCRC(Number(card.initial_amount))}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Saldo restante</div>
            <div className="font-semibold text-emerald-300">
              {formatCRC(Number(card.remaining_amount))}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Método de pago al vender</div>
            <div className="font-medium capitalize">{card.sold_payment_method ?? "—"}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Vendida</div>
            <div>{fmtDate(card.sold_at)}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Expira</div>
            <div>{fmtDate(card.expires_at)}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Vendida por</div>
            <div>{card.sold_by_name ?? "—"}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Cliente</div>
            <div>{card.client_name ?? "—"}</div>
          </div>
          {card.redeemed_at && (
            <>
              <div>
                <div className="text-xs text-muted-foreground">Canjeada</div>
                <div>{fmtDate(card.redeemed_at)}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Canjeada por</div>
                <div>{card.redeemed_by_name ?? "—"}</div>
              </div>
            </>
          )}
        </div>

        {card.type === "services" && remainingServices.length > 0 && (
          <>
            <Separator />
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">
                Servicios
              </div>
              <div className="space-y-1">
                {remainingServices.map((s, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between text-sm rounded border border-border/50 px-3 py-1.5"
                  >
                    <span>{s.name}</span>
                    <span className="text-muted-foreground">
                      {s.remaining} / {s.total} disponibles
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        <Separator />
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">
            Historial de canje ({redemptions?.length ?? 0})
          </div>
          {redemptions && redemptions.length > 0 ? (
            <div className="space-y-1">
              {redemptions.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between text-xs rounded border border-border/50 px-3 py-1.5"
                >
                  <span>{fmtDate(r.redeemed_at)}</span>
                  <span className="font-semibold text-emerald-300">
                    {formatCRC(Number(r.amount_redeemed))}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground italic">Sin canjes registrados.</p>
          )}
        </div>

        {card.notes && (
          <>
            <Separator />
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">
                Notas / Auditoría
              </div>
              <pre className="whitespace-pre-wrap rounded border border-border/50 bg-muted/30 p-3 text-[11px] font-mono">
                {card.notes}
              </pre>
            </div>
          </>
        )}

        {/* Mutations */}
        {canMutate && (
          <>
            <Separator />
            <div className="space-y-2">
              {!showCancel && !showExtend && !showAdjust && (
                <div className="flex flex-wrap gap-2">
                  {isAdmin && (
                    <Button size="sm" variant="outline" onClick={() => setShowExtend(true)}>
                      <CalendarPlus className="h-4 w-4 mr-1" /> Extender expiración
                    </Button>
                  )}
                  {isAdmin && (
                    <Button size="sm" variant="outline" onClick={() => setShowAdjust(true)}>
                      <Wallet className="h-4 w-4 mr-1" /> Ajustar saldo
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setShowCancel(true)}
                  >
                    <Ban className="h-4 w-4 mr-1" /> Cancelar gift card
                  </Button>
                </div>
              )}

              {showCancel && (
                <div className="rounded border border-destructive/40 bg-destructive/5 p-3 space-y-2">
                  <Label>Motivo de cancelación</Label>
                  <Textarea
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Cliente solicitó reembolso..."
                    rows={2}
                  />
                  <div className="flex gap-2 justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setShowCancel(false)}>
                      Volver
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => cancelMut.mutate()}
                      disabled={cancelMut.isPending}
                    >
                      {cancelMut.isPending && (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      )}
                      Confirmar cancelación
                    </Button>
                  </div>
                </div>
              )}

              {showExtend && (
                <div className="rounded border border-border/60 bg-muted/20 p-3 space-y-2">
                  <Label>Nueva fecha de expiración</Label>
                  <Input
                    type="date"
                    value={newExpiry}
                    onChange={(e) => setNewExpiry(e.target.value)}
                  />
                  <Label>Motivo</Label>
                  <Textarea
                    value={extendReason}
                    onChange={(e) => setExtendReason(e.target.value)}
                    rows={2}
                  />
                  <div className="flex gap-2 justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setShowExtend(false)}>
                      Volver
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => extendMut.mutate()}
                      disabled={extendMut.isPending || !newExpiry}
                    >
                      {extendMut.isPending && (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      )}
                      Extender
                    </Button>
                  </div>
                </div>
              )}

              {showAdjust && (
                <div className="rounded border border-border/60 bg-muted/20 p-3 space-y-2">
                  <Label>Nuevo saldo (₡)</Label>
                  <Input
                    inputMode="decimal"
                    value={newBalance}
                    onChange={(e) => setNewBalance(e.target.value)}
                    placeholder={String(card.remaining_amount)}
                  />
                  <Label>Motivo</Label>
                  <Textarea
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    rows={2}
                  />
                  <div className="flex gap-2 justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setShowAdjust(false)}>
                      Volver
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => adjustMut.mutate()}
                      disabled={adjustMut.isPending || newBalance === ""}
                    >
                      {adjustMut.isPending && (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      )}
                      Ajustar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
