import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ClientTier } from "@/lib/client-status";
import { tierLabel } from "@/lib/client-status";

interface Props {
  tier: ClientTier;
  className?: string;
}

const styles: Record<ClientTier, string> = {
  new: "bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30",
  recent: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border-yellow-500/30",
  returning: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
  vip: "bg-gold/20 text-gold border-gold/40",
};

export function ClientStatusBadge({ tier, className }: Props) {
  return (
    <Badge
      variant="outline"
      className={cn("font-medium border", styles[tier], className)}
    >
      {tierLabel[tier]}
    </Badge>
  );
}
