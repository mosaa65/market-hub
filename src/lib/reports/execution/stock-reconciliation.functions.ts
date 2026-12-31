/**
 * Vortex ERP — دوال الخادم لتقرير التسويات والجرد المخزني (Stock Reconciliation Report)
 *
 * - تعتمد بالكامل على الجداول الفعلية:
 *     stock_adjustments, stock_adjustment_items, stock_movements,
 *     item_cost_transactions, journal_entries, journal_lines, accounts,
 *     products, categories, units, warehouses, profiles, company_settings.
 * - لا تفرض حداً أقصى 1,000 سجل: تجلب كافة الصفوف على دفعات (IN_FILTER_CHUNK_SIZE /
 *   fetchAllReportRows) وتنفذ الحساب بدقة Fixed9 عبر stock-reconciliation-engine.ts.
 * - تحجب حقول التكلفة والقيود المالية كلياً في الخادم عمّن لا يملك صلاحية عرض التكلفة.
 * - لا تستخدم products.cost_price مطلقاً لتقييم فروقات تاريخية.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildStockReconciliationReport,
  classifyConcurrentMovement,
  type ConcurrentMovementRow,
  type RawAdjustmentCostTx,
  type RawAdjustmentJournalEntry,
  type RawAdjustmentJournalLine,
  type RawAdjustmentMovement,
  type RawStockAdjustment,
  type RawStockAdjustmentItem,
} from "../stock-reconciliation-engine";
import { StockReconciliationFilterSchema } from "../data-providers/filter-schemas";
import { COST_ROW_FIELDS, applyCostVisibility } from "../cost-visibility";
import {
  canViewReportCost,
  fetchAllReportRows,
  IN_FILTER_CHUNK_SIZE,
  paginationSchema,
} from "./shared";

const reconciliationRequestSchema = z.object({
  reportId: z.string().min(1).default("rep-inventory-stock-reconciliation"),
  filters: StockReconciliationFilterSchema.default({}),
  pagination: paginationSchema,
  sort: z
    .object({
      field: z.string().max(64),
      order: z.enum(["asc", "desc"]),
    })
    .optional(),
});

const reconciliationDetailSchema = z.object({
  adjustmentId: z.string().uuid(),
});

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; details?: string };
  return (
    e.code === "42703" ||
    e.code === "PGRST204" ||
    /column .* does not exist/i.test(`${e.message ?? ""} ${e.details ?? ""}`)
  );
}

async function fetchInChunks<T>(
  ids: string[],
  fetcher: (chunk: string[]) => Promise<T[]>,
): Promise<T[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += IN_FILTER_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + IN_FILTER_CHUNK_SIZE);
    out.push(...(await fetcher(chunk)));
  }
  return out;
}

function stripKeys<T extends Record<string, any>>(row: T): T {
  const copy: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!COST_ROW_FIELDS.has(k)) copy[k] = v;
  }
  return copy as T;
}

async function fetchCompanyBaseCurrency(supabase: any): Promise<string> {
  try {
    const { data, error } = await supabase
      .from("company_settings")
      .select("currency")
      .eq("id", 1)
      .maybeSingle();
    if (!error && data?.currency && typeof data.currency === "string") {
      return data.currency.toUpperCase();
    }
  } catch {
    // fallback default
  }
  return "YER";
}

async function fetchAdjustments(
  supabase: any,
  filters: z.infer<typeof StockReconciliationFilterSchema>,
): Promise<RawStockAdjustment[]> {
  const buildQuery = (withIntegrityCols: boolean) => {
    const cols = withIntegrityCols
      ? "id,document_number,warehouse_id,effective_date,reason,note,total_value,created_by,created_at,idempotency_key"
      : "id,document_number,warehouse_id,effective_date,reason,note,total_value,created_by,created_at";
    let q = supabase
      .from("stock_adjustments")
      .select(cols)
      .order("effective_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (filters.startDate) q = q.gte("effective_date", filters.startDate);
    if (filters.endDate) q = q.lte("effective_date", filters.endDate);
    if (filters.warehouseId) q = q.eq("warehouse_id", filters.warehouseId);
    if (filters.createdBy) q = q.eq("created_by", filters.createdBy);
    return q;
  };

  try {
    return await fetchAllReportRows<RawStockAdjustment>(
      () => buildQuery(true),
      "StockReconciliation.adjustments",
    );
  } catch (err) {
    if (isMissingColumnError(err)) {
      return await fetchAllReportRows<RawStockAdjustment>(
        () => buildQuery(false),
        "StockReconciliation.adjustments.legacy",
      );
    }
    throw err;
  }
}

async function fetchAdjustmentItems(
  supabase: any,
  adjustmentIds: string[],
): Promise<RawStockAdjustmentItem[]> {
  const fetchWithCols = async (cols: string) =>
    fetchInChunks<any>(adjustmentIds, async (chunk) => {
      const rows: any[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("stock_adjustment_items")
          .select(cols)
          .in("adjustment_id", chunk)
          .order("id", { ascending: true })
          .range(from, from + 499);
        if (error) throw error;
        const page = data ?? [];
        rows.push(...page);
        if (page.length < 500) break;
      }
      return rows;
    });

  try {
    return await fetchWithCols(
      "id,adjustment_id,product_id,quantity,counted_qty,system_qty,unit_cost,total_cost,valuation_source,note",
    );
  } catch (err) {
    if (isMissingColumnError(err)) {
      return await fetchWithCols("id,adjustment_id,product_id,quantity,unit_cost,total_cost,note");
    }
    throw err;
  }
}

async function fetchLinkedMovements(
  supabase: any,
  adjustmentIds: string[],
): Promise<RawAdjustmentMovement[]> {
  const fetchWithCols = async (cols: string) =>
    fetchInChunks<any>(adjustmentIds, async (chunk) => {
      const rows: any[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("stock_movements")
          .select(cols)
          .eq("source_type", "stock_adjustment")
          .in("source_id", chunk)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + 499);
        if (error) throw error;
        const page = data ?? [];
        rows.push(...page);
        if (page.length < 500) break;
      }
      return rows;
    });

  try {
    return await fetchWithCols(
      "id,source_id,product_id,warehouse_id,movement_type,movement_kind,quantity,unit_cost,total_cost,uom_id,entered_quantity,uom_conversion_factor,created_at,created_by",
    );
  } catch (err) {
    if (isMissingColumnError(err)) {
      return await fetchWithCols(
        "id,source_id,product_id,warehouse_id,movement_type,movement_kind,quantity,unit_cost,total_cost,created_at,created_by",
      );
    }
    throw err;
  }
}

async function fetchLinkedCostTransactions(
  supabase: any,
  adjustmentIds: string[],
): Promise<RawAdjustmentCostTx[]> {
  return fetchInChunks<RawAdjustmentCostTx>(adjustmentIds, async (chunk) => {
    const rows: RawAdjustmentCostTx[] = [];
    for (let from = 0; ; from += 500) {
      const { data, error } = await supabase
        .from("item_cost_transactions")
        .select(
          "id,source_id,product_id,warehouse_id,direction,quantity,unit_cost,value,method,quantity_before,value_before,quantity_after,value_after,created_at",
        )
        .eq("source_type", "stock_adjustment")
        .in("source_id", chunk)
        .order("created_at", { ascending: true })
        .range(from, from + 499);
      if (error) {
        if (error.code === "42P01") return [];
        throw new Error(`[StockReconciliation.costTx] ${error.message}`);
      }
      const page = (data ?? []) as RawAdjustmentCostTx[];
      rows.push(...page);
      if (page.length < 500) break;
    }
    return rows;
  });
}

async function fetchLinkedJournals(
  supabase: any,
  adjustmentIds: string[],
  includeLines: boolean,
): Promise<RawAdjustmentJournalEntry[]> {
  const fetchHeaders = async (cols: string) =>
    fetchInChunks<any>(adjustmentIds, async (chunk) => {
      const rows: any[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("journal_entries")
          .select(cols)
          .eq("source_type", "stock_adjustment")
          .in("source_id", chunk)
          .order("entry_date", { ascending: true })
          .order("created_at", { ascending: true })
          .range(from, from + 499);
        if (error) throw error;
        const page = data ?? [];
        rows.push(...page);
        if (page.length < 500) break;
      }
      return rows;
    });

  let headers: any[];
  try {
    headers = await fetchHeaders(
      "id,source_id,entry_number,entry_date,memo,status,total_debit,total_credit,currency_code,exchange_rate,base_currency_code,reverses_id,created_by,created_at,posted_by,posted_at",
    );
  } catch (err) {
    if (isMissingColumnError(err)) {
      headers = await fetchHeaders(
        "id,source_id,entry_number,entry_date,memo,status,total_debit,total_credit,reverses_id,created_by,created_at,posted_by,posted_at",
      );
    } else {
      throw err;
    }
  }

  if (!includeLines || headers.length === 0) {
    return headers.map((h) => ({ ...h, lines: [] }));
  }

  const entryIds = headers.map((h) => h.id);
  const rawLines = await fetchInChunks<any>(entryIds, async (chunk) => {
    const rows: any[] = [];
    for (let from = 0; ; from += 500) {
      const { data, error } = await supabase
        .from("journal_lines")
        .select("id,entry_id,account_id,debit,credit,memo")
        .in("entry_id", chunk)
        .order("created_at", { ascending: true })
        .range(from, from + 499);
      if (error) throw new Error(`[StockReconciliation.journalLines] ${error.message}`);
      const page = data ?? [];
      rows.push(...page);
      if (page.length < 500) break;
    }
    return rows;
  });

  const accountIds = rawLines.map((l) => l.account_id);
  const accountsMap = new Map<string, { code: string; name_ar: string }>();
  const accounts = await fetchInChunks<any>(accountIds, async (chunk) => {
    const { data, error } = await supabase
      .from("accounts")
      .select("id,code,name_ar")
      .in("id", chunk);
    if (error) throw new Error(`[StockReconciliation.accounts] ${error.message}`);
    return data ?? [];
  });
  for (const a of accounts) accountsMap.set(a.id, { code: a.code, name_ar: a.name_ar });

  const linesByEntry = new Map<string, RawAdjustmentJournalLine[]>();
  for (const l of rawLines) {
    const acc = accountsMap.get(l.account_id);
    const enriched: RawAdjustmentJournalLine = {
      id: l.id,
      entry_id: l.entry_id,
      account_id: l.account_id,
      account_code: acc?.code ?? "—",
      account_name_ar: acc?.name_ar ?? "حساب غير معروف",
      debit: l.debit,
      credit: l.credit,
      memo: l.memo ?? null,
    };
    const arr = linesByEntry.get(l.entry_id) ?? [];
    arr.push(enriched);
    linesByEntry.set(l.entry_id, arr);
  }

  return headers.map((h) => ({ ...h, lines: linesByEntry.get(h.id) ?? [] }));
}

async function fetchLookupMaps(
  supabase: any,
  ids: {
    warehouseIds: string[];
    productIds: string[];
    userIds: string[];
    uomIds: string[];
  },
) {
  const warehouses = await fetchInChunks<any>(ids.warehouseIds, async (chunk) => {
    const { data } = await supabase.from("warehouses").select("id,name,name_ar").in("id", chunk);
    return data ?? [];
  });
  const whMap = new Map<string, string>();
  for (const w of warehouses) whMap.set(w.id, w.name_ar || w.name || "—");

  const products = await fetchInChunks<any>(ids.productIds, async (chunk) => {
    const { data } = await supabase
      .from("products")
      .select("id,sku,barcode,name,name_ar,category_id,base_uom_id,unit_id,item_class")
      .in("id", chunk);
    return data ?? [];
  });
  const prodMap = new Map<string, any>();
  const categoryIds: string[] = [];
  const allUomIds = [...ids.uomIds];
  for (const p of products) {
    prodMap.set(p.id, p);
    if (p.category_id) categoryIds.push(p.category_id);
    if (p.base_uom_id) allUomIds.push(p.base_uom_id);
    if (p.unit_id) allUomIds.push(p.unit_id);
  }

  const categories = await fetchInChunks<any>(categoryIds, async (chunk) => {
    const { data } = await supabase.from("categories").select("id,name,name_ar").in("id", chunk);
    return data ?? [];
  });
  const catMap = new Map<string, string>();
  for (const c of categories) catMap.set(c.id, c.name_ar || c.name || "غير مصنف");

  const units = await fetchInChunks<any>(allUomIds, async (chunk) => {
    const { data } = await supabase
      .from("units")
      .select("id,name,name_ar,short_name")
      .in("id", chunk);
    return data ?? [];
  });
  const uomMap = new Map<string, string>();
  for (const u of units) uomMap.set(u.id, u.name_ar || u.short_name || u.name || "وحدة");

  const profiles = await fetchInChunks<any>(ids.userIds, async (chunk) => {
    const { data } = await supabase.from("profiles").select("id,full_name").in("id", chunk);
    return data ?? [];
  });
  const userMap = new Map<string, string>();
  for (const pr of profiles) userMap.set(pr.id, pr.full_name || "غير محدد");

  return { whMap, prodMap, catMap, uomMap, userMap };
}

function sortDocumentRows(
  rows: any[],
  field: string | undefined,
  order: "asc" | "desc" | undefined,
): any[] {
  if (!field) return rows;
  const dir = order === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = a[field];
    const vb = b[field];
    if (va === vb) return 0;
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va).localeCompare(String(vb), "ar") * dir;
  });
}

/** تنفيذ تقرير التسويات والجرد المخزني (الملخص + العمليات + الفروقات + القيود + التحليلات الفرعية). */
export const executeStockReconciliationReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => reconciliationRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const supabase: any = context.supabase;
    const userId: string | undefined = context.userId ?? context.user?.id;
    const filters = data.filters ?? {};
    const forExport = Boolean(filters.forExport);
    const page = data.pagination?.page ?? 1;
    const pageSize = data.pagination?.pageSize ?? 50;

    const [canViewCost, baseCurrencyCode, rawAdjustments] = await Promise.all([
      canViewReportCost(supabase, userId),
      fetchCompanyBaseCurrency(supabase),
      fetchAdjustments(supabase, filters),
    ]);

    if (rawAdjustments.length === 0) {
      const empty = buildStockReconciliationReport({
        adjustments: [],
        items: [],
        movements: [],
        costTransactions: [],
        journalEntries: [],
        baseCurrencyCode,
        filters,
      });
      return {
        rows: [],
        lineRows: [],
        totalCount: 0,
        page,
        pageSize,
        metrics: applyCostVisibility(canViewCost, { rows: [], metrics: empty.metrics }).metrics,
        subReports: {
          shortageByProduct: [],
          surplusByProduct: [],
          varianceByWarehouse: [],
          varianceByReason: [],
          performance: empty.performance,
        },
        accounting: canViewCost ? empty.accounting : null,
        availableReasons: [],
        availableCostingMethods: ["MOVING_AVERAGE"],
        availableCurrencies: [baseCurrencyCode],
        meta: {
          baseCurrencyCode,
          costHidden: !canViewCost,
          lifecycleMode: "ATOMIC_POSTED",
          hasBranchesTable: false,
          source: "stock_adjustments",
          costBasisNotice: "ACTUAL",
        },
      };
    }

    const adjIds = rawAdjustments.map((a) => a.id);
    const [rawItems, rawMovements, rawCostTxs, rawJournals] = await Promise.all([
      fetchAdjustmentItems(supabase, adjIds),
      fetchLinkedMovements(supabase, adjIds),
      fetchLinkedCostTransactions(supabase, adjIds),
      fetchLinkedJournals(supabase, adjIds, true),
    ]);

    const userIds = [
      ...rawAdjustments.map((a) => a.created_by).filter(Boolean),
      ...rawJournals.flatMap((j) => [j.created_by, j.posted_by]).filter(Boolean),
    ] as string[];
    const lookups = await fetchLookupMaps(supabase, {
      warehouseIds: rawAdjustments.map((a) => a.warehouse_id),
      productIds: rawItems.map((i) => i.product_id),
      userIds,
      uomIds: rawMovements.map((m) => m.uom_id).filter(Boolean) as string[],
    });

    const enrichedAdjustments: RawStockAdjustment[] = rawAdjustments.map((a) => ({
      ...a,
      warehouse_name: lookups.whMap.get(a.warehouse_id) ?? "—",
      created_by_name: a.created_by
        ? (lookups.userMap.get(a.created_by) ?? "غير محدد")
        : "غير محدد",
    }));

    const enrichedItems: RawStockAdjustmentItem[] = rawItems.map((it) => {
      const p = lookups.prodMap.get(it.product_id);
      const baseUomId = p?.base_uom_id ?? p?.unit_id ?? null;
      return {
        ...it,
        sku: p?.sku ?? "—",
        barcode: p?.barcode ?? "—",
        product_name: p?.name_ar || p?.name || "—",
        category_id: p?.category_id ?? null,
        category_name: p?.category_id
          ? (lookups.catMap.get(p.category_id) ?? "غير مصنف")
          : "غير مصنف",
        base_uom_id: baseUomId,
        base_uom_name: baseUomId ? (lookups.uomMap.get(baseUomId) ?? "وحدة") : "وحدة",
        item_class: p?.item_class ?? null,
      };
    });

    const enrichedMovements: RawAdjustmentMovement[] = rawMovements.map((m) => ({
      ...m,
      uom_name: m.uom_id ? (lookups.uomMap.get(m.uom_id) ?? null) : null,
    }));

    const enrichedJournals: RawAdjustmentJournalEntry[] = rawJournals.map((j) => ({
      ...j,
      created_by_name: j.created_by ? (lookups.userMap.get(j.created_by) ?? null) : null,
      posted_by_name: j.posted_by ? (lookups.userMap.get(j.posted_by) ?? null) : null,
    }));

    const built = buildStockReconciliationReport({
      adjustments: enrichedAdjustments,
      items: enrichedItems,
      movements: enrichedMovements,
      costTransactions: rawCostTxs,
      journalEntries: enrichedJournals,
      baseCurrencyCode,
      filters,
    });

    const sortedDocs = sortDocumentRows(built.documentRows, data.sort?.field, data.sort?.order);
    const totalCount = sortedDocs.length;
    const pagedDocs = forExport
      ? sortedDocs
      : sortedDocs.slice((page - 1) * pageSize, page * pageSize);

    const safeDocsResult = applyCostVisibility(canViewCost, {
      rows: pagedDocs,
      metrics: built.metrics as unknown as Record<string, any>,
      meta: {
        baseCurrencyCode,
        costHidden: !canViewCost,
        lifecycleMode: "ATOMIC_POSTED",
        hasBranchesTable: false,
        source: "stock_adjustments",
        costBasisNotice: "ACTUAL",
      },
    });

    const safeLineRows = canViewCost ? built.lineRows : built.lineRows.map((r) => stripKeys(r));
    const safeShortageByProduct = canViewCost
      ? built.shortageByProduct
      : built.shortageByProduct.map((r) => stripKeys(r));
    const safeSurplusByProduct = canViewCost
      ? built.surplusByProduct
      : built.surplusByProduct.map((r) => stripKeys(r));
    const safeWarehouse = canViewCost
      ? built.varianceByWarehouse
      : built.varianceByWarehouse.map((r) => stripKeys(r));
    const safeReason = canViewCost
      ? built.varianceByReason
      : built.varianceByReason.map((r) => stripKeys(r));

    return {
      rows: safeDocsResult.rows,
      lineRows: safeLineRows,
      totalCount,
      page: forExport ? 1 : page,
      pageSize: forExport ? totalCount : pageSize,
      metrics: safeDocsResult.metrics,
      subReports: {
        shortageByProduct: safeShortageByProduct,
        surplusByProduct: safeSurplusByProduct,
        varianceByWarehouse: safeWarehouse,
        varianceByReason: safeReason,
        performance: built.performance,
      },
      accounting: canViewCost ? built.accounting : null,
      availableReasons: built.availableReasons,
      availableCostingMethods: built.availableCostingMethods,
      availableCurrencies: built.availableCurrencies,
      meta: safeDocsResult.meta,
    };
  });

/** جلب التفاصيل الكاملة لعملية جرد/تسوية واحدة مع الحركات المتزامنة (±24 ساعة) والقيود. */
export const executeStockReconciliationDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => reconciliationDetailSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const supabase: any = context.supabase;
    const userId: string | undefined = context.userId ?? context.user?.id;
    const [canViewCost, baseCurrencyCode] = await Promise.all([
      canViewReportCost(supabase, userId),
      fetchCompanyBaseCurrency(supabase),
    ]);

    const { data: adj, error: adjErr } = await supabase
      .from("stock_adjustments")
      .select(
        "id,document_number,warehouse_id,effective_date,reason,note,total_value,created_by,created_at,idempotency_key",
      )
      .eq("id", data.adjustmentId)
      .maybeSingle();
    if (adjErr) throw new Error(`[StockReconciliation.detail] ${adjErr.message}`);
    if (!adj) throw new Error("لم يتم العثور على مستند التسوية المطلوب");

    const [rawItems, rawMovements, rawCostTxs, rawJournals] = await Promise.all([
      fetchAdjustmentItems(supabase, [adj.id]),
      fetchLinkedMovements(supabase, [adj.id]),
      fetchLinkedCostTransactions(supabase, [adj.id]),
      fetchLinkedJournals(supabase, [adj.id], true),
    ]);

    const productIds = rawItems.map((i) => i.product_id);
    const lookups = await fetchLookupMaps(supabase, {
      warehouseIds: [adj.warehouse_id],
      productIds,
      userIds: [adj.created_by, ...rawJournals.flatMap((j) => [j.created_by, j.posted_by])].filter(
        Boolean,
      ) as string[],
      uomIds: rawMovements.map((m) => m.uom_id).filter(Boolean) as string[],
    });

    const built = buildStockReconciliationReport({
      adjustments: [
        {
          ...adj,
          warehouse_name: lookups.whMap.get(adj.warehouse_id) ?? "—",
          created_by_name: adj.created_by
            ? (lookups.userMap.get(adj.created_by) ?? "غير محدد")
            : "غير محدد",
        },
      ],
      items: rawItems.map((it) => {
        const p = lookups.prodMap.get(it.product_id);
        const baseUomId = p?.base_uom_id ?? p?.unit_id ?? null;
        return {
          ...it,
          sku: p?.sku ?? "—",
          barcode: p?.barcode ?? "—",
          product_name: p?.name_ar || p?.name || "—",
          category_id: p?.category_id ?? null,
          category_name: p?.category_id
            ? (lookups.catMap.get(p.category_id) ?? "غير مصنف")
            : "غير مصنف",
          base_uom_id: baseUomId,
          base_uom_name: baseUomId ? (lookups.uomMap.get(baseUomId) ?? "وحدة") : "وحدة",
          item_class: p?.item_class ?? null,
        };
      }),
      movements: rawMovements.map((m) => ({
        ...m,
        uom_name: m.uom_id ? (lookups.uomMap.get(m.uom_id) ?? null) : null,
      })),
      costTransactions: rawCostTxs,
      journalEntries: rawJournals.map((j) => ({
        ...j,
        created_by_name: j.created_by ? (lookups.userMap.get(j.created_by) ?? null) : null,
        posted_by_name: j.posted_by ? (lookups.userMap.get(j.posted_by) ?? null) : null,
      })),
      baseCurrencyCode,
    });

    // كشف أي حركات بيع/شراء/صرف حدثت خلال ±24 ساعة حول وقت ترحيل الجرد لنفس الأصناف والمستودع
    const concurrentMovements: ConcurrentMovementRow[] = [];
    const createdMs = Date.parse(adj.created_at);
    if (productIds.length > 0 && Number.isFinite(createdMs)) {
      const fromIso = new Date(createdMs - 24 * 60 * 60 * 1000).toISOString();
      const toIso = new Date(createdMs + 24 * 60 * 60 * 1000).toISOString();
      try {
        const { data: nearby } = await supabase
          .from("stock_movements")
          .select(
            "id,product_id,warehouse_id,movement_type,source_type,source_id,quantity,created_at,note",
          )
          .eq("warehouse_id", adj.warehouse_id)
          .in("product_id", productIds.slice(0, IN_FILTER_CHUNK_SIZE))
          .gte("created_at", fromIso)
          .lte("created_at", toIso)
          .order("created_at", { ascending: true })
          .limit(200);
        for (const m of nearby ?? []) {
          if (m.source_type === "stock_adjustment" && m.source_id === adj.id) continue;
          const rel = classifyConcurrentMovement(adj.created_at, m.created_at);
          if (!rel) continue;
          concurrentMovements.push({
            id: m.id,
            product_id: m.product_id,
            warehouse_id: m.warehouse_id,
            movement_type: m.movement_type,
            source_type: m.source_type ?? null,
            source_id: m.source_id ?? null,
            quantity: m.quantity,
            created_at: m.created_at,
            note: m.note ?? null,
            relation: rel.relation,
            minutes_offset: rel.minutesOffset,
          });
        }
      } catch {
        // non-fatal diagnostic query
      }
    }

    const doc = built.documentRows[0] ?? null;
    const safeDoc = doc
      ? applyCostVisibility(canViewCost, { rows: [doc], metrics: {} }).rows[0]
      : null;

    return {
      document: safeDoc,
      lines: canViewCost ? built.lineRows : built.lineRows.map((r) => stripKeys(r)),
      movements: canViewCost
        ? rawMovements.map((m) => ({
            ...m,
            uom_name: m.uom_id ? (lookups.uomMap.get(m.uom_id) ?? null) : null,
            product_name:
              lookups.prodMap.get(m.product_id)?.name_ar ??
              lookups.prodMap.get(m.product_id)?.name ??
              "—",
          }))
        : rawMovements.map((m) => ({
            id: m.id,
            product_id: m.product_id,
            product_name:
              lookups.prodMap.get(m.product_id)?.name_ar ??
              lookups.prodMap.get(m.product_id)?.name ??
              "—",
            movement_type: m.movement_type,
            quantity: m.quantity,
            created_at: m.created_at,
          })),
      concurrentMovements: concurrentMovements.map((m) => ({
        ...m,
        product_name:
          lookups.prodMap.get(m.product_id)?.name_ar ??
          lookups.prodMap.get(m.product_id)?.name ??
          "—",
      })),
      accounting: canViewCost ? built.accounting : null,
      costHidden: !canViewCost,
      baseCurrencyCode,
    };
  });
