import { getCurrencySymbol } from "@/lib/currencies";
import { formatSystemNumber } from "@/lib/format-preferences";
import type { PersonalLedgerBalance, PersonalLedgerParty, PersonalLedgerVoucher } from "@/lib/personal-ledger/types";

export function personalMoney(amount: number, currencyCode: string): string {
  return `${formatSystemNumber(Number(amount) || 0)} ${getCurrencySymbol(currencyCode)}`;
}

export function personalBalanceFor(
  party: PersonalLedgerParty | null | undefined,
  currencyCode: string,
): PersonalLedgerBalance {
  return (
    party?.balances.find((balance) => balance.currencyCode === currencyCode) ?? {
      currencyCode,
      receivable: 0,
      payable: 0,
    }
  );
}

export function personalRelationLabel(relation: PersonalLedgerVoucher["relation_type"], ar: boolean) {
  const labels = {
    LOAN_GIVEN: ["سلفة / قرض للغير", "Loan given"],
    LOAN_RECEIVED: ["قرض مستلم / مبلغ واجب رده", "Loan received / amount payable"],
    FUNDS_HELD: ["مبلغ محفوظ لصاحبه", "Funds held for their owner"],
    REPAYMENT_RECEIVED: ["تحصيل من مدين", "Repayment received"],
    REPAYMENT_PAID: ["سداد مبلغ مستحق", "Repayment paid"],
    FUNDS_RETURNED: ["رد مبلغ محفوظ لصاحبه", "Held funds returned"],
    OPENING_RECEIVABLE: ["رصيد افتتاحي لك عند الطرف", "Opening amount due to owner"],
    OPENING_PAYABLE: ["رصيد افتتاحي للطرف عندك", "Opening amount due to party"],
  } as const;
  return labels[relation][ar ? 0 : 1];
}

export function personalMethodLabel(method: PersonalLedgerVoucher["payment_method"], ar: boolean) {
  if (method === "BANK") return ar ? "تحويل بنكي" : "Bank transfer";
  if (method === "WALLET") return ar ? "محفظة إلكترونية" : "E-wallet";
  if (method === "OTHER") return ar ? "أخرى" : "Other";
  return ar ? "نقدًا" : "Cash";
}

export function personalVoucherTypeLabel(type: PersonalLedgerVoucher["voucher_type"], ar: boolean) {
  if (type === "RECEIPT") return ar ? "سند قبض شخصي" : "Personal receipt";
  if (type === "PAYMENT") return ar ? "سند صرف شخصي" : "Personal payment";
  return ar ? "رصيد افتتاحي" : "Opening balance";
}
