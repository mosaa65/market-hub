/**
 * أرصدة الخزينة حسب العملة — دالة نقية قابلة للاختبار (بند E1).
 *
 * كانت هذه الحسبة داخل `useMemo` في شاشة الخزينة بلا اختبار. وقبل إصلاح C3
 * كانت تجمع المبلغ الأصلي للوارد والصادر معاً، فيظهر وارد 1,000$ وصادر 400$
 * رصيداً قدره 1,400$ بدل 600$. هنا تُحسب الإشارة من اتجاه الحركة (مدين − دائن)
 * ويُطبَّق المبلغ الأصلي بقيمته المطلقة، فلا يمكن أن يعود الخلل دون أن يفشل
 * الاختبار.
 *
 * قواعد الحساب:
 * - العملة: رمز الحركة بعد تنظيفه، وإلا فالعملة الأساسية (الحركة بلا عملة
 *   مبلغها أساسي).
 * - المبلغ الأصلي: `originalAmount` إن وُجد. وإلا يُشتق من القيمة الأساسية
 *   والسعر إن كان السعر صالحاً. وإن لم يوجد سعر لعملة غير أساسية فلا يمكن
 *   معرفة المبلغ الأصلي، فتُحسب الحركة على العملة الأساسية بقيمتها الأساسية
 *   بدل وضع مبلغ أساسي تحت وسم عملة أجنبية.
 * - لا يُجمع أبداً مبلغان أصليان من عملتين مختلفتين؛ الإجمالي المشترك بين
 *   العملات يكون بالقيمة الأساسية (`baseBalance`) فقط.
 */

export interface CurrencyBalanceMovement {
  /** القيمة الأساسية للوارد. */
  debit: number;
  /** القيمة الأساسية للصادر. */
  credit: number;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  originalAmount?: number | null;
}

export interface CurrencyBalanceRow {
  currencyCode: string;
  /** الرصيد بالعملة الأصلية (وارد − صادر). */
  originalBalance: number;
  /** الوارد بالعملة الأصلية. */
  originalInflow: number;
  /** الصادر بالعملة الأصلية. */
  originalOutflow: number;
  /** القيمة الدفترية بالعملة الأساسية. */
  baseBalance: number;
  /** عدد الحركات المحسوبة على هذه العملة. */
  count: number;
}

const EPSILON = 0.005;

function normalizeCode(code: string | null | undefined): string | null {
  const trimmed = code?.trim().toUpperCase();
  return trimmed ? trimmed : null;
}

function finite(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * يعيد العملة والمبلغ الأصلي غير الموقَّع لحركة واحدة.
 * مُصدَّرة للاختبار ولإعادة الاستخدام في التقارير.
 */
export function resolveMovementOriginal(
  movement: CurrencyBalanceMovement,
  baseCurrencyCode: string,
): { currencyCode: string; originalAbs: number } {
  const base = normalizeCode(baseCurrencyCode) ?? baseCurrencyCode;
  const baseAbs = Math.abs(finite(movement.debit) - finite(movement.credit));
  const code = normalizeCode(movement.currencyCode) ?? base;

  if (movement.originalAmount != null && Number.isFinite(Number(movement.originalAmount))) {
    return { currencyCode: code, originalAbs: Math.abs(Number(movement.originalAmount)) };
  }
  if (code === base) return { currencyCode: base, originalAbs: baseAbs };

  const rate = finite(movement.exchangeRate);
  if (rate > 0) return { currencyCode: code, originalAbs: baseAbs / rate };

  // عملة أجنبية بلا مبلغ أصلي ولا سعر: لا نخترع مبلغاً أجنبياً.
  return { currencyCode: base, originalAbs: baseAbs };
}

/**
 * يحسب الرصيد الموقَّع لكل عملة من حركات الخزينة.
 * الناتج مرتب بالعملة الأساسية أولاً ثم أبجدياً، ويُسقط العملات ذات
 * الرصيد الصفري (أصلياً وأساسياً).
 */
export function computeCurrencyBalances(
  movements: readonly CurrencyBalanceMovement[],
  baseCurrencyCode: string,
): CurrencyBalanceRow[] {
  const base = normalizeCode(baseCurrencyCode) ?? baseCurrencyCode;
  const map = new Map<string, CurrencyBalanceRow>();

  for (const movement of movements) {
    const signedBase = finite(movement.debit) - finite(movement.credit);
    const sign = Math.sign(signedBase);
    if (sign === 0) continue;

    const { currencyCode, originalAbs } = resolveMovementOriginal(movement, base);
    const row = map.get(currencyCode) ?? {
      currencyCode,
      originalBalance: 0,
      originalInflow: 0,
      originalOutflow: 0,
      baseBalance: 0,
      count: 0,
    };
    row.originalBalance += sign * originalAbs;
    if (sign > 0) row.originalInflow += originalAbs;
    else row.originalOutflow += originalAbs;
    row.baseBalance += signedBase;
    row.count += 1;
    map.set(currencyCode, row);
  }

  return [...map.values()]
    .filter((row) => Math.abs(row.originalBalance) > EPSILON || Math.abs(row.baseBalance) > EPSILON)
    .sort((a, b) => {
      if (a.currencyCode === base && b.currencyCode !== base) return -1;
      if (b.currencyCode === base && a.currencyCode !== base) return 1;
      return a.currencyCode.localeCompare(b.currencyCode);
    });
}

/** الشكل المختصر `[العملة، الرصيد الأصلي]` الذي تعرضه بطاقات الخزينة. */
export function currencyBalanceEntries(
  movements: readonly CurrencyBalanceMovement[],
  baseCurrencyCode: string,
): Array<readonly [string, number]> {
  return computeCurrencyBalances(movements, baseCurrencyCode)
    .filter((row) => Math.abs(row.originalBalance) > EPSILON)
    .map((row) => [row.currencyCode, row.originalBalance] as const);
}
