import * as React from "react";
import { useRef } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  Percent,
  FileText,
  Sparkles,
  StickyNote,
  Warehouse as WarehouseIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money as formatMoney, signedMoney } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import { AmountInput as PosAmountInput } from "@/components/commerce/amount-input";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PartyPicker } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import {
  InvoiceSettlementCard,
  settlementSubmitClass,
  type SettlementRow,
} from "@/components/commerce/invoice-settlement-card";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";

export interface SummarySupplier {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  is_system?: boolean | null;
}

export interface PurchaseSummaryPanelProps {
  isRtl: boolean;
  suppliers: SummarySupplier[];
  supplierId: string;
  onSupplierChange: (id: string) => void;
  /** اسم عابر على فاتورة المورد النقدي. */
  walkInName?: string;
  onWalkInNameChange?: (name: string) => void;
  onNewSupplier?: () => void;
  paymentMethod: string;
  onPaymentMethodChange: (methodId: string) => void;
  settlement: PaymentSettlementSelection;
  onSettlementChange: (selection: PaymentSettlementSelection) => void;
  paid: string;
  onPaidChange: (value: string) => void;
  subtotal: number;
  discount: string;
  onDiscountChange: (value: string) => void;
  total: number;
  effectivePaid: number;
  remaining: number;
  lineCount: number;
  totalQuantity?: number;
  submitting: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  onPreviewQuotation: () => void;
  note: string;
  onNoteChange: (value: string) => void;
  date: string;
  onDateChange: (value: string) => void;
  warehouseLabel: string;
  /** منتقي المستودع بجانب التاريخ (بنفس مقاسه). إن غاب يُعرض اسم المستودع نصًا. */
  warehouseSlot?: React.ReactNode;
  /** قسم سداد تكاليف الشراء (طريقة الدفع والعملة) — يُمرَّر فقط عند وجود تكاليف. */
  costsSlot?: React.ReactNode;
  /** فتحة اختيار العملة (العملة الأجنبية للفاتورة) — تُعرض في الترويسة. */
  currencySlot?: React.ReactNode;
  /** تلميح الإجمالي بالأساسي عندما تكون عملة الفاتورة أجنبية. */
  baseEquivalentHint?: string | null;
  /** عملة المستند التي تُعرض بها المبالغ (الإجمالي/المدفوع/المتبقي). الافتراضي: الأساسية. */
  documentCurrency?: string;
  /** عملة حقل المبلغ المدفوع (قد تختلف عن عملة المستند). */
  paymentCurrency?: string;
  /** قيمة «سداد كامل» بعملة الدفع. الافتراضي: الإجمالي. */
  fullPaidAmount?: number;
  /**
   * سعر صرف عملة الدفع مقابل عملة المستند (مثال «1 SAR = 140.00 YER») عندما تختلفان.
   * يُعرض سطرًا واحدًا داخل بطاقة الإجماليات تحت المدفوع.
   */
  exchangeRateLabel?: string | null;
  /** المدفوع بعملة الدفع (يُعرض في صف المدفوع عند اختلاف عملة الدفع). */
  paidInPayment?: number;
  className?: string;
  remainingError?: string | null;
  landedCostsTotal?: number;
  landedCostsCount?: number;
  onOpenLandedCosts?: () => void;
  isEditMode?: boolean;
  submitLabel?: string;
  /** يفتح نافذة توزيع الدفع على أكثر من طريقة (الدفع المجزأ). */
  onChooseSplit?: () => void;
  /** يعيد فتح التوزيع الحالي لتعديله. */
  onEditSplit?: () => void;
  splitMethodsCount?: number;
  /** المدفوع فعليًا عبر قنوات التوزيع بالعملة الأساسية. */
  splitPaidBase?: number;
  /** المتبقي (آجل) من التوزيع بالعملة الأساسية. */
  splitRemainingBase?: number;
  baseCurrency?: string;
}

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function Divider() {
  return <div className="h-px bg-border/60" aria-hidden />;
}

export function PurchaseSummaryPanel({
  className,
  isRtl,
  suppliers,
  supplierId,
  onSupplierChange,
  walkInName,
  onWalkInNameChange,
  onNewSupplier,
  paymentMethod,
  onPaymentMethodChange,
  settlement,
  onSettlementChange,
  paid,
  onPaidChange,
  subtotal,
  discount,
  onDiscountChange,
  total,
  effectivePaid,
  remaining,
  lineCount,
  totalQuantity,
  submitting,
  canSubmit,
  onSubmit,
  onPreviewQuotation,
  note,
  onNoteChange,
  date,
  onDateChange,
  warehouseLabel,
  warehouseSlot,
  costsSlot,
  currencySlot,
  baseEquivalentHint,
  documentCurrency,
  paymentCurrency,
  fullPaidAmount,
  exchangeRateLabel,
  paidInPayment,
  remainingError,
  landedCostsTotal = 0,
  isEditMode = false,
  submitLabel,
  onChooseSplit,
  onEditSplit,
  splitMethodsCount = 0,
  splitPaidBase = 0,
  splitRemainingBase = 0,
  baseCurrency,
}: PurchaseSummaryPanelProps) {
  const selected = suppliers.find((s) => s.id === supplierId);
  // كل مبالغ الملخص بعملة المستند، وحقل المدفوع بعملة الدفع — لا رمز العملة الأساسية دائمًا.
  const money = (amount: number) => formatMoney(amount, documentCurrency || undefined);
  const payMoney = (amount: number) =>
    formatMoney(amount, paymentCurrency || documentCurrency || undefined);
  const fullPaid = fullPaidAmount ?? total;
  // المورد النقدي للنظام لا يحمل رصيدًا: لا آجل معه، والفاتورة تُسدَّد بالكامل فورًا.
  const isCashSupplier = Boolean(selected?.is_system);
  const cashSupplierError =
    isCashSupplier && remaining > 0
      ? isRtl
        ? "لا يمكن الشراء بالآجل من المورد النقدي؛ سدّد كامل قيمة الفاتورة أو اختر موردًا مسجّلًا"
        : "Cash supplier purchases cannot be on credit; pay in full or pick a registered supplier"
      : null;
  const shownRemainingError = cashSupplierError ?? remainingError;
  const isBalanced = remaining === 0;
  const isCreditMethod = paymentMethod === "credit";
  const isSplitMethod = paymentMethod === "split";
  const baseMoney = (amount: number) => formatMoney(amount, baseCurrency || undefined);
  const hasCreditBalance = isCreditMethod || remaining > 0;
  const discountN = Math.max(0, Number(discount) || 0);
  const grandTotal = Math.max(0, Math.round((total + landedCostsTotal) * 100) / 100);
  const [showAdditional, setShowAdditional] = React.useState(Boolean(note || discount));

  React.useEffect(() => {
    if (note.trim() || (Number(discount) || 0) > 0) {
      setShowAdditional(true);
    }
  }, [note, discount]);

  // Alt+1 = سداد كامل، Alt+2 = آجل بالكامل
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (isSplitMethod) return;
      if (event.key === "1") {
        if (isCreditMethod) return;
        event.preventDefault();
        onPaidChange(String(fullPaid));
      } else if (event.key === "2") {
        if (isCashSupplier) return;
        event.preventDefault();
        onPaidChange("0");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isCashSupplier, isCreditMethod, isSplitMethod, onPaidChange, fullPaid]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const showExchange = Boolean(
    exchangeRateLabel && paymentCurrency && paymentCurrency !== documentCurrency && !isCreditMethod,
  );
  // صفوف تظهر عند وجود قيمة فقط؛ المجموع الفرعي لا يُكرر الصافي إلا إذا فصل بينهما خصم.
  const settlementRows: SettlementRow[] = [
    ...(discountN > 0
      ? [
          { label: isRtl ? "المجموع الفرعي" : "Subtotal", value: money(subtotal) },
          {
            label: isRtl ? "الخصم المكتسب" : "Discount",
            value: signedMoney(discountN, documentCurrency || undefined, "−"),
          },
        ]
      : []),
    ...(landedCostsTotal > 0
      ? [
          {
            label: isRtl ? "تكاليف الشراء" : "Purchase costs",
            value: signedMoney(landedCostsTotal, documentCurrency || undefined, "+"),
            tone: "amber" as const,
          },
        ]
      : []),
  ];

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full",
        className,
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
        {/* ═══ ترويسة: التاريخ • المستودع (منتقيان متجاوران بنفس المقاس) ═══ */}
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
          {warehouseSlot ? (
            <div className="min-w-0 flex-1">{warehouseSlot}</div>
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
              <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-[11px] font-semibold text-foreground">
                {warehouseLabel}
              </span>
            </div>
          )}
        </div>

        {/* ═══ ① الجهة (المورد) ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-amber-500/10 font-mono text-[9px] text-amber-600 dark:text-amber-400">
                ١
              </span>
              {isRtl ? "المورد" : "Supplier"}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <PartyPicker
              options={suppliers}
              value={supplierId}
              onChange={onSupplierChange}
              walkInName={walkInName}
              onWalkInNameChange={onWalkInNameChange}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "المورد" : "Supplier"}
              emptyLabel={isRtl ? "اختر المورد…" : "Select supplier…"}
              kind="supplier"
              openOnFocus
              className="flex-1"
            />
            {onNewSupplier && (
              <button
                type="button"
                onClick={onNewSupplier}
                className="grid size-10 shrink-0 place-items-center rounded-full border border-amber-500/25 bg-amber-500/10 text-amber-600 shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/15 active:scale-95 dark:text-amber-400"
                title={isRtl ? "إضافة مورد جديد" : "Add supplier"}
                aria-label={isRtl ? "إضافة مورد جديد" : "Add supplier"}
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
            <span className="grid size-4 place-items-center rounded-full bg-amber-500/10 font-mono text-[9px] text-amber-600 dark:text-amber-400">
              ٢
            </span>
            {isRtl ? "طريقة السداد" : "Payment method"}
          </span>
          <DynamicPaymentSelector
            context="purchases"
            value={paymentMethod}
            onChange={(method) => {
              if (method !== "split") onPaymentMethodChange(method);
            }}
            settlement={settlement}
            onSettlementChange={onSettlementChange}
            includeCredit={!isCashSupplier}
            onChooseSplit={onChooseSplit}
            isSplitMode={isSplitMethod}
            splitSummary={
              isSplitMethod
                ? `${toSystemDigits(splitMethodsCount)} ${isRtl ? "طرق" : "methods"}`
                : undefined
            }
          />
          {isSplitMethod && (
            <p className="rounded-lg border border-primary/20 bg-primary/[0.04] px-2.5 py-1.5 text-[10px] font-semibold text-primary">
              {isRtl
                ? `المدفوع ${toSystemDigits(baseMoney(splitPaidBase))} · الآجل ${toSystemDigits(baseMoney(splitRemainingBase))}`
                : `Paid ${baseMoney(splitPaidBase)} · deferred ${baseMoney(splitRemainingBase)}`}
              {onEditSplit && (
                <button
                  type="button"
                  onClick={onEditSplit}
                  className="ms-2 underline underline-offset-2"
                >
                  {isRtl ? "تعديل التوزيع" : "Edit split"}
                </button>
              )}
            </p>
          )}
          {currencySlot && (
            <div className="space-y-1 pt-1">
              <span className="block text-[10px] font-bold text-muted-foreground">
                {isRtl ? "عملات المستند والدفع" : "Invoice and payment currencies"}
              </span>
              {currencySlot}
            </div>
          )}
        </div>

        <Divider />

        {/* ═══ ③ المدفوع ═══ */}
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className={stepLabel}>
              <span className="grid size-4 place-items-center rounded-full bg-amber-500/10 font-mono text-[9px] text-amber-600 dark:text-amber-400">
                ٣
              </span>
              {isRtl ? "المبلغ المدفوع" : "Paid amount"}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                tabIndex={-1}
                disabled={isCreditMethod || isSplitMethod}
                onClick={() => onPaidChange(String(fullPaid))}
                title={isRtl ? "سداد كامل — Alt+1" : "Pay in full — Alt+1"}
                className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground transition hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isRtl ? "كامل" : "Full"}
              </button>
              {!isCashSupplier && (
                <button
                  type="button"
                  tabIndex={-1}
                  disabled={isSplitMethod}
                  onClick={() => onPaidChange("0")}
                  title={isRtl ? "آجل بالكامل — Alt+2" : "Full credit — Alt+2"}
                  className="rounded-md border border-border/70 bg-surface px-1.5 py-0.5 text-[9px] font-bold text-foreground transition hover:border-amber-500/40 hover:text-amber-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isRtl ? "آجل" : "Credit"}
                </button>
              )}
            </div>
          </div>

          <AmountInput
            value={paid === "" ? null : Number(paid)}
            onValueChange={(v) => onPaidChange(v == null ? "" : String(v))}
            min={0}
            disabled={isCreditMethod || isSplitMethod}
            data-form-nav
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                // تخطي الحقول المخفية والقفز إلى زر التسجيل الظاهر في هذا المقاس.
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
            placeholder={toSystemDigits(payMoney(fullPaid))}
          />

          {shownRemainingError && (
            <p
              role="alert"
              className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium leading-relaxed text-rose-700 dark:text-rose-300"
            >
              <AlertCircle className="mt-0.5 size-3 shrink-0" />
              {shownRemainingError}
            </p>
          )}
        </div>

        {costsSlot ? (
          <>
            <Divider />
            {costsSlot}
          </>
        ) : null}

        {/* ═══ ملاحظة ═══ */}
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
              <Sparkles className="size-3 text-amber-500" />
              {isRtl ? "معلومات إضافية (الملاحظة والخصم)" : "Additional details (note, discount)"}
            </span>
            {note.trim() || Math.max(0, Number(discount) || 0) > 0 ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                {isRtl ? "مُدخل" : "filled"}
              </span>
            ) : (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                {showAdditional ? (isRtl ? "إخفاء ▲" : "Hide ▲") : isRtl ? "إظهار ▼" : "Show ▼"}
              </span>
            )}
          </button>

          {showAdditional && (
            <div className="mt-2 flex animate-in fade-in items-end gap-1.5 duration-200">
              <PosLabeledField
                label={isRtl ? "الملاحظة" : "Note"}
                icon={<StickyNote className="size-3" />}
                htmlFor="purchase-invoice-note"
                className="flex-1"
              >
                <input
                  id="purchase-invoice-note"
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  data-form-nav
                  placeholder={isRtl ? "ملاحظة على الفاتورة (اختياري)" : "Invoice note (optional)"}
                  className={POS_FIELD_CLASS}
                />
              </PosLabeledField>
              <PosAmountInput
                id="purchase-invoice-discount"
                label={isRtl ? "الخصم المكتسب" : "Discount"}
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

      {/* ═══ بطاقة الإجمالي + التفصيل المالي + الإصدار — مثبّتة أسفل العمود ═══ */}
      <div className="hidden shrink-0 border-t border-border/70 bg-card px-3 pb-2.5 pt-2 lg:block">
        <InvoiceSettlementCard
          isRtl={isRtl}
          lineCount={lineCount}
          totalQuantity={totalQuantity}
          rows={settlementRows}
          paidLabel={isRtl ? "المبلغ المدفوع" : "Paid"}
          paidValue={showExchange ? payMoney(paidInPayment ?? 0) : money(effectivePaid)}
          exchange={
            showExchange
              ? { rate: exchangeRateLabel as string, converted: `≈ ${money(effectivePaid)}` }
              : null
          }
          afterPaidRows={
            remaining > 0
              ? [
                  {
                    label: isRtl ? "المتبقي / الآجل" : "Remaining / Credit",
                    value: money(remaining),
                    tone: "amber",
                  },
                ]
              : []
          }
          totalLabel={isRtl ? "صافي الفاتورة" : "Net total"}
          total={toSystemDigits(money(total))}
          totalHints={[
            baseEquivalentHint,
            landedCostsTotal > 0
              ? `${isRtl ? "شامل التكاليف" : "Incl. costs"} ${money(grandTotal)}`
              : null,
          ]}
          paidRatio={total > 0 ? effectivePaid / total : 0}
          showProgress={total > 0}
        />

        <div className="mt-2 flex gap-2" dir="ltr">
          <button
            type="button"
            onClick={onPreviewQuotation}
            disabled={!canSubmit}
            className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-foreground px-3 text-xs font-bold text-background shadow-md shadow-foreground/15 transition hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            title={isRtl ? "عرض أسعار شراء" : "Purchase price preview"}
            dir={isRtl ? "rtl" : "ltr"}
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
            className={settlementSubmitClass({
              hasCredit: hasCreditBalance,
              balanced: isBalanced,
            })}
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
                    ? "تسجيل فاتورة المشتريات"
                    : "Post purchase invoice")}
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
    </div>
  );
}
