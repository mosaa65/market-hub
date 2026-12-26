/**
 * تقارير الاستثناءات في الخادم: المنخفض والراكد وفجوات التصنيف واستثناءات المستندات.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveDateRangeBoundaries, round2, round3 } from "../rules";
import { fetchAllReportRows, paginationSchema, searchTerm, sortSchema, toNumber } from "./shared";
import { withReportResponse } from "./contract";
import { fetchRowsKeyset } from "./fetch";
import { lastIssueByPosition } from "./calculations/stock-summary";
import { classificationGapCode } from "./calculations/classification-gaps";
import { daysBetween } from "./calculations/party-ledger";
import { businessDateKey, todayBusinessDate } from "./party-reports";

/** أيام الركود الافتراضية حين لا يحدد المستخدم «أيام بلا حركة». */
export const DEFAULT_IDLE_DAYS = 90;

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const exceptionsFilterSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  customerId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  status: z.string().optional(),
  paymentMethod: z.string().optional(),
  search: z.string().optional(),
  /** الراكد: أيام بلا حركة صادر حتى تاريخ الاحتساب (افتراضياً 90). */
  daysWithoutMovement: z.coerce.number().int().min(1).max(3650).optional(),
});

const exceptionsRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: exceptionsFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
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
            currencySymbol: "ر.ي",
            page,
            pageSize,
            totalPages: Math.ceil(totalRowCount / pageSize) || 1,
          },
        };
      }

      if (data.source === "inventory_low_stock" || data.source === "inventory_slow_moving") {
        const valuationSource =
          data.source === "inventory_low_stock" ? "inventory_low_stock" : "inventory_valuation";
        const valuation = await fetchAllReportRows<Record<string, any>>(() => {
          let query = supabase
            .from(valuationSource)
            .select(
              "item_id,item_name,item_name_ar,sku,warehouse_id,warehouse_name,quantity,costing_method,reference_unit_cost,reference_valuation,valuation_is_reference_based,base_uom_id,base_uom_name,base_uom_name_ar,min_stock",
              { count: "exact" },
            )
            .order("item_id", { ascending: true })
            .order("warehouse_id", { ascending: true });
          if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
          if (filters.productId) query = query.eq("item_id", filters.productId);
          if (data.source === "inventory_slow_moving") query = query.gt("quantity", 0);
          return query;
        }, "Exceptions inventory");

        let allRows: Array<Record<string, any>> = valuation.map((row) => ({
          ...row,
          quantity: toNumber(row.quantity),
          reference_valuation: toNumber(row.reference_valuation),
          min_stock: toNumber(row.min_stock),
          base_uom_name_ar: row.base_uom_name_ar ?? row.base_uom_name ?? null,
        }));
        const term = searchTerm(filters.search).toLowerCase();
        if (term) {
          allRows = allRows.filter((row) =>
            [row.sku, row.item_name_ar, row.item_name].some((value) =>
              String(value ?? "")
                .toLowerCase()
                .includes(term),
            ),
          );
        }

        if (data.source === "inventory_low_stock") {
          allRows = allRows
            .filter((row) => row.quantity <= row.min_stock)
            .map((row) => ({
              ...row,
              stock_status: row.quantity <= 0 ? "out_of_stock" : "low_stock",
              // النقص حتى الحد الأدنى، والمقترح طلبه يعيد الرصيد إلى الحد الأدنى على الأقل.
              shortage: round3(Math.max(0, row.min_stock - row.quantity)),
              suggested_order_quantity: round3(
                Math.max(0, row.min_stock - Math.max(0, row.quantity)),
              ),
            }));
        } else {
          // الأصناف الراكدة: رصيد قائم بلا حركة صادر منذ «أيام بلا حركة» (افتراضياً 90)
          // حتى تاريخ الاحتساب (نهاية الفترة أو اليوم)، مع تاريخ آخر صادر وأيام الركود.
          const idleDays = filters.daysWithoutMovement ?? DEFAULT_IDLE_DAYS;
          const asOf = filters.endDate ?? todayBusinessDate();
          const { endIso } = resolveDateRangeBoundaries(null, asOf);
          const windowStart = resolveDateRangeBoundaries(
            addDays(asOf, -(idleDays - 1)),
            null,
          ).startIso;
          const issueColumns = [
            "movement_id",
            "product_id",
            "warehouse_id",
            "quantity",
            "created_at",
          ];
          const recent = await fetchRowsKeyset<Record<string, any>>(supabase, {
            source: "stock_movement_report_rows",
            columns: issueColumns,
            key: "movement_id",
            apply: (query) => {
              query = query
                .eq("owner_type", "COMPANY")
                .is("owner_id", null)
                .lt("quantity", 0)
                .gte("created_at", windowStart)
                .lte("created_at", endIso);
              if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
              if (filters.productId) query = query.eq("product_id", filters.productId);
              return query;
            },
            context: "Slow moving recent issues",
          });
          const active = new Set(lastIssueByPosition(recent as any).keys());
          allRows = allRows.filter((row) => !active.has(`${row.item_id}:${row.warehouse_id}`));

          // آخر صادر قبل النافذة للأصناف الراكدة فقط، بالمفتاح الثابت على دفعات من
          // الأصناف حتى لا يقطع حد الصفوف النتيجة.
          const stagnantIds = [...new Set(allRows.map((row) => row.item_id))];
          const older: Record<string, any>[] = [];
          for (let i = 0; i < stagnantIds.length; i += 100) {
            const chunk = stagnantIds.slice(i, i + 100);
            older.push(
              ...(await fetchRowsKeyset<Record<string, any>>(supabase, {
                source: "stock_movement_report_rows",
                columns: issueColumns,
                key: "movement_id",
                apply: (query) =>
                  query
                    .eq("owner_type", "COMPANY")
                    .is("owner_id", null)
                    .lt("quantity", 0)
                    .lt("created_at", windowStart)
                    .in("product_id", chunk),
                context: "Slow moving last issue",
              })),
            );
          }
          const lastIssue = lastIssueByPosition(older as any);
          allRows = allRows.map((row) => {
            const at = lastIssue.get(`${row.item_id}:${row.warehouse_id}`) ?? null;
            const lastDate = at ? businessDateKey(at) : null;
            return {
              ...row,
              last_issue_at: lastDate,
              idle_days: lastDate ? daysBetween(lastDate, asOf) : null,
            };
          });
        }

        const totalRowCount = allRows.length;
        const totalValue = round2(
          allRows.reduce((sum, row) => sum + toNumber(row.reference_valuation), 0),
        );
        return {
          reportId: data.reportId,
          executedAt: new Date().toISOString(),
          totalRowCount,
          rows: allRows.slice((page - 1) * pageSize, page * pageSize),
          metrics: {
            totalRowCount,
            totalValue,
            exceptionCount: totalRowCount,
            ...(data.source === "inventory_low_stock"
              ? {
                  outOfStockCount: allRows.filter((row) => row.stock_status === "out_of_stock")
                    .length,
                  lowStockCount: allRows.filter((row) => row.stock_status === "low_stock").length,
                }
              : {}),
          },
          meta: {
            appliedFilters: filters,
            currencySymbol: "ر.ي",
            page,
            pageSize,
            totalPages: Math.ceil(totalRowCount / pageSize) || 1,
          },
        };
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
          currencySymbol: "ر.ي",
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      };
    }),
  );
