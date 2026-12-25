/**
 * تقارير المبيعات في الخادم: سجل البنود، التجميع حسب البعد، الملخص اليومي، ومقارنة الفترات.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { applyCostVisibility, isCostColumn } from "../cost-visibility";
import { SalesRegisterFilterSchema } from "../data-providers/filter-schemas";
import {
  BUSINESS_UTC_OFFSET_MINUTES,
  resolveDateRangeBoundaries,
  resolvePreviousPeriodBoundaries,
  round2,
} from "../rules";
import { SalesAccumulator, salesCostBasis, salesLineFigures } from "../line-economics";
import {
  canViewReportCost,
  fetchAllReportRows,
  paginationSchema,
  resolveInvoiceWarehouses,
  searchTerm,
  sortSchema,
  toNumber,
} from "./shared";
import { withReportResponse } from "./contract";

const salesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: SalesRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
});
const groupedSalesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: SalesRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
  groupBy: z.enum(["product", "customer", "branch", "warehouse", "payment_method"]).optional(),
  dimensions: z
    .array(z.enum(["product", "customer", "branch", "warehouse", "payment_method"]))
    .optional(),
});

const SALES_SORT_FIELDS = new Set([
  "created_at",
  "total",
  "quantity",
  "unit_price",
  "invoice_number",
]);

export const executeSalesRegisterReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => salesRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const sortField = SALES_SORT_FIELDS.has(data.sort?.field ?? "")
        ? data.sort!.field
        : "created_at";
      const ascending = (data.sort?.order ?? "desc") === "asc";
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const supabase: any = (context as any).supabase;

      let pageQuery = supabase.from("sales_register").select("*", { count: "exact" });
      const applyFilters = (query: any) => {
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        if (filters.customerIds && filters.customerIds.length > 0) {
          query = query.in("customer_id", filters.customerIds);
        } else if (filters.customerId) {
          query = query.eq("customer_id", filters.customerId);
        }
        if (filters.productIds && filters.productIds.length > 0) {
          query = query.in("product_id", filters.productIds);
        } else if (filters.productId) {
          query = query.eq("product_id", filters.productId);
        }
        if (filters.statuses && filters.statuses.length > 0) {
          query = query.in("status", filters.statuses);
        } else if (filters.status) {
          query = query.eq("status", filters.status);
        } else {
          query = query.neq("status", "cancelled");
        }
        if (filters.paymentMethods && filters.paymentMethods.length > 0) {
          query = query.in("payment_method", filters.paymentMethods);
        } else if (filters.paymentMethod) {
          query = query.eq("payment_method", filters.paymentMethod);
        }
        const term = searchTerm(filters.search);
        if (term)
          query = query.or(
            `invoice_number.ilike.%${term}%,item_name.ilike.%${term}%,sku.ilike.%${term}%`,
          );
        return query;
      };

      pageQuery = applyFilters(pageQuery)
        .order(sortField, { ascending })
        .range((page - 1) * pageSize, page * pageSize - 1);
      // الإجماليات بنفس فلاتر الصفوف ولكل الصفحات (كانت بلا فلاتر وتتوقف عند 1000 صف).
      const [pageResult, metricRows] = await Promise.all([
        pageQuery,
        fetchAllReportRows<any>(
          () =>
            applyFilters(
              supabase
                .from("sales_register")
                .select("invoice_item_id,quantity,unit_price,tax,total,net_amount,line_cost"),
            ).order("invoice_item_id", { ascending: true }),
          "SalesRegister metrics",
        ),
      ]);
      if (pageResult.error) throw new Error(`[SalesRegister] ${pageResult.error.message}`);
      const metricsResult = { data: metricRows };

      // نفس معادلات قيد الإيراد وقيد تكلفة البضاعة المباعة (انظر line-economics).
      const salesTotals = new SalesAccumulator();
      for (const row of metricsResult.data ?? []) salesTotals.addRow(row);
      const totals = salesTotals.result();
      const pageRows = (pageResult.data ?? []) as Array<Record<string, any>>;
      const customerIds = [...new Set(pageRows.map((row) => row.customer_id).filter(Boolean))];
      const customersResult = customerIds.length
        ? await supabase.from("customers").select("id,name").in("id", customerIds)
        : { data: [], error: null };
      if (customersResult.error)
        throw new Error(`[SalesRegister customers] ${customersResult.error.message}`);
      const customerNames = new Map(
        (customersResult.data ?? []).map((customer: any) => [customer.id, customer.name]),
      );
      const rows = pageRows.map((row) => {
        const figures = salesLineFigures(row);
        const margin = figures.cost === null ? null : round2(figures.net - figures.cost);
        return {
          ...row,
          customer_name: row.customer_id ? (customerNames.get(row.customer_id) ?? null) : null,
          gross_sales: figures.gross,
          discount: figures.discount,
          discounts: figures.discount,
          net_sales: figures.net,
          line_cost: figures.cost,
          total_cost: figures.cost,
          gross_margin: margin,
          margin_percentage:
            margin === null || figures.net <= 0 ? null : round2((margin / figures.net) * 100),
        };
      });
      const totalRowCount = pageResult.count ?? 0;

      return applyCostVisibility(await canViewReportCost(supabase, (context as any).userId), {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows,
        metrics: {
          totalRowCount,
          ...totals,
        },
        costBasisNotice: salesCostBasis(totals),
        meta: {
          appliedFilters: filters,
          costBasisNotice: salesCostBasis(totals),
          uncostedLines: totals.uncostedLines,
          uncostedNetSales: totals.uncostedNetSales,
          currencySymbol: "ر.ي",
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      });
    }),
  );

/** يجمع سجلات المبيعات في الخادم حتى لا تنتقل بيانات التجميع الخام إلى المتصفح. */
export const executeSalesGroupedReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => groupedSalesRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters, groupBy, dimensions } = data;
      const activeDimensions: Array<
        "product" | "customer" | "branch" | "warehouse" | "payment_method"
      > = dimensions && dimensions.length > 0 ? dimensions : [groupBy || "product"];

      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const supabase: any = (context as any).supabase;

      const buildQuery = () => {
        let query = supabase
          .from("sales_register")
          .select(
            "invoice_item_id,invoice_id,customer_id,product_id,sku,item_name,item_name_ar,quantity,unit_price,tax,total,net_amount,line_cost,payment_method,base_uom_name_ar",
          );
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        if (filters.customerIds && filters.customerIds.length > 0) {
          query = query.in("customer_id", filters.customerIds);
        } else if (filters.customerId) {
          query = query.eq("customer_id", filters.customerId);
        }
        if (filters.productIds && filters.productIds.length > 0) {
          query = query.in("product_id", filters.productIds);
        } else if (filters.productId) {
          query = query.eq("product_id", filters.productId);
        }
        if (filters.statuses && filters.statuses.length > 0) {
          query = query.in("status", filters.statuses);
        } else if (filters.status) {
          query = query.eq("status", filters.status);
        } else {
          query = query.neq("status", "cancelled");
        }
        if (filters.paymentMethods && filters.paymentMethods.length > 0) {
          query = query.in("payment_method", filters.paymentMethods);
        } else if (filters.paymentMethod) {
          query = query.eq("payment_method", filters.paymentMethod);
        }
        const term = searchTerm(filters.search);
        if (term)
          query = query.or(
            `invoice_number.ilike.%${term}%,item_name.ilike.%${term}%,sku.ilike.%${term}%`,
          );

        return query.order("invoice_item_id", { ascending: true });
      };

      // كل صفوف المصدر لا أول 1000 فقط، والخطأ يظهر للمستخدم بدل تقرير فارغ صامت.
      const rawRows = await fetchAllReportRows<Record<string, any>>(buildQuery, "SalesGrouped");
      const warehouseByInvoice = activeDimensions.includes("warehouse" as any)
        ? await resolveInvoiceWarehouses(
            supabase,
            "sales_invoices",
            rawRows.map((row) => row.invoice_id),
          )
        : new Map<string, { id: string | null; name: string }>();
      const customerIds = [...new Set(rawRows.map((row) => row.customer_id).filter(Boolean))];
      const customersResult: any = customerIds.length
        ? await supabase.from("customers").select("id,name").in("id", customerIds)
        : { data: [], error: null };
      if (customersResult.error)
        throw new Error(`[SalesGrouped customers] ${customersResult.error.message}`);
      const customerNames = new Map(
        (customersResult?.data ?? []).map((customer: any) => [customer.id, customer.name]),
      );

      //
      // لا خريطة محلية: الأسماء من الكتالوج المشترك.
      //
      // الخريطة السابقة كانت أربعة مفاتيح فقط، فكانت `mobile_money` و`cheque`
      // — وكل طريقة تضيفها المنشأة (الكريمي، جيب) — تُطبع بقيمتها الخام
      // (`cheque`) في تقرير عربي، أو تُسقط إلى «نقدي» الافتراضي في دلالة خاطئة
      // تمامًا. `paymentMethodLabel` يعرف الكتالوج والقيم التاريخية معًا.
      const pmLabel = (value: string | null | undefined) =>
        value ? paymentMethodLabel(value, "ar") : "—";

      const allInvoiceIds = new Set<string>();
      // نفس معادلات قيد الإيراد وقيد COGS (line-economics): الصافي بلا ضريبة،
      // والتكلفة غير المحسوبة لا تُعامل صفرًا ولا تدخل وعاء الربح.
      const overall = new SalesAccumulator();
      const groups = new Map<string, any>();

      for (const row of rawRows) {
        const figures = salesLineFigures(row);
        overall.add(figures);

        // بناء مفتاح تجميع مركب يضم كل الأبعاد المفعلة
        const compositeParts = activeDimensions.map((dim) => {
          if (dim === "customer") return row.customer_id || "walk-in";
          if (dim === "branch") return row.branch_id || "main";
          if (dim === "warehouse")
            return warehouseByInvoice.get(row.invoice_id)?.id || "no-warehouse";
          if (dim === "payment_method") return row.payment_method || "cash";
          return row.product_id || row.item_name_ar || row.item_name || "other";
        });
        const key = compositeParts.join("::");

        const existing =
          groups.get(key) ??
          (() => {
            const base: Record<string, any> = {
              id: key,
              invoice_ids: new Set<string>(),
              acc: new SalesAccumulator(),
            };

            if (activeDimensions.includes("customer")) {
              base.customer_id = row.customer_id;
              base.customer_name = row.customer_id
                ? (customerNames.get(row.customer_id) ?? "عميل غير محدد")
                : "عميل نقدي / غير محدد";
            }
            if (activeDimensions.includes("product")) {
              base.product_id = row.product_id;
              base.sku = row.sku || "—";
              base.product_name = row.item_name_ar || row.item_name || "صنف غير محدد";
              base.item_name_ar = base.product_name;
              base.base_uom_name_ar = row.base_uom_name_ar ?? null;
            }
            if (activeDimensions.includes("payment_method")) {
              base.payment_method = row.payment_method || "cash";
              base.payment_method_name = pmLabel(row.payment_method);
            }
            if (activeDimensions.includes("branch")) {
              base.branch_id = row.branch_id || "main";
              base.branch_name = "الفرع الرئيسي";
            }
            if (activeDimensions.includes("warehouse")) {
              const warehouse = warehouseByInvoice.get(row.invoice_id);
              base.warehouse_id = warehouse?.id ?? null;
              base.warehouse_name = warehouse?.name ?? "بدون مستودع";
            }

            return base;
          })();

        existing.acc.add(figures);
        if (row.invoice_id) allInvoiceIds.add(row.invoice_id);
        if (row.invoice_id) existing.invoice_ids.add(row.invoice_id);

        groups.set(key, existing);
      }

      const rows = Array.from(groups.values()).map((group) => {
        const { acc, invoice_ids, ...dimensions } = group;
        const t = (acc as SalesAccumulator).result();
        return {
          ...dimensions,
          invoice_count: (invoice_ids as Set<string>).size,
          quantity: t.totalQuantity,
          gross_sales: t.grossSales,
          discounts: t.itemDiscounts,
          net_sales: t.netSales,
          tax: t.totalTax,
          total_with_tax: t.grandTotal,
          total_cost: t.totalCost,
          gross_margin: t.grossMargin,
          margin_percentage: t.marginPercentage,
          uncosted_lines: t.uncostedLines,
          uncosted_net_sales: t.uncostedNetSales,
        };
      });

      const sortField = data.sort?.field ?? "net_sales";
      const sortOrder = data.sort?.order ?? "desc";
      rows.sort((a: any, b: any) => {
        const left = a[sortField] ?? 0;
        const right = b[sortField] ?? 0;
        return left < right
          ? sortOrder === "asc"
            ? -1
            : 1
          : left > right
            ? sortOrder === "asc"
              ? 1
              : -1
            : 0;
      });

      const totalRowCount = rows.length;
      const totals = overall.result();
      return applyCostVisibility(await canViewReportCost(supabase, (context as any).userId), {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        metrics: {
          totalRowCount,
          // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة التي تشمل أكثر من صنف.
          invoiceCount: allInvoiceIds.size,
          ...totals,
        },
        costBasisNotice: salesCostBasis(totals),
        meta: {
          appliedFilters: filters,
          costBasisNotice: salesCostBasis(totals),
          uncostedLines: totals.uncostedLines,
          uncostedNetSales: totals.uncostedNetSales,
          currencySymbol: "ر.ي",
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      });
    }),
  );

const comparisonRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: SalesRegisterFilterSchema,
  metricKey: z.string().min(1).max(64),
  /** عدة مؤشرات في طلب واحد: الصفوف تُجلب وتُجمع مرة واحدة لكل فترة. */
  metricKeys: z.array(z.string().min(1).max(64)).max(12).optional(),
  comparisonMode: z.enum(["previous_period", "previous_year"]).default("previous_period"),
});

/** فلاتر سجل المبيعات المشتركة بين المقارنة والملخص اليومي. */
function applySalesRegisterFilters(query: any, filters: Record<string, any>) {
  if (filters.customerIds?.length) query = query.in("customer_id", filters.customerIds);
  else if (filters.customerId) query = query.eq("customer_id", filters.customerId);
  if (filters.productIds?.length) query = query.in("product_id", filters.productIds);
  else if (filters.productId) query = query.eq("product_id", filters.productId);
  if (filters.statuses?.length) query = query.in("status", filters.statuses);
  else if (filters.status) query = query.eq("status", filters.status);
  else query = query.neq("status", "cancelled");
  if (filters.paymentMethods?.length) query = query.in("payment_method", filters.paymentMethods);
  else if (filters.paymentMethod) query = query.eq("payment_method", filters.paymentMethod);
  const term = searchTerm(filters.search);
  if (term)
    query = query.or(
      `invoice_number.ilike.%${term}%,item_name.ilike.%${term}%,sku.ilike.%${term}%`,
    );
  return query;
}

/** يوم المنشأة (YYYY-MM-DD) للحظة مخزنة بتوقيت UTC. */
function businessDateKey(iso: string): string {
  return new Date(Date.parse(iso) + BUSINESS_UTC_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * يحسب كتلة المقارنة بين فترتين على الخادم.
 *
 * تُشتق الفترة السابقة من طول الفترة الحالية، ثم تُجمع القيم مرتين على الخادم،
 * فلا يصل أي تجميع خام إلى المتصفح.
 */
export const executeComparisonReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => comparisonRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const supabase: any = (context as any).supabase;
      const current = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const previous = resolvePreviousPeriodBoundaries(
        filters.startDate,
        filters.endDate,
        data.comparisonMode,
      );

      const buildQuery = (startIso: string, endIso: string) => {
        let query = supabase
          .from("sales_register")
          .select("invoice_item_id,invoice_id,quantity,unit_price,tax,total,net_amount,line_cost");
        query = query.gte("created_at", startIso).lte("created_at", endIso);
        query = applySalesRegisterFilters(query, filters);
        return query.order("invoice_item_id", { ascending: true });
      };

      // كل الصفوف لا أول 1000 فقط (حد PostgREST الافتراضي).
      const [currentRows, previousRows] = await Promise.all([
        fetchAllReportRows<any>(
          () => buildQuery(current.startIso, current.endIso),
          "Comparison current",
        ),
        fetchAllReportRows<any>(
          () => buildQuery(previous.startIso, previous.endIso),
          "Comparison previous",
        ),
      ]);
      const currentResult = { data: currentRows };
      const previousResult = { data: previousRows };

      const aggregate = (rows: Array<Record<string, any>>) => {
        const acc = new SalesAccumulator();
        const invoices = new Set<string>();
        for (const row of rows) {
          acc.addRow(row);
          if (row.invoice_id) invoices.add(row.invoice_id);
        }
        return { ...acc.result(), invoiceCount: invoices.size };
      };

      const currentAggregate = aggregate((currentResult.data ?? []) as Array<Record<string, any>>);
      const previousAggregate = aggregate(
        (previousResult.data ?? []) as Array<Record<string, any>>,
      );

      const canViewCost = await canViewReportCost(supabase, (context as any).userId);
      if (!canViewCost && isCostColumn(data.metricKey)) {
        throw new Error("لا تملك صلاحية عرض التكلفة والهامش");
      }
      const metricKey = data.metricKey;
      const metricLabels: Record<
        string,
        { labelAr: string; format: "money" | "quantity" | "percentage" | "integer" }
      > = {
        grossSales: { labelAr: "إجمالي المبيعات", format: "money" },
        netSales: { labelAr: "صافي المبيعات", format: "money" },
        itemDiscounts: { labelAr: "الخصومات", format: "money" },
        totalCost: { labelAr: "إجمالي التكلفة", format: "money" },
        grossMargin: { labelAr: "هامش الربح الإجمالي", format: "money" },
        marginPercentage: { labelAr: "نسبة هامش الربح", format: "percentage" },
        invoiceCount: { labelAr: "عدد الفواتير", format: "integer" },
        totalQuantity: { labelAr: "الكمية المباعة", format: "quantity" },
        totalTax: { labelAr: "الضريبة", format: "money" },
      };
      const compare = (key: string) => {
        const info = metricLabels[key] ?? { labelAr: key, format: "money" as const };
        const rawCurrent = (currentAggregate as any)[key];
        const rawPrevious = (previousAggregate as any)[key];
        const currentValue = rawCurrent == null ? null : toNumber(rawCurrent);
        const previousValue = rawPrevious == null ? null : toNumber(rawPrevious);
        const absoluteDelta =
          currentValue === null || previousValue === null
            ? null
            : round2(currentValue - previousValue);
        const percentChange =
          absoluteDelta === null || !previousValue
            ? null
            : round2((absoluteDelta / Math.abs(previousValue)) * 100);
        return {
          metricKey: key,
          metricLabelAr: info.labelAr,
          format: info.format,
          currentValue,
          previousValue,
          absoluteDelta,
          percentChange,
        };
      };
      const meta = metricLabels[metricKey] ?? { labelAr: metricKey, format: "money" as const };

      const currentValue = toNumber((currentAggregate as any)[metricKey]);
      const previousValue = toNumber((previousAggregate as any)[metricKey]);
      const absoluteDelta = round2(currentValue - previousValue);
      const percentChange =
        previousValue === 0 ? null : round2((absoluteDelta / Math.abs(previousValue)) * 100);

      return {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        comparison: {
          metricKey,
          metricLabelAr: meta.labelAr,
          currentValue,
          previousValue,
          absoluteDelta,
          percentChange,
          previousStartDate: filters.startDate ? previous.startDate : null,
          previousEndDate: filters.endDate ? previous.endDate : null,
          format: meta.format,
        },
        // مؤشرات التكلفة والهامش لا تُرسل لمن لا يملك صلاحية رؤيتها.
        comparisons: (canViewCost
          ? (data.metricKeys ?? [])
          : (data.metricKeys ?? []).filter((key: string) => !isCostColumn(key))
        ).map(compare),
        costHidden: !canViewCost,
        period: {
          currentStartDate: filters.startDate ?? null,
          currentEndDate: filters.endDate ?? null,
          previousStartDate: filters.startDate ? previous.startDate : null,
          previousEndDate: filters.endDate ? previous.endDate : null,
        },
      };
    }),
  );

const dailySummaryRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: SalesRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
});

/**
 * الملخص اليومي للمبيعات: صف لكل يوم من أيام المنشأة (Asia/Aden) بإجمالياته.
 * التجميع كله هنا في الخادم؛ الواجهة تعرض الصفوف والإجماليات كما هي.
 */
export const executeSalesDailySummaryReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => dailySummaryRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const supabase: any = (context as any).supabase;
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);

      const rawRows = await fetchAllReportRows<Record<string, any>>(() => {
        let query = supabase
          .from("sales_register")
          .select(
            "invoice_item_id,invoice_id,created_at,quantity,unit_price,tax,total,net_amount,line_cost",
          );
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        query = applySalesRegisterFilters(query, filters);
        return query.order("invoice_item_id", { ascending: true });
      }, "SalesDailySummary");

      const days = new Map<string, { acc: SalesAccumulator; invoices: Set<string> }>();
      const overall = new SalesAccumulator();
      const allInvoices = new Set<string>();
      for (const row of rawRows) {
        const key = businessDateKey(row.created_at);
        const day = days.get(key) ?? { acc: new SalesAccumulator(), invoices: new Set<string>() };
        day.acc.addRow(row);
        overall.addRow(row);
        if (row.invoice_id) {
          day.invoices.add(row.invoice_id);
          allInvoices.add(row.invoice_id);
        }
        days.set(key, day);
      }

      const rows = [...days.entries()].map(([businessDate, day]) => {
        const totals = day.acc.result();
        return {
          id: businessDate,
          business_date: businessDate,
          invoice_count: day.invoices.size,
          quantity: totals.totalQuantity,
          gross_sales: totals.grossSales,
          discounts: totals.itemDiscounts,
          net_sales: totals.netSales,
          tax: totals.totalTax,
          total_cost: totals.totalCost,
          gross_margin: totals.grossMargin,
          margin_percentage: totals.marginPercentage,
          average_invoice: day.invoices.size ? round2(totals.netSales / day.invoices.size) : null,
        };
      });
      const sortField = data.sort?.field ?? "business_date";
      const ascending = (data.sort?.order ?? "desc") === "asc";
      rows.sort((a: any, b: any) => {
        const left = a[sortField] ?? 0;
        const right = b[sortField] ?? 0;
        return (left < right ? -1 : left > right ? 1 : 0) * (ascending ? 1 : -1);
      });

      const totals = overall.result();
      const dayCount = rows.length;
      const totalRowCount = dayCount;
      return applyCostVisibility(await canViewReportCost(supabase, (context as any).userId), {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        metrics: {
          totalRowCount,
          dayCount,
          invoiceCount: allInvoices.size,
          averageDailySales: dayCount ? round2(totals.netSales / dayCount) : null,
          ...totals,
        },
        costBasisNotice: salesCostBasis(totals),
        meta: {
          appliedFilters: filters,
          currencySymbol: "ر.ي",
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      });
    }),
  );
