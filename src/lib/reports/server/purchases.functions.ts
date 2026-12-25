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
import {
  fetchAllReportRows,
  paginationSchema,
  resolveInvoiceWarehouses,
  searchTerm,
  sortSchema,
} from "./shared";
import { withReportResponse } from "./contract";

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
      const applyFilters = (query: any) => {
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        if (filters.supplierIds && filters.supplierIds.length > 0) {
          query = query.in("supplier_id", filters.supplierIds);
        } else if (filters.supplierId) {
          query = query.eq("supplier_id", filters.supplierId);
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
      return {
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
          currencySymbol: "ر.ي",
          page,
          pageSize,
          totalPages: Math.ceil(totalRowCount / pageSize) || 1,
        },
      };
    }),
  );

/** يجمع سجلات المشتريات في الخادم ويدعم التجميع متعدد الأبعاد. */
export const executePurchasesGroupedReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => groupedPurchasesRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters, groupBy, dimensions } = data;
      const activeDimensions: Array<"supplier" | "product" | "warehouse" | "payment_method"> =
        dimensions && dimensions.length > 0 ? dimensions : [groupBy || "supplier"];

      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const supabase: any = (context as any).supabase;

      const buildQuery = () => {
        let query = supabase
          .from("purchase_register")
          .select(
            "purchase_item_id,invoice_id,supplier_id,product_id,sku,item_name,item_name_ar,quantity,unit_cost,tax,total,net_amount,allocated_additional_cost,payment_method,base_uom_name_ar",
          );
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        if (filters.supplierIds && filters.supplierIds.length > 0) {
          query = query.in("supplier_id", filters.supplierIds);
        } else if (filters.supplierId) {
          query = query.eq("supplier_id", filters.supplierId);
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

        return query.order("purchase_item_id", { ascending: true });
      };

      // كل صفوف المصدر لا أول 1000 فقط، والخطأ يظهر للمستخدم بدل تقرير فارغ صامت.
      const rawRows = await fetchAllReportRows<Record<string, any>>(buildQuery, "PurchasesGrouped");
      const warehouseByInvoice = activeDimensions.includes("warehouse" as any)
        ? await resolveInvoiceWarehouses(
            supabase,
            "purchase_invoices",
            rawRows.map((row) => row.invoice_id),
          )
        : new Map<string, { id: string | null; name: string }>();
      const supplierIds = [...new Set(rawRows.map((row) => row.supplier_id).filter(Boolean))];
      const suppliersResult: any = supplierIds.length
        ? await supabase.from("suppliers").select("id,name").in("id", supplierIds)
        : { data: [], error: null };
      if (suppliersResult.error)
        throw new Error(`[PurchasesGrouped suppliers] ${suppliersResult.error.message}`);
      const supplierNames = new Map(
        (suppliersResult?.data ?? []).map((supplier: any) => [supplier.id, supplier.name]),
      );

      const pmLabel = (value: string | null | undefined) =>
        value ? paymentMethodLabel(value, "ar") : "—";

      const allInvoiceIds = new Set<string>();
      // نفس معادلات قيد الشراء (line-economics).
      const overall = new PurchaseAccumulator();
      const groups = new Map<string, any>();

      for (const row of rawRows) {
        const figures = purchaseLineFigures(row);
        overall.add(figures);

        // بناء مفتاح تجميع مركب يضم كل الأبعاد المفعلة
        const compositeParts = activeDimensions.map((dim) => {
          if (dim === "supplier") return row.supplier_id || "unknown";
          if (dim === "warehouse")
            return warehouseByInvoice.get(row.invoice_id)?.id || "no-warehouse";
          if (dim === "payment_method") return row.payment_method || "credit";
          return row.product_id || row.item_name_ar || row.item_name || "other";
        });
        const key = compositeParts.join("::");

        const existing =
          groups.get(key) ??
          (() => {
            const base: Record<string, any> = {
              id: key,
              invoice_ids: new Set<string>(),
              acc: new PurchaseAccumulator(),
            };

            if (activeDimensions.includes("supplier")) {
              base.supplier_id = row.supplier_id;
              base.supplier_name = row.supplier_id
                ? (supplierNames.get(row.supplier_id) ?? "مورد غير محدد")
                : "مورد غير محدد";
            }
            if (activeDimensions.includes("product")) {
              base.product_id = row.product_id;
              base.sku = row.sku || "—";
              base.product_name = row.item_name_ar || row.item_name || "صنف غير محدد";
              base.item_name_ar = base.product_name;
              base.base_uom_name_ar = row.base_uom_name_ar ?? null;
            }
            if (activeDimensions.includes("payment_method")) {
              base.payment_method = row.payment_method || "credit";
              base.payment_method_name = pmLabel(row.payment_method);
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
        const t = (acc as PurchaseAccumulator).result();
        return {
          ...dimensions,
          invoice_count: (invoice_ids as Set<string>).size,
          quantity: t.totalQuantity,
          gross_purchases: t.grossPurchases,
          discounts: t.itemDiscounts,
          net_purchases: t.netPurchases,
          tax: t.totalTax,
          total_with_tax: t.grandTotal,
          additional_costs: t.additionalCosts,
          inventory_cost: t.inventoryCost,
        };
      });

      const sortField = data.sort?.field ?? "net_purchases";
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
      return {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        metrics: {
          totalRowCount,
          // عدد الفواتير المميزة: جمع أعداد المجموعات يكرر الفاتورة التي تشمل أكثر من صنف.
          invoiceCount: allInvoiceIds.size,
          ...overall.result(),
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
