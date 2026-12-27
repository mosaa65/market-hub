/**
 * أجور الطحن والتجهيز والدفع — على عملية الطحن نفسها.
 *
 * نُقلت من شاشة استلام الحبوب إلى شاشة طحن الحبوب: تُحتسب الأجور على الكمية
 * المطحونة فعلياً (بالكيس أو بالكيلوغرام كما في صنف الخدمة) بعد خصم ما دُفعت
 * أجوره مسبقاً عند الاستلام (السندات القديمة)، ولا يُسمح بالطحن بأجور صفرية.
 *
 * - `useMillingFeeCheckout`: الحالة والحسابات وشكل طلب الخادم.
 * - `MillingFeeLine`: بند الأجور في السلة (كمية × أجر).
 * - `MillingFeePaymentRow`: صف الدفع المثبت أسفل السلة (طريقة الدفع + المدفوع).
 * - `MillingFeeSplitDialog`: نافذة الدفع المجزأ (نفس مكوّن شاشة الاستلام).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ReceiptText, Wallet } from "lucide-react";
import { AmountInput } from "@/components/ui/amount-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PaymentSplitCatalogDialog, type PaymentSplitTender } from "@/components/ui/payment-method";
import { usePaymentPanel, type PaymentCustomer } from "@/components/payments/payment-panel";
import { DueReminderControl } from "@/components/payment-reminders/due-reminder-control";
import type { DueReminderDraft } from "@/lib/payment-reminders/schedule";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { getPaymentMethodDefinition, toLegacyPaymentValue } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import {
  fetchMillingFeePrepaidBalances,
  fetchServiceItem,
  type MillingOperationFeeInput,
} from "@/lib/milling/custody";
import { fmtNum } from "@/components/milling/milling-ui";
import {
  BASKET_INPUT_CLASS,
  BasketTimes,
  BasketValueCell,
  MillingBasketLine,
} from "@/components/milling/milling-basket-line";
import { cn } from "@/lib/utils";

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export interface MillingFeeCheckoutArgs {
  /** false: لا أجور على الطحن (مرحلة الأجور = الاستلام، أو تعديل عملية). */
  enabled: boolean;
  customerId: string;
  warehouseId: string;
  grains: Array<{ itemId: string; bags: string | number; kg: string | number }>;
  customers: PaymentCustomer[];
  /** إجمالي مواد التعبئة المفوترة كبنود بضاعة في الفاتورة نفسها. */
  packagingTotal?: number;
  /** قيمة أكياس العميل المستلمة — تسوية عينية تُخصم قبل الدفع. */
  inKindCredit?: number;
}

export function useMillingFeeCheckout({
  enabled,
  customerId,
  warehouseId,
  grains,
  customers,
  packagingTotal: packagingTotalRaw = 0,
  inKindCredit: inKindCreditRaw = 0,
}: MillingFeeCheckoutArgs) {
  const serviceItem = useQuery({
    queryKey: ["milling", "service-item"],
    queryFn: fetchServiceItem,
    enabled,
  });

  const prepaid = useQuery({
    queryKey: ["milling", "fee-prepaid", customerId, warehouseId],
    queryFn: () => fetchMillingFeePrepaidBalances(customerId, warehouseId),
    enabled: enabled && Boolean(customerId && warehouseId),
  });

  const serviceBasis = useMemo(() => {
    const shortName = serviceItem.data?.base_unit?.short_name ?? "";
    const unitName = `${serviceItem.data?.base_unit?.name_ar ?? ""} ${serviceItem.data?.base_unit?.name ?? ""}`;
    const bagUnit = /bag|sack|كيس|جوال/i.test(`${shortName} ${unitName}`);
    const kgUnit = /\bkg\b|كجم|كغ|كيلو|kilogram/i.test(`${shortName} ${unitName}`);
    return bagUnit || !kgUnit ? ("PER_BAG" as const) : ("PER_KG" as const);
  }, [serviceItem.data]);

  const [basisOverride, setBasisOverride] = useState<"PER_BAG" | "PER_KG" | null>(null);
  const billingBasis = basisOverride ?? serviceBasis;
  const unitLabel = billingBasis === "PER_BAG" ? "كيس" : "كجم";

  const [feePerUnit, setFeePerUnit] = useState("");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [paid, setPaid] = useState("");
  const [paidAuto, setPaidAuto] = useState(true);
  const [splitPayments, setSplitPayments] = useState<PaymentSplitTender[]>([]);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const splitConfirmedRef = useRef(false);
  const [dueReminder, setDueReminder] = useState<DueReminderDraft | null>(null);

  // السعر الافتراضي = سعر بيع صنف الخدمة لكل وحدة فوترة.
  useEffect(() => {
    if (!feePerUnit && serviceItem.data) {
      const rate = Number(serviceItem.data.sale_price || 0);
      if (rate > 0) setFeePerUnit(String(rate));
    }
  }, [serviceItem.data, feePerUnit]);

  // الكمية المطحونة والمدفوع مسبقاً منها — نفس قاعدة الخادم (لكل صنف: الأقل من الرصيد والمطحون).
  const { milledQty, prepaidApplied } = useMemo(() => {
    const byItem = new Map<string, { bags: number; kg: number }>();
    for (const g of grains) {
      if (!g.itemId) continue;
      const cur = byItem.get(g.itemId) ?? { bags: 0, kg: 0 };
      cur.bags += Number(g.bags) || 0;
      cur.kg += Number(g.kg) || 0;
      byItem.set(g.itemId, cur);
    }
    let milled = 0;
    let applied = 0;
    for (const [itemId, q] of byItem) {
      const p = prepaid.data?.[itemId] ?? { bags: 0, kg: 0 };
      if (billingBasis === "PER_BAG") {
        milled += q.bags;
        applied += Math.min(Math.max(0, p.bags), q.bags);
      } else {
        milled += q.kg;
        applied += Math.min(Math.max(0, p.kg), q.kg);
      }
    }
    return { milledQty: round3(milled), prepaidApplied: round3(applied) };
  }, [grains, prepaid.data, billingBasis]);

  const billableQty = round3(Math.max(0, milledQty - prepaidApplied));
  const rate = Number(feePerUnit) || 0;
  /** أجور الخدمة وحدها (يُطبَّق عليها الخصم). */
  const subtotal = round2(billableQty * rate);
  const packagingTotal = enabled ? round2(Math.max(0, packagingTotalRaw)) : 0;
  const inKindCredit = enabled ? round2(Math.max(0, inKindCreditRaw)) : 0;
  const invoiceGross = round2(subtotal + packagingTotal);
  const currentDiscount = Number(discount) || 0;
  const discountInvalid = currentDiscount > 0 && currentDiscount >= subtotal;
  /** صافي الفاتورة (أجور + مواد تعبئة − خصم). */
  const grandTotal = Math.max(0, round2(invoiceGross - currentDiscount));
  const inKindExceeds = inKindCredit > grandTotal + 0.004;
  /** المستحق نقداً/آجلاً بعد خصم أكياس العميل. */
  const cashDue = Math.max(0, round2(grandTotal - inKindCredit));
  const needsFee = enabled && (billableQty > 0 || packagingTotal > 0 || inKindCredit > 0);

  const payment = usePaymentPanel({
    total: cashDue,
    state: { method: paymentMethod, paidRaw: paid, customerId },
    customers,
  });
  const splitPayment = usePaymentPanel({
    total: cashDue,
    state: { method: "split", paidRaw: String(splitCashTenderTotal(splitPayments)), customerId },
    customers,
    splitLines: splitPayments.map((line) => ({
      methodId: line.payment_method_id,
      legacyValue: line.method,
      amount: line.amount,
    })),
  });
  const activePayment = paymentMethod === "split" ? splitPayment : payment;
  const isCredit = payment.isCredit;
  const currentPaid = activePayment.paid;
  const advanceApplied = activePayment.advanceApplied;
  const cashPaid = Math.max(0, round2(currentPaid - advanceApplied));
  const remainingDue = activePayment.remaining;
  const isOverpaid = !isCredit && currentPaid > cashDue;

  useEffect(() => {
    if (isCredit) return;
    if (paidAuto) setPaid(cashDue > 0 ? String(cashDue) : "");
  }, [cashDue, isCredit, paidAuto]);

  let blockingReason: string | null = null;
  if (needsFee) {
    if (serviceItem.isLoading) blockingReason = "جارٍ تحميل خدمة أجور الطحن…";
    else if (!serviceItem.data?.id) blockingReason = "لم يُعثر على صنف خدمة أجور الطحن.";
    else if (billableQty > 0 && !(rate > 0))
      blockingReason = "لا يُسمح بالطحن بأجور صفرية — أدخل الأجر لكل وحدة.";
    else if (billableQty > 0 && discountInvalid)
      blockingReason = "يجب أن يبقى صافي الأجور أكبر من صفر بعد الخصم.";
    else if (billableQty <= 0 && packagingTotal <= 0 && inKindCredit > 0)
      blockingReason = "لا توجد فاتورة يُخصم منها ثمن أكياس العميل — أضف مواد تعبئة مفوترة.";
    else if (inKindExceeds)
      blockingReason = "قيمة أكياس العميل تتجاوز صافي الفاتورة — خفّض العدد أو قيمة الكيس.";
    else if (!activePayment.isPayable)
      blockingReason = activePayment.blockingReason ?? "بيانات الدفع غير صالحة.";
  } else if (enabled && prepaid.isLoading && customerId && warehouseId) {
    blockingReason = "جارٍ التحقق من الأجور المدفوعة مسبقاً…";
  }

  function buildFeeInput(): MillingOperationFeeInput | null {
    if (!needsFee || !serviceItem.data?.id) return null;
    return {
      serviceItemId: serviceItem.data.id,
      billingBasis,
      feePerUnit: rate,
      discount: billableQty > 0 ? currentDiscount : 0,
      paymentMethod: toLegacyPaymentValue(paymentMethod),
      cashboxId: settlement.cashboxId ?? null,
      bankAccountId: settlement.bankAccountId ?? null,
      paymentMethodId: paymentMethod === "split" ? null : (settlement.paymentMethodId ?? null),
      paymentReference: settlement.reference ?? null,
      paid: cashPaid,
      paymentSplits: paymentMethod === "split" ? splitPayments : null,
    };
  }

  function reset() {
    setDiscount("");
    setPaid("");
    setPaidAuto(true);
    setSplitPayments([]);
    setSplitEditorOpen(false);
    setPaymentMethod("cash");
    setDueReminder(null);
  }

  function payFull() {
    setPaid(String(cashDue));
    setPaidAuto(true);
    if (getPaymentMethodDefinition(paymentMethod)?.isCreditTerm || paymentMethod === "credit")
      setPaymentMethod("cash");
  }

  function setFullCredit() {
    setPaymentMethod("credit");
    setPaid("");
    setPaidAuto(true);
  }

  return {
    enabled,
    needsFee,
    serviceItem: serviceItem.data ?? null,
    billingBasis,
    setBasisOverride,
    unitLabel,
    feePerUnit,
    setFeePerUnit,
    discount,
    setDiscount,
    paymentMethod,
    setPaymentMethod,
    settlement,
    setSettlement,
    paid,
    setPaid,
    setPaidAuto,
    splitPayments,
    setSplitPayments,
    splitEditorOpen,
    setSplitEditorOpen,
    splitConfirmedRef,
    dueReminder,
    setDueReminder,
    milledQty,
    prepaidApplied,
    billableQty,
    subtotal,
    packagingTotal,
    inKindCredit,
    invoiceGross,
    cashDue,
    currentDiscount,
    discountInvalid,
    grandTotal,
    isCredit,
    currentPaid,
    cashPaid,
    advanceApplied,
    remainingDue,
    change: payment.change,
    isOverpaid,
    isValid: blockingReason == null,
    blockingReason,
    buildFeeInput,
    reset,
    payFull,
    setFullCredit,
  };
}

export type MillingFeeCheckout = ReturnType<typeof useMillingFeeCheckout>;

/** صفوف بطاقة الإجماليات في أسفل السلة — بيانات فاتورة الأجور فقط. */
export function millingFeeTotalsRows(c: MillingFeeCheckout, currency: string) {
  const rows = [
    ...(c.packagingTotal > 0
      ? [
          { label: "أجور خدمة الطحن", value: `${fmtNum(c.subtotal)} ${currency}` },
          {
            label: "مواد التعبئة المفوترة",
            value: `${fmtNum(c.packagingTotal)} ${currency}`,
            className: "text-violet-600 dark:text-violet-400 font-semibold",
          },
        ]
      : []),
    ...(c.currentDiscount > 0 || c.inKindCredit > 0
      ? [{ label: "الإجمالي قبل الخصم", value: `${fmtNum(c.invoiceGross)} ${currency}` }]
      : []),
    ...(c.currentDiscount > 0
      ? [
          {
            label: "الخصم الممنوح",
            value: `− ${fmtNum(c.currentDiscount)} ${currency}`,
            className: "text-rose-600 dark:text-rose-400 font-semibold",
          },
        ]
      : []),
    ...(c.inKindCredit > 0
      ? [
          {
            label: "خصم أكياس العميل",
            value: `− ${fmtNum(c.inKindCredit)} ${currency}`,
            className: "text-sky-600 dark:text-sky-400 font-semibold",
          },
        ]
      : []),
    ...(c.cashPaid > 0
      ? [
          {
            label: "المدفوع",
            value: `${fmtNum(c.cashPaid)} ${currency}`,
            className: "text-emerald-600 dark:text-emerald-400 font-semibold",
          },
        ]
      : []),
    ...(c.advanceApplied > 0
      ? [
          {
            label: "المخصوم من رصيد العميل الدائن",
            value: `${fmtNum(c.advanceApplied)} ${currency}`,
            className: "text-sky-600 dark:text-sky-400 font-semibold",
          },
        ]
      : []),
    ...(c.remainingDue > 0
      ? [
          {
            label: "المتبقي آجلاً",
            value: `${fmtNum(c.remainingDue)} ${currency}`,
            className: "text-amber-600 dark:text-amber-400 font-bold",
          },
        ]
      : c.change > 0
        ? [
            {
              label: "الباقي للعميل",
              value: `${fmtNum(c.change)} ${currency}`,
              className: "text-sky-600 dark:text-sky-400 font-semibold",
            },
          ]
        : []),
  ];
  return rows;
}

type TotalsRow = { label: string; value: string; className?: string };

/**
 * بطاقة إجماليات السلة — بسيطة افتراضياً وتتكيّف مع المعلومات:
 *  - دائماً: الصافي المستحق، ومعه المدفوع/المتبقي/الباقي حين توجد.
 *  - التفاصيل (الأجور، التعبئة، الخصم، أكياس العميل…) تظهر تلقائياً حين تكون
 *    قليلة، وتُطوى خلف «التفاصيل» حين تكثر حتى لا تطول السلة.
 */
export function MillingTotalsCard({
  basics,
  details,
  totalLabel,
  total,
  autoExpandUpTo = 2,
  footnote,
}: {
  basics: TotalsRow[];
  details: TotalsRow[];
  totalLabel: string;
  total: string;
  /** عدد صفوف التفاصيل التي تُعرض دون طيّ. */
  autoExpandUpTo?: number;
  footnote?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const collapsible = details.length > autoExpandUpTo;
  const showDetails = details.length > 0 && (!collapsible || open);
  const row = (r: TotalsRow, i: number, strong?: boolean) => (
    <div
      key={`${r.label}-${i}`}
      className={cn(
        "flex items-center justify-between gap-3 py-[3px] text-[11px]",
        strong && "font-semibold",
        r.className,
      )}
    >
      <span className="min-w-0 truncate text-muted-foreground">{r.label}</span>
      <span className="shrink-0 font-mono tabular-nums [unicode-bidi:isolate]">{r.value}</span>
    </div>
  );
  return (
    <section className="rounded-xl border border-primary/20 bg-primary/[0.055] px-2.5 py-1.5 text-card-foreground dark:border-primary/30 dark:bg-primary/[0.12]">
      {showDetails && (
        <div className="border-b border-dashed border-primary/20 pb-1 animate-in fade-in duration-150">
          {details.map((r, i) => row(r, i))}
        </div>
      )}
      {basics.length > 0 && (
        <div className={cn(showDetails && "pt-1")}>{basics.map((r, i) => row(r, i, true))}</div>
      )}
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          (showDetails || basics.length > 0) && "mt-1 border-t border-primary/15 pt-1.5",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-bold">{totalLabel}</span>
          {collapsible && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-px text-[9.5px] font-bold text-primary transition hover:bg-primary/15"
            >
              {open ? "إخفاء" : `التفاصيل (${details.length})`}
              <ChevronDown className={cn("size-2.5 transition-transform", open && "rotate-180")} />
            </button>
          )}
        </span>
        <span className="shrink-0 font-mono text-[15px] font-black text-primary tabular-nums [unicode-bidi:isolate]">
          {total}
        </span>
      </div>
      {footnote}
    </section>
  );
}

/** صفوف بطاقة الإجماليات مقسّمة: أساسيات تظهر دائماً وتفاصيل قابلة للطيّ. */
export function millingFeeTotalsParts(c: MillingFeeCheckout, currency: string) {
  const all = millingFeeTotalsRows(c, currency);
  const basicLabels = new Set([
    "المدفوع",
    "المخصوم من رصيد العميل الدائن",
    "المتبقي آجلاً",
    "الباقي للعميل",
  ]);
  return {
    basics: all.filter((r) => basicLabels.has(r.label)),
    details: all.filter((r) => !basicLabels.has(r.label)),
  };
}

/**
 * بند «أجور الطحن» في السلة — بنفس هيكل بند سلة نقطة البيع:
 * الاسم وإجمالي الأجور، ثم أساس الاحتساب (كيس/كجم) والكمية × الأجر.
 */
export function MillingFeeLine({
  checkout: c,
  disabled,
}: {
  checkout: MillingFeeCheckout;
  disabled?: boolean;
}) {
  if (!c.enabled) return null;
  const fullyPrepaid = c.milledQty > 0 && c.billableQty === 0;
  const rateMissing = c.billableQty > 0 && !(Number(c.feePerUnit) > 0);
  return (
    <MillingBasketLine
      tone="primary"
      icon={<ReceiptText />}
      badge="خدمة"
      title={c.serviceItem?.name_ar || c.serviceItem?.name || "أجور الطحن والتجهيز"}
      total={fmtNum(c.subtotal)}
      totalCaption="إجمالي الأجور على العميل"
      invalid={rateMissing}
      meta={
        <>
          <span
            role="radiogroup"
            aria-label="أساس احتساب الأجور"
            className="inline-flex shrink-0 items-center rounded-full bg-muted/60 p-px text-[9px] font-bold"
          >
            {(["PER_BAG", "PER_KG"] as const).map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={c.billingBasis === b}
                disabled={disabled}
                onClick={() => c.setBasisOverride(b)}
                className={cn(
                  "cursor-pointer rounded-full px-1.5 leading-4 transition",
                  c.billingBasis === b
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {b === "PER_BAG" ? "بالكيس" : "بالكجم"}
              </button>
            ))}
          </span>
          <span className="min-w-0 truncate">
            {fullyPrepaid
              ? "مدفوعة مسبقاً عند الاستلام"
              : c.prepaidApplied > 0
                ? `مدفوع مسبقاً ${fmtNum(c.prepaidApplied)}`
                : null}
          </span>
        </>
      }
      controls={
        <>
          <BasketValueCell title={`الكمية المفوترة (${c.unitLabel})`}>
            {fmtNum(c.billableQty)}
            <span className="font-sans text-[9px] font-medium text-muted-foreground">
              {c.unitLabel}
            </span>
          </BasketValueCell>
          <BasketTimes />
          <AmountInput
            id="milling-fee-per-unit"
            min={0}
            showInWords={false}
            currencySymbol=""
            data-form-nav
            placeholder="الأجر"
            aria-label={`أجر الطحن لكل ${c.unitLabel}`}
            disabled={disabled}
            value={c.feePerUnit === "" ? null : Number(c.feePerUnit)}
            onValueChange={(v) => c.setFeePerUnit(v == null ? "" : String(v))}
            containerClassName="w-[5.5rem] shrink-0"
            className={cn(
              BASKET_INPUT_CLASS,
              "w-full",
              rateMissing && "border-rose-500 text-rose-600",
            )}
          />
        </>
      }
    />
  );
}

/**
 * صف الدفع المثبت أسفل السلة — نفس صف نقطة البيع: طريقة الدفع يميناً
 * والمبلغ المدفوع يساراً، مع اختصاري «سداد كامل» و«آجل» وتذكير الاستحقاق.
 */
export function MillingFeePaymentRow({
  checkout: c,
  disabled,
  customerName,
  customerEligibleForCredit,
}: {
  checkout: MillingFeeCheckout;
  disabled?: boolean;
  customerName?: string;
  customerEligibleForCredit: boolean;
}) {
  // يبقى صف الدفع ظاهراً دائماً (مثل سلة المبيعات) حتى قبل إدخال الكميات —
  // كان يختفي كلياً حين لا توجد كمية مفوترة بعد، فتختفي معه طريقة الدفع والآجل.
  if (!c.enabled) return null;
  return (
    <div className="space-y-1.5">
      <div className="grid min-w-0 grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-1.5">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex items-center justify-between gap-1 text-[10px] font-semibold leading-none text-muted-foreground sm:text-[11px]">
            <span className="truncate">طريقة الدفع</span>
            <span className="flex shrink-0 items-center gap-1 text-[10px]">
              <button
                type="button"
                tabIndex={-1}
                onClick={c.payFull}
                className="cursor-pointer font-bold text-emerald-600 hover:underline dark:text-emerald-400"
              >
                سداد كامل
              </button>
              <span aria-hidden>·</span>
              <button
                type="button"
                tabIndex={-1}
                onClick={c.setFullCredit}
                className="cursor-pointer font-bold text-purple-600 hover:underline dark:text-purple-400"
              >
                آجل
              </button>
            </span>
          </span>
          <DynamicPaymentSelector
            context="sales"
            value={c.paymentMethod}
            settlement={c.settlement}
            onSettlementChange={c.setSettlement}
            compact
            includeCredit
            hideTriggerAccountCode
            onChange={(method) => {
              c.setPaymentMethod(method);
              if (method !== "split") {
                c.setSplitPayments([]);
                c.setSplitEditorOpen(false);
              }
              if (getPaymentMethodDefinition(method)?.isCreditTerm) c.setPaid("");
            }}
            disabled={disabled}
            className="min-w-0"
            settlementClassName="w-[calc(176.9%+0.375rem)]"
            onChooseSplit={() => {
              c.splitConfirmedRef.current = false;
              c.setPaymentMethod("split");
              c.setSplitEditorOpen(true);
            }}
            isSplitMode={c.paymentMethod === "split"}
            splitSummary={
              c.paymentMethod === "split"
                ? `${c.splitPayments.length} ${c.splitPayments.length === 1 ? "طريقة" : "طرق"}`
                : undefined
            }
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label
            htmlFor="milling-fee-paid"
            className="flex items-center gap-1 truncate text-[10px] font-semibold leading-none text-primary/90 sm:text-[11px]"
          >
            <Wallet className="size-3 shrink-0 opacity-80" />
            المبلغ المدفوع
          </label>
          <AmountInput
            id="milling-fee-paid"
            value={c.isCredit ? null : c.paid === "" ? null : Number(c.paid)}
            onValueChange={(v) => {
              c.setPaidAuto(false);
              c.setPaid(v == null ? "" : String(v));
            }}
            min={0}
            showInWords={false}
            currencySymbol=""
            disabled={c.isCredit || disabled || c.paymentMethod === "split"}
            data-form-nav
            placeholder={c.isCredit ? "0 (آجل)" : "المدفوع"}
            className={cn(
              "h-9 min-w-0 rounded-xl border-primary/25 bg-primary/[0.04] text-xs font-semibold text-primary",
              c.isCredit && "cursor-not-allowed opacity-60",
              c.isOverpaid && "border-destructive text-destructive",
            )}
          />
        </div>
      </div>
      <DueReminderControl
        value={c.dueReminder}
        onChange={c.setDueReminder}
        remaining={c.remainingDue}
        eligible={customerEligibleForCredit && c.isValid}
        customerName={customerName}
        documentLabel="أجور الطحن"
        disabled={disabled}
      />
    </div>
  );
}

export function MillingFeeSplitDialog({
  checkout: c,
  customer,
  disabled,
}: {
  checkout: MillingFeeCheckout;
  customer: PaymentCustomer | null;
  disabled?: boolean;
}) {
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const navRef = useRef<HTMLDivElement | null>(null);
  const initialLines = useMemo(
    () =>
      c.splitPayments.map((split, index) => ({
        key: `${split.payment_method_id}-${index}`,
        methodId: split.payment_method_id,
        amount: String(split.amount),
        reference: split.reference,
        cashboxId: split.cashboxId ?? undefined,
        bankAccountId: split.bankAccountId ?? undefined,
        autoAmount: split.autoAmount,
      })),
    [c.splitPayments],
  );
  if (!c.enabled) return null;
  return (
    <div ref={navRef}>
      <PaymentSplitCatalogDialog
        open={c.splitEditorOpen}
        onOpenChange={(open) => {
          c.setSplitEditorOpen(open);
          if (open) {
            c.splitConfirmedRef.current = false;
          } else {
            if (!c.splitConfirmedRef.current && c.splitPayments.length === 0) {
              c.setPaymentMethod("cash");
            }
            c.splitConfirmedRef.current = false;
          }
        }}
        // قنوات الدفع تغطي الصافي النقدي فقط: أكياس العميل خُصمت من الإجمالي قبلها.
        total={c.cashDue}
        context="sales"
        initialLines={initialLines}
        customer={customer}
        navScopeRef={navRef}
        onEnterComplete={() => {
          if (c.splitPayments.length === 0) c.setPaymentMethod("cash");
          c.setSplitEditorOpen(false);
        }}
        disabled={disabled}
        accountOptions={{
          cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
          banks: companyBanks.map((account) => ({ id: account.id, label: account.name_ar })),
          wallets: companyWallets.map((account) => ({ id: account.id, label: account.name_ar })),
        }}
        defaultCashboxId={defaultCashbox?.id}
        defaultBankAccountId={defaultBank?.id}
        defaultWalletAccountId={defaultWallet?.id}
        onConfirm={(splits) => {
          c.splitConfirmedRef.current = true;
          c.setSplitPayments(splits);
          c.setPaymentMethod(splits.length > 0 ? "split" : "credit");
          c.setPaid(String(splitCashTenderTotal(splits)));
          c.setPaidAuto(false);
        }}
      />
    </div>
  );
}
