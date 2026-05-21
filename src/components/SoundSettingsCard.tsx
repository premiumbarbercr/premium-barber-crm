import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Volume2, VolumeX, Play } from "lucide-react";
import { useT } from "@/lib/i18n";
import {
  isSoundEnabled,
  setSoundEnabled,
  getSoundVolume,
  setSoundVolume,
  playSound,
  type SoundEvent,
} from "@/lib/sound";

const PREVIEWS: { event: SoundEvent; key:
  | "sound_test_newTicket"
  | "sound_test_ticketSent"
  | "sound_test_paymentSuccess"
  | "sound_test_error"
  | "sound_test_internalComms";
}[] = [
  { event: "newTicket", key: "sound_test_newTicket" },
  { event: "ticketSent", key: "sound_test_ticketSent" },
  { event: "paymentSuccess", key: "sound_test_paymentSuccess" },
  { event: "error", key: "sound_test_error" },
  { event: "internalComms", key: "sound_test_internalComms" },
];

export function SoundSettingsCard() {
  const t = useT();
  const [enabled, setEnabled] = useState<boolean>(() => isSoundEnabled());
  const [volume, setVolume] = useState<number>(() => getSoundVolume());

  // React to changes from elsewhere (other tabs/components).
  useEffect(() => {
    const onChange = () => {
      setEnabled(isSoundEnabled());
      setVolume(getSoundVolume());
    };
    window.addEventListener("pb-sound-settings", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("pb-sound-settings", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  return (
    <Card className="p-5 bg-card border-border mb-4">
      <div className="flex items-center gap-2 mb-4">
        {enabled ? (
          <Volume2 className="h-4 w-4 text-gold" />
        ) : (
          <VolumeX className="h-4 w-4 text-muted-foreground" />
        )}
        <h3 className="font-display text-base">{t("sound_settings_title")}</h3>
      </div>

      <div className="flex items-center justify-between rounded-md border border-border p-3">
        <div>
          <Label htmlFor="sound-enabled">{t("sound_enable")}</Label>
          <p className="text-xs text-muted-foreground">{t("sound_enable_desc")}</p>
        </div>
        <Switch
          id="sound-enabled"
          checked={enabled}
          onCheckedChange={(v) => {
            setEnabled(v);
            setSoundEnabled(v);
            if (v) playSound("ticketSent");
          }}
        />
      </div>

      <div className="mt-4 space-y-2">
        <Label className="flex items-center gap-2">
          {t("sound_volume")}: {Math.round(volume * 100)}%
        </Label>
        <Slider
          value={[Math.round(volume * 100)]}
          onValueChange={(v) => {
            const next = (v[0] ?? 0) / 100;
            setVolume(next);
            setSoundVolume(next);
          }}
          min={0}
          max={100}
          step={5}
          disabled={!enabled}
        />
      </div>

      <div className="mt-4">
        <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
          {t("sound_preview")}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {PREVIEWS.map((p) => (
            <Button
              key={p.event}
              variant="outline"
              size="sm"
              onClick={() => playSound(p.event)}
              disabled={!enabled}
              className="justify-start"
            >
              <Play className="h-3.5 w-3.5 mr-2" />
              {t(p.key)}
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}
