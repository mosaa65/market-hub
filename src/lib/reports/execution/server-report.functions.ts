/**
 * نقطة تنفيذ واحدة لتقارير الخادم العامة (العملاء، الموردون، المخزون، الرقابة).
 *
 * التحقق بـ Zod، وجلسة المستخدم حتى تبقى RLS نافذة، والنتيجة الكاملة قبل الترقيم
 * تُخزّن مؤقتاً فتغيير الصفحة أو التصدير لا يعيد الجلب.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { applyCostVisibility } from "../cost-visibility";
import { cachedReport, reportCacheKey } from "./cache";
import { buildReportResponse, withReportResponse } from "./contract";
import { resolveCompanyCurrencySymbol } from "./currency";
import { SERVER_REPORT_HANDLERS } from "./server-reports";
import { canViewReportCost, paginationSchema, sortSchema } from "./shared";

const uuid = z.string().uuid();
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** قيم الرابط تصل نصاً: «true» و«false» تُقبل كقيم منطقية. */
const flag = z.preprocess(
  (value) => (value === "true" ? true : value === "false" ? false : value),
  z.boolean(),
);

/** فلاتر تقارير الخادم العامة. كل معالج يقرأ ما يخصه فقط. */
export const ServerReportFilterSchema = z
  .object({
    startDate: dateKey.optional(),
    endDate: dateKey.optional(),
    asOfDate: dateKey.optional(),
    dueFrom: dateKey.optional(),
    dueTo: dateKey.optional(),
    customerId: uuid.optional(),
    customerIds: z.array(uuid).max(200).optional(),
    supplierId: uuid.optional(),
    supplierIds: z.array(uuid).max(200).optional(),
    productId: uuid.optional(),
    productIds: z.array(uuid).max(200).optional(),
    warehouseId: uuid.optional(),
    warehouseIds: z.array(uuid).max(200).optional(),
    categoryId: uuid.optional(),
    categoryIds: z.array(uuid).max(200).optional(),
    cashboxId: uuid.optional(),
    cashboxIds: z.array(uuid).max(200).optional(),
    bankAccountId: uuid.optional(),
    bankAccountIds: z.array(uuid).max(200).optional(),
    userId: uuid.optional(),
    userIds: z.array(uuid).max(200).optional(),
    paymentMethod: z.string().max(60).optional(),
    paymentMethods: z.array(z.string().max(60)).max(50).optional(),
    status: z.string().max(40).optional(),
    statuses: z.array(z.string().max(40)).max(20).optional(),
    refundMethod: z.string().max(60).optional(),
    refundMethods: z.array(z.string().max(60)).max(50).optional(),
    nonZeroOnly: flag.optional(),
    overLimitOnly: flag.optional(),
    overdueOnly: flag.optional(),
    minBalance: z.coerce.number().optional(),
    daysWithoutMovement: z.coerce.number().int().min(1).max(3650).optional(),
    minDiscountPercent: z.coerce.number().min(0).max(100).optional(),
    search: z.string().trim().max(120).optional(),
  })
  .passthrough();

const serverReportRequestSchema = z.object({
  reportId: z.string().min(1).max(80),
  filters: ServerReportFilterSchema.default({}),
  pagination: paginationSchema,
  sort: sortSchema,
});

export const executeServerReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => serverReportRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const handler = SERVER_REPORT_HANDLERS[data.reportId];
      if (!handler) throw new Error("التقرير المطلوب غير معروف.");
      const supabase: any = context.supabase;
      const [canViewCost, currencySymbol] = await Promise.all([
        canViewReportCost(supabase, context.userId),
        resolveCompanyCurrencySymbol(supabase),
      ]);
      const key = reportCacheKey({
        userId: context.userId,
        reportId: data.reportId,
        kind: "server-report",
        filters: data.filters,
        sort: data.sort,
      });
      const result = await cachedReport(key, () =>
        handler({ supabase, userId: context.userId, canViewCost }, data.filters, data.sort ?? {}),
      );
      return applyCostVisibility(
        canViewCost,
        buildReportResponse({
          reportId: data.reportId,
          allRows: result.rows,
          metrics: result.metrics,
          filters: data.filters,
          page: data.pagination?.page,
          pageSize: data.pagination?.pageSize,
          costBasisNotice: result.costBasisNotice,
          uncostedLines: result.uncostedLines,
          openingRow: result.openingRow,
          closingRow: result.closingRow,
          currencySymbol,
          meta: result.meta,
        }),
      );
    }),
  );
