/**
 * أجور الطحن والتجهيز والدفع — على عملية الطحن نفسها.
 *
 * نُقلت من شاشة استلام الحبوب إلى شاشة طحن الحبوب: تُحتسب الأجور على الكمية
 * المطحونة فعلياً (بالكيس أو بالكيلوغرام كما في صنف الخدمة) بعد خصم ما دُفعت
 * أجوره مسبقاً عند الاستلام (السندات القديمة)، ولا يُسمح بالطحن بأجور صفرية.
 *
 * - `useMillingFeeCheckout`: الحالة والحسابات وشكل طلب الخادم.
 * - `MillingFeeCard`: بطاقة الأجور + طريقة الدفع والمدفوع + الخصم داخل سلة الطحن.
 * - `MillingFeeSplitDialog`: نافذة الدفع المجزأ (نفس مكوّن شاشة الاستلام).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, BadgePercent, ReceiptText } from "lucide-react";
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

export function MillingFeeCard({
  checkout: c,
  currency,
  disabled,
  customerName,
  customerEligibleForCredit,
  hideDiscount = false,
}: {
  checkout: MillingFeeCheckout;
  currency: string;
  disabled?: boolean;
  customerName?: string;
  customerEligibleForCredit: boolean;
  /** الخصم يُعرض في «معلومات إضافية» بالسلة كما في نقطة البيع. */
  hideDiscount?: boolean;
}) {
  if (!c.enabled) return null;
  const fullyPrepaid = c.milledQty > 0 && c.billableQty === 0;
  return (
    <div className="space-y-2">
      {/* بند أجور الطحن — سطر مدمج: الاسم والأساس، ثم الكمية × الأجر = الإجمالي */}
      <div className="group relative overflow-hidden rounded-xl border border-border/70 bg-surface px-2.5 py-2 shadow-2xs">
        <span
          aria-hidden
          className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-primary/70"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary ring-1 ring-primary/20">
              <ReceiptText className="size-3.5" />
            </span>
            <div className="min-w-0">
              <span className="block truncate text-xs font-bold text-foreground">
                {c.serviceItem?.name_ar || c.serviceItem?.name || "أجور الطحن والتجهيز"}
              </span>
              <span className="block truncate text-[10px] text-muted-foreground tabular-nums">
                {fmtNum(c.billableQty)} {c.unitLabel}
                {c.prepaidApplied > 0 ? ` · مدفوع مسبقاً ${fmtNum(c.prepaidApplied)}` : ""}
              </span>
            </div>
          </div>
          <div className="inline-flex shrink-0 items-center rounded-full border border-border/70 bg-background p-0.5 text-[9.5px] font-semibold">
            {(["PER_BAG", "PER_KG"] as const).map((b) => (
              <button
                key={b}
                type="button"
                disabled={disabled}
                onClick={() => c.setBasisOverride(b)}
                className={cn(
                  "cursor-pointer rounded-full px-1.5 py-0.5 transition",
                  c.billingBasis === b
                    ? "bg-primary font-bold text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {b === "PER_BAG" ? "كيس" : "كجم"}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
            الأجر/{c.unitLabel}
          </span>
          <AmountInput
            id="milling-fee-per-unit"
            min={0}
            showInWords={false}
            data-form-nav
            placeholder="0"
            aria-label={`أجر الطحن لكل ${c.unitLabel}`}
            disabled={disabled}
            value={c.feePerUnit === "" ? null : Number(c.feePerUnit)}
            onValueChange={(v) => c.setFeePerUnit(v == null ? "" : String(v))}
            className={cn(
              "h-8 w-24 rounded-lg border-border/80 bg-background text-xs font-bold",
              c.needsFee && !(Number(c.feePerUnit) > 0) && "border-rose-500",
            )}
          />
          <span className="ms-auto font-mono text-sm font-black tabular-nums text-primary">
            {fmtNum(c.subtotal)}
            <span className="ms-1 text-[10px] font-semibold text-muted-foreground">{currency}</span>
          </span>
        </div>
        {fullyPrepaid && (
          <p className="mt-1.5 rounded-md bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-800 dark:text-sky-200">
            مدفوعة مسبقاً عند الاستلام — لا تصدر فاتورة أجور جديدة.
          </p>
        )}
      </div>

      {/* طريقة الدفع والمدفوع — تظهر متى وُجدت كمية تُفوتر */}
      {c.needsFee && (
        <div className="space-y-2 rounded-xl border border-border/70 bg-surface-2/40 p-2.5">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10.5px] font-semibold text-muted-foreground">طريقة الدفع</span>
              <div className="flex items-center gap-1.5 text-[10.5px]">
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={c.payFull}
                  className="cursor-pointer font-bold text-emerald-600 hover:underline"
                >
                  سداد كامل
                </button>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={c.setFullCredit}
                  className="cursor-pointer font-bold text-purple-600 hover:underline"
                >
                  آجل
                </button>
              </div>
            </div>
            <DynamicPaymentSelector
              context="sales"
              value={c.paymentMethod}
              settlement={c.settlement}
              onSettlementChange={c.setSettlement}
              compact
              includeCredit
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
              settlementClassName="w-full"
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
          <div className={cn("grid gap-2", hideDiscount ? "grid-cols-1" : "grid-cols-2")}>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-primary/90">
                المدفوع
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
                disabled={c.isCredit || disabled}
                data-form-nav
                placeholder={c.isCredit ? "0 (آجل)" : "المدفوع"}
                className={cn(
                  "h-9 rounded-xl border-primary/25 bg-primary/[0.04] text-sm font-bold text-primary",
                  c.isCredit && "cursor-not-allowed opacity-60",
                  c.isOverpaid && "border-destructive text-destructive",
                )}
              />
            </div>
            {!hideDiscount && (
              <div>
                <label className="mb-1 flex items-center gap-1 text-[10.5px] font-semibold text-muted-foreground">
                  <BadgePercent className="size-3" /> الخصم
                </label>
                <AmountInput
                  id="milling-fee-discount"
                  value={c.discount === "" ? null : Number(c.discount)}
                  onValueChange={(v) => c.setDiscount(v == null ? "" : String(v))}
                  min={0}
                  showInWords={false}
                  disabled={disabled}
                  data-form-nav
                  placeholder="0"
                  className={cn(
                    "h-9 rounded-xl border-border bg-background text-sm",
                    c.discountInvalid && "border-rose-500 text-rose-600",
                  )}
                />
              </div>
            )}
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
      )}

      {c.needsFee && c.blockingReason && (
        <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
          <AlertCircle className="mt-0.5 size-3 shrink-0" />
          {c.blockingReason}
        </p>
      )}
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
        total={c.grandTotal}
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
