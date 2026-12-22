/**
 * مساعد اختبارات محلي: يحسب مجموع المدين والدائن من مصفوفة سطور وإرجاع الفرق.
 * (ليس جزءاً من منطق الإنتاج — للتحقق من توازن القيود في الاختبارات).
 */
export interface BalanceCheckLine {
  account_code?: string;
  debit?: number | null;
  credit?: number | null;
}

export function journalBalance(lines: readonly BalanceCheckLine[]): {
  debit: number;
  credit: number;
  balanced: boolean;
} {
  const round = (v: number) => Math.round((Math.abs(v) + Number.EPSILON) * 100) / 100;
  const debit = round(lines.reduce((sum, l) => sum + Number(l.debit ?? 0), 0));
  const credit = round(lines.reduce((sum, l) => sum + Number(l.credit ?? 0), 0));
  return { debit, credit, balanced: Math.abs(debit - credit) < 0.005 };
}
