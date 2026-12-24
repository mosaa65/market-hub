import { useEffect, useMemo } from "react";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  findVesselForCurrency,
  isVesselCurrencyMismatch,
  normalizeCurrencyCode,
  vesselCurrencyMismatchMessage,
  vesselCurrencyOf,
  type VesselLike,
} from "@/lib/payments/vessel-currency";

interface Options {
  /** معرّف طريقة الدفع (catalog id أو legacy value). */
  paymentMethod: string;
  settlement: PaymentSettlementSelection;
  setSettlement: (
    updater: (current: PaymentSettlementSelection) => PaymentSettlementSelection,
  ) => void;
  paymentCurrency: string;
  /** المبلغ النقدي المدفوع فعلًا؛ صفر = لا وعاء مطلوب. */
  cashTender: number;
  disabled?: boolean;
  lang: "ar" | "en";
}

/**
 * يحلّ وعاء الدفع (صندوق/بنك/محفظة) لفاتورة الشراء ويطابقه مع عملة الدفع.
 *
 * بدون هذا الربط، يُرسَل الدفع بالدولار أو السعودي بلا صندوق صريح فيرحّله الخادم
 * إلى الحساب الافتراضي لطريقة الدفع (بالعملة الأساسية) — وهو بالضبط خطأ
 * «اعتبر أنه دُفع بالعملة الأساسية». عند تغيير العملة نختار وعاءً بنفس العملة، ونعيد
 * معرّفه صراحةً ليُرسَل مع الفاتورة، ونمنع الحفظ عند عدم وجود وعاء مطابق.
 */
export function usePurchasePaymentVessel({
  paymentMethod,
  settlement,
  setSettlement,
  paymentCurrency,
  cashTender,
  disabled,
  lang,
}: Options) {
  const { methods } = usePaymentMethodsForContext("purchases");
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const { banks, wallets, defaultBank, defaultWallet } = useCompanyBankAccounts();

  const method =
    methods.find(
      (m) => m.id === (settlement.paymentMethodId || paymentMethod) || m.id === paymentMethod,
    ) ?? methods.find((m) => m.legacyValue === paymentMethod);
  const kind = method?.isCreditTerm
    ? "CREDIT"
    : (method?.ledgerKind ?? (paymentMethod === "cash" ? "CASH" : null));

  const pool = useMemo<ReadonlyArray<VesselLike & { is_default?: boolean | null }>>(
    () =>
      kind === "CASH"
        ? activeCashboxes
        : kind === "WALLET"
          ? wallets
          : kind === "BANK" || kind === "CARD"
            ? banks
            : [],
    [kind, activeCashboxes, wallets, banks],
  );

  const vessel =
    kind === "CASH"
      ? (activeCashboxes.find((b) => b.id === settlement.cashboxId) ?? defaultCashbox ?? null)
      : kind === "WALLET"
        ? (wallets.find((a) => a.id === settlement.bankAccountId) ?? defaultWallet ?? null)
        : kind === "BANK" || kind === "CARD"
          ? (banks.find((a) => a.id === settlement.bankAccountId) ?? defaultBank ?? null)
          : null;

  const currency = normalizeCurrencyCode(paymentCurrency);
  const vesselCurrency = vesselCurrencyOf(vessel);

  // عند تغيّر عملة الدفع أو طريقة الدفع ننتقل لوعاء من نفس النوع بنفس العملة.
  useEffect(() => {
    if (disabled || !vessel || !currency || vesselCurrency === currency || !vesselCurrency) return;
    const match = findVesselForCurrency(pool, currency);
    if (!match) return;
    setSettlement((current) =>
      kind === "CASH"
        ? { ...current, cashboxId: match.id, cashboxName: match.name_ar ?? null }
        : { ...current, bankAccountId: match.id, bankAccountName: match.name_ar ?? null },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency, kind, vessel?.id, vesselCurrency, disabled, pool]);

  const mismatch = cashTender > 0 && isVesselCurrencyMismatch(currency, vessel);
  const mismatchMessage =
    mismatch && vessel && currency ? vesselCurrencyMismatchMessage(lang, vessel, currency) : null;

  return {
    kind,
    vessel,
    vesselCurrency,
    mismatch,
    mismatchMessage,
    /** معرّفات الوعاء المحلول لإرسالها صراحةً مع الفاتورة. */
    cashboxId: kind === "CASH" ? (vessel?.id ?? null) : null,
    bankAccountId:
      kind === "BANK" || kind === "CARD" || kind === "WALLET" ? (vessel?.id ?? null) : null,
  };
}
