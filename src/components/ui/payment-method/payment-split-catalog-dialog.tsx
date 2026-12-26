import { useEffect, useMemo, useState, type RefObject } from "react";
import { Check, Layers } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CUSTOMER_CREDIT_SPLIT_METHOD,
  DEFERRED_SPLIT_METHOD,
  SplitPaymentEditor,
  resolveSplitEditorPayment,
  splitAccountsFor,
  type SplitPaymentAccountOptions,
  type SplitPaymentEditorLine,
  type SplitPaymentMethodOption,
} from "@/components/payments/split-payment-editor";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useCurrencies } from "@/hooks/use-currencies";
import { isSplitAllocationOnly } from "@/lib/payments/split-tenders";
import { tenderBaseAmount, tenderCurrencyBlockReason } from "@/lib/payments/tender-currency";
import { useI18n } from "@/lib/i18n";
import type { PaymentContext } from "@/lib/payments/payment-methods";
import type { PaymentCustomer, PaymentEditBaseline } from "@/lib/payments/payment-rules";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { money } from "@/lib/format";

export interface PaymentSplitTender {
  method: string;
  amount: number;
  payment_method_id: string;
  reference?: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseAmount?: number | null;
  autoAmount?: boolean;
}

interface PaymentSplitCatalogDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  total: number;
  context: PaymentContext;
  initialLines?: SplitPaymentEditorLine[];
  accountOptions?: SplitPaymentAccountOptions;
  defaultCashboxId?: string | null;
  defaultBankAccountId?: string | null;
  defaultWalletAccountId?: string | null;
  /** Enables the split-only من حساب العميل allocation when balance is negative. */
  customer?: PaymentCustomer | null;
  editBaseline?: PaymentEditBaseline | null;
  /** Deferred is available for sales by default; purchase callers opt in explicitly. */
  allowDeferred?: boolean;
  disabled?: boolean;
  /** Legacy caller props retained while every screen uses the shared form scope. */
  navScopeRef?: RefObject<HTMLElement | null>;
  onEnterComplete?: () => void;
  onConfirm: (lines: PaymentSplitTender[]) => void;
}

/** Shared split editor with the same method catalogue, motion and keyboard model as vouchers. */
export function PaymentSplitCatalogDialog({
  open,
  onOpenChange,
  total,
  context,
  initialLines,
  accountOptions,
  defaultCashboxId,
  defaultBankAccountId,
  defaultWalletAccountId,
  customer,
  editBaseline,
  allowDeferred = true,
  disabled = false,
  onConfirm,
}: PaymentSplitCatalogDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const formScopeRef = useFormNavigationScope<HTMLFormElement>();
  const { methods, isLoading } = usePaymentMethodsForContext(context, { includeCredit: true });
  const { baseCurrency } = useCurrencies();
  const editorMethods = useMemo<SplitPaymentMethodOption[]>(() => {
    const options: SplitPaymentMethodOption[] = methods
      .filter((method) => method.legacyValue !== "split")
      .filter((method) => allowDeferred || method.legacyValue !== DEFERRED_SPLIT_METHOD)
      .map((method) => ({
        id: method.id,
        nameAr: method.legacyValue === DEFERRED_SPLIT_METHOD ? "آجل على الحساب" : method.nameAr,
        nameEn:
          method.legacyValue === DEFERRED_SPLIT_METHOD ? "Deferred on account" : method.nameEn,
        legacyValue: method.legacyValue,
        requiresReference: method.requiresReference,
        ledgerKind: method.ledgerKind,
        iconKey: method.iconKey,
      }));
    if (customer && !customer.is_system && Number(customer.balance ?? 0) < 0) {
      const creditIndex = options.findIndex(
        (method) => method.legacyValue === DEFERRED_SPLIT_METHOD,
      );
      options.splice(creditIndex < 0 ? options.length : creditIndex, 0, {
        id: CUSTOMER_CREDIT_SPLIT_METHOD,
        nameAr: "من حساب العميل",
        nameEn: "From customer account",
        legacyValue: CUSTOMER_CREDIT_SPLIT_METHOD,
        ledgerKind: "CREDIT",
        iconKey: "wallet",
        requiresReference: false,
      });
    }
    return options;
  }, [methods, allowDeferred, customer]);

  const [lines, setLines] = useState<SplitPaymentEditorLine[]>([]);

  useEffect(() => {
    if (!open || isLoading) return;
    const validInitial = (initialLines ?? []).filter((line) =>
      editorMethods.some((method) => method.id === line.methodId),
    );
    const firstMethod =
      editorMethods.find((method) => method.legacyValue === "cash") ??
      editorMethods.find(
        (method) => !["credit", CUSTOMER_CREDIT_SPLIT_METHOD].includes(method.legacyValue),
      );
    setLines(
      validInitial.length
        ? validInitial.map((line) => {
            const method = editorMethods.find((candidate) => candidate.id === line.methodId);
            return {
              ...line,
              // Never seed or re-seed the document total. autoAmount is legacy metadata only.
              amount: line.amount,
              cashboxId:
                line.cashboxId ?? (method?.ledgerKind === "CASH" ? defaultCashboxId : undefined),
              bankAccountId:
                line.bankAccountId ??
                (method?.ledgerKind === "WALLET"
                  ? defaultWalletAccountId
                  : method?.ledgerKind === "BANK" || method?.ledgerKind === "CARD"
                    ? defaultBankAccountId
                    : undefined),
            };
          })
        : firstMethod
          ? [
              {
                key: crypto.randomUUID(),
                methodId: firstMethod.id,
                amount: "",
                cashboxId: firstMethod.ledgerKind === "CASH" ? defaultCashboxId : undefined,
                bankAccountId:
                  firstMethod.ledgerKind === "WALLET"
                    ? defaultWalletAccountId
                    : firstMethod.ledgerKind === "BANK" || firstMethod.ledgerKind === "CARD"
                      ? defaultBankAccountId
                      : undefined,
              },
            ]
          : [],
    );
  }, [
    open,
    isLoading,
    initialLines,
    editorMethods,
    defaultCashboxId,
    defaultBankAccountId,
    defaultWalletAccountId,
  ]);

  const resolution = useMemo(
    () =>
      resolveSplitEditorPayment({
        total,
        lines,
        methods: editorMethods,
        customer,
        allowDeferredWithoutCustomer: context === "purchases",
        editBaseline,
        baseCurrency,
      }),
    [total, lines, editorMethods, customer, context, editBaseline, baseCurrency],
  );
  // E6: كل جزء يمر على وعاء يحتاج عملة صريحة وسعراً فعّالاً ويطابق عملة البنك الثابتة.
  const currencyBlockReason = useMemo(
    () =>
      tenderCurrencyBlockReason(
        lines.map((line) => {
          const method = editorMethods.find((candidate) => candidate.id === line.methodId);
          const account = line.bankAccountId
            ? splitAccountsFor(method?.ledgerKind, accountOptions).find(
                (option) => option.id === line.bankAccountId,
              )
            : undefined;
          return {
            amount: line.amount,
            currencyCode: line.currencyCode,
            exchangeRate: line.exchangeRate,
            label: isAr ? method?.nameAr : (method?.nameEn ?? method?.nameAr),
            isTender: Boolean(method) && !isSplitAllocationOnly(method?.legacyValue),
            fixedCurrencyVessel: account
              ? { id: account.id, name_ar: account.label, currency_code: account.currencyCode }
              : null,
          };
        }),
        baseCurrency,
        isAr ? "ar" : "en",
      ),
    [lines, editorMethods, accountOptions, baseCurrency, isAr],
  );
  const referencesValid = lines.every((line) => {
    const method = editorMethods.find((candidate) => candidate.id === line.methodId);
    return !method?.requiresReference || Boolean(line.reference?.trim());
  });
  const canConfirm = resolution.payable && referencesValid && !currencyBlockReason && !disabled;

  const confirm = () => {
    if (!canConfirm) return;
    onConfirm(
      lines.map((line) => {
        const method = editorMethods.find((candidate) => candidate.id === line.methodId)!;
        return {
          method: method.legacyValue,
          amount: Math.round(Number(line.amount) * 100) / 100,
          payment_method_id: method.id,
          reference: line.reference?.trim() || undefined,
          cashboxId:
            line.cashboxId ??
            (method.ledgerKind === "CASH" ? accountOptions?.cashboxes?.[0]?.id : null),
          bankAccountId:
            line.bankAccountId ??
            (method.ledgerKind === "WALLET"
              ? accountOptions?.wallets?.[0]?.id
              : method.ledgerKind === "BANK" || method.ledgerKind === "CARD"
                ? accountOptions?.banks?.[0]?.id
                : null),
          currencyCode: line.currencyCode ?? null,
          exchangeRate: line.exchangeRate ?? null,
          baseAmount: tenderBaseAmount(line, baseCurrency),
          autoAmount: false,
        };
      }),
    );
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92dvh] max-w-3xl gap-0 overflow-hidden rounded-3xl p-0"
        dir={isAr ? "rtl" : "ltr"}
      >
        <DialogHeader className="border-b border-border/60 bg-gradient-to-b from-primary/[0.09] to-transparent px-4 py-4 text-start sm:px-5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl border border-primary/15 bg-primary/10 text-primary">
              <Layers className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-base font-black">
                {isAr ? "توزيع الدفع على طرق المنشأة" : "Split across configured methods"}
              </DialogTitle>
              <DialogDescription className="mt-1 text-[11px]">
                {isAr
                  ? "قنوات الدفع، رصيد العميل والآجل في توزيع واحد واضح"
                  : "Tenders, customer credit and deferred amounts in one clear allocation"}
              </DialogDescription>
            </div>
            <span
              className="ms-7 shrink-0 rounded-xl border border-border/60 bg-background px-3 py-1.5 font-mono text-xs font-black tabular-nums"
              dir="ltr"
            >
              {money(total)}
            </span>
          </div>
        </DialogHeader>

        <form
          ref={formScopeRef}
          data-form-nav-scope
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            confirm();
          }}
          className="flex min-h-0 flex-col"
        >
          <div className="max-h-[calc(92dvh-11rem)] overflow-y-auto overscroll-contain p-3 sm:p-4">
            <SplitPaymentEditor
              total={total}
              lines={lines}
              methods={editorMethods}
              context={context}
              accountOptions={accountOptions}
              customer={customer}
              editBaseline={editBaseline}
              onChange={setLines}
              disabled={disabled || isLoading}
              lang={isAr ? "ar" : "en"}
            />
          </div>
          <div className="bg-background px-3 pb-3 sm:px-4 sm:pb-4">
            {currencyBlockReason ? (
              <p
                role="alert"
                className="mb-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] font-semibold text-destructive"
              >
                {currencyBlockReason}
              </p>
            ) : null}
            <VoucherFormActions
              onCancel={() => onOpenChange(false)}
              submitLabel={isAr ? "اعتماد التوزيع" : "Apply split"}
              cancelLabel={isAr ? "إلغاء" : "Cancel"}
              disabled={!canConfirm}
              submitIcon={<Check className="size-4" aria-hidden />}
            />
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
