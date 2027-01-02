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
import { invoiceRemaining } from "./calculations/party-ledger";
import { cachedReport, reportCacheKey } from "./cache";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import {
  applyDateFilter,
  applyOneOrMany,
  applyReturnLineFilters,
  applySalesLineFilters,
  applyStatusFilter,
  statusIncluded,
} from "./filters";
import {
  comparePeriodMetric,
  periodMetrics,
  summarizeDailySettlement,
} from "./calculations/sales-summary";
import {
  enrichCustomerSalesRows,
  filterCustomerSalesRows,
  hasCustomerPostFilter,
  recomputeCustomerSalesMetrics,
} from "./calculations/customer-sales";
import {
  canViewReportCost,
  fetchAllReportRows,
  paginationSchema,
  searchTerm,
  sortSchema,
  toNumber,
} from "./shared";
import { buildReportResponse, sortReportRows, withReportResponse } from "./contract";
import { resolveCompanyCurrencySymbol } from "./currency";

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

      const [canViewCost, currencySymbol] = await Promise.all([
        canViewReportCost(supabase, (context as any).userId),
        resolveCompanyCurrencySymbol(supabase),
      ]);
      return applyCostVisibility(canViewCost, {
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
          currencySymbol,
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
      if (dimensions.includes("branch")) {
        throw new Error("تقرير المبيعات حسب الفرع غير متاح لعدم وجود جدول فروع في النظام");
      }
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

type SalesDimension =
  | "product"
  | "customer"
  | "branch"
  | "warehouse"
  | "payment_method"
  /** داخلي: يوم المنشأة، للملخص اليومي. البيع بيوم فاتورته والمرتجع بيوم إرجاعه. */
  | "day";

const SALES_LINE_COLUMNS = [
  "invoice_item_id",
  "invoice_id",
  "created_at",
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
  "created_at",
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
  /** أول وآخر لحظة بيع في المجموعة (لتقارير نشاط العملاء). */
  firstSaleAt: string | null;
  lastSaleAt: string | null;
}

/**
 * يجمع بنود المبيعات ومرتجعاتها في الخادم حسب الأبعاد المختارة.
 *
 * المرتجع يُربط ببند الفاتورة الأصلي (`invoice_item_id`) فيُطرح بنفس صافيه
 * وتكلفته (D2)، ولا يدخل إلا إن كانت فاتورته الأصلية ضمن فلتر الحالة.
 */
export async function computeSalesGrouped(
  supabase: any,
  filters: Record<string, any>,
  dimensions: SalesDimension[],
  sortField: string,
  sortOrder: "asc" | "desc",
) {
  const isCustomerOnly = dimensions.length === 1 && dimensions[0] === "customer";
  const lineFilters = isCustomerOnly ? { ...filters, search: undefined } : filters;
  const [lines, returnLines] = await Promise.all([
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_register",
      columns: SALES_LINE_COLUMNS,
      key: "invoice_item_id",
      apply: (query) => applySalesLineFilters(query, lineFilters),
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
      if (term && !isCustomerOnly) {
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
        if (dim === "branch") return "unassigned";
        if (dim === "warehouse") return row.warehouse_id || "no-warehouse";
        if (dim === "payment_method") return row.payment_method || "cash";
        if (dim === "day") return businessDateKey(row.created_at);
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
    if (dimensions.includes("day")) dims.business_date = businessDateKey(row.created_at);
    if (dimensions.includes("branch")) {
      dims.branch_id = null;
      dims.branch_name = "غير مفعّل";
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
    firstSaleAt: null,
    lastSaleAt: null,
  });
  const aggregated = aggregateRows(tagged, {
    keyOf: (item) => keyOf(item.row),
    init: (item) => newAcc(dimsOf(item.row)),
    initTotals: () => newAcc({}),
    add: (acc, item) => {
      if (item.kind === "sale") {
        acc.sales.add(salesLineFigures(item.row));
        if (item.row.invoice_id) acc.invoices.add(item.row.invoice_id);
        const at = item.row.created_at as string | null;
        if (at) {
          if (!acc.firstSaleAt || at < acc.firstSaleAt) acc.firstSaleAt = at;
          if (!acc.lastSaleAt || at > acc.lastSaleAt) acc.lastSaleAt = at;
        }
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
        average_invoice: acc.invoices.size
          ? round2(after.netSalesAfterReturns / acc.invoices.size)
          : null,
        first_invoice_at: acc.firstSaleAt,
        last_invoice_at: acc.lastSaleAt,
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

  // تجميع حسب العميل وحده: يُضاف المسدد والمتبقي والهاتف وحصة المبيعات وحالة التحصيل.
  let collections: { paid: number; remaining: number; invoicesTotal: number } | null = null;
  let finalRows: Record<string, any>[] = aggregated.rows;
  if (isCustomerOnly) {
    collections = await attachCustomerCollections(supabase, aggregated.rows, lines);
    const customerIds = aggregated.rows
      .map((row) => String(row.id ?? ""))
      .filter((id) => id && id !== "walk-in");
    const customerRecords = await fetchRowsByIds<{
      id: string;
      name?: string | null;
      phone?: string | null;
    }>(supabase, {
      source: "customers",
      columns: ["id", "name", "phone"],
      idColumn: "id",
      ids: customerIds,
      context: "SalesGroupedCustomerInfo",
    });
    const customerInfo = new Map(
      customerRecords.map((c) => [c.id, { name: c.name, phone: c.phone }]),
    );
    finalRows = enrichCustomerSalesRows(aggregated.rows, customerInfo);
  }

  const totalsAcc = aggregated.totals!;
  const totals = totalsAcc.sales.result();
  const returnTotals = totalsAcc.returns.result();
  const after = salesAfterReturns(totals, totalsAcc.returns);
  let metrics: Record<string, number | null> = {
    // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة متعددة الأصناف.
    invoiceCount: totalsAcc.invoices.size,
    ...totals,
    ...returnTotals,
    ...after,
    ...(collections
      ? {
          invoicesTotal: collections.invoicesTotal,
          paidAmount: collections.paid,
          remainingAmount: collections.remaining,
          collectionRate:
            collections.invoicesTotal > 0
              ? round2((collections.paid / collections.invoicesTotal) * 100)
              : null,
          customerCount: aggregated.rows.length,
          averageInvoice: totalsAcc.invoices.size
            ? round2(after.netSalesAfterReturns / totalsAcc.invoices.size)
            : null,
        }
      : {}),
  };

  if (isCustomerOnly) {
    const postFilter = {
      collectionStatus: filters.collectionStatus,
      excludeWalkIn: filters.excludeWalkIn,
      minNetSales: filters.minNetSales,
      search: term || undefined,
    };
    if (hasCustomerPostFilter(postFilter)) {
      finalRows = filterCustomerSalesRows(finalRows, postFilter);
      // إعادة حساب حصة المبيعات والمؤشرات الإجمالية لتطابق العملاء المعروضين تماماً.
      const totalAfter = finalRows.reduce(
        (sum, r) => sum + Math.max(0, Number(r.net_after_returns ?? 0)),
        0,
      );
      finalRows = finalRows.map((row) => ({
        ...row,
        sales_share:
          totalAfter > 0.01
            ? round2((Math.max(0, Number(row.net_after_returns ?? 0)) / totalAfter) * 100)
            : 0,
      }));
      metrics = recomputeCustomerSalesMetrics(finalRows, metrics);
    }
  }

  return {
    rows: sortReportRows(finalRows, sortField, sortOrder),
    costBasisNotice: salesCostBasis(totals),
    metrics,
  };
}

/**
 * يضيف لكل صف عميل: إجمالي فواتير الفترة شاملة الضريبة، والمسدد منها، والمتبقي،
 * ونسبة التحصيل. الأرقام من رأس الفاتورة (`sales_invoice_register`) نفسه الذي
 * تعتمد عليه شاشة الفواتير المستحقة، فلا يختلف المتبقي بين التقريرين.
 */
async function attachCustomerCollections(
  supabase: any,
  rows: Record<string, any>[],
  lines: Record<string, any>[],
) {
  const invoiceIds = new Set<string>();
  for (const line of lines) if (line.invoice_id) invoiceIds.add(line.invoice_id);
  const headers = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "sales_invoice_register",
    columns: ["invoice_id", "customer_id", "total", "paid"],
    idColumn: "invoice_id",
    ids: invoiceIds,
    context: "SalesGroupedCustomerCollections",
  });
  const byCustomer = new Map<string, { total: number; paid: number; remaining: number }>();
  for (const header of headers) {
    const key = header.customer_id || "walk-in";
    const acc = byCustomer.get(key) ?? { total: 0, paid: 0, remaining: 0 };
    const total = toNumber(header.total);
    const remaining = invoiceRemaining(header);
    acc.total += total;
    acc.remaining += remaining;
    acc.paid += Math.max(0, total - remaining);
    byCustomer.set(key, acc);
  }
  let paid = 0;
  let remaining = 0;
  let invoicesTotal = 0;
  for (const row of rows) {
    const acc = byCustomer.get(String(row.id));
    const total = round2(acc?.total ?? 0);
    const rowPaid = round2(acc?.paid ?? 0);
    const rowRemaining = round2(acc?.remaining ?? 0);
    row.invoices_total = total;
    row.paid_amount = rowPaid;
    row.remaining_amount = rowRemaining;
    row.collection_rate = total > 0 ? round2((rowPaid / total) * 100) : null;
    paid += rowPaid;
    remaining += rowRemaining;
    invoicesTotal += total;
  }
  return { paid: round2(paid), remaining: round2(remaining), invoicesTotal: round2(invoicesTotal) };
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
      const previous = resolvePreviousPeriodBoundaries(
        filters.startDate,
        filters.endDate,
        data.comparisonMode,
      );
      const previousFilters = {
        ...filters,
        startDate: filters.startDate ? previous.startDate : undefined,
        endDate: filters.endDate ? previous.endDate : undefined,
      };

      // نفس محرك التقارير المجمعة: المرتجعات مطروحة، وكل فترة تُخزّن مؤقتاً.
      const totalsFor = (periodFilters: Record<string, any>) =>
        cachedReport(
          reportCacheKey({
            userId: context.userId,
            reportId: data.reportId,
            kind: "sales-period-totals",
            filters: periodFilters,
          }),
          () => computeSalesGrouped(supabase, periodFilters, [], "net_sales", "desc"),
        ).then((result) => periodMetrics(result.metrics));
      const [currentAggregate, previousAggregate] = await Promise.all([
        totalsFor(filters),
        totalsFor(previousFilters),
      ]);

      const canViewCost = await canViewReportCost(supabase, (context as any).userId);
      if (!canViewCost && isCostColumn(data.metricKey)) {
        throw new Error("لا تملك صلاحية عرض التكلفة والهامش");
      }
      const compare = (key: string) =>
        comparePeriodMetric(key, currentAggregate[key], previousAggregate[key]);
      const main = compare(data.metricKey);

      return {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        comparison: {
          ...main,
          currentValue: main.currentValue ?? 0,
          previousValue: main.previousValue ?? 0,
          absoluteDelta: main.absoluteDelta ?? 0,
          previousStartDate: filters.startDate ? previous.startDate : null,
          previousEndDate: filters.endDate ? previous.endDate : null,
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
 * الملخص اليومي للمبيعات: صف لكل يوم من أيام المنشأة (Asia/Aden).
 * البيع والمرتجع والربح من محرك التجميع نفسه (المرتجع بيوم إرجاعه)، والنقدي والآجل من
 * رؤوس الفواتير حسب طريقة الدفع، والمحصّل من الديون من سندات القبض في اليوم.
 */
export const executeSalesDailySummaryReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => dailySummaryRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const supabase: any = (context as any).supabase;
      const key = reportCacheKey({
        userId: context.userId,
        reportId: data.reportId,
        kind: "sales-daily-summary",
        filters,
        sort: data.sort,
      });
      const result = await cachedReport(key, () =>
        computeSalesDailySummary(
          supabase,
          filters,
          data.sort?.field ?? "business_date",
          data.sort?.order ?? "desc",
        ),
      );
      return applyCostVisibility(
        await canViewReportCost(supabase, (context as any).userId),
        buildReportResponse({
          reportId: data.reportId,
          allRows: result.rows,
          metrics: result.metrics,
          filters,
          page: data.pagination?.page,
          pageSize: data.pagination?.pageSize,
          costBasisNotice: result.costBasisNotice,
          uncostedLines: result.metrics.uncostedLines ?? undefined,
        }),
      );
    }),
  );

async function computeSalesDailySummary(
  supabase: any,
  filters: Record<string, any>,
  sortField: string,
  sortOrder: "asc" | "desc",
) {
  const [grouped, headers, receipts] = await Promise.all([
    computeSalesGrouped(supabase, filters, ["day"], "business_date", "desc"),
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_invoice_register",
      columns: ["invoice_id", "created_at", "payment_method", "total", "status"],
      key: "invoice_id",
      apply: (query) => applySalesHeaderFilters(query, filters),
      context: "SalesDailyHeaders",
    }),
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "customer_receipt_register",
      columns: ["payment_id", "payment_date", "transaction_type", "amount", "invoice_id"],
      key: "payment_id",
      apply: (query) => {
        if (filters.startDate) query = query.gte("payment_date", filters.startDate);
        if (filters.endDate) query = query.lte("payment_date", filters.endDate);
        return applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId);
      },
      context: "SalesDailyReceipts",
    }),
  ]);
  const settlement = summarizeDailySettlement(headers as any[], receipts as any[]);
  const dayKeys = new Set<string>([
    // مفتاح المجموعة في بعد اليوم هو يوم المنشأة نفسه.
    ...grouped.rows.map((row) => row.id),
    ...settlement.keys(),
  ]);
  const byDay = new Map(grouped.rows.map((row) => [row.id, row]));
  const rows = [...dayKeys].map((day) => {
    const sales = byDay.get(day);
    const money = settlement.get(day) ?? { cash: 0, credit: 0, collected: 0 };
    return {
      id: day,
      business_date: day,
      invoice_count: sales?.invoice_count ?? 0,
      quantity: sales?.quantity ?? 0,
      gross_sales: sales?.gross_sales ?? 0,
      discounts: sales?.discounts ?? 0,
      net_sales: sales?.net_sales ?? 0,
      sales_returns: sales?.sales_returns ?? 0,
      net_after_returns: sales?.net_after_returns ?? 0,
      tax: sales?.tax ?? 0,
      cash_sales: money.cash,
      credit_sales: money.credit,
      debt_collections: money.collected,
      total_cost: sales?.total_cost ?? null,
      gross_margin: sales?.gross_margin ?? null,
      margin_percentage: sales?.margin_percentage ?? null,
      average_invoice: sales?.invoice_count ? round2(sales.net_sales / sales.invoice_count) : null,
    };
  });
  let best: { day: string; value: number } | null = null;
  let cash = 0;
  let credit = 0;
  let collected = 0;
  for (const row of rows) {
    cash += row.cash_sales;
    credit += row.credit_sales;
    collected += row.debt_collections;
    if (!best || row.net_after_returns > best.value)
      best = { day: row.business_date, value: row.net_after_returns };
  }
  const dayCount = rows.length;
  return {
    rows: sortReportRows(rows, sortField, sortOrder),
    costBasisNotice: grouped.costBasisNotice,
    metrics: {
      ...grouped.metrics,
      dayCount,
      averageDailySales: dayCount
        ? round2(Number(grouped.metrics.netSalesAfterReturns ?? 0) / dayCount)
        : null,
      bestDayNetSales: best ? best.value : null,
      cashSales: round2(cash),
      creditSales: round2(credit),
      debtCollections: round2(collected),
    } as Record<string, number | null>,
    meta: { bestDay: best?.day ?? null },
  };
}

/** فلاتر رؤوس فواتير البيع (`sales_invoice_register`) بنفس معنى فلاتر البنود. */
function applySalesHeaderFilters(query: any, filters: Record<string, any>) {
  query = applyDateFilter(query, filters);
  query = applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId);
  query = applyOneOrMany(query, "payment_method", filters.paymentMethods, filters.paymentMethod);
  query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
  query = applyOneOrMany(query, "created_by", filters.userIds, filters.userId);
  return applyStatusFilter(query, filters);
}
