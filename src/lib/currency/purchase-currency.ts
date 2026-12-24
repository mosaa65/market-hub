/**
 * حسابات العملة في المشتريات — مصدر واحد للشراء السريع والفاتورة الكاملة وتفاصيل الفاتورة.
 *
 * القاعدة: قيم الفاتورة المحفوظة (الإجمالي، المدفوع، المتبقي، تكلفة المخزون) بالعملة
 * الأساسية دائمًا. عملة المستند وعملة الدفع مجرد طبقة إدخال/عرض تُحوَّل بسعر صرف مجمّد.
 * مقدار الوحدة الواحدة من العملة الأجنبية بالعملة الأساسية = rate.
 */

export const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;

const normRate = (rate: number | null | undefined): number => {
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

export const normCurrency = (code: string | null | undefined, fallback = ""): string =>
  (code ?? "").trim().toUpperCase() || fallback.trim().toUpperCase();

/** مبلغ بعملة أجنبية → الأساسي. */
export function toBase(amount: number, rate: number | null | undefined): number {
  return round2((Number(amount) || 0) * normRate(rate));
}

/** مبلغ بالأساسي → عملة أجنبية. */
export function fromBase(baseAmount: number, rate: number | null | undefined): number {
  return round2((Number(baseAmount) || 0) / normRate(rate));
}

/**
 * إجمالي المستند بالأساسي بنفس تقريب الخادم: تُحوَّل تكلفة الوحدة أولًا ثم يُضرب في الكمية،
 * ويُحوَّل الخصم منفصلًا. هذا يمنع فرق القروش الذي يجعل السداد «الكامل» يبقي متبقيًا.
 */
export function documentTotalInBase(
  lines: ReadonlyArray<{ quantity: number; unitPrice: number }>,
  discount: number,
  rate: number | null | undefined,
): number {
  const r = normRate(rate);
  const subtotal = lines.reduce((sum, line) => {
    const unitBase =
      r === 1 ? Number(line.unitPrice) || 0 : round2((Number(line.unitPrice) || 0) * r);
    return round2(sum + round2((Number(line.quantity) || 0) * unitBase));
  }, 0);
  const discountBase = r === 1 ? round2(discount) : round2((Number(discount) || 0) * r);
  return round2(Math.max(0, subtotal - discountBase));
}

/**
 * المدفوع بالأساسي من مبلغ بعملة الدفع. إذا كان الفرق عن الإجمالي أقل من وحدة تقريب
 * واحدة في عملة الدفع فالدفع كامل ويُعتمد الإجمالي حرفيًا (لا متبقٍ وهمي 0.01).
 */
export function paidInBase(
  paidOriginal: number,
  rate: number | null | undefined,
  totalBase: number,
): number {
  const r = normRate(rate);
  const base = toBase(paidOriginal, r);
  const tolerance = round2(Math.max(0.01, r * 0.005));
  if (totalBase > 0 && Math.abs(base - totalBase) <= tolerance) return round2(totalBase);
  return Math.min(round2(totalBase), base);
}

export interface PurchaseTenderLeg {
  methodLabel: string;
  vesselName?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  /** المبلغ بالأساسي. */
  baseAmount: number;
  /** المبلغ بعملة الدفع الأصلية. */
  originalAmount?: number | null;
}

export interface CurrencySettlementInput {
  baseCurrency: string;
  documentCurrency?: string | null;
  documentRate?: number | null;
  totalBase: number;
  /** المدفوع النقدي بالأساسي (بدون الرصيد المسبق). */
  paidBase: number;
  /** رصيد مسبق/دفعات مقدمة مطبّقة بالأساسي. */
  advanceAppliedBase?: number;
  legs: ReadonlyArray<PurchaseTenderLeg>;
}

export interface CurrencySettlementLeg {
  methodLabel: string;
  vesselName: string | null;
  currency: string;
  rate: number;
  originalAmount: number;
  baseAmount: number;
  isForeign: boolean;
}

export interface CurrencyRemainder {
  currency: string;
  rate: number;
  paidOriginal: number;
  paidBase: number;
  /** المتبقي من الفاتورة معبّرًا عنه بهذه العملة بسعرها المجمّد. */
  remainingInCurrency: number;
}

export interface CurrencySettlement {
  baseCurrency: string;
  documentCurrency: string;
  documentRate: number;
  isForeignDocument: boolean;
  totalBase: number;
  totalDocument: number;
  paidBase: number;
  advanceAppliedBase: number;
  remainingBase: number;
  remainingDocument: number;
  legs: CurrencySettlementLeg[];
  byCurrency: CurrencyRemainder[];
  /** يوجد مستند أو دفعة بعملة غير الأساسية. */
  involvesForeign: boolean;
}

export function computeCurrencySettlement(input: CurrencySettlementInput): CurrencySettlement {
  const base = normCurrency(input.baseCurrency, "YER");
  const documentCurrency = normCurrency(input.documentCurrency, base);
  const isForeignDocument = documentCurrency !== base;
  const documentRate = isForeignDocument ? normRate(input.documentRate) : 1;
  const totalBase = round2(input.totalBase);
  const paidBase = round2(input.paidBase);
  const advance = round2(input.advanceAppliedBase ?? 0);
  const remainingBase = round2(Math.max(0, totalBase - paidBase - advance));

  const legs: CurrencySettlementLeg[] = input.legs
    .filter((leg) => Number(leg.baseAmount) > 0)
    .map((leg) => {
      const currency = normCurrency(leg.currencyCode, base);
      const isForeign = currency !== base;
      const rate = isForeign ? normRate(leg.exchangeRate) : 1;
      const baseAmount = round2(leg.baseAmount);
      const originalAmount =
        leg.originalAmount != null && Number(leg.originalAmount) > 0
          ? round2(Number(leg.originalAmount))
          : fromBase(baseAmount, rate);
      return {
        methodLabel: leg.methodLabel,
        vesselName: leg.vesselName ?? null,
        currency,
        rate,
        originalAmount,
        baseAmount,
        isForeign,
      };
    });

  const grouped = new Map<string, CurrencyRemainder>();
  for (const leg of legs) {
    const key = `${leg.currency}@${leg.rate}`;
    const current = grouped.get(key) ?? {
      currency: leg.currency,
      rate: leg.rate,
      paidOriginal: 0,
      paidBase: 0,
      remainingInCurrency: 0,
    };
    current.paidOriginal = round2(current.paidOriginal + leg.originalAmount);
    current.paidBase = round2(current.paidBase + leg.baseAmount);
    grouped.set(key, current);
  }
  const byCurrency = [...grouped.values()].map((row) => ({
    ...row,
    remainingInCurrency: fromBase(remainingBase, row.rate),
  }));

  return {
    baseCurrency: base,
    documentCurrency,
    documentRate,
    isForeignDocument,
    totalBase,
    totalDocument: fromBase(totalBase, documentRate),
    paidBase,
    advanceAppliedBase: advance,
    remainingBase,
    remainingDocument: fromBase(remainingBase, documentRate),
    legs,
    byCurrency,
    involvesForeign: isForeignDocument || legs.some((leg) => leg.isForeign),
  };
}
