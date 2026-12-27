import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  Loader2,
  RefreshCw,
  SwitchCamera,
  Volume2,
  VolumeX,
  XCircle,
  ZoomIn,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useCameraBarcode } from "@/hooks/use-camera-barcode";
import type { ScanMode, ScanVerdict } from "@/lib/barcode/symbology";
import {
  isScanSoundEnabled,
  playScanFeedback,
  primeScanAudio,
  setScanSoundEnabled,
  type ScanFeedbackKind,
} from "@/lib/barcode/scan-feedback";

/** What a host returns for a detected code. `void`/`true` = success. */
export type ScanOutcome =
  | void
  | boolean
  | {
      ok: boolean;
      /** Primary line shown in the result chip (product name…). */
      label?: string;
      /** Secondary line (price, quantity in cart…). */
      detail?: string;
      /** `repeat` plays the double beep (same item added again). */
      tone?: "success" | "repeat" | "warning" | "error";
    };

export interface BarcodeCameraViewProps {
  active: boolean;
  onDetected: (code: string, format?: string) => ScanOutcome | Promise<ScanOutcome>;
  mode?: ScanMode;
  /** Tailwind height classes for the viewport. */
  className?: string;
  /** Extra controls rendered in the top-end toolbar (e.g. close). */
  toolbarEnd?: React.ReactNode;
  /** Show the floating result chip at the bottom of the video. */
  showResultChip?: boolean;
  /** Notifies the host about each result (for its own history list). */
  onResult?: (entry: ScanHistoryEntry) => void;
}

export interface ScanHistoryEntry {
  id: number;
  code: string;
  ok: boolean;
  label?: string;
  detail?: string;
  at: number;
}

let historySeq = 0;

function normalizeOutcome(outcome: ScanOutcome) {
  if (outcome === undefined || outcome === true) return { ok: true } as const;
  if (outcome === false) return { ok: false } as const;
  return outcome;
}

/**
 * The shared camera surface: full-bleed video (nothing is cropped or shaded),
 * a sweeping green laser, success/error pulses, beeps, torch, zoom and camera
 * switching. Used by the scanner dialog and by the inline POS scanner.
 */
export function BarcodeCameraView({
  active,
  onDetected,
  mode = "product",
  className,
  toolbarEnd,
  showResultChip = true,
  onResult,
}: BarcodeCameraViewProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const rawId = useId();
  const elementId = `barcode-cam-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [pulse, setPulse] = useState<{ kind: ScanFeedbackKind; key: number } | null>(null);
  const [laserState, setLaserState] = useState<"idle" | "success" | "error">("idle");
  const [chip, setChip] = useState<ScanHistoryEntry | null>(null);
  const [soundOn, setSoundOn] = useState(isScanSoundEnabled);
  const busyRef = useRef(false);
  const laserTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const feedback = useCallback((kind: ScanFeedbackKind) => {
    playScanFeedback(kind);
    setPulse({ kind, key: Date.now() });
    setLaserState(kind === "error" ? "error" : "success");
    if (laserTimer.current) clearTimeout(laserTimer.current);
    laserTimer.current = setTimeout(() => setLaserState("idle"), 450);
  }, []);

  useEffect(
    () => () => {
      if (laserTimer.current) clearTimeout(laserTimer.current);
    },
    [],
  );

  const handleCode = useCallback(
    async (code: string, format?: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        const outcome = normalizeOutcome(await onDetected(code, format));
        const kind: ScanFeedbackKind = outcome.ok
          ? ((outcome as { tone?: ScanFeedbackKind }).tone ?? "success")
          : ((outcome as { tone?: ScanFeedbackKind }).tone ?? "error");
        feedback(kind);
        const entry: ScanHistoryEntry = {
          id: ++historySeq,
          code,
          ok: outcome.ok,
          label: (outcome as { label?: string }).label,
          detail: (outcome as { detail?: string }).detail,
          at: Date.now(),
        };
        setChip(entry);
        onResult?.(entry);
      } finally {
        busyRef.current = false;
      }
    },
    [feedback, onDetected, onResult],
  );

  const handleRejected = useCallback(
    (verdict: ScanVerdict) => {
      if (verdict.reason === "url" || verdict.reason === "format") {
        feedback("warning");
        setChip({
          id: ++historySeq,
          code: verdict.code,
          ok: false,
          label: isAr ? "هذا رمز QR وليس باركود منتج" : "That is a QR code, not a product barcode",
          detail: isAr ? "وجّه الكاميرا إلى خطوط الباركود" : "Aim at the barcode bars",
          at: Date.now(),
        });
      }
    },
    [feedback, isAr],
  );

  const engine = useCameraBarcode({
    elementId,
    active,
    mode,
    onCode: (code, format) => void handleCode(code, format),
    onRejected: handleRejected,
  });

  useEffect(() => {
    if (!chip) return;
    const t = setTimeout(() => setChip(null), 2600);
    return () => clearTimeout(t);
  }, [chip]);

  const errorText =
    engine.error === "permission"
      ? isAr
        ? "لم يُسمح باستخدام الكاميرا. افتح إعدادات المتصفح واسمح بالكاميرا لهذا الموقع."
        : "Camera permission was denied. Allow the camera for this site in browser settings."
      : engine.error === "no_camera"
        ? isAr
          ? "لا توجد كاميرا متاحة على هذا الجهاز."
          : "No camera is available on this device."
        : isAr
          ? "تعذر تشغيل الكاميرا. تأكد أن الموقع يعمل عبر HTTPS وأن تطبيقًا آخر لا يستخدمها."
          : "Could not start the camera. Use HTTPS and make sure no other app is using it.";

  const ctrl =
    "grid size-10 place-items-center rounded-full bg-black/45 text-white ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/60 active:scale-95 disabled:opacity-40";

  return (
    <div
      className={cn(
        "relative isolate overflow-hidden rounded-[1.6rem] bg-black text-white shadow-inner",
        "h-[52dvh] min-h-[260px]",
        className,
      )}
      onPointerDown={primeScanAudio}
    >
      <div id={elementId} className="barcode-camera-video absolute inset-0" />

      {/* Laser + pulse — no crop box, no shading: the whole frame is live. */}
      {engine.status === "scanning" && (
        <div className="pointer-events-none absolute inset-0 z-10">
          <div className="barcode-laser" data-state={laserState} />
          <span className="absolute start-4 top-4 h-6 w-6 rounded-ss-xl border-s-2 border-t-2 border-white/70" />
          <span className="absolute end-4 top-4 h-6 w-6 rounded-se-xl border-e-2 border-t-2 border-white/70" />
          <span className="absolute bottom-4 start-4 h-6 w-6 rounded-es-xl border-b-2 border-s-2 border-white/70" />
          <span className="absolute bottom-4 end-4 h-6 w-6 rounded-ee-xl border-b-2 border-e-2 border-white/70" />
        </div>
      )}
      {pulse && <div key={pulse.key} className="barcode-pulse z-20" data-kind={pulse.kind} />}

      {/* Top toolbar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-gradient-to-b from-black/55 to-transparent p-3">
        <div className="flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[11px] font-semibold ring-1 ring-white/15 backdrop-blur-md">
          {engine.status === "scanning" ? (
            <>
              <span className="relative flex size-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
              </span>
              {isAr ? "جاهز للمسح" : "Ready to scan"}
            </>
          ) : engine.status === "error" ? (
            <>
              <AlertTriangle className="size-3.5 text-amber-300" />
              {isAr ? "الكاميرا متوقفة" : "Camera stopped"}
            </>
          ) : (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              {isAr ? "تشغيل الكاميرا…" : "Starting camera…"}
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {engine.torchSupported && (
            <button
              type="button"
              className={cn(
                ctrl,
                engine.torchOn && "bg-amber-400/90 text-black hover:bg-amber-400",
              )}
              onClick={() => void engine.toggleTorch()}
              aria-pressed={engine.torchOn}
              aria-label={isAr ? "الفلاش" : "Torch"}
              title={isAr ? "الفلاش" : "Torch"}
            >
              {engine.torchOn ? (
                <Flashlight className="size-4" />
              ) : (
                <FlashlightOff className="size-4" />
              )}
            </button>
          )}
          {engine.cameras.length > 1 && (
            <button
              type="button"
              className={ctrl}
              onClick={engine.switchCamera}
              aria-label={isAr ? "تبديل الكاميرا" : "Switch camera"}
              title={isAr ? "تبديل الكاميرا" : "Switch camera"}
            >
              <SwitchCamera className="size-4" />
            </button>
          )}
          <button
            type="button"
            className={ctrl}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setScanSoundEnabled(next);
              if (next) {
                primeScanAudio();
                playScanFeedback("success");
              }
            }}
            aria-pressed={soundOn}
            aria-label={isAr ? "صوت المسح" : "Scan sound"}
            title={isAr ? "صوت المسح" : "Scan sound"}
          >
            {soundOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
          {toolbarEnd}
        </div>
      </div>

      {/* Loading / error states */}
      {engine.status === "loading" && (
        <div className="absolute inset-0 z-20 grid place-items-center">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15">
              <Camera className="size-6 animate-pulse" />
            </div>
            <p className="text-xs text-white/75">
              {isAr ? "اسمح بالوصول إلى الكاميرا إذا طُلب منك" : "Allow camera access if prompted"}
            </p>
          </div>
        </div>
      )}
      {engine.status === "error" && (
        <div className="absolute inset-0 z-20 grid place-items-center p-6">
          <div className="flex max-w-xs flex-col items-center gap-3 text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30">
              <AlertTriangle className="size-6" />
            </div>
            <p className="text-sm leading-6 text-white/85">{errorText}</p>
            <button
              type="button"
              onClick={engine.retry}
              className="inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-xs font-bold text-black active:scale-95"
            >
              <RefreshCw className="size-3.5" />
              {isAr ? "إعادة المحاولة" : "Try again"}
            </button>
          </div>
        </div>
      )}

      {/* Bottom: zoom + result chip */}
      <div className="absolute inset-x-0 bottom-0 z-30 space-y-2 bg-gradient-to-t from-black/60 to-transparent p-3">
        {engine.zoom && engine.status === "scanning" && (
          <label className="mx-auto flex max-w-xs items-center gap-2 rounded-full bg-black/45 px-3 py-1.5 ring-1 ring-white/15 backdrop-blur-md">
            <ZoomIn className="size-3.5 shrink-0" />
            <input
              type="range"
              min={engine.zoom.min}
              max={engine.zoom.max}
              step={engine.zoom.step}
              value={engine.zoom.value}
              onChange={(e) => void engine.applyZoom(Number(e.target.value))}
              className="h-1 w-full cursor-pointer accent-emerald-400"
              aria-label={isAr ? "التقريب" : "Zoom"}
            />
            <span className="w-9 text-end font-mono text-[10px] tabular-nums">
              {engine.zoom.value.toFixed(1)}×
            </span>
          </label>
        )}
        {showResultChip && chip ? (
          <div
            key={chip.id}
            className={cn(
              "mx-auto flex max-w-sm animate-in fade-in slide-in-from-bottom-2 items-center gap-3 rounded-2xl px-3 py-2.5 shadow-lg ring-1 backdrop-blur-md duration-200",
              chip.ok
                ? "bg-emerald-500/90 text-white ring-emerald-300/40"
                : "bg-rose-600/90 text-white ring-rose-300/40",
            )}
            role="status"
            aria-live="polite"
          >
            {chip.ok ? (
              <CheckCircle2 className="size-5 shrink-0" />
            ) : (
              <XCircle className="size-5 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">
                {chip.label ??
                  (chip.ok ? (isAr ? "تمت القراءة" : "Scanned") : isAr ? "غير موجود" : "Not found")}
              </div>
              <div className="truncate font-mono text-[11px] opacity-90" dir="ltr">
                {chip.detail ? `${chip.detail} · ` : ""}
                {chip.code}
              </div>
            </div>
          </div>
        ) : (
          engine.status === "scanning" && (
            <p className="text-center text-[11px] font-medium text-white/80">
              {isAr
                ? "وجّه الكاميرا إلى الباركود على بُعد 10–20 سم"
                : "Point the camera at the barcode from 10–20 cm"}
            </p>
          )
        )}
      </div>
    </div>
  );
}
