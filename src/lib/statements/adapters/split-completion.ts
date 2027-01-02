/**
 * إكمال الدفع المجزأ في كشف وعاء مالي واحد (صندوق/بنك/محفظة) أو مجموعة أوعية.
 *
 * رأس المستند المدفوع بأكثر من طريقة (فاتورة بيع، فاتورة شراء، سند قبض) لا يحمل
 * صندوقًا ولا بنكًا — كل جزء من المبلغ محفوظ في سطر تقسيم مستقل بوعائه.
 * لذلك عند تصفية الكشف بوعاء معيّن:
 *   1. قد يُجلب سطر التقسيم الخاص بهذا الوعاء بينما لا يُجلب المستند الأب
 *      (لأن رأسه بلا وعاء) فيُسقَط السطر → نجلب الآباء الناقصين بالمعرّف.
 *   2. وقد يُجلب المستند الأب لأن رأسه يحمل هذا الوعاء بينما أجزاؤه كلها في
 *      أوعية أخرى → لا يجوز عرض المبلغ الكامل من الرأس على هذا الوعاء.
 */

export const SPLIT_ID_CHUNK = 150;

/** معرّفات الآباء المذكورة في سطور التقسيم وغير الموجودة في المستندات المجلوبة. */
export function missingSplitParentIds(
  fetchedParentIds: Iterable<string>,
  splitParentIds: Iterable<string | null | undefined>,
): string[] {
  const fetched = new Set(fetchedParentIds);
  const missing = new Set<string>();
  for (const id of splitParentIds) {
    if (id && !fetched.has(id)) missing.add(id);
  }
  return [...missing];
}

/** مستندات مجلوبة ليس لها أي سطر تقسيم ضمن نطاق الكشف (قد تكون أجزاؤها في أوعية أخرى). */
export function parentsWithoutScopedSplits(
  fetchedParentIds: Iterable<string>,
  scopedSplitParentIds: Iterable<string | null | undefined>,
): string[] {
  const scoped = new Set<string>();
  for (const id of scopedSplitParentIds) if (id) scoped.add(id);
  return [...new Set(fetchedParentIds)].filter((id) => !scoped.has(id));
}

export function chunkIds(ids: readonly string[], size = SPLIT_ID_CHUNK): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

export interface ChunkedQueryResult<T> {
  data: T[];
  error: { message?: string } | null;
}

/** يشغّل استعلامًا مقيّدًا بقائمة معرّفات على دفعات حتى لا يتجاوز طول الرابط. */
export async function queryByIdChunks<T>(
  ids: readonly string[],
  run: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<ChunkedQueryResult<T>> {
  if (ids.length === 0) return { data: [], error: null };
  const results = await Promise.all(chunkIds(ids).map((chunk) => run(chunk)));
  const failed = results.find((r) => r.error);
  if (failed) return { data: [], error: failed.error };
  return { data: results.flatMap((r) => r.data ?? []), error: null };
}
