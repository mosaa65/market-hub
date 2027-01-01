/**
 * دوال حسابية نقية لفروقات العملة (بلا I/O) — قابلة للاختبار وحدةً.
 *
 * المعنى الموحّد لسعر الصرف: 1 وحدة من العملة الأجنبية = rate وحدة من العملة الأساسية.
 * (المطابقة مع exchange_rates حيث from_currency=الأجنبية، to_currency=الأساسية.)
 */

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** يحوّل مبلغاً أصلياً إلى العملة الأساسية بسعر مُجمّد. */
export function toBase(amount: number, rate: number): number {
  return round2(amount * rate);
}

/**
 * الفرق المحقق عند السداد/التحصيل:
 *   الفرق = (المبلغ المسدَّد بالسعر الجديد) − (المبلغ المُطفأ بسعر الفاتورة)
 * موجب = ربح فرق عملة، سالب = خسارة.
 */
export function computeRealizedFx(input: {
  settledForeign: number;
  invoiceRate: number;
  settlementRate: number;
}): { settledBase: number; invoicedBase: number; gainLoss: number } {
  const settledBase = round2(input.settledForeign * input.settlementRate);
  const invoicedBase = round2(input.settledForeign * input.invoiceRate);
  return { settledBase, invoicedBase, gainLoss: round2(settledBase - invoicedBase) };
}

/**
 * الفرق غير المحقق (إعادة تقييم):
 *   الفرق = الرصيد الأجنبي × (سعر نهاية الفترة − سعر آخر تقييم)
 */
export function computeUnrealizedFx(input: {
  foreignBalance: number;
  oldRate: number;
  newRate: number;
}): { baseBefore: number; baseAfter: number; gainLoss: number } {
  const baseBefore = round2(input.foreignBalance * input.oldRate);
  const baseAfter = round2(input.foreignBalance * input.newRate);
  return { baseBefore, baseAfter, gainLoss: round2(baseAfter - baseBefore) };
}

/**
 * حساب سعر عابر (cross) عبر العملة الأساسية:
 *   rate(from→base) × (1 / rate(to→base)) = 1 وحدة من from = الناتج من to
 * مثال: USD→YER = 2650، SAR→YER = 705 → USD→SAR = 2650 / 705 ≈ 3.7589
 */
export function crossRate(fromToBase: number, toToBase: number): number {
  if (!(toToBase > 0) || !(fromToBase > 0)) return NaN;
  return Math.round((fromToBase / toToBase) * 1e10) / 1e10;
}

/** قاعدة `roundToCurrency` بمنزلتين للأساسي دائماً. */
export function normalizeRate(rate: number): number {
  // نحافظ على 10 منازل كحد أقصى (numeric(24,10)).
  return Math.round(rate * 1e10) / 1e10;
}

/**
 * فرق إعادة التقييم بالإشارة الفعلية للرصيد (A4):
 *   القيمة الجديدة = الرصيد الأجنبي الموقّع × سعر نهاية الفترة
 *   الفرق Δ = القيمة الجديدة − الرصيد الأساسي الموقّع
 * الإشارة هنا إشارة "مدين − دائن": Δ موجبة ⇒ مدين الحساب ودائن أرباح الفروق،
 * وΔ سالبة ⇒ مدين خسائر الفروق ودائن الحساب. لا حاجة إلى نوع الحساب إطلاقاً،
 * فتصح الحالات العكسية (بنك مكشوف، دفعة مقدمة لمورد، عميل دائن).
 * عندما يكون الرصيد الأجنبي صفراً (A2) تكون القيمة الجديدة صفراً ويُصفّى الرصيد الأساسي المتبقي.
 */
export function computeRevaluationDelta(input: {
  foreignSigned: number;
  baseSigned: number;
  newRate: number;
  decimals?: number;
}): { baseBefore: number; baseAfter: number; delta: number; oldRate: number } {
  const decimals = input.decimals ?? 2;
  const f = Math.pow(10, decimals);
  const round = (v: number) => {
    const r = Math.round((Math.abs(v) + Number.EPSILON) * f) / f;
    return v < 0 ? -r : r;
  };
  const baseBefore = round(input.baseSigned);
  const baseAfter = round(input.foreignSigned * input.newRate);
  const foreignAbs = Math.abs(input.foreignSigned);
  const oldRate =
    foreignAbs > 0
      ? normalizeRate(Math.abs(baseBefore) / foreignAbs) || input.newRate
      : input.newRate;
  return { baseBefore, baseAfter, delta: round(baseAfter - baseBefore), oldRate };
}
