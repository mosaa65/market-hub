import * as React from "react";
import { AlertCircle, CheckCircle2, Loader2, Send, Sparkles, StickyNote } from "lucide-react";

import { cn } from "@/lib/utils";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import {
  InvoiceSettlementCard,
  settlementSubmitClass,
  type SettlementRow,
} from "@/components/commerce/invoice-settlement-card";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";

/**
 * ExpenseSummaryPanel — لوحة القرار للمصروف، بنفس هيكل لوحة فاتورة المبيعات:
 *
 *   ترويسة: التاريخ • المستودع
 *   ① مصدر الصرف (الصندوق/البنك/المحفظة) ثم عملة المصروف
 *   معلومات إضافية (الملاحظة) — مطوية
 *   ─ مثبّت أسفل العمود ─
 *   بطاقة الإجماليات الموحدة (البنود، الكميات، الصرف، المعادل بالأساسي) + الحفظ
 *
 * لا «سلة مصروف» مكررة: البنود ظاهرة في جدولها، واللوحة للقرار فقط.
 */
export interface ExpenseSummaryPanelProps {
  isRtl: boolean;
  date: string;
  onDateChange: (value: string) => void;
  warehouseSlot?: React.ReactNode;
  paymentMethod: string;
  onPaymentMethodChange: (value: string) => void;
  settlement: PaymentSettlementSelection;
  onSettlementChange: (next: PaymentSettlementSelection) => void;
  currencySlot?: React.ReactNode;
  note: string;
  onNoteChange: (value: string) => void;
  lineCount: number;
  totalQuantity?: number;
  rows: SettlementRow[];
  total: string;
  totalHints?: Array<string | null | undefined | false>;
  /** مدير/مالك: اعتماد وصرف مباشر. غيره: إرسال للاعتماد. */
  canDirect: boolean;
  paidValue: string;
  errorMessage?: string | null;
  canSubmit: boolean;
  submitting: boolean;
  onSubmitPrimary: () => void;
  onSubmitForApproval: () => void;
  onSaveDraft: () => void;
  className?: string;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

export function ExpenseSummaryPanel({
  isRtl,
  date,
  onDateChange,
  warehouseSlot,
  paymentMethod,
  onPaymentMethodChange,
  settlement,
  onSettlementChange,
  currencySlot,
  note,
  onNoteChange,
  lineCount,
  totalQuantity,
  rows,
  total,
  totalHints,
  canDirect,
  paidValue,
  errorMessage,
  canSubmit,
  submitting,
  onSubmitPrimary,
  onSubmitForApproval,
  onSaveDraft,
  className,
}: ExpenseSummaryPanelProps) {
  const [showAdditional, setShowAdditional] = React.useState(false);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full",
        className,
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ ترويسة: التاريخ • المستودع ═══ */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
          <div className="shrink-0">
            <PosDatePicker
              value={date}
              onChange={onDateChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ المصروف" : "Expense date"}
              fiscalGuard
            />
          </div>
          {warehouseSlot ? <div className="min-w-0 flex-1">{warehouseSlot}</div> : null}
        </div>

        {/* ═══ ① مصدر الصرف + العملة ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
                {isRtl ? "١" : "1"}
              </span>
              {isRtl ? "مصدر الصرف" : "Paid from"}
            </span>
            <span
              className={cn(
                "rounded-md border px-1.5 py-0.5 text-[9px] font-bold",
                canDirect
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
              )}
            >
              {canDirect
                ? isRtl
                  ? "صرف مباشر"
                  : "Direct"
                : isRtl
                  ? "يحتاج اعتماد"
                  : "Needs approval"}
            </span>
          </div>
          <div data-expense-payment>
            <DynamicPaymentSelector
              context="expenses"
              value={paymentMethod}
              onChange={onPaymentMethodChange}
              settlement={settlement}
              onSettlementChange={onSettlementChange}
              includeCredit={false}
            />
          </div>
          {!canDirect && (
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {isRtl
                ? "يُستخدم المصدر عند الصرف بعد اعتماد المصروف."
                : "Used when the expense is paid after approval."}
            </p>
          )}
          {currencySlot && (
            <div className="space-y-1 pt-1">
              <span className="block text-[10px] font-bold text-muted-foreground">
                {isRtl ? "عملة المصروف" : "Expense currency"}
              </span>
              {currencySlot}
            </div>
          )}
        </div>

        {/* ═══ معلومات إضافية ═══ */}
        <div className="border-t border-border/60 px-3 py-1.5">
          <button
            type="button"
            data-form-nav
            data-form-nav-advance
            onClick={() => setShowAdditional((visible) => !visible)}
            aria-expanded={showAdditional}
            className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="size-3 text-primary" />
              {isRtl ? "معلومات إضافية (الملاحظة)" : "Additional details (note)"}
            </span>
            {note.trim() ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                {isRtl ? "مُدخل" : "filled"}
              </span>
            ) : (
              <span className="text-[11px] text-primary">
                {showAdditional ? (isRtl ? "إخفاء ▲" : "Hide ▲") : isRtl ? "إظهار ▼" : "Show ▼"}
              </span>
            )}
          </button>
          {showAdditional && (
            <div className="mt-2 animate-in fade-in duration-200">
              <PosLabeledField
                label={isRtl ? "الملاحظة" : "Note"}
                icon={<StickyNote className="size-3" />}
                htmlFor="expense-note"
              >
                <input
                  id="expense-note"
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  data-form-nav
                  placeholder={isRtl ? "ملاحظة على المصروف (اختياري)" : "Expense note (optional)"}
                  className={POS_FIELD_CLASS}
                />
              </PosLabeledField>
            </div>
          )}
        </div>
      </div>

      {/* ═══ بطاقة الإجماليات + الحفظ — مثبّتة أسفل العمود ═══ */}
      <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static lg:bg-card">
        <InvoiceSettlementCard
          isRtl={isRtl}
          lineCount={lineCount}
          totalQuantity={totalQuantity}
          rows={rows}
          paidLabel={
            canDirect
              ? isRtl
                ? "يُصرف الآن"
                : "Paid now"
              : isRtl
                ? "يُصرف بعد الاعتماد"
                : "Paid after approval"
          }
          paidValue={paidValue}
          totalLabel={isRtl ? "إجمالي المصروف" : "Expense total"}
          total={total}
          totalHints={totalHints}
          paidRatio={canDirect ? 1 : 0}
          showProgress={false}
        />

        {errorMessage ? (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium leading-relaxed text-rose-700 animate-in fade-in-0 dark:text-rose-300">
            <AlertCircle className="mt-0.5 size-3 shrink-0" />
            {errorMessage}
          </p>
        ) : null}

        <div className="mt-2 flex gap-2" dir="ltr">
          <button
            type="button"
            onClick={onSaveDraft}
            disabled={submitting}
            title={isRtl ? "حفظ مسودة (Alt+S)" : "Save draft (Alt+S)"}
            className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-bold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <StickyNote className="size-4" />
            <span className="hidden sm:inline">{isRtl ? "مسودة" : "Draft"}</span>
          </button>
          {canDirect && (
            <button
              type="button"
              onClick={onSubmitForApproval}
              disabled={submitting}
              title={isRtl ? "إرسال للاعتماد" : "Submit for approval"}
              className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-bold text-background shadow-md shadow-foreground/15 transition hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              <Send className="size-4" />
              <span className="hidden xl:inline">{isRtl ? "للاعتماد" : "Approval"}</span>
            </button>
          )}
          <button
            type="button"
            data-form-nav
            data-expense-submit
            onClick={onSubmitPrimary}
            disabled={!canSubmit || submitting}
            className={settlementSubmitClass({ hasCredit: false, balanced: true })}
            dir={isRtl ? "rtl" : "ltr"}
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : canDirect ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <Send className="size-4" />
            )}
            <span className="truncate">
              {canDirect
                ? isRtl
                  ? "اعتماد وصرف"
                  : "Approve & pay"
                : isRtl
                  ? "إرسال للاعتماد"
                  : "Submit for approval"}
            </span>
            <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
              Ctrl+↵
            </kbd>
          </button>
        </div>
        <p className="mt-1.5 hidden items-center justify-center gap-2 text-[9px] text-muted-foreground sm:flex">
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
            {isRtl ? "بحث" : "find"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Alt+Del</kbd>
            {isRtl ? "حذف بند" : "remove"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Alt+S</kbd>
            {isRtl ? "مسودة" : "draft"}
          </span>
        </p>
      </div>
    </div>
  );
}
