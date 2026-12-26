/**
 * أدوات مشتركة لدوال خادم التقارير: مخططات الترقيم والترتيب، تحويل الأرقام،
 * الجلب على دفعات، وفحص صلاحية التكلفة.
 */
import { z } from "zod";
import { COST_VIEWER_ROLES } from "../cost-visibility";
import { MAX_REPORT_ROWS, ReportRowLimitError } from "./fetch";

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
    if (rows.length > MAX_REPORT_ROWS) throw new ReportRowLimitError(MAX_REPORT_ROWS);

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

/** شرط بحث PostgREST على عدة أعمدة (`a.ilike.%x%,b.ilike.%x%`)، أو نص فارغ. */
export function orSearchFilter(value: string | undefined, columns: readonly string[]): string {
  const term = searchTerm(value);
  if (!term) return "";
  return columns.map((column) => `${column}.ilike.%${term}%`).join(",");
}
