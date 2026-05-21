import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Send, Check, Scissors, ShoppingBag, Sparkles, User as UserIcon } from "lucide-react";
import { toast } from "sonner";
import { formatCRC } from "@/lib/currency";
import { playSound } from "@/lib/sound";

interface RecommendedProduct {
  product_id: string;
  name: string;
  brand?: string | null;
  reason?: string | null;
}

interface CatalogService {
  id: string;
  name: string;
  category: string;
  price_colones: number | null;
  is_active: boolean;
}

type Focus = "hair" | "beard" | "hair_beard";

interface Props {
  recommendationId: string;
  clientId: string;
  visitId?: string | null;
  analysisFocus?: Focus;
  haircutText?: string;
  beardText?: string;
  recommendedProducts: RecommendedProduct[];
  preselectedBarberId?: string | null;
}

function norm(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function pickHairService(text: string, services: CatalogService[]): CatalogService | null {
  const cabello = services.filter((s) => s.is_active && norm(s.category) === "cabello");
  if (!cabello.length) return null;
  const t = norm(text);
  const wantsLong = /(largo|long)/.test(t);
  const wantsMedium = /(medio|medium|crop|pompad|quiff)/.test(t);
  const wantsShort = /(corto|short|buzz|rapad|fade|skin)/.test(t);
  const score = (s: CatalogService) => {
    const n = norm(s.name);
    let pts = 0;
    if (wantsShort && /corto|short|buzz/.test(n)) pts += 3;
    if (wantsMedium && /medio|medium/.test(n)) pts += 3;
    if (wantsLong && /largo|long/.test(n)) pts += 3;
    if (/corte/.test(n)) pts += 1;
    return pts;
  };
  return [...cabello].sort((a, b) => score(b) - score(a))[0] ?? cabello[0] ?? null;
}

function pickBeardService(services: CatalogService[]): CatalogService | null {
  return services.find((s) => s.is_active && norm(s.category) === "barba") ?? null;
}

function pickComboService(services: CatalogService[]): CatalogService | null {
  return services.find((s) => s.is_active && norm(s.category) === "combo") ?? null;
}

export function SendToReceptionCard({
  recommendationId,
  clientId,
  visitId,
  analysisFocus = "hair_beard",
  haircutText = "",
  beardText = "",
  recommendedProducts,
  preselectedBarberId = null,
}: Props) {
  const t = useT();
  const tx = t as unknown as (k: string) => string;
  const qc = useQueryClient();
  const { user, hasAnyRole, hasRole } = useAuth();
  const canSend = hasAnyRole(["admin", "barber"]);
  const isAdmin = hasRole("admin");
  const isBarber = hasRole("barber");

  const wantsHair = analysisFocus === "hair" || analysisFocus === "hair_beard";
  const wantsBeard = analysisFocus === "beard" || analysisFocus === "hair_beard";

  // Load active barbers (users with role='barber') so admins can pick one.
  const { data: barbers } = useQuery({
    queryKey: ["active-barbers-for-sr"],
    enabled: canSend,
    queryFn: async () => {
      const { data: roleRows, error: rErr } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      if (rErr) throw rErr;
      const ids = (roleRows ?? []).map((r) => r.user_id as string);
      if (!ids.length) return [] as Array<{ id: string; full_name: string }>;
      const { data, error } = await supabase
        .from("barbers")
        .select("id, full_name, is_active")
        .in("id", ids)
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return (data ?? []).map((b) => ({ id: b.id as string, full_name: b.full_name as string }));
    },
  });

  // barber_id selection: barbers always use themselves; admins must pick.
  const [selectedBarberId, setSelectedBarberId] = useState<string>("");
  useEffect(() => {
    if (isBarber && user?.id) {
      setSelectedBarberId(user.id);
      return;
    }
    if (isAdmin && !selectedBarberId && barbers && barbers.length > 0) {
      if (preselectedBarberId && barbers.some((b) => b.id === preselectedBarberId)) {
        setSelectedBarberId(preselectedBarberId);
      } else if (barbers.length === 1) {
        setSelectedBarberId(barbers[0].id);
      }
    }
  }, [isAdmin, isBarber, user?.id, barbers, selectedBarberId, preselectedBarberId]);


  const { data: services } = useQuery({
    queryKey: ["services-catalog-active"],
    queryFn: async (): Promise<CatalogService[]> => {
      const { data, error } = await supabase
        .from("services")
        .select("id, name, category, price_colones, is_active")
        .eq("is_active", true)
        .order("category", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as CatalogService[];
    },
  });

  const hairServices = useMemo(
    () => (services ?? []).filter((s) => norm(s.category) === "cabello"),
    [services],
  );
  const beardServices = useMemo(
    () => (services ?? []).filter((s) => norm(s.category) === "barba"),
    [services],
  );
  const comboServices = useMemo(
    () => (services ?? []).filter((s) => norm(s.category) === "combo"),
    [services],
  );

  const [hairId, setHairId] = useState<string>("");
  const [beardId, setBeardId] = useState<string>("");
  const [comboId, setComboId] = useState<string>("");
  // For hair_beard: prefer combo when available; user can switch to "separate".
  const [useCombo, setUseCombo] = useState<boolean>(true);
  const [notes, setNotes] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(recommendedProducts.map((p) => p.product_id)),
  );

  // Auto-suggest defaults once catalog loads.
  useEffect(() => {
    if (!services || !services.length) return;
    if (wantsHair && !hairId) {
      const guess = pickHairService(haircutText, services);
      if (guess) setHairId(guess.id);
    }
    if (wantsBeard && !beardId) {
      const guess = pickBeardService(services);
      if (guess) setBeardId(guess.id);
    }
    if (analysisFocus === "hair_beard" && !comboId) {
      const guess = pickComboService(services);
      if (guess) setComboId(guess.id);
      else setUseCombo(false); // fallback to two items when no combo exists
    }
  }, [services, wantsHair, wantsBeard, analysisFocus, hairId, beardId, comboId, haircutText]);

  const selectedHair = useMemo(
    () => hairServices.find((s) => s.id === hairId) ?? null,
    [hairServices, hairId],
  );
  const selectedBeard = useMemo(
    () => beardServices.find((s) => s.id === beardId) ?? null,
    [beardServices, beardId],
  );
  const selectedCombo = useMemo(
    () => comboServices.find((s) => s.id === comboId) ?? null,
    [comboServices, comboId],
  );

  // Effective billing mode for hair_beard:
  // - "combo" if user wants combo AND a combo service exists.
  // - "separate" otherwise (two sales_recommendation rows).
  const comboAvailable = comboServices.length > 0;
  const billingMode: "hair_only" | "beard_only" | "combo" | "separate" =
    analysisFocus === "hair"
      ? "hair_only"
      : analysisFocus === "beard"
        ? "beard_only"
        : useCombo && comboAvailable
          ? "combo"
          : "separate";

  const { data: existing } = useQuery({
    queryKey: ["sales-rec-by-recid", recommendationId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sales_recommendations")
        .select("id, status, created_at")
        .eq("recommendation_id", recommendationId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const send = useMutation({
    mutationFn: async () => {
      if (!canSend) throw new Error(t("sr_noPermission"));

      // Resolve effective barber_id. Must reference a user with role='barber'.
      const effectiveBarberId = isBarber ? (user?.id ?? "") : selectedBarberId;
      if (!effectiveBarberId) {
        throw new Error(tx("sr_barberRequired"));
      }
      const validBarber = (barbers ?? []).some((b) => b.id === effectiveBarberId);
      if (!validBarber) {
        throw new Error(tx("sr_barberInvalid"));
      }

      const insertSalesRec = async (
        svc: CatalogService,
        aiText: string,
        attachProducts: boolean,
      ): Promise<string> => {
        const { data: srRow, error: srErr } = await supabase
          .from("sales_recommendations")
          .insert({
            client_id: clientId,
            barber_id: effectiveBarberId,
            visit_id: visitId ?? null,
            recommendation_id: recommendationId,
            service_id: svc.id,
            recommended_service: svc.name,
            service_price_at_sale: svc.price_colones ?? null,
            ai_style_description: aiText.trim() || null,
            barber_notes: notes.trim() || null,
            status: "pending_reception",
          })
          .select("id")
          .single();
        if (srErr) throw srErr;

        if (attachProducts) {
          const items = recommendedProducts
            .filter((p) => selectedIds.has(p.product_id))
            .map((p) => ({
              sales_recommendation_id: srRow.id,
              product_id: p.product_id,
              reason: p.reason ?? null,
              sold_status: "pending" as const,
            }));
          if (items.length > 0) {
            const { error: itErr } = await supabase
              .from("sales_recommendation_items")
              .insert(items);
            if (itErr) throw itErr;
          }
        }
        return srRow.id;
      };

      if (billingMode === "hair_only") {
        if (!selectedHair) throw new Error(t("sr_billableServiceRequired"));
        await insertSalesRec(selectedHair, haircutText, true);
      } else if (billingMode === "beard_only") {
        if (!selectedBeard) throw new Error(t("sr_billableServiceRequired"));
        await insertSalesRec(selectedBeard, beardText, true);
      } else if (billingMode === "combo") {
        if (!selectedCombo) throw new Error(t("sr_billableServiceRequired"));
        const combinedText = [haircutText, beardText].filter((s) => s && s !== "N/A").join(" · ");
        await insertSalesRec(selectedCombo, combinedText, true);
      } else {
        // separate: two rows
        if (!selectedHair || !selectedBeard) throw new Error(t("sr_billableServiceRequired"));
        await insertSalesRec(selectedHair, haircutText, true); // products attach to first
        await insertSalesRec(selectedBeard, beardText, false);
      }
    },
    onSuccess: () => {
      playSound("ticketSent");
      toast.success(t("sr_sent"));
      qc.invalidateQueries({ queryKey: ["sales-rec-by-recid", recommendationId] });
      qc.invalidateQueries({ queryKey: ["pending-sales-recs"] });
      qc.invalidateQueries({ queryKey: ["client-sales-recs", clientId] });
      qc.invalidateQueries({ queryKey: ["reception-tickets"] });
      qc.invalidateQueries({ queryKey: ["reception-unseen-tickets-count"] });
    },
    onError: (e: Error) => {
      playSound("error");
      toast.error(e.message);
    },
  });

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedCount = useMemo(() => selectedIds.size, [selectedIds]);

  if (!canSend) return null;

  if (existing) {
    return (
      <Card className="p-5 bg-card border-border">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 text-emerald-400" />
            <h3 className="font-display text-lg">{t("sr_alreadySent")}</h3>
          </div>
          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
            {existing.status === "closed"
              ? t("sr_status_closed")
              : existing.status === "confirmed"
                ? t("sr_status_confirmed")
                : existing.status === "cancelled"
                  ? t("sr_status_cancelled")
                  : t("sr_status_pending")}
          </Badge>
        </div>
      </Card>
    );
  }

  const renderServiceSelect = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    list: CatalogService[],
    aiText: string,
  ) => (
    <div>
      <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
        <Scissors className="h-3 w-3" /> {label}
      </label>
      {aiText && aiText !== "N/A" && (
        <div className="rounded-md border border-border bg-background/40 px-3 py-2 text-xs text-muted-foreground mb-2">
          <span className="inline-flex items-center gap-1 mr-1 text-gold">
            <Sparkles className="h-3 w-3" />
          </span>
          {aiText}
        </div>
      )}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger>
          <SelectValue placeholder={t("sr_billableServicePlaceholder")} />
        </SelectTrigger>
        <SelectContent>
          {list.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              <span className="inline-flex items-center gap-2">
                <span>{s.name}</span>
                <span className="text-xs text-muted-foreground">· {s.category}</span>
                {s.price_colones != null && (
                  <span className="text-xs text-gold">{formatCRC(Number(s.price_colones))}</span>
                )}
              </span>
            </SelectItem>
          ))}
          {list.length === 0 && (
            <div className="px-2 py-1.5 text-xs text-muted-foreground">—</div>
          )}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Card className="p-5 bg-card border-border space-y-4">
      <div className="flex items-center gap-2">
        <Send className="h-4 w-4 text-gold" />
        <h3 className="font-display text-lg">{t("sr_sendToReception")}</h3>
      </div>

      {/* Admin-only: pick the barber who owns this recommendation */}
      {isAdmin && (
        <div>
          <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 flex items-center gap-1">
            <UserIcon className="h-3 w-3" /> {tx("sr_assignBarber")}
          </label>
          <Select value={selectedBarberId} onValueChange={setSelectedBarberId}>
            <SelectTrigger>
              <SelectValue placeholder={tx("sr_selectBarber")} />
            </SelectTrigger>
            <SelectContent>
              {(barbers ?? []).map((b) => (
                <SelectItem key={b.id} value={b.id}>{b.full_name}</SelectItem>
              ))}
              {(!barbers || barbers.length === 0) && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  {tx("sr_noBarbersAvailable")}
                </div>
              )}
            </SelectContent>
          </Select>
          {!selectedBarberId && (
            <p className="mt-1 text-[11px] text-amber-400">{tx("sr_barberRequired")}</p>
          )}
        </div>
      )}

      {/* Combo / separate toggle for hair_beard focus */}
      {analysisFocus === "hair_beard" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={useCombo && comboAvailable ? "default" : "outline"}
            disabled={!comboAvailable}
            onClick={() => setUseCombo(true)}
          >
            {tx("sr_useCombo")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={!useCombo || !comboAvailable ? "default" : "outline"}
            onClick={() => setUseCombo(false)}
          >
            {tx("sr_useSeparate")}
          </Button>
          {!comboAvailable && (
            <span className="text-[11px] text-muted-foreground">{tx("sr_noComboAvailable")}</span>
          )}
        </div>
      )}

      {/* Service selectors */}
      {billingMode === "combo" &&
        renderServiceSelect(
          tx("sr_comboService"),
          comboId,
          setComboId,
          comboServices,
          [haircutText, beardText].filter((s) => s && s !== "N/A").join(" · "),
        )}
      {(billingMode === "hair_only" || billingMode === "separate") &&
        renderServiceSelect(tx("sr_hairService"), hairId, setHairId, hairServices, haircutText)}
      {(billingMode === "beard_only" || billingMode === "separate") &&
        renderServiceSelect(tx("sr_beardService"), beardId, setBeardId, beardServices, beardText)}

      <div>
        <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1">
          <ShoppingBag className="h-3 w-3" /> {t("sr_recommendedProducts")}
        </div>
        {recommendedProducts.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("sr_noRecommended")}</p>
        ) : (
          <div className="space-y-2">
            {recommendedProducts.map((p) => {
              const checked = selectedIds.has(p.product_id);
              return (
                <label
                  key={p.product_id}
                  className="flex items-center gap-3 p-2 rounded-md border border-border bg-background/40 cursor-pointer hover:bg-background/60"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(p.product_id)}
                    className="h-4 w-4 accent-current text-gold"
                  />
                  <div className="min-w-0">
                    <div className="text-sm text-foreground truncate">{p.name}</div>
                    {p.brand && (
                      <div className="text-xs text-muted-foreground truncate">{p.brand}</div>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <label className="text-xs uppercase tracking-wider text-muted-foreground mb-1 block">
          {t("sr_barberNotes")}
        </label>
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("sr_barberNotesPlaceholder")}
          rows={2}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          {selectedCount} / {recommendedProducts.length}
        </span>
        <Button
          onClick={() => send.mutate()}
          disabled={
            send.isPending ||
            (isAdmin && !selectedBarberId) ||
            (billingMode === "hair_only" && !selectedHair) ||
            (billingMode === "beard_only" && !selectedBeard) ||
            (billingMode === "combo" && !selectedCombo) ||
            (billingMode === "separate" && (!selectedHair || !selectedBeard))
          }
          className="bg-gold text-background hover:bg-gold/90"
        >
          <Send className="h-4 w-4 mr-2" />
          {send.isPending ? t("sr_sending") : t("sr_sendToReception")}
        </Button>
      </div>
    </Card>
  );
}
