import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2, AlertTriangle, X } from "lucide-react";
import { format, parseISO } from "date-fns";
import { es as esLocale } from "date-fns/locale";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCRC } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import {
  ADJUSTMENT_LABEL,
  createAdjustment,
  deleteAdjustment,
  fetchAdjustments,
  summarizeAdjustments,
  type PayrollAdjustment,
  type PayrollAdjustmentType,
} from "@/lib/payroll-adjustments";

interface DetailItemRef {
  id?: string; // closed_sale_item_id (when available)
  kind: "service" | "product";
  label: string;
  commission_amount: number;
  ticket_id?: string;
}

interface Props {
  barberId: string;
  barberName: string;
  periodFrom: string;
  periodTo: string;
  baseCommission: number;
  /** Items shown in the detail dialog so admin can exclude them */
  items: DetailItemRef[];
}

export function PayrollAdjustmentsPanel({
  barberId,
  barberName,
  periodFrom,
  periodTo,
  baseCommission,
  items,
}: Props) {
  const { hasAnyRole, user } = useAuth();
  const isAdmin = hasAnyRole(["admin"]);
  const qc = useQueryClient();

  const [addOpen, setAddOpen] = useState(false);
  const [excludeTarget, setExcludeTarget] = useState<DetailItemRef | null>(null);
  const [excludeReason, setExcludeReason] = useState("");

  const adjQuery = useQuery({
    queryKey: ["payroll-adjustments", barberId, periodFrom, periodTo],
    queryFn: () => fetchAdjustments({ barberId, from: periodFrom, to: periodTo }),
    staleTime: 0,
  });

  const adjustments = adjQuery.data ?? [];
  const summary = useMemo(
    () => summarizeAdjustments(baseCommission, adjustments),
    [baseCommission, adjustments],
  );

  const excludedItemIds = useMemo(() => {
    const s = new Set<string>();
    for (const a of adjustments) {
      if (
        (a.adjustment_type === "exclude_service" || a.adjustment_type === "exclude_product") &&
        a.closed_sale_item_id
      ) {
        s.add(a.closed_sale_item_id);
      }
    }
    return s;
  }, [adjustments]);

  const invalidateAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["payroll-adjustments", barberId, periodFrom, periodTo] }),
      qc.invalidateQueries({ queryKey: ["admin-payroll"] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: createAdjustment,
    onSuccess: async () => {
      toast.success("Ajuste guardado");
      setAddOpen(false);
      setExcludeTarget(null);
      setExcludeReason("");
      await invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteAdjustment,
    onSuccess: async () => {
      toast.success("Ajuste eliminado");
      await invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isAdmin || !user?.id) return null;

  const submitExclude = () => {
    if (!excludeTarget?.id) {
      toast.error("Item sin identificador");
      return;
    }
    if (!excludeReason.trim()) {
      toast.error("Indica una razón");
      return;
    }
    createMutation.mutate({
      barber_id: barberId,
      period_from: periodFrom,
      period_to: periodTo,
      closed_sale_item_id: excludeTarget.id,
      adjustment_type: excludeTarget.kind === "service" ? "exclude_service" : "exclude_product",
      amount: -Math.abs(excludeTarget.commission_amount),
      reason: excludeReason.trim(),
      old_value: {
        label: excludeTarget.label,
        commission_amount: excludeTarget.commission_amount,
      },
      new_value: { excluded: true },
      created_by: user.id,
    });
  };

  return (
    <>
      <Card className="p-4 mt-4 border-amber-500/30 bg-gradient-to-br from-amber-500/5 to-transparent">
        <div className="flex items-center justify-between mb-3">
          <div>
            <div className="text-sm font-semibold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Editar nómina · Ajustar pago
            </div>
            <div className="text-xs text-muted-foreground">
              Solo administradores. Las ventas originales no se modifican.
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Agregar ajuste
          </Button>
        </div>

        {/* Items quick-exclude */}
        {items.length > 0 && (
          <div className="mb-3">
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1">
              Excluir ítems del pago
            </div>
            <div className="grid gap-1 max-h-48 overflow-y-auto rounded border border-border/50 bg-card/50 p-2">
              {items.map((it, idx) => {
                const excluded = it.id ? excludedItemIds.has(it.id) : false;
                const adj = it.id
                  ? adjustments.find((a) => a.closed_sale_item_id === it.id)
                  : null;
                return (
                  <div
                    key={`${it.id ?? idx}-${idx}`}
                    className={cn(
                      "flex items-center justify-between text-xs gap-2 px-2 py-1 rounded",
                      excluded && "bg-destructive/10 line-through opacity-70",
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[10px]",
                          it.kind === "service"
                            ? "border-sky-500/40 text-sky-500"
                            : "border-purple-500/40 text-purple-500",
                        )}
                      >
                        {it.kind === "service" ? "Serv" : "Prod"}
                      </Badge>
                      <span className="truncate">{it.label}</span>
                      <span className="tabular-nums text-gold whitespace-nowrap">
                        {formatCRC(it.commission_amount)}
                      </span>
                    </div>
                    {excluded ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => adj && deleteMutation.mutate(adj.id)}
                        disabled={deleteMutation.isPending || !adj}
                      >
                        <X className="h-3 w-3 mr-1" /> Restaurar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs text-destructive hover:bg-destructive/10"
                        onClick={() => {
                          if (!it.id) {
                            toast.error("Item sin identificador, no se puede excluir");
                            return;
                          }
                          setExcludeTarget(it);
                          setExcludeReason("");
                        }}
                      >
                        Excluir
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Adjustments list */}
        {adjQuery.isLoading ? (
          <div className="text-center py-3">
            <Loader2 className="h-4 w-4 animate-spin inline" />
          </div>
        ) : adjustments.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">Sin ajustes para este período.</p>
        ) : (
          <div className="space-y-1 mb-3">
            {adjustments.map((a) => (
              <div
                key={a.id}
                className="flex items-start justify-between gap-2 text-xs p-2 rounded border border-border/40 bg-card"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-[10px]">
                      {ADJUSTMENT_LABEL[a.adjustment_type]}
                    </Badge>
                    <span
                      className={cn(
                        "tabular-nums font-medium",
                        Number(a.amount) < 0 ? "text-destructive" : "text-emerald-500",
                      )}
                    >
                      {Number(a.amount) >= 0 ? "+" : ""}
                      {formatCRC(Number(a.amount))}
                    </span>
                  </div>
                  <div className="mt-1 text-muted-foreground">{a.reason}</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    {format(parseISO(a.created_at), "Pp", { locale: esLocale })}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0 text-destructive"
                  onClick={() => {
                    if (window.confirm("¿Eliminar este ajuste?")) deleteMutation.mutate(a.id);
                  }}
                  disabled={deleteMutation.isPending}
                  aria-label="Eliminar ajuste"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {/* Summary */}
        <div className="grid grid-cols-2 gap-2 text-sm p-3 rounded bg-muted/30 border border-border/40">
          <div className="text-muted-foreground">Subtotal original</div>
          <div className="text-right tabular-nums">{formatCRC(summary.subtotal_original)}</div>
          <div className="text-muted-foreground">Exclusiones</div>
          <div className="text-right tabular-nums text-destructive">
            {formatCRC(summary.exclusions_total)}
          </div>
          <div className="text-muted-foreground">Ajustes</div>
          <div
            className={cn(
              "text-right tabular-nums",
              summary.adjustments_total < 0 ? "text-destructive" : "text-emerald-500",
            )}
          >
            {summary.adjustments_total >= 0 ? "+" : ""}
            {formatCRC(summary.adjustments_total)}
          </div>
          {summary.override_amount !== null && (
            <>
              <div className="text-muted-foreground">Override aplicado</div>
              <div className="text-right tabular-nums text-amber-500">
                {formatCRC(summary.override_amount)}
              </div>
            </>
          )}
          <div className="font-semibold border-t border-border pt-2">Total final a pagar</div>
          <div className="text-right tabular-nums font-semibold border-t border-border pt-2 text-gold font-display text-base">
            {formatCRC(summary.final_payout)}
          </div>
        </div>
      </Card>

      {/* Add adjustment dialog */}
      <AddAdjustmentDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        barberName={barberName}
        onSubmit={(payload) =>
          createMutation.mutate({
            barber_id: barberId,
            period_from: periodFrom,
            period_to: periodTo,
            adjustment_type: payload.type,
            amount: payload.amount,
            reason: payload.reason,
            new_value: { type: payload.type, amount: payload.amount },
            created_by: user.id,
          })
        }
        pending={createMutation.isPending}
      />

      {/* Exclude reason dialog */}
      <Dialog
        open={!!excludeTarget}
        onOpenChange={(o) => {
          if (!o) {
            setExcludeTarget(null);
            setExcludeReason("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Excluir del pago</DialogTitle>
          </DialogHeader>
          {excludeTarget && (
            <div className="space-y-3">
              <div className="p-2 rounded bg-muted/30 text-sm">
                <div className="font-medium">{excludeTarget.label}</div>
                <div className="text-xs text-muted-foreground">
                  Comisión a remover: {formatCRC(excludeTarget.commission_amount)}
                </div>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Razón (requerida)</label>
                <Textarea
                  value={excludeReason}
                  onChange={(e) => setExcludeReason(e.target.value)}
                  rows={3}
                  placeholder="Ej: Servicio cobrado por error, ya pagado, etc."
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setExcludeTarget(null)}>
              Cancelar
            </Button>
            <Button
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
              onClick={submitExclude}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Excluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AddAdjustmentDialog({
  open,
  onOpenChange,
  barberName,
  onSubmit,
  pending,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  barberName: string;
  onSubmit: (p: { type: PayrollAdjustmentType; amount: number; reason: string }) => void;
  pending: boolean;
}) {
  const [type, setType] = useState<PayrollAdjustmentType>("bonus");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  const submit = () => {
    const num = Number(amount);
    if (!Number.isFinite(num) || num === 0) {
      toast.error("Monto inválido");
      return;
    }
    if (!reason.trim()) {
      toast.error("Indica una razón");
      return;
    }
    // Sign convention:
    //  - bonus, add_service_adjustment, add_product_adjustment, commission_override → positive
    //  - deduction → negative (auto-flip)
    const signed =
      type === "deduction" ? -Math.abs(num) : type === "commission_override" ? Math.abs(num) : num;
    onSubmit({ type, amount: signed, reason: reason.trim() });
    setAmount("");
    setReason("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Agregar ajuste · {barberName}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground">Tipo de ajuste</label>
            <Select value={type} onValueChange={(v) => setType(v as PayrollAdjustmentType)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bonus">Bono (+)</SelectItem>
                <SelectItem value="deduction">Deducción (−)</SelectItem>
                <SelectItem value="add_service_adjustment">Servicio adicional</SelectItem>
                <SelectItem value="add_product_adjustment">Producto adicional</SelectItem>
                <SelectItem value="commission_override">
                  Comisión manual (override total)
                </SelectItem>
              </SelectContent>
            </Select>
            {type === "commission_override" && (
              <p className="text-[11px] text-amber-500 mt-1">
                Este monto reemplaza la comisión total calculada.
              </p>
            )}
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Monto (CRC)</label>
            <Input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Razón (requerida)</label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="Explica el motivo del ajuste"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Guardar ajuste
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
