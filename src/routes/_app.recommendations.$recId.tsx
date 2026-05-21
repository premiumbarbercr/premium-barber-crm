import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Sparkles, Clock, Sparkle, Check, ShoppingBag, Scissors, Eye, EyeOff, Activity, Calendar, Wand2, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { StyleGallery, type StyleProfile } from "@/components/StyleGallery";
import { SendToReceptionCard } from "@/components/SendToReceptionCard";
import { formatCRC } from "@/lib/currency";
import {
  StyleEvolutionPlan,
  extractEvolutionPlan,
  isRefineOnlyFromRaw,
} from "@/components/StyleEvolutionPlan";

export const Route = createFileRoute("/_app/recommendations/$recId")({
  validateSearch: (s: Record<string, unknown>) => ({
    barberId: typeof s.barberId === "string" ? s.barberId : undefined,
  }),
  component: RecommendationResults,
});

function RecommendationResults() {
  const { recId } = Route.useParams();
  const { barberId: preselectedBarberId } = Route.useSearch();
  const t = useT();
  const qc = useQueryClient();
  const { hasAnyRole } = useAuth();
  // Barbers MUST NOT see raw price_at_sale or total ticket charged.
  const canSeeRawPrices = hasAnyRole(["admin", "receptionist"]);
  const [clientMode, setClientMode] = useState(false);

  const { data: rec, isLoading } = useQuery({
    queryKey: ["recommendation", recId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_recommendations")
        .select("*, clients(id, full_name, consultation_summary), client_photos(storage_path), recommended_products(reason, products(id, name, brand, category, description, price))")
        .eq("id", recId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const { data: sales } = useQuery({
    queryKey: ["product_sales", recId, canSeeRawPrices],
    queryFn: async () => {
      // For barbers: omit price_at_sale to avoid exposing raw prices.
      const cols = canSeeRawPrices
        ? "product_id, price_at_sale, products(name, brand)"
        : "product_id, products(name, brand)";
      const { data, error } = await supabase
        .from("product_sales")
        .select(cols as never)
        .eq("recommendation_id", recId);
      if (error) throw error;
      return ((data ?? []) as unknown) as Array<{
        product_id: string;
        price_at_sale?: number | null;
        products: { name: string; brand: string | null } | null;
      }>;
    },
  });
  const soldSet = sales ? new Set(sales.map((s) => s.product_id)) : undefined;
  const totalTicket = canSeeRawPrices
    ? (sales ?? []).reduce((sum, s) => sum + Number(s.price_at_sale ?? 0), 0)
    : 0;

  const markSold = useMutation({
    mutationFn: async ({ productId, price }: { productId: string; price: number | null }) => {
      if (!rec?.clients?.id) throw new Error(t("rec_missingClient"));
      const { data: userRes } = await supabase.auth.getUser();
      const { error } = await supabase.from("product_sales").insert({
        recommendation_id: recId,
        product_id: productId,
        client_id: rec.clients.id,
        sold_by: userRes.user?.id ?? null,
        price_at_sale: price,
        visit_id: rec.visit_id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("rec_addedToSale"));
      qc.invalidateQueries({ queryKey: ["product_sales", recId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const undoSale = useMutation({
    mutationFn: async (productId: string) => {
      const { error } = await supabase
        .from("product_sales")
        .delete()
        .eq("recommendation_id", recId)
        .eq("product_id", productId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("rec_saleRemoved"));
      qc.invalidateQueries({ queryKey: ["product_sales", recId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <div className="text-muted-foreground text-sm">{t("rec_loading")}</div>;
  if (!rec) return <div className="text-muted-foreground text-sm">{t("rec_notFound")}</div>;

  const styleProfile = extractProfile(rec.raw_response);
  const adjust = extractAdjust(rec.raw_response);
  const evolutionPlan = extractEvolutionPlan(rec.raw_response);
  const consultationSummary = (rec.clients as { consultation_summary?: { styleIntent?: string } | null } | null)
    ?.consultation_summary ?? null;
  const refineOnly =
    isRefineOnlyFromRaw(rec.raw_response) || consultationSummary?.styleIntent === "refine_current";

  // ========== CLIENT VIEW MODE ==========
  if (clientMode) {
    const metricsC = computeStyleMetrics(rec.raw_response, rec.haircut_recommendation);
    return (
      <div className="fixed inset-0 z-[60] bg-background overflow-y-auto overscroll-contain">
        <button
          type="button"
          onClick={() => setClientMode(false)}
          className="fixed top-5 right-5 z-[70] inline-flex items-center gap-2 px-4 py-2 rounded-full border border-gold/30 bg-background/60 backdrop-blur-md text-xs uppercase tracking-[0.25em] text-gold hover:bg-gold/10 transition-all"
        >
          <EyeOff className="h-3.5 w-3.5" />
          {t("rec_exitClientMode")}
        </button>

        {/* ACT 1 — HERO */}
        <section className="relative min-h-screen flex items-center justify-center overflow-hidden px-6 py-24">
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute top-1/4 left-1/4 h-[40rem] w-[40rem] rounded-full bg-gold/10 blur-[120px] animate-pulse" />
            <div
              className="absolute bottom-1/4 right-1/4 h-[36rem] w-[36rem] rounded-full bg-gold/5 blur-[120px] animate-pulse"
              style={{ animationDelay: "1.5s" }}
            />
          </div>
          <div className="relative max-w-3xl text-center space-y-10 client-fade-in">
            <div className="space-y-3">
              <div className="text-[10px] uppercase tracking-[0.5em] text-gold/80">
                {t("rec_heroEyebrow")}
              </div>
              <div className="h-px w-12 bg-gold/40 mx-auto" />
            </div>
            <h1 className="font-display text-5xl sm:text-7xl lg:text-8xl tracking-tight text-foreground leading-[0.95]">
              {rec.clients?.full_name?.split(" ")[0]}
            </h1>
            <p className="text-lg sm:text-xl text-muted-foreground italic font-light max-w-xl mx-auto">
              Hemos diseñado un look pensado únicamente para ti.
            </p>
            <div className="pt-12 flex flex-col items-center gap-3 text-muted-foreground/60 animate-bounce-slow">
              <span className="text-[10px] uppercase tracking-[0.4em]">Desliza</span>
              <div className="h-10 w-px bg-gradient-to-b from-gold/60 to-transparent" />
            </div>
          </div>
        </section>

        {/* ACT 2 — PHOTO */}
        {rec.client_photos?.storage_path && (
          <section className="relative min-h-screen flex items-center justify-center px-6 py-24">
            <div className="relative max-w-2xl w-full client-fade-in">
              <div className="absolute -inset-6 bg-gradient-to-br from-gold/30 via-transparent to-gold/15 blur-3xl opacity-70" />
              <div className="relative overflow-hidden rounded-[2rem] border border-gold/30 shadow-[0_40px_120px_-30px_hsl(var(--gold)/0.5)]">
                <SignedPhoto path={rec.client_photos.storage_path} />
              </div>
              <div className="text-center mt-8">
                <div className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.4em] text-gold/80">
                  <Sparkles className="h-3 w-3" /> Analizado por IA
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ACT 3 — THE LOOK */}
        <section className="relative min-h-screen flex items-center justify-center px-6 py-32">
          <div className="max-w-4xl text-center space-y-12 client-fade-in">
            <div className="text-[10px] uppercase tracking-[0.5em] text-gold/80">Tu nuevo look</div>
            <h2 className="font-display text-5xl sm:text-7xl lg:text-8xl tracking-tight text-foreground leading-[1] max-w-3xl mx-auto">
              {rec.haircut_recommendation}
            </h2>
            {rec.beard_recommendation && rec.beard_recommendation !== "N/A" && (
              <div className="space-y-3 pt-4">
                <div className="h-px w-8 bg-gold/40 mx-auto" />
                <p className="font-display text-2xl sm:text-4xl text-foreground/70 italic font-light">
                  con {rec.beard_recommendation}
                </p>
              </div>
            )}
            {adjust.isAdjust && (
              <p className="text-base sm:text-lg text-muted-foreground italic font-light max-w-xl mx-auto pt-6">
                {t("rec_adjustTone")}
              </p>
            )}
          </div>
        </section>

        {/* ACT 4 — METRICS */}
        <section className="relative px-6 py-24">
          <div className="max-w-5xl mx-auto client-fade-in">
            <div className="text-center mb-16">
              <div className="text-[10px] uppercase tracking-[0.5em] text-gold/80 mb-3">Tu match</div>
              <div className="font-display text-7xl sm:text-8xl text-gold leading-none">
                {metricsC.compatibility}
                <span className="text-4xl text-muted-foreground/50">%</span>
              </div>
              <p className="text-sm text-muted-foreground italic mt-4">
                Compatibilidad con tu rostro y cabello
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border/50">
              <ClientMetric label="Mantenimiento" value={metricsC.maintenance.label} />
              <ClientMetric label="Peinado" value={metricsC.styling.label} />
              <ClientMetric label="Frecuencia" value={metricsC.frequency} />
            </div>
          </div>
        </section>

        {/* ACT 5 — INSPIRATION */}
        {rec.haircut_recommendation && (
          <section className="relative px-4 sm:px-6 py-24">
            <div className="max-w-6xl mx-auto client-fade-in">
              <div className="text-center mb-12">
                <div className="text-[10px] uppercase tracking-[0.5em] text-gold/80 mb-3">Inspiración</div>
                <h3 className="font-display text-4xl sm:text-5xl text-foreground">Así se verá</h3>
              </div>
              <StyleGallery
                haircut={rec.haircut_recommendation}
                profile={styleProfile}
                recId={recId}
                large
              />
            </div>
          </section>
        )}

        {evolutionPlan && (
          <section className="relative px-6 py-16">
            <div className="max-w-4xl mx-auto client-fade-in">
              <StyleEvolutionPlan plan={evolutionPlan} refineOnly={refineOnly} variant="client" />
            </div>
          </section>
        )}

        {/* ACT 6 — RITUAL */}
        {rec.recommended_products && rec.recommended_products.length > 0 && (
          <section className="relative px-6 py-32 border-t border-border/40">
            <div className="max-w-5xl mx-auto">
              <div className="text-center mb-20 client-fade-in">
                <div className="text-[10px] uppercase tracking-[0.5em] text-gold/80 mb-3">Tu ritual</div>
                <h3 className="font-display text-4xl sm:text-6xl text-foreground leading-tight">
                  Productos seleccionados
                </h3>
                <p className="text-base text-muted-foreground italic mt-4 max-w-md mx-auto">
                  Mantén el look. Cuídalo como en la barbería.
                </p>
              </div>
              <div className="space-y-24">
                {rec.recommended_products.map((rp, i) => {
                  const pitch = parsePitch(rp.reason);
                  const product = rp.products;
                  const productId = product?.id;
                  const sold = productId ? soldSet?.has(productId) : false;
                  const tagline =
                    pitch?.barber_pitch ||
                    pitch?.result ||
                    pitch?.why_for_client ||
                    t("rec_defaultTagline");
                  const reverse = i % 2 === 1;
                  return (
                    <div
                      key={i}
                      className={`grid md:grid-cols-2 gap-10 lg:gap-16 items-center client-fade-in ${
                        reverse ? "md:[&>*:first-child]:order-last" : ""
                      }`}
                    >
                      <div className="space-y-5">
                        <div className="text-[10px] uppercase tracking-[0.4em] text-gold/80">
                          {product?.category ?? `Paso ${i + 1}`}
                        </div>
                        <h4 className="font-display text-4xl sm:text-5xl text-foreground leading-tight">
                          {product?.name}
                        </h4>
                        {product?.brand && (
                          <div className="text-sm uppercase tracking-[0.3em] text-muted-foreground">
                            {product.brand}
                          </div>
                        )}
                        <p className="text-lg text-foreground/75 italic font-light leading-relaxed">
                          "{tagline}"
                        </p>
                        {pitch && (
                          <div className="space-y-2 pt-2 text-sm text-muted-foreground">
                            {pitch.when_to_use && (
                              <div className="flex gap-3">
                                <Clock className="h-4 w-4 text-gold/70 mt-0.5 shrink-0" />
                                <span>{pitch.when_to_use}</span>
                              </div>
                            )}
                            {pitch.how_to_use && (
                              <div className="flex gap-3">
                                <Sparkle className="h-4 w-4 text-gold/70 mt-0.5 shrink-0" />
                                <span>{pitch.how_to_use}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-center md:items-start gap-6">
                        <div className="relative">
                          <div className="absolute -inset-8 bg-gold/10 blur-3xl rounded-full" />
                          <div className="relative font-display text-6xl sm:text-7xl text-foreground">
                            {product?.price != null ? formatCRC(Number(product.price)) : "—"}
                          </div>
                        </div>
                        {sold ? (
                          <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-sm">
                            <Check className="h-4 w-4" /> {t("rec_sold")}
                          </div>
                        ) : (
                          <Button
                            size="lg"
                            className="bg-gold text-background hover:bg-gold/90 font-semibold rounded-full px-8 py-6 text-base shadow-[0_20px_60px_-15px_hsl(var(--gold)/0.7)]"
                            onClick={() =>
                              productId &&
                              markSold.mutate({ productId, price: product?.price ?? null })
                            }
                            disabled={markSold.isPending || !productId}
                          >
                            <Check className="h-5 w-5 mr-2" /> {t("rec_markAsSold")}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* CLOSING */}
        <section className="relative min-h-[60vh] flex items-center justify-center px-6 py-24 border-t border-border/40">
          <div className="text-center space-y-6 client-fade-in">
            <Sparkles className="h-6 w-6 text-gold mx-auto" />
            <p className="font-display text-3xl sm:text-4xl text-foreground italic font-light max-w-xl">
              "El estilo no se sigue. Se cultiva."
            </p>
            <div className="text-[10px] uppercase tracking-[0.4em] text-muted-foreground/60">
              Premium Barber & Atelier
            </div>
          </div>
        </section>

        <style>{`
          @keyframes clientFadeIn {
            from { opacity: 0; transform: translateY(24px); }
            to { opacity: 1; transform: translateY(0); }
          }
          .client-fade-in { animation: clientFadeIn 1s ease-out both; }
          @keyframes bounceSlow {
            0%, 100% { transform: translateY(0); opacity: 0.6; }
            50% { transform: translateY(8px); opacity: 1; }
          }
          .animate-bounce-slow { animation: bounceSlow 2.4s ease-in-out infinite; }
        `}</style>
      </div>
    );
  }

  // ========== STAFF / FULL VIEW ==========
  const metrics = computeStyleMetrics(rec.raw_response, rec.haircut_recommendation);
  const productCount = rec.recommended_products?.length ?? 0;
  return (
    <div className="-mx-4 sm:-mx-6">
      {/* Back link */}
      {rec.clients && (
        <div className="px-4 sm:px-6 pt-2">
          <Link
            to="/customers/$clientId"
            params={{ clientId: rec.clients.id }}
            className="inline-flex items-center text-xs text-muted-foreground hover:text-gold transition-colors"
          >
            <ArrowLeft className="h-3 w-3 mr-1" /> {t("rec_back")} {rec.clients.full_name}
          </Link>
        </div>
      )}

      {/* CINEMATIC HERO */}
      <section className="relative overflow-hidden border-b border-gold/20 mt-2">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -top-40 left-1/3 h-96 w-96 rounded-full bg-gold/15 blur-3xl" />
          <div className="absolute -bottom-40 right-1/4 h-96 w-96 rounded-full bg-gold/10 blur-3xl" />
          <div
            className="absolute inset-0 opacity-[0.05]"
            style={{
              backgroundImage:
                "linear-gradient(hsl(var(--gold)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--gold)) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
          />
        </div>

        <div className="relative max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-10 py-10 lg:py-16 grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Photo — protagonist */}
          <div className="lg:col-span-5 order-1">
            {rec.client_photos?.storage_path ? (
              <div className="relative">
                <div className="absolute -inset-3 bg-gradient-to-br from-gold/30 via-transparent to-gold/10 blur-2xl opacity-60" />
                <div className="relative overflow-hidden rounded-3xl border border-gold/30 shadow-[0_30px_80px_-20px_hsl(var(--gold)/0.4)]">
                  <SignedPhoto path={rec.client_photos.storage_path} />
                  <div className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-background/70 backdrop-blur-md border border-gold/40 text-[10px] uppercase tracking-[0.25em] text-gold">
                    <Sparkles className="h-3 w-3" /> AI Analyzed
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Headline */}
          <div className="lg:col-span-7 order-2 space-y-6">
            <div>
              <div className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.3em] text-gold mb-3">
                <span className="h-px w-8 bg-gold/60" />
                {t("rec_heroEyebrow")}
              </div>
              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl xl:text-7xl tracking-tight text-foreground leading-[1.05]">
                {rec.haircut_recommendation}
              </h1>
              {rec.beard_recommendation && rec.beard_recommendation !== "N/A" && (
                <p className="mt-4 font-display text-xl sm:text-2xl text-foreground/80 italic">
                  + {rec.beard_recommendation}
                </p>
              )}
            </div>

            {/* Compatibility ring + meta */}
            <div className="flex flex-wrap items-center gap-6">
              <CompatibilityRing value={metrics.compatibility} />
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
                  {rec.clients?.full_name}
                </div>
                <div className="text-sm text-foreground/70">
                  {new Date(rec.created_at).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                onClick={() => setClientMode(true)}
                size="lg"
                className="bg-gold text-background hover:bg-gold/90 shadow-[0_10px_40px_-10px_hsl(var(--gold)/0.7)] font-semibold"
              >
                <Eye className="h-4 w-4 mr-2" /> {t("rec_clientMode")}
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* METRICS STRIP — Sephora/Apple style */}
      <section className="border-b border-border/60 bg-background/40">
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-10 py-6 grid grid-cols-2 md:grid-cols-4 gap-4">
          <MetricTile
            icon={<Activity className="h-4 w-4" />}
            fallbackLabel="Mantenimiento"
            value={metrics.maintenance.label}
            level={metrics.maintenance.level}
          />
          <MetricTile
            icon={<Wand2 className="h-4 w-4" />}
            fallbackLabel="Dificultad de peinado"
            value={metrics.styling.label}
            level={metrics.styling.level}
          />
          <MetricTile
            icon={<Calendar className="h-4 w-4" />}
            fallbackLabel="Frecuencia"
            value={metrics.frequency}
          />
          <MetricTile
            icon={<ShoppingBag className="h-4 w-4" />}
            fallbackLabel="Productos sugeridos"
            value={`${productCount}`}
          />
        </div>
      </section>

      {/* EDITORIAL LAYOUT */}
      <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-10 py-10 lg:py-14 space-y-14">
        {/* Adjust mode comparison */}
        {adjust.isAdjust && (adjust.currentStyleSummary || adjust.previousHaircut) && (
          <section>
            <SectionEyebrow icon={<TrendingUp className="h-3 w-3" />} label={t("rec_adjustEyebrow")} />
            <div className="grid md:grid-cols-2 gap-5 mt-4">
              <div className="rounded-2xl border border-border bg-card/40 p-6">
                <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-2">
                  {t("rec_currentStyle")}
                </div>
                <p className="text-foreground/80 text-lg leading-snug">
                  {adjust.currentStyleSummary ?? adjust.previousHaircut}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-gold/40 bg-gold/5 p-6 shadow-[0_0_40px_-10px_hsl(var(--gold)/0.4)]">
                <div className="text-[10px] uppercase tracking-[0.2em] text-gold mb-2">
                  {t("rec_recommendedAdjustment")}
                </div>
                <p className="text-foreground text-lg leading-snug">{rec.haircut_recommendation}</p>
              </div>
            </div>
          </section>
        )}

        {/* Style gallery — premium showcase */}
        {rec.haircut_recommendation && (
          <section>
            <SectionEyebrow icon={<Sparkle className="h-3 w-3" />} label="Inspiración visual" />
            <div className="mt-4">
              <StyleGallery haircut={rec.haircut_recommendation} profile={styleProfile} recId={recId} large />
            </div>
          </section>
        )}

        {/* Evolution plan */}
        {evolutionPlan && (
          <section>
            <StyleEvolutionPlan plan={evolutionPlan} refineOnly={refineOnly} variant="staff" />
          </section>
        )}

        {/* AI insights — collapsed editorial blocks */}
        {(rec.facial_analysis || rec.hair_analysis || rec.reasoning) && (
          <section>
            <SectionEyebrow icon={<Sparkles className="h-3 w-3" />} label="Análisis IA" />
            <div className="grid md:grid-cols-3 gap-4 mt-4">
              {rec.facial_analysis && (
                <InsightCard title={t("rec_facial")} text={rec.facial_analysis} />
              )}
              {rec.hair_analysis && (
                <InsightCard title={t("rec_hairChars")} text={rec.hair_analysis} />
              )}
              {rec.reasoning && (
                <InsightCard title={t("rec_reasoning")} text={rec.reasoning} />
              )}
            </div>
          </section>
        )}

        {/* Send to reception */}
        {rec.clients?.id && (
          <SendToReceptionCard
            recommendationId={recId}
            preselectedBarberId={preselectedBarberId ?? null}
            clientId={rec.clients.id}
            visitId={rec.visit_id ?? null}
            analysisFocus={
              ((rec as unknown as { analysis_focus?: "hair" | "beard" | "hair_beard" }).analysis_focus)
                ?? (rec.beard_recommendation && rec.beard_recommendation !== "N/A" ? "hair_beard" : "hair")
            }
            haircutText={rec.haircut_recommendation ?? ""}
            beardText={rec.beard_recommendation ?? ""}
            recommendedProducts={(rec.recommended_products ?? [])
              .filter((rp) => rp.products?.id)
              .map((rp) => ({
                product_id: rp.products!.id,
                name: rp.products!.name,
                brand: rp.products!.brand ?? null,
                reason: rp.reason ?? null,
              }))}
          />
        )}

        {/* Sales summary */}
        <section>
          <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
            <div>
              <SectionEyebrow icon={<ShoppingBag className="h-3 w-3" />} label={t("rec_totalTicket")} />
            </div>
            {canSeeRawPrices && (
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                  {t("rec_soldFromThis")}
                </div>
                <div className="font-display text-3xl text-gold">{formatCRC(totalTicket)}</div>
              </div>
            )}
          </div>
          {sales && sales.length > 0 ? (
            <div className="divide-y divide-border border border-border rounded-2xl overflow-hidden bg-card/30">
              {sales.map((s, i) => (
                <div key={i} className="flex items-center justify-between px-5 py-3 text-sm">
                  <div>
                    <div className="text-foreground">{s.products?.name}</div>
                    {s.products?.brand && (
                      <div className="text-xs text-muted-foreground">{s.products.brand}</div>
                    )}
                  </div>
                  {canSeeRawPrices && (
                    <div className="font-medium text-foreground">
                      {formatCRC(Number(s.price_at_sale ?? 0))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("rec_noSalesYet")}</p>
          )}
        </section>

        {/* Products — Sephora/Apple grid */}
        <section>
          <div className="flex items-end justify-between mb-6 flex-wrap gap-3">
            <div>
              <SectionEyebrow icon={<ShoppingBag className="h-3 w-3" />} label="Curated for you" />
              <h2 className="font-display text-3xl sm:text-4xl text-foreground mt-2">
                {t("rec_suggested")}
              </h2>
            </div>
          </div>

          {rec.recommended_products && rec.recommended_products.length > 0 ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {rec.recommended_products.map((rp, i) => {
                const pitch = parsePitch(rp.reason);
                const product = rp.products;
                const productId = product?.id;
                const sold = productId ? soldSet?.has(productId) : false;
                const tagline =
                  pitch?.barber_pitch ||
                  pitch?.result ||
                  pitch?.why_for_client ||
                  t("rec_defaultTagline");
                return (
                  <div
                    key={i}
                    className="group relative rounded-2xl border border-border bg-gradient-to-br from-card via-card to-background/60 p-6 flex flex-col transition-all duration-300 hover:border-gold/50 hover:shadow-[0_20px_60px_-20px_hsl(var(--gold)/0.4)] hover:-translate-y-1"
                  >
                    {sold && (
                      <div className="absolute top-4 right-4">
                        <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                          <Check className="h-3 w-3 mr-1" /> {t("rec_sold")}
                        </Badge>
                      </div>
                    )}

                    {product?.category && (
                      <div className="text-[10px] uppercase tracking-[0.25em] text-gold/80 mb-3">
                        {product.category}
                      </div>
                    )}

                    <h3 className="font-display text-2xl text-foreground leading-tight">
                      {product?.name}
                    </h3>
                    {product?.brand && (
                      <div className="text-sm text-muted-foreground mt-1">{product.brand}</div>
                    )}

                    <p className="text-sm text-foreground/75 italic mt-4 leading-relaxed">
                      "{tagline}"
                    </p>

                    {pitch && (
                      <div className="space-y-2.5 text-sm mt-5">
                        <PitchRow icon={<Clock className="h-3.5 w-3.5 text-gold" />} label={t("rec_when")} text={pitch.when_to_use} />
                        <PitchRow icon={<Sparkle className="h-3.5 w-3.5 text-gold" />} label={t("rec_how")} text={pitch.how_to_use} />
                      </div>
                    )}

                    <div className="mt-auto pt-6 flex items-end justify-between gap-3">
                      <div>
                        {product?.price != null ? (
                          <span className="font-display text-2xl text-foreground">
                            {formatCRC(Number(product.price))}
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-xs">
                            {t("rec_priceOnRequest")}
                          </span>
                        )}
                      </div>
                      {sold ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => productId && undoSale.mutate(productId)}
                          disabled={undoSale.isPending}
                        >
                          {t("rec_undo")}
                        </Button>
                      ) : (
                        <Button
                          size="default"
                          className="bg-gold text-background hover:bg-gold/90 font-semibold shadow-[0_8px_24px_-8px_hsl(var(--gold)/0.6)]"
                          onClick={() =>
                            productId && markSold.mutate({ productId, price: product?.price ?? null })
                          }
                          disabled={markSold.isPending || !productId}
                        >
                          <Check className="h-4 w-4 mr-2" /> {t("rec_markAsSold")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("rec_noProducts")}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function SectionEyebrow({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.3em] text-gold">
      <span className="h-px w-6 bg-gold/50" />
      {icon}
      {label}
    </div>
  );
}

function ClientMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-6 py-8 text-center">
      <div className="text-[10px] uppercase tracking-[0.4em] text-muted-foreground mb-3">{label}</div>
      <div className="font-display text-2xl sm:text-3xl text-foreground">{value}</div>
    </div>
  );
}

function InsightCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card/40 p-5">
      <div className="text-[10px] uppercase tracking-[0.2em] text-gold/80 mb-2">{title}</div>
      <p className="text-sm text-foreground/80 leading-relaxed">{text}</p>
    </div>
  );
}

function MetricTile({
  icon,
  fallbackLabel,
  value,
  level,
}: {
  icon: React.ReactNode;
  fallbackLabel: string;
  value: string;
  level?: "low" | "medium" | "high";
}) {
  const dot =
    level === "low"
      ? "bg-emerald-400"
      : level === "high"
      ? "bg-amber-400"
      : level === "medium"
      ? "bg-gold"
      : "bg-muted-foreground/40";
  return (
    <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center gap-3 hover:border-gold/40 transition-colors">
      <div className="h-10 w-10 rounded-full bg-gold/10 text-gold flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground truncate">
          {fallbackLabel}
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          {level && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />}
          <div className="font-display text-lg text-foreground truncate">{value}</div>
        </div>
      </div>
    </div>
  );
}

function CompatibilityRing({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  const r = 30;
  const c = 2 * Math.PI * r;
  const offset = c - (v / 100) * c;
  return (
    <div className="relative h-20 w-20 shrink-0">
      <svg viewBox="0 0 80 80" className="h-20 w-20 -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="hsl(var(--border))" strokeWidth="6" />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="hsl(var(--gold))"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ filter: "drop-shadow(0 0 6px hsl(var(--gold)))" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-display text-xl text-gold leading-none">{v}%</div>
        <div className="text-[8px] uppercase tracking-widest text-muted-foreground mt-0.5">
          Match
        </div>
      </div>
    </div>
  );
}

type StyleMetrics = {
  compatibility: number;
  maintenance: { label: string; level: "low" | "medium" | "high" };
  styling: { label: string; level: "low" | "medium" | "high" };
  frequency: string;
};

function computeStyleMetrics(raw: unknown, haircut: string | null): StyleMetrics {
  const text = `${haircut ?? ""}`.toLowerCase();
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const parsed =
    obj.parsed && typeof obj.parsed === "object" ? (obj.parsed as Record<string, unknown>) : obj;

  // Compatibility heuristic from confidence/score if present, otherwise high baseline
  let compatibility = 92;
  const conf = parsed.confidence ?? parsed.match_score ?? obj.confidence;
  if (typeof conf === "number") {
    compatibility = conf <= 1 ? Math.round(conf * 100) : Math.round(conf);
  }

  // Maintenance: short/buzz/fade => low, medium textured => medium, long/pompadour => high
  let maintenance: StyleMetrics["maintenance"] = { label: "Media", level: "medium" };
  if (/buzz|crew|short|rapado|skin\s*fade/.test(text))
    maintenance = { label: "Baja", level: "low" };
  else if (/pompadour|quiff|slick|long|larg|undercut/.test(text))
    maintenance = { label: "Alta", level: "high" };

  // Styling difficulty
  let styling: StyleMetrics["styling"] = { label: "Media", level: "medium" };
  if (/buzz|crew|natural|messy|texturizad/.test(text))
    styling = { label: "Fácil", level: "low" };
  else if (/pompadour|slick|quiff|side\s*part|raya/.test(text))
    styling = { label: "Avanzada", level: "high" };

  // Frequency
  let frequency = "4 semanas";
  if (/fade|taper|skin/.test(text)) frequency = "2-3 semanas";
  else if (/long|larg|pompadour/.test(text)) frequency = "5-6 semanas";

  return { compatibility, maintenance, styling, frequency };
}

function SignedPhoto({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let m = true;
    supabase.storage.from("client-photos").createSignedUrl(path, 3600).then(({ data }) => {
      if (m) setUrl(data?.signedUrl ?? null);
    });
    return () => { m = false; };
  }, [path]);
  if (!url) return <div className="aspect-square bg-muted rounded-md animate-pulse" />;
  return <img src={url} alt="Analyzed" className="w-full rounded-md" />;
}

type Pitch = { barber_pitch?: string; why_for_client: string; when_to_use: string; how_to_use: string; result: string };

function parsePitch(reason: string | null | undefined): Pitch | null {
  if (!reason) return null;
  try {
    const obj = JSON.parse(reason);
    if (obj && typeof obj === "object" && "why_for_client" in obj) return obj as Pitch;
  } catch {
    // not JSON — legacy plain text
  }
  return null;
}

function PitchRow({ icon, label, text, large = false }: { icon: React.ReactNode; label: string; text: string; large?: boolean }) {
  return (
    <div className="flex gap-2">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div>
        <div className={`uppercase tracking-wider text-muted-foreground ${large ? "text-[11px]" : "text-[10px]"}`}>{label}</div>
        <div className={`text-foreground/90 leading-snug ${large ? "text-base mt-0.5" : ""}`}>{text}</div>
      </div>
    </div>
  );
}

function extractProfile(raw: unknown): StyleProfile | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const parsed = (obj.parsed && typeof obj.parsed === "object" ? (obj.parsed as Record<string, unknown>) : obj);
  const len = parsed.hair_length;
  const tex = parsed.hair_texture;
  const dens = parsed.hair_density;
  const hl = parsed.hairline;
  // Map AI's granular density/hairline to the gallery's coarse buckets.
  const density: "low" | "medium" | "high" | null =
    dens === "very_low" || dens === "low" ? "low" :
    dens === "medium" ? "medium" :
    dens === "high" ? "high" : null;
  const hairline: "normal" | "receding" | null =
    hl === "mild_recession" || hl === "strong_recession" ? "receding" :
    hl === "normal" ? "normal" : null;
  return {
    hair_length: len === "short" || len === "medium" || len === "long" ? len : null,
    hair_texture: tex === "straight" || tex === "wavy" || tex === "curly" || tex === "coily" ? tex : null,
    color_intent: null,
    hair_density: density,
    hairline,
  };
}

type AdjustInfo = { isAdjust: boolean; previousHaircut: string | null; currentStyleSummary: string | null };

function extractAdjust(raw: unknown): AdjustInfo {
  if (!raw || typeof raw !== "object") return { isAdjust: false, previousHaircut: null, currentStyleSummary: null };
  const obj = raw as Record<string, unknown>;
  const mode = obj.returning_mode;
  const prev = obj.previous_haircut;
  const parsed = obj.parsed && typeof obj.parsed === "object" ? (obj.parsed as Record<string, unknown>) : obj;
  const current = parsed.current_style_summary;
  return {
    isAdjust: mode === "adjust",
    previousHaircut: typeof prev === "string" && prev.trim() ? prev : null,
    currentStyleSummary: typeof current === "string" && current.trim() ? current : null,
  };
}
