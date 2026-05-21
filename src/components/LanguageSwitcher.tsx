import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Languages } from "lucide-react";

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useI18n();
  const next = lang === "es" ? "en" : "es";
  const label = lang === "es" ? "ES" : "EN";
  const switchLabel = next === "es" ? "Español" : "English";

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => setLang(next)}
      className="text-sidebar-foreground/80 hover:text-gold gap-1.5"
      aria-label={`Switch to ${switchLabel}`}
      title={`Switch to ${switchLabel}`}
    >
      <Languages className="h-4 w-4" />
      {!compact && <span className="text-xs font-medium tracking-wider">{label}</span>}
    </Button>
  );
}
