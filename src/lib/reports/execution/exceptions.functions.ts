/**
 * تقارير الاستثناءات في الخادم: المنخفض والراكد وفجوات التصنيف واستثناءات المستندات.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveDateRangeBoundaries, round2 } from "../rules";
import { applyCostVisibility } from "../cost-visibility";
import { canViewReportCost, paginationSchema, searchTerm, sortSchema, toNumber } from "./shared";
import { sortReportRows, withReportResponse } from "./contract";
import { resolveCompanyCurrencySymbol } from "./currency";
import { classificationGapCode } from "./calculations/classification-gaps";
import { computeLowStockReport, computeSlowMovingReport } from "./inventory-health-reports";

/** أيام الركود الافتراضية حين لا يحدد المستخدم العتبات (عتبة «بطيء»). */
export const DEFAULT_IDLE_DAYS = 90;

const exceptionsFilterSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  customerId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  warehouseIds: z.array(z.string().uuid()).max(200).optional(),
  productIds: z.array(z.string().uuid()).max(200).optional(),
  categoryIds: z.array(z.string().uuid()).max(200).optional(),
  status: z.string().optional(),
  statuses: z.array(z.string().max(40)).max(20).optional(),
  paymentMethod: z.string().optional(),
  search: z.string().optional(),
  /** الراكد (قديم): أيام بلا حركة؛ يصبح عتبة «بطيء» إن لم تُحدد العتبات. */
  daysWithoutMovement: z.coerce.number().int().min(1).max(3650).optional(),
  /** إعدادات صحة المخزون (أيام)، تُحفظ مع التقرير المحفوظ. */
  consumptionDays: z.coerce.number().int().min(1).max(730).optional(),
  leadTimeDays: z.coerce.number().int().min(1).max(365).optional(),
  safetyDays: z.coerce.number().int().min(1).max(365).optional(),
  coverDays: z.coerce.number().int().min(1).max(730).optional(),
  fastDays: z.coerce.number().int().min(1).max(3650).optional(),
  mediumDays: z.coerce.number().int().min(1).max(3650).optional(),
  slowDays: z.coerce.number().int().min(1).max(3650).optional(),
  stagnantDays: z.coerce.number().int().min(1).max(3650).optional(),
  minValue: z.coerce.number().min(0).optional(),
  maxValue: z.coerce.number().min(0).optional(),
});

const exceptionsRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: exceptionsFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
  /** يعيد كل الصفوف (للتصدير الكامل) بدل صفحة واحدة؛ لتقارير المخزون فقط. */
  allRows: z.boolean().optional(),
  source: z.enum([
    "sales_register",
    "purchase_register",
    "inventory_low_stock",
    "inventory_slow_moving",
    "item_classification_gaps",
  ]),
});

/**
 * يجلب صفوف الاستثناءات والحالات غير الطبيعية على الخادم.
 *
 * كل مصدر يُستعلم عنه مباشرة من العرض المخصص له في قاعدة البيانات (RLS نافذة)،
 * والفرز والعدّ يحدثان في الخادم قبل إعادة صفحة واحدة للواجهة.
 */
export const executeExceptionsReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => exceptionsRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const supabase: any = (context as any).supabase;
      const currencySymbol = await resolveCompanyCurrencySymbol(supabase);
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);

      if (data.source === "item_classification_gaps") {
        const { data: gaps, error } = await supabase
          .from("item_classification_gaps")
          .select("id,sku,name_ar,item_nature,item_class,inventory_policy,reason");
        if (error) throw new Error(`[Exceptions classification gaps] ${error.message}`);
        // الرمز يُحسب هنا من حقول الصنف، ولا يُرسل نص العرض الإنجليزي.
        const allRows = ((gaps ?? []) as Array<Record<string, any>>).map(
          ({ reason: _viewReason, ...row }) => ({
            ...row,
            reason_code: classificationGapCode(row),
          }),
        );
        const totalRowCount = allRows.length;
        return {
          reportId: data.reportId,
          executedAt: new Date().toISOString(),
          totalRowCount,
          rows: allRows.slice((page - 1) * pageSize, page * pageSize),
          metrics: {
            totalRowCount,
            gapCount: totalRowCount,
            missingSkuCount: allRows.filter((row) => row.reason_code === "missing_sku").length,
          },
          meta: {
            appliedFilters: filters,
            currencySymbol,
            page,
            pageSize,
            totalPages: Math.ceil(totalRowCount / pageSize) || 1,
          },
        };
      }

      if (data.source === "inventory_low_stock" || data.source === "inventory_slow_moving") {
        const result =
          data.source === "inventory_low_stock"
            ? await computeLowStockReport(supabase, filters)
            : await computeSlowMovingReport(supabase, filters);
        const defaultSort =
          data.source === "inventory_low_stock"
            ? { field: "suggested_order_quantity", order: "desc" as const }
            : { field: "stock_value", order: "desc" as const };
        const sortField =
          data.sort?.field && result.rows.some((row) => data.sort!.field! in row)
            ? data.sort.field
            : defaultSort.field;
        const sorted = sortReportRows(
          result.rows,
          sortField,
          data.sort?.field ? (data.sort.order ?? "desc") : defaultSort.order,
        );
        const totalRowCount = sorted.length;
        const canViewCost = await canViewReportCost(supabase, (context as any).userId);
        const meta: Record<string, any> = {
          ...result.meta,
          appliedFilters: filters,
          currencySymbol,
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        };
        if (!canViewCost) {
          delete meta.topItems;
          delete meta.topWarehouses;
        }
        return applyCostVisibility(canViewCost, {
          reportId: data.reportId,
          executedAt: new Date().toISOString(),
          totalRowCount,
          // التصدير الكامل يطلب كل الصفوف بدل صفحة العرض.
          rows: data.allRows ? sorted : sorted.slice((page - 1) * pageSize, page * pageSize),
          metrics: result.metrics,
          meta,
        });
      }

      const sourceView =
        data.source === "purchase_register" ? "purchase_register" : "sales_register";
      const applyExceptionFilters = (query: any) => {
        query = query.in("status", ["cancelled", "returned", "draft"]);
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        if (sourceView === "sales_register" && filters.customerId)
          query = query.eq("customer_id", filters.customerId);
        if (sourceView === "purchase_register" && filters.supplierId)
          query = query.eq("supplier_id", filters.supplierId);
        const term = searchTerm(filters.search);
        if (term)
          query = query.or(
            `invoice_number.ilike.%${term}%,item_name.ilike.%${term}%,sku.ilike.%${term}%`,
          );
        return query;
      };
      let query = applyExceptionFilters(supabase.from(sourceView).select("*", { count: "exact" }));
      const metricsQuery = applyExceptionFilters(supabase.from(sourceView).select("status,total"));

      const sortField = ["created_at", "total", "quantity"].includes(data.sort?.field ?? "")
        ? data.sort!.field
        : "created_at";
      query = query
        .order(sortField, { ascending: (data.sort?.order ?? "desc") === "asc" })
        .range((page - 1) * pageSize, page * pageSize - 1);

      const [pageResult, metricsResult] = await Promise.all([query, metricsQuery]);
      if (pageResult.error)
        throw new Error(`[Exceptions ${sourceView}] ${pageResult.error.message}`);
      if (metricsResult.error)
        throw new Error(`[Exceptions metrics ${sourceView}] ${metricsResult.error.message}`);

      const rows = pageResult.data ?? [];
      const metricRows = (metricsResult.data ?? []) as Array<Record<string, any>>;
      const totalRowCount = pageResult.count ?? metricRows.length;
      const cancelledCount = metricRows.filter((row) => row.status === "cancelled").length;
      const returnedCount = metricRows.filter((row) => row.status === "returned").length;
      const draftCount = metricRows.filter((row) => row.status === "draft").length;

      return {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows,
        metrics: {
          totalRowCount,
          cancelledCount,
          returnedCount,
          draftCount,
          exceptionCount: totalRowCount,
          exceptionValue: round2(metricRows.reduce((sum, row) => sum + toNumber(row.total), 0)),
        },
        meta: {
          appliedFilters: filters,
          currencySymbol,
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      };
    }),
  );
