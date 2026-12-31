/**
 * Vortex ERP — جلب جميع صفحات التقرير من الخادم قبل الطباعة الموحّدة
 * يضمن مبدأ «ما تراه هو ما يُطبع» عبر نفس دالة الخادم دون الاكتفاء بالصفحة الحالية.
 */

export interface PaginatedReportResult<Row = Record<string, any>> {
  rows?: Row[];
  metrics?: Record<string, any>;
  totalRowCount?: number;
}

const PRINT_PAGE_SIZE = 1000;
const MAX_PRINT_PAGES = 50;

export async function loadAllReportPages<Row = Record<string, any>>(
  fetchPage: (pagination: { page: number; pageSize: number }) => Promise<PaginatedReportResult<Row>>,
  options?: { pageSize?: number; maxPages?: number },
): Promise<{ rows: Row[]; metrics: Record<string, any>; totalRowCount: number }> {
  const pageSize = options?.pageSize ?? PRINT_PAGE_SIZE;
  const maxPages = options?.maxPages ?? MAX_PRINT_PAGES;

  const first = await fetchPage({ page: 1, pageSize });
  const rows: Row[] = [...(first?.rows ?? [])];
  const metrics = (first?.metrics ?? {}) as Record<string, any>;
  const totalRowCount =
    typeof first?.totalRowCount === "number" ? first.totalRowCount : rows.length;

  let page = 2;
  while (rows.length < totalRowCount && page <= maxPages) {
    const next = await fetchPage({ page, pageSize });
    const nextRows = next?.rows ?? [];
    if (nextRows.length === 0) break;
    rows.push(...nextRows);
    page += 1;
  }

  return { rows, metrics, totalRowCount };
}
