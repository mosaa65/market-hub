import * as React from "react";
import { HandCoins, RefreshCw, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import {
  OWNER_DRAWING_PURPOSES,
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import {
  OwnerDrawingPurposeAvatar,
  purposeVisual,
} from "@/components/owner-drawings/owner-drawing-purpose-icon";

export type DrawingCellField = "amount" | "description";

export interface DrawingFocusRequest {
  field: DrawingCellField;
  nonce: number;
}

export interface OwnerDrawingLineGridProps {
  purpose: OwnerDrawingPurpose | null;
  amount: number | null;
  description: string;
  accountCode?: string | null;
  isRtl: boolean;
  showErrors?: boolean;
  amountError?: string;
  descriptionError?: string;
  focusRequest?: DrawingFocusRequest | null;
  onSelectPurpose: (purpose: OwnerDrawingPurpose) => void;
  onAmountChange: (value: number | null) => void;
  onDescriptionChange: (value: string) => void;
  onRemove: () => void;
  onRequestFind: () => void;
  /** Enter بعد البيان → الانتقال لمصدر الصرف في السلة. */
  onAfterDescription?: () => void;
}

/**
 * OwnerDrawingLineGrid — عرض غرض السحب المختار كبند مستند مطابق لهيكل
 * `ExpenseLinesGrid` على الشاشات الكبيرة، وبطاقة مدمجة أنيقة على الجوال.
 */
export function OwnerDrawingLineGrid({
  purpose,
  amount,
  description,
  accountCode,
  isRtl,
  showErrors,
  amountError,
  descriptionError,
  focusRequest,
  onSelectPurpose,
  onAmountChange,
  onDescriptionChange,
  onRemove,
  onRequestFind,
  onAfterDescription,
}: OwnerDrawingLineGridProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  const focusField = React.useCallback((field: DrawingCellField) => {
    requestAnimationFrame(() => {
      const container = rootRef.current;
      if (!container) return;
      const candidates = Array.from(
        container.querySelectorAll<HTMLInputElement>(`[data-drawing-cell="${field}"]`),
      );
      const visible = candidates.find((el) => el.offsetParent !== null) ?? candidates[0];
      if (!visible) return;
      visible.focus();
      visible.select?.();
    });
  }, []);

  React.useEffect(() => {
    if (focusRequest && purpose) focusField(focusRequest.field);
  }, [focusRequest, purpose, focusField]);

  const numericAmount = amount ?? 0;
  const fmtAmount = toSystemDigits(money(numericAmount));

  const handleAmountKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      focusField("description");
    }
  };

  const handleDescriptionKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) focusField("amount");
      else onAfterDescription?.();
    }
  };

  if (!purpose) {
    return (
      <div className="space-y-3">
        <DocumentLinesEmptyState
          isRtl={isRtl}
          onRequestAdd={onRequestFind}
          icon={HandCoins}
          title={isRtl ? "اختر غرض السحب" : "Select a drawing purpose"}
          hint={
            isRtl
              ? "ابحث في الحقل أعلاه أو اضغط أحد الأغراض السريعة بالأسفل"
              : "Search above or tap a quick purpose below"
          }
          actionLabel={isRtl ? "بحث عن غرض" : "Search purpose"}
          shortcut="F2"
          extra={
            <div className="mt-2 flex w-full max-w-2xl flex-wrap items-center justify-center gap-1.5">
              {OWNER_DRAWING_PURPOSES.map((p) => {
                const meta = OWNER_DRAWING_PURPOSE_META[p];
                const visual = purposeVisual(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onSelectPurpose(p)}
                    title={isRtl ? meta.hintAr : meta.hintEn}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border border-border/75 bg-surface px-2.5 text-[11px] font-bold text-foreground shadow-2xs transition-all",
                      "hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card hover:shadow-sm active:translate-y-0 active:scale-[0.98]",
                      "focus-visible:outline-none focus-visible:ring-2",
                      visual.ring,
                    )}
                  >
                    <OwnerDrawingPurposeAvatar purpose={p} className="size-5" />
                    <span>{isRtl ? meta.ar : meta.en}</span>
                  </button>
                );
              })}
            </div>
          }
        />
      </div>
    );
  }

  const meta = OWNER_DRAWING_PURPOSE_META[purpose];
  const visual = purposeVisual(purpose);
  const autoHint =
    purpose === "OTHER"
      ? isRtl
        ? "اكتب بيان السحب (إلزامي)"
        : "Enter description (required)"
      : isRtl
        ? `${meta.hintAr} (البيان اختياري)`
        : `${meta.hintEn} (description optional)`;
  const missingAmount = Boolean(showErrors && amountError);
  const missingDesc = Boolean(showErrors && descriptionError);

  return (
    <div ref={rootRef} data-form-nav-skip data-drawing-line-grid className="space-y-3">
      {/* ─── عرض سطح المكتب والأجهزة اللوحية (جدول مطابق لإنشاء المصروف) ─── */}
      <div className="hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs sm:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-start text-xs">
            <thead className="bg-muted">
              <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">م</th>
                <th className="px-3 py-2.5 text-start">
                  {isRtl ? "الغرض والبيان" : "Purpose & description"}
                </th>
                <th className="w-36 px-2 py-2.5 text-center lg:w-40">
                  {isRtl ? "المبلغ" : "Amount"}
                </th>
                <th className="w-28 px-3 py-2.5 text-end lg:w-32">
                  {isRtl ? "الإجمالي" : "Total"}
                </th>
                <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              <tr
                data-drawing-line-row
                className={cn(
                  "group transition-colors animate-in fade-in-0 slide-in-from-top-1 duration-200 hover:bg-muted/25 focus-within:bg-primary/[0.03]",
                  (missingAmount || missingDesc) && "bg-rose-500/[0.04]",
                )}
              >
                <td className="px-2 py-3 text-center align-middle font-mono text-[11px] text-muted-foreground">
                  {toSystemDigits(1)}
                </td>
                <td className="px-3 py-2.5 align-middle">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <OwnerDrawingPurposeAvatar purpose={purpose} className="mt-0.5 size-9" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-bold text-foreground">
                          {isRtl ? meta.ar : meta.en}
                        </span>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold [unicode-bidi:isolate]",
                            visual.tint,
                          )}
                        >
                          {accountCode ?? "32xx"}
                        </span>
                      </div>
                      <input
                        data-drawing-cell="description"
                        value={description}
                        onChange={(e) => onDescriptionChange(e.target.value)}
                        onKeyDown={handleDescriptionKeyDown}
                        placeholder={autoHint}
                        aria-label={isRtl ? "بيان السحب" : "Drawing description"}
                        aria-invalid={missingDesc || undefined}
                        className={cn(
                          "mt-1 h-7 w-full min-w-0 rounded-md border bg-transparent px-1.5 -mx-1.5 text-[11px] text-foreground outline-none transition placeholder:text-muted-foreground/60",
                          missingDesc
                            ? "border-rose-500/60 bg-rose-500/[0.05] ring-2 ring-rose-500/15"
                            : "border-transparent hover:border-border/60 focus:border-primary/50 focus:bg-surface",
                        )}
                      />
                    </div>
                  </div>
                </td>
                <td className="px-2 py-2.5 align-middle">
                  <AmountInput
                    data-drawing-cell="amount"
                    min={0}
                    showInWords={false}
                    placeholder="0"
                    value={amount}
                    onValueChange={onAmountChange}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={handleAmountKeyDown}
                    invalid={missingAmount}
                    className={cn(
                      "h-9 rounded-lg border-border/75 bg-surface text-center font-mono text-sm font-bold [text-align:center]",
                      missingAmount && "border-rose-500/60 ring-2 ring-rose-500/15",
                    )}
                    containerClassName="min-w-0 [&_input]:h-9 [&_input]:text-center"
                    aria-label={isRtl ? "مبلغ السحب" : "Drawing amount"}
                    aria-invalid={missingAmount || undefined}
                  />
                </td>
                <td className="px-3 py-2.5 text-end align-middle">
                  <span
                    className={cn(
                      "font-mono text-sm font-black tabular-nums [unicode-bidi:isolate]",
                      numericAmount > 0 ? "text-foreground" : "text-muted-foreground/50",
                    )}
                  >
                    {fmtAmount}
                  </span>
                </td>
                <td className="px-2 py-2.5 text-center align-middle">
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={onRemove}
                    title={isRtl ? "حذف البند (Alt+Delete)" : "Remove item (Alt+Delete)"}
                    aria-label={isRtl ? "حذف البند" : "Remove item"}
                    className="grid size-8 place-items-center rounded-lg text-muted-foreground/75 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            </tbody>
            <tfoot className="bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <span>{isRtl ? `${toSystemDigits(1)} بند` : "1 item"}</span>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={onRequestFind}
                      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-primary transition hover:border-primary/40 hover:bg-primary/[0.06]"
                    >
                      <RefreshCw className="size-2.5" />
                      {isRtl ? "تغيير الغرض" : "Change"}
                    </button>
                  </div>
                </td>
                <td />
                <td className="px-3 py-2 text-end font-mono text-sm font-black text-foreground [unicode-bidi:isolate]">
                  {fmtAmount}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* ─── عرض الجوال (بطاقة بند مدمجة بلا تمرير أفقي مزعج) ─── */}
      <div
        className={cn(
          "rounded-2xl border bg-surface p-3 shadow-xs transition-colors animate-in fade-in-0 slide-in-from-top-1 duration-200 sm:hidden",
          missingAmount || missingDesc ? "border-rose-500/50 bg-rose-500/[0.03]" : "border-border/80",
        )}
      >
        <div className="flex items-center gap-2.5">
          <OwnerDrawingPurposeAvatar purpose={purpose} className="size-9" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-bold text-foreground">
                {isRtl ? meta.ar : meta.en}
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold",
                  visual.tint,
                )}
              >
                {accountCode ?? "32xx"}
              </span>
            </div>
            <p className="truncate text-[10px] text-muted-foreground">
              {isRtl ? meta.hintAr : meta.hintEn}
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestFind}
            aria-label={isRtl ? "تغيير الغرض" : "Change purpose"}
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/70 bg-card text-muted-foreground transition hover:text-primary"
          >
            <RefreshCw className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={isRtl ? "حذف البند" : "Remove item"}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-500"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <AmountInput
            data-drawing-cell="amount"
            min={0}
            showInWords={false}
            placeholder={isRtl ? "مبلغ السحب" : "Amount"}
            value={amount}
            onValueChange={onAmountChange}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={handleAmountKeyDown}
            invalid={missingAmount}
            className={cn(
              "h-9 rounded-xl border-border/75 bg-card text-center font-mono text-sm font-bold [text-align:center]",
              missingAmount && "border-rose-500/60 ring-2 ring-rose-500/15",
            )}
            containerClassName="min-w-0 [&_input]:h-9 [&_input]:text-center"
            aria-label={isRtl ? "مبلغ السحب" : "Drawing amount"}
            aria-invalid={missingAmount || undefined}
          />
          <div className="min-w-[84px] text-end">
            <span className="block text-[9px] font-semibold text-muted-foreground">
              {isRtl ? "الإجمالي" : "Total"}
            </span>
            <span
              className={cn(
                "font-mono text-sm font-black tabular-nums [unicode-bidi:isolate]",
                numericAmount > 0 ? "text-foreground" : "text-muted-foreground/50",
              )}
            >
              {fmtAmount}
            </span>
          </div>
        </div>

        <input
          data-drawing-cell="description"
          value={description}
          onChange={(e) => onDescriptionChange(e.target.value)}
          onKeyDown={handleDescriptionKeyDown}
          placeholder={autoHint}
          aria-label={isRtl ? "بيان السحب" : "Drawing description"}
          aria-invalid={missingDesc || undefined}
          className={cn(
            "mt-2.5 h-8 w-full rounded-lg border bg-card px-2.5 text-xs text-foreground outline-none transition placeholder:text-muted-foreground/60",
            missingDesc
              ? "border-rose-500/60 ring-2 ring-rose-500/15"
              : "border-border/70 focus:border-primary/50",
          )}
        />
      </div>

      {/* ─── شريط تبديل سريع مدمج بين الأغراض ─── */}
      <div className="flex flex-wrap items-center gap-1.5 px-0.5">
        <span className="text-[10px] font-semibold text-muted-foreground">
          {isRtl ? "تبديل سريع:" : "Quick switch:"}
        </span>
        {OWNER_DRAWING_PURPOSES.map((p) => {
          const metaItem = OWNER_DRAWING_PURPOSE_META[p];
          const vis = purposeVisual(p);
          const active = p === purpose;
          return (
            <button
              key={p}
              type="button"
              tabIndex={-1}
              onClick={() => onSelectPurpose(p)}
              aria-pressed={active}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition-all active:scale-[0.97]",
                active
                  ? cn("border-transparent shadow-2xs ring-1", vis.tint, vis.ring)
                  : "border-border/60 bg-surface/60 text-muted-foreground hover:border-border hover:bg-surface hover:text-foreground",
              )}
            >
              <span className={cn("size-1.5 rounded-full", active ? vis.dot : "bg-muted-foreground/40")} />
              <span>{isRtl ? metaItem.ar : metaItem.en}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
