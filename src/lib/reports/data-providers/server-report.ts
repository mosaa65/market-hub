/**
 * مزود تقارير الخادم العامة (العملاء، الموردون، المخزون، الرقابة).
 * يستدعي نقطة التنفيذ الواحدة `executeServerReport` ولا يلمس Supabase.
 */
import { executeServerReport } from "../execution/server-report.functions";
import type { IDataProvider, ReportExecutionRequest, ReportExecutionResult } from "./types";

export const SERVER_REPORT_PROVIDER_ID = "dp-server-report";

/** يحذف القيم الفارغة حتى لا يرفض التحقق معرّفاً فارغاً من الرابط. */
export function compactFilters(filters: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      const items = value.filter((item) => item !== undefined && item !== null && item !== "");
      if (items.length) out[key] = items;
      continue;
    }
    out[key] = value;
  }
  return out;
}

export class ServerReportDataProvider implements IDataProvider {
  id = SERVER_REPORT_PROVIDER_ID;
  dataSourceName = "server";

  async execute(request: ReportExecutionRequest): Promise<ReportExecutionResult> {
    return (await executeServerReport({
      data: { ...request, filters: compactFilters(request.filters as Record<string, unknown>) },
    })) as unknown as ReportExecutionResult;
  }
}
