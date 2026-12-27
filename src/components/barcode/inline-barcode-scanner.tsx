import { useState } from "react";
import { Check, CheckCircle2, ScanBarcode, XCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  BarcodeCameraView,
  type ScanHistoryEntry,
  type ScanOutcome,
} from "@/components/barcode/barcode-camera-view";

export interface InlineBarcodeScannerProps {
  onClose: () => void;
  onDetected: (code: string) => ScanOutcome | Promise<ScanOutcome>;
  /** Short summary rendered next to the "done" button (e.g. cart total). */
  summary?: React.ReactNode;
  className?: string;
}

/**
 * Inline scanner for the mobile sale / purchase cart. It takes the place of
 * the payment panel while scanning, so the cart lines stay visible right above
 * and every item can be seen landing in the cart — no pop-up form.
 */
export function InlineBarcodeScanner({
  onClose,
  onDetected,
  summary,
  className,
}: InlineBarcodeScannerProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const okCount = history.filter((h) => h.ok).length;
  const missCount = history.length - okCount;

  return (
    <div
      className={cn(
        "shrink-0 space-y-2 border-t border-border/70 bg-surface/95 pt-2 animate-in fade-in slide-in-from-bottom-3 duration-200",
        className,
      )}
    >
      <div className="flex items-center gap-2 px-0.5">
        <div className="grid size-8 place-items-center rounded-full bg-emerald-500/12 text-emerald-600">
          <ScanBarcode className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-foreground">
            {isAr ? "وضع المسح المباشر" : "Live scan mode"}
          </div>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 text-emerald-600">
              <CheckCircle2 className="size-3" /> {okCount}
            </span>
            {missCount > 0 && (
              <span className="inline-flex items-center gap-1 text-destructive">
                <XCircle className="size-3" /> {missCount}
              </span>
            )}
            {summary ? <span className="truncate">· {summary}</span> : null}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-sm active:scale-95"
        >
          <Check className="size-3.5" />
          {isAr ? "تم — إلى الدفع" : "Done — to payment"}
        </button>
      </div>

      <BarcodeCameraView
        active
        onDetected={onDetected}
        onResult={(entry) => setHistory((h) => [entry, ...h].slice(0, 30))}
        className="h-[38dvh] min-h-[220px] rounded-2xl"
      />
    </div>
  );
}
