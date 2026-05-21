import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useI18n, useT } from "@/lib/i18n";
import { sha256Hex } from "@/lib/photo-utils";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { Upload, Sparkles, Loader2, Check, Trash2, Star, AlertTriangle, MessageSquare, Scissors } from "lucide-react";
import { toast } from "sonner";
import { analyzeImageQuality, type QualityReport } from "@/lib/image-quality";
import { ConsultationFlow, type ConsultationAnswers } from "@/components/ConsultationFlow";
import { ReturningCustomerPanel, type ReturningChoice, type LastVisitData } from "@/components/ReturningCustomerPanel";
import { RecommendationAnalyticsPanel } from "@/components/RecommendationAnalyticsPanel";
import { AnalysisStepper, type StepDef } from "@/components/AnalysisStepper";
import { AnalysisLoadingOverlay } from "@/components/AnalysisLoadingOverlay";
import { NewClientDialog } from "@/components/NewClientDialog";
import { displayPhone } from "@/lib/phone-privacy";
import { ClientStatusBadge } from "@/components/ClientStatusBadge";
import { fetchClientStats } from "@/lib/client-status";
import { Input } from "@/components/ui/input";
import { Search, UserPlus } from "lucide-react";
import {
  QuickHairProfileDialog,
  summarizeHairProfile,
  hairProfileWarnings,
  type HairProfile,
} from "@/components/QuickHairProfileDialog";

type Search = { clientId?: string };

export const Route = createFileRoute("/_app/analysis")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    clientId: typeof s.clientId === "string" ? s.clientId : undefined,
  }),
  component: NewAnalysis,
});

interface ExistingPhoto {
  id: string;
  storage_path: string;
  sha256: string | null;
  is_primary: boolean;
}

function NewAnalysis() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { user, hasAnyRole, roles } = useAuth();
  const t = useT();
  const { lang } = useI18n();
  const qc = useQueryClient();

  const [selectedClient, setSelectedClient] = useState<string | undefined>(search.clientId);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reusedPhotoId, setReusedPhotoId] = useState<string | null>(null);
  const [duplicateOf, setDuplicateOf] = useState<ExistingPhoto | null>(null);
  const [quality, setQuality] = useState<QualityReport | null>(null);
  const [checkingQuality, setCheckingQuality] = useState(false);
  const [qualityWarnOpen, setQualityWarnOpen] = useState(false);
  const [qualityOverride, setQualityOverride] = useState(false);
  const [consultation, setConsultation] = useState<ConsultationAnswers | null>(null);
  const [consultOpen, setConsultOpen] = useState(false);
  const [returningChoice, setReturningChoice] = useState<ReturningChoice | null>(null);
  const [returningContext, setReturningContext] = useState<LastVisitData | null>(null);
  const [ignoreHistory, setIgnoreHistory] = useState(false);
  const [manualStep, setManualStep] = useState<number>(1);
  const photoSectionRef = useRef<HTMLDivElement | null>(null);
  const styleSectionRef = useRef<HTMLDivElement | null>(null);
  const existingPhotosRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAreaRef = useRef<HTMLDivElement | null>(null);
  const [photoIntent, setPhotoIntent] = useState<"reuse" | "new" | null>(null);
  const [hairProfileOpen, setHairProfileOpen] = useState(false);
  const [hairPromptDismissed, setHairPromptDismissed] = useState(false);
  // Step 2.5 — what the AI should analyze (haircut, beard, or both).
  // Defaults to "hair_beard" so existing flows behave like a full analysis.
  const [analysisFocus, setAnalysisFocus] = useState<"hair" | "beard" | "hair_beard">("hair_beard");
  // Barber performing the service. Required before running AI analysis so the
  // resulting sales_recommendations correctly belong to a barber (not the admin).
  const [selectedBarberId, setSelectedBarberId] = useState<string>("");

  const canAnalyze = hasAnyRole(["admin", "barber"]);
  const isAdmin = hasAnyRole(["admin"]);
  const isBarber = hasAnyRole(["barber"]);

  // Auto-select self if user is a barber.
  useEffect(() => {
    if (isBarber && user?.id && !selectedBarberId) {
      setSelectedBarberId(user.id);
    }
  }, [isBarber, user?.id, selectedBarberId]);

  // Active barbers for selector (admin/receptionist).
  const { data: barbers } = useQuery({
    queryKey: ["active-barbers-for-analysis"],
    enabled: canAnalyze,
    queryFn: async () => {
      const { data: roleRows, error: rErr } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "barber");
      if (rErr) throw rErr;
      const ids = (roleRows ?? []).map((r) => r.user_id as string);
      if (!ids.length) return [] as Array<{ id: string; full_name: string; avatar_url: string | null }>;
      const { data, error } = await supabase
        .from("barbers")
        .select("id, full_name, avatar_url, is_active")
        .in("id", ids)
        .eq("is_active", true)
        .order("full_name");
      if (error) throw error;
      return (data ?? []).map((b) => ({
        id: b.id as string,
        full_name: b.full_name as string,
        avatar_url: (b.avatar_url as string | null) ?? null,
      }));
    },
  });


  const { data: clients } = useQuery({
    queryKey: ["clients-all-with-phone"],
    queryFn: async () => {
      const { data } = await supabase.from("clients").select("id, full_name, phone").order("full_name");
      return (data ?? []) as Array<{ id: string; full_name: string; phone: string | null }>;
    },
  });

  const [clientSearch, setClientSearch] = useState("");
  const [newClientOpen, setNewClientOpen] = useState(false);
  // Step 0: decision mode — "choose" shows the two big buttons,
  // "existing" reveals the search list, "new" opens the quick-create dialog.
  const [pickerMode, setPickerMode] = useState<"choose" | "existing" | "new">(
    selectedClient ? "existing" : "choose",
  );

  const { data: clientStats } = useQuery({
    queryKey: ["clients-tier-stats", (clients ?? []).map((c) => c.id).join(",")],
    enabled: !!clients && clients.length > 0,
    queryFn: () => fetchClientStats((clients ?? []).map((c) => c.id)),
    staleTime: 60_000,
  });
  const tierFor = (id: string) => clientStats?.get(id)?.tier ?? "new";

  const { data: existingPhotos } = useQuery({
    queryKey: ["client-photos-active", selectedClient],
    enabled: !!selectedClient,
    queryFn: async (): Promise<ExistingPhoto[]> => {
      const { data } = await supabase
        .from("client_photos")
        .select("id, storage_path, sha256, is_primary, deleted_at")
        .eq("client_id", selectedClient!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      return (data ?? []).map((p) => ({
        id: p.id,
        storage_path: p.storage_path,
        sha256: p.sha256 ?? null,
        is_primary: p.is_primary ?? false,
      }));
    },
  });

  // Determine if this is a "new" customer (no prior visits and no prior recommendations)
  const { data: clientHistory } = useQuery({
    queryKey: ["client-history-counts", selectedClient],
    enabled: !!selectedClient,
    queryFn: async () => {
      const [{ count: recCount }, { count: visitCount }] = await Promise.all([
        supabase.from("ai_recommendations").select("id", { count: "exact", head: true }).eq("client_id", selectedClient!),
        supabase.from("visits").select("id", { count: "exact", head: true }).eq("client_id", selectedClient!),
      ]);
      return { recCount: recCount ?? 0, visitCount: visitCount ?? 0 };
    },
  });

  // Quick Hair Profile (optional)
  const { data: hairProfile, refetch: refetchHairProfile } = useQuery({
    queryKey: ["client-hair-profile", selectedClient],
    enabled: !!selectedClient,
    queryFn: async (): Promise<HairProfile | null> => {
      const { data } = await supabase
        .from("clients")
        .select("hair_profile")
        .eq("id", selectedClient!)
        .maybeSingle();
      return ((data?.hair_profile as HairProfile | null) ?? null);
    },
  });

  const saveHairProfile = useMutation({
    mutationFn: async (profile: HairProfile) => {
      if (!selectedClient) throw new Error("No client");
      const { error } = await supabase
        .from("clients")
        .update({ hair_profile: profile as never })
        .eq("id", selectedClient);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Perfil guardado");
      setHairProfileOpen(false);
      void refetchHairProfile();
    },
    onError: (e: unknown) => {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar");
    },
  });

  const isNewCustomer = !!clientHistory && clientHistory.recCount === 0 && clientHistory.visitCount === 0;
  const selectedClientName = clients?.find((c) => c.id === selectedClient)?.full_name;
  const hasHairProfile = !!hairProfile && Object.values(hairProfile).some((v) => v != null && v !== "");
  const showHairPrompt = isNewCustomer && !hasHairProfile && !hairPromptDismissed;

  const handleSelectClient = (id: string) => {
    if (id === selectedClient) return;
    // eslint-disable-next-line no-console
    console.info("[analysis_wizard] selected_client_id", id);
    setSelectedClient(id);
    setClientSearch("");
    setPickerMode("existing");
    // Auto-advance to Step 2 (Foto) and scroll into view
    setManualStep(2);
    requestAnimationFrame(() => {
      photoSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };
  const consultationRequired =
    !!selectedClient && (isNewCustomer || returningChoice === "change") && !consultation;
  const returningChoiceRequired =
    !!selectedClient && !!clientHistory && !isNewCustomer && !returningChoice;

  // Reset reuse state when client changes
  useEffect(() => {
    setReusedPhotoId(null);
    setFile(null);
    setPreview(null);
    setQuality(null);
    setQualityOverride(false);
    setConsultation(null);
    setReturningChoice(null);
    setReturningContext(null);
    setPhotoIntent(null);
    setHairPromptDismissed(false);
    setHairProfileOpen(false);
  }, [selectedClient]);

  const runQualityCheck = async (source: Blob) => {
    setCheckingQuality(true);
    setQuality(null);
    setQualityOverride(false);
    try {
      const report = await analyzeImageQuality(source);
      setQuality(report);
    } catch {
      setQuality(null);
    } finally {
      setCheckingQuality(false);
    }
  };

  const handleFile = (f: File | null) => {
    setReusedPhotoId(null);
    setFile(f);
    setQualityOverride(false);
    if (f) {
      const reader = new FileReader();
      reader.onload = () => setPreview(reader.result as string);
      reader.readAsDataURL(f);
      void runQualityCheck(f);
    } else {
      setPreview(null);
      setQuality(null);
    }
  };

  const handleReuse = async (photo: ExistingPhoto) => {
    setReusedPhotoId(photo.id);
    setFile(null);
    setQualityOverride(false);
    const { data } = await supabase.storage.from("client-photos").createSignedUrl(photo.storage_path, 3600);
    setPreview(data?.signedUrl ?? null);
    const { data: blob } = await supabase.storage.from("client-photos").download(photo.storage_path);
    if (blob) void runQualityCheck(blob);
  };

  const analyze = useMutation({
    mutationFn: async () => {
      if (!selectedClient) throw new Error(t("analysis_selectClient"));
      if (!user) throw new Error(t("analysis_notSignedIn"));
      if (!file && !reusedPhotoId) throw new Error(t("analysis_uploadPhoto"));
      if (!selectedBarberId) throw new Error(tx("analysis_selectBarberFirst"));
      if (!(barbers ?? []).some((b) => b.id === selectedBarberId)) {
        throw new Error(tx("analysis_barberInvalid"));
      }

      let photoId: string;
      let mimeType: string;
      let base64: string;

      if (reusedPhotoId) {
        // Reuse existing photo: download from storage to send to AI
        const photo = existingPhotos?.find((p) => p.id === reusedPhotoId);
        if (!photo) throw new Error(t("analysis_uploadPhoto"));
        const { data: blob, error: dlErr } = await supabase.storage
          .from("client-photos")
          .download(photo.storage_path);
        if (dlErr || !blob) throw dlErr ?? new Error("download failed");
        photoId = photo.id;
        mimeType = blob.type || "image/jpeg";
        base64 = await blobToBase64(blob);
      } else {
        // New upload: hash first to detect duplicates
        const hash = await sha256Hex(file!);
        const dup = existingPhotos?.find((p) => p.sha256 === hash);
        if (dup) {
          setDuplicateOf(dup);
          throw new Error("__duplicate__");
        }

        const ext = file!.name.split(".").pop() || "jpg";
        const path = `${selectedClient}/${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage.from("client-photos").upload(path, file!, {
          contentType: file!.type,
          upsert: false,
        });
        if (upErr) throw upErr;

        const { data: photoRow, error: photoErr } = await supabase
          .from("client_photos")
          .insert({
            client_id: selectedClient,
            storage_path: path,
            uploaded_by: user.id,
            sha256: hash,
          })
          .select()
          .single();
        if (photoErr) throw photoErr;

        photoId = photoRow.id;
        mimeType = file!.type;
        base64 = await fileToBase64(file!);
      }

      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;

      const res = await fetch("/api/analyze-photo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          clientId: selectedClient,
          photoId,
          imageBase64: base64,
          mimeType,
          language: lang,
          analysisFocus,
          consultation: consultation ?? undefined,
          ignoreHistory: isAdmin ? ignoreHistory : false,
          returning:
            returningChoice && returningContext
              ? {
                  mode: returningChoice,
                  previousHaircut: returningContext.haircut,
                  previousBeard: returningContext.beard,
                  previousProducts: returningContext.products.map((p) => ({
                    name: p.name,
                    brand: p.brand,
                  })),
                }
              : undefined,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || t("analysis_failed"));
      }
      const result = await res.json();
      return result.recommendationId as string;
    },
    onSuccess: (recId) => {
      toast.success(t("analysis_complete"));
      qc.invalidateQueries({ queryKey: ["client-photos-active", selectedClient] });
      navigate({
        to: "/recommendations/$recId",
        params: { recId },
        search: { barberId: selectedBarberId || undefined },
      });
    },
    onError: (e) => {
      const msg = e instanceof Error ? e.message : t("analysis_failed");
      if (msg === "__duplicate__") return; // dialog handles it
      toast.error(msg);
    },
  });

  const setPrimary = useMutation({
    mutationFn: async (photoId: string) => {
      const { error: clearErr } = await supabase
        .from("client_photos")
        .update({ is_primary: false })
        .eq("client_id", selectedClient!)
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
      qc.invalidateQueries({ queryKey: ["client-photos-active", selectedClient] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const deletePhoto = useMutation({
    mutationFn: async (photoId: string) => {
      const { count } = await supabase
        .from("ai_recommendations")
        .select("id", { count: "exact", head: true })
        .eq("photo_id", photoId);

      const { error: updErr } = await supabase
        .from("client_photos")
        .update({ deleted_at: new Date().toISOString(), deleted_by: user?.id, is_primary: false })
        .eq("id", photoId);
      if (updErr) throw updErr;

      if (!count || count === 0) {
        const photo = existingPhotos?.find((p) => p.id === photoId);
        if (photo) {
          await supabase.storage.from("client-photos").remove([photo.storage_path]);
        }
      }
      return { hadReferences: !!count && count > 0 };
    },
    onSuccess: ({ hadReferences }, photoId) => {
      if (reusedPhotoId === photoId) {
        setReusedPhotoId(null);
        setPreview(null);
      }
      if (hadReferences) {
        toast.success(t("customer_photoDeleted"), { description: t("customer_photoInUseWarning") });
      } else {
        toast.success(t("customer_photoDeleted"));
      }
      qc.invalidateQueries({ queryKey: ["client-photos-active", selectedClient] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("customer_photoDeleteFailed")),
  });

  const confirmReuseDuplicate = async () => {
    if (!duplicateOf) return;
    await handleReuse(duplicateOf);
    toast.success(t("analysis_photoReused"));
    setDuplicateOf(null);
  };

  const handleReturningChoice = (choice: ReturningChoice, data: LastVisitData) => {
    setReturningChoice(choice);
    setReturningContext(data);
    if (choice === "keep") {
      navigate({ to: "/recommendations/$recId", params: { recId: data.recommendationId }, search: { barberId: selectedBarberId || undefined } });
      return;
    }
    if (choice === "change") {
      setConsultation(null);
      setConsultOpen(true);
      return;
    }
    // adjust: preselect last photo for reuse if still available
    if (choice === "adjust" && data.photoId && data.storagePath) {
      const photo = existingPhotos?.find((p) => p.id === data.photoId);
      if (photo) void handleReuse(photo);
    }
  };

  // Wizard step computation (must run before any early return)
  const tx = t as unknown as (k: string) => string;
  const steps: StepDef[] = [
    { id: 1, label: tx("analysis_wizard_step1_label"), helper: tx("analysis_wizard_step1_helper") },
    { id: 2, label: tx("analysis_wizard_step2_label"), helper: tx("analysis_wizard_step2_helper") },
    { id: 3, label: tx("analysis_wizard_step3_label"), helper: tx("analysis_wizard_step3_helper") },
    { id: 4, label: tx("analysis_wizard_step4_label"), helper: tx("analysis_wizard_step4_helper") },
    { id: 5, label: tx("analysis_wizard_step5_label"), helper: tx("analysis_wizard_step5_helper") },
  ];
  const step1Done = !!selectedClient;
  const step2Done = step1Done && (!!file || !!reusedPhotoId);
  // Step 3 (style decision) is satisfied when:
  // - new customer: consultation completed (or skipped — optional)
  // - returning customer: a returning choice has been made
  // - if no client history yet, treat as satisfied once photo is ready
  const step3Done =
    step2Done &&
    (isNewCustomer
      ? !!consultation
      : clientHistory
      ? !!returningChoice
      : true);
  const completed = new Set<number>();
  if (step1Done) completed.add(1);
  if (step2Done) completed.add(2);
  if (step3Done) completed.add(3);
  // Auto-derived step (lowest incomplete), but allow manual advancement past it.
  const autoStep = !step1Done ? 1 : !step2Done ? 2 : !step3Done ? 3 : 4;
  const currentStep = Math.max(autoStep, manualStep);
  const canGoNext = !!selectedClient;

  // Reset manual step + picker mode if client is deselected
  useEffect(() => {
    if (!selectedClient && manualStep > 1) setManualStep(1);
    if (!selectedClient) setPickerMode("choose");
  }, [selectedClient, manualStep]);

  // Lightweight analytics + debug logs
  useEffect(() => {
    try {
      // eslint-disable-next-line no-console
      console.log("selectedClientId", selectedClient);
      // eslint-disable-next-line no-console
      console.log("canGoNext", !!selectedClient);
      // eslint-disable-next-line no-console
      console.info("[analysis_wizard] step", currentStep, {
        client: !!selectedClient,
        photo: !!file || !!reusedPhotoId,
      });
    } catch {
      /* noop */
    }
  }, [currentStep, selectedClient, file, reusedPhotoId]);

  if (!canAnalyze) {
    return (
      <div>
        <PageHeader title={t("analysis_title")} />
        <Card className="p-8 text-center bg-card border-border">
          <p className="text-sm text-muted-foreground">{t("analysis_forbidden")}</p>
        </Card>
      </div>
    );
  }

  const canRunAi =
    !!selectedClient &&
    (!!file || !!reusedPhotoId) &&
    !!selectedBarberId &&
    !analyze.isPending &&
    !checkingQuality &&
    !consultationRequired &&
    !returningChoiceRequired;

  return (
    <div className="pb-24">
      {/* Cinematic hero */}
      <div className="relative -mx-4 sm:-mx-6 mb-8 overflow-hidden border-b border-gold/20">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -top-32 left-1/4 h-72 w-72 rounded-full bg-gold/15 blur-3xl" />
          <div className="absolute -bottom-32 right-1/4 h-72 w-72 rounded-full bg-gold/10 blur-3xl" />
          <div
            className="absolute inset-0 opacity-[0.07]"
            style={{
              backgroundImage:
                "linear-gradient(hsl(var(--gold)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--gold)) 1px, transparent 1px)",
              backgroundSize: "40px 40px",
            }}
          />
        </div>
        <div className="relative px-4 sm:px-6 py-10 sm:py-14 max-w-screen-2xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-gold/40 bg-gold/5 text-[10px] uppercase tracking-[0.3em] text-gold mb-4">
            <Sparkles className="h-3 w-3" /> AI Studio
          </div>
          <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl tracking-wide text-foreground">
            {t("analysis_title")}
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground mt-3 max-w-2xl">
            {t("analysis_subtitle")}
          </p>
        </div>
      </div>

      <AnalysisStepper steps={steps} current={currentStep} completed={completed} />


      <div className="grid lg:grid-cols-2 gap-6">
        <Card className={`p-6 bg-card border-border ${currentStep === 1 ? "ring-1 ring-gold/40" : ""}`}>
          <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
            <h3 className="font-display text-lg">{t("analysis_step1")}</h3>
            {selectedClient && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setSelectedClient(undefined);
                  setPickerMode("choose");
                }}
              >
                Cambiar cliente
              </Button>
            )}
          </div>

          {/* Selected-client confirmation */}
          {selectedClient && (
            <>
              <div className="mb-3 rounded-lg border-2 border-gold/50 bg-gold/10 px-4 py-3 flex items-center gap-3 shadow-[var(--shadow-gold)]">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gold text-background shrink-0">
                  <Check className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                    Cliente seleccionado
                  </div>
                  <div className="text-base font-semibold truncate">
                    {clients?.find((c) => c.id === selectedClient)?.full_name}
                  </div>
                </div>
                <ClientStatusBadge tier={tierFor(selectedClient)} className="shrink-0" />
              </div>
              <div className="mb-3 rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                👉 Ahora sube o captura una foto para continuar
              </div>

              {/* Inline prompt for new clients to capture a quick hair profile */}
              {showHairPrompt && (
                <div className="mb-3 rounded-lg border border-gold/40 bg-gold/5 p-3">
                  <p className="text-sm font-medium">👤 Cliente nuevo detectado</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    ¿Quieres guardar información rápida para futuras visitas?
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="bg-gold text-background hover:bg-gold/90"
                      onClick={() => setHairProfileOpen(true)}
                    >
                      Guardar rápido
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setHairPromptDismissed(true)}
                    >
                      Omitir
                    </Button>
                  </div>
                </div>
              )}

              {/* Hair profile summary (when present) */}
              {hasHairProfile && hairProfile && (
                <div className="mb-3 rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-sm">
                      <span className="font-medium">🧠 Perfil:</span>{" "}
                      <span className="text-muted-foreground">
                        {summarizeHairProfile(hairProfile) || "Sin datos"}
                      </span>
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setHairProfileOpen(true)}
                    >
                      Editar
                    </Button>
                  </div>
                  {hairProfileWarnings(hairProfile).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {hairProfileWarnings(hairProfile).map((w) => (
                        <span
                          key={w}
                          className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        >
                          {w}
                        </span>
                      ))}
                    </div>
                  )}
                  {hairProfile.notes && (
                    <p className="text-xs text-muted-foreground italic">"{hairProfile.notes}"</p>
                  )}
                </div>
              )}
            </>
          )}

          {/* Step 0: Decision block */}
          {!selectedClient && pickerMode === "choose" && (
            <div className="space-y-4">
              <div>
                <h4 className="font-display text-base mb-1">¿Qué quieres hacer?</h4>
                <p className="text-xs text-muted-foreground">
                  Elige una opción para iniciar el análisis.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPickerMode("existing")}
                  className="group rounded-xl border-2 border-border bg-card hover:border-gold hover:bg-gold/5 transition-all p-5 text-left min-h-[120px] flex flex-col justify-between"
                >
                  <Search className="h-7 w-7 text-gold mb-2" />
                  <div>
                    <div className="font-semibold text-base">Cliente existente</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      Buscar en la lista de clientes registrados.
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickerMode("new");
                    setNewClientOpen(true);
                  }}
                  className="group rounded-xl border-2 border-gold bg-gold/10 hover:bg-gold/20 transition-all p-5 text-left min-h-[120px] flex flex-col justify-between shadow-[var(--shadow-gold)]"
                >
                  <UserPlus className="h-7 w-7 text-gold mb-2" />
                  <div>
                    <div className="font-semibold text-base text-gold">Cliente nuevo</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      Crear rápido y comenzar el análisis.
                    </div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Existing-client search list */}
          {!selectedClient && pickerMode === "existing" && (
            <>
              <div className="flex items-center justify-between mb-2">
                <Label className="block">{t("analysis_selectCustomer")}</Label>
                <button
                  type="button"
                  onClick={() => setPickerMode("choose")}
                  className="text-xs text-muted-foreground hover:text-foreground underline"
                >
                  ← Volver
                </button>
              </div>
              <div className="relative mb-3">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Buscar por nombre o teléfono..."
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  className="pl-10"
                  autoFocus
                />
              </div>

              {(() => {
                const q = clientSearch.trim().toLowerCase();
                const qDigits = q.replace(/\D/g, "");
                const filtered = (clients ?? []).filter((c) => {
                  if (!q) return true;
                  const nameMatch = c.full_name.toLowerCase().includes(q);
                  const phoneMatch =
                    qDigits.length > 0 && c.phone && c.phone.replace(/\D/g, "").includes(qDigits);
                  return nameMatch || phoneMatch;
                });
                const showCreateSuggestion = q.length > 0 && filtered.length === 0;

                if (showCreateSuggestion) {
                  return (
                    <div className="rounded-md border border-dashed border-gold/40 bg-gold/5 p-5 text-center space-y-3">
                      <p className="text-sm font-medium">No existe cliente</p>
                      <p className="text-xs text-muted-foreground">
                        No se encontró ningún cliente con "{clientSearch.trim()}".
                      </p>
                      <Button
                        type="button"
                        size="lg"
                        onClick={() => setNewClientOpen(true)}
                        className="bg-gold text-gold-foreground hover:bg-gold/90 shadow-[var(--shadow-gold)] font-semibold w-full sm:w-auto"
                      >
                        <UserPlus className="h-5 w-5 mr-2" />
                        Crear nuevo cliente
                      </Button>
                    </div>
                  );
                }

                return (
                  <div className="max-h-64 overflow-y-auto rounded-md border border-border divide-y divide-border">
                    {filtered.slice(0, 50).map((c) => {
                      const active = c.id === selectedClient;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectClient(c.id)}
                          aria-pressed={active}
                          className={`w-full text-left px-3 py-2.5 transition-colors hover:bg-muted/50 ${
                            active ? "bg-gold/15 text-gold ring-1 ring-inset ring-gold/40" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {active && <Check className="h-4 w-4 shrink-0" />}
                              <div className="min-w-0">
                                <div className="text-sm font-medium truncate">{c.full_name}</div>
                                {c.phone && (
                                  <div className="text-xs text-muted-foreground">{displayPhone(c.phone, roles)}</div>
                                )}
                              </div>
                            </div>
                            <ClientStatusBadge tier={tierFor(c.id)} className="shrink-0" />
                          </div>
                        </button>
                      );
                    })}
                    {filtered.length === 0 && (
                      <div className="px-3 py-4 text-sm text-muted-foreground text-center">
                        No hay clientes
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          )}

          {selectedClient && (
            <div className="mt-3 rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold">
              👉 Ahora sube o selecciona una foto para continuar
            </div>
          )}
        </Card>

        <NewClientDialog
          open={newClientOpen}
          onOpenChange={(v) => {
            setNewClientOpen(v);
            // If user cancels the dialog while in "new" picker mode, return to choose
            if (!v && !selectedClient && pickerMode === "new") {
              setPickerMode("choose");
            }
          }}
          quickMode
          existingPhones={clients ?? []}
          initialPhone={/^\d+$/.test(clientSearch.replace(/\D/g, "")) && clientSearch.replace(/\D/g, "").length >= 4 ? clientSearch : ""}
          initialName={/^\d+$/.test(clientSearch.replace(/\D/g, "")) ? "" : clientSearch}
          onCreated={(c) => {
            qc.invalidateQueries({ queryKey: ["clients-all-with-phone"] });
            handleSelectClient(c.id);
          }}
        />

        <QuickHairProfileDialog
          open={hairProfileOpen}
          onOpenChange={setHairProfileOpen}
          initial={hairProfile}
          saving={saveHairProfile.isPending}
          onSave={(p) => saveHairProfile.mutateAsync(p)}
        />


        {selectedClient && isAdmin && (
          <Card
            className={`p-3 lg:col-span-2 border ${ignoreHistory ? "border-destructive/50 bg-destructive/10" : "border-border bg-card"}`}
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className={`h-4 w-4 mt-0.5 shrink-0 ${ignoreHistory ? "text-destructive" : "text-muted-foreground"}`} />
                <div className="min-w-0">
                  <div className={`text-xs font-medium ${ignoreHistory ? "text-destructive" : "text-foreground"}`}>
                    {ignoreHistory ? t("admin_testNoHistoryActive") : t("admin_testNoHistory")}
                  </div>
                  <div className="text-[11px] text-muted-foreground">{t("admin_testNoHistoryDesc")}</div>
                </div>
              </div>
              <Button
                size="sm"
                variant={ignoreHistory ? "destructive" : "outline"}
                onClick={() => setIgnoreHistory((v) => !v)}
              >
                {ignoreHistory ? t("admin_testNoHistoryActive") : t("admin_testNoHistory")}
              </Button>
            </div>
          </Card>
        )}

        <Card
          ref={photoSectionRef}
          className={`p-6 bg-card scroll-mt-20 transition-all ${
            currentStep === 2
              ? "border-2 border-gold/70 shadow-[0_0_0_3px_hsl(var(--gold)/0.18)] -translate-y-0.5"
              : step2Done
              ? "border-emerald-500/40"
              : "border-border"
          } ${!step1Done ? "opacity-60 pointer-events-none" : ""}`}
          aria-disabled={!step1Done}
        >
          <div className="mb-4">
            <h3 className="font-display text-lg flex items-center gap-2">
              <span>📸</span>
              <span>Paso 2: Sube o selecciona una foto</span>
              <span className="text-xs font-sans uppercase tracking-wider text-gold/80">(requerido)</span>
            </h3>
            <p className="text-sm text-muted-foreground mt-1">
              👉 Sin foto no se puede generar la recomendación
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {step2Done ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  <Check className="h-3.5 w-3.5" />
                  {reusedPhotoId ? "✔ Usando foto existente" : "✔ Subiendo nueva foto"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  ⚠ Falta foto
                </span>
              )}
            </div>
          </div>

          {/* Decision block: reuse existing or take new */}
          {!step2Done && (
            <div className="mb-4 p-4 rounded-lg border border-gold/30 bg-gold/5">
              <p className="text-sm font-medium mb-3">
                👉 ¿Quieres usar la foto anterior del cliente o tomar una nueva para el análisis?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={photoIntent === "reuse" ? "default" : "outline"}
                  disabled={!step1Done || !existingPhotos || existingPhotos.length === 0}
                  onClick={() => {
                    setPhotoIntent("reuse");
                    setTimeout(() => {
                      existingPhotosRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                      const first = existingPhotos?.[0];
                      if (first && !reusedPhotoId) void handleReuse(first);
                    }, 50);
                  }}
                >
                  Usar foto anterior
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={photoIntent === "new" ? "default" : "outline"}
                  disabled={!step1Done}
                  onClick={() => {
                    setPhotoIntent("new");
                    setTimeout(() => {
                      uploadAreaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                      fileInputRef.current?.click();
                    }, 50);
                  }}
                >
                  Tomar nueva foto
                </Button>
              </div>
              {photoIntent === "reuse" && (!existingPhotos || existingPhotos.length === 0) && (
                <p className="text-xs text-muted-foreground mt-2">
                  No hay fotos previas para este cliente.
                </p>
              )}
            </div>
          )}

          <label className="block">
            <div
              ref={uploadAreaRef}
              className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-all ${
                preview
                  ? "border-gold/60 bg-gold/5"
                  : photoIntent === "new"
                  ? "border-gold/70 bg-gold/10 shadow-[0_0_0_3px_hsl(var(--gold)/0.15)]"
                  : "border-border hover:border-gold/50"
              }`}
            >
              {preview ? (
                <img src={preview} alt="Preview" className="max-h-48 mx-auto rounded-md" />
              ) : (
                <>
                  <Upload className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">{t("analysis_uploadHint")}</p>
                  <p className="text-xs text-muted-foreground mt-1">{t("analysis_uploadFormats")}</p>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={!step1Done}
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
            />
          </label>
          {reusedPhotoId && (
            <p className="text-xs text-gold mt-2 flex items-center gap-1">
              <Check className="h-3 w-3" /> {t("analysis_photoReused")}
            </p>
          )}
          {(checkingQuality || quality) && (
            <QualityIndicator quality={quality} checking={checkingQuality} t={t} />
          )}
        </Card>

        {/* Barber selector — required to anchor recommendations to a real barber. */}
        {selectedClient && (
          <Card
            className={`p-6 bg-card border-border lg:col-span-2 ${
              !selectedBarberId ? "ring-1 ring-amber-400/40" : ""
            }`}
          >
            <div className="mb-3 flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-display text-lg flex items-center gap-2">
                  <Scissors className="h-4 w-4 text-gold" />
                  <span>{tx("analysis_barber_title")}</span>
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {isBarber ? tx("analysis_barber_helper_self") : tx("analysis_barber_helper")}
                </p>
              </div>
              {!selectedBarberId && (
                <span className="text-[11px] uppercase tracking-wider text-amber-400">
                  {tx("analysis_barber_required")}
                </span>
              )}
            </div>

            {isBarber && !isAdmin ? (
              <div className="rounded-md border border-gold/40 bg-gold/5 px-3 py-2 text-sm text-foreground inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-gold" />
                <span>{(barbers ?? []).find((b) => b.id === selectedBarberId)?.full_name ?? t("you")}</span>
              </div>
            ) : (
              <div
                role="radiogroup"
                aria-label={tx("analysis_barber_title")}
                className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3"
              >
                {(barbers ?? []).map((b) => {
                  const active = selectedBarberId === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSelectedBarberId(b.id)}
                      className={`group relative text-left rounded-xl border p-4 transition-all ${
                        active
                          ? "border-gold bg-gold/10 shadow-[0_0_24px_-8px_hsl(var(--gold)/0.6)]"
                          : "border-border bg-background/40 hover:border-gold/40 hover:bg-background/60"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`h-10 w-10 rounded-full overflow-hidden border ${
                            active ? "border-gold" : "border-border"
                          } bg-muted flex items-center justify-center`}
                        >
                          {b.avatar_url ? (
                            <img src={b.avatar_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {b.full_name.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-foreground truncate">{b.full_name}</div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {tx("staff_role_barber")}
                          </div>
                        </div>
                        {active && (
                          <Check className="h-4 w-4 text-gold ml-auto" />
                        )}
                      </div>
                    </button>
                  );
                })}
                {(!barbers || barbers.length === 0) && (
                  <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">
                    {tx("analysis_barber_none")}
                  </p>
                )}
              </div>
            )}
          </Card>
        )}

        {/* Analysis focus selector — what should the AI analyze for this client? */}
        {selectedClient && (
          <Card className="p-6 bg-card border-border lg:col-span-2">
            <div className="mb-3">
              <h3 className="font-display text-lg flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-gold" />
                <span>{tx("analysis_focus_title")}</span>
              </h3>
              <p className="text-sm text-muted-foreground mt-1">
                {tx("analysis_focus_helper")}
              </p>
            </div>
            <div role="radiogroup" aria-label={tx("analysis_focus_title")} className="grid sm:grid-cols-3 gap-3">
              {(["hair", "beard", "hair_beard"] as const).map((opt) => {
                const active = analysisFocus === opt;
                const labelKey = `analysis_focus_opt_${opt}`;
                const descKey = `analysis_focus_desc_${opt}`;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setAnalysisFocus(opt)}
                    className={`text-left rounded-xl border-2 p-4 transition-all min-h-[96px] flex flex-col gap-1 ${
                      active
                        ? "border-gold bg-gold/10 shadow-[var(--shadow-gold)]"
                        : "border-border bg-card hover:border-gold/40"
                    }`}
                  >
                    <span className={`font-semibold ${active ? "text-gold" : "text-foreground"}`}>
                      {tx(labelKey)}
                    </span>
                    <span className="text-xs text-muted-foreground">{tx(descKey)}</span>
                  </button>
                );
              })}
            </div>
          </Card>
        )}

        {selectedClient && existingPhotos && existingPhotos.length > 0 && (
          <Card
            ref={existingPhotosRef}
            className={`p-6 bg-card scroll-mt-20 lg:col-span-2 transition-all ${
              photoIntent === "reuse" && !reusedPhotoId
                ? "border-2 border-gold/70 shadow-[0_0_0_3px_hsl(var(--gold)/0.18)]"
                : "border-border"
            }`}
          >
            <h3 className="font-display text-lg mb-1">{t("analysis_existingPhotos")}</h3>
            <p className="text-xs text-muted-foreground mb-4">{t("analysis_existingPhotosHint")}</p>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-3">
              {existingPhotos.map((p) => (
                <ExistingPhotoTile
                  key={p.id}
                  photo={p}
                  selected={reusedPhotoId === p.id}
                  onSelect={() => handleReuse(p)}
                  onDelete={canAnalyze ? () => deletePhoto.mutate(p.id) : undefined}
                  onSetPrimary={canAnalyze && !p.is_primary ? () => setPrimary.mutate(p.id) : undefined}
                  isDeleting={deletePhoto.isPending}
                  isSettingPrimary={setPrimary.isPending}
                  reuseLabel={t("analysis_useThisPhoto")}
                  primaryLabel={t("customer_primary")}
                  setPrimaryLabel={t("customer_setPrimary")}
                  deleteLabel={t("customer_deletePhoto")}
                  confirmTitle={t("customer_deletePhotoConfirm")}
                  confirmDesc={t("customer_deletePhotoDesc")}
                  cancelLabel={t("cancel")}
                  deleteActionLabel={t("delete")}
                />
              ))}
            </div>
          </Card>
        )}

        {/* Step 3 — Style decision (returning customers) or initial consultation (new customers) */}
        {selectedClient && (
          <Card
            ref={styleSectionRef}
            className={`p-6 lg:col-span-2 bg-card scroll-mt-20 transition-all ${
              !step2Done
                ? "opacity-50 pointer-events-none border-border"
                : currentStep === 3
                ? "border-2 border-gold/70 shadow-[0_0_0_3px_hsl(var(--gold)/0.18)] -translate-y-0.5"
                : step3Done
                ? "border-emerald-500/40"
                : "border-border"
            }`}
            aria-disabled={!step2Done}
          >
            <div className="mb-4">
              <h3 className="font-display text-lg flex items-center gap-2">
                <span>✂️</span>
                <span>Paso 3: ¿Qué deseas hacer con el estilo?</span>
              </h3>
              <p className="text-sm text-muted-foreground mt-1">
                {!step2Done
                  ? "Sube primero una foto para desbloquear esta decisión."
                  : isNewCustomer
                  ? "Cliente nuevo: cuéntanos un poco antes de generar la recomendación."
                  : clientHistory
                  ? "Decide cómo continuar con el estilo del cliente."
                  : "Listo para continuar."}
              </p>
              <div className="mt-3">
                {step3Done ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    <Check className="h-3.5 w-3.5" /> ✔ Decisión lista
                  </span>
                ) : step2Done && (isNewCustomer || clientHistory) ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    ⚠ Falta decisión
                  </span>
                ) : null}
              </div>
            </div>

            {step2Done && clientHistory && !isNewCustomer && (
              <ReturningCustomerPanel
                clientId={selectedClient}
                clientName={selectedClientName}
                onChoice={handleReturningChoice}
                active={returningChoice}
              />
            )}

            {step2Done && returningChoice === "adjust" && (
              <div className="mt-3 rounded-md bg-gold/5 border border-gold/30 p-3">
                <p className="text-xs text-gold flex items-center gap-2">
                  <Scissors className="h-3 w-3" /> {tx("returning_adjustHint")}
                </p>
              </div>
            )}

            {step2Done && returningChoice === "change" && (
              <div className="mt-3 rounded-md bg-gold/5 border border-gold/30 p-3">
                <p className="text-xs text-gold flex items-center gap-2">
                  <Sparkles className="h-3 w-3" /> {tx("returning_changeHint")}
                </p>
              </div>
            )}

            {step2Done && isNewCustomer && (
              <div className={`p-4 rounded-lg border-2 ${consultation ? "border-gold/30 bg-gold/5" : "border-gold/60 bg-gold/10"}`}>
                <div className="flex items-start gap-4 flex-wrap">
                  <div className="flex items-center justify-center h-10 w-10 rounded-full bg-gold/20 text-gold shrink-0">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-[200px]">
                    <h4 className="font-display text-base leading-tight">
                      {consultation ? t("consult_done_badge") : t("consult_required_title")}
                    </h4>
                    <p className="text-xs text-muted-foreground mt-1">
                      {consultation
                        ? consultationSummary(consultation, t)
                        : t("consult_required_desc")}
                    </p>
                  </div>
                  <Button
                    variant={consultation ? "outline" : "default"}
                    size="sm"
                    onClick={() => setConsultOpen(true)}
                  >
                    {consultation ? t("consult_redo_btn") : t("consult_start_btn")}
                  </Button>
                </div>
              </div>
            )}
          </Card>
        )}


      </div>

      {/* Sticky Next/Generate bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="max-w-screen-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground hidden sm:block">
            {steps.find((s) => s.id === currentStep)?.helper}
          </div>
          <Button
            size="lg"
            className="min-w-[180px] ml-auto"
            disabled={
              currentStep === 1
                ? !canGoNext
                : currentStep === 2
                ? !step2Done
                : currentStep === 3
                ? !step3Done
                : !canRunAi
            }
            onClick={() => {
              if (currentStep === 1) {
                setManualStep(2);
                requestAnimationFrame(() => {
                  photoSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                });
                return;
              }
              if (currentStep === 2) {
                setManualStep(3);
                requestAnimationFrame(() => {
                  styleSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                });
                return;
              }
              if (currentStep === 3) {
                setManualStep(4);
                return;
              }
              if (quality && quality.rating === "poor" && !qualityOverride) {
                setQualityWarnOpen(true);
                return;
              }
              analyze.mutate();
            }}
          >
            {analyze.isPending ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> {t("analysis_analyzing")}</>
            ) : currentStep === 1 ? (
              <>{tx("analysis_wizard_continueToPhoto")}</>
            ) : currentStep === 2 ? (
              <>{tx("analysis_wizard_continueToStyle")}</>
            ) : currentStep === 3 ? (
              <>{tx("analysis_wizard_continueToAi")}</>
            ) : (
              <><Sparkles className="h-4 w-4 mr-2" /> {t("analysis_generate")}</>
            )}
          </Button>
        </div>
      </div>


      {isAdmin && (
        <div className="mt-6">
          <RecommendationAnalyticsPanel />
        </div>
      )}

      <ConsultationFlow
        open={consultOpen}
        onOpenChange={setConsultOpen}
        clientName={selectedClientName}
        onComplete={(answers) => {
          setConsultation(answers);
          toast.success(t("consult_done_badge"));
        }}
      />

      <AlertDialog open={qualityWarnOpen} onOpenChange={setQualityWarnOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t("quality_warningTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("quality_warningMsg")}</AlertDialogDescription>
          </AlertDialogHeader>
          {quality && quality.issues.length > 0 && (
            <ul className="text-xs text-muted-foreground list-disc list-inside space-y-1 -mt-2">
              {quality.issues.map((i, idx) => (
                <li key={idx}>
                  {t(`quality_issue_${i.code}` as Parameters<typeof t>[0])}
                </li>
              ))}
            </ul>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                setQualityWarnOpen(false);
                setFile(null);
                setReusedPhotoId(null);
                setPreview(null);
                setQuality(null);
              }}
            >
              {t("quality_uploadAnother")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setQualityOverride(true);
                setQualityWarnOpen(false);
                analyze.mutate();
              }}
            >
              {t("quality_useAnyway")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!duplicateOf} onOpenChange={(o) => { if (!o) setDuplicateOf(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("analysis_duplicateTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("analysis_duplicateMsg")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmReuseDuplicate}>{t("analysis_useExisting")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AnalysisLoadingOverlay open={analyze.isPending} preview={preview} lang={lang as "es" | "en"} />
    </div>
  );
}

function ExistingPhotoTile({
  photo,
  selected,
  onSelect,
  onDelete,
  onSetPrimary,
  isDeleting,
  isSettingPrimary,
  reuseLabel,
  primaryLabel,
  setPrimaryLabel,
  deleteLabel,
  confirmTitle,
  confirmDesc,
  cancelLabel,
  deleteActionLabel,
}: {
  photo: ExistingPhoto;
  selected: boolean;
  onSelect: () => void;
  onDelete?: () => void;
  onSetPrimary?: () => void;
  isDeleting?: boolean;
  isSettingPrimary?: boolean;
  reuseLabel: string;
  primaryLabel: string;
  setPrimaryLabel?: string;
  deleteLabel?: string;
  confirmTitle?: string;
  confirmDesc?: string;
  cancelLabel?: string;
  deleteActionLabel?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => {
    let mounted = true;
    supabase.storage.from("client-photos").createSignedUrl(photo.storage_path, 3600).then(({ data }) => {
      if (mounted) setUrl(data?.signedUrl ?? null);
    });
    return () => { mounted = false; };
  }, [photo.storage_path]);

  const busy = isDeleting || isSettingPrimary;

  return (
    <div className="relative group">
      <button
        type="button"
        onClick={onSelect}
        title={reuseLabel}
        className={`w-full relative aspect-square rounded-md overflow-hidden border-2 transition-all ${
          selected ? "border-gold ring-2 ring-gold/30" : "border-border hover:border-gold/50"
        }`}
      >
        {url ? (
          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full bg-muted animate-pulse" />
        )}
        {photo.is_primary && (
          <span className="absolute top-1 left-1 text-[9px] uppercase tracking-wider bg-gold text-background font-semibold px-1.5 py-0.5 rounded flex items-center gap-1">
            <Star className="h-2.5 w-2.5 fill-current" /> {primaryLabel}
          </span>
        )}
        {selected && (
          <span className="absolute inset-0 bg-gold/20 flex items-center justify-center">
            <Check className="h-6 w-6 text-gold drop-shadow" />
          </span>
        )}
      </button>

      {(onDelete || onSetPrimary) && (
        <div className="absolute inset-x-1 bottom-1 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          {onSetPrimary && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSetPrimary(); }}
              disabled={busy}
              title={setPrimaryLabel}
              aria-label={setPrimaryLabel}
              className="flex-1 h-6 rounded-md bg-background/80 backdrop-blur border border-border text-gold hover:bg-gold hover:text-background transition-colors flex items-center justify-center gap-1 text-[9px] uppercase tracking-wider font-semibold px-1"
            >
              {isSettingPrimary ? <Loader2 className="h-3 w-3 animate-spin" /> : <><Star className="h-3 w-3" /><span className="truncate">{setPrimaryLabel}</span></>}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setConfirmOpen(true); }}
              disabled={busy}
              title={deleteLabel}
              aria-label={deleteLabel}
              className="h-6 w-6 rounded-md bg-background/80 backdrop-blur border border-border text-destructive hover:bg-destructive hover:text-destructive-foreground transition-colors flex items-center justify-center shrink-0"
            >
              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
            </button>
          )}
        </div>
      )}

      {onDelete && (
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmTitle}</AlertDialogTitle>
              <AlertDialogDescription>{confirmDesc}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => { setConfirmOpen(false); onDelete(); }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {deleteActionLabel}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

function consultationSummary(c: ConsultationAnswers, t: (k: never) => string): string {
  const tx = t as unknown as (k: string) => string;
  const intentMap: Record<string, string> = {
    fresh_change: tx("consult_intent_fresh"),
    refine_current: tx("consult_intent_refine"),
    first_impression: tx("consult_intent_impression"),
    low_effort: tx("consult_intent_low_effort"),
  };
  return `${intentMap[c.styleIntent]} • ${tx("consult_ctx_" + c.context)} • ${tx("consult_maint_" + c.maintenance)}`;
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const result = r.result as string;
      const base64 = result.split(",")[1];
      resolve(base64);
    };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const result = r.result as string;
      resolve(result.split(",")[1]);
    };
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function QualityIndicator({
  quality,
  checking,
  t,
}: {
  quality: QualityReport | null;
  checking: boolean;
  t: (k: never) => string;
}) {
  const tx = t as unknown as (k: string) => string;
  if (checking) {
    return (
      <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
        <Loader2 className="h-3 w-3 animate-spin" /> {tx("quality_checking")}
      </p>
    );
  }
  if (!quality) return null;
  const ratingMap = {
    good: { label: tx("quality_good"), cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" },
    acceptable: { label: tx("quality_acceptable"), cls: "bg-gold/15 text-gold border-gold/30" },
    poor: { label: tx("quality_poor"), cls: "bg-destructive/15 text-destructive border-destructive/40" },
  } as const;
  const r = ratingMap[quality.rating];
  return (
    <div className="mt-3 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{tx("quality_label")}</span>
        <span className={`text-[10px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded border ${r.cls}`}>
          {r.label}
        </span>
      </div>
      {quality.issues.length > 0 && (
        <ul className="text-[11px] text-muted-foreground space-y-0.5">
          {quality.issues.map((i, idx) => (
            <li key={idx} className="flex items-start gap-1">
              <AlertTriangle className={`h-3 w-3 mt-0.5 shrink-0 ${i.severity === "fail" ? "text-destructive" : "text-gold"}`} />
              <span>{tx(`quality_issue_${i.code}`)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
