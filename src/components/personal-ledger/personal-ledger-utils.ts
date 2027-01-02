import { money } from "@/lib/format";
import {
  convertVoucherAmountToBase,
  resolveVoucherCurrencyContext,
} from "@/lib/currency/voucher-currency";
import { COUNTRIES, DEFAULT_COUNTRY, type Country } from "@/lib/country-data";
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

export function personalLastMovementDate(
  party: PersonalLedgerParty | null | undefined,
  currencyCode?: string,
): string | null {
  if (!party) return null;
  if (currencyCode) {
    return personalBalanceFor(party, currencyCode).lastMovementDate ?? null;
  }
  const dates = party.balances
    .map((b) => b.lastMovementDate)
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates.length ? dates[dates.length - 1] : null;
}

export interface PersonalPartyMetrics {
  total: number;
  activeCount: number;
  inactiveCount: number;
  receivable: number;
  receivableCount: number;
  payable: number;
  payableCount: number;
  settledCount: number;
  net: number;
}

export function computePersonalPartyMetrics(
  parties: PersonalLedgerParty[],
  currencyCode: string,
): PersonalPartyMetrics {
  let activeCount = 0;
  let receivable = 0;
  let receivableCount = 0;
  let payable = 0;
  let payableCount = 0;
  let settledCount = 0;

  for (const party of parties) {
    if (party.is_active) activeCount += 1;
    const balance = personalBalanceFor(party, currencyCode);
    receivable += balance.receivable;
    payable += balance.payable;
    if (balance.receivable > 0.005) receivableCount += 1;
    if (balance.payable > 0.005) payableCount += 1;
    if (Math.abs(balance.net) <= 0.005) settledCount += 1;
  }

  return {
    total: parties.length,
    activeCount,
    inactiveCount: parties.length - activeCount,
    receivable,
    receivableCount,
    payable,
    payableCount,
    settledCount,
    net: receivable - payable,
  };
}

export interface PersonalVoucherMetrics {
  totalAmount: number;
  totalCount: number;
  payments: number;
  paymentCount: number;
  receipts: number;
  receiptCount: number;
  openingCount: number;
  reversedCount: number;
  receivable: number;
  receivableCount: number;
  payable: number;
  payableCount: number;
}

export function computePersonalVoucherMetrics(
  vouchers: PersonalLedgerVoucher[],
  parties: PersonalLedgerParty[],
  currencyCode: string,
): PersonalVoucherMetrics {
  const inCurrency = vouchers.filter((row) => row.currency_code === currencyCode);
  const posted = inCurrency.filter((row) => row.status === "POSTED");
  const receipts = posted.filter((row) => row.voucher_type === "RECEIPT");
  const payments = posted.filter((row) => row.voucher_type === "PAYMENT");
  const openingCount = inCurrency.filter((row) => row.voucher_type === "OPENING").length;
  const reversedCount = inCurrency.filter((row) => row.status === "REVERSED").length;

  let receivable = 0;
  let receivableCount = 0;
  let payable = 0;
  let payableCount = 0;
  for (const party of parties) {
    const balance = personalBalanceFor(party, currencyCode);
    receivable += balance.receivable;
    payable += balance.payable;
    if (balance.receivable > 0.005) receivableCount += 1;
    if (balance.payable > 0.005) payableCount += 1;
  }

  return {
    totalAmount: posted.reduce((sum, row) => sum + (Number(row.amount) || 0), 0),
    totalCount: posted.length,
    payments: payments.reduce((sum, row) => sum + (Number(row.amount) || 0), 0),
    paymentCount: payments.length,
    receipts: receipts.reduce((sum, row) => sum + (Number(row.amount) || 0), 0),
    receiptCount: receipts.length,
    openingCount,
    reversedCount,
    receivable,
    receivableCount,
    payable,
    payableCount,
  };
}

export function parsePersonalPhone(raw?: string | null): { country: Country; local: string } {
  if (!raw || !raw.trim()) {
    return { country: DEFAULT_COUNTRY, local: "" };
  }
  const clean = raw.trim();
  for (const c of COUNTRIES) {
    if (clean.startsWith(c.dialCode)) {
      return { country: c, local: clean.slice(c.dialCode.length).trim() };
    }
  }
  for (const c of COUNTRIES) {
    const dialNoPlus = c.dialCode.replace("+", "");
    if (clean.startsWith("00" + dialNoPlus)) {
      return { country: c, local: clean.slice(("00" + dialNoPlus).length).trim() };
    }
    if (clean.startsWith(dialNoPlus) && clean.length >= dialNoPlus.length + 6) {
      return { country: c, local: clean.slice(dialNoPlus.length).trim() };
    }
  }
  return { country: DEFAULT_COUNTRY, local: clean };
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

export interface PersonalOpeningLeg {
  role: "PARTY" | "CAPITAL";
  side: "DEBIT" | "CREDIT";
  amount: number;
  baseAmount: number | null;
}

export interface PersonalOpeningPreview {
  side: "RECEIVABLE" | "PAYABLE";
  currencyCode: string;
  baseCurrency: string;
  isForeign: boolean;
  rateReady: boolean;
  exchangeRate: number;
  amount: number;
  baseEquivalent: number | null;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  balanced: boolean;
  partyLeg: PersonalOpeningLeg;
  capitalLeg: PersonalOpeningLeg;
}

/**
 * يحسب القيد الافتتاحي الموازن للدفتر الشخصي (الطرف مقابل رأس المال الشخصي الموازن)
 * والمقابل بالعملة الأساسية باستخدام نفس قواعد عملات سندات القبض والصرف.
 */
export function buildPersonalOpeningPreview(input: {
  amount: number;
  side: "RECEIVABLE" | "PAYABLE";
  currencyCode: string;
  baseCurrency: string;
  exchangeRate: number | null;
  rateReady: boolean;
}): PersonalOpeningPreview | null {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return null;

  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: input.currencyCode,
    baseCurrency: input.baseCurrency,
    exchangeRate: input.exchangeRate,
    rateReady: input.rateReady,
  });

  const baseEquivalent = convertVoucherAmountToBase(amount, ctx);
  const isReceivable = input.side === "RECEIVABLE";
  const partyLeg: PersonalOpeningLeg = {
    role: "PARTY",
    side: isReceivable ? "DEBIT" : "CREDIT",
    amount,
    baseAmount: baseEquivalent,
  };
  const capitalLeg: PersonalOpeningLeg = {
    role: "CAPITAL",
    side: isReceivable ? "CREDIT" : "DEBIT",
    amount,
    baseAmount: baseEquivalent,
  };
  const totalDebit =
    (partyLeg.side === "DEBIT" ? amount : 0) + (capitalLeg.side === "DEBIT" ? amount : 0);
  const totalCredit =
    (partyLeg.side === "CREDIT" ? amount : 0) + (capitalLeg.side === "CREDIT" ? amount : 0);
  const difference = Math.round((totalDebit - totalCredit) * 100) / 100;

  return {
    side: input.side,
    currencyCode: ctx.selectedCode,
    baseCurrency: ctx.baseCode,
    isForeign: ctx.isForeign,
    rateReady: ctx.rateReady,
    exchangeRate: ctx.rate,
    amount,
    baseEquivalent,
    totalDebit,
    totalCredit,
    difference,
    balanced: difference === 0,
    partyLeg,
    capitalLeg,
  };
}
