/**
 * حدود التنفيذ الخادمية للتقارير.
 *
 * لا تستدعي الواجهة Supabase مباشرةً: تمر كل الفلاتر عبر Zod هنا، ويُنفذ
 * الاستعلام باستخدام جلسة المستخدم الموثقة حتى تبقى سياسات RLS نافذة.
 */
import {
  formatMovementUnit,
  isMissingMovementUnitSchema,
  MOVEMENT_UNIT_SELECT,
  movementUnitInfo,
  type MovementUnitSource,
} from "@/lib/units/movement-unit";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { applyCostVisibility, COST_VIEWER_ROLES, isCostColumn } from "./cost-visibility";
import {
  InventoryMovementsFilterSchema,
  PurchaseRegisterFilterSchema,
  SalesRegisterFilterSchema,
} from "./data-providers/filter-schemas";
import {
  BUSINESS_UTC_OFFSET_MINUTES,
  calculateGrossMargin,
  calculateMarginPercentage,
  calculateRunningInventoryMovements,
  classifyCostBasis,
  isInboundMovement,
  mapDbMovementTypeToKind,
  resolveDateRangeBoundaries,
  resolvePreviousPeriodBoundaries,
  round2,
  round3,
  type RawStockMovement,
} from "./rules";
import {
  PurchaseAccumulator,
  purchaseLineFigures,
  SalesAccumulator,
  salesCostBasis,
  salesLineFigures,
} from "./line-economics";

const paginationSchema = z
  .object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(1000).default(50),
  })
  .optional();
const sortSchema = z
  .object({ field: z.string().max(64), order: z.enum(["asc", "desc"]) })
  .optional();
const salesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: SalesRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
});
const purchasesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: PurchaseRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
});
const inventoryRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: InventoryMovementsFilterSchema,
  pagination: paginationSchema,
});
const productOptionsSchema = z.object({ search: z.string().trim().max(80).optional() });
const filterOptionsSchema = z.object({
  source: z.enum(["customers", "suppliers", "warehouses", "products", "branches"]),
  search: z.string().trim().max(80).optional(),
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
const groupedPurchasesRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: PurchaseRegisterFilterSchema,
  pagination: paginationSchema,
  sort: sortSchema,
  groupBy: z.enum(["supplier", "product", "warehouse", "payment_method"]).optional(),
  dimensions: z.array(z.enum(["supplier", "product", "warehouse", "payment_method"])).optional(),
});

const SALES_SORT_FIELDS = new Set([
  "created_at",
  "total",
  "quantity",
  "unit_price",
  "invoice_number",
]);
const PURCHASE_SORT_FIELDS = new Set([
  "created_at",
  "total",
  "quantity",
  "unit_cost",
  "invoice_number",
]);

function searchTerm(value?: string) {
  // PostgREST uses a mini-language in `.or()`. Remove its control characters
  // rather than interpolating an attacker-controlled expression into it.
  return value?.trim().replace(/[(),]/g, " ") || "";
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const REPORT_QUERY_CHUNK_SIZE = 500;

async function fetchAllReportRows<T>(createQuery: () => any, errorContext: string): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error, count } = await createQuery().range(
      offset,
      offset + REPORT_QUERY_CHUNK_SIZE - 1,
    );
    if (error) throw new Error(`[${errorContext}] ${error.message}`);

    const page = (data ?? []) as T[];
    if (page.length === 0) break;
    rows.push(...page);
    offset += page.length;

    if (count != null ? offset >= count : page.length < REPORT_QUERY_CHUNK_SIZE) break;
  }

  return rows;
}

/** هل يملك المستخدم صلاحية رؤية التكلفة والهامش؟ نفس قاعدة الواجهة، وتُفحص في قاعدة البيانات. */
async function canViewReportCost(supabase: any, userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  const checks = await Promise.all([
    ...COST_VIEWER_ROLES.map((role) => supabase.rpc("has_role", { _user_id: userId, _role: role })),
    supabase.rpc("is_platform_admin", { p_user_id: userId }),
  ]);
  return checks.some((check: any) => !check.error && check.data === true);
}

const IN_FILTER_CHUNK_SIZE = 200;

/**
 * أسماء المستودعات الحقيقية لكل فاتورة. سجلات البنود لا تحمل المستودع، فنقرأه من رأس الفاتورة
 * بدل اسم «المستودع الرئيسي» الثابت الذي كان يُطبع لكل البنود.
 */
async function resolveInvoiceWarehouses(
  supabase: any,
  invoiceTable: "sales_invoices" | "purchase_invoices",
  invoiceIds: string[],
): Promise<Map<string, { id: string | null; name: string }>> {
  const result = new Map<string, { id: string | null; name: string }>();
  const ids = [...new Set(invoiceIds.filter(Boolean))];
  const warehouseByInvoice = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + IN_FILTER_CHUNK_SIZE);
    const { data, error } = await supabase
      .from(invoiceTable)
      .select("id,warehouse_id")
      .in("id", chunk);
    if (error) throw new Error(`[${invoiceTable} warehouses] ${error.message}`);
    for (const invoice of data ?? []) warehouseByInvoice.set(invoice.id, invoice.warehouse_id);
  }
  const warehouseIds = [...new Set([...warehouseByInvoice.values()].filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (warehouseIds.length) {
    const { data, error } = await supabase
      .from("warehouses")
      .select("id,name")
      .in("id", warehouseIds);
    if (error) throw new Error(`[warehouses] ${error.message}`);
    for (const warehouse of data ?? []) names.set(warehouse.id, warehouse.name);
  }
  for (const [invoiceId, warehouseId] of warehouseByInvoice) {
    result.set(invoiceId, {
      id: warehouseId,
      name: warehouseId ? (names.get(warehouseId) ?? "مستودع غير معروف") : "بدون مستودع",
    });
  }
  return result;
}

export const executeSalesRegisterReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => salesRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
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
  });

export const executePurchaseRegisterReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => purchasesRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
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
  });

/** يجمع سجلات المبيعات في الخادم حتى لا تنتقل بيانات التجميع الخام إلى المتصفح. */
export const executeSalesGroupedReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => groupedSalesRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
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
  });

/** يجمع سجلات المشتريات في الخادم ويدعم التجميع متعدد الأبعاد. */
export const executePurchasesGroupedReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => groupedPurchasesRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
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
  });

export const executeInventoryMovementsReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inventoryRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const { filters } = data;
    const page = data.pagination?.page ?? 1;
    const pageSize = data.pagination?.pageSize ?? 50;
    const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
    const supabase: any = (context as any).supabase;
    if (!filters.productId) {
      throw new Error("Select one item to view its inventory movement card.");
    }

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("base_uom_id,unit_id")
      .eq("id", filters.productId)
      .maybeSingle();
    if (productError) throw new Error(`[Inventory product unit] ${productError.message}`);
    const baseUomId = product?.base_uom_id ?? product?.unit_id ?? null;
    let baseUomName: string | null = null;
    let baseUomNameAr: string | null = null;
    if (baseUomId) {
      const { data: unit, error: unitError } = await supabase
        .from("units")
        .select("name,name_ar")
        .eq("id", baseUomId)
        .maybeSingle();
      if (unitError) throw new Error(`[Inventory base unit] ${unitError.message}`);
      baseUomName = unit?.name ?? null;
      baseUomNameAr = unit?.name_ar ?? baseUomName;
    }

    const openingByWarehouse = new Map<string, number>();

    if (filters.startDate && filters.productId) {
      const beforeRows = await fetchAllReportRows<Record<string, any>>(() => {
        let query = supabase
          .from("stock_movements")
          .select("movement_type,quantity,warehouse_id", { count: "exact" })
          .eq("product_id", filters.productId)
          .eq("owner_type", "COMPANY")
          .is("owner_id", null)
          .lt("created_at", boundaries.startIso)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true });
        if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
        return query;
      }, "Inventory opening balance");
      for (const movement of beforeRows) {
        const quantity = Math.abs(toNumber(movement.quantity));
        const delta = isInboundMovement(movement.movement_type, quantity) ? quantity : -quantity;
        const warehouseId = movement.warehouse_id as string;
        openingByWarehouse.set(
          warehouseId,
          round3((openingByWarehouse.get(warehouseId) ?? 0) + delta),
        );
      }
    }

    const openingBalance = round3(
      [...openingByWarehouse.values()].reduce((sum, balance) => sum + balance, 0),
    );

    const movementSelect =
      "id,product_id,warehouse_id,movement_type,quantity,unit_cost,total_cost,reference,note,created_at,products(name,name_ar,sku),warehouses(name)";
    const loadMovementRows = (select: string) =>
      fetchAllReportRows<Record<string, any>>(() => {
        let query = (supabase.from("stock_movements") as any)
          .select(select, { count: "exact" })
          .eq("owner_type", "COMPANY")
          .is("owner_id", null)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true });
        query = query.eq("product_id", filters.productId);
        if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
        if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
        if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
        return query;
      }, "Inventory movements");
    let rawRows: Array<Record<string, any>>;
    try {
      rawRows = await loadMovementRows(`${movementSelect},${MOVEMENT_UNIT_SELECT}`);
    } catch (error) {
      // قاعدة لم يُطبَّق عليها ترحيل وحدة الحركة بعد: الكشف يعمل بوحدة الأساس فقط.
      if (!isMissingMovementUnitSchema({ message: (error as Error)?.message })) throw error;
      rawRows = await loadMovementRows(movementSelect);
    }
    const rowsByWarehouse = new Map<string, any[]>();
    for (const row of rawRows as Array<Record<string, any>>) {
      const warehouseRows = rowsByWarehouse.get(row.warehouse_id) ?? [];
      warehouseRows.push(row);
      rowsByWarehouse.set(row.warehouse_id, warehouseRows);
    }

    const calculatedByMovementId = new Map<
      string,
      ReturnType<typeof calculateRunningInventoryMovements>[number]
    >();
    const closingByWarehouse = new Map(openingByWarehouse);
    for (const [warehouseId, warehouseRows] of rowsByWarehouse) {
      const calculated = calculateRunningInventoryMovements(
        warehouseRows.map((row: any) => ({
          id: row.id,
          createdAt: row.created_at,
          kind: mapDbMovementTypeToKind(row.movement_type, toNumber(row.quantity)),
          quantity: toNumber(row.quantity),
        })) as RawStockMovement[],
        round3(openingByWarehouse.get(warehouseId) ?? 0),
      );
      for (const movement of calculated) calculatedByMovementId.set(movement.id, movement);
      if (calculated.length > 0) {
        closingByWarehouse.set(warehouseId, calculated.at(-1)!.runningBalance);
      }
    }

    const rows = (rawRows as Array<Record<string, any>>).map((source) => {
      const movement = calculatedByMovementId.get(source.id)!;
      return {
        id: movement.id,
        product_id: source.product_id,
        warehouse_id: source.warehouse_id,
        movement_type: source.movement_type,
        quantity: Math.abs(movement.quantity),
        inbound_quantity: movement.inQty,
        outbound_quantity: movement.outQty,
        running_balance: movement.runningBalance,
        unit_cost: source.unit_cost == null ? null : toNumber(source.unit_cost),
        total_cost: source.total_cost == null ? null : toNumber(source.total_cost),
        reference: source.reference ?? null,
        note: source.note ?? null,
        created_at: movement.createdAt,
        product_name: source.products?.name,
        product_name_ar: source.products?.name_ar,
        sku: source.products?.sku,
        base_uom_id: baseUomId,
        base_uom_name: baseUomName,
        base_uom_name_ar: baseUomNameAr,
        movement_unit_name: movementUnitInfo(source as MovementUnitSource, false)?.unitName ?? null,
        movement_unit_name_ar:
          movementUnitInfo(source as MovementUnitSource, true)?.unitName ?? null,
        movement_unit_quantity:
          movementUnitInfo(source as MovementUnitSource, true)?.enteredQuantity ?? null,
        movement_unit_factor: movementUnitInfo(source as MovementUnitSource, true)?.factor ?? null,
        movement_unit_display_ar:
          formatMovementUnit(movementUnitInfo(source as MovementUnitSource, true)) ??
          baseUomNameAr ??
          null,
        warehouse_name: source.warehouses?.name,
      };
    });
    const reportRows = filters.movementType
      ? rows.filter((row) => row.movement_type === filters.movementType)
      : rows;
    const totalRowCount = reportRows.length;
    const totalInbound = reportRows.reduce((sum, row) => sum + row.inbound_quantity, 0);
    const totalOutbound = reportRows.reduce((sum, row) => sum + row.outbound_quantity, 0);
    const closingBalance = round3(
      [...closingByWarehouse.values()].reduce((sum, balance) => sum + balance, 0),
    );
    return applyCostVisibility(await canViewReportCost(supabase, (context as any).userId), {
      reportId: data.reportId,
      executedAt: new Date().toISOString(),
      totalRowCount,
      rows: reportRows.slice((page - 1) * pageSize, page * pageSize),
      metrics: {
        openingBalance: round3(openingBalance),
        totalInbound: round3(totalInbound),
        totalOutbound: round3(totalOutbound),
        closingBalance,
        totalRowCount,
      },
      meta: {
        appliedFilters: filters,
        currencySymbol: "ر.ي",
        page,
        pageSize,
        totalPages: Math.ceil(totalRowCount / pageSize) || 1,
      },
    });
  });

/**
 * قائمة أصناف خفيفة لاستخدامها في كشف حركة الصنف.
 *
 * تبقى القراءة في الخادم وتعيد أول 100 نتيجة فقط؛ لا تحمل الواجهة كتالوج
 * المنتجات كاملاً عند فتح التقرير.
 */
const searchReportProducts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => productOptionsSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const term = searchTerm(data.search);
    const supabase: any = (context as any).supabase;
    let query = supabase
      .from("products")
      .select("id,name,name_ar,sku")
      .order("name_ar", { ascending: true })
      .limit(100);

    if (term) {
      query = query.or(`name_ar.ilike.%${term}%,name.ilike.%${term}%,sku.ilike.%${term}%`);
    }

    const { data: products, error } = await query;
    if (error) throw new Error(`[Report products] ${error.message}`);
    return products ?? [];
  });

/** خيارات الفلاتر المعروضة في الواجهة، من دالة خادم وبحد أقصى ثابت. */
export const searchReportFilterOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => filterOptionsSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const term = searchTerm(data.search);
    const supabase: any = (context as any).supabase;
    const config = {
      customers: { table: "customers", columns: "id,name", label: "name", searchColumns: ["name"] },
      suppliers: { table: "suppliers", columns: "id,name", label: "name", searchColumns: ["name"] },
      warehouses: {
        table: "warehouses",
        columns: "id,name",
        label: "name",
        searchColumns: ["name"],
      },
      products: {
        table: "products",
        columns: "id,name,name_ar,sku",
        label: "name_ar",
        searchColumns: ["name_ar", "name", "sku"],
      },
      branches: {
        table: "branches",
        columns: "id,name",
        label: "name",
        searchColumns: ["name"],
      },
    } as const;
    const source = (config as Record<string, any>)[data.source] ?? config.customers;
    let query = supabase
      .from(source.table)
      .select(source.columns)
      .order(source.label, { ascending: true })
      .limit(100);
    if (term) {
      query = query.or(
        source.searchColumns.map((column: string) => `${column}.ilike.%${term}%`).join(","),
      );
    }
    let options: any[] = [];
    try {
      const res = await query;
      if (!res.error && res.data) {
        options = res.data;
      }
    } catch {
      options = [];
    }
    return (options ?? []).map((option: any) => ({
      id: option.id,
      label: option.name_ar || option.name || option.sku || "—",
      secondaryLabel: option.sku || null,
    }));
  });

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
  .handler(async ({ data, context }: any) => {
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
    const previousAggregate = aggregate((previousResult.data ?? []) as Array<Record<string, any>>);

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
  });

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
  .handler(async ({ data, context }: any) => {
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
  });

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
  .handler(async ({ data, context }: any) => {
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
      const allRows = (gaps ?? []) as Array<Record<string, any>>;
      const totalRowCount = allRows.length;
      return {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount,
        rows: allRows.slice((page - 1) * pageSize, page * pageSize),
        metrics: { totalRowCount, gapCount: totalRowCount },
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
          }));
      } else {
        // الأصناف الراكدة: رصيد قائم دون أي حركة صادرة خلال الفترة المحددة.
        const movements = await fetchAllReportRows<Record<string, any>>(
          () =>
            supabase
              .from("stock_movements")
              .select("product_id,warehouse_id", { count: "exact" })
              .eq("owner_type", "COMPANY")
              .is("owner_id", null)
              .gte("created_at", boundaries.startIso)
              .lte("created_at", boundaries.endIso)
              .lt("quantity", 0)
              .order("id", { ascending: true }),
          "Exceptions slow moving",
        );
        const activeStockPositions = new Set(
          movements
            .filter((movement) => movement.product_id && movement.warehouse_id)
            .map((movement) => `${movement.product_id}:${movement.warehouse_id}`),
        );
        allRows = allRows.filter(
          (row) => !activeStockPositions.has(`${row.item_id}:${row.warehouse_id}`),
        );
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

    const sourceView = data.source === "purchase_register" ? "purchase_register" : "sales_register";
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
    if (pageResult.error) throw new Error(`[Exceptions ${sourceView}] ${pageResult.error.message}`);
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
  });
