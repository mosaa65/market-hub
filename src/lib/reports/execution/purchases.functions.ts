/**
 * تقارير المشتريات في الخادم: سجل البنود والتجميع حسب البعد.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { PurchaseRegisterFilterSchema } from "../data-providers/filter-schemas";
import { resolveDateRangeBoundaries } from "../rules";
import {
  PurchaseAccumulator,
  PurchaseReturnAccumulator,
  purchaseAfterReturns,
  purchaseLineFigures,
  purchaseReturnFigures,
} from "../line-economics";
import { applyCostVisibility } from "../cost-visibility";
import { canViewReportCost, fetchAllReportRows, paginationSchema, searchTerm, sortSchema } from "./shared";
import { buildReportResponse, sortReportRows, withReportResponse } from "./contract";
import { resolveCompanyCurrencySymbol } from "./currency";
import { aggregateRows } from "./aggregate";
import { cachedReport, reportCacheKey } from "./cache";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { applyPurchaseLineFilters, applyReturnLineFilters, statusIncluded } from "./filters";

const purchasesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: PurchaseRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
});
const groupedPurchasesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: PurchaseRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
  groupBy: z.enum(["supplier", "product", "warehouse", "payment_method"]).optional(),
  dimensions: z.array(z.enum(["supplier", "product", "warehouse", "payment_method"])).optional(),
});

const PURCHASE_SORT_FIELDS = new Set([
  "created_at",
  "total",
  "quantity",
  "unit_cost",
  "invoice_number",
]);

export const executePurchaseRegisterReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => purchasesRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const sortField = PURCHASE_SORT_FIELDS.has(data.sort?.field ?? "")
        ? data.sort!.field
        : "created_at";
      const ascending = (data.sort?.order ?? "desc") === "asc";
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const supabase: any = (context as any).supabase;

      let pageQuery = supabase.from("purchase_register").select("*", { count: "exact" });
      const applyFilters = (query: any) => applyPurchaseLineFilters(query, filters);
      pageQuery = applyFilters(pageQuery)
        .order(sortField, { ascending })
        .range((page - 1) * pageSize, page * pageSize - 1);
      const [pageResult, metricRows] = await Promise.all([
        pageQuery,
        fetchAllReportRows<any>(
          () =>
            applyFilters(
              supabase
                .from("purchase_register")
                .select(
                  "purchase_item_id,quantity,unit_cost,tax,total,net_amount,allocated_additional_cost",
                ),
            ).order("purchase_item_id", { ascending: true }),
          "PurchaseRegister metrics",
        ),
      ]);
      if (pageResult.error) throw new Error(`[PurchaseRegister] ${pageResult.error.message}`);
      const metricsResult = { data: metricRows };

      // نفس معادلات قيد الشراء: الصافي بلا ضريبة، والمخزون = الإجمالي + التكاليف الإضافية.
      const purchaseTotals = new PurchaseAccumulator();
      for (const row of metricsResult.data ?? []) purchaseTotals.addRow(row);
      const totalRowCount = pageResult.count ?? 0;
      const [canViewCost, currencySymbol] = await Promise.all([
        canViewReportCost(supabase, (context as any).userId),
        resolveCompanyCurrencySymbol(supabase),
      ]);
      return applyCostVisibility(canViewCost, {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows: ((pageResult.data ?? []) as Array<Record<string, any>>).map((row) => {
          const figures = purchaseLineFigures(row);
          return {
            ...row,
            gross_purchases: figures.gross,
            discount: figures.discount,
            net_purchases: figures.net,
            additional_costs: figures.additionalCosts,
            inventory_cost: figures.inventoryCost,
          };
        }),
        metrics: {
          totalRowCount,
          ...purchaseTotals.result(),
        },
        meta: {
          appliedFilters: filters,
          currencySymbol,
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      });
    }),
  );

/** يجمع سجلات المشتريات في الخادم ويدعم التجميع متعدد الأبعاد. */
export const executePurchasesGroupedReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => groupedPurchasesRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const supabase: any = context.supabase;
      const dimensions: PurchaseDimension[] =
        data.dimensions && data.dimensions.length > 0
          ? data.dimensions
          : [data.groupBy || "supplier"];
      const sortField = data.sort?.field ?? "net_purchases";
      const sortOrder = data.sort?.order ?? "desc";
      const key = reportCacheKey({
        userId: context.userId,
        reportId: data.reportId,
        kind: "purchases-grouped",
        filters: data.filters,
        sort: data.sort,
        extra: dimensions,
      });
      const result = await cachedReport(key, () =>
        computePurchasesGrouped(supabase, data.filters, dimensions, sortField, sortOrder),
      );
      const [canViewCost, currencySymbol] = await Promise.all([
        canViewReportCost(supabase, context.userId),
        resolveCompanyCurrencySymbol(supabase),
      ]);
      return applyCostVisibility(
        canViewCost,
        buildReportResponse({
          currencySymbol,
          reportId: data.reportId,
          allRows: result.rows,
          metrics: result.metrics,
          filters: data.filters,
          page: data.pagination?.page,
          pageSize: data.pagination?.pageSize,
        }),
      );
    }),
  );

type PurchaseDimension = "supplier" | "product" | "warehouse" | "payment_method";

const PURCHASE_LINE_COLUMNS = [
  "purchase_item_id",
  "invoice_id",
  "supplier_id",
  "supplier_name",
  "warehouse_id",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "unit_cost",
  "tax",
  "total",
  "net_amount",
  "allocated_additional_cost",
  "payment_method",
  "base_uom_name_ar",
] as const;

const PURCHASE_RETURN_COLUMNS = [
  "return_item_id",
  "return_id",
  "invoice_id",
  "invoice_item_id",
  "supplier_id",
  "supplier_name",
  "warehouse_id",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "unit_cost",
  "landed_cost_amount",
  "tax",
  "total",
] as const;

interface PurchaseGroupAcc {
  dims: Record<string, unknown>;
  purchases: PurchaseAccumulator;
  returns: PurchaseReturnAccumulator;
  invoices: Set<string>;
}

/** يجمع بنود المشتريات في الخادم حسب الأبعاد المختارة بمحرك التجميع الواحد. */
export async function computePurchasesGrouped(
  supabase: any,
  filters: Record<string, any>,
  dimensions: PurchaseDimension[],
  sortField: string,
  sortOrder: "asc" | "desc",
) {
  const [lines, returnLines] = await Promise.all([
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "purchase_register",
      columns: PURCHASE_LINE_COLUMNS,
      key: "purchase_item_id",
      apply: (query) => applyPurchaseLineFilters(query, filters),
      context: "PurchasesGrouped",
    }),
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "purchase_return_register",
      columns: PURCHASE_RETURN_COLUMNS,
      key: "return_item_id",
      apply: (query) => applyReturnLineFilters(query, filters, "supplier"),
      context: "PurchasesGroupedReturns",
    }),
  ]);

  const lineById = new Map(lines.map((line) => [line.purchase_item_id as string, line]));
  const missingLineIds = returnLines
    .map((row) => row.invoice_item_id as string | null)
    .filter((id): id is string => Boolean(id) && !lineById.has(id as string));
  const originals = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "purchase_register",
    columns: [
      "purchase_item_id",
      "quantity",
      "net_amount",
      "unit_cost",
      "allocated_additional_cost",
      "status",
      "payment_method",
    ],
    idColumn: "purchase_item_id",
    ids: missingLineIds,
    context: "PurchasesGroupedReturnOrigins",
  });
  const originalById = new Map(lineById);
  for (const row of originals) originalById.set(row.purchase_item_id, row);

  const invoiceIdsWithoutLine = returnLines
    .filter((row) => !row.invoice_item_id || !originalById.has(row.invoice_item_id))
    .map((row) => row.invoice_id);
  const invoiceHeaders = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "purchase_invoice_register",
    columns: ["invoice_id", "status", "payment_method", "invoice_number"],
    idColumn: "invoice_id",
    ids: invoiceIdsWithoutLine,
    context: "PurchasesGroupedReturnInvoices",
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
    }
    return [
      {
        ...row,
        original: original ?? null,
        payment_method: original?.payment_method ?? header?.payment_method ?? null,
      },
    ];
  });

  const warehouseIds = new Set<string>();
  if (dimensions.includes("warehouse")) {
    for (const row of lines) if (row.warehouse_id) warehouseIds.add(row.warehouse_id);
    for (const row of returns) if (row.warehouse_id) warehouseIds.add(row.warehouse_id);
  }
  const warehouses = dimensions.includes("warehouse")
    ? await fetchRowsByIds<Record<string, any>>(supabase, {
        source: "warehouses",
        columns: ["id", "name", "name_ar"],
        idColumn: "id",
        ids: Array.from(warehouseIds),
        context: "PurchasesGroupedWarehouses",
      })
    : [];
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name_ar || w.name]));

  const keyOf = (row: Record<string, any>) =>
    dimensions
      .map((dim) => {
        if (dim === "supplier") return row.supplier_id || "unknown";
        if (dim === "warehouse") return row.warehouse_id || "no-warehouse";
        if (dim === "payment_method") return row.payment_method || "credit";
        return row.product_id || row.item_name_ar || row.item_name || "other";
      })
      .join("::");
  const dimsOf = (row: Record<string, any>) => {
    const dims: Record<string, unknown> = {};
    if (dimensions.includes("supplier")) {
      dims.supplier_id = row.supplier_id ?? null;
      dims.supplier_name = row.supplier_name ?? "مورد غير محدد";
    }
    if (dimensions.includes("product")) {
      dims.product_id = row.product_id ?? null;
      dims.sku = row.sku || "—";
      dims.product_name = row.item_name_ar || row.item_name || "صنف غير محدد";
      dims.item_name_ar = dims.product_name;
      dims.base_uom_name_ar = row.base_uom_name_ar ?? null;
    }
    if (dimensions.includes("payment_method")) {
      dims.payment_method = row.payment_method || "credit";
      dims.payment_method_name = row.payment_method
        ? paymentMethodLabel(row.payment_method, "ar")
        : "—";
    }
    if (dimensions.includes("warehouse")) {
      dims.warehouse_id = row.warehouse_id ?? null;
      dims.warehouse_name = row.warehouse_id
        ? (warehouseName.get(row.warehouse_id) ?? "مستودع غير معروف")
        : "بدون مستودع";
    }
    return dims;
  };

  type Tagged = { kind: "purchase" | "return"; row: Record<string, any> };
  const tagged: Tagged[] = [
    ...lines.map((row) => ({ kind: "purchase" as const, row })),
    ...returns.map((row) => ({ kind: "return" as const, row })),
  ];
  const newAcc = (dims: Record<string, unknown>): PurchaseGroupAcc => ({
    dims,
    purchases: new PurchaseAccumulator(),
    returns: new PurchaseReturnAccumulator(),
    invoices: new Set(),
  });
  const aggregated = aggregateRows(tagged, {
    keyOf: (item) => keyOf(item.row),
    init: (item) => newAcc(dimsOf(item.row)),
    initTotals: () => newAcc({}),
    add: (acc, item) => {
      if (item.kind === "purchase") {
        acc.purchases.add(purchaseLineFigures(item.row));
        if (item.row.invoice_id) acc.invoices.add(item.row.invoice_id);
      } else {
        acc.returns.add(purchaseReturnFigures(item.row, item.row.original));
      }
    },
    finalize: (acc, id) => {
      const t = acc.purchases.result();
      const r = acc.returns.result();
      const after = purchaseAfterReturns(t, acc.returns);
      return {
        id,
        ...acc.dims,
        invoice_count: acc.invoices.size,
        quantity: t.totalQuantity,
        returned_quantity: r.returnedQuantity,
        gross_purchases: t.grossPurchases,
        discounts: t.itemDiscounts,
        net_purchases: t.netPurchases,
        purchase_returns: r.purchaseReturns,
        net_after_returns: after.netPurchasesAfterReturns,
        tax: t.totalTax,
        total_with_tax: t.grandTotal,
        additional_costs: t.additionalCosts,
        inventory_cost: t.inventoryCost,
        inventory_cost_after_returns: after.inventoryCostAfterReturns,
      };
    },
  });
  const totalsAcc = aggregated.totals!;
  const totals = totalsAcc.purchases.result();
  const returnTotals = totalsAcc.returns.result();
  const after = purchaseAfterReturns(totals, totalsAcc.returns);
  return {
    rows: sortReportRows(aggregated.rows, sortField, sortOrder),
    metrics: {
      // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة متعددة الأصناف.
      invoiceCount: totalsAcc.invoices.size,
      ...totals,
      ...returnTotals,
      ...after,
    } as Record<string, number | null>,
  };
}
