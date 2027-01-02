/**
 * PartyVoucherForm — جسم موحّد لسندات الأطراف الثلاثة:
 *   • سند قبض عميل       (customer_receipt)
 *   • سند صرف عميل       (customer_payment) — صرف من الرصيد الدائن
 *   • سند صرف مورد       (supplier_payment)
 *   • سند قبض من مورد    (supplier_receipt) — استرداد رصيد مدفوع له مقدمًا
 *
 * يوحّد الشكل والترتيب والتنقل فقط؛ الترحيل المحاسبي يبقى عند كل شاشة.
 *
 * الترتيب (وهو نفسه ترتيب Enter):
 *   المبلغ ← طريقة الدفع ومصدرها ← (المرجع إن لزم) ← تاريخ السند ← الملاحظات ← الاعتماد
 * المبلغ في صف مستقل، وطريقة الدفع ومصدرها في صف كامل مستقل.
 */
import * as React from "react";
import { HandCoins, Receipt } from "lucide-react";
import { AmountInput } from "@/components/ui/amount-input";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { requiresPaymentReference } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useCurrencies } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
import {
  convertBaseToVoucherCurrency,
  convertVoucherAmountToBase,
  resolveVoucherCurrencyContext,
} from "@/lib/currency/voucher-currency";
export type PartyVoucherKind =
  | "customer_receipt"
  | "customer_payment"
  | "supplier_payment"
  | "supplier_receipt"
  | "personal_receipt"
  | "personal_payment";

/**
 * سندات الدفتر الشخصي للمالك: نفس النموذج الموحّد لكن بلا خزينة المنشأة
 * (لا صندوق ولا حساب بنكي ولا قيد)، والمبلغ يُسجَّل بعملته كما هو بلا مصارفة.
 */
export function isDetachedVoucherKind(kind: PartyVoucherKind): boolean {
  return kind === "personal_receipt" || kind === "personal_payment";
}

type VoucherPaymentContext = "customer_collection" | "purchases";

const CONTEXT_BY_KIND: Record<PartyVoucherKind, VoucherPaymentContext> = {
  customer_receipt: "customer_collection",
  customer_payment: "customer_collection",
  supplier_payment: "purchases",
  supplier_receipt: "purchases",
  personal_receipt: "customer_collection",
  personal_payment: "purchases",
};

const EMPTY_SETTLEMENT: PaymentSettlementSelection = { method: "cash", paymentMethodId: "cash" };

/**
 * وعاء مالي محدد مسبقًا (عند فتح السند من شاشة الصناديق والخزينة): يُختار
 * أول طريقة دفع من نفس نوع الوعاء، ويُثبَّت الصندوق / الحساب البنكي / المحفظة.
 */
export interface VoucherVesselPreset {
  kind: "CASH" | "BANK" | "WALLET";
  cashboxId?: string | null;
  bankAccountId?: string | null;
  name?: string | null;
  accountId?: string | null;
}

function presetSettlement(
  methods: ReadonlyArray<{
    id: string;
    legacyValue: string;
    ledgerKind?: string | null;
    defaultAccount?: { id: string } | null;
  }>,
  preset: VoucherVesselPreset,
): PaymentSettlementSelection | null {
  const method =
    methods.find((m) => m.ledgerKind === preset.kind) ??
    (preset.kind === "BANK" ? methods.find((m) => m.ledgerKind === "CARD") : undefined);
  if (!method) return null;
  const base = clearedFor(EMPTY_SETTLEMENT, method);
  return preset.kind === "CASH"
    ? {
        ...base,
        cashboxId: preset.cashboxId ?? null,
        cashboxName: preset.name ?? null,
        chartAccountId: preset.accountId ?? base.chartAccountId,
      }
    : {
        ...base,
        bankAccountId: preset.bankAccountId ?? null,
        bankAccountName: preset.name ?? null,
        chartAccountId: preset.accountId ?? base.chartAccountId,
      };
}

/** يمسح كل ما يخص الطريقة السابقة عند تغيير الطريقة. */
function clearedFor(
  current: PaymentSettlementSelection,
  method: { id: string; legacyValue: string; defaultAccount?: { id: string } | null },
): PaymentSettlementSelection {
  return {
    ...current,
    method: method.legacyValue,
    paymentMethodId: method.id,
    cashboxId: null,
    cashboxName: null,
    bankAccountId: null,
    bankAccountName: null,
    chartAccountId: method.defaultAccount?.id ?? null,
    reference: "",
    paymentReference: null,
    chequeNumber: null,
    chequeBank: null,
    chequeDueDate: null,
    chequeDrawer: null,
    cheque: null,
  };
}

/**
 * حالة طريقة الدفع لسند واحد: التسوية هي المصدر الوحيد للحقيقة حتى لا
 * تنفصل الطريقة الظاهرة عن الطريقة المرسلة للخزينة.
 */
export function useVoucherSettlement(
  kind: PartyVoucherKind,
  options: {
    /**
     * وضع التعديل: التسوية تُعبّأ من السند المحفوظ، فلا تُستبدل طريقتها تلقائياً
     * ولا يُمسح مرجعها؛ أي تغيير يحدث فقط باختيار صريح من المستخدم.
     */
    editing?: boolean;
  } = {},
) {
  const editing = options.editing === true;
  const detached = isDetachedVoucherKind(kind);
  const context = CONTEXT_BY_KIND[kind];
  const { methods, isLoading } = usePaymentMethodsForContext(context, { includeCredit: false });
  const { defaultCashbox } = useCashboxes();
  const { defaultBank, defaultWallet } = useCompanyBankAccounts();
  const [settlement, setSettlement] = React.useState<PaymentSettlementSelection>(EMPTY_SETTLEMENT);

  const methodId = settlement.paymentMethodId || settlement.method || "cash";
  const resolvedMethod =
    methods.find((m) => m.id === methodId) ??
    methods.find((m) => m.legacyValue === methodId) ??
    methods[0];
  const needsReference = resolvedMethod?.requiresReference ?? requiresPaymentReference(methodId);

  const presetRef = React.useRef<VoucherVesselPreset | null>(null);

  // اختيار أول طريقة متاحة عندما لا تطابق الطريقة الحالية قائمة السياق.
  React.useEffect(() => {
    if (editing || methods.length === 0) return;
    if (presetRef.current) {
      const preset = presetRef.current;
      presetRef.current = null;
      const next = presetSettlement(methods, preset);
      if (next) {
        setSettlement(next);
        return;
      }
    }
    const active =
      methods.find(
        (m) => m.id === settlement.paymentMethodId || m.legacyValue === settlement.method,
      ) ?? methods[0];
    if (settlement.paymentMethodId === active.id && settlement.method === active.legacyValue)
      return;
    setSettlement((current) =>
      current.paymentMethodId === active.id ? current : clearedFor(current, active),
    );
  }, [editing, methods, settlement.method, settlement.paymentMethodId]);

  React.useEffect(() => {
    if (editing || needsReference) return;
    setSettlement((current) => (current.reference ? { ...current, reference: "" } : current));
  }, [editing, needsReference]);

  // كل سند دفع يجب أن يخرج من وعاء مالي واضح. نطبّق الوعاء الافتراضي
  // بعد تحميل الكتالوج، مع احترام أي وعاء اختاره المستخدم أو مرّره النموذج.
  React.useEffect(() => {
    if (editing || !resolvedMethod || settlement.cashboxId || settlement.bankAccountId) return;
    const ledgerKind = resolvedMethod.ledgerKind;
    const vessel =
      ledgerKind === "CASH"
        ? defaultCashbox
        : ledgerKind === "WALLET"
          ? defaultWallet
          : ledgerKind === "BANK" || ledgerKind === "CARD"
            ? defaultBank
            : null;
    if (!vessel) return;
    setSettlement((current) => {
      if (current.cashboxId || current.bankAccountId) return current;
      if (ledgerKind === "CASH") {
        return {
          ...current,
          cashboxId: vessel.id,
          cashboxName: vessel.name_ar ?? null,
          chartAccountId: current.chartAccountId ?? vessel.account_id ?? null,
        };
      }
      return {
        ...current,
        bankAccountId: vessel.id,
        bankAccountName: vessel.name_ar ?? null,
        chartAccountId: current.chartAccountId ?? vessel.account_id ?? null,
      };
    });
  }, [
    defaultBank,
    defaultCashbox,
    defaultWallet,
    detached,
    editing,
    resolvedMethod,
    settlement.bankAccountId,
    settlement.cashboxId,
  ]);

  /** يحوّل معرّف طريقة أو قيمتها القديمة إلى المعرّف المعتمد بنفس قاعدة الطريقة الظاهرة. */
  const resolveMethodId = React.useCallback(
    (idOrLegacy: string | null | undefined) => {
      const key = idOrLegacy || "cash";
      const found =
        methods.find((m) => m.id === key) ??
        methods.find((m) => m.legacyValue === key) ??
        methods[0];
      return found?.id ?? key;
    },
    [methods],
  );

  /** إعادة التهيئة؛ مع `preset` يُثبَّت الوعاء المالي المختار مسبقًا. */
  const reset = React.useCallback(
    (preset?: VoucherVesselPreset | null) => {
      if (preset) {
        const next = methods.length > 0 ? presetSettlement(methods, preset) : null;
        if (next) {
          presetRef.current = null;
          setSettlement(next);
          return;
        }
        // الطرق لم تُحمَّل بعد: يُطبَّق الوعاء فور تحميلها.
        presetRef.current = methods.length > 0 ? null : preset;
      }
      setSettlement(methods[0] ? clearedFor(EMPTY_SETTLEMENT, methods[0]) : EMPTY_SETTLEMENT);
    },
    [methods],
  );

  return {
    context,
    methods,
    isLoading,
    settlement,
    setSettlement,
    methodId: resolvedMethod?.id ?? methodId,
    legacyMethod: resolvedMethod?.legacyValue ?? methodId,
    methodName: resolvedMethod?.nameAr ?? null,
    needsReference,
    reference: (settlement.reference ?? "").trim(),
    reset,
    resolveMethodId,
  };
}

export type VoucherSettlementState = ReturnType<typeof useVoucherSettlement>;

export interface PartyVoucherFormProps {
  kind: PartyVoucherKind;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  /** الطرف (منتقي أو بطاقة) وأي محتوى فوق المبلغ (اختيار فاتورة...). */
  header?: React.ReactNode;

  amount: string;
  onAmountChange: (value: string) => void;
  maxAmount?: number;
  /** زر تعبئة سريعة بجوار عنوان المبلغ (سداد كامل المستحق...). */
  quickFill?: { label: string; amount: number } | null;
  /** رسالة تحت المبلغ (خطأ تجاوز، متبقي الفاتورة...). */
  amountHint?: React.ReactNode;
  /** الرصيد بعد السند. */
  balancePreview?: { label: string; value: number; tone: "due" | "credit" | "settled" } | null;

  payment: VoucherSettlementState;

  date: string;
  onDateChange: (value: string) => void;
  notes: string;
  onNotesChange: (value: string) => void;

  submitLabel: string;
  isSubmitting?: boolean;
  disabled?: boolean;
  /** يركّز المبلغ عند الفتح (افتراضي true). */
  autoFocusAmount?: boolean;

  /* ── خيارات نموذج التعديل (نفس الشكل، مع مكونات إضافية) ── */
  /** يقفل الحقول المالية (المبلغ، الطريقة، التاريخ) ويُبقي البيان قابلاً للتعديل. */
  lockFinancial?: boolean;
  /** يخفي حقل المرجع داخل منتقي الطريقة عندما لا تحفظه الشاشة. */
  hideMethodReference?: boolean;
  /** محتوى إضافي يظهر مباشرة أسفل حقل طريقة الدفع (مثل تبويب اختيار المحفظة). */
  afterMethod?: React.ReactNode;
  /** محتوى إضافي بعد التاريخ والملاحظات وقبل أزرار الاعتماد. */
  extraFields?: React.ReactNode;
  /** نص الحفظ أثناء التنفيذ. */
  submittingLabel?: string;
  /** أيقونة زر الاعتماد (الافتراضي حسب نوع السند). */
  submitIcon?: React.ReactNode;
  /** تخصيص نصوص الحقول لسندات غير الأطراف (مثل سند سحب من الراتب). */
  copyOverrides?: Partial<{ amount: string; method: string; notes: string }>;
}

const COPY: Record<
  PartyVoucherKind,
  { amount: string; method: string; notes: string; tone: "in" | "out" }
> = {
  customer_receipt: {
    amount: "المبلغ المحصل",
    method: "طريقة الدفع ومصدر التحصيل",
    notes: "تفاصيل إضافية عن سند القبض...",
    tone: "in",
  },
  customer_payment: {
    amount: "المبلغ المصروف للعميل",
    method: "طريقة ومصدر الصرف",
    notes: "مثال: رد رصيد دائن للعميل...",
    tone: "out",
  },
  supplier_payment: {
    amount: "المبلغ المصروف",
    method: "طريقة ومصدر الصرف",
    notes: "مثال: سداد دفعة من حساب المورد...",
    tone: "out",
  },
  supplier_receipt: {
    amount: "المبلغ المسترد من المورد",
    method: "طريقة الاستلام والوعاء المستلِم",
    notes: "مثال: استرداد الدفعة المقدمة بعد إلغاء الطلبية...",
    tone: "in",
  },
  personal_receipt: {
    amount: "المبلغ المستلم",
    method: "طريقة الاستلام",
    notes: "مثال: سداد جزء من السلفة...",
    tone: "in",
  },
  personal_payment: {
    amount: "المبلغ المدفوع",
    method: "طريقة الدفع",
    notes: "مثال: سلفة شخصية...",
    tone: "out",
  },
};

export function PartyVoucherForm({
  kind,
  onSubmit,
  onCancel,
  header,
  amount,
  onAmountChange,
  maxAmount,
  quickFill,
  amountHint,
  balancePreview,
  payment,
  date,
  onDateChange,
  notes,
  onNotesChange,
  submitLabel,
  isSubmitting = false,
  disabled = false,
  autoFocusAmount = true,
  lockFinancial = false,
  hideMethodReference = false,
  afterMethod,
  extraFields,
  submittingLabel = "جارٍ الحفظ والترحيل...",
  submitIcon,
  copyOverrides,
}: PartyVoucherFormProps) {
  const scopeRef = useFormNavigationScope<HTMLFormElement>();
  const amountRef = React.useRef<HTMLInputElement | null>(null);
  const copy = { ...COPY[kind], ...copyOverrides };
  const detached = isDetachedVoucherKind(kind);
  const amountValue = toNumberOrNull(amount);

  React.useEffect(() => {
    if (!autoFocusAmount || lockFinancial) return;
    // بعد حركة فتح النافذة حتى لا يسرق التركيز منتقي الطرف أو زر الإغلاق.
    const id = window.setTimeout(() => amountRef.current?.focus(), 120);
    return () => window.clearTimeout(id);
  }, [autoFocusAmount, lockFinancial]);

  const { settlement, setSettlement, methods, isLoading, context, methodId } = payment;
  const { baseCurrency } = useCurrencies();
  const baseCode = (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const effectiveRate = useEffectiveRate(settlement.currencyCode ?? "", baseCode, date);
  // الدفتر الشخصي يحفظ كل عملة برصيدها المستقل: لا تحويل للعملة الأساسية.
  const selectedCode = (settlement.currencyCode || baseCode).trim().toUpperCase();
  const currencyCtx = resolveVoucherCurrencyContext(
    detached
      ? {
          selectedCurrencyCode: selectedCode,
          baseCurrency: selectedCode,
          exchangeRate: 1,
          rateReady: true,
        }
      : {
          selectedCurrencyCode: settlement.currencyCode,
          baseCurrency: baseCode,
          exchangeRate: effectiveRate.rate,
          rateReady: effectiveRate.rateReady,
        },
  );
  // سياق عرض سعر الصرف والمقابل بالعملة الأساسية (يعمل للدفتر الشخصي أيضًا دون
  // تحويل الرصيد المستقل لكل عملة أو زر التعبئة السريعة).
  const rateDisplayCtx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: selectedCode,
    baseCurrency: baseCode,
    exchangeRate: effectiveRate.rate,
    rateReady: effectiveRate.rateReady,
  });
  const displayMoney = (value: number) => money(value, currencyCtx.selectedCode);
  const displayBaseMoney = (value: number) => money(value, currencyCtx.baseCode);
  const displayEquivalentBaseMoney = (value: number) => money(value, rateDisplayCtx.baseCode);

  const convertedQuickFill =
    quickFill && quickFill.amount > 0
      ? convertBaseToVoucherCurrency(quickFill.amount, currencyCtx)
      : null;
  const convertedMaxAmount =
    maxAmount != null && maxAmount > 0
      ? (convertBaseToVoucherCurrency(maxAmount, currencyCtx) ?? undefined)
      : maxAmount;
  const enteredBaseEquivalent =
    amountValue != null && amountValue > 0
      ? convertVoucherAmountToBase(amountValue, rateDisplayCtx)
      : null;
  const rateUnavailable = currencyCtx.isForeign && !currencyCtx.rateReady;
  const displayRateUnavailable = rateDisplayCtx.isForeign && !rateDisplayCtx.rateReady;

  React.useEffect(() => {
    const nextRate = currencyCtx.isForeign ? (currencyCtx.rateReady ? currencyCtx.rate : null) : 1;
    if (settlement.exchangeRate !== nextRate) {
      setSettlement((current) => ({ ...current, exchangeRate: nextRate }));
    }
  }, [
    currencyCtx.isForeign,
    currencyCtx.rate,
    currencyCtx.rateReady,
    settlement.exchangeRate,
    setSettlement,
  ]);

  return (
    <form
      ref={scopeRef}
      data-form-nav-scope
      onSubmit={onSubmit}
      className="space-y-3 py-2"
      noValidate
    >
      {header}

      {/* ── صف المبلغ ─────────────────────────────────────────────── */}
      <section className="space-y-1.5 rounded-2xl border border-border/70 bg-card p-2.5">
        <div className="flex min-h-5 items-center justify-between gap-2">
          <label className="truncate text-xs font-bold text-foreground">{copy.amount}</label>
          {quickFill && quickFill.amount > 0 && !lockFinancial && (
            <button
              type="button"
              disabled={convertedQuickFill == null}
              onClick={() => {
                if (convertedQuickFill == null) return;
                const filledAmount = Math.round(convertedQuickFill * 100) / 100;
                onAmountChange(String(filledAmount));
                window.requestAnimationFrame(() => {
                  amountRef.current?.focus();
                  amountRef.current?.select();
                });
              }}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold transition",
                convertedQuickFill == null ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                copy.tone === "in"
                  ? "bg-primary/10 text-primary hover:bg-primary/15"
                  : "bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:text-rose-300",
              )}
              title={
                currencyCtx.isForeign
                  ? `${quickFill.label}: ${displayBaseMoney(quickFill.amount)}`
                  : undefined
              }
            >
              {quickFill.label}
              <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                {convertedQuickFill != null
                  ? displayMoney(convertedQuickFill)
                  : displayBaseMoney(quickFill.amount)}
              </span>
            </button>
          )}
        </div>
        <AmountInput
          ref={amountRef}
          data-form-nav
          currency={currencyCtx.selectedCode}
          min={0.01}
          max={rateUnavailable ? undefined : convertedMaxAmount}
          value={amountValue}
          onValueChange={(v) => onAmountChange(v == null ? "" : String(v))}
          placeholder="0"
          disabled={lockFinancial || isSubmitting}
          aria-label={copy.amount}
          wordsClassName="text-[10px]"
          containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
        />
        {displayRateUnavailable && (
          <p className="rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            {effectiveRate.isLoading
              ? `جارٍ جلب سعر صرف ${rateDisplayCtx.selectedCode} مقابل ${rateDisplayCtx.baseCode}...`
              : `لا يتوفر سعر صرف فعّال لعملة ${rateDisplayCtx.selectedCode} مقابل ${rateDisplayCtx.baseCode} في هذا التاريخ.`}
          </p>
        )}
        {rateDisplayCtx.isForeign && rateDisplayCtx.rateReady && enteredBaseEquivalent != null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
            <span>المقابل بالعملة الأساسية</span>
            <span className="font-mono font-bold text-foreground tabular-nums [unicode-bidi:isolate]">
              {displayEquivalentBaseMoney(enteredBaseEquivalent)}
            </span>
          </div>
        )}
        {amountHint}
        {balancePreview &&
          (amountValue ?? 0) > 0 &&
          (() => {
            const absBase = Math.abs(balancePreview.value);
            const absForeign =
              currencyCtx.isForeign && currencyCtx.rateReady
                ? convertBaseToVoucherCurrency(absBase, currencyCtx)
                : null;
            return (
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold",
                  balancePreview.tone === "credit" &&
                    "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  balancePreview.tone === "due" &&
                    "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  balancePreview.tone === "settled" && "bg-muted text-muted-foreground",
                )}
              >
                <span>{balancePreview.label}</span>
                <span className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                  {absForeign != null ? (
                    <>
                      <span>{displayMoney(absForeign)}</span>
                      <span className="text-[10px] font-semibold opacity-80">
                        ({displayBaseMoney(absBase)})
                      </span>
                    </>
                  ) : (
                    <span>{displayBaseMoney(absBase)}</span>
                  )}
                </span>
              </div>
            );
          })()}
      </section>

      {/* ── صف طريقة الدفع ومصدرها ─────────────────────────────────── */}
      <section className="space-y-1.5">
        <label className="block text-xs font-bold text-foreground">{copy.method}</label>
        <PaymentMethodSelect
          context={context}
          methods={methods}
          loading={isLoading}
          value={methodId}
          onChange={(selected) => setSettlement((current) => clearedFor(current, selected))}
          settlement={settlement}
          onSettlementChange={(next) =>
            setSettlement(
              methodId !== next.paymentMethodId
                ? {
                    ...next,
                    reference: "",
                    paymentReference: null,
                    chequeNumber: null,
                    chequeBank: null,
                    chequeDueDate: null,
                    chequeDrawer: null,
                  }
                : next,
            )
          }
          includeCredit={false}
          detachedFromTreasury={false}
          disabled={isSubmitting || lockFinancial}
          hideReference={hideMethodReference}
          className="w-full min-w-0"
          triggerClassName="h-10"
        />
        {afterMethod}
        <div className="space-y-1 pt-0.5">
          <label className="block text-[11px] font-bold text-muted-foreground">
            {detached ? "العملة" : "عملة الدفع"}
          </label>
          <CurrencySelect
            value={settlement.currencyCode}
            baseCurrency={baseCurrency}
            rateDate={date}
            showRate={undefined}
            onChange={(code) =>
              setSettlement((current) => ({
                ...current,
                currencyCode: code || null,
                exchangeRate: code ? null : 1,
              }))
            }
            disabled={lockFinancial || isSubmitting}
            label="عملة الدفع"
            className="w-full"
          />
        </div>
      </section>

      {/* ── التاريخ والملاحظات ─────────────────────────────────────── */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-1.5">
          <label className="block text-xs font-bold text-foreground">تاريخ السند</label>
          <PosDatePicker
            value={date}
            onChange={onDateChange}
            lang="ar"
            label="تاريخ السند"
            fiscalGuard
            compactMobile={false}
            navField
            disabled={lockFinancial || isSubmitting}
            className="w-full"
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label className="block text-xs font-bold text-foreground">ملاحظات (اختياري)</label>
          <input
            type="text"
            data-form-nav
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            disabled={isSubmitting}
            placeholder={copy.notes}
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
          />
        </div>
      </section>

      {extraFields}

      <VoucherFormActions
        onCancel={onCancel}
        cancelLabel="إلغاء"
        submitLabel={submitLabel}
        submittingLabel={submittingLabel}
        isSubmitting={isSubmitting}
        disabled={disabled || rateUnavailable}
        tone={copy.tone}
        submitIcon={
          submitIcon ??
          (copy.tone === "in" ? (
            <Receipt className="size-4 shrink-0" aria-hidden />
          ) : (
            <HandCoins className="size-4 shrink-0" aria-hidden />
          ))
        }
      />
    </form>
  );
}

/** النص الفارغ أو غير الرقمي يصبح null بدل NaN. */
export function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}
