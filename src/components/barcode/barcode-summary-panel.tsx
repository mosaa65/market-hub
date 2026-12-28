/**
 * لوحة التصميم والطباعة الجانبية في استوديو الباركود — بنفس نمط لوحة القرار
 * في شاشات التسوية الجردية والأرصدة الافتتاحية وفاتورة المبيعات:
 * خطوات مرقّمة داخل بطاقة واحدة مع معاينة حية وزر طباعة ثابت.
 */
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Printer,
  Settings2,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { Switch } from "@/components/ui/switch";
import { BarcodeSvg } from "@/components/barcode/barcode-svg";
import { normalizeScannedCode, type LabelFormat } from "@/lib/barcode/symbology";
import {
  barHeightFor,
  LABEL_LAYOUTS,
  labelsPerPage,
  resolveLabelFormat,
  type LabelDesign,
  type LabelItem,
  type LabelLayout,
} from "@/lib/barcode/labels";

export interface BarcodeSummaryPanelProps {
  isRtl: boolean;
  design: LabelDesign;
  layout: LabelLayout;
  onDesignChange: (next: LabelDesign) => void;
  previewItems: (LabelItem | null)[];
  companyName: string;
  totalLabels: number;
  pages: number;
  missingInQueue: number;
  printing: boolean;
  onPrint: () => void;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Step({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

export function BarcodeSummaryPanel({
  isRtl,
  design,
  layout,
  onDesignChange,
  previewItems,
  companyName,
  totalLabels,
  pages,
  missingInQueue,
  printing,
  onPrint,
}: BarcodeSummaryPanelProps) {
  const [previewPage, setPreviewPage] = useState(0);
  const [showFields, setShowFields] = useState(false);

  const per = layout.kind === "roll" ? 4 : labelsPerPage(layout);
  const maxPage = Math.max(0, Math.ceil(previewItems.length / per) - 1);
  const page = Math.min(previewPage, maxPage);
  const visiblePreview = previewItems.slice(page * per, page * per + per);

  useEffect(() => {
    setPreviewPage(0);
  }, [design.layout]);

  const formats: { value: LabelFormat; label: string }[] = [
    { value: "AUTO", label: isRtl ? "تلقائي" : "Auto" },
    { value: "EAN13", label: "EAN-13" },
    { value: "EAN8", label: "EAN-8" },
    { value: "UPC", label: "UPC-A" },
    { value: "CODE128", label: "Code 128" },
    { value: "CODE39", label: "Code 39" },
  ];

  const toggle = (key: keyof LabelDesign, label: string) => (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-xs font-medium text-foreground">
      <span>{label}</span>
      <Switch
        checked={Boolean(design[key])}
        onCheckedChange={(v: boolean) => onDesignChange({ ...design, [key]: v })}
      />
    </label>
  );

  // معاينة متناسبة مع عرض اللوحة الجانبية حتى لا تنكسر أو تفيض أفقياً.
  const previewScale = layout.kind === "sheet" ? 0.36 : 1.15;

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ الترويسة */}
        <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
              <Settings2 className="size-3.5" />
            </span>
            <h2 className="text-xs font-bold text-foreground">
              {isRtl ? "إعدادات الملصق والطباعة" : "Label & print settings"}
            </h2>
          </div>
          <span className="rounded-full border border-border/70 bg-surface px-2 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
            {layout.widthMm}×{layout.heightMm}mm
          </span>
        </div>

        {/* ═══ ① مقاس الملصق */}
        <div className="space-y-2 px-3 py-2.5">
          <span className={stepLabel}>
            <Step n={isRtl ? "١" : "1"} />
            {isRtl ? "مقاس الملصق" : "Label size"}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {LABEL_LAYOUTS.map((l) => {
              const active = design.layout === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => onDesignChange({ ...design, layout: l.id })}
                  aria-pressed={active}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-xl border p-2 text-start transition",
                    active
                      ? "border-primary/60 bg-primary/8 ring-1 ring-primary/25"
                      : "border-border/70 bg-surface/60 hover:bg-muted/50",
                  )}
                >
                  <span
                    className="grid shrink-0 gap-[1.5px] rounded-[3px] border border-border bg-background p-[2px]"
                    style={{
                      gridTemplateColumns: `repeat(${Math.min(l.cols, 4)}, 3.5px)`,
                      gridAutoRows: l.kind === "roll" ? "9px" : "3px",
                    }}
                    aria-hidden
                  >
                    {Array.from({ length: Math.min(l.cols * Math.min(l.rows, 4), 16) }).map(
                      (_, i) => (
                        <span
                          key={i}
                          className={cn(
                            "rounded-[1px]",
                            active ? "bg-primary/70" : "bg-muted-foreground/30",
                          )}
                        />
                      ),
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[11px] font-bold text-foreground">
                      {isRtl ? l.labelAr : l.labelEn}
                    </span>
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      {l.widthMm}×{l.heightMm}mm
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <Divider />

        {/* ═══ ② نوع الرمز */}
        <div className="space-y-2 px-3 py-2.5">
          <span className={stepLabel}>
            <Step n={isRtl ? "٢" : "2"} />
            {isRtl ? "نوع الرمز" : "Symbology"}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {formats.map((f) => {
              const active = design.format === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => onDesignChange({ ...design, format: f.value })}
                  aria-pressed={active}
                  className={cn(
                    "h-7 cursor-pointer rounded-lg border px-2.5 text-[11px] font-semibold transition",
                    active
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        <Divider />

        {/* ═══ ③ محتوى الملصق */}
        <div className="space-y-1.5 px-3 py-2.5">
          <button
            type="button"
            onClick={() => setShowFields((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 text-start"
          >
            <span className={stepLabel}>
              <Step n={isRtl ? "٣" : "3"} />
              {isRtl ? "محتوى الملصق" : "Label fields"}
            </span>
            <span className="text-[10px] font-semibold text-primary">
              {showFields ? (isRtl ? "إخفاء" : "Hide") : isRtl ? "تعديل" : "Edit"}
            </span>
          </button>

          {showFields ? (
            <div className="divide-y divide-border/40 rounded-xl border border-border/70 bg-surface/50 px-2.5 py-0.5">
              {toggle("showName", isRtl ? "اسم المنتج" : "Product name")}
              {toggle("showPrice", isRtl ? "السعر" : "Price")}
              {toggle("showDigits", isRtl ? "أرقام الباركود" : "Barcode digits")}
              {toggle("showSku", "SKU")}
              {toggle("showCompany", isRtl ? "اسم المنشأة" : "Company name")}
              {toggle("showBorder", isRtl ? "حدود القص" : "Cut guides")}
              {layout.kind === "sheet" && (
                <label className="flex items-center justify-between gap-3 py-2 text-xs font-medium">
                  <span>{isRtl ? "تخطي مواضع مستخدمة" : "Skip used positions"}</span>
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    value={design.skipPositions}
                    onChange={(e) =>
                      onDesignChange({
                        ...design,
                        skipPositions: Math.min(
                          labelsPerPage(layout) - 1,
                          Number(e.target.value.replace(/\D/g, "")) || 0,
                        ),
                      })
                    }
                    className="h-8 w-16 rounded-lg border border-input bg-background text-center font-mono text-xs font-bold"
                  />
                </label>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {[
                design.showName && (isRtl ? "الاسم" : "Name"),
                design.showPrice && (isRtl ? "السعر" : "Price"),
                design.showDigits && (isRtl ? "الأرقام" : "Digits"),
                design.showSku && "SKU",
                design.showCompany && (isRtl ? "المنشأة" : "Company"),
                design.showBorder && (isRtl ? "حدود القص" : "Guides"),
              ]
                .filter(Boolean)
                .join(isRtl ? "، " : ", ") || (isRtl ? "الباركود فقط" : "Barcode only")}
            </p>
          )}
        </div>

        <Divider />

        {/* ═══ ④ معاينة حية */}
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className={stepLabel}>
              <Step n={isRtl ? "٤" : "4"} />
              <Eye className="size-3" />
              {isRtl ? "معاينة" : "Preview"}
            </span>
            {maxPage > 0 && (
              <div className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPreviewPage((p) => Math.max(0, p - 1))}
                  className="grid size-6 cursor-pointer place-items-center rounded-full hover:bg-muted disabled:opacity-30"
                  aria-label="prev"
                >
                  {isRtl ? (
                    <ChevronRight className="size-3.5" />
                  ) : (
                    <ChevronLeft className="size-3.5" />
                  )}
                </button>
                <span className="font-mono">
                  {toSystemDigits(page + 1)}/{toSystemDigits(maxPage + 1)}
                </span>
                <button
                  type="button"
                  disabled={page >= maxPage}
                  onClick={() => setPreviewPage((p) => p + 1)}
                  className="grid size-6 cursor-pointer place-items-center rounded-full hover:bg-muted disabled:opacity-30"
                  aria-label="next"
                >
                  {isRtl ? (
                    <ChevronLeft className="size-3.5" />
                  ) : (
                    <ChevronRight className="size-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="overflow-auto rounded-xl border border-border/70 bg-[radial-gradient(circle_at_1px_1px,hsl(var(--border))_1px,transparent_0)] [background-size:12px_12px] p-3">
            {visiblePreview.length === 0 ? (
              <div className="grid h-28 place-items-center text-center text-[11px] text-muted-foreground">
                {isRtl ? "أضف منتجاً لتظهر المعاينة هنا" : "Add a product to preview labels"}
              </div>
            ) : (
              <div
                className={cn(
                  "mx-auto grid w-max bg-white text-black shadow-md ring-1 ring-black/5",
                  layout.kind === "sheet"
                    ? "p-[3mm]"
                    : "gap-[3mm] bg-transparent p-0 shadow-none ring-0",
                )}
                style={{
                  gridTemplateColumns: `repeat(${layout.kind === "sheet" ? layout.cols : Math.min(2, visiblePreview.length)}, ${layout.widthMm}mm)`,
                  gridAutoRows: `${layout.heightMm}mm`,
                  zoom: previewScale,
                }}
                dir={isRtl ? "rtl" : "ltr"}
              >
                {visiblePreview.map((item, i) => (
                  <div
                    key={i}
                    className={cn(
                      "flex flex-col items-center justify-center gap-[0.3mm] overflow-hidden px-[1.6mm] py-[1.2mm] text-center",
                      layout.kind === "roll" &&
                        "rounded-[1.5mm] bg-white shadow ring-1 ring-black/5",
                      design.showBorder &&
                        "outline-dashed outline-[0.2mm] -outline-offset-[0.2mm] outline-gray-400",
                      !item && "bg-gray-100/70",
                    )}
                  >
                    {item && (
                      <>
                        {design.showCompany && companyName && (
                          <div className="text-[6.5pt] leading-tight text-gray-600">
                            {companyName}
                          </div>
                        )}
                        {design.showName && (
                          <div className="line-clamp-2 text-[7.5pt] font-bold leading-tight">
                            {item.name}
                          </div>
                        )}
                        <BarcodeSvg
                          value={normalizeScannedCode(item.code)}
                          format={resolveLabelFormat(
                            normalizeScannedCode(item.code),
                            design.format,
                          )}
                          height={barHeightFor(layout, design)}
                          showDigits={design.showDigits}
                          className="h-auto max-w-full"
                        />
                        {design.showSku && item.sku && (
                          <div dir="ltr" className="font-mono text-[6pt] text-gray-700">
                            {item.sku}
                          </div>
                        )}
                        {design.showPrice && item.priceText && (
                          <div className="text-[9pt] font-extrabold leading-tight">
                            {item.priceText}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ═══ تذييل القرار (ثابت أسفل اللوحة على سطح المكتب) */}
      <div className="shrink-0 space-y-2 border-t border-border/70 bg-muted/25 p-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-border/70 bg-surface px-2.5 py-1.5">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "الملصقات" : "Labels"}
            </span>
            <span className="font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(totalLabels)}
            </span>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface px-2.5 py-1.5">
            <span className="block text-[10px] text-muted-foreground">
              {layout.kind === "roll" ? (isRtl ? "ملصق لفة" : "Roll") : isRtl ? "الصفحات" : "Pages"}
            </span>
            <span className="font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(pages)}
            </span>
          </div>
        </div>

        {missingInQueue > 0 && (
          <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>
              {isRtl
                ? `${toSystemDigits(missingInQueue)} منتج بلا باركود ولن يُطبع`
                : `${missingInQueue} item(s) have no barcode and will be skipped`}
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={onPrint}
          disabled={!totalLabels || printing}
          className="hidden h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:bg-primary/95 active:scale-[0.99] disabled:opacity-45 lg:inline-flex"
        >
          {printing ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
          <span>
            {isRtl
              ? `طباعة${totalLabels > 0 ? ` (${toSystemDigits(totalLabels)})` : ""}`
              : `Print${totalLabels > 0 ? ` (${totalLabels})` : ""}`}
          </span>
        </button>
      </div>
    </div>
  );
}
