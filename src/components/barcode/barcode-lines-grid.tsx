/**
 * جدول بنود الطباعة في استوديو الباركود — بنفس بنية ومظهر بنود التسوية الجردية
 * وفاتورة المبيعات (جدول أنيق على الشاشات المتوسطة فأكبر، وبطاقات مدمجة على الجوال).
 */
import {
  AlertTriangle,
  Barcode,
  Minus,
  Pencil,
  Plus,
  ScanBarcode,
  Sparkles,
  Trash2,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { isValidGtin, normalizeScannedCode } from "@/lib/barcode/symbology";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";

export interface BarcodeQueueProduct {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  sale_price: number;
}

export interface BarcodeQueueRow {
  product: BarcodeQueueProduct;
  copies: number;
}

export type BarcodeCodeStatus = "none" | "valid" | "invalid" | "custom";

export function getBarcodeStatus(code: string | null): BarcodeCodeStatus {
  if (!code) return "none";
  const c = normalizeScannedCode(code);
  if (/^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length)) {
    return isValidGtin(c) ? "valid" : "invalid";
  }
  return "custom";
}

function StatusBadge({ status, isRtl }: { status: BarcodeCodeStatus; isRtl: boolean }) {
  if (status === "valid") {
    return (
      <span className="inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:text-emerald-400">
        {isRtl ? "سليم" : "Valid"}
      </span>
    );
  }
  if (status === "invalid") {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-400">
        <AlertTriangle className="size-2.5" />
        {isRtl ? "تحقق خاطئ" : "Bad check"}
      </span>
    );
  }
  if (status === "none") {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[9px] font-bold text-rose-700 dark:text-rose-400">
        {isRtl ? "بدون باركود" : "Missing"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border/70 bg-surface-2 px-1.5 py-0.5 text-[9px] font-semibold text-muted-foreground">
      {isRtl ? "مخصص" : "Custom"}
    </span>
  );
}

function CopiesStepper({
  value,
  isRtl,
  onChange,
}: {
  value: number;
  isRtl: boolean;
  onChange: (next: number) => void;
}) {
  return (
    <div className="inline-flex h-8 items-center rounded-lg border border-border/70 bg-surface">
      <button
        type="button"
        onClick={() => onChange(value - 1)}
        aria-label={isRtl ? "إنقاص النسخ" : "Decrease copies"}
        className="grid size-8 shrink-0 cursor-pointer place-items-center text-muted-foreground transition hover:text-foreground"
      >
        <Minus className="size-3.5" />
      </button>
      <input
        dir="ltr"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "")) || 0)}
        onFocus={(e) => e.currentTarget.select()}
        aria-label={isRtl ? "عدد النسخ" : "Copies"}
        className="h-full w-11 bg-transparent text-center font-mono text-xs font-bold tabular-nums text-foreground outline-none"
      />
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        aria-label={isRtl ? "زيادة النسخ" : "Increase copies"}
        className="grid size-8 shrink-0 cursor-pointer place-items-center text-muted-foreground transition hover:text-foreground"
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

export interface BarcodeLinesGridProps {
  rows: BarcodeQueueRow[];
  isRtl: boolean;
  flashId: string | null;
  displayName: (p: BarcodeQueueProduct) => string;
  onCopiesChange: (productId: string, copies: number) => void;
  onEdit: (product: BarcodeQueueProduct) => void;
  onRemove: (productId: string) => void;
  onRequestAdd: () => void;
}

export function BarcodeLinesGrid({
  rows,
  isRtl,
  flashId,
  displayName,
  onCopiesChange,
  onEdit,
  onRemove,
  onRequestAdd,
}: BarcodeLinesGridProps) {
  if (rows.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        onRequestAdd={onRequestAdd}
        icon={ScanBarcode}
        title={isRtl ? "أضف أول منتج للطباعة" : "Add the first product to print"}
        hint={
          isRtl
            ? "ابحث عن المنتج من الحقل أعلاه، أو امسحه بالكاميرا أو القارئ — يظهر هنا فقط ما ستطبعه"
            : "Search a product above, or scan it — only products you queue appear here"
        }
        actionLabel={isRtl ? "ابحث عن منتج" : "Find a product"}
        className="min-h-[240px] [&>div]:h-full [&>div]:justify-center"
      />
    );
  }

  const totalCopies = rows.reduce((sum, r) => sum + (r.product.barcode ? r.copies : 0), 0);
  const missingCount = rows.filter((r) => !r.product.barcode).length;

  return (
    <>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div
        data-form-nav-skip
        data-line-grid=""
        className="relative hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[660px] border-collapse text-start text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">{isRtl ? "م" : "#"}</th>
                <th className="px-3 py-2.5 text-start">{isRtl ? "المنتج" : "Product"}</th>
                <th className="w-44 px-2 py-2.5 text-start">{isRtl ? "الباركود" : "Barcode"}</th>
                <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "السعر" : "Price"}</th>
                <th className="w-36 px-2 py-2.5 text-center">{isRtl ? "عدد النسخ" : "Copies"}</th>
                <th className="w-20 px-2 py-2.5 text-center" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map(({ product, copies }, index) => {
                const status = getBarcodeStatus(product.barcode);
                return (
                  <tr
                    key={product.id}
                    className={cn(
                      "group transition-colors hover:bg-muted/30",
                      flashId === product.id && "bg-emerald-500/10",
                      status === "none" && "bg-rose-500/[0.03]",
                    )}
                  >
                    <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
                      {toSystemDigits(index + 1)}
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-lg",
                            status === "none"
                              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                              : status === "invalid"
                                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "bg-primary/10 text-primary",
                          )}
                        >
                          <Barcode className="size-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="max-w-[30ch] truncate text-[13px] font-semibold text-foreground">
                            {displayName(product)}
                          </div>
                          {product.sku && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {product.sku}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2 align-middle">
                      <div className="flex flex-col items-start gap-1">
                        {product.barcode ? (
                          <span
                            dir="ltr"
                            className="font-mono text-xs font-semibold tracking-wide text-foreground"
                          >
                            {product.barcode}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onEdit(product)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-700 transition hover:bg-rose-500/15 dark:text-rose-400"
                          >
                            <Sparkles className="size-3" />
                            {isRtl ? "إنشاء باركود" : "Create barcode"}
                          </button>
                        )}
                        <StatusBadge status={status} isRtl={isRtl} />
                      </div>
                    </td>
                    <td className="px-2 py-2 text-center align-middle font-mono text-xs font-semibold tabular-nums text-foreground/85">
                      {toSystemDigits(money(Number(product.sale_price ?? 0)))}
                    </td>
                    <td className="px-2 py-2 text-center align-middle">
                      <CopiesStepper
                        value={copies}
                        isRtl={isRtl}
                        onChange={(next) => onCopiesChange(product.id, next)}
                      />
                    </td>
                    <td className="px-2 py-2 text-center align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEdit(product)}
                          title={isRtl ? "تعديل الباركود" : "Edit barcode"}
                          aria-label={isRtl ? "تعديل الباركود" : "Edit barcode"}
                          className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        >
                          {product.barcode ? (
                            <Pencil className="size-3.5" />
                          ) : (
                            <Sparkles className="size-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(product.id)}
                          title={isRtl ? "إزالة من القائمة" : "Remove line"}
                          aria-label={isRtl ? "إزالة من القائمة" : "Remove line"}
                          className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground" colSpan={2}>
                  {isRtl
                    ? `${toSystemDigits(rows.length)} منتج${missingCount ? ` · ${toSystemDigits(missingCount)} بدون باركود (يُتخطى)` : ""}`
                    : `${rows.length} product(s)${missingCount ? ` · ${missingCount} missing (skipped)` : ""}`}
                </td>
                <td className="px-2 py-2 text-center text-[11px] font-semibold text-muted-foreground">
                  {isRtl ? "الإجمالي" : "Total"}
                </td>
                <td className="px-2 py-2 text-center font-mono text-xs font-black tabular-nums text-primary">
                  {toSystemDigits(totalCopies)} {isRtl ? "ملصق" : "labels"}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* بطاقات مدمجة — الجوال */}
      <div data-line-grid="" className="space-y-2 md:hidden">
        {rows.map(({ product, copies }, index) => {
          const status = getBarcodeStatus(product.barcode);
          return (
            <div
              key={product.id}
              className={cn(
                "rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs transition-colors",
                flashId === product.id && "border-emerald-500/40 bg-emerald-500/10",
                status === "none" && "border-rose-500/30 bg-rose-500/[0.03]",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-muted font-mono text-[10px] font-bold text-muted-foreground">
                    {toSystemDigits(index + 1)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-foreground">
                      {displayName(product)}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                      <StatusBadge status={status} isRtl={isRtl} />
                      {product.barcode && (
                        <span dir="ltr" className="font-mono text-foreground/80">
                          {product.barcode}
                        </span>
                      )}
                      <span className="font-mono tabular-nums">
                        {toSystemDigits(money(Number(product.sale_price ?? 0)))}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onEdit(product)}
                    aria-label={isRtl ? "تعديل الباركود" : "Edit barcode"}
                    className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    {product.barcode ? (
                      <Pencil className="size-3.5" />
                    ) : (
                      <Sparkles className="size-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(product.id)}
                    aria-label={isRtl ? "إزالة من القائمة" : "Remove line"}
                    className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/50 pt-2">
                {!product.barcode ? (
                  <button
                    type="button"
                    onClick={() => onEdit(product)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-dashed border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-400"
                  >
                    <Sparkles className="size-3" />
                    {isRtl ? "إنشاء باركود" : "Create barcode"}
                  </button>
                ) : (
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    {isRtl ? "عدد الملصقات" : "Copies"}
                  </span>
                )}
                <CopiesStepper
                  value={copies}
                  isRtl={isRtl}
                  onChange={(next) => onCopiesChange(product.id, next)}
                />
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
