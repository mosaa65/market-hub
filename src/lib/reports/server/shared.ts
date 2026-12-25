/**
 * أدوات مشتركة لدوال خادم التقارير: مخططات الترقيم والترتيب، تحويل الأرقام،
 * الجلب على دفعات، وفحص صلاحية التكلفة.
 */
import { z } from "zod";
import { COST_VIEWER_ROLES } from "../cost-visibility";

export const paginationSchema = z
  .object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(1000).default(50),
  })
  .optional();
export const sortSchema = z
  .object({ field: z.string().max(64), order: z.enum(["asc", "desc"]) })
  .optional();

export function searchTerm(value?: string) {
  // PostgREST uses a mini-language in `.or()`. Remove its control characters
  // rather than interpolating an attacker-controlled expression into it.
  return value?.trim().replace(/[(),]/g, " ") || "";
}

export function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export const REPORT_QUERY_CHUNK_SIZE = 500;

export async function fetchAllReportRows<T>(
  createQuery: () => any,
  errorContext: string,
): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error, count } = await createQuery().range(
      offset,
      offset + REPORT_QUERY_CHUNK_SIZE - 1,
    );
    if (error) throw new Error(`[${errorContext}] ${error.message}`);

    const page = (data ?? []) as T[];
    if (page.length === 0) break;
    rows.push(...page);
    offset += page.length;

    if (count != null ? offset >= count : page.length < REPORT_QUERY_CHUNK_SIZE) break;
  }

  return rows;
}

/** هل يملك المستخدم صلاحية رؤية التكلفة والهامش؟ نفس قاعدة الواجهة، وتُفحص في قاعدة البيانات. */
export async function canViewReportCost(
  supabase: any,
  userId: string | undefined,
): Promise<boolean> {
  if (!userId) return false;
  const checks = await Promise.all([
    ...COST_VIEWER_ROLES.map((role) => supabase.rpc("has_role", { _user_id: userId, _role: role })),
    supabase.rpc("is_platform_admin", { p_user_id: userId }),
  ]);
  return checks.some((check: any) => !check.error && check.data === true);
}

export const IN_FILTER_CHUNK_SIZE = 200;

/**
 * أسماء المستودعات الحقيقية لكل فاتورة. سجلات البنود لا تحمل المستودع، فنقرأه من رأس الفاتورة
 * بدل اسم «المستودع الرئيسي» الثابت الذي كان يُطبع لكل البنود.
 */
export async function resolveInvoiceWarehouses(
  supabase: any,
  invoiceTable: "sales_invoices" | "purchase_invoices",
  invoiceIds: string[],
): Promise<Map<string, { id: string | null; name: string }>> {
  const result = new Map<string, { id: string | null; name: string }>();
  const ids = [...new Set(invoiceIds.filter(Boolean))];
  const warehouseByInvoice = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + IN_FILTER_CHUNK_SIZE);
    const { data, error } = await supabase
      .from(invoiceTable)
      .select("id,warehouse_id")
      .in("id", chunk);
    if (error) throw new Error(`[${invoiceTable} warehouses] ${error.message}`);
    for (const invoice of data ?? []) warehouseByInvoice.set(invoice.id, invoice.warehouse_id);
  }
  const warehouseIds = [...new Set([...warehouseByInvoice.values()].filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (warehouseIds.length) {
    const { data, error } = await supabase
      .from("warehouses")
      .select("id,name")
      .in("id", warehouseIds);
    if (error) throw new Error(`[warehouses] ${error.message}`);
    for (const warehouse of data ?? []) names.set(warehouse.id, warehouse.name);
  }
  for (const [invoiceId, warehouseId] of warehouseByInvoice) {
    result.set(invoiceId, {
      id: warehouseId,
      name: warehouseId ? (names.get(warehouseId) ?? "مستودع غير معروف") : "بدون مستودع",
    });
  }
  return result;
}
