import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, Sparkles, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { FormActions } from "@/components/ui/form-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { BarcodeSvg } from "@/components/barcode/barcode-svg";
import { useI18n } from "@/lib/i18n";
import {
  detectLabelFormat,
  generateInStoreEan13,
  isValidGtin,
  normalizeScannedCode,
} from "@/lib/barcode/symbology";

export interface BarcodeEditTarget {
  id: string;
  name: string;
  barcode: string | null;
}

export interface BarcodeEditDialogProps {
  target: BarcodeEditTarget | null;
  onClose: () => void;
  /** Returns the product name that already owns the code, if any. */
  findOwner: (code: string, exceptId: string) => string | null;
  onSave: (productId: string, barcode: string | null) => Promise<boolean>;
}

/**
 * Edit / assign / generate one product barcode, with live validation,
 * duplicate protection and camera capture (linear 1D codes only).
 */
export function BarcodeEditDialog({ target, onClose, findOwner, onSave }: BarcodeEditDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [value, setValue] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(target?.barcode ?? "");
    setSaving(false);
  }, [target]);

  const code = normalizeScannedCode(value);
  const owner = target && code ? findOwner(code, target.id) : null;
  const isNumeric = /^\d+$/.test(code);
  const gtinLength = isNumeric && [8, 12, 13, 14].includes(code.length);
  const checksumBad = gtinLength && !isValidGtin(code);
  const unchanged = (target?.barcode ?? "") === code;
  const format = useMemo(() => (code ? detectLabelFormat(code) : "CODE128"), [code]);

  const generate = () => {
    for (let i = 0; i < 20; i++) {
      const next = generateInStoreEan13();
      if (!findOwner(next, target?.id ?? "")) {
        setValue(next);
        return;
      }
    }
  };

  const submit = async () => {
    if (!target || owner || saving) return;
    setSaving(true);
    const ok = await onSave(target.id, code || null);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <>
      <Modal
        open={Boolean(target)}
        onClose={onClose}
        size="sm"
        eyebrow={isAr ? "باركود المنتج" : "Product barcode"}
        title={target?.name}
        footer={
          <FormActions
            sticky={false}
            start={
              target?.barcode ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  icon={<Trash2 />}
                  onClick={() => setValue("")}
                >
                  {isAr ? "إزالة" : "Remove"}
                </Button>
              ) : undefined
            }
            cancel={
              <Button variant="outline" onClick={onClose}>
                {isAr ? "إلغاء" : "Cancel"}
              </Button>
            }
            submit={
              <Button onClick={submit} loading={saving} disabled={Boolean(owner) || unchanged}>
                {isAr ? "حفظ الباركود" : "Save barcode"}
              </Button>
            }
          />
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid min-h-[112px] place-items-center rounded-2xl border border-dashed border-border bg-white p-4">
            {code ? (
              <BarcodeSvg value={code} format={format} height={56} className="max-w-full" />
            ) : (
              <span className="text-xs text-muted-foreground">
                {isAr ? "لا يوجد باركود بعد" : "No barcode yet"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Input
              autoFocus
              dir="ltr"
              inputMode="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={isAr ? "امسح أو اكتب الباركود" : "Scan or type a barcode"}
              className="h-11 flex-1 rounded-xl font-mono text-base tracking-wider"
            />
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              className="rounded-xl"
              onClick={() => setScanOpen(true)}
              aria-label={isAr ? "مسح بالكاميرا" : "Scan with camera"}
            >
              <Camera />
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              {owner ? (
                <span className="inline-flex items-center gap-1 text-destructive">
                  <AlertTriangle className="size-3.5" />
                  {isAr ? `مستخدم مسبقاً في: ${owner}` : `Already used by: ${owner}`}
                </span>
              ) : checksumBad ? (
                <span className="inline-flex items-center gap-1 text-amber-600">
                  <AlertTriangle className="size-3.5" />
                  {isAr
                    ? "رقم التحقق غير صحيح — سيُطبع كـ Code 128"
                    : "Check digit is wrong — will print as Code 128"}
                </span>
              ) : code ? (
                <span className="inline-flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 className="size-3.5" />
                  {format} · {code.length} {isAr ? "خانة" : "chars"}
                </span>
              ) : null}
            </div>
            <Button type="button" variant="ghost" size="sm" icon={<Sparkles />} onClick={generate}>
              {isAr ? "توليد EAN-13 داخلي" : "Generate in-store EAN-13"}
            </Button>
          </div>
        </form>
      </Modal>

      <BarcodeScanner
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={(scanned) => {
          setValue(scanned);
          return { ok: true, label: scanned };
        }}
      />
    </>
  );
}
