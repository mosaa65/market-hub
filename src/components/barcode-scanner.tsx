import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Keyboard, ScanBarcode, X, XCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  BarcodeCameraView,
  type ScanHistoryEntry,
  type ScanOutcome,
} from "@/components/barcode/barcode-camera-view";
import { normalizeScannedCode, type ScanMode } from "@/lib/barcode/symbology";
import { primeScanAudio } from "@/lib/barcode/scan-feedback";

export type { ScanOutcome } from "@/components/barcode/barcode-camera-view";

interface Props {
  open: boolean;
  onClose: () => void;
  /**
   * Receives each validated code. Return `false` (or `{ ok: false }`) when the
   * code is unknown so the scanner plays the error cue instead of the beep.
   */
  onDetected: (code: string) => ScanOutcome | Promise<ScanOutcome>;
  /** Keep scanning after a successful read (POS, stock counts…). */
  continuous?: boolean;
  /** `product` (default) reads linear retail barcodes only; `any` also reads QR. */
  mode?: ScanMode;
  title?: string;
  subtitle?: string;
}

/**
 * Camera barcode scanner dialog — immersive full-screen on phones, a focused
 * card on larger screens. The camera fills the whole surface (no crop box),
 * with a sweeping green laser, beeps and a manual-entry fallback.
 */
export function BarcodeScanner({
  open,
  onClose,
  onDetected,
  continuous = false,
  mode = "product",
  title,
  subtitle,
}: Props) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [mounted, setMounted] = useState(false);
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const [manual, setManual] = useState("");
  const [manualOpen, setManualOpen] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    primeScanAudio();
    setHistory([]);
    setManual("");
    setManualOpen(false);
    const body = document.body;
    const prev = body.style.overflow;
    body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      body.style.overflow = prev;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  const handleDetected = useCallback(
    async (code: string) => {
      const outcome = await onDetected(code);
      const ok =
        outcome === undefined || outcome === true || (typeof outcome === "object" && outcome.ok);
      if (ok && !continuous) setTimeout(onClose, 380);
      return outcome;
    },
    [continuous, onClose, onDetected],
  );

  const submitManual = async () => {
    const code = normalizeScannedCode(manual);
    if (!code) return;
    setManual("");
    const outcome = await handleDetected(code);
    const ok =
      outcome === undefined || outcome === true || (typeof outcome === "object" && outcome.ok);
    setHistory((h) =>
      [
        {
          id: Date.now(),
          code,
          ok: Boolean(ok),
          label: typeof outcome === "object" ? outcome.label : undefined,
          detail: typeof outcome === "object" ? outcome.detail : undefined,
          at: Date.now(),
        },
        ...h,
      ].slice(0, 20),
    );
  };

  if (!open || !mounted) return null;

  const closeBtn = (
    <button
      type="button"
      onClick={onClose}
      className="grid size-10 place-items-center rounded-full bg-white text-black shadow-lg transition active:scale-95"
      aria-label={isAr ? "إغلاق" : "Close"}
    >
      <X className="size-4" />
    </button>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-stretch justify-center bg-black/80 backdrop-blur-md md:items-center md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? (isAr ? "قراءة الباركود" : "Scan barcode")}
      onClick={onClose}
    >
      <div
        className="flex w-full flex-col bg-black md:max-w-xl md:overflow-hidden md:rounded-[2rem] md:border md:border-white/10 md:bg-surface md:shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="hidden items-center gap-3 px-5 pb-3 pt-5 md:flex">
          <div className="grid size-10 place-items-center rounded-2xl bg-primary/10 text-primary">
            <ScanBarcode className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-foreground">
              {title ?? (isAr ? "قراءة باركود المنتج" : "Scan product barcode")}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {subtitle ??
                (continuous
                  ? isAr
                    ? "المسح المتتابع مفعّل — تابع مسح الأصناف"
                    : "Continuous mode — keep scanning items"
                  : isAr
                    ? "يُغلق تلقائيًا بعد قراءة ناجحة"
                    : "Closes automatically after a successful read")}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-9 place-items-center rounded-full text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
            aria-label={isAr ? "إغلاق" : "Close"}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="relative flex-1 md:flex-none md:px-5">
          <BarcodeCameraView
            active={open}
            mode={mode}
            onDetected={handleDetected}
            onResult={(entry) => setHistory((h) => [entry, ...h].slice(0, 20))}
            toolbarEnd={<span className="md:hidden">{closeBtn}</span>}
            className="h-full min-h-[60dvh] rounded-none md:h-[min(62dvh,440px)] md:min-h-0 md:rounded-[1.6rem]"
          />
        </div>

        <div
          className="space-y-3 bg-black px-4 pb-4 pt-3 md:bg-transparent md:px-5 md:pb-5"
          style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
        >
          {manualOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitManual();
              }}
              className="flex items-center gap-2"
            >
              <input
                autoFocus
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                inputMode="numeric"
                dir="ltr"
                placeholder={isAr ? "اكتب رقم الباركود" : "Type the barcode number"}
                className="h-11 min-w-0 flex-1 rounded-full border border-white/15 bg-white/10 px-4 font-mono text-sm text-white placeholder:text-white/40 focus:border-emerald-400 focus:outline-none md:border-border md:bg-surface-2 md:text-foreground md:placeholder:text-muted-foreground"
              />
              <button
                type="submit"
                className="h-11 rounded-full bg-emerald-500 px-5 text-sm font-bold text-white active:scale-95"
              >
                {isAr ? "إضافة" : "Add"}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 text-sm font-semibold text-white/85 transition hover:bg-white/10 md:border-border md:text-muted-foreground md:hover:bg-surface-2"
            >
              <Keyboard className="size-4" />
              {isAr ? "إدخال الباركود يدويًا" : "Enter barcode manually"}
            </button>
          )}

          {continuous && history.length > 0 && (
            <ul className="max-h-32 space-y-1 overflow-y-auto">
              {history.map((h) => (
                <li
                  key={h.id}
                  className={cn(
                    "flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs",
                    h.ok
                      ? "bg-emerald-500/10 text-emerald-300 md:text-emerald-700 dark:md:text-emerald-300"
                      : "bg-rose-500/10 text-rose-300 md:text-rose-700 dark:md:text-rose-300",
                  )}
                >
                  {h.ok ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}
                  <span className="min-w-0 flex-1 truncate font-semibold">{h.label ?? h.code}</span>
                  <span className="font-mono opacity-80" dir="ltr">
                    {h.code}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
