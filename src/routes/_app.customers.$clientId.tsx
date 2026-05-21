import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, Calendar, Camera, Sparkles, Phone, Mail, Star, Trash2, Loader2, ShieldAlert, MessageCircle, History, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ClientMemoryCard } from "@/components/ClientMemoryCard";
import { ActiveTicketCard } from "@/components/ActiveTicketCard";
import { InlineConversation } from "@/components/ConversationThread";
import type { ClientMemory } from "@/lib/client-memory";
import { formatCRC } from "@/lib/currency";
import { ClientStatusBadge } from "@/components/ClientStatusBadge";
import { classifyClient } from "@/lib/client-status";
import { AppointmentDialog } from "@/components/AppointmentDialog";

export const Route = createFileRoute("/_app/customers/$clientId")({
  component: CustomerProfile,
});

interface PhotoRow {
  id: string;
  storage_path: string;
  is_primary: boolean;
  created_at: string;
}

function CustomerProfile() {
  const { clientId } = Route.useParams();
  const navigate = useNavigate();
  const t = useT();
  const { user, hasAnyRole, hasRole } = useAuth();
  const qc = useQueryClient();
  const canManagePhotos = hasAnyRole(["admin", "barber"]);
  const isAdmin = hasRole("admin");
  // Barbers must NEVER see raw price fields (full ticket / product price).
  // Admins and reception can see prices (admin = financials, reception = charging).
  const canSeeRawPrices = hasAnyRole(["admin", "receptionist"]);
  const [pendingDelete, setPendingDelete] = useState<
    | { scope: "single_recommendation"; recommendationId: string }
    | { scope: "all_recommendations" | "visits" | "all_history" }
    | null
  >(null);
  const [apptOpen, setApptOpen] = useState(false);

  const { data: client, isLoading } = useQuery({
    queryKey: ["client", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_client_secure", { p_client_id: clientId });
      if (error) throw error;
      return data as {
        id: string;
        full_name: string;
        phone: string | null;
        phone_masked: string | null;
        phone_protected: boolean;
        email: string | null;
        notes: string | null;
        date_of_birth: string | null;
        hair_type: string | null;
        beard_type: string | null;
        client_memory: ClientMemory | null;
        consultation_summary: unknown;
        created_at: string;
        updated_at: string;
      } | null;
    },
  });

  const { data: visits } = useQuery({
    queryKey: ["client-visits", clientId],
    queryFn: async () => {
      const { data } = await supabase
        .from("visits")
        .select("*")
        .eq("client_id", clientId)
        .order("visit_date", { ascending: false });
      return data ?? [];
    },
  });

  const { data: recommendations } = useQuery({
    queryKey: ["client-recs", clientId],
    queryFn: async () => {
      const { data } = await supabase
        .from("ai_recommendations")
        .select("*, recommended_products(reason, products(name, brand, category))")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const { data: salesRecs } = useQuery({
    queryKey: ["client-sales-recs", clientId],
    queryFn: async () => {
      const { data } = await supabase
        .from("sales_recommendations")
        .select(
          "id, status, created_at, recommended_service, service_confirmed, barber_id, barbers!sales_recommendations_barber_id_fkey(full_name, deleted_at), sales_recommendation_items(id, sold_status, price_at_sale, products(id, name, brand))",
        )
        .eq("client_id", clientId)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const { data: photos } = useQuery({
    queryKey: ["client-photos", clientId],
    queryFn: async (): Promise<PhotoRow[]> => {
      const { data } = await supabase
        .from("client_photos")
        .select("id, storage_path, is_primary, created_at, deleted_at")
        .eq("client_id", clientId)
        .is("deleted_at", null)
        .order("is_primary", { ascending: false })
        .order("created_at", { ascending: false });
      return (data ?? []).map((p) => ({
        id: p.id,
        storage_path: p.storage_path,
        is_primary: p.is_primary ?? false,
        created_at: p.created_at,
      }));
    },
  });

  const setPrimary = useMutation({
    mutationFn: async (photoId: string) => {
      // Clear current primary, then set the new one
      const { error: clearErr } = await supabase
        .from("client_photos")
        .update({ is_primary: false })
        .eq("client_id", clientId)
        .eq("is_primary", true);
      if (clearErr) throw clearErr;
      const { error } = await supabase
        .from("client_photos")
        .update({ is_primary: true })
        .eq("id", photoId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("customer_primarySet"));
      qc.invalidateQueries({ queryKey: ["client-photos", clientId] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const deletePhoto = useMutation({
    mutationFn: async (photoId: string) => {
      // Check if photo is referenced by recommendations
      const { count } = await supabase
        .from("ai_recommendations")
        .select("id", { count: "exact", head: true })
        .eq("photo_id", photoId);

      // Soft delete (always — preserves history)
      const { error: updErr } = await supabase
        .from("client_photos")
        .update({ deleted_at: new Date().toISOString(), deleted_by: user?.id, is_primary: false })
        .eq("id", photoId);
      if (updErr) throw updErr;

      // Only hard-delete the storage file if no references
      if (!count || count === 0) {
        const photo = photos?.find((p) => p.id === photoId);
        if (photo) {
          await supabase.storage.from("client-photos").remove([photo.storage_path]);
        }
      }
      return { hadReferences: !!count && count > 0 };
    },
    onSuccess: ({ hadReferences }) => {
      if (hadReferences) {
        toast.success(t("customer_photoDeleted"), { description: t("customer_photoInUseWarning") });
      } else {
        toast.success(t("customer_photoDeleted"));
      }
      qc.invalidateQueries({ queryKey: ["client-photos", clientId] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("customer_photoDeleteFailed")),
  });

  const deleteHistory = useMutation({
    mutationFn: async (
      payload:
        | { scope: "single_recommendation"; recommendationId: string }
        | { scope: "all_recommendations" | "visits" | "all_history" }
    ) => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const res = await fetch("/api/admin/delete-history", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ...payload, clientId }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: (_data, variables) => {
      if (import.meta.env.DEV) {
        console.log("[delete-history] cleared scope:", variables.scope, "for client:", clientId, {
          tablesAffected:
            variables.scope === "single_recommendation"
              ? ["ai_recommendations", "recommended_products", "product_sales"]
              : variables.scope === "all_recommendations"
                ? ["ai_recommendations", "recommended_products", "product_sales"]
                : variables.scope === "visits"
                  ? ["visits", "ai_recommendations.visit_id (nulled)", "product_sales.visit_id (nulled)", "client_photos.visit_id (nulled)"]
                  : ["ai_recommendations", "recommended_products", "product_sales", "visits"],
        });
      }
      toast.success(t("admin_deleteSuccess"));
      // Invalidate ALL queries that derive from analysis/visit history so no stale
      // consultation summary, last-visit panel, or history-counts remain cached.
      qc.invalidateQueries({ queryKey: ["client-recs", clientId] });
      qc.invalidateQueries({ queryKey: ["client-visits", clientId] });
      qc.invalidateQueries({ queryKey: ["last-visit-data", clientId] });
      qc.invalidateQueries({ queryKey: ["client-history-counts", clientId] });
      qc.invalidateQueries({ queryKey: ["client-photos", clientId] });
      qc.invalidateQueries({ queryKey: ["client-photos-active", clientId] });
      // Force-remove cached entries so next mount refetches fresh
      qc.removeQueries({ queryKey: ["last-visit-data", clientId] });
      qc.removeQueries({ queryKey: ["client-history-counts", clientId] });
      setPendingDelete(null);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("admin_deleteFailed")),
  });

  if (isLoading) return <div className="text-muted-foreground text-sm">{t("loading")}</div>;
  if (!client) return <div className="text-muted-foreground text-sm">{t("customer_notFound")}</div>;

  const primaryPhoto = photos?.find((p) => p.is_primary);

  return (
    <div>
      <Link to="/customers" className="inline-flex items-center text-xs text-muted-foreground hover:text-gold mb-4">
        <ArrowLeft className="h-3 w-3 mr-1" /> {t("customer_back")}
      </Link>

      <PageHeader
        title={client.full_name}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ClientStatusBadge tier={classifyClient((visits ?? []).length)} />
            <Button
              size="sm"
              className="bg-gold text-gold-foreground hover:bg-gold/90"
              onClick={() => setApptOpen(true)}
            >
              <Calendar className="h-4 w-4 mr-2" /> Nueva cita
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const el = document.getElementById("active-ticket-anchor");
                el?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              <Wallet className="h-4 w-4 mr-2" /> Nuevo ticket
            </Button>
            {client.phone && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const digits = client.phone!.replace(/\D/g, "");
                  const withCC = digits.length <= 9 ? `506${digits}` : digits;
                  window.open(`https://wa.me/${withCC}`, "_blank", "noopener,noreferrer");
                }}
              >
                <MessageCircle className="h-4 w-4 mr-2" /> WhatsApp
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                document.getElementById("visit-history-anchor")?.scrollIntoView({
                  behavior: "smooth", block: "start",
                });
              }}
            >
              <History className="h-4 w-4 mr-2" /> Historial
            </Button>
            <Button size="sm" onClick={() => navigate({ to: "/analysis", search: { clientId } as never })}>
              <Sparkles className="h-4 w-4 mr-2" /> {t("customer_newAnalysis")}
            </Button>
          </div>
        }
      />

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="p-6 bg-card border-border">
          {primaryPhoto && (
            <div className="mb-4">
              <SignedPhoto path={primaryPhoto.storage_path} className="aspect-square w-full rounded-md border border-gold/30 ring-2 ring-gold/20" />
              <div className="mt-2 text-[10px] uppercase tracking-wider text-gold flex items-center gap-1">
                <Star className="h-3 w-3 fill-current" /> {t("customer_primary")}
              </div>
            </div>
          )}
          <h3 className="font-display text-lg mb-4">{t("customer_contact")}</h3>
          <div className="space-y-3 text-sm">
            {(client.phone || client.phone_masked) && (
              <div className="flex items-center gap-2 text-foreground">
                <Phone className="h-4 w-4 text-gold" />
                <span>{client.phone || (client.phone_masked ? `•••• ${client.phone_masked.slice(-4)}` : "")}</span>
                {client.phone_protected && (
                  <span className="text-xs text-muted-foreground" title="Teléfono protegido">🔒</span>
                )}
              </div>
            )}
            {client.phone_protected && !client.phone && !client.phone_masked && (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Phone className="h-4 w-4 text-gold" /> Teléfono protegido 🔒
              </div>
            )}
            {client.email && (
              <div className="flex items-center gap-2 text-foreground"><Mail className="h-4 w-4 text-gold" /> {client.email}</div>
            )}
            {client.hair_type && (
              <div className="text-muted-foreground"><span className="text-xs uppercase tracking-wider">{t("customer_hair")}:</span> <span className="text-foreground ml-1">{client.hair_type}</span></div>
            )}
            {client.beard_type && (
              <div className="text-muted-foreground"><span className="text-xs uppercase tracking-wider">{t("customer_beard")}:</span> <span className="text-foreground ml-1">{client.beard_type}</span></div>
            )}
          </div>
        </Card>

        <Card className="p-6 bg-card border-border lg:col-span-2">
          <h3 className="font-display text-lg mb-4 flex items-center gap-2"><Camera className="h-4 w-4 text-gold" /> {t("customer_photos")}</h3>
          {photos && photos.length > 0 ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
              {photos.map((p) => (
                <PhotoTile
                  key={p.id}
                  photo={p}
                  canManage={canManagePhotos}
                  onSetPrimary={() => setPrimary.mutate(p.id)}
                  onDelete={() => deletePhoto.mutate(p.id)}
                  isUpdating={setPrimary.isPending || deletePhoto.isPending}
                  t={t}
                />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("customer_noPhotos")}</p>
          )}
        </Card>

        <ConsultationSummaryCard
          summary={(client.consultation_summary as ConsultationSummaryData | null) ?? null}
          hasHistory={!!recommendations && recommendations.length > 0}
          t={t}
        />

        <ClientMemoryCard
          clientId={clientId}
          memory={((client as unknown as { client_memory: ClientMemory | null }).client_memory) ?? null}
          canEdit={canManagePhotos}
        />

        <div id="active-ticket-anchor" className="lg:col-span-3 scroll-mt-24">
          <ActiveTicketCard clientId={clientId} clientName={client.full_name} />
        </div>

        <Card className="p-6 bg-card border-border lg:col-span-3">
          <h3 className="font-display text-lg mb-4 flex items-center gap-2"><Sparkles className="h-4 w-4 text-gold" /> {t("customer_aiRecs")}</h3>
          {recommendations && recommendations.length > 0 ? (
            <div className="space-y-4">
              {recommendations.map((r) => (
                <div key={r.id} className="border border-border rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2 gap-2">
                    <div className="text-xs text-muted-foreground">
                      {new Date(r.created_at).toLocaleString()}
                    </div>
                    {isAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[10px] text-destructive hover:text-destructive hover:bg-destructive/10"
                        onClick={() => setPendingDelete({ scope: "single_recommendation", recommendationId: r.id })}
                        disabled={deleteHistory.isPending}
                        title={t("admin_deleteOneRec")}
                      >
                        <Trash2 className="h-3 w-3 mr-1" /> {t("admin_deleteOneRec")}
                      </Button>
                    )}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4 mb-3">
                    <div>
                      <div className="text-xs uppercase tracking-wider text-gold mb-1">{t("customer_haircut")}</div>
                      <div className="text-sm text-foreground">{r.haircut_recommendation}</div>
                    </div>
                    {r.beard_recommendation && (
                      <div>
                        <div className="text-xs uppercase tracking-wider text-gold mb-1">{t("customer_beardLabel")}</div>
                        <div className="text-sm text-foreground">{r.beard_recommendation}</div>
                      </div>
                    )}
                  </div>
                  {r.reasoning && <p className="text-xs text-muted-foreground mb-3">{r.reasoning}</p>}
                  {r.recommended_products && r.recommended_products.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {r.recommended_products.map((rp, i) => (
                        <Badge key={i} variant="secondary" className="bg-gold/10 text-gold border-gold/30">
                          {rp.products?.name}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("customer_noRecs")}</p>
          )}
        </Card>

        <Card id="visit-history-anchor" className="p-6 bg-card border-border lg:col-span-3 scroll-mt-24">
          <h3 className="font-display text-lg mb-4 flex items-center gap-2"><Calendar className="h-4 w-4 text-gold" /> {t("customer_visitHistory")}</h3>
          {visits && visits.length > 0 ? (
            <div className="divide-y divide-border">
              {visits.map((v) => (
                <div key={v.id} className="py-3 flex items-center justify-between">
                  <div>
                    <div className="text-sm text-foreground">{v.services?.join(", ") || t("customer_visit")}</div>
                    {v.notes && <div className="text-xs text-muted-foreground mt-1">{v.notes}</div>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {new Date(v.visit_date).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("customer_noVisits")}</p>
          )}
        </Card>

        {/* Recommended / Sold products + Services performed (from sales recommendations) */}
        <Card className="p-6 bg-card border-border lg:col-span-3">
          <h3 className="font-display text-lg mb-4">{t("sr_recommendedSection")}</h3>
          {(() => {
            const items = (salesRecs ?? []).flatMap((sr) =>
              (sr.sales_recommendation_items ?? []).map((it) => ({ ...it, sr })),
            );
            if (items.length === 0)
              return <p className="text-sm text-muted-foreground">{t("sr_noRecommended")}</p>;
            return (
              <div className="space-y-2">
                {items.map((it) => (
                  <div
                    key={it.id}
                    className="flex items-center justify-between gap-3 flex-wrap py-2 border-b border-border last:border-0"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-foreground">{it.products?.name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">
                        {it.products?.brand}
                        {it.sr.barber_id &&
                          ` · ${t("sr_byBarber")} ${it.sr.barbers && !it.sr.barbers.deleted_at ? it.sr.barbers.full_name : t("staff_deleted")}`}
                        {` · ${new Date(it.sr.created_at).toLocaleDateString()}`}
                      </div>
                    </div>
                    {it.sold_status === "sold" ? (
                      <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                        {t("sr_markSold")}
                      </Badge>
                    ) : it.sold_status === "not_sold" ? (
                      <Badge className="bg-muted text-muted-foreground">{t("sr_markNotSold")}</Badge>
                    ) : (
                      <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">
                        {t("sr_status_pending")}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </Card>

        <Card className="p-6 bg-card border-border lg:col-span-3">
          <h3 className="font-display text-lg mb-4">{t("sr_soldSection")}</h3>
          {(() => {
            const sold = (salesRecs ?? []).flatMap((sr) =>
              (sr.sales_recommendation_items ?? [])
                .filter((it) => it.sold_status === "sold")
                .map((it) => ({ ...it, sr })),
            );
            if (sold.length === 0)
              return <p className="text-sm text-muted-foreground">{t("sr_noSold")}</p>;
            return (
              <div className="space-y-2">
                {sold.map((it) => (
                  <div key={it.id} className="flex items-center justify-between gap-3 flex-wrap py-2 border-b border-border last:border-0">
                    <div>
                      <div className="text-sm text-foreground">{it.products?.name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(it.sr.created_at).toLocaleDateString()}
                      </div>
                    </div>
                    {canSeeRawPrices && it.price_at_sale != null && (
                      <div className="text-sm font-medium text-foreground">
                        {formatCRC(Number(it.price_at_sale))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </Card>

        <Card className="p-6 bg-card border-border lg:col-span-3">
          <h3 className="font-display text-lg mb-4">{t("sr_servicesSection")}</h3>
          {(() => {
            const services = (salesRecs ?? []).filter(
              (sr) => sr.recommended_service && sr.service_confirmed,
            );
            if (services.length === 0)
              return <p className="text-sm text-muted-foreground">{t("sr_noServices")}</p>;
            return (
              <div className="space-y-2">
                {services.map((sr) => (
                  <div key={sr.id} className="flex items-center justify-between gap-3 flex-wrap py-2 border-b border-border last:border-0">
                    <div>
                      <div className="text-sm text-foreground">{sr.recommended_service}</div>
                      <div className="text-xs text-muted-foreground">
                        {sr.barber_id &&
                          `${t("sr_byBarber")} ${sr.barbers && !sr.barbers.deleted_at ? sr.barbers.full_name : t("staff_deleted")} · `}
                        {new Date(sr.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </Card>

        {isAdmin && (() => {
          const hasRecs = !!recommendations && recommendations.length > 0;
          const hasVisits = !!visits && visits.length > 0;
          const hasAnalysis = hasRecs || !!client.consultation_summary;
          const hasAny = hasRecs || hasVisits || hasAnalysis;

          if (import.meta.env.DEV) {
            console.log("[admin-zone] state", { hasRecs, hasVisits, hasAnalysis, hasAny });
          }

          return (
            <Card
              className={
                hasAny
                  ? "p-6 bg-destructive/5 border-destructive/40 lg:col-span-3"
                  : "p-6 bg-muted/30 border-border lg:col-span-3"
              }
            >
              <h3
                className={
                  hasAny
                    ? "font-display text-lg mb-1 flex items-center gap-2 text-destructive"
                    : "font-display text-lg mb-1 flex items-center gap-2 text-muted-foreground"
                }
              >
                <ShieldAlert className="h-4 w-4" /> {t("admin_dangerZone")}
              </h3>
              <p className="text-xs text-muted-foreground mb-4">
                {hasAny ? t("admin_dangerZoneDesc") : t("admin_noHistoryToDelete")}
              </p>
              {hasAny && (
                <div className="grid sm:grid-cols-3 gap-2">
                  <Button
                    variant="outline"
                    className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground disabled:border-border"
                    onClick={() => setPendingDelete({ scope: "all_recommendations" })}
                    disabled={deleteHistory.isPending || !hasRecs}
                  >
                    <Trash2 className="h-4 w-4 mr-2" /> {t("admin_deleteAllRecs")}
                  </Button>
                  <Button
                    variant="outline"
                    className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground disabled:border-border"
                    onClick={() => setPendingDelete({ scope: "visits" })}
                    disabled={deleteHistory.isPending || !hasVisits}
                  >
                    <Trash2 className="h-4 w-4 mr-2" /> {t("admin_deleteVisits")}
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => setPendingDelete({ scope: "all_history" })}
                    disabled={deleteHistory.isPending || !hasAnalysis}
                  >
                    <Trash2 className="h-4 w-4 mr-2" /> {t("admin_deleteAllHistory")}
                  </Button>
                </div>
              )}
            </Card>
          );
        })()}
      </div>

      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("admin_deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("admin_deleteWarning")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) deleteHistory.mutate(pendingDelete);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteHistory.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AppointmentDialog
        open={apptOpen}
        onOpenChange={setApptOpen}
        defaultDate={new Date().toISOString().slice(0, 10)}
        defaultClientId={clientId}
        defaultClientName={client.full_name}
      />
    </div>
  );
}

function PhotoTile({
  photo,
  canManage,
  onSetPrimary,
  onDelete,
  isUpdating,
  t,
}: {
  photo: PhotoRow;
  canManage: boolean;
  onSetPrimary: () => void;
  onDelete: () => void;
  isUpdating: boolean;
  t: (k: Parameters<ReturnType<typeof useT>>[0]) => string;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <div className="relative group">
      <SignedPhoto
        path={photo.storage_path}
        className={`aspect-square w-full rounded-md border ${photo.is_primary ? "border-gold ring-2 ring-gold/30" : "border-border"}`}
      />
      {photo.is_primary && (
        <span className="absolute top-1 left-1 text-[9px] uppercase tracking-wider bg-gold text-background font-semibold px-1.5 py-0.5 rounded flex items-center gap-1">
          <Star className="h-2.5 w-2.5 fill-current" /> {t("customer_primary")}
        </span>
      )}
      {canManage && (
        <div className="absolute inset-x-1 bottom-1 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          {!photo.is_primary && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 px-2 text-[10px] flex-1"
              onClick={onSetPrimary}
              disabled={isUpdating}
              title={t("customer_setPrimary")}
            >
              <Star className="h-3 w-3 mr-1" /> {t("customer_setPrimary")}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="destructive"
            className="h-7 px-2 text-[10px]"
            onClick={() => setConfirmOpen(true)}
            disabled={isUpdating}
            title={t("customer_deletePhoto")}
            aria-label={t("customer_deletePhoto")}
          >
            {isUpdating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
          </Button>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("customer_deletePhotoConfirm")}</AlertDialogTitle>
            <AlertDialogDescription>{t("customer_deletePhotoDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => { setConfirmOpen(false); onDelete(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SignedPhoto({ path, className }: { path: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    supabase.storage.from("client-photos").createSignedUrl(path, 3600).then(({ data }) => {
      if (mounted) setUrl(data?.signedUrl ?? null);
    });
    return () => { mounted = false; };
  }, [path]);
  if (!url) return <div className={`bg-muted animate-pulse ${className ?? "aspect-square w-full rounded-md"}`} />;
  return <img src={url} alt="Customer" loading="lazy" className={`object-cover ${className ?? "aspect-square w-full rounded-md border border-border"}`} />;
}

interface ConsultationSummaryData {
  styleIntent?: string | null;
  styleIntentDetail?: string | null;
  context?: string | null;
  maintenance?: string | null;
  direction?: string | null;
  directionDetail?: string | null;
  lengthChange?: string | null;
  colorIntent?: string | null;
  recordedAt?: string | null;
}

function ConsultationSummaryCard({
  summary,
  hasHistory,
  t,
}: {
  summary: ConsultationSummaryData | null;
  hasHistory: boolean;
  t: (k: Parameters<ReturnType<typeof useT>>[0]) => string;
}) {
  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.log("[ConsultationSummaryCard] render", { hasSummary: !!summary, hasHistory, summary });
  }

  // No analysis history → hide entirely so stale text never lingers.
  if (!hasHistory) return null;
  if (!summary) {
    return (
      <Card className="p-6 bg-card border-border lg:col-span-3">
        <h3 className="font-display text-lg mb-2 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-gold" /> {t("consultSummary_title")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("consultSummary_none")}</p>
      </Card>
    );
  }

  const tx = t as unknown as (k: string) => string;
  const intentMap: Record<string, string> = {
    fresh_change: tx("consult_intent_fresh"),
    refine_current: tx("consult_intent_refine"),
    first_impression: tx("consult_intent_impression"),
    low_effort: tx("consult_intent_low_effort"),
  };
  const dirKey =
    summary.direction === "have_in_mind"
      ? "have"
      : summary.direction === "full_recommendation"
        ? "full"
        : summary.direction ?? null;
  const labelOrKey = (key: string | null | undefined, prefix: string) =>
    key ? tx(`${prefix}${key}`) || key : null;

  const fields: { label: string; value: string | null }[] = [
    { label: t("consultSummary_intent"), value: summary.styleIntent ? intentMap[summary.styleIntent] ?? summary.styleIntent : null },
    { label: t("consultSummary_context"), value: labelOrKey(summary.context, "consult_ctx_") },
    { label: t("consultSummary_maintenance"), value: labelOrKey(summary.maintenance, "consult_maint_") },
    { label: t("consultSummary_direction"), value: labelOrKey(dirKey, "consult_dir_") },
    { label: t("consultSummary_length"), value: labelOrKey(summary.lengthChange, "consult_len_") },
    { label: t("consultSummary_color"), value: labelOrKey(summary.colorIntent, "consult_color_") },
  ].filter((f) => !!f.value);

  return (
    <Card className="p-6 bg-card border-border lg:col-span-3">
      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <h3 className="font-display text-lg flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-gold" /> {t("consultSummary_title")}
        </h3>
        {summary.recordedAt && (
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {t("consultSummary_recordedAt")}: {new Date(summary.recordedAt).toLocaleDateString()}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {fields.map((f) => (
          <Badge
            key={f.label}
            variant="secondary"
            className="bg-gold/10 text-foreground border border-gold/30 px-3 py-1 text-xs"
          >
            <span className="text-gold/90 mr-1.5 uppercase tracking-wider text-[10px]">{f.label}:</span>
            {f.value}
          </Badge>
        ))}
      </div>
      {(summary.styleIntentDetail || summary.directionDetail) && (
        <div className="mt-4 grid sm:grid-cols-2 gap-3">
          {summary.styleIntentDetail && (
            <div className="p-3 rounded-md border border-border bg-background/50">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                {t("consultSummary_styleDetail")}
              </div>
              <p className="text-sm">{summary.styleIntentDetail}</p>
            </div>
          )}
          {summary.directionDetail && (
            <div className="p-3 rounded-md border border-border bg-background/50">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                {t("consultSummary_directionDetail")}
              </div>
              <p className="text-sm">{summary.directionDetail}</p>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
