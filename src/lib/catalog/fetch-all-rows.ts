/**
 * جلب كل صفوف استعلام PostgREST على صفحات.
 *
 * PostgREST يعيد افتراضياً 1000 صف كحد أقصى للطلب الواحد، فالكتالوج الذي يتجاوز
 * هذا العدد كان يُقطع بصمت. هنا تُجلب الصفحات حتى تنتهي البيانات. الكتالوج
 * الصغير (أقل من صفحة) يبقى طلباً واحداً.
 *
 * يجب أن يحمل الاستعلام ترتيباً ثابتاً (order) حتى لا تتكرر الصفوف بين الصفحات.
 */
export interface PageResult<T> {
  data: T[] | null;
  error: { message: string; code?: string } | null;
}

export const PAGE_SIZE = 1000;
/** حد أمان: 50 صفحة = 50 ألف صف. */
const MAX_PAGES = 50;

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = PAGE_SIZE,
): Promise<PageResult<T>> {
  const rows: T[] = [];
  for (let index = 0; index < MAX_PAGES; index += 1) {
    const from = index * pageSize;
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: null, error };
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  return { data: rows, error: null };
}
