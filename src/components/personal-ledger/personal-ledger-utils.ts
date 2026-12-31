import { money } from "@/lib/format";
import type {
  PersonalLedgerBalance,
  PersonalLedgerParty,
  PersonalLedgerVoucher,
} from "@/lib/personal-ledger/types";

export function personalMoney(amount: number, currencyCode: string): string {
  return money(Number(amount) || 0, currencyCode);
}

export function personalBalanceFor(
  party: PersonalLedgerParty | null | undefined,
  currencyCode: string,
): PersonalLedgerBalance {
  return (
    party?.balances.find((balance) => balance.currencyCode === currencyCode) ?? {
      currencyCode,
      net: 0,
      receivable: 0,
      payable: 0,
    }
  );
}

/** وصف الحركة: التصنيف القديم إن وُجد، وإلا نوع السند نفسه (قبض/صرف). */
export function personalMovementLabel(
  voucher: Pick<PersonalLedgerVoucher, "relation_type" | "voucher_type">,
  ar: boolean,
) {
  if (voucher.relation_type) return personalRelationLabel(voucher.relation_type, ar);
  if (voucher.voucher_type === "RECEIPT") return ar ? "قبض" : "Receipt";
  if (voucher.voucher_type === "PAYMENT") return ar ? "صرف" : "Payment";
  return ar ? "رصيد افتتاحي" : "Opening balance";
}

export function personalRelationLabel(
  relation: NonNullable<PersonalLedgerVoucher["relation_type"]>,
  ar: boolean,
) {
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

/** اسم طريقة الدفع كما حُفظ من الكتالوج، أو التسمية القديمة للسندات السابقة. */
export function personalVoucherMethodLabel(
  voucher: Pick<PersonalLedgerVoucher, "payment_method" | "payment_method_name" | "voucher_type">,
  ar: boolean,
): string {
  if (voucher.voucher_type === "OPENING") return "—";
  if (voucher.payment_method_name) return voucher.payment_method_name;
  return voucher.payment_method ? personalMethodLabel(voucher.payment_method, ar) : "—";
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

/** نفس قاعدة الخادم: الصرف يزيد صافي ما للمالك عند الجهة، والقبض ينقصه. */
export function personalNetEffect(voucherType: "RECEIPT" | "PAYMENT", amount: number): number {
  const value = Number(amount) || 0;
  return voucherType === "PAYMENT" ? value : -value;
}

export interface PersonalVoucherPreview {
  after: number;
  tone: "owner" | "party" | "settled";
  labelAr: string;
  labelEn: string;
}

/** معاينة الرصيد بعد السند بنفس العملة، دون جمع عملات مختلفة. */
export function personalVoucherPreview(
  currentNet: number,
  voucherType: "RECEIPT" | "PAYMENT",
  amount: number,
): PersonalVoucherPreview | null {
  if (!(amount > 0)) return null;
  const after =
    Math.round(((Number(currentNet) || 0) + personalNetEffect(voucherType, amount)) * 1e6) / 1e6;
  if (Math.abs(after) < 0.00005)
    return {
      after: 0,
      tone: "settled",
      labelAr: "الرصيد بعد السند: مسدَّد",
      labelEn: "Balance after voucher: settled",
    };
  return after > 0
    ? {
        after,
        tone: "owner",
        labelAr: "بعد السند: لك عنده",
        labelEn: "After voucher: due to owner",
      }
    : {
        after,
        tone: "party",
        labelAr: "بعد السند: له عندك",
        labelEn: "After voucher: due to party",
      };
}
