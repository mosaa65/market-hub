import { formatAmountNumber } from "@/lib/format-preferences";
/**
 * أدوات عرض التقارير بعملة مختلفة (Presentation Currency).
 *
 * القاعدة: التقارير تُجمَّع بالأساسي دائماً؛ عرضها بعملة أخرى هو تحويل عرض فقط
 * (المبلغ بالأساسي ×/÷ السعر) دون تغيير البيانات المخزّنة.
 */

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * يحوّل مبلغاً من العملة الأساسية إلى عملة العرض.
 * - إذا كانت عملة العرض = الأساسية: يُعاد المبلغ كما هو.
 * - وإلا يُضرب في سعر التحويل (1 وحدة أجنبية = rate من الأساسية) → المبلغ الأجنبي = الأساسي / rate.
 *
 * المعنى المتّبع في النظام: rate = عدد وحدات الأساسية لكل وحدة من العملة الأجنبية
 * (USD→YER = 2650). لذا التحويل للأجنبي = base / rate، وللأساسي = foreign × rate.
 */
export function convertBaseToDisplay(
  baseAmount: number,
  rate: number,
  isSameCurrency: boolean,
): number {
  if (isSameCurrency) return round2(baseAmount);
  if (!(rate > 0)) return NaN;
  return round2(baseAmount / rate);
}

/** يحوّل مبلغاً بعملة أجنبية إلى العملة الأساسية. */
export function convertForeignToBase(foreignAmount: number, rate: number): number {
  if (!(rate > 0)) return NaN;
  return round2(foreignAmount * rate);
}

/** نص عرض «أصلي ≈ أساسي» عند اختلاف العملتين. */
export function formatCurrencyPair(args: {
  original: number;
  currencyCode: string;
  baseEquivalent: number;
  baseCurrency: string;
  isSameCurrency: boolean;
  formatNumber?: (n: number) => string;
}): string {
  const fmt = args.formatNumber ?? ((n: number) => formatAmountNumber(n));
  if (args.isSameCurrency) {
    return `${fmt(args.original)} ${args.currencyCode}`;
  }
  return `${fmt(args.original)} ${args.currencyCode} ≈ ${fmt(args.baseEquivalent)} ${args.baseCurrency}`;
}
