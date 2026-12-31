/**
 * تقارير المشتريات في الخادم: سجل البنود والتجميع حسب البعد.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { PurchaseRegisterFilterSchema } from "../data-providers/filter-schemas";
import { resolveDateRangeBoundaries } from "../rules";
import { PurchaseAccumulator, purchaseLineFigures } from "../line-economics";
import { applyCostVisibility } from "../cost-visibility";
import { canViewReportCost, fetchAllReportRows, paginationSchema, sortSchema } from "./shared";
import { BASE_CURRENCY_SYMBOL, buildReportResponse, sortReportRows, withReportResponse } from "./contract";
import { aggregateRows } from "./aggregate";
import { cachedReport, reportCacheKey } from "./cache";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { applyPurchaseLineFilters } from "./filters";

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
      const canViewCost = await canViewReportCost(supabase, (context as any).userId);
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
          currencySymbol: BASE_CURRENCY_SYMBOL,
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
      const canViewCost = await canViewReportCost(supabase, context.userId);
      return applyCostVisibility(
        canViewCost,
        buildReportResponse({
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

interface PurchaseGroupAcc {
  dims: Record<string, unknown>;
  purchases: PurchaseAccumulator;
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
  const lines = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "purchase_register",
    columns: PURCHASE_LINE_COLUMNS,
    key: "purchase_item_id",
    apply: (query) => applyPurchaseLineFilters(query, filters),
    context: "PurchasesGrouped",
  });

  const warehouses = dimensions.includes("warehouse")
    ? await fetchRowsByIds<Record<string, any>>(supabase, {
        source: "warehouses",
        columns: ["id", "name", "name_ar"],
        idColumn: "id",
        ids: lines.map((row) => row.warehouse_id),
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

  const newAcc = (dims: Record<string, unknown>): PurchaseGroupAcc => ({
    dims,
    purchases: new PurchaseAccumulator(),
    invoices: new Set(),
  });
  const aggregated = aggregateRows(lines, {
    keyOf,
    init: (row) => newAcc(dimsOf(row)),
    initTotals: () => newAcc({}),
    add: (acc, row) => {
      acc.purchases.add(purchaseLineFigures(row));
      if (row.invoice_id) acc.invoices.add(row.invoice_id);
    },
    finalize: (acc, id) => {
      const t = acc.purchases.result();
      return {
        id,
        ...acc.dims,
        invoice_count: acc.invoices.size,
        quantity: t.totalQuantity,
        gross_purchases: t.grossPurchases,
        discounts: t.itemDiscounts,
        net_purchases: t.netPurchases,
        tax: t.totalTax,
        total_with_tax: t.grandTotal,
        additional_costs: t.additionalCosts,
        inventory_cost: t.inventoryCost,
      };
    },
  });
  const totalsAcc = aggregated.totals!;
  return {
    rows: sortReportRows(aggregated.rows, sortField, sortOrder),
    metrics: {
      // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة متعددة الأصناف.
      invoiceCount: totalsAcc.invoices.size,
      ...totalsAcc.purchases.result(),
    } as Record<string, number | null>,
  };
}
