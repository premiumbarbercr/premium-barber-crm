import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Cake, MessageCircle, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import {
  birthdayWhatsappMessage,
  getBirthdayInfo,
  whatsappLinkWithMessage,
} from "@/lib/birthday";

type BirthdayClient = {
  id: string;
  full_name: string;
  phone: string | null;
  date_of_birth: string;
};

interface BirthdayWidgetProps {
  /** Maximum entries to show. Defaults to 6. */
  limit?: number;
  /** Optionally restrict to a single barber's assigned clients. */
  barberId?: string;
  className?: string;
}

/**
 * Premium "Próximos cumpleaños" widget. Surfaces the next clients to celebrate
 * within the next 30 days and offers a one-tap WhatsApp greeting.
 */
export function BirthdayWidget({ limit = 6, barberId, className = "" }: BirthdayWidgetProps) {
  const { data, isLoading } = useQuery({
    queryKey: ["birthday-widget", barberId ?? "all"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      let q = supabase
        .from("clients")
        .select("id, full_name, phone, date_of_birth")
        .not("date_of_birth", "is", null);
      if (barberId) q = q.eq("assigned_barber_id", barberId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as BirthdayClient[];
    },
  });

  const upcoming = (data ?? [])
    .map((c) => ({ client: c, info: getBirthdayInfo(c.date_of_birth) }))
    .filter((x): x is { client: BirthdayClient; info: NonNullable<ReturnType<typeof getBirthdayInfo>> } =>
      !!x.info && x.info.daysUntil <= 30,
    )
    .sort((a, b) => a.info.daysUntil - b.info.daysUntil)
    .slice(0, limit);

  return (
    <Card
      className={`relative overflow-hidden p-5 border-gold/30 bg-gradient-to-br from-card via-card to-gold/5 shadow-[0_0_40px_-20px_var(--gold)] ${className}`}
    >
      <div className="absolute -top-12 -right-12 h-40 w-40 rounded-full bg-gold/10 blur-3xl pointer-events-none" />
      <div className="flex items-center justify-between mb-4 relative">
        <div>
          <div className="flex items-center gap-2">
            <Cake className="h-4 w-4 text-gold" />
            <h3 className="font-display text-base text-foreground">Próximos cumpleaños</h3>
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Fideliza con un saludo premium en el día perfecto.
          </p>
        </div>
        <Badge variant="outline" className="border-gold/40 text-gold bg-gold/10">
          {upcoming.length}
        </Badge>
      </div>

      {isLoading ? (
        <p className="text-xs text-muted-foreground">Cargando…</p>
      ) : upcoming.length === 0 ? (
        <div className="text-center py-6 text-xs text-muted-foreground">
          <Sparkles className="h-5 w-5 mx-auto mb-2 text-gold/60" />
          Sin cumpleaños próximos. Agrega fechas de nacimiento a tus clientes.
        </div>
      ) : (
        <ul className="space-y-2 relative">
          {upcoming.map(({ client, info }) => {
            const wa = whatsappLinkWithMessage(client.phone, birthdayWhatsappMessage(client.full_name));
            return (
              <li
                key={client.id}
                className={`flex items-center gap-3 p-2.5 rounded-xl border transition-all ${
                  info.isToday
                    ? "border-gold/50 bg-gradient-to-r from-gold/15 to-transparent shadow-[0_0_18px_-6px_var(--gold)]"
                    : "border-border/50 bg-background/40 hover:border-gold/30"
                }`}
              >
                <div className="h-9 w-9 rounded-full bg-gradient-to-br from-gold/30 to-gold/10 ring-1 ring-gold/30 flex items-center justify-center text-xs">
                  🎂
                </div>
                <Link
                  to="/customers/$clientId"
                  params={{ clientId: client.id }}
                  className="min-w-0 flex-1 hover:text-gold transition-colors"
                >
                  <div className="text-sm font-medium text-foreground truncate">{client.full_name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {info.label}
                    {info.turning ? ` · cumple ${info.turning}` : ""}
                  </div>
                </Link>
                {wa && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-8 p-0 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                    onClick={(e) => {
                      e.preventDefault();
                      window.open(wa, "_blank", "noopener,noreferrer");
                    }}
                    title="Enviar saludo por WhatsApp"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
