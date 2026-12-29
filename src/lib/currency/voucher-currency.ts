/**
 * حسابات وتحويل عملات سندات القبض والصرف — مصدر واحد للنموذج المشترك وجميع السندات.
 *
 * القاعدة المعتمدة في النظام (Frontend + NestJS Backend):
 *   - أرصدة العملاء والموردين ومتبقي الفواتير مخزّنة دائماً بالعملة الأساسية (baseCurrency).
 *   - المبلغ المدخل في السند يُرسَل بعملة السند المختارة (selectedCurrency).
 *   - سعر الصرف الفعّال: 1 وحدة من selectedCurrency = rate من baseCurrency.
 *     مثال: 1 SAR = 140 YER ⇒ المستحق 105,000 YER = 750 SAR، ودفعة 100 SAR = 14,000 YER.
 */
import { FALLBACK_BASE_CURRENCY } from "./base-currency";
import { fromBase, normCurrency, round2, toBase } from "./purchase-currency";

export interface VoucherCurrencyContext {
  /** العملة الأساسية للمنشأة (مثلاً YER). */
  baseCode: string;
  /** العملة المختارة حالياً في السند (مثلاً SAR / USD / YER). */
  selectedCode: string;
  /** هل العملة المختارة تختلف عن العملة الأساسية؟ */
  isForeign: boolean;
  /** سعر الصرف (1 selected = rate base). عند العملة الأساسية = 1. */
  rate: number;
  /** هل سعر الصرف صالح وجاهز؟ (لعملة أساسية دائماً true). */
  rateReady: boolean;
}

/**
 * يبني سياق عملة السند بشكل موحّد ويمنع استخدام rate=1 كقيمة وهمية
 * عندما تكون العملة أجنبية ولم يصل سعر الصرف بعد.
 */
export function resolveVoucherCurrencyContext(input: {
  selectedCurrencyCode?: string | null;
  baseCurrency?: string | null;
  exchangeRate?: number | null;
  rateReady?: boolean;
}): VoucherCurrencyContext {
  const baseCode = normCurrency(input.baseCurrency, FALLBACK_BASE_CURRENCY);
  const selectedCode = normCurrency(input.selectedCurrencyCode, baseCode);
  const isForeign = selectedCode !== baseCode;

  if (!isForeign) {
    return {
      baseCode,
      selectedCode: baseCode,
      isForeign: false,
      rate: 1,
      rateReady: true,
    };
  }

  const parsedRate = Number(input.exchangeRate);
  const hasPositiveRate = Number.isFinite(parsedRate) && parsedRate > 0;
  const rateReady = (input.rateReady ?? hasPositiveRate) && hasPositiveRate;

  return {
    baseCode,
    selectedCode,
    isForeign: true,
    rate: rateReady ? parsedRate : 0,
    rateReady,
  };
}

/** هامش التقريب المقبول بالعملة الأساسية لمطابقة دفع كامل محوَّل من عملة أجنبية. */
export function voucherRoundingTolerance(ctx: VoucherCurrencyContext): number {
  if (!ctx.isForeign || !ctx.rateReady) return 0.01;
  return round2(Math.max(0.01, ctx.rate * 0.005));
}

/** تحويل مبلغ محفوظ بالعملة الأساسية (رصيد عميل/مورد/متبقي فاتورة) إلى العملة المختارة. */
export function convertBaseToVoucherCurrency(
  baseAmount: number,
  ctx: VoucherCurrencyContext,
): number | null {
  const safeBase = Number.isFinite(baseAmount) ? baseAmount : 0;
  if (!ctx.isForeign) return round2(safeBase);
  if (!ctx.rateReady || !(ctx.rate > 0)) return null;
  return fromBase(safeBase, ctx.rate);
}

/** تحويل المبلغ المدخل بعملة السند إلى العملة الأساسية. */
export function convertVoucherAmountToBase(
  enteredAmount: number,
  ctx: VoucherCurrencyContext,
): number | null {
  const safeAmount = Number.isFinite(enteredAmount) ? enteredAmount : 0;
  if (!ctx.isForeign) return round2(safeAmount);
  if (!ctx.rateReady || !(ctx.rate > 0)) return null;
  return toBase(safeAmount, ctx.rate);
}

/**
 * يحوّل المبلغ المدخل بعملة السند إلى ما يعادله بالعملة الأساسية، مع منع بقاء
 * فرق تقريب صغير (مثل 0.60 ر.ي) عند سداد كامل المبلغ المستحق بعملة أجنبية.
 */
export function computeVoucherSettlementInBase(input: {
  enteredAmount: number;
  ctx: VoucherCurrencyContext;
  /** الرصيد/المتبقي المرجعي بالعملة الأساسية لمطابقة الإقفال الكامل عند الحاجة. */
  referenceBaseAmount?: number | null;
  /** هل يُطابَق المبلغ مع المرجع إذا كان الفرق ضمن هامش تقريب وحدة واحدة؟ */
  snapToReference?: boolean;
}): number | null {
  const { enteredAmount, ctx, referenceBaseAmount, snapToReference = true } = input;
  const converted = convertVoucherAmountToBase(enteredAmount, ctx);
  if (converted == null) return null;

  if (
    snapToReference &&
    ctx.isForeign &&
    referenceBaseAmount != null &&
    referenceBaseAmount > 0
  ) {
    const tol = voucherRoundingTolerance(ctx);
    if (Math.abs(converted - referenceBaseAmount) <= tol) {
      return round2(referenceBaseAmount);
    }
  }

  return converted;
}

/**
 * يتحقق إن كان المبلغ المدخل بعملة السند يتجاوز سقفاً محدداً بالعملة الأساسية
 * (مثل متبقي الفاتورة أو الرصيد الدائن المتاح)، مع مراعاة هامش التقريب للعملات الأجنبية.
 */
export function isAmountExceedingBaseLimit(
  enteredAmount: number,
  maxBaseAmount: number,
  ctx: VoucherCurrencyContext,
): boolean {
  if (!(enteredAmount > 0)) return false;
  const baseEquivalent = convertVoucherAmountToBase(enteredAmount, ctx);
  if (baseEquivalent == null) return false;
  const tol = voucherRoundingTolerance(ctx);
  return baseEquivalent > round2(maxBaseAmount) + tol;
}
