/**
 * Audible + haptic scan feedback — the "beep" every cashier relies on.
 *
 * Generated with WebAudio (no audio files to load, works offline in the PWA).
 * The AudioContext must be created from a user gesture on iOS, so callers
 * invoke {@link primeScanAudio} when the user taps "scan".
 */

const SOUND_KEY = "barcode_scan_sound_enabled";

type Ctx = AudioContext;
let ctx: Ctx | null = null;

function getCtx(): Ctx | null {
  if (typeof window === "undefined") return null;
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    try {
      ctx = new AC();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  return ctx;
}

export function isScanSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  return localStorage.getItem(SOUND_KEY) !== "false";
}

export function setScanSoundEnabled(enabled: boolean) {
  if (typeof window === "undefined") return;
  localStorage.setItem(SOUND_KEY, String(enabled));
}

/** Call inside a click/tap handler so later beeps are allowed on iOS. */
export function primeScanAudio() {
  const c = getCtx();
  if (!c) return;
  // A silent 1-frame buffer unlocks output on Safari.
  try {
    const buffer = c.createBuffer(1, 1, 22050);
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    src.start(0);
  } catch {
    /* ignore */
  }
}

function tone(
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType,
  gain = 0.18,
) {
  const c = getCtx();
  if (!c) return;
  const t0 = c.currentTime + startOffset;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(amp).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export type ScanFeedbackKind = "success" | "repeat" | "error" | "warning";

/** Plays the cue for a scan outcome and vibrates where supported. */
export function playScanFeedback(kind: ScanFeedbackKind) {
  if (typeof navigator !== "undefined") {
    const pattern = kind === "error" ? [60, 50, 60] : kind === "warning" ? [40, 40] : 30;
    try {
      navigator.vibrate?.(pattern);
    } catch {
      /* ignore */
    }
  }
  if (!isScanSoundEnabled()) return;
  switch (kind) {
    case "success":
      // Classic retail scanner beep: short, bright square wave.
      tone(1760, 0, 0.09, "square", 0.12);
      break;
    case "repeat":
      tone(1760, 0, 0.06, "square", 0.1);
      tone(2093, 0.08, 0.06, "square", 0.1);
      break;
    case "warning":
      tone(880, 0, 0.12, "triangle", 0.2);
      break;
    case "error":
      tone(220, 0, 0.14, "sawtooth", 0.16);
      tone(196, 0.17, 0.2, "sawtooth", 0.16);
      break;
  }
}
