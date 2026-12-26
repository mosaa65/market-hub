/**
 * E9 — عمود العملة في ميزان المراجعة ودفتر الأستاذ العام.
 *
 * سطر القيد يحمل منذ ترحيل العملات المتعددة (20261231000008) عملته الأصلية
 * `currency_code` ومبلغيه الأصليين `original_debit/original_credit` وسعره المجمّد
 * `exchange_rate`، بجانب القيمة الأساسية `debit/credit`. هذه الدوال النقية:
 *
 *   - تعطي وصف عملة سطر واحد للعرض (أصلي × سعر) أو null للسطر بالعملة الأساسية.
 *   - تجمع الأرصدة الأصلية لكل (حساب، عملة) دون خلط مبلغين أصليين من عملتين.
 */

export interface CurrencyLine {
  currency_code?: string | null;
  original_debit?: number | string | null;
  original_credit?: number | string | null;
  exchange_rate?: number | string | null;
  debit?: number | string | null;
  credit?: number | string | null;
}

export interface LineCurrencyInfo {
  currencyCode: string;
  /** المبلغ الأصلي غير الموقَّع للسطر. */
  originalAmount: number;
  exchangeRate: number | null;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeCurrency(code: string | null | undefined): string | null {
  const c = code?.trim().toUpperCase();
  return c ? c : null;
}

/** معلومات عملة السطر إن كانت غير الأساسية؛ null للأساسية أو لسطر بلا عملة. */
export function lineForeignCurrency(
  line: CurrencyLine,
  baseCurrency: string,
): LineCurrencyInfo | null {
  const code = normalizeCurrency(line.currency_code);
  const base = normalizeCurrency(baseCurrency);
  if (!code || code === base) return null;
  const originalAmount = Math.abs(num(line.original_debit) - num(line.original_credit));
  const rate = num(line.exchange_rate);
  return {
    currencyCode: code,
    originalAmount: round2(originalAmount),
    exchangeRate: rate > 0 ? rate : null,
  };
}

export interface AccountCurrencyBalance {
  currencyCode: string;
  /** الرصيد الأصلي الموقَّع (مدين − دائن). */
  originalBalance: number;
  /** القيمة الدفترية بالأساسي لهذه العملة. */
  baseBalance: number;
}

/**
 * يجمع أسطر عملات أجنبية لكل حساب: `Map<مفتاح الحساب, أرصدة بالعملة>`،
 * مرتبة أبجدياً، بلا الأرصدة الصفرية.
 */
export function aggregateForeignBalances<T extends CurrencyLine>(
  lines: readonly T[],
  baseCurrency: string,
  accountKey: (line: T) => string | null | undefined,
): Map<string, AccountCurrencyBalance[]> {
  const base = normalizeCurrency(baseCurrency);
  const acc = new Map<string, Map<string, AccountCurrencyBalance>>();
  for (const line of lines) {
    const key = accountKey(line);
    const code = normalizeCurrency(line.currency_code);
    if (!key || !code || code === base) continue;
    const perAccount = acc.get(key) ?? new Map<string, AccountCurrencyBalance>();
    const row = perAccount.get(code) ?? { currencyCode: code, originalBalance: 0, baseBalance: 0 };
    row.originalBalance += num(line.original_debit) - num(line.original_credit);
    row.baseBalance += num(line.debit) - num(line.credit);
    perAccount.set(code, row);
    acc.set(key, perAccount);
  }
  const out = new Map<string, AccountCurrencyBalance[]>();
  for (const [key, perAccount] of acc) {
    const rows = [...perAccount.values()]
      .map((r) => ({
        ...r,
        originalBalance: round2(r.originalBalance),
        baseBalance: round2(r.baseBalance),
      }))
      .filter((r) => Math.abs(r.originalBalance) > 0.005 || Math.abs(r.baseBalance) > 0.005)
      .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
    if (rows.length) out.set(key, rows);
  }
  return out;
}
