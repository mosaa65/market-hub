import { useEffect, useMemo, useRef } from "react";
import { AlertCircle, CheckCircle2, Landmark, Plus, Trash2, WalletCards } from "lucide-react";
import { AmountInput } from "@/components/ui/amount-input";
import {
  PaymentMethodPicker,
  type PaymentMethodPickerMethod,
} from "@/components/ui/payment-method/payment-method-picker";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { CurrencySelect } from "@/components/currency/currency-select";
import { useCurrencies } from "@/hooks/use-currencies";
import { nestApi } from "@/lib/api/nest-client";
import { suggestTenderCurrency, tenderBaseAmount } from "@/lib/payments/tender-currency";
import { getPaymentMethodDefinition, type PaymentContext } from "@/lib/payments/payment-methods";
import {
  resolveSplitPayment,
  roundMoney,
  type PaymentCustomer,
  type PaymentEditBaseline,
  type SplitPaymentResolution,
} from "@/lib/payments/payment-rules";

export const CUSTOMER_CREDIT_SPLIT_METHOD = "customer_credit";
export const DEFERRED_SPLIT_METHOD = "credit";

export interface SplitPaymentMethodOption {
  id: string;
  nameAr: string;
  nameEn?: string | null;
  legacyValue: string;
  requiresReference?: boolean;
  ledgerKind?: "CASH" | "BANK" | "WALLET" | "CARD" | "CREDIT" | "OTHER";
  iconKey?: string;
}

export interface SplitPaymentEditorLine {
  key: string;
  methodId: string;
  amount: string;
  reference?: string;
  /** Retained for payload compatibility; opening the editor never reapplies it. */
  autoAmount?: boolean;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseAmount?: number | null;
}

export interface SplitPaymentAccountOption {
  id: string;
  label: string;
  /** عملة الحساب البنكي/المحفظة الثابتة؛ الصندوق النقدي متعدد العملات فيتركها فارغة. */
  currencyCode?: string | null;
}

export interface SplitPaymentAccountOptions {
  cashboxes?: SplitPaymentAccountOption[];
  banks?: SplitPaymentAccountOption[];
  wallets?: SplitPaymentAccountOption[];
}

/** حسابات طريقة الدفع حسب نوع دفترها. */
export function splitAccountsFor(
  ledgerKind: string | null | undefined,
  accountOptions: SplitPaymentAccountOptions | undefined,
): SplitPaymentAccountOption[] {
  if (ledgerKind === "CASH") return accountOptions?.cashboxes ?? [];
  if (ledgerKind === "WALLET") return accountOptions?.wallets ?? [];
  if (ledgerKind === "BANK" || ledgerKind === "CARD") return accountOptions?.banks ?? [];
  return [];
}

export interface ResolveSplitEditorInput {
  total: number;
  lines: SplitPaymentEditorLine[];
  methods: SplitPaymentMethodOption[];
  customer?: PaymentCustomer | null;
  allowDeferredWithoutCustomer?: boolean;
  editBaseline?: PaymentEditBaseline | null;
  /** العملة الأساسية؛ مبالغ السطور تُحوَّل إليها بسعر كل سطر. */
  baseCurrency?: string | null;
}

/** One conversion for the editor, its dialog and the parent payment panel. */
export function resolveSplitEditorPayment({
  total,
  lines,
  methods,
  customer,
  allowDeferredWithoutCustomer,
  editBaseline,
  baseCurrency,
}: ResolveSplitEditorInput): SplitPaymentResolution {
  return resolveSplitPayment({
    total,
    method: "split",
    paidRaw: "",
    customerId: customer?.id,
    customers: customer ? [customer] : [],
    allowDeferredWithoutCustomer,
    editBaseline,
    splitLines: lines.map((line) => ({
      methodId: line.methodId,
      legacyValue:
        methods.find((method) => method.id === line.methodId)?.legacyValue ?? line.methodId,
      // E6: المعادل الأساسي لا يُفترض بسعر 1 قبل وصول سعر العملة الأجنبية.
      amount: tenderBaseAmount(line, baseCurrency),
      currencyCode: line.currencyCode,
      exchangeRate: line.exchangeRate ?? null,
      baseAmount: tenderBaseAmount(line, baseCurrency),
    })),
  });
}

export function toPickerMethods(methods: SplitPaymentMethodOption[]): PaymentMethodPickerMethod[] {
  return methods.map((method) => {
    const base =
      getPaymentMethodDefinition(
        method.legacyValue === CUSTOMER_CREDIT_SPLIT_METHOD ? "cash" : method.legacyValue,
      ) ?? getPaymentMethodDefinition("cash")!;
    return {
      ...base,
      id: method.id,
      nameAr: method.nameAr,
      nameEn: method.nameEn ?? base.nameEn,
      legacyValue: method.legacyValue,
      iconKey: method.iconKey ?? base.iconKey,
      ledgerKind: method.ledgerKind ?? base.ledgerKind,
      requiresReference: method.requiresReference ?? base.requiresReference,
      enabled: true,
      effectiveSortOrder: base.sortOrder,
      effectiveContexts: base.allowedContexts,
      isConfigured: true,
      isSystem: true,
      isAuthored: false,
      defaultAccount: null,
    };
  });
}

interface SplitPaymentEditorProps {
  total: number;
  lines: SplitPaymentEditorLine[];
  methods: SplitPaymentMethodOption[];
  context?: PaymentContext;
  accountOptions?: SplitPaymentAccountOptions;
  customer?: PaymentCustomer | null;
  editBaseline?: PaymentEditBaseline | null;
  onChange: (lines: SplitPaymentEditorLine[]) => void;
  lang?: "ar" | "en";
  disabled?: boolean;
  className?: string;
}

export function SplitPaymentEditor({
  total,
  lines,
  methods,
  context = "sales",
  accountOptions,
  customer,
  editBaseline,
  onChange,
  lang = "ar",
  disabled,
  className,
}: SplitPaymentEditorProps) {
  const isAr = lang === "ar";
  const { baseCurrency } = useCurrencies();
  const firstAmountRef = useRef<HTMLInputElement | null>(null);
  const resolution = useMemo(
    () =>
      resolveSplitEditorPayment({
        total,
        lines,
        methods,
        customer,
        allowDeferredWithoutCustomer: context === "purchases",
        editBaseline,
        baseCurrency,
      }),
    [total, lines, methods, customer, context, editBaseline, baseCurrency],
  );
  const pickerMethods = useMemo(() => toPickerMethods(methods), [methods]);
  const rows = lines.map((line) => ({
    ...line,
    method: methods.find((method) => method.id === line.methodId),
    amountNumber: Math.max(0, Number(line.amount) || 0),
  }));
  const missingReference = rows.some(
    (row) => row.method?.requiresReference && !row.reference?.trim(),
  );
  const used = new Set(rows.map((row) => row.methodId).filter(Boolean));
  const deferredMethod = methods.find((method) => method.legacyValue === DEFERRED_SPLIT_METHOD);
  const customerCreditMethod = methods.find(
    (method) => method.legacyValue === CUSTOMER_CREDIT_SPLIT_METHOD,
  );

  useEffect(() => {
    const timer = window.setTimeout(() => firstAmountRef.current?.focus(), 120);
    return () => window.clearTimeout(timer);
  }, []);

  const update = (key: string, patch: Partial<SplitPaymentEditorLine>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  /** E6: العملة المقترحة لسطر — عملة الحساب البنكي/المحفظة الثابتة، وإلا الأساسية. */
  const suggestedCurrencyFor = (
    method: SplitPaymentMethodOption | undefined,
    accountId: string | null | undefined,
  ): string | null => {
    const account = splitAccountsFor(method?.ledgerKind, accountOptions).find(
      (option) => option.id === accountId,
    );
    return suggestTenderCurrency(
      account ? { id: account.id, currency_code: account.currencyCode } : null,
      baseCurrency,
    );
  };

  /** يضبط عملة السطر ويجلب سعرها الفعّال؛ لا يفترض سعر 1 لعملة أجنبية. */
  const setLineCurrency = (
    key: string,
    currencyCode: string | null,
    extra: Partial<SplitPaymentEditorLine> = {},
  ) => {
    if (!currencyCode || currencyCode === baseCurrency) {
      update(key, { ...extra, currencyCode, exchangeRate: currencyCode ? 1 : null });
      return;
    }
    update(key, { ...extra, currencyCode, exchangeRate: null });
    void nestApi.currency
      .getEffectiveRate(currencyCode, baseCurrency)
      .then((response) => {
        const rate = Number(response.rate);
        if (Number.isFinite(rate) && rate > 0) update(key, { currencyCode, exchangeRate: rate });
      })
      .catch(() => undefined);
  };

  // سطر بلا عملة (من بيانات قديمة أو حوار سابق) يأخذ العملة المقترحة صراحةً
  // بدل أن يُعرض بالأساسية ويُرسل بلا عملة.
  useEffect(() => {
    if (!baseCurrency) return;
    const missing = lines.filter((line) => !line.currencyCode?.trim());
    if (missing.length === 0) return;
    onChange(
      lines.map((line) => {
        if (line.currencyCode?.trim()) return line;
        const method = methods.find((candidate) => candidate.id === line.methodId);
        const currencyCode = suggestedCurrencyFor(method, line.cashboxId ?? line.bankAccountId);
        return {
          ...line,
          currencyCode,
          exchangeRate: currencyCode === baseCurrency ? 1 : (line.exchangeRate ?? null),
        };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, baseCurrency]);

  const addMethod = (method: SplitPaymentMethodOption, amount = "") => {
    const cashboxId =
      method.ledgerKind === "CASH" ? (accountOptions?.cashboxes?.[0]?.id ?? null) : null;
    const bankAccountId =
      method.ledgerKind === "WALLET"
        ? (accountOptions?.wallets?.[0]?.id ?? null)
        : method.ledgerKind === "BANK" || method.ledgerKind === "CARD"
          ? (accountOptions?.banks?.[0]?.id ?? null)
          : null;
    const key = crypto.randomUUID();
    const currencyCode = suggestedCurrencyFor(method, cashboxId ?? bankAccountId);
    onChange([
      ...lines,
      {
        key,
        methodId: method.id,
        amount,
        cashboxId,
        bankAccountId,
        currencyCode,
        exchangeRate: currencyCode === baseCurrency ? 1 : null,
      },
    ]);
    if (currencyCode && currencyCode !== baseCurrency) {
      void nestApi.currency
        .getEffectiveRate(currencyCode, baseCurrency)
        .then((response) => {
          const rate = Number(response.rate);
          if (Number.isFinite(rate) && rate > 0) {
            onChange([
              ...lines,
              {
                key,
                methodId: method.id,
                amount,
                cashboxId,
                bankAccountId,
                currencyCode,
                exchangeRate: rate,
              },
            ]);
          }
        })
        .catch(() => undefined);
    }
  };

  const add = () => {
    const method = methods.find((candidate) => !used.has(candidate.id));
    if (method) addMethod(method);
  };

  const fillRemaining = (legacyValue: string, maximum?: number) => {
    if (resolution.unallocated <= 0) return;
    const method = methods.find((candidate) => candidate.legacyValue === legacyValue);
    if (!method) return;
    const addition = roundMoney(
      maximum === undefined ? resolution.unallocated : Math.min(maximum, resolution.unallocated),
    );
    if (addition <= 0) return;
    const existing = lines.find((line) => line.methodId === method.id);
    if (!existing) {
      addMethod(method, String(addition));
      return;
    }
    update(existing.key, {
      amount: String(roundMoney((Number(existing.amount) || 0) + addition)),
      autoAmount: false,
    });
  };

  const error = splitEditorError(resolution, missingReference, isAr);

  return (
    <section
      className={cn("space-y-3", className)}
      dir={isAr ? "rtl" : "ltr"}
      aria-label={isAr ? "توزيع الدفع على طرق المنشأة" : "Split payment allocation"}
    >
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-primary/15 bg-primary/[0.045] p-3">
        <div className="min-w-0">
          <h3 className="text-sm font-black text-foreground">
            {isAr ? "توزيع ذكي وصريح للدفعة" : "Explicit smart split"}
          </h3>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {isAr
              ? "لا يُفترض أي مبلغ تلقائيًا. وزّع الإجمالي، وأضف المتبقي آجلًا عند الحاجة."
              : "No amount is assumed. Allocate the total and explicitly add any deferred remainder."}
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-primary/15 bg-background px-2.5 py-1 text-[10px] font-bold text-primary">
          {rows.length} {isAr ? "طرق" : "methods"}
        </span>
      </div>

      {(() => {
        // Suggested allocations share one row: what the party's credit can still
        // cover, and deferring whatever is left. Each tile shows its amount and
        // applies it with one click.
        const creditLeft = roundMoney(
          Math.max(0, resolution.availableCustomerCredit - resolution.advanceApplied),
        );
        const creditFill = roundMoney(Math.min(creditLeft, resolution.unallocated));
        const showCredit = Boolean(customerCreditMethod) && resolution.availableCustomerCredit > 0;
        const showDeferred = Boolean(deferredMethod) && resolution.unallocated > 0;
        if (!showCredit && !showDeferred) return null;
        const partyLabel = isAr
          ? context === "purchases"
            ? "المورد"
            : "العميل"
          : context === "purchases"
            ? "supplier"
            : "customer";
        const tile =
          "group flex min-h-[3.25rem] min-w-0 items-center gap-2.5 rounded-2xl border px-3 py-2 text-start transition disabled:cursor-default disabled:opacity-60";
        return (
          <div
            className={cn("grid gap-2", showCredit && showDeferred ? "grid-cols-2" : "grid-cols-1")}
          >
            {showCredit && (
              <button
                type="button"
                disabled={disabled || creditFill <= 0}
                onClick={() => fillRemaining(CUSTOMER_CREDIT_SPLIT_METHOD, creditLeft)}
                title={
                  isAr
                    ? `رصيد دائن متاح: ${money(resolution.availableCustomerCredit)}`
                    : `Available credit: ${money(resolution.availableCustomerCredit)}`
                }
                className={cn(
                  tile,
                  "cursor-pointer border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-700 hover:bg-emerald-500/[0.11] dark:text-emerald-300",
                )}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-500/12">
                  <WalletCards className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-bold">
                    {isAr ? `من حساب ${partyLabel}` : `From ${partyLabel} account`}
                  </span>
                  <span className="block truncate text-[10px] opacity-75">
                    {creditFill > 0
                      ? isAr
                        ? `متاح ${money(creditLeft)}`
                        : `${money(creditLeft)} available`
                      : isAr
                        ? creditLeft > 0
                          ? "لا متبقٍ لتغطيته"
                          : "استُخدم الرصيد كاملًا"
                        : creditLeft > 0
                          ? "Nothing left to cover"
                          : "Credit fully used"}
                  </span>
                </span>
                {creditFill > 0 && (
                  <strong className="shrink-0 font-mono text-xs tabular-nums" dir="ltr">
                    +{money(creditFill)}
                  </strong>
                )}
              </button>
            )}
            {showDeferred && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => fillRemaining(DEFERRED_SPLIT_METHOD)}
                className={cn(
                  tile,
                  "cursor-pointer border-amber-500/25 bg-amber-500/[0.07] text-amber-700 hover:bg-amber-500/[0.12] dark:text-amber-300",
                )}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-amber-500/12">
                  <Landmark className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-bold">
                    {isAr ? `آجل على حساب ${partyLabel}` : "Defer remainder"}
                  </span>
                  <span className="block truncate text-[10px] opacity-75">
                    {isAr ? "المتبقي غير الموزع" : "Unallocated remainder"}
                  </span>
                </span>
                <strong className="shrink-0 font-mono text-xs tabular-nums" dir="ltr">
                  {money(resolution.unallocated)}
                </strong>
              </button>
            )}
          </div>
        );
      })()}

      <div className="space-y-2.5">
        {rows.map((row, index) => {
          const choices = methods.filter(
            (method) => method.id === row.methodId || !used.has(method.id),
          );
          const accounts =
            row.method?.ledgerKind === "CASH"
              ? accountOptions?.cashboxes
              : row.method?.ledgerKind === "WALLET"
                ? accountOptions?.wallets
                : row.method?.ledgerKind === "BANK" || row.method?.ledgerKind === "CARD"
                  ? accountOptions?.banks
                  : undefined;
          const accountValue =
            row.method?.ledgerKind === "CASH" ? row.cashboxId : row.bankAccountId;
          const rowAmountInvalid =
            row.amountNumber <= 0 ||
            resolution.isOverpaid ||
            (row.method?.legacyValue === CUSTOMER_CREDIT_SPLIT_METHOD &&
              resolution.advanceApplied > resolution.availableCustomerCredit + 0.005);
          return (
            <div
              key={row.key}
              className="grid animate-in fade-in-0 slide-in-from-top-2 gap-2 rounded-2xl border border-border/70 bg-card p-2.5 shadow-xs duration-200 sm:grid-cols-[minmax(0,1.15fr)_minmax(8rem,0.85fr)_2.5rem]"
            >
              <PaymentMethodPicker
                context={context}
                methods={toPickerMethods(choices)}
                value={row.methodId || null}
                onChange={(methodId) => {
                  const method = methods.find((candidate) => candidate.id === methodId);
                  const cashboxId =
                    method?.ledgerKind === "CASH"
                      ? (accountOptions?.cashboxes?.[0]?.id ?? null)
                      : null;
                  const bankAccountId =
                    method?.ledgerKind === "WALLET"
                      ? (accountOptions?.wallets?.[0]?.id ?? null)
                      : method?.ledgerKind === "BANK" || method?.ledgerKind === "CARD"
                        ? (accountOptions?.banks?.[0]?.id ?? null)
                        : null;
                  // الصندوق يحتفظ بعملة السطر الحالية؛ البنك/المحفظة يفرض عملته.
                  const fixed = bankAccountId
                    ? splitAccountsFor(method?.ledgerKind, accountOptions).find(
                        (option) => option.id === bankAccountId,
                      )?.currencyCode
                    : null;
                  const nextCurrency =
                    fixed?.trim().toUpperCase() ||
                    row.currencyCode ||
                    suggestedCurrencyFor(method, cashboxId);
                  setLineCurrency(row.key, nextCurrency, {
                    methodId,
                    reference: "",
                    cashboxId,
                    bankAccountId,
                  });
                }}
                disabled={disabled}
                ariaLabel={isAr ? `طريقة الدفع ${index + 1}` : `Payment method ${index + 1}`}
                className="h-11 rounded-xl"
              />
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem] sm:col-span-2">
                <AmountInput
                  ref={index === 0 ? firstAmountRef : undefined}
                  aria-label={isAr ? `مبلغ الطريقة ${index + 1}` : `Amount ${index + 1}`}
                  value={row.amount === "" ? null : Number(row.amount)}
                  onValueChange={(amount) =>
                    update(row.key, {
                      amount: amount == null ? "" : String(amount),
                      autoAmount: false,
                    })
                  }
                  disabled={disabled}
                  decimals={2}
                  min={0}
                  invalid={rowAmountInvalid}
                  placeholder="0.00"
                  data-form-nav
                  showInWords={false}
                  className="h-11 rounded-xl text-base font-black"
                />
                <CurrencySelect
                  value={row.currencyCode ?? baseCurrency}
                  baseCurrency={baseCurrency}
                  onChange={(currencyCode) => setLineCurrency(row.key, currencyCode)}
                  aria-label={isAr ? `عملة الدفعة ${index + 1}` : `Payment currency ${index + 1}`}
                  variant="compact"
                  triggerClassName="h-11 rounded-xl"
                />
              </div>
              {row.currencyCode && row.currencyCode !== baseCurrency && (
                <p className="text-[10px] font-semibold text-muted-foreground sm:col-span-3">
                  {isAr ? "سعر الصرف:" : "Exchange rate:"}{" "}
                  {row.exchangeRate && row.exchangeRate > 0 ? row.exchangeRate : "…"}
                  {row.exchangeRate && row.exchangeRate > 0 ? ` ${baseCurrency}` : ""}
                  {row.exchangeRate && row.exchangeRate > 0 && row.amountNumber > 0 ? (
                    <>
                      {" · "}
                      {isAr ? "المعادل:" : "Equivalent:"}{" "}
                      <span className="tabular-nums" dir="ltr">
                        {money(tenderBaseAmount(row, baseCurrency))} {baseCurrency}
                      </span>
                    </>
                  ) : null}
                  {!(row.exchangeRate && row.exchangeRate > 0) ? (
                    <span className="text-destructive">
                      {" "}
                      {isAr ? "— بانتظار سعر الصرف" : "— waiting for exchange rate"}
                    </span>
                  ) : null}
                </p>
              )}
              <button
                type="button"
                disabled={disabled || rows.length <= 1}
                onClick={() => onChange(lines.filter((line) => line.key !== row.key))}
                className="grid h-11 cursor-pointer place-items-center rounded-xl text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                aria-label={isAr ? "حذف طريقة الدفع" : "Remove payment method"}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>

              {accounts && accounts.length > 1 && (
                <select
                  value={accountValue ?? accounts[0]?.id ?? ""}
                  disabled={disabled}
                  onChange={(event) => {
                    const accountId = event.target.value;
                    if (row.method?.ledgerKind === "CASH") {
                      update(row.key, { cashboxId: accountId });
                      return;
                    }
                    const fixed = accounts
                      .find((account) => account.id === accountId)
                      ?.currencyCode?.trim()
                      .toUpperCase();
                    if (fixed && fixed !== row.currencyCode) {
                      setLineCurrency(row.key, fixed, { bankAccountId: accountId });
                    } else {
                      update(row.key, { bankAccountId: accountId });
                    }
                  }}
                  aria-label={isAr ? "الحساب أو الصندوق" : "Settlement account"}
                  data-form-nav
                  className="h-10 min-w-0 rounded-xl border border-border bg-background px-3 text-xs outline-hidden focus:border-primary sm:col-span-3"
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.label}
                    </option>
                  ))}
                </select>
              )}
              {row.method?.requiresReference && (
                <input
                  value={row.reference ?? ""}
                  disabled={disabled}
                  onChange={(event) => update(row.key, { reference: event.target.value })}
                  placeholder={
                    isAr ? "رقم المرجع / العملية (إلزامي)" : "Reference number (required)"
                  }
                  aria-invalid={!row.reference?.trim()}
                  data-form-nav
                  className="h-10 rounded-xl border border-border bg-background px-3 text-xs outline-hidden focus:border-primary aria-invalid:border-destructive sm:col-span-3"
                />
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        disabled={disabled || used.size >= methods.length}
        onClick={add}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-primary/25 bg-background px-3 text-xs font-bold text-primary transition hover:bg-primary/5 disabled:opacity-40"
      >
        <Plus className="size-4" aria-hidden />
        {isAr ? "إضافة طريقة دفع" : "Add payment method"}
      </button>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/60 sm:grid-cols-5">
        <Summary label={isAr ? "الإجمالي" : "Total"} value={total} />
        <Summary
          label={isAr ? "قنوات الدفع" : "Tenders"}
          value={resolution.tenderPaid}
          tone="success"
        />
        <Summary
          label={isAr ? "من حساب العميل" : "Customer account"}
          value={resolution.advanceApplied}
          tone="credit"
        />
        <Summary
          label={isAr ? "آجل على الحساب" : "Deferred"}
          value={resolution.deferred}
          tone="warning"
        />
        <Summary
          label={isAr ? "غير موزع" : "Unallocated"}
          value={resolution.unallocated}
          tone={resolution.unallocated > 0 ? "danger" : "success"}
        />
      </div>

      {error ? (
        <p
          role="alert"
          className="flex animate-in fade-in-0 slide-in-from-top-1 items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/[0.06] p-2.5 text-[11px] font-bold leading-relaxed text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : (
        <p className="flex items-center gap-1.5 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-2.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {isAr
            ? "التوزيع متوازن، وحد الائتمان محسوب على صافي الآجل بعد تسوية الرصيد."
            : "Balanced split; the credit limit uses net deferred after customer-credit settlement."}
        </p>
      )}
    </section>
  );
}

function splitEditorError(
  resolution: SplitPaymentResolution,
  missingReference: boolean,
  isAr: boolean,
): string | null {
  if (missingReference)
    return isAr
      ? "أكمل رقم المرجع لكل طريقة تتطلبه."
      : "Enter the required reference for each method.";
  switch (resolution.blockingReason) {
    case "split_invalid_amount":
      return isAr
        ? "أدخل مبلغًا أكبر من صفر لكل طريقة."
        : "Enter an amount above zero for every method.";
    case "split_duplicate_method":
      return isAr ? "لا تكرر طريقة الدفع نفسها." : "Do not repeat a payment method.";
    case "split_requires_two_methods":
      return isAr
        ? "أضف طريقتين على الأقل؛ يمكن أن تكون إحداهما من حساب العميل أو آجلًا."
        : "Add at least two methods, including customer credit or deferred payment.";
    case "split_unallocated":
      return isAr
        ? `بقي ${money(resolution.unallocated)} غير موزع. أضفه صراحة إلى طريقة أو إلى آجل على الحساب.`
        : `${money(resolution.unallocated)} is unallocated. Assign it explicitly.`;
    case "overpaid":
      return isAr
        ? "مجموع أجزاء التوزيع يتجاوز إجمالي المستند."
        : "Allocated amounts exceed the document total.";
    case "customer_credit_unavailable":
      return isAr ? "لا يوجد رصيد دائن متاح لهذا العميل." : "No customer credit is available.";
    case "customer_credit_exceeded":
      return isAr
        ? "المبلغ من حساب العميل يتجاوز رصيده الدائن المتاح."
        : "The customer-account amount exceeds available credit.";
    case "customer_required_for_credit":
      return isAr
        ? "اختر عميلًا لاستخدام الرصيد الدائن أو آجل على الحساب."
        : "Select a customer for customer credit or deferred payment.";
    case "credit_customer_locked":
      return isAr
        ? "العميل النقدي النظامي لا يقبل الرصيد أو الآجل."
        : "The system cash customer cannot use credit or deferred payment.";
    case "credit_limit":
      return isAr
        ? `صافي الرصيد بعد العملية ${money(resolution.projectedBalance)} يتجاوز حد الائتمان ${money(Number(resolution.creditLimit ?? 0))}.`
        : `Projected balance ${money(resolution.projectedBalance)} exceeds the credit limit ${money(Number(resolution.creditLimit ?? 0))}.`;
    default:
      return null;
  }
}

function Summary({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "warning" | "success" | "danger" | "credit";
}) {
  return (
    <div className="min-w-0 bg-card p-2.5 text-center">
      <p className="truncate text-[10px] font-semibold text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 truncate font-mono text-xs font-black tabular-nums",
          tone === "warning" && "text-amber-600 dark:text-amber-400",
          tone === "success" && "text-emerald-600 dark:text-emerald-400",
          tone === "danger" && "text-destructive",
          tone === "credit" && "text-teal-600 dark:text-teal-400",
        )}
        dir="ltr"
      >
        {money(value)}
      </p>
    </div>
  );
}
