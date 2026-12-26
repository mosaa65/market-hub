/**
 * محرك التجميع الواحد في الخادم (PF1).
 *
 * يأخذ صفوفاً مسطحة ومفتاح البعد وتعريف المقاييس، ويعيد الصفوف المجمعة
 * والإجماليات وعدد الصفوف في مرور واحد. كل تقارير «حسب البعد» والأرصدة
 * والأعمار والملخص اليومي تستخدمه بدل تكرار الحلقات في كل دالة.
 */

export interface AggregateSpec<Row, Acc, Out> {
  /** مفتاح المجموعة للصف، أو null لتجاهل الصف. */
  keyOf: (row: Row) => string | null;
  /** يُنشئ مجمّع المجموعة من أول صف فيها (لنسخ أسماء البعد). */
  init: (row: Row, key: string) => Acc;
  /** يضيف الصف إلى مجمّع. يُستدعى أيضاً لمجمّع الإجمالي الكلي. */
  add: (acc: Acc, row: Row) => void;
  /** يحوّل المجمّع إلى صف التقرير. */
  finalize: (acc: Acc, key: string) => Out;
  /** مجمّع الإجمالي الكلي (اختياري). */
  initTotals?: () => Acc;
}

export interface AggregateResult<Acc, Out> {
  rows: Out[];
  totals: Acc | null;
  /** عدد صفوف المصدر التي دخلت التجميع. */
  sourceRowCount: number;
}

export function aggregateRows<Row, Acc, Out>(
  rows: Iterable<Row>,
  spec: AggregateSpec<Row, Acc, Out>,
): AggregateResult<Acc, Out> {
  const groups = new Map<string, Acc>();
  const totals = spec.initTotals ? spec.initTotals() : null;
  let sourceRowCount = 0;
  for (const row of rows) {
    const key = spec.keyOf(row);
    if (key === null) continue;
    sourceRowCount += 1;
    let acc = groups.get(key);
    if (!acc) {
      acc = spec.init(row, key);
      groups.set(key, acc);
    }
    spec.add(acc, row);
    if (totals) spec.add(totals, row);
  }
  const out: Out[] = [];
  for (const [key, acc] of groups) out.push(spec.finalize(acc, key));
  return { rows: out, totals, sourceRowCount };
}

/** مجموع رقمي آمن مقرّب لمنزلتين. */
export function sumBy<T>(rows: Iterable<T>, pick: (row: T) => number | null | undefined): number {
  let total = 0;
  for (const row of rows) {
    const value = Number(pick(row) ?? 0);
    if (Number.isFinite(value)) total += value;
  }
  return Math.round(total * 100) / 100;
}
