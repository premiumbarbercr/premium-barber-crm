import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, History, Scissors, Sparkles, RefreshCw, ArrowRight, Calendar, Package, Check } from "lucide-react";

export type ReturningChoice = "keep" | "adjust" | "change";

export interface LastVisitData {
  recommendationId: string;
  haircut: string;
  beard: string | null;
  createdAt: string;
  photoId: string | null;
  storagePath: string | null;
  products: { id: string; name: string; brand: string | null }[];
}

interface Props {
  clientId: string;
  clientName?: string;
  onChoice: (choice: ReturningChoice, data: LastVisitData) => void;
  active: ReturningChoice | null;
}

export function ReturningCustomerPanel({ clientId, clientName, onChoice, active }: Props) {
  const t = useT();
  const tx = t as unknown as (k: string) => string;
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  const { data: last, isLoading } = useQuery({
    queryKey: ["last-visit-data", clientId],
    queryFn: async (): Promise<LastVisitData | null> => {
      const { data: rec } = await supabase
        .from("ai_recommendations")
        .select("id, haircut_recommendation, beard_recommendation, created_at, photo_id")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!rec) return null;

      const [photoRes, prodRes] = await Promise.all([
        rec.photo_id
          ? supabase
              .from("client_photos")
              .select("storage_path, deleted_at")
              .eq("id", rec.photo_id)
              .maybeSingle()
          : Promise.resolve({ data: null as { storage_path: string; deleted_at: string | null } | null }),
        supabase
          .from("recommended_products")
          .select("product_id, products(id, name, brand)")
          .eq("recommendation_id", rec.id),
      ]);

      const products =
        (prodRes.data ?? [])
          .map((r) => r.products)
          .filter((p): p is { id: string; name: string; brand: string | null } => !!p);

      const sp = photoRes.data && !photoRes.data.deleted_at ? photoRes.data.storage_path : null;

      return {
        recommendationId: rec.id,
        haircut: rec.haircut_recommendation,
        beard: rec.beard_recommendation,
        createdAt: rec.created_at,
        photoId: rec.photo_id,
        storagePath: sp,
        products,
      };
    },
  });

  useEffect(() => {
    let mounted = true;
    if (last?.storagePath) {
      supabase.storage
        .from("client-photos")
        .createSignedUrl(last.storagePath, 3600)
        .then(({ data }) => {
          if (mounted) setPhotoUrl(data?.signedUrl ?? null);
        });
    } else {
      setPhotoUrl(null);
    }
    return () => {
      mounted = false;
    };
  }, [last?.storagePath]);

  if (isLoading) {
    return (
      <Card className="p-6 lg:col-span-2 bg-card border-border">
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> {tx("loading")}
        </p>
      </Card>
    );
  }

  if (!last) return null;

  const dateStr = new Date(last.createdAt).toLocaleDateString();

  const options: { key: ReturningChoice; label: string; desc: string; icon: typeof Scissors }[] = [
    { key: "keep", label: tx("returning_keep"), desc: tx("returning_keep_desc"), icon: RefreshCw },
    { key: "adjust", label: tx("returning_adjust"), desc: tx("returning_adjust_desc"), icon: Scissors },
    { key: "change", label: tx("returning_change"), desc: tx("returning_change_desc"), icon: Sparkles },
  ];

  return (
    <Card className="p-6 lg:col-span-2 bg-gradient-to-br from-card to-card/60 border-gold/30">
      <div className="flex items-start gap-3 mb-4">
        <div className="flex items-center justify-center h-10 w-10 rounded-full bg-gold/20 text-gold shrink-0">
          <History className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <span className="text-[10px] uppercase tracking-[0.2em] text-gold/80 font-semibold">
            {tx("returning_eyebrow")}
          </span>
          <h3 className="font-display text-lg leading-tight mt-0.5">
            {clientName ? `${tx("returning_welcome_prefix")} ${clientName}` : tx("returning_welcome_generic")}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">{tx("returning_welcome_desc")}</p>
        </div>
      </div>

      <div className="grid sm:grid-cols-[120px_1fr] gap-4 mb-5 p-4 rounded-lg bg-background/50 border border-border">
        <div className="aspect-square rounded-md overflow-hidden bg-muted shrink-0">
          {photoUrl ? (
            <img src={photoUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full flex items-center justify-center text-muted-foreground">
              <Scissors className="h-6 w-6" />
            </div>
          )}
        </div>
        <div className="space-y-2 text-sm min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="h-3 w-3" /> {tx("returning_lastVisit")}: <span className="text-foreground">{dateStr}</span>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              {tx("returning_lastHaircut")}
            </div>
            <div className="text-sm leading-snug">{last.haircut}</div>
          </div>
          {last.products.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold flex items-center gap-1">
                <Package className="h-3 w-3" /> {tx("returning_lastProducts")}
              </div>
              <ul className="text-xs text-muted-foreground mt-0.5 space-y-0.5">
                {last.products.slice(0, 4).map((p) => (
                  <li key={p.id} className="truncate">
                    • {p.brand ? `${p.brand} — ` : ""}
                    {p.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <p className="text-sm font-semibold mb-2 text-gold">{tx("returning_question")}</p>
      <div className="grid sm:grid-cols-3 gap-2" role="radiogroup" aria-required="true">
        {options.map((opt) => {
          const Icon = opt.icon;
          const isActive = active === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              role="radio"
              aria-checked={isActive}
              onClick={() => onChoice(opt.key, last)}
              className={`relative text-left p-3 rounded-lg border-2 transition-all ${
                isActive
                  ? "border-gold bg-gold/10 shadow-[0_0_0_3px_hsl(var(--gold)/0.18),0_8px_24px_-12px_hsl(var(--gold)/0.5)] -translate-y-0.5"
                  : "border-border hover:border-gold/50 bg-card"
              }`}
            >
              {isActive && (
                <span className="absolute top-2 right-2 flex items-center justify-center h-5 w-5 rounded-full bg-gold text-background shadow">
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
              )}
              <div className="flex items-start gap-2">
                <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${isActive ? "text-gold" : "text-muted-foreground"}`} />
                <div className="min-w-0 pr-5">
                  <div className={`text-sm font-medium ${isActive ? "text-gold" : ""}`}>{opt.label}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {active && (
        <div className="mt-3 flex items-center gap-2 text-sm text-gold font-medium">
          <Check className="h-4 w-4" strokeWidth={3} />
          <span>
            {tx("returning_selectedPrefix")}: {options.find((o) => o.key === active)?.label}
          </span>
        </div>
      )}

      {active === "keep" && (
        <div className="mt-3 flex justify-end">
          <Button size="sm" onClick={() => onChoice("keep", last)}>
            {tx("returning_viewPrevious")} <ArrowRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      )}
    </Card>
  );
}
