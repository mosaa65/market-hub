import * as React from "react";
import { formatPct, profitTone, PROFIT_TONE_TEXT, type ProfitFigures } from "@/lib/pricing/profit";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  FileText,
  Loader2,
  Percent,
  Plus,
  Sparkles,
  ShoppingBag,
  StickyNote,
  User,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import { AmountInput as PosAmountInput } from "@/components/commerce/amount-input";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import {
  PaymentSplitCatalogDialog,
  type PaymentSplitTender,
} from "@/components/ui/payment-method/payment-split-catalog-dialog";
import type { SplitPaymentEditorLine } from "@/components/payments/split-payment-editor";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { getPaymentMethodDefinition } from "@/lib/payments/payment-methods";
import { PartyPicker } from "@/components/commerce/party-picker";

/**
 * InvoiceSummaryPanel — لوحة القرار في المستند، مضغوطة لتسع الشاشة كاملةً.
 *
 * ════════════════════════════════════════════
 * ما تغيّر ولماذا
 * ════════════════════════════════════════════
 * النسخة السابقة كانت ثلاث بطاقات كبيرة (الجهة / السداد / الإجماليات) تحت
 * بعضها، فكانت تتجاوز ارتفاع الشاشة ويضيع زر الإصدار أسفل التمرير. الآن:
 *
 *   • **دفتر واحد** بأقسام مفصولة بخط، لا بطاقات متعددة بإطارات ثقيلة —
 *     نفس التسلسل البصري، نصف الارتفاع.
 *   • **التاريخ والمستودع** صارا سطرًا واحدًا في الترويسة (كانا في مكانين).
 *   • **المبلغ المدفوع** صار هو البطل: صف كبير يتبعه شريحتا المتبقي والباقي.
 *   • **الإجمالي** سطر بارز ملاصق للإصدار، والاثنان مثبّتان أسفل العمود فلا
 *     يغادران الشاشة أبدًا.
 *
 * الكيبورد: كل عنصر تفاعلي `data-form-nav` بترتيب DOM (الجهة ← طريقة السداد
 * ← المدفوع ← الخصم ← الملاحظة ← الإصدار). اختصارات مباشرة: Alt+1 كامل،
 * Alt+2 آجل.
 */

export interface SummaryCustomer {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  credit_limit?: number | null;
  is_system?: boolean | null;
}

export interface InvoiceSummaryPanelProps {
  isRtl: boolean;
  customers: SummaryCustomer[];
  cashCustomerId: string;
  customerId: string;
  onCustomerChange: (id: string) => void;
  /** اسم عابر على فاتورة العميل النقدي. */
  walkInName?: string;
  onWalkInNameChange?: (name: string) => void;
  paymentMethod: string;
  onPaymentMethodChange: (methodId: string) => void;
  paymentSplits: SplitPaymentEditorLine[];
  onPaymentSplitsChange: (splits: SplitPaymentEditorLine[]) => void;
  splitNavScopeRef: import("react").RefObject<HTMLElement | null>;
  settlement: PaymentSettlementSelection;
  onSettlementChange: (selection: PaymentSettlementSelection) => void;
  paid: string;
  onPaidChange: (value: string) => void;
  subtotal: number;
  discount: string;
  onDiscountChange: (value: string) => void;
  total: number;
  effectivePaid: number;
  advanceApplied?: number;
  remaining: number;
  change: number;
  remainingError: string | null;
  /** تذكير موعد سداد المتبقي — يظهر تحت المبلغ المدفوع مباشرة. */
  dueReminderSlot?: React.ReactNode;
  lineCount: number;
  totalQuantity?: number;
  onNewCustomer?: () => void;
  submitting: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  onPreviewQuotation: () => void;
  note: string;
  onNoteChange: (value: string) => void;
  /** تاريخ المستند (YYYY-MM-DD) — في ترويسة اللوحة مع المستودع. */
  date: string;
  onDateChange: (value: string) => void;
  /** اسم المستودع المكتوب في ترويسة المستند. */
  warehouseLabel: string;
  /** فتحة اختيار العملة (العملة الأجنبية للفاتورة) — تُعرض في الترويسة. */
  currencySlot?: React.ReactNode;
  /** تلميح الإجمالي بالأساسي عندما تكون عملة الفاتورة أجنبية. */
  baseEquivalentHint?: string | null;
  /** الربح المتوقع بعد الخصم — يُمرَّر للمالك والمدير فقط. */
  profitSummary?: ProfitFigures | null;
  isEditMode?: boolean;
  submitLabel?: string;
  className?: string;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

export function InvoiceSummaryPanel({
  className,
  isRtl,
  customers,
  cashCustomerId,
  customerId,
  onCustomerChange,
  walkInName,
  onWalkInNameChange,
  paymentMethod,
  onPaymentMethodChange,
  paymentSplits,
  onPaymentSplitsChange,
  splitNavScopeRef,
  settlement,
  onSettlementChange,
  paid,
  onPaidChange,
  subtotal,
  total,
  discount,
  onDiscountChange,
  effectivePaid,
  advanceApplied = 0,
  remaining,
  change,
  remainingError,
  dueReminderSlot,
  lineCount,
  totalQuantity,
  onNewCustomer,
  submitting,
  canSubmit,
  onSubmit,
  onPreviewQuotation,
  note,
  onNoteChange,
  date,
  onDateChange,
  warehouseLabel,
  currencySlot,
  baseEquivalentHint,
  profitSummary = null,
  isEditMode = false,
  submitLabel,
}: InvoiceSummaryPanelProps) {
  const selected = customers.find((c) => c.id === customerId);
  const isCash = Boolean(selected?.is_system);
  const others = React.useMemo(
    () => customers.filter((c) => c.id !== cashCustomerId),
    [customers, cashCustomerId],
  );
  const isBalanced = remaining === 0;
  const isCreditMethod =
    paymentMethod === "credit" || Boolean(getPaymentMethodDefinition(paymentMethod)?.isCreditTerm);
  const hasCreditBalance = isCreditMethod || remaining > 0;
  const discountN = Math.max(0, Number(discount) || 0);
  const [showAdditional, setShowAdditional] = React.useState(Boolean(note || discount));

  React.useEffect(() => {
    if (note.trim() || (Number(discount) || 0) > 0) {
      setShowAdditional(true);
    }
  }, [note, discount]);

  // Alt+1 = سداد كامل، Alt+2 = آجل بالكامل — اليد على الأرقام لا على الفأرة.
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "1") {
        if (isCreditMethod) return;
        event.preventDefault();
        onPaidChange(String(total));
      } else if (event.key === "2") {
        event.preventDefault();
        onPaidChange("0");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isCreditMethod, onPaidChange, total]);

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const [splitOpen, setSplitOpen] = React.useState(false);
  const splitConfirmedRef = React.useRef(false);
  const splitPaid = React.useMemo(
    () =>
      Math.round(
        paymentSplits.reduce((sum, line) => sum + Math.max(0, Number(line.amount) || 0), 0) * 100,
      ) / 100,
    [paymentSplits],
  );
  const splitMethodsCount = new Set(paymentSplits.map((line) => line.methodId)).size;

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full",
        className,
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ ترويسة: التاريخ • المستودع • عدد البنود ═══ */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
          <div className="shrink-0">
            <PosDatePicker
              value={date}
              onChange={onDateChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ الفاتورة" : "Invoice date"}
              fiscalGuard
            />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
            <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-[11px] font-semibold text-foreground">
              {warehouseLabel}
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
            {toSystemDigits(lineCount)}
          </span>
        </div>

        {/* ═══ ① الجهة (العميل) ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
                ١
              </span>
              {isRtl ? "العميل" : "Customer"}
            </span>
            {isCash && (
              <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
                {isRtl ? "عميل نقدي" : "Cash sale"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <PartyPicker
              options={customers}
              value={customerId}
              onChange={onCustomerChange}
              walkInName={walkInName}
              onWalkInNameChange={onWalkInNameChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "العميل" : "Customer"}
              emptyLabel={isRtl ? "اختر العميل…" : "Select customer…"}
              kind="customer"
              openOnFocus
              className="flex-1"
            />
            {onNewCustomer && (
              <button
                type="button"
                onClick={onNewCustomer}
                className="grid size-10 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-xs transition hover:border-primary/40 hover:bg-primary/15 active:scale-95"
                title={isRtl ? "إضافة عميل جديد" : "Add customer"}
                aria-label={isRtl ? "إضافة عميل جديد" : "Add customer"}
              >
                <Plus className="size-5" />
              </button>
            )}
          </div>
        </div>

        <Divider />

        {/* ═══ ② طريقة السداد ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <span className={stepLabel}>
            <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
              ٢
            </span>
            {isRtl ? "طريقة السداد" : "Payment method"}
          </span>
          <DynamicPaymentSelector
            context="sales"
            value={paymentMethod}
            onChange={(method) => {
              if (method !== "split") {
                onPaymentSplitsChange([]);
                onPaymentMethodChange(method);
              }
            }}
            settlement={settlement}
            onSettlementChange={onSettlementChange}
            includeCredit
            onChooseSplit={() => {
              splitConfirmedRef.current = false;
              onPaymentMethodChange("split");
              setSplitOpen(true);
            }}
            isSplitMode={paymentMethod === "split"}
            splitSummary={
              paymentMethod === "split"
                ? `${splitMethodsCount} ${isRtl ? "طرق" : "methods"}`
                : undefined
            }
          />
          {paymentMethod === "split" && (
            <p className="rounded-lg border border-primary/20 bg-primary/[0.04] px-2.5 py-1.5 text-[10px] font-semibold text-primary">
              {isRtl
                ? `الموزّع ${money(splitPaid)} · المتبقي ${money(Math.max(0, total - splitPaid))}`
                : `Allocated ${money(splitPaid)} · remaining ${money(Math.max(0, total - splitPaid))}`}
              <button
                type="button"
                onClick={() => {
                  splitConfirmedRef.current = false;
                  setSplitOpen(true);
                }}
                className="ms-2 underline underline-offset-2"
              >
                {isRtl ? "تعديل التوزيع" : "Edit split"}
              </button>
            </p>
          )}
          {currencySlot && (
            <div className="space-y-1 pt-1">
              <span className="block text-[10px] font-bold text-muted-foreground">
                {isRtl ? "عملة الدفع" : "Payment currency"}
              </span>
              {currencySlot}
            </div>
          )}
        </div>

        <Divider />

        {/* ═══ ③ المدفوع — بطل اللوحة ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
                ٣
              </span>
              {isRtl ? "المدفوع" : "Paid"}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                tabIndex={-1}
                disabled={isCreditMethod}
                onClick={() => onPaidChange(String(total))}
                title={isRtl ? "سداد كامل — Alt+1" : "Pay in full — Alt+1"}
                className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground transition hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isRtl ? "كامل" : "Full"}
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onPaidChange("0")}
                title={isRtl ? "آجل بالكامل — Alt+2" : "Full credit — Alt+2"}
                className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground transition hover:border-amber-500/40 hover:text-amber-600"
              >
                {isRtl ? "آجل" : "Credit"}
              </button>
            </div>
          </div>

          <AmountInput
            value={paid === "" ? null : Number(paid)}
            onValueChange={(v) => onPaidChange(v == null ? "" : String(v))}
            min={0}
            disabled={isCreditMethod}
            data-form-nav
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                // تخطي الحقول المخفية والقفز إلى زر الإصدار الظاهر في هذا المقاس.
                const selector = window.matchMedia("(min-width: 1024px)").matches
                  ? "[data-summary-submit]"
                  : "[data-mobile-summary-submit]";
                (
                  rootRef.current?.querySelector<HTMLElement>(selector) ??
                  document.querySelector<HTMLElement>(selector)
                )?.focus();
              }
            }}
            className="h-10 rounded-lg border-border/80 bg-surface text-base font-black text-foreground"
            containerClassName="[&_input]:h-10 [&_input]:text-base [&_input]:font-black"
            placeholder={toSystemDigits(money(total))}
          />

          {remainingError && (
            <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium leading-relaxed text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-0.5 size-3 shrink-0" />
              {remainingError}
            </p>
          )}
          {dueReminderSlot}
        </div>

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
              {isRtl ? "معلومات إضافية (الملاحظة والخصم)" : "Additional details (note, discount)"}
            </span>
            {note.trim() || (Number(discount) || 0) > 0 ? (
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
            <div className="mt-2 flex animate-in fade-in items-end gap-1.5 duration-200">
              <PosLabeledField
                label={isRtl ? "الملاحظة" : "Note"}
                icon={<StickyNote className="size-3" />}
                htmlFor="sales-invoice-note"
                className="flex-1"
              >
                <input
                  id="sales-invoice-note"
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  data-form-nav
                  placeholder={isRtl ? "ملاحظة على الفاتورة (اختياري)" : "Invoice note (optional)"}
                  className={POS_FIELD_CLASS}
                />
              </PosLabeledField>
              <PosAmountInput
                id="sales-invoice-discount"
                label={isRtl ? "الخصم" : "Discount"}
                icon={<Percent className="size-3" />}
                showLabel
                dir={isRtl ? "rtl" : "ltr"}
                value={discount}
                onValueChange={onDiscountChange}
                data-form-nav
                placeholder="0"
                className={`w-28 shrink-0 ${POS_FIELD_CLASS}`}
              />
            </div>
          )}
        </div>
      </div>

      {/*
       * ═══ بطاقة الإجمالي + الإصدار — مثبّتة أسفل العمود ═══
       *
       * بطاقة واحدة متماسكة بدل ثلاثة أسطر رقمية منفصلة:
       *   • الرقم الكبير = الصافي المستحق (مركز الثقل البصري).
       *   • تحته شريط كامل/آجل/باقٍ بنسبة مئوية — يفهم الوضع بنظرة واحدة.
       *   • ثم زر الإصدار ملاصقًا — الرقم ثم القرار، بلا بحث.
       */}
      <div className="hidden shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2 lg:block">
        <div className="mb-2">
          <PosTotalsCard
            countLabel={isRtl ? "عدد البنود" : "Line items"}
            count={lineCount}
            rows={[
              {
                label: isRtl ? "إجمالي الكميات" : "Total quantity",
                value: toSystemDigits(String(Math.round((totalQuantity ?? 0) * 1000) / 1000)),
              },
              { label: isRtl ? "المجموع الفرعي" : "Subtotal", value: money(subtotal) },
              ...(discountN > 0
                ? [{ label: isRtl ? "الخصم" : "Discount", value: `−${money(discountN)}` }]
                : []),
              ...(profitSummary && profitSummary.revenue > 0
                ? [
                    {
                      label: isRtl ? "الربح المتوقع · الهامش" : "Expected profit · margin",
                      value: `${toSystemDigits(money(profitSummary.profit))} · ${toSystemDigits(
                        formatPct(profitSummary.marginPct),
                      )}`,
                      className: cn(
                        "font-semibold",
                        PROFIT_TONE_TEXT[profitTone(profitSummary.marginPct)],
                      ),
                    },
                  ]
                : []),
            ]}
            highlightRows={[
              { label: isRtl ? "المبلغ المدفوع" : "Paid", value: money(effectivePaid) },
              ...(advanceApplied > 0
                ? [
                    {
                      label: isRtl ? "المخصوم من رصيد العميل" : "Applied customer credit",
                      value: `−${money(advanceApplied)}`,
                    },
                  ]
                : []),
              {
                label: isRtl ? "المتبقي / الآجل" : "Remaining / Credit",
                value: money(remaining),
                className: remaining > 0 ? "font-semibold text-amber-700 dark:text-amber-300" : "",
              },
              ...(change > 0
                ? [{ label: isRtl ? "الباقي للعميل" : "Change", value: money(change) }]
                : []),
            ]}
            totalLabel=""
            total=""
            showTotal={false}
          />
        </div>
        <div className="relative overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/[0.07] via-card to-card px-3 py-2.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                {isRtl ? "صافي الفاتورة الإجمالي" : "Net invoice total"}
              </span>
              <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                {toSystemDigits(money(total))}
              </span>
              <span className="block text-[9px] text-muted-foreground">
                {isRtl
                  ? `${toSystemDigits(lineCount)} بند · المجموع ${toSystemDigits(money(subtotal))}`
                  : `${lineCount} lines · ${money(subtotal)}`}
              </span>
              {baseEquivalentHint && (
                <span className="block text-[10px] font-medium text-primary/80">
                  {baseEquivalentHint}
                </span>
              )}
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold",
                remaining > 0
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : change > 0
                    ? "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
              )}
            >
              {remaining > 0
                ? isRtl
                  ? "آجل"
                  : "Credit"
                : change > 0
                  ? isRtl
                    ? "باقٍ"
                    : "Change"
                  : isRtl
                    ? "مدفوع"
                    : "Paid"}
            </span>
          </div>

          {/* شريط التوزيع: كم من الإجمالي سُدّد وكم بقي آجلًا (نسب مقروءة). */}
          {total > 0 && (
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"
              role="presentation"
            >
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                style={{ width: `${Math.min(100, Math.max(0, (effectivePaid / total) * 100))}%` }}
              />
            </div>
          )}
        </div>
        <div className="mt-2 flex gap-2" dir="ltr">
          <button
            type="button"
            onClick={onPreviewQuotation}
            disabled={!canSubmit}
            className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-foreground px-3 text-xs font-bold text-background shadow-md shadow-foreground/15 transition hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            title={isRtl ? "عرض سعر مبيعات" : "Sales price preview"}
          >
            <FileText className="size-4" />
            <span className="hidden sm:inline">{isRtl ? "عرض الأسعار" : "Price preview"}</span>
          </button>
          <button
            type="button"
            data-form-nav
            data-summary-submit
            onClick={onSubmit}
            disabled={!canSubmit || submitting}
            className={cn(
              "inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
              hasCreditBalance
                ? "bg-amber-600 text-white shadow-md shadow-amber-600/20 hover:bg-amber-700 focus-visible:ring-amber-400"
                : isBalanced
                  ? "bg-primary text-primary-foreground shadow-md shadow-primary/20 hover:opacity-95"
                  : "bg-foreground text-background shadow-md hover:opacity-95 focus-visible:ring-primary",
            )}
            dir={isRtl ? "rtl" : "ltr"}
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span className="truncate">
              {submitLabel ??
                (isEditMode
                  ? isRtl
                    ? "مراجعة وحفظ التعديل"
                    : "Review & Save Edit"
                  : isRtl
                    ? "إصدار الفاتورة"
                    : "Post invoice")}
            </span>
            <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
              Ctrl+↵
            </kbd>
          </button>
        </div>
        <p className="mt-1.5 flex items-center justify-center gap-2 text-[9px] text-muted-foreground">
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">F2</kbd>
            {isRtl ? "بحث" : "find"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Alt+1</kbd>
            {isRtl ? "كامل" : "full"}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded border border-border/70 bg-surface px-1">Alt+2</kbd>
            {isRtl ? "آجل" : "credit"}
          </span>
        </p>
      </div>
      <PaymentSplitCatalogDialog
        open={splitOpen}
        onOpenChange={(open) => {
          setSplitOpen(open);
          if (open) {
            splitConfirmedRef.current = false;
          } else {
            if (!splitConfirmedRef.current && splitMethodsCount === 0) {
              onPaymentMethodChange("cash");
            }
            splitConfirmedRef.current = false;
          }
        }}
        total={total}
        context="sales"
        initialLines={paymentSplits}
        customer={customers.find((customer) => customer.id === customerId) ?? null}
        navScopeRef={splitNavScopeRef}
        onEnterComplete={() => {
          if (splitMethodsCount === 0) onPaymentMethodChange("cash");
          setSplitOpen(false);
        }}
        disabled={submitting}
        onConfirm={(splits: PaymentSplitTender[]) => {
          splitConfirmedRef.current = true;
          const lines = splits.map((split, index) => ({
            key: `${split.payment_method_id}-${index}`,
            methodId: split.payment_method_id,
            amount: String(split.amount),
            reference: split.reference,
            cashboxId: split.cashboxId,
            bankAccountId: split.bankAccountId,
          }));
          onPaymentSplitsChange(lines);
          onPaymentMethodChange("split");
          onPaidChange(String(splitCashTenderTotal(splits)));
        }}
      />
    </div>
  );
}
