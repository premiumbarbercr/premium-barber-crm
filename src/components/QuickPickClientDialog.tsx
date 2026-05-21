import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Search, UserPlus, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { displayPhone } from "@/lib/phone-privacy";
import { useAuth } from "@/lib/auth-context";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NewClientDialog } from "@/components/NewClientDialog";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title?: string;
  description?: string;
  /**
   * What to do after a client is picked / created.
   * Default: navigate to /customers/$clientId where the ActiveTicketCard /
   * appointment flows live.
   */
  onPick?: (client: { id: string; full_name: string; phone: string | null }) => void;
}

/**
 * Lightweight "pick or create a client" modal used by the quick actions
 * (Nuevo ticket). Avoids the detour through the full Clientes list and
 * jumps straight into the client's profile where ticket creation lives.
 */
export function QuickPickClientDialog({
  open,
  onOpenChange,
  title = "Nuevo ticket",
  description = "Selecciona el cliente para abrir su ficha y crear el ticket.",
  onPick,
}: Props) {
  const navigate = useNavigate();
  const { roles } = useAuth();
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setSearch("");
      setCreateOpen(false);
    }
  }, [open]);

  const q = search.trim();
  const enabled = open && q.length >= 2;

  const { data: results, isLoading } = useQuery({
    queryKey: ["quick-pick-client", q],
    enabled,
    queryFn: async () => {
      const digits = q.replace(/\D/g, "");
      const orFilter = digits.length >= 3
        ? `full_name.ilike.%${q}%,phone.ilike.%${digits}%`
        : `full_name.ilike.%${q}%`;
      const { data, error } = await supabase
        .from("clients")
        .select("id, full_name, phone")
        .or(orFilter)
        .order("full_name")
        .limit(15);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; full_name: string; phone: string | null }>;
    },
  });

  const handlePick = (c: { id: string; full_name: string; phone: string | null }) => {
    onOpenChange(false);
    if (onPick) {
      onPick(c);
    } else {
      navigate({ to: "/customers/$clientId", params: { clientId: c.id } });
    }
  };

  const empty = enabled && !isLoading && (results?.length ?? 0) === 0;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre o teléfono…"
                className="pl-9 h-11"
              />
            </div>

            <div className="max-h-72 overflow-y-auto rounded-md border border-border/60 divide-y divide-border/60">
              {!enabled && (
                <p className="px-4 py-6 text-sm text-muted-foreground text-center">
                  Escribe al menos 2 caracteres para buscar.
                </p>
              )}
              {isLoading && (
                <p className="px-4 py-6 text-sm text-muted-foreground text-center">Buscando…</p>
              )}
              {empty && (
                <div className="px-4 py-6 text-center space-y-3">
                  <p className="text-sm text-muted-foreground">Sin resultados para "{q}".</p>
                  <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5">
                    <UserPlus className="h-4 w-4" /> Crear nuevo cliente
                  </Button>
                </div>
              )}
              {(results ?? []).map((c) => (
                <button
                  key={c.id}
                  onClick={() => handlePick(c)}
                  className="w-full text-left px-3 py-2.5 hover:bg-accent transition-colors flex items-center gap-3"
                >
                  <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                    <User className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{c.full_name}</div>
                    {c.phone && (
                      <div className="text-xs text-muted-foreground font-mono">
                        {displayPhone(c.phone, roles)}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between pt-1">
              <p className="text-[11px] text-muted-foreground">
                ¿No está en la lista?
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCreateOpen(true)}
                className="gap-1.5"
              >
                <UserPlus className="h-4 w-4" /> Crear cliente
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <NewClientDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        initialName={!/^\d+$/.test(q) ? q : ""}
        initialPhone={/^\d+$/.test(q) ? q : ""}
        onCreated={(client) => {
          setCreateOpen(false);
          handlePick(client);
        }}
      />
    </>
  );
}
