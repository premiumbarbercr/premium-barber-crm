/**
 * Tiny POS sound system.
 *
 * - Pure Web Audio API (no network, no assets, instant).
 * - Synthesizes short, non-intrusive tones for 5 meaningful events.
 * - Persisted enable/disable + volume in localStorage.
 * - Per-event debounce so the same event can't fire twice in <300ms.
 *
 * Events:
 *   ticketSent       -> barber sent ticket to reception (light confirmation)
 *   newTicket        -> reception sees a new ticket (soft "ping")
 *   paymentSuccess   -> ticket charged (cash success chime)
 *   error            -> validation/error (short low beep)
 *   internalComms    -> new internal comms message (very soft notification)
 */

export type SoundEvent =
  | "ticketSent"
  | "newTicket"
  | "paymentSuccess"
  | "error"
  | "internalComms";

const LS_ENABLED = "pb_sound_enabled";
const LS_VOLUME = "pb_sound_volume";

let ctx: AudioContext | null = null;
const lastPlayedAt: Partial<Record<SoundEvent, number>> = {};
const DEBOUNCE_MS = 300;

function isBrowser() {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export function isSoundEnabled(): boolean {
  if (!isBrowser()) return false;
  try {
    const v = localStorage.getItem(LS_ENABLED);
    // default ON
    return v === null ? true : v === "1";
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean) {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(LS_ENABLED, enabled ? "1" : "0");
    window.dispatchEvent(new CustomEvent("pb-sound-settings"));
  } catch {}
}

export function getSoundVolume(): number {
  if (!isBrowser()) return 0.4;
  try {
    const v = localStorage.getItem(LS_VOLUME);
    if (v === null) return 0.4;
    const n = Number(v);
    if (Number.isFinite(n)) return Math.max(0, Math.min(1, n));
  } catch {}
  return 0.4;
}

export function setSoundVolume(v: number) {
  if (!isBrowser()) return;
  const clamped = Math.max(0, Math.min(1, v));
  try {
    localStorage.setItem(LS_VOLUME, String(clamped));
    window.dispatchEvent(new CustomEvent("pb-sound-settings"));
  } catch {}
}

function getCtx(): AudioContext | null {
  if (!isBrowser()) return null;
  if (ctx) return ctx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

interface Tone {
  freq: number;
  start: number; // seconds offset from now
  duration: number; // seconds
  type?: OscillatorType;
  gain?: number; // 0..1 relative
}

function playTones(tones: Tone[]) {
  const ac = getCtx();
  if (!ac) return;
  // Resume on user gesture if needed.
  if (ac.state === "suspended") {
    ac.resume().catch(() => {});
  }
  const masterVol = getSoundVolume();
  const now = ac.currentTime;
  for (const tone of tones) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = tone.type ?? "sine";
    osc.frequency.value = tone.freq;
    const start = now + tone.start;
    const end = start + tone.duration;
    const peak = (tone.gain ?? 0.6) * masterVol;
    // Tiny attack + exponential-ish decay, avoids clicks.
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain).connect(ac.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  }
}

const RECIPES: Record<SoundEvent, Tone[]> = {
  // Soft 2-note "ping" for reception when a new ticket arrives.
  newTicket: [
    { freq: 880, start: 0, duration: 0.12, type: "sine", gain: 0.5 },
    { freq: 1320, start: 0.09, duration: 0.16, type: "sine", gain: 0.5 },
  ],
  // Light single-note confirmation when barber sends a ticket.
  ticketSent: [
    { freq: 660, start: 0, duration: 0.1, type: "sine", gain: 0.45 },
    { freq: 990, start: 0.08, duration: 0.12, type: "sine", gain: 0.4 },
  ],
  // Crisp 3-note cash success chime (C-E-G arpeggio).
  paymentSuccess: [
    { freq: 523.25, start: 0, duration: 0.1, type: "triangle", gain: 0.55 },
    { freq: 659.25, start: 0.09, duration: 0.1, type: "triangle", gain: 0.55 },
    { freq: 783.99, start: 0.18, duration: 0.22, type: "triangle", gain: 0.6 },
  ],
  // Short low square-wave beep for errors/validation.
  error: [
    { freq: 220, start: 0, duration: 0.12, type: "square", gain: 0.45 },
    { freq: 165, start: 0.13, duration: 0.18, type: "square", gain: 0.45 },
  ],
  // Very soft single note for internal comms.
  internalComms: [
    { freq: 1175, start: 0, duration: 0.08, type: "sine", gain: 0.3 },
  ],
};

export function playSound(event: SoundEvent) {
  if (!isBrowser()) return;
  if (!isSoundEnabled()) return;
  const now = Date.now();
  const last = lastPlayedAt[event] ?? 0;
  if (now - last < DEBOUNCE_MS) return;
  lastPlayedAt[event] = now;
  try {
    playTones(RECIPES[event]);
  } catch (e) {
    console.debug("[sound] play failed:", e);
  }
}
