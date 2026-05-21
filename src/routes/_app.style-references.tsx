import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { useT, useI18n } from "@/lib/i18n";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Trash2, Upload, Sparkles, Check, X, Pencil, MoreVertical, ImageIcon, Filter, Plus, Search, Heart, Flame, Bot, TrendingUp, Library as LibraryIcon } from "lucide-react";
import { useMemo, useState, useEffect, type KeyboardEvent } from "react";
import { toast } from "sonner";
import {
  STYLE_CATEGORIES,
  STYLE_LENGTHS,
  STYLE_TEXTURES,
  STYLE_COLORS,
  STYLE_DENSITIES,
  STYLE_HAIRLINES,
  STYLE_REALISMS,
  type BilingualOption,
  labelFor,
} from "@/lib/style-options";

export const Route = createFileRoute("/_app/style-references")({
  component: StyleReferencesPage,
});

type StyleRef = {
  id: string;
  title: string;
  storage_path: string;
  source: string;
  category: string;
  hair_length: string;
  hair_texture: string;
  color_tone: string;
  hair_density: string;
  hairline: string;
  realism_level: string;
  tags: string[];
  is_active: boolean;
  created_at: string;
  status: "pending" | "approved" | "rejected";
  submitted_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejection_reason: string | null;
  rejected_at: string | null;
  usage_count: number;
};

type ProductLite = {
  id: string;
  name: string;
  brand: string | null;
};

type StatusTab = "all" | "pending" | "approved" | "rejected" | "mine";

function bilingualLabel(opt: BilingualOption): string {
  return `${opt.label_en} (${opt.label_es})`;
}

function StyleReferencesPage() {
  const t = useT();
  const { lang } = useI18n();
  const { hasRole, user } = useAuth();
  const qc = useQueryClient();
  const isAdmin = hasRole("admin");
  const isBarber = hasRole("barber");
  const isReception = hasRole("receptionist");
  const canManage = isAdmin || isBarber;

  // ---- Form state ----
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("fade");
  const [hairLength, setHairLength] = useState<string>("any");
  const [hairTexture, setHairTexture] = useState<string>("any");
  const [colorTone, setColorTone] = useState<string>("any");
  const [hairDensity, setHairDensity] = useState<string>("any");
  const [hairline, setHairline] = useState<string>("any");
  const [realismLevel, setRealismLevel] = useState<string>("realistic");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [recommendedProductIds, setRecommendedProductIds] = useState<string[]>([]);
  const [suggesting, setSuggesting] = useState(false);

  // ---- Filters ----
  const [filterCat, setFilterCat] = useState<string>("all");
  const [filterLen, setFilterLen] = useState<string>("all");
  const [filterTex, setFilterTex] = useState<string>("all");
  const [sort, setSort] = useState<"recent" | "popular">("recent");
  const [tab, setTab] = useState<StatusTab>(isAdmin ? "all" : "approved");

  // ---- Edit / Reject dialogs ----
  const [editing, setEditing] = useState<StyleRef | null>(null);
  const [rejecting, setRejecting] = useState<StyleRef | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // ---- Queries ----
  const { data: refs, isLoading } = useQuery({
    queryKey: ["style_references", filterCat, filterLen, filterTex, sort, tab, user?.id],
    queryFn: async () => {
      let q = supabase.from("style_references").select("*");

      // Tab → status filter
      if (tab === "pending") q = q.eq("status", "pending");
      else if (tab === "approved") q = q.eq("status", "approved");
      else if (tab === "rejected") q = q.eq("status", "rejected");
      else if (tab === "mine" && user?.id) q = q.eq("submitted_by", user.id);
      // "all" → no status filter (admin only sees everything per RLS)

      if (filterCat !== "all") q = q.eq("category", filterCat);
      if (filterLen !== "all") q = q.eq("hair_length", filterLen);
      if (filterTex !== "all") q = q.eq("hair_texture", filterTex);

      if (sort === "popular") q = q.order("usage_count", { ascending: false });
      q = q.order("created_at", { ascending: false }).limit(300);

      const { data, error } = await q;
      if (error) throw error;
      return data as StyleRef[];
    },
  });

  const { data: products } = useQuery({
    queryKey: ["products_lite_active"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, brand")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data as ProductLite[];
    },
  });

  const productMap = useMemo(() => {
    const m = new Map<string, ProductLite>();
    (products ?? []).forEach((p) => m.set(p.id, p));
    return m;
  }, [products]);

  // Reference -> recommended product ids (for current viewing session)
  const { data: refProducts } = useQuery({
    queryKey: ["style_reference_products", (refs ?? []).map((r) => r.id).join(",")],
    queryFn: async () => {
      if (!refs || refs.length === 0) return {} as Record<string, string[]>;
      const { data, error } = await supabase
        .from("style_reference_products")
        .select("style_reference_id, product_id")
        .in("style_reference_id", refs.map((r) => r.id));
      if (error) throw error;
      const out: Record<string, string[]> = {};
      (data ?? []).forEach((row: { style_reference_id: string; product_id: string }) => {
        if (!out[row.style_reference_id]) out[row.style_reference_id] = [];
        out[row.style_reference_id].push(row.product_id);
      });
      return out;
    },
    enabled: (refs?.length ?? 0) > 0,
  });

  // ---- Mutations ----
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(t("styleref_pickFile"));
      if (!title.trim()) throw new Error(t("styleref_titleRequired"));
      if (tags.length === 0) throw new Error(t("styleref_minOneTag"));
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const path = `${isAdmin ? "curated" : "barber-submitted"}/${category}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("style-references")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) throw upErr;

      const insertPayload = {
        title: title.trim(),
        storage_path: path,
        source: "curated" as const,
        category,
        hair_length: hairLength,
        hair_texture: hairTexture,
        color_tone: colorTone,
        hair_density: hairDensity,
        hairline,
        realism_level: realismLevel,
        tags,
        submitted_by: user?.id ?? null,
        status: isAdmin ? "approved" : "pending",
        ...(isAdmin ? { approved_at: new Date().toISOString() } : {}),
      };

      const { data: inserted, error: insErr } = await supabase
        .from("style_references")
        .insert(insertPayload)
        .select("id")
        .single();
      if (insErr) throw insErr;

      // Link recommended products
      if (recommendedProductIds.length > 0 && inserted?.id) {
        const linkRows = recommendedProductIds.map((pid) => ({
          style_reference_id: inserted.id,
          product_id: pid,
        }));
        const { error: linkErr } = await supabase
          .from("style_reference_products")
          .insert(linkRows);
        if (linkErr) console.warn("link err", linkErr);
      }
    },
    onSuccess: () => {
      toast.success(t("styleref_uploaded"));
      setTitle("");
      setTags([]);
      setTagInput("");
      setFile(null);
      setRecommendedProductIds([]);
      qc.invalidateQueries({ queryKey: ["style_references"] });
      qc.invalidateQueries({ queryKey: ["style_reference_products"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (ref: StyleRef) => {
      await supabase.storage.from("style-references").remove([ref.storage_path]);
      const { error } = await supabase.from("style_references").delete().eq("id", ref.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("styleref_deleted"));
      qc.invalidateQueries({ queryKey: ["style_references"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const approve = useMutation({
    mutationFn: async (ref: StyleRef) => {
      const { error } = await supabase
        .from("style_references")
        .update({ status: "approved" })
        .eq("id", ref.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("styleref_approved_toast"));
      qc.invalidateQueries({ queryKey: ["style_references"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reject = useMutation({
    mutationFn: async ({ ref, reason }: { ref: StyleRef; reason: string }) => {
      const { error } = await supabase
        .from("style_references")
        .update({ status: "rejected", rejection_reason: reason || null })
        .eq("id", ref.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("styleref_rejected_toast"));
      setRejecting(null);
      setRejectReason("");
      qc.invalidateQueries({ queryKey: ["style_references"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveEdit = useMutation({
    mutationFn: async (r: StyleRef) => {
      const { error } = await supabase
        .from("style_references")
        .update({
          title: r.title,
          category: r.category,
          hair_length: r.hair_length,
          hair_texture: r.hair_texture,
          color_tone: r.color_tone,
          hair_density: r.hair_density,
          hairline: r.hairline,
          realism_level: r.realism_level,
          tags: r.tags,
        })
        .eq("id", r.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("styleref_updated"));
      setEditing(null);
      qc.invalidateQueries({ queryKey: ["style_references"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---- Helpers ----
  const publicUrl = (path: string) =>
    supabase.storage.from("style-references").getPublicUrl(path).data.publicUrl;

  function addTagFromInput() {
    const cleaned = tagInput
      .split(",")
      .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_"))
      .filter(Boolean);
    if (cleaned.length === 0) return;
    setTags((prev) => Array.from(new Set([...prev, ...cleaned])).slice(0, 15));
    setTagInput("");
  }

  function handleTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTagFromInput();
    }
  }

  function removeTag(tag: string) {
    setTags((prev) => prev.filter((t) => t !== tag));
  }

  async function suggestTags() {
    if (!file) {
      toast.error(t("styleref_pickImageFirst"));
      return;
    }
    setSuggesting(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
      const b64 = btoa(bin);
      const { data: sess } = await supabase.auth.getSession();
      const tok = sess.session?.access_token;
      const res = await fetch("/api/suggest-style-tags", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
        body: JSON.stringify({ imageBase64: b64, mimeType: file.type || "image/jpeg" }),
      });
      if (!res.ok) {
        if (res.status === 429) toast.error("Rate limited. Try again soon.");
        else if (res.status === 402) toast.error("Add credits to use AI suggestions.");
        else toast.error(t("styleref_aiTagsFailed"));
        return;
      }
      const json = (await res.json()) as { tags: string[] };
      const merged = Array.from(new Set([...tags, ...(json.tags ?? [])])).slice(0, 15);
      setTags(merged);
      toast.success(t("styleref_aiTagsAdded"));
    } catch (e) {
      console.error(e);
      toast.error(t("styleref_aiTagsFailed"));
    } finally {
      setSuggesting(false);
    }
  }

  // Reception read-only view
  if (isReception && !isAdmin && !isBarber) {
    return (
      <ReceptionView
        refs={refs ?? []}
        isLoading={isLoading}
        publicUrl={publicUrl}
        lang={lang}
        filterCat={filterCat}
        setFilterCat={setFilterCat}
        filterLen={filterLen}
        setFilterLen={setFilterLen}
        filterTex={filterTex}
        setFilterTex={setFilterTex}
        sort={sort}
        setSort={setSort}
      />
    );
  }

  if (!canManage) {
    return (
      <div>
        <PageHeader title={t("styleref_title")} subtitle={t("styleref_subtitle")} />
        <Card className="p-6 text-sm text-muted-foreground">{t("styleref_adminOnly")}</Card>
      </div>
    );
  }

  // ---- Favorites (per-user, localStorage) ----
  const favKey = `styleref_favs_${user?.id ?? "anon"}`;
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(favKey);
      if (raw) setFavs(JSON.parse(raw));
    } catch {}
  }, [favKey]);
  function toggleFav(id: string) {
    setFavs((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem(favKey, JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // ---- Search & view mode ----
  const [searchQ, setSearchQ] = useState("");
  const [view, setView] = useState<"library" | "upload" | "review" | "favorites">("library");

  const QUICK_CHIPS: { value: string; label: string; field: "category" | "tag" }[] = [
    { value: "fade", label: "Fade", field: "category" },
    { value: "taper", label: "Taper", field: "tag" },
    { value: "buzz", label: "Buzz", field: "category" },
    { value: "curly", label: "Curly", field: "tag" },
    { value: "beard", label: "Barba", field: "tag" },
    { value: "premium", label: "Premium", field: "tag" },
    { value: "executive", label: "Ejecutivo", field: "tag" },
    { value: "urban", label: "Urbano", field: "tag" },
  ];
  const [activeChips, setActiveChips] = useState<string[]>([]);
  function toggleChip(v: string) {
    setActiveChips((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));
  }

  const filtered = useMemo(() => {
    let list = refs ?? [];
    if (searchQ.trim()) {
      const q = searchQ.toLowerCase();
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          r.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    }
    if (activeChips.length > 0) {
      list = list.filter((r) =>
        activeChips.every((chip) => {
          const cfg = QUICK_CHIPS.find((c) => c.value === chip);
          if (!cfg) return true;
          if (cfg.field === "category") return r.category === chip;
          return r.tags.some((tag) => tag.toLowerCase().includes(chip));
        })
      );
    }
    if (view === "favorites") list = list.filter((r) => favs.includes(r.id));
    return list;
  }, [refs, searchQ, activeChips, view, favs]);

  const trendingMin = useMemo(() => {
    const counts = (refs ?? []).map((r) => r.usage_count).sort((a, b) => b - a);
    if (counts.length === 0) return Infinity;
    const idx = Math.max(0, Math.floor(counts.length * 0.25) - 1);
    return Math.max(2, counts[idx] ?? Infinity);
  }, [refs]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="🎨 Biblioteca de estilos"
        subtitle="Lookbook visual · IA · favoritos · recomendaciones"
      />

      <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
        <TabsList className="bg-card/60 border border-border/60 backdrop-blur">
          <TabsTrigger value="library" className="gap-1.5">
            <LibraryIcon className="h-3.5 w-3.5" /> Biblioteca
          </TabsTrigger>
          <TabsTrigger value="favorites" className="gap-1.5">
            <Heart className="h-3.5 w-3.5" /> Favoritos
            {favs.length > 0 && (
              <span className="ml-1 text-[10px] bg-gold/20 text-gold rounded-full px-1.5">
                {favs.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="upload" className="gap-1.5">
            <Upload className="h-3.5 w-3.5" /> Subir
          </TabsTrigger>
          {(isAdmin || isBarber) && (
            <TabsTrigger value="review" className="gap-1.5">
              <Bot className="h-3.5 w-3.5" /> Revisión
            </TabsTrigger>
          )}
        </TabsList>

        {(view === "library" || view === "favorites") && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Buscar por nombre o tag…"
                  className="pl-9 bg-card/40"
                />
              </div>
              <Select value={sort} onValueChange={(v) => setSort(v as "recent" | "popular")}>
                <SelectTrigger className="w-40 bg-card/40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recent">Más recientes</SelectItem>
                  <SelectItem value="popular">Más usados</SelectItem>
                </SelectContent>
              </Select>
              {isAdmin && (
                <Select value={tab} onValueChange={(v) => setTab(v as StatusTab)}>
                  <SelectTrigger className="w-44 bg-card/40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos los estados</SelectItem>
                    <SelectItem value="approved">🟢 Aprobados</SelectItem>
                    <SelectItem value="pending">🟡 Pendientes</SelectItem>
                    <SelectItem value="rejected">🔴 Rechazados</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <div className="text-xs text-muted-foreground ml-auto">
                {filtered.length} estilos
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {QUICK_CHIPS.map((c) => {
                const active = activeChips.includes(c.value);
                return (
                  <button
                    key={c.value}
                    onClick={() => toggleChip(c.value)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                      active
                        ? "bg-gold text-background border-gold shadow-[0_0_12px_rgba(212,175,55,0.4)]"
                        : "bg-card/40 text-muted-foreground border-border/60 hover:border-gold/40 hover:text-gold"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
              {activeChips.length > 0 && (
                <button
                  onClick={() => setActiveChips([])}
                  className="px-3 py-1.5 rounded-full text-xs text-muted-foreground hover:text-destructive"
                >
                  Limpiar ✕
                </button>
              )}
            </div>

            {isLoading ? (
              <p className="text-sm text-muted-foreground">{t("loading")}</p>
            ) : filtered.length === 0 ? (
              <Card className="p-12 text-center bg-card/40 border-dashed">
                <ImageIcon className="h-12 w-12 mx-auto text-muted-foreground/40 mb-3" />
                <p className="text-sm text-muted-foreground">
                  {view === "favorites"
                    ? "Aún no tienes favoritos. Toca el corazón en cualquier estilo."
                    : "No se encontraron estilos con esos filtros."}
                </p>
              </Card>
            ) : (
              <div className="columns-2 md:columns-3 lg:columns-4 xl:columns-5 gap-3 [column-fill:_balance]">
                {filtered.map((r) => {
                  const owns = r.submitted_by === user?.id;
                  const canEdit = isAdmin || (owns && r.status === "pending");
                  const canDelete = isAdmin;
                  const linkedProducts = (refProducts?.[r.id] ?? [])
                    .map((pid) => productMap.get(pid))
                    .filter(Boolean) as ProductLite[];
                  const isTrending = r.usage_count >= trendingMin && r.usage_count > 1;
                  const isNew = Date.now() - new Date(r.created_at).getTime() < 7 * 86400000;
                  return (
                    <MasonryCard
                      key={r.id}
                      r={r}
                      url={publicUrl(r.storage_path)}
                      lang={lang}
                      isAdmin={isAdmin}
                      canEdit={canEdit}
                      canDelete={canDelete}
                      linkedProducts={linkedProducts}
                      isFav={favs.includes(r.id)}
                      isTrending={isTrending}
                      isNew={isNew}
                      onFav={() => toggleFav(r.id)}
                      onEdit={() => setEditing(r)}
                      onDelete={() => {
                        if (confirm(t("styleref_confirmDelete"))) remove.mutate(r);
                      }}
                      onApprove={() => approve.mutate(r)}
                      onReject={() => {
                        setRejecting(r);
                        setRejectReason("");
                      }}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}

        {view === "upload" && (
          <Card className="mt-4 p-6 bg-card border-border">
            <div className="flex items-center gap-2 mb-4">
              <Upload className="h-5 w-5 text-gold" />
              <h2 className="font-display text-xl">{t("styleref_addNew")}</h2>
            </div>

            {!isAdmin && isBarber && (
              <div className="mb-4 text-xs text-muted-foreground bg-muted/40 border border-border rounded-md px-3 py-2">
                {t("styleref_submittedByBarber")}
              </div>
            )}

            <FormSection label={t("styleref_section_basic")}>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t("styleref_titleLabel")}</Label>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("styleref_titlePlaceholder")} />
                </div>
                <div className="space-y-2">
                  <Label>{t("styleref_image")}</Label>
                  <Input type="file" accept="image/*" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </div>
              </div>
            </FormSection>

            <FormSection label={t("styleref_section_cut")}>
              <div className="grid md:grid-cols-3 gap-4">
                <BilingualSelect label={t("styleref_category")} value={category} onValueChange={setCategory} options={STYLE_CATEGORIES} />
                <BilingualSelect label={t("styleref_length")} value={hairLength} onValueChange={setHairLength} options={STYLE_LENGTHS} />
                <BilingualSelect label={t("styleref_hairline")} value={hairline} onValueChange={setHairline} options={STYLE_HAIRLINES} />
              </div>
            </FormSection>

            <FormSection label={t("styleref_section_style")}>
              <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
                <BilingualSelect label={t("styleref_texture")} value={hairTexture} onValueChange={setHairTexture} options={STYLE_TEXTURES} />
                <BilingualSelect label={t("styleref_color")} value={colorTone} onValueChange={setColorTone} options={STYLE_COLORS} />
                <BilingualSelect label={t("styleref_density")} value={hairDensity} onValueChange={setHairDensity} options={STYLE_DENSITIES} />
                <BilingualSelect label={t("styleref_realism")} value={realismLevel} onValueChange={setRealismLevel} options={STYLE_REALISMS} />
              </div>
            </FormSection>

            <FormSection label={t("styleref_section_ai")}>
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label>{t("styleref_tags")}</Label>
                    <Button type="button" variant="outline" size="sm" onClick={suggestTags} disabled={suggesting || !file} className="border-gold/40 text-gold hover:bg-gold/10">
                      <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                      {suggesting ? t("styleref_suggesting") : t("styleref_suggestTags")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mb-2 min-h-[2rem]">
                    {tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="bg-gold/10 text-gold border-gold/30 gap-1 pr-1">
                        {tag}
                        <button type="button" onClick={() => removeTag(tag)} className="hover:text-destructive transition-colors">
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={handleTagKey} placeholder={t("styleref_tagInputPlaceholder")} />
                    <Button type="button" variant="outline" onClick={addTagFromInput}>
                      <Plus className="h-3.5 w-3.5 mr-1" /> {t("styleref_addTag")}
                    </Button>
                  </div>
                </div>

                <div>
                  <Label>{t("styleref_recommendedProducts")}</Label>
                  <p className="text-xs text-muted-foreground mb-2">{t("styleref_recommendedProductsHelp")}</p>
                  <ProductMultiSelect products={products ?? []} selectedIds={recommendedProductIds} onChange={setRecommendedProductIds} placeholder={t("styleref_pickProducts")} emptyText={t("styleref_noProducts")} />
                </div>
              </div>
            </FormSection>

            <Button className="mt-4 bg-gold text-background hover:bg-gold/90" onClick={() => upload.mutate()} disabled={upload.isPending}>
              {upload.isPending ? t("styleref_uploading") : t("styleref_upload")}
            </Button>
          </Card>
        )}

        {view === "review" && (
          <Card className="mt-4 p-6 bg-card border-border">
            <div className="flex items-center gap-2 mb-4">
              <Bot className="h-5 w-5 text-gold" />
              <h2 className="font-display text-xl">Cola de revisión</h2>
            </div>
            <Tabs value={tab} onValueChange={(v) => setTab(v as StatusTab)}>
              <TabsList>
                <TabsTrigger value="pending">🟡 Pendientes</TabsTrigger>
                <TabsTrigger value="rejected">🔴 Rechazados</TabsTrigger>
                {isBarber && !isAdmin && <TabsTrigger value="mine">Míos</TabsTrigger>}
              </TabsList>
            </Tabs>
            <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {(refs ?? []).map((r) => (
                <ReferenceCard
                  key={r.id}
                  r={r}
                  url={publicUrl(r.storage_path)}
                  lang={lang}
                  isAdmin={isAdmin}
                  canEdit={isAdmin || (r.submitted_by === user?.id && r.status === "pending")}
                  canDelete={isAdmin}
                  linkedProducts={(refProducts?.[r.id] ?? []).map((p) => productMap.get(p)).filter(Boolean) as ProductLite[]}
                  onEdit={() => setEditing(r)}
                  onDelete={() => { if (confirm(t("styleref_confirmDelete"))) remove.mutate(r); }}
                  onApprove={() => approve.mutate(r)}
                  onReject={() => { setRejecting(r); setRejectReason(""); }}
                />
              ))}
              {(refs?.length ?? 0) === 0 && (
                <p className="text-sm text-muted-foreground col-span-full">Nada en cola.</p>
              )}
            </div>
          </Card>
        )}
      </Tabs>

      {/* Reject dialog */}
      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("styleref_reject")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>{t("styleref_rejectionReason")}</Label>
            <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder={t("styleref_rejectionReasonPlaceholder")} rows={4} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>{t("styleref_cancel")}</Button>
            <Button className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => rejecting && reject.mutate({ ref: rejecting, reason: rejectReason })} disabled={reject.isPending}>
              {t("styleref_rejectConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editing && (
        <EditDialog
          ref={editing}
          onClose={() => setEditing(null)}
          onSave={(updated) => saveEdit.mutate(updated)}
          saving={saveEdit.isPending}
          t={t}
          lang={lang}
        />
      )}
    </div>
  );
}

// ===================== Masonry Card =====================
function MasonryCard({
  r, url, lang, isAdmin, canEdit, canDelete, linkedProducts,
  isFav, isTrending, isNew, onFav, onEdit, onDelete, onApprove, onReject,
}: {
  r: StyleRef;
  url: string;
  lang: "es" | "en";
  isAdmin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  linkedProducts: ProductLite[];
  isFav: boolean;
  isTrending: boolean;
  isNew: boolean;
  onFav: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const t = useT();
  const statusDot =
    r.status === "approved" ? "bg-emerald-400" : r.status === "pending" ? "bg-amber-400" : "bg-rose-500";
  return (
    <div className="mb-3 break-inside-avoid group relative rounded-xl overflow-hidden border border-border/60 bg-background/40 transition-all hover:border-gold/40 hover:shadow-[0_8px_30px_-8px_rgba(212,175,55,0.35)]">
      <div className="relative">
        <img
          src={url}
          alt={r.title}
          loading="lazy"
          className="w-full h-auto block transition-transform duration-500 group-hover:scale-[1.03]"
        />

        <div className="absolute top-2 left-2 flex gap-1 flex-wrap max-w-[80%] items-center">
          <span className={`h-2.5 w-2.5 rounded-full ${statusDot} ring-2 ring-background/70`} />
          {isTrending && (
            <Badge className="bg-rose-500/90 text-white border-0 text-[10px] gap-0.5">
              <Flame className="h-2.5 w-2.5" /> Trending
            </Badge>
          )}
          {isNew && <Badge className="bg-emerald-500/90 text-white border-0 text-[10px]">🆕 Nuevo</Badge>}
          {r.source === "ai_generated" && (
            <Badge className="bg-gold/90 text-background border-0 text-[10px] gap-0.5">
              <Sparkles className="h-2.5 w-2.5" /> IA
            </Badge>
          )}
        </div>

        <button
          onClick={onFav}
          aria-label="favorite"
          className={`absolute top-2 right-2 h-8 w-8 rounded-full grid place-items-center backdrop-blur transition-all ${
            isFav
              ? "bg-rose-500/90 text-white shadow-lg"
              : "bg-background/60 text-white/80 opacity-0 group-hover:opacity-100 hover:bg-rose-500/80"
          }`}
        >
          <Heart className={`h-4 w-4 ${isFav ? "fill-current" : ""}`} />
        </button>

        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-3 pointer-events-none">
          <div className="text-white text-sm font-semibold line-clamp-2">{r.title}</div>
          <div className="flex flex-wrap gap-1 mt-1.5">
            <Badge variant="outline" className="text-[10px] border-white/30 text-white/90">
              {labelFor(STYLE_CATEGORIES, r.category, lang)}
            </Badge>
            {r.hair_texture !== "any" && (
              <Badge variant="outline" className="text-[10px] border-white/30 text-white/90">
                {labelFor(STYLE_TEXTURES, r.hair_texture, lang)}
              </Badge>
            )}
            {r.usage_count > 0 && (
              <Badge variant="outline" className="text-[10px] border-gold/50 text-gold gap-0.5">
                <TrendingUp className="h-2.5 w-2.5" /> {r.usage_count}
              </Badge>
            )}
          </div>
          {linkedProducts.length > 0 && (
            <div className="text-[10px] text-white/70 mt-1.5 line-clamp-1">
              → {linkedProducts.map((p) => p.name).join(", ")}
            </div>
          )}
        </div>

        {(canEdit || isAdmin || canDelete) && (
          <div className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="secondary" className="h-7 w-7 bg-background/70 backdrop-blur">
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && (
                  <DropdownMenuItem onSelect={onEdit}>
                    <Pencil className="h-3.5 w-3.5 mr-2" /> {t("styleref_edit")}
                  </DropdownMenuItem>
                )}
                {isAdmin && r.status !== "approved" && (
                  <DropdownMenuItem onSelect={onApprove}>
                    <Check className="h-3.5 w-3.5 mr-2 text-emerald-500" /> {t("styleref_approve")}
                  </DropdownMenuItem>
                )}
                {isAdmin && r.status !== "rejected" && (
                  <DropdownMenuItem onSelect={onReject}>
                    <X className="h-3.5 w-3.5 mr-2 text-destructive" /> {t("styleref_reject")}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <DropdownMenuItem onSelect={onDelete} className="text-destructive">
                    <Trash2 className="h-3.5 w-3.5 mr-2" /> {t("styleref_delete")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
    </div>
  );
}

// ===================== Sub-components =====================

function FormSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h3 className="text-xs uppercase tracking-wider text-muted-foreground mb-3 border-b border-border/60 pb-1.5">
        {label}
      </h3>
      {children}
    </section>
  );
}

function BilingualSelect({
  label,
  value,
  onValueChange,
  options,
}: {
  label: string;
  value: string;
  onValueChange: (v: string) => void;
  options: BilingualOption[];
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {bilingualLabel(o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
  allLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: BilingualOption[];
  allLabel: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {bilingualLabel(o)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ProductMultiSelect({
  products,
  selectedIds,
  onChange,
  placeholder,
  emptyText,
}: {
  products: ProductLite[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
  emptyText: string;
}) {
  function toggle(id: string) {
    if (selectedIds.includes(id)) onChange(selectedIds.filter((x) => x !== id));
    else onChange([...selectedIds, id]);
  }
  return (
    <div className="space-y-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="w-full justify-start">
            <Plus className="h-3.5 w-3.5 mr-2" />
            {selectedIds.length > 0
              ? `${selectedIds.length} seleccionado(s)`
              : placeholder}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-h-72 overflow-auto w-72">
          {products.length === 0 ? (
            <div className="px-3 py-2 text-sm text-muted-foreground">{emptyText}</div>
          ) : (
            products.map((p) => {
              const checked = selectedIds.includes(p.id);
              return (
                <DropdownMenuItem
                  key={p.id}
                  onSelect={(e) => {
                    e.preventDefault();
                    toggle(p.id);
                  }}
                  className="gap-2"
                >
                  <span
                    className={`h-3.5 w-3.5 border rounded flex items-center justify-center ${checked ? "bg-gold border-gold" : "border-border"}`}
                  >
                    {checked && <Check className="h-2.5 w-2.5 text-background" />}
                  </span>
                  <span className="flex-1 text-sm">
                    {p.name}
                    {p.brand && <span className="text-muted-foreground ml-1">· {p.brand}</span>}
                  </span>
                </DropdownMenuItem>
              );
            })
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selectedIds.map((id) => {
            const p = products.find((x) => x.id === id);
            if (!p) return null;
            return (
              <Badge
                key={id}
                variant="outline"
                className="text-[10px] gap-1 pr-1"
              >
                {p.name}
                <button
                  onClick={() => toggle(id)}
                  className="hover:text-destructive"
                  aria-label="remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status, t }: { status: StyleRef["status"]; t: ReturnType<typeof useT> }) {
  if (status === "approved")
    return (
      <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-400">
        {t("styleref_status_approved")}
      </Badge>
    );
  if (status === "pending")
    return (
      <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">
        {t("styleref_status_pending")}
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-[10px] border-destructive/40 text-destructive">
      {t("styleref_status_rejected")}
    </Badge>
  );
}

function ReferenceCard({
  r,
  url,
  lang,
  isAdmin,
  canEdit,
  canDelete,
  linkedProducts,
  onEdit,
  onDelete,
  onApprove,
  onReject,
}: {
  r: StyleRef;
  url: string;
  lang: "es" | "en";
  isAdmin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  linkedProducts: ProductLite[];
  onEdit: () => void;
  onDelete: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const t = useT();
  const showRejectionNote = r.status === "rejected" && r.rejection_reason;

  return (
    <div className="group border border-border rounded-lg overflow-hidden bg-background/40 flex flex-col relative">
      <div className="relative">
        <img
          src={url}
          alt={r.title}
          className="w-full h-48 object-cover"
          loading="lazy"
        />
        <div className="absolute top-2 left-2 flex gap-1">
          <StatusBadge status={r.status} t={t} />
          {r.source === "ai_generated" && (
            <Badge variant="secondary" className="bg-gold/10 text-gold border-gold/30 text-[10px]">
              <Sparkles className="h-3 w-3 mr-1" /> AI
            </Badge>
          )}
        </div>
        <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="secondary" className="h-7 w-7">
                <MoreVertical className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canEdit && (
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil className="h-3.5 w-3.5 mr-2" />
                  {t("styleref_edit")}
                </DropdownMenuItem>
              )}
              {isAdmin && r.status !== "approved" && (
                <DropdownMenuItem onSelect={onApprove}>
                  <Check className="h-3.5 w-3.5 mr-2 text-emerald-500" />
                  {t("styleref_approve")}
                </DropdownMenuItem>
              )}
              {isAdmin && r.status !== "rejected" && (
                <DropdownMenuItem onSelect={onReject}>
                  <X className="h-3.5 w-3.5 mr-2 text-destructive" />
                  {t("styleref_reject")}
                </DropdownMenuItem>
              )}
              {canDelete && (
                <DropdownMenuItem onSelect={onDelete} className="text-destructive">
                  <Trash2 className="h-3.5 w-3.5 mr-2" />
                  {t("styleref_delete")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="p-3 flex-1 flex flex-col gap-2">
        <div className="font-medium text-sm truncate">{r.title}</div>
        <div className="flex flex-wrap gap-1">
          <Badge variant="outline" className="text-[10px]">
            {labelFor(STYLE_CATEGORIES, r.category, lang)}
          </Badge>
          <Badge variant="outline" className="text-[10px]">
            {labelFor(STYLE_LENGTHS, r.hair_length, lang)}
          </Badge>
          {r.hair_texture !== "any" && (
            <Badge variant="outline" className="text-[10px]">
              {labelFor(STYLE_TEXTURES, r.hair_texture, lang)}
            </Badge>
          )}
          {r.color_tone !== "any" && r.color_tone !== "none" && (
            <Badge variant="outline" className="text-[10px]">
              {labelFor(STYLE_COLORS, r.color_tone, lang)}
            </Badge>
          )}
        </div>
        {r.tags.length > 0 && (
          <div className="text-[10px] text-muted-foreground line-clamp-2">{r.tags.join(", ")}</div>
        )}
        {linkedProducts.length > 0 && (
          <div className="text-[10px] text-muted-foreground border-t border-border/50 pt-1.5">
            <span className="font-semibold">→ </span>
            {linkedProducts.map((p) => p.name).join(", ")}
          </div>
        )}
        {showRejectionNote && (
          <div className="text-[10px] text-destructive/80 border-t border-destructive/20 pt-1.5">
            <span className="font-semibold">{t("styleref_rejectedNote")}</span> {r.rejection_reason}
          </div>
        )}
      </div>
    </div>
  );
}

function EditDialog({
  ref: initial,
  onClose,
  onSave,
  saving,
  t,
  lang,
}: {
  ref: StyleRef;
  onClose: () => void;
  onSave: (r: StyleRef) => void;
  saving: boolean;
  t: ReturnType<typeof useT>;
  lang: "es" | "en";
}) {
  const [draft, setDraft] = useState<StyleRef>(initial);
  const [tagInput, setTagInput] = useState("");

  function addTag() {
    const cleaned = tagInput
      .split(",")
      .map((s) => s.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_"))
      .filter(Boolean);
    if (cleaned.length === 0) return;
    setDraft((d) => ({
      ...d,
      tags: Array.from(new Set([...d.tags, ...cleaned])).slice(0, 15),
    }));
    setTagInput("");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("styleref_edit")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t("styleref_titleLabel")}</Label>
            <Input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <BilingualSelect
              label={t("styleref_category")}
              value={draft.category}
              onValueChange={(v) => setDraft({ ...draft, category: v })}
              options={STYLE_CATEGORIES}
            />
            <BilingualSelect
              label={t("styleref_length")}
              value={draft.hair_length}
              onValueChange={(v) => setDraft({ ...draft, hair_length: v })}
              options={STYLE_LENGTHS}
            />
            <BilingualSelect
              label={t("styleref_texture")}
              value={draft.hair_texture}
              onValueChange={(v) => setDraft({ ...draft, hair_texture: v })}
              options={STYLE_TEXTURES}
            />
            <BilingualSelect
              label={t("styleref_color")}
              value={draft.color_tone}
              onValueChange={(v) => setDraft({ ...draft, color_tone: v })}
              options={STYLE_COLORS}
            />
            <BilingualSelect
              label={t("styleref_density")}
              value={draft.hair_density}
              onValueChange={(v) => setDraft({ ...draft, hair_density: v })}
              options={STYLE_DENSITIES}
            />
            <BilingualSelect
              label={t("styleref_hairline")}
              value={draft.hairline}
              onValueChange={(v) => setDraft({ ...draft, hairline: v })}
              options={STYLE_HAIRLINES}
            />
          </div>
          <div>
            <Label>{t("styleref_tags")}</Label>
            <div className="flex flex-wrap gap-1.5 my-2">
              {draft.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="bg-gold/10 text-gold border-gold/30 gap-1 pr-1"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({ ...d, tags: d.tags.filter((x) => x !== tag) }))
                    }
                    className="hover:text-destructive"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addTag();
                  }
                }}
                placeholder={t("styleref_tagInputPlaceholder")}
              />
              <Button type="button" variant="outline" onClick={addTag}>
                {t("styleref_addTag")}
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("styleref_cancel")}
          </Button>
          <Button
            className="bg-gold text-background hover:bg-gold/90"
            onClick={() => onSave(draft)}
            disabled={saving || !draft.title.trim() || draft.tags.length === 0}
          >
            {t("styleref_save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceptionView({
  refs,
  isLoading,
  publicUrl,
  lang,
  filterCat,
  setFilterCat,
  filterLen,
  setFilterLen,
  filterTex,
  setFilterTex,
  sort,
  setSort,
}: {
  refs: StyleRef[];
  isLoading: boolean;
  publicUrl: (p: string) => string;
  lang: "es" | "en";
  filterCat: string;
  setFilterCat: (v: string) => void;
  filterLen: string;
  setFilterLen: (v: string) => void;
  filterTex: string;
  setFilterTex: (v: string) => void;
  sort: "recent" | "popular";
  setSort: (v: "recent" | "popular") => void;
}) {
  const t = useT();
  const visible = refs.filter((r) => r.status === "approved");
  return (
    <div className="space-y-6">
      <PageHeader title={t("styleref_title")} subtitle={t("styleref_subtitle")} />
      <Card className="p-6 bg-card border-border">
        <div className="flex items-center gap-2 mb-4 flex-wrap">
          <Filter className="h-4 w-4 text-muted-foreground" />
          <FilterSelect
            value={filterCat}
            onChange={setFilterCat}
            options={STYLE_CATEGORIES}
            allLabel={t("styleref_allCategories")}
          />
          <FilterSelect
            value={filterLen}
            onChange={setFilterLen}
            options={STYLE_LENGTHS}
            allLabel={t("styleref_allLengths")}
          />
          <FilterSelect
            value={filterTex}
            onChange={setFilterTex}
            options={STYLE_TEXTURES}
            allLabel={t("styleref_allTextures")}
          />
          <Select value={sort} onValueChange={(v) => setSort(v as "recent" | "popular")}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="recent">{t("styleref_sortRecent")}</SelectItem>
              <SelectItem value="popular">{t("styleref_sortPopular")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("styleref_empty")}</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {visible.map((r) => (
              <div
                key={r.id}
                className="border border-border rounded-lg overflow-hidden bg-background/40"
              >
                <img
                  src={publicUrl(r.storage_path)}
                  alt={r.title}
                  className="w-full h-48 object-cover"
                  loading="lazy"
                />
                <div className="p-3 flex flex-col gap-1.5">
                  <div className="font-medium text-sm truncate">{r.title}</div>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant="outline" className="text-[10px]">
                      {labelFor(STYLE_CATEGORIES, r.category, lang)}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {labelFor(STYLE_LENGTHS, r.hair_length, lang)}
                    </Badge>
                  </div>
                  {r.tags.length > 0 && (
                    <div className="text-[10px] text-muted-foreground line-clamp-2">
                      {r.tags.join(", ")}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
