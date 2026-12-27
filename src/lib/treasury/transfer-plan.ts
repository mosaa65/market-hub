/**
 * E5 — تحقق نافذة التحويل المالي قبل الإرسال (يكمل Y2 وY7 وY9 على الواجهة).
 *
 * الخادم هو الحكم النهائي؛ هذه الدالة النقية تمنع ما سيرفضه حتماً وتحسب ما
 * يخرج من المصدر بكل عملة لعرض «الرصيد المتاح» قبل التأكيد:
 *
 *   - Y2: التحويل إلى الوعاء نفسه مسموح فقط صرافةً (عملتان مختلفتان).
 *   - Y9: العمولة على المرسل تخرج من المصدر بعملتها، وعلى المستلم من الوجهة
 *     ولا يجوز أن تساوي المبلغ الوارد أو تتجاوزه بالعملة نفسها، وعلى طرف ثالث
 *     بلا أثر محاسبي.
 *   - Y7: يُحسب المطلوب من المصدر لكل عملة (المبلغ + عمولة المرسل) ويُقارن
 *     بالرصيد المتاح من الأستاذ (Y11) للتنبيه فقط؛ سياسة الرصيد السالب في الخادم.
 */

export type FeeBorneBy = "sender" | "receiver" | "third_party";

export interface TransferPlanInput {
  fromKey: string;
  toKey: string;
  fromCurrency: string;
  toCurrency: string;
  amount: number | null;
  toAmount: number | null;
  feeAmount: number | null;
  feeBorneBy: FeeBorneBy;
  /** رصيد المصدر من الأستاذ لكل عملة؛ undefined إن لم يُحمَّل. */
  sourceAvailable?: ReadonlyMap<string, number>;
}

export type TransferIssue =
  | "missing-vessel"
  | "same-vessel-same-currency"
  | "amount-required"
  | "to-amount-required"
  | "fee-negative"
  | "receiver-fee-exceeds-amount";

export interface TransferShortfall {
  side: "source" | "target";
  currencyCode: string;
  required: number;
  available: number;
}

export interface TransferPlan {
  valid: boolean;
  issues: TransferIssue[];
  isExchange: boolean;
  sameVessel: boolean;
  /** عملة العمولة الفعلية (null بلا عمولة أو على طرف ثالث). */
  feeCurrency: string | null;
  /** المطلوب من المصدر لكل عملة. */
  sourceOutflow: Map<string, number>;
  /** تنبيهات تجاوز الرصيد المتاح (لا تمنع الإرسال). */
  shortfalls: TransferShortfall[];
}

const pos = (n: number | null | undefined) => (Number.isFinite(Number(n)) ? Number(n) : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const norm = (c: string) => c.trim().toUpperCase();

export function planTransfer(input: TransferPlanInput): TransferPlan {
  const issues: TransferIssue[] = [];
  const fromCurrency = norm(input.fromCurrency || "");
  const toCurrency = norm(input.toCurrency || "");
  const amount = pos(input.amount);
  const toAmount = pos(input.toAmount);
  const fee = pos(input.feeAmount);

  if (!input.fromKey || !input.toKey) issues.push("missing-vessel");
  const isExchange = Boolean(fromCurrency && toCurrency && fromCurrency !== toCurrency);
  const sameVessel = Boolean(input.fromKey) && input.fromKey === input.toKey;
  if (sameVessel && !isExchange) issues.push("same-vessel-same-currency");
  if (amount <= 0) issues.push("amount-required");
  if (isExchange && toAmount <= 0) issues.push("to-amount-required");
  if (fee < 0) issues.push("fee-negative");

  const feeCurrency =
    fee > 0 && input.feeBorneBy !== "third_party"
      ? input.feeBorneBy === "receiver"
        ? toCurrency
        : fromCurrency
      : null;
  const incoming = isExchange ? toAmount : amount;
  if (feeCurrency && input.feeBorneBy === "receiver" && fee >= incoming && incoming > 0) {
    issues.push("receiver-fee-exceeds-amount");
  }

  const sourceOutflow = new Map<string, number>();
  if (fromCurrency && amount > 0) sourceOutflow.set(fromCurrency, round2(amount));
  if (feeCurrency && input.feeBorneBy === "sender") {
    sourceOutflow.set(feeCurrency, round2((sourceOutflow.get(feeCurrency) ?? 0) + fee));
  }

  const shortfalls: TransferShortfall[] = [];
  if (input.sourceAvailable) {
    for (const [currencyCode, required] of sourceOutflow) {
      const available = round2(input.sourceAvailable.get(currencyCode) ?? 0);
      if (required - available > 0.005) {
        shortfalls.push({ side: "source", currencyCode, required, available });
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    isExchange,
    sameVessel,
    feeCurrency,
    sourceOutflow,
    shortfalls,
  };
}

/** رسائل عربية للمشكلات المانعة. */
export const TRANSFER_ISSUE_AR: Record<TransferIssue, string> = {
  "missing-vessel": "اختر الوعاء المصدر والوجهة",
  "same-vessel-same-currency":
    "التحويل إلى الوعاء نفسه مسموح فقط صرافةً: اختر عملة دخول مختلفة عن عملة الخروج",
  "amount-required": "أدخل مبلغ التحويل",
  "to-amount-required": "أدخل مبلغ الوجهة لتحويل الصرافة",
  "fee-negative": "العمولة لا يمكن أن تكون سالبة",
  "receiver-fee-exceeds-amount": "عمولة المستلم لا يمكن أن تساوي المبلغ الوارد أو تتجاوزه",
};
