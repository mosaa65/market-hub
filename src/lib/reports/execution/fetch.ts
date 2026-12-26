/**
 * محرك الجلب للتقارير (PF3).
 *
 * - الفلترة كلها في قاعدة البيانات (WHERE) والأعمدة المطلوبة فقط، لا `*`.
 * - الجلب على دفعات بمفتاح ترتيب ثابت (keyset) بدل `range(offset)` الذي يتباطأ
 *   مع كل دفعة لأن قاعدة البيانات تعيد قراءة كل ما قبل الإزاحة.
 * - حد أعلى للصفوف برسالة تطلب تضييق الفترة بدل استنزاف ذاكرة الخادم.
 */

/** أقصى عدد صفوف يُجلب لتقرير واحد. */
export const MAX_REPORT_ROWS = 200_000;
/** حجم الدفعة الواحدة (حد PostgREST الافتراضي 1000). */
export const REPORT_FETCH_BATCH = 1000;
/** أقصى عدد معرّفات في فلتر `in` واحد حتى لا يتجاوز طول الرابط. */
export const IN_FILTER_CHUNK = 200;

export class ReportRowLimitError extends Error {
  constructor(limit: number) {
    super(
      `نتيجة التقرير تتجاوز ${limit.toLocaleString("ar")} صف. ضيّق الفترة أو أضف فلتراً ثم أعد المحاولة.`,
    );
    this.name = "ReportRowLimitError";
  }
}

export interface KeysetFetchOptions {
  /** اسم العرض أو الجدول. */
  source: string;
  /** الأعمدة المطلوبة فقط، ويجب أن تشمل مفتاح الترتيب. */
  columns: readonly string[];
  /** عمود فريد ثابت للترتيب والتقدم بين الدفعات. */
  key: string;
  /** يطبّق فلاتر التقرير على الاستعلام. */
  apply?: (query: any) => any;
  /** اسم يظهر في رسالة الخطأ. */
  context: string;
  limit?: number;
  batchSize?: number;
}

/** يجلب كل صفوف الاستعلام على دفعات بمفتاح ثابت. */
export async function fetchRowsKeyset<T extends Record<string, any>>(
  supabase: any,
  options: KeysetFetchOptions,
): Promise<T[]> {
  const limit = options.limit ?? MAX_REPORT_ROWS;
  const batchSize = options.batchSize ?? REPORT_FETCH_BATCH;
  const columns = options.columns.includes(options.key)
    ? options.columns
    : [options.key, ...options.columns];
  const select = [...new Set(columns)].join(",");
  const rows: T[] = [];
  let cursor: unknown = null;

  while (true) {
    let query = supabase.from(options.source).select(select);
    if (options.apply) query = options.apply(query);
    if (cursor !== null) query = query.gt(options.key, cursor);
    const { data, error } = await query.order(options.key, { ascending: true }).limit(batchSize);
    if (error) throw new Error(`[${options.context}] ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (rows.length > limit) throw new ReportRowLimitError(limit);
    if (batch.length < batchSize) break;
    cursor = batch[batch.length - 1][options.key];
    if (cursor === null || cursor === undefined) break;
  }
  return rows;
}

/** يجلب صفوفاً بمعرّفاتها على دفعات صغيرة (أسماء، رؤوس فواتير...). */
export async function fetchRowsByIds<T extends Record<string, any>>(
  supabase: any,
  options: {
    source: string;
    columns: readonly string[];
    idColumn: string;
    ids: Iterable<string | null | undefined>;
    context: string;
  },
): Promise<T[]> {
  const ids = [...new Set([...options.ids].filter((id): id is string => Boolean(id)))];
  const rows: T[] = [];
  const select = [...new Set([options.idColumn, ...options.columns])].join(",");
  for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK) {
    const chunk = ids.slice(i, i + IN_FILTER_CHUNK);
    const { data, error } = await supabase
      .from(options.source)
      .select(select)
      .in(options.idColumn, chunk);
    if (error) throw new Error(`[${options.context}] ${error.message}`);
    rows.push(...((data ?? []) as T[]));
  }
  return rows;
}
