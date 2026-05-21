import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gift, Copy, Check, Loader2 } from "lucide-react";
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { formatCRC } from "@/lib/currency";

type ServiceRow = {
  id: string;
  name: string;
  price_colones: number | null;
};

type PaymentMethod = "cash" | "sinpe" | "card" | "other";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function toDateInput(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function SellGiftCardDialog({ open, onOpenChange }: Props) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"amount" | "services">("amount");
  const [amount, setAmount] = useState<string>("");
  const [pickedServices, setPickedServices] = useState<
    Array<{ service_id: string; name: string; price: number; qty: number }>
  >([]);
  const [pickServiceId, setPickServiceId] = useState<string>("");
  const [expiresAt, setExpiresAt] = useState<string>(
    toDateInput(addMonths(new Date(), 3)),
  );
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [notes, setNotes] = useState("");
  const [created, setCreated] = useState<{
    code: string;
    amount: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const { data: services } = useQuery({
    queryKey: ["sell-gc-services"],
    enabled: open && mode === "services",
    queryFn: async (): Promise<ServiceRow[]> => {
      const { data, error } = await supabase
        .from("services")
        .select("id, name, price_colones")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as ServiceRow[];
    },
  });

  const servicesTotal = useMemo(
    () => pickedServices.reduce((s, x) => s + x.price * x.qty, 0),
    [pickedServices],
  );

  const numericAmount = Number(amount.replace(/[^\d.]/g, "")) || 0;
  const finalAmount = mode === "amount" ? numericAmount : servicesTotal;

  const sell = useMutation({
    mutationFn: async () => {
      if (finalAmount <= 0) throw new Error("Monto inválido");
      const payload =
        mode === "services"
          ? pickedServices.map((s) => ({
              service_id: s.service_id,
              name: s.name,
              price: s.price,
              qty: s.qty,
              used_qty: 0,
            }))
          : null;
      const { data, error } = await supabase.rpc("sell_gift_card" as never, {
        p_type: mode,
        p_amount: mode === "amount" ? numericAmount : 0,
        p_services: payload as never,
        p_expires_at: new Date(`${expiresAt}T23:59:59`).toISOString(),
        p_payment_method: payment,
        p_client_id: null,
        p_notes: notes || null,
      } as never);
      if (error) throw error;
      return data as { code: string; amount: number };
    },
    onSuccess: (res) => {
      setCreated({ code: res.code, amount: Number(res.amount) });
      toast.success(`Gift card creada: ${res.code}`);
      qc.invalidateQueries({ queryKey: ["reception-today-closed"] });
      qc.invalidateQueries({ queryKey: ["gift-cards"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reset = () => {
    setMode("amount");
    setAmount("");
    setPickedServices([]);
    setPickServiceId("");
    setExpiresAt(toDateInput(addMonths(new Date(), 3)));
    setPayment("cash");
    setNotes("");
    setCreated(null);
    setCopied(false);
  };

  const handleClose = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-gold" />
            Vender gift card
          </DialogTitle>
          <DialogDescription>
            Esta venta cuenta como ingreso del día. No genera comisión hasta que la gift card
            sea canjeada.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="space-y-4 py-4">
            <div className="rounded-lg border border-gold/40 bg-gold/5 p-6 text-center">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">
                Código generado
              </div>
              <div className="mt-2 text-3xl font-bold tracking-wider text-gold">
                {created.code}
              </div>
              <div className="mt-3 text-lg font-semibold">
                {formatCRC(created.amount)}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="mt-4"
                onClick={async () => {
                  await navigator.clipboard.writeText(created.code);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                {copied ? "Copiado" : "Copiar código"}
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => handleClose(false)} className="w-full">
                Cerrar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <>
            <Tabs value={mode} onValueChange={(v) => setMode(v as "amount" | "services")}>
              <TabsList className="grid grid-cols-2 w-full">
                <TabsTrigger value="amount">Por monto</TabsTrigger>
                <TabsTrigger value="services">Por servicios</TabsTrigger>
              </TabsList>

              <TabsContent value="amount" className="space-y-3 pt-4">
                <Label>Monto (₡)</Label>
                <Input
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="25000"
                  autoFocus
                />
              </TabsContent>

              <TabsContent value="services" className="space-y-3 pt-4">
                <div className="flex gap-2">
                  <Select value={pickServiceId} onValueChange={setPickServiceId}>
                    <SelectTrigger className="flex-1">
                      <SelectValue placeholder="Seleccionar servicio" />
                    </SelectTrigger>
                    <SelectContent>
                      {(services ?? []).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name} — {formatCRC(Number(s.price_colones ?? 0))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    onClick={() => {
                      const svc = (services ?? []).find((x) => x.id === pickServiceId);
                      if (!svc) return;
                      setPickedServices((prev) => {
                        const existing = prev.find((p) => p.service_id === svc.id);
                        if (existing) {
                          return prev.map((p) =>
                            p.service_id === svc.id ? { ...p, qty: p.qty + 1 } : p,
                          );
                        }
                        return [
                          ...prev,
                          {
                            service_id: svc.id,
                            name: svc.name,
                            price: Number(svc.price_colones ?? 0),
                            qty: 1,
                          },
                        ];
                      });
                      setPickServiceId("");
                    }}
                    disabled={!pickServiceId}
                  >
                    Agregar
                  </Button>
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {pickedServices.map((s) => (
                    <div
                      key={s.service_id}
                      className="flex items-center justify-between gap-2 rounded border border-border/60 px-3 py-2 text-sm"
                    >
                      <div className="flex-1 truncate">
                        {s.name}
                        <Badge variant="secondary" className="ml-2">
                          ×{s.qty}
                        </Badge>
                      </div>
                      <div className="font-medium">{formatCRC(s.price * s.qty)}</div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setPickedServices((prev) =>
                            prev.filter((p) => p.service_id !== s.service_id),
                          )
                        }
                      >
                        ×
                      </Button>
                    </div>
                  ))}
                </div>
                {pickedServices.length > 0 && (
                  <div className="text-right text-sm font-semibold">
                    Total: {formatCRC(servicesTotal)}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div>
                <Label>Expira</Label>
                <Input
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>
              <div>
                <Label>Método de pago</Label>
                <Select value={payment} onValueChange={(v) => setPayment(v as PaymentMethod)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Efectivo</SelectItem>
                    <SelectItem value="sinpe">SINPE</SelectItem>
                    <SelectItem value="card">Tarjeta</SelectItem>
                    <SelectItem value="other">Otro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Notas (opcional)</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="A nombre de…"
                rows={2}
              />
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleClose(false)}>
                Cancelar
              </Button>
              <Button
                onClick={() => sell.mutate()}
                disabled={sell.isPending || finalAmount <= 0}
              >
                {sell.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-1" />
                ) : (
                  <Gift className="h-4 w-4 mr-1" />
                )}
                Vender {formatCRC(finalAmount)}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
