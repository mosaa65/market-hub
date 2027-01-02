import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { HandCoins, ReceiptText } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { AmountInput } from "@/components/ui/amount-input";
import { CurrencySelect } from "@/components/currency/currency-select";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { useCurrencies } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { useExpenseList, useExpenseMutations } from "@/hooks/use-expenses";
import { useI18n } from "@/lib/i18n";
import { money, moneyCell } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
import {
  convertBaseToVoucherCurrency,
  convertVoucherAmountToBase,
  resolveVoucherCurrencyContext,
} from "@/lib/currency/voucher-currency";
import { requiresPaymentReference } from "@/lib/payments/payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { EMPTY_EXPENSE_FILTERS, roundMoney, today } from "@/lib/expenses/query-keys";
import type { ExpenseEntry, ExpenseListRow } from "@/lib/expenses/types";

export interface ExpensePaymentVoucherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** المصروف المفتوح حاليًا (إن وُجد). */
  entry?: Pick<
    ExpenseEntry,
    | "id"
    | "reference"
    | "description"
    | "total_amount"
    | "paid_amount"
    | "remaining_amount"
    | "status"
    | "version"
  > | null;
  onSuccess?: () => void;
}

const EMPTY_SETTLEMENT: PaymentSettlementSelection = { method: "cash", paymentMethodId: "cash" };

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

function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * ExpensePaymentVoucherDialog — نموذج تسجيل دفعة لمصروف غير مسدد بالكامل،
 * مصمم بنفس هيكل وتجربة «سندات القبض والصرف» (PartyVoucherForm):
 *   1. اختيار المصروف غير المسدد (مع عرض إجماليه والمتبقي)
 *   2. المبلغ + تعبئة المتبقي بالكامل + المعاينة الحية للمتبقي بعد السداد
 *   3. طريقة الدفع ومصدرها + عملة الدفع + سعر الصرف
 *   4. تاريخ السند + الملاحظات
 *   5. أزرار الفوتر الموحدة (VoucherFormActions)
 */
export function ExpensePaymentVoucherDialog({
  open,
  onOpenChange,
  entry,
  onSuccess,
}: ExpensePaymentVoucherDialogProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const scopeRef = useFormNavigationScope<HTMLFormElement>();
  const amountRef = useRef<HTMLInputElement | null>(null);
  const mutations = useExpenseMutations();

  const { baseCurrency } = useCurrencies();
  const baseCode = (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const { methods, isLoading: methodsLoading } = usePaymentMethodsForContext("expenses", {
    includeCredit: false,
  });
  const { defaultCashbox } = useCashboxes();
  const { defaultBank, defaultWallet } = useCompanyBankAccounts();

  const unpaidQuery = useExpenseList(
    {
      ...EMPTY_EXPENSE_FILTERS,
      status: ["APPROVED", "POSTED", "PARTIALLY_PAID"],
    },
    open,
  );

  const unpaidOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        reference: string;
        description: string;
        total_amount: number;
        paid_amount: number;
        remaining_amount: number;
        status: ExpenseEntry["status"];
        version: number;
      }
    >();
    if (entry && Number(entry.remaining_amount) > 0.005) {
      map.set(entry.id, {
        id: entry.id,
        reference: entry.reference,
        description: entry.description || entry.reference,
        total_amount: Number(entry.total_amount),
        paid_amount: Number(entry.paid_amount),
        remaining_amount: Number(entry.remaining_amount),
        status: entry.status,
        version: entry.version,
      });
    }
    const fetchedRows = unpaidQuery.rows ?? [];
    for (const row of fetchedRows) {
      const r = row as ExpenseListRow;
      if (Number(r.remaining_amount) <= 0.005) continue;
      if (!map.has(r.id)) {
        map.set(r.id, {
          id: r.id,
          reference: r.reference,
          description: r.description || r.primary_category_ar || r.primary_category || r.reference,
          total_amount: Number(r.total_amount),
          paid_amount: Number(r.paid_amount),
          remaining_amount: Number(r.remaining_amount),
          status: r.status,
          version: r.version,
        });
      }
    }
    return Array.from(map.values());
  }, [entry, unpaidQuery.rows]);

  const [selectedId, setSelectedId] = useState<string>(entry?.id ?? "");
  const [amount, setAmount] = useState<string>("");
  const [date, setDate] = useState<string>(() => today());
  const [notes, setNotes] = useState<string>("");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>(EMPTY_SETTLEMENT);
  const [attemptKey, setAttemptKey] = useState(() => Date.now().toString(36));

  const selectedExpense = useMemo(
    () => unpaidOptions.find((e) => e.id === selectedId) ?? unpaidOptions[0] ?? null,
    [unpaidOptions, selectedId],
  );

  const remainingBase = Number(selectedExpense?.remaining_amount ?? 0);

  // عند فتح النافذة أو تغير المصروف: نهيئ الحقول
  useEffect(() => {
    if (!open) return;
    setSelectedId(entry?.id ?? unpaidOptions[0]?.id ?? "");
    setDate(today());
    setNotes("");
    setAttemptKey(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
    setTimeout(() => {
      amountRef.current?.focus();
      amountRef.current?.select?.();
    }, 120);
  }, [open, entry?.id]);

  useEffect(() => {
    if (!open) return;
    if (!selectedId && unpaidOptions[0]?.id) {
      setSelectedId(unpaidOptions[0].id);
    }
  }, [open, selectedId, unpaidOptions]);

  // مزامنة طريقة الدفع والوعاء الافتراضي عند التحميل
  const methodId = settlement.paymentMethodId || settlement.method || "cash";
  const resolvedMethod =
    methods.find((m) => m.id === methodId) ??
    methods.find((m) => m.legacyValue === methodId) ??
    methods[0];
  const needsReference = resolvedMethod?.requiresReference ?? requiresPaymentReference(methodId);

  useEffect(() => {
    if (methods.length === 0) return;
    const active =
      methods.find(
        (m) => m.id === settlement.paymentMethodId || m.legacyValue === settlement.method,
      ) ?? methods[0];
    if (settlement.paymentMethodId === active.id && settlement.method === active.legacyValue)
      return;
    setSettlement((prev) => clearedFor(prev, active));
  }, [methods, settlement.paymentMethodId, settlement.method]);

  useEffect(() => {
    if (!resolvedMethod) return;
    if (resolvedMethod.ledgerKind === "CASH" && !settlement.cashboxId && defaultCashbox) {
      setSettlement((prev) => ({
        ...prev,
        cashboxId: defaultCashbox.id,
        cashboxName: defaultCashbox.name_ar ?? defaultCashbox.name_en ?? null,
      }));
    } else if (resolvedMethod.ledgerKind === "BANK" && !settlement.bankAccountId && defaultBank) {
      setSettlement((prev) => ({
        ...prev,
        bankAccountId: defaultBank.id,
        bankAccountName: defaultBank.bank_name,
      }));
    } else if (
      resolvedMethod.ledgerKind === "WALLET" &&
      !settlement.bankAccountId &&
      defaultWallet
    ) {
      setSettlement((prev) => ({
        ...prev,
        bankAccountId: defaultWallet.id,
        bankAccountName: defaultWallet.bank_name,
      }));
    }
  }, [
    resolvedMethod,
    defaultCashbox,
    defaultBank,
    defaultWallet,
    settlement.cashboxId,
    settlement.bankAccountId,
  ]);

  // العملة وسعر الصرف
  const effectiveRate = useEffectiveRate(
    settlement.currencyCode || baseCode,
    baseCode,
    date,
    Boolean(settlement.currencyCode && settlement.currencyCode.toUpperCase() !== baseCode),
  );
  const currencyCtx = useMemo(
    () =>
      resolveVoucherCurrencyContext({
        baseCurrency: baseCode,
        selectedCurrencyCode: settlement.currencyCode,
        exchangeRate: effectiveRate.rate,
        rateReady: effectiveRate.rateReady,
      }),
    [baseCode, settlement.currencyCode, effectiveRate.rate, effectiveRate.rateReady],
  );

  const rateUnavailable = currencyCtx.isForeign && !currencyCtx.rateReady;
  const convertedRemaining = useMemo(() => {
    if (remainingBase <= 0) return 0;
    if (!currencyCtx.isForeign || !currencyCtx.rateReady) return remainingBase;
    return convertBaseToVoucherCurrency(remainingBase, currencyCtx) ?? remainingBase;
  }, [remainingBase, currencyCtx]);

  // تعبئة المبلغ تلقائيًا بالمتبقي عند فتح النافذة أو تبديل المصروف
  useEffect(() => {
    if (!open || !selectedExpense) return;
    setAmount(convertedRemaining > 0 ? String(roundMoney(convertedRemaining)) : "");
  }, [open, selectedExpense?.id, convertedRemaining]);

  const amountValue = toNumberOrNull(amount);
  const enteredBaseEquivalent = useMemo(() => {
    if (amountValue == null || amountValue <= 0) return null;
    if (!currencyCtx.isForeign) return roundMoney(amountValue);
    if (!currencyCtx.rateReady) return null;
    return convertVoucherAmountToBase(amountValue, currencyCtx);
  }, [amountValue, currencyCtx]);

  const remainingAfterPayment = useMemo(() => {
    if (enteredBaseEquivalent == null) return null;
    return roundMoney(remainingBase - enteredBaseEquivalent);
  }, [remainingBase, enteredBaseEquivalent]);

  const displayMoney = (v: number) => toSystemDigits(money(v, currencyCtx.selectedCode));
  const displayBaseMoney = (v: number) => toSystemDigits(money(v, baseCode));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedExpense) {
      toast.error(ar ? "اختر المصروف المراد سداده" : "Select an unpaid expense");
      return;
    }
    if (amountValue == null || amountValue <= 0) {
      toast.error(ar ? "أدخل مبلغًا صحيحًا للدفعة" : "Enter a valid payment amount");
      return;
    }
    if (rateUnavailable) {
      toast.error(ar ? "سعر الصرف غير متوفر لهذا التاريخ" : "Exchange rate unavailable");
      return;
    }
    const baseAmount = enteredBaseEquivalent ?? roundMoney(amountValue);
    if (baseAmount > remainingBase + 0.01) {
      toast.error(
        ar
          ? `المبلغ يتجاوز المتبقي (${moneyCell(remainingBase)})`
          : `Amount exceeds remaining ${moneyCell(remainingBase)}`,
      );
      return;
    }
    if (needsReference && !settlement.reference?.trim()) {
      toast.error(ar ? "أدخل رقم المرجع لطريقة الدفع" : "Enter payment reference");
      return;
    }

    const payKeyForAmount = `pay:${selectedExpense.id}:${attemptKey}:${baseAmount}`;

    try {
      if (selectedExpense.status === "APPROVED") {
        await mutations.post.mutateAsync({
          id: selectedExpense.id,
          version: selectedExpense.version,
          payNow: true,
          paymentDate: date,
          paymentMethod: settlement.paymentMethodId || settlement.method || "cash",
          paymentMethodId: settlement.paymentMethodId || settlement.method || "cash",
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          accountId: settlement.chartAccountId || null,
          accountLabel: settlement.cashboxName || settlement.bankAccountName || null,
        });
      } else {
        await mutations.pay.mutateAsync({
          id: selectedExpense.id,
          amount: baseAmount,
          paymentDate: date,
          paymentMethod: settlement.paymentMethodId || settlement.method || "cash",
          paymentMethodId: settlement.paymentMethodId || settlement.method || "cash",
          cashboxId: settlement.cashboxId || null,
          bankAccountId: settlement.bankAccountId || null,
          accountId: settlement.chartAccountId || null,
          accountLabel: settlement.cashboxName || settlement.bankAccountName || null,
          referenceNo: settlement.reference || null,
          note: notes.trim() || null,
          idempotencyKey: payKeyForAmount,
        });
      }
      onSuccess?.();
      onOpenChange(false);
    } catch {
      /* mutations already handle error toast */
    }
  }

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      icon={<HandCoins className="size-5" />}
      eyebrow={ar ? "سند صرف مصروف" : "Expense payment voucher"}
      title={ar ? "تسجيل دفعة مصروف" : "Record expense payment"}
      subtitle={
        selectedExpense
          ? `${selectedExpense.reference} · ${ar ? "المتبقي" : "Remaining"}: ${displayBaseMoney(remainingBase)}`
          : ar
            ? "اختر المصروف غير المسدد وسجّل الدفعة"
            : "Select an unpaid expense and record payment"
      }
    >
      <form
        ref={scopeRef}
        data-form-nav-scope
        onSubmit={(e) => void handleSubmit(e)}
        dir={ar ? "rtl" : "ltr"}
        className="space-y-4"
      >
        {/* ── اختيار المصروف غير المسدد ─────────────────────────────── */}
        <section className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <ReceiptText className="size-3.5 text-primary" />
            {ar ? "المصروف غير المسدد" : "Unpaid expense"}
          </label>
          <select
            value={selectedExpense?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
            disabled={mutations.isBusy || unpaidOptions.length <= 1}
            className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-80"
          >
            {unpaidOptions.length === 0 ? (
              <option value="">
                {unpaidQuery.isLoading
                  ? ar
                    ? "جارٍ تحميل المصروفات غير المسددة…"
                    : "Loading unpaid expenses…"
                  : ar
                    ? "لا توجد مصروفات غير مسددة"
                    : "No unpaid expenses"}
              </option>
            ) : (
              unpaidOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.reference} — {item.description} ({ar ? "المتبقي" : "Rem"}:{" "}
                  {displayBaseMoney(item.remaining_amount)})
                </option>
              ))
            )}
          </select>
          {selectedExpense && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/35 px-3 py-2 text-[11px]">
              <span className="text-muted-foreground">
                {ar ? "الإجمالي" : "Total"}:{" "}
                <strong className="font-mono text-foreground">
                  {displayBaseMoney(selectedExpense.total_amount)}
                </strong>
              </span>
              <span className="text-muted-foreground">
                {ar ? "المدفوع" : "Paid"}:{" "}
                <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                  {displayBaseMoney(selectedExpense.paid_amount)}
                </strong>
              </span>
              <span className="text-muted-foreground">
                {ar ? "المتبقي" : "Remaining"}:{" "}
                <strong className="font-mono text-amber-600 dark:text-amber-400">
                  {displayBaseMoney(selectedExpense.remaining_amount)}
                </strong>
              </span>
            </div>
          )}
        </section>

        {/* ── صف المبلغ المستقل ─────────────────────────────────────── */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-foreground">
              {ar ? "مبلغ الدفعة" : "Payment amount"}
            </label>
            {selectedExpense && remainingBase > 0 && (
              <button
                type="button"
                onClick={() => setAmount(String(roundMoney(convertedRemaining)))}
                className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary transition hover:bg-primary/15"
              >
                {ar ? "سداد المتبقي بالكامل" : "Pay full remaining"}
                <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                  {currencyCtx.isForeign && currencyCtx.rateReady
                    ? displayMoney(convertedRemaining)
                    : displayBaseMoney(remainingBase)}
                </span>
              </button>
            )}
          </div>
          <AmountInput
            ref={amountRef}
            data-form-nav
            currency={currencyCtx.selectedCode}
            min={0.01}
            max={rateUnavailable ? undefined : convertedRemaining}
            value={amountValue}
            onValueChange={(v) => setAmount(v == null ? "" : String(v))}
            placeholder="0"
            disabled={mutations.isBusy || !selectedExpense}
            aria-label={ar ? "مبلغ الدفعة" : "Payment amount"}
            wordsClassName="text-[10px]"
            containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
          />
          {rateUnavailable && (
            <p className="rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              {effectiveRate.isLoading
                ? `جارٍ جلب سعر صرف ${currencyCtx.selectedCode} مقابل ${currencyCtx.baseCode}...`
                : `لا يتوفر سعر صرف فعّال لعملة ${currencyCtx.selectedCode} مقابل ${currencyCtx.baseCode} في هذا التاريخ.`}
            </p>
          )}
          {currencyCtx.isForeign && currencyCtx.rateReady && enteredBaseEquivalent != null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
              <span>{ar ? "المقابل بالعملة الأساسية" : "Base equivalent"}</span>
              <span className="font-mono font-bold text-foreground tabular-nums [unicode-bidi:isolate]">
                {displayBaseMoney(enteredBaseEquivalent)}
              </span>
            </div>
          )}
          {selectedExpense && remainingAfterPayment != null && (amountValue ?? 0) > 0 && (
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold",
                remainingAfterPayment <= 0.005
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
              )}
            >
              <span>
                {remainingAfterPayment <= 0.005
                  ? ar
                    ? "سيُغلق المصروف مسددًا بالكامل"
                    : "Expense will be fully settled"
                  : ar
                    ? "المتبقي بعد السداد"
                    : "Remaining after payment"}
              </span>
              <span className="font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                {displayBaseMoney(Math.max(0, remainingAfterPayment))}
              </span>
            </div>
          )}
        </section>

        {/* ── صف طريقة الدفع ومصدرها + العملة ──────────────────────── */}
        <section className="space-y-1.5">
          <label className="block text-xs font-bold text-foreground">
            {ar ? "طريقة الدفع ومصدرها" : "Payment method & source"}
          </label>
          <PaymentMethodSelect
            context="expenses"
            methods={methods}
            loading={methodsLoading}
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
            disabled={mutations.isBusy}
            className="w-full min-w-0"
            triggerClassName="h-10"
          />
          <div className="space-y-1 pt-0.5">
            <label className="block text-[11px] font-bold text-muted-foreground">
              {ar ? "عملة الدفع" : "Payment currency"}
            </label>
            <CurrencySelect
              value={settlement.currencyCode}
              baseCurrency={baseCurrency}
              rateDate={date}
              onChange={(code) =>
                setSettlement((current) => ({
                  ...current,
                  currencyCode: code || null,
                  exchangeRate: code ? null : 1,
                }))
              }
              disabled={mutations.isBusy}
              label={ar ? "عملة الدفع" : "Payment currency"}
              className="w-full"
            />
          </div>
        </section>

        {/* ── التاريخ والملاحظات ─────────────────────────────────────── */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {ar ? "تاريخ السند" : "Voucher date"}
            </label>
            <PosDatePicker
              value={date}
              onChange={setDate}
              lang={lang}
              label={ar ? "تاريخ السند" : "Voucher date"}
              fiscalGuard
              compactMobile={false}
              navField
              disabled={mutations.isBusy}
              className="w-full"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {ar ? "ملاحظات (اختياري)" : "Notes (optional)"}
            </label>
            <input
              type="text"
              data-form-nav
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={mutations.isBusy}
              placeholder={ar ? "بيان الدفعة أو رقم الإيصال..." : "Payment note or receipt #..."}
              className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
          </div>
        </section>

        {/* ── أزرار الفوتر الموحدة لسندات الصرف ─────────────────────── */}
        <VoucherFormActions
          onCancel={() => onOpenChange(false)}
          cancelLabel={ar ? "إلغاء" : "Cancel"}
          submitLabel={ar ? "اعتماد وصرف الدفعة" : "Approve & pay"}
          submittingLabel={ar ? "جارٍ الصرف..." : "Processing..."}
          isSubmitting={mutations.isBusy}
          disabled={!selectedExpense || rateUnavailable}
          tone="out"
          submitIcon={<HandCoins className="size-4 shrink-0" aria-hidden />}
        />
      </form>
    </VortexDrawerDialog>
  );
}
