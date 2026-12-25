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
import {
  SalesAccumulator,
  SalesReturnAccumulator,
  salesAfterReturns,
  salesCostBasis,
  salesLineFigures,
  salesReturnFigures,
} from "../line-economics";
import { aggregateRows } from "./aggregate";
import { cachedReport, reportCacheKey } from "./cache";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { applyReturnLineFilters, applySalesLineFilters, statusIncluded } from "./filters";
import {
  canViewReportCost,
  fetchAllReportRows,
  paginationSchema,
  searchTerm,
  sortSchema,
  toNumber,
} from "./shared";
import { buildReportResponse, sortReportRows, withReportResponse } from "./contract";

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
      const applyFilters = (query: any) => applySalesLineFilters(query, filters);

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
      const supabase: any = context.supabase;
      const dimensions: SalesDimension[] =
        data.dimensions && data.dimensions.length > 0
          ? data.dimensions
          : [data.groupBy || "product"];
      const sortField = data.sort?.field ?? "net_sales";
      const sortOrder = data.sort?.order ?? "desc";
      // التجميع الكامل قبل الترقيم يُخزّن مؤقتاً: تغيير الصفحة لا يعيد الجلب (PF7).
      const key = reportCacheKey({
        userId: context.userId,
        reportId: data.reportId,
        kind: "sales-grouped",
        filters: data.filters,
        sort: data.sort,
        extra: dimensions,
      });
      const result = await cachedReport(key, () =>
        computeSalesGrouped(supabase, data.filters, dimensions, sortField, sortOrder),
      );
      return applyCostVisibility(
        await canViewReportCost(supabase, context.userId),
        buildReportResponse({
          reportId: data.reportId,
          allRows: result.rows,
          metrics: result.metrics,
          filters: data.filters,
          page: data.pagination?.page,
          pageSize: data.pagination?.pageSize,
          costBasisNotice: result.costBasisNotice,
          uncostedLines: result.metrics.uncostedLines ?? undefined,
          meta: { uncostedNetSales: result.metrics.uncostedNetSales },
        }),
      );
    }),
  );

type SalesDimension = "product" | "customer" | "branch" | "warehouse" | "payment_method";

const SALES_LINE_COLUMNS = [
  "invoice_item_id",
  "invoice_id",
  "customer_id",
  "customer_name",
  "warehouse_id",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "unit_price",
  "tax",
  "total",
  "net_amount",
  "line_cost",
  "payment_method",
  "base_uom_name_ar",
] as const;

const SALES_RETURN_COLUMNS = [
  "return_item_id",
  "invoice_id",
  "invoice_item_id",
  "customer_id",
  "customer_name",
  "warehouse_id",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "tax",
  "total",
] as const;

interface SalesGroupAcc {
  dims: Record<string, unknown>;
  sales: SalesAccumulator;
  returns: SalesReturnAccumulator;
  invoices: Set<string>;
}

/**
 * يجمع بنود المبيعات ومرتجعاتها في الخادم حسب الأبعاد المختارة.
 *
 * المرتجع يُربط ببند الفاتورة الأصلي (`invoice_item_id`) فيُطرح بنفس صافيه
 * وتكلفته (D2)، ولا يدخل إلا إن كانت فاتورته الأصلية ضمن فلتر الحالة.
 */
async function computeSalesGrouped(
  supabase: any,
  filters: Record<string, any>,
  dimensions: SalesDimension[],
  sortField: string,
  sortOrder: "asc" | "desc",
) {
  const [lines, returnLines] = await Promise.all([
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_register",
      columns: SALES_LINE_COLUMNS,
      key: "invoice_item_id",
      apply: (query) => applySalesLineFilters(query, filters),
      context: "SalesGrouped",
    }),
    // البحث النصي وفلتر طريقة الدفع يخصّان الفاتورة؛ يُطبّقان على المرتجع عبر فاتورته.
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_return_register",
      columns: SALES_RETURN_COLUMNS,
      key: "return_item_id",
      apply: (query) => applyReturnLineFilters(query, filters, "customer"),
      context: "SalesGroupedReturns",
    }),
  ]);

  const lineById = new Map(lines.map((line) => [line.invoice_item_id as string, line]));
  const missingLineIds = returnLines
    .map((row) => row.invoice_item_id as string | null)
    .filter((id): id is string => Boolean(id) && !lineById.has(id as string));
  // بنود مرتجعة من فواتير خارج الفترة: تُجلب سطورها الأصلية للتكلفة والحالة وطريقة الدفع.
  const originals = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "sales_register",
    columns: ["invoice_item_id", "quantity", "net_amount", "line_cost", "status", "payment_method"],
    idColumn: "invoice_item_id",
    ids: missingLineIds,
    context: "SalesGroupedReturnOrigins",
  });
  const originalById = new Map(lineById);
  for (const row of originals) originalById.set(row.invoice_item_id, row);

  const invoiceIdsWithoutLine = returnLines
    .filter((row) => !row.invoice_item_id || !originalById.has(row.invoice_item_id))
    .map((row) => row.invoice_id);
  const invoiceHeaders = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "sales_invoice_register",
    columns: ["invoice_id", "status", "payment_method", "invoice_number"],
    idColumn: "invoice_id",
    ids: invoiceIdsWithoutLine,
    context: "SalesGroupedReturnInvoices",
  });
  const headerById = new Map(invoiceHeaders.map((row) => [row.invoice_id as string, row]));

  const term = searchTerm(filters.search);
  const paymentFilter: string[] | null = filters.paymentMethods?.length
    ? filters.paymentMethods
    : filters.paymentMethod
      ? [filters.paymentMethod]
      : null;
  const returns: Record<string, any>[] = returnLines.flatMap((row): Record<string, any>[] => {
    const original = row.invoice_item_id ? originalById.get(row.invoice_item_id) : undefined;
    const header = headerById.get(row.invoice_id);
    const inPeriodLine = row.invoice_item_id ? lineById.get(row.invoice_item_id) : undefined;
    // سطر البيع داخل الفترة مرّ بكل الفلاتر بالفعل.
    if (!inPeriodLine) {
      const status = original?.status ?? header?.status;
      if (!statusIncluded(status, filters)) return [];
      const method = original?.payment_method ?? header?.payment_method ?? null;
      if (paymentFilter && !paymentFilter.includes(method)) return [];
      if (term) {
        const haystack = [header?.invoice_number, row.item_name, row.item_name_ar, row.sku]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(term.toLowerCase())) return [];
      }
      // فاتورة لا تراها صلاحيات المستخدم: لا يُطرح مرتجعها.
      if (!original && !header) return [];
      return [{ ...row, payment_method: method, original }];
    }
    return [{ ...row, payment_method: inPeriodLine.payment_method, original: inPeriodLine }];
  });

  const warehouseIds = new Set<string>();
  if (dimensions.includes("warehouse")) {
    for (const row of lines) if (row.warehouse_id) warehouseIds.add(row.warehouse_id);
    for (const row of returns) if (row.warehouse_id) warehouseIds.add(row.warehouse_id);
  }
  const warehouses = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "warehouses",
    columns: ["id", "name", "name_ar"],
    idColumn: "id",
    ids: warehouseIds,
    context: "SalesGroupedWarehouses",
  });
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name_ar || w.name]));

  const keyOf = (row: Record<string, any>) =>
    dimensions
      .map((dim) => {
        if (dim === "customer") return row.customer_id || "walk-in";
        if (dim === "branch") return "main";
        if (dim === "warehouse") return row.warehouse_id || "no-warehouse";
        if (dim === "payment_method") return row.payment_method || "cash";
        return row.product_id || row.item_name_ar || row.item_name || "other";
      })
      .join("::");
  const dimsOf = (row: Record<string, any>) => {
    const dims: Record<string, unknown> = {};
    if (dimensions.includes("customer")) {
      dims.customer_id = row.customer_id ?? null;
      dims.customer_name = row.customer_id
        ? (row.customer_name ?? "عميل غير محدد")
        : "عميل نقدي / غير محدد";
    }
    if (dimensions.includes("product")) {
      dims.product_id = row.product_id ?? null;
      dims.sku = row.sku || "—";
      dims.product_name = row.item_name_ar || row.item_name || "صنف غير محدد";
      dims.item_name_ar = dims.product_name;
      dims.base_uom_name_ar = row.base_uom_name_ar ?? null;
    }
    if (dimensions.includes("payment_method")) {
      dims.payment_method = row.payment_method || "cash";
      dims.payment_method_name = row.payment_method
        ? paymentMethodLabel(row.payment_method, "ar")
        : "—";
    }
    if (dimensions.includes("branch")) {
      dims.branch_id = "main";
      dims.branch_name = "الفرع الرئيسي";
    }
    if (dimensions.includes("warehouse")) {
      dims.warehouse_id = row.warehouse_id ?? null;
      dims.warehouse_name = row.warehouse_id
        ? (warehouseName.get(row.warehouse_id) ?? "مستودع غير معروف")
        : "بدون مستودع";
    }
    return dims;
  };

  type Tagged = { kind: "sale" | "return"; row: Record<string, any> };
  const tagged: Tagged[] = [
    ...lines.map((row) => ({ kind: "sale" as const, row })),
    ...returns.map((row) => ({ kind: "return" as const, row })),
  ];
  const newAcc = (dims: Record<string, unknown>): SalesGroupAcc => ({
    dims,
    sales: new SalesAccumulator(),
    returns: new SalesReturnAccumulator(),
    invoices: new Set(),
  });
  const aggregated = aggregateRows(tagged, {
    keyOf: (item) => keyOf(item.row),
    init: (item) => newAcc(dimsOf(item.row)),
    initTotals: () => newAcc({}),
    add: (acc, item) => {
      if (item.kind === "sale") {
        acc.sales.add(salesLineFigures(item.row));
        if (item.row.invoice_id) acc.invoices.add(item.row.invoice_id);
      } else {
        acc.returns.add(salesReturnFigures(item.row, item.row.original));
      }
    },
    finalize: (acc, id) => {
      const t = acc.sales.result();
      const r = acc.returns.result();
      const after = salesAfterReturns(t, acc.returns);
      return {
        id,
        ...acc.dims,
        invoice_count: acc.invoices.size,
        quantity: t.totalQuantity,
        returned_quantity: r.returnedQuantity,
        net_quantity: round2(t.totalQuantity - r.returnedQuantity),
        gross_sales: t.grossSales,
        discounts: t.itemDiscounts,
        net_sales: t.netSales,
        sales_returns: r.salesReturns,
        net_after_returns: after.netSalesAfterReturns,
        tax: t.totalTax,
        total_with_tax: t.grandTotal,
        total_cost: after.costAfterReturns,
        gross_margin: after.grossMarginAfterReturns,
        margin_percentage: after.marginPercentageAfterReturns,
        uncosted_lines: t.uncostedLines,
        uncosted_net_sales: t.uncostedNetSales,
      };
    },
  });

  const totalsAcc = aggregated.totals!;
  const totals = totalsAcc.sales.result();
  const returnTotals = totalsAcc.returns.result();
  const after = salesAfterReturns(totals, totalsAcc.returns);
  return {
    rows: sortReportRows(aggregated.rows, sortField, sortOrder),
    costBasisNotice: salesCostBasis(totals),
    metrics: {
      // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة متعددة الأصناف.
      invoiceCount: totalsAcc.invoices.size,
      ...totals,
      ...returnTotals,
      ...after,
    } as Record<string, number | null>,
  };
}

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
  // الفترة يحددها المستدعي (الحالية أو السابقة)، فتُستبعد من الفلاتر هنا.
  return applySalesLineFilters(query, { ...filters, startDate: undefined, endDate: undefined });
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
