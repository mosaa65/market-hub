/**
 * كشف حركة الصنف (بطاقة الصنف) في الخادم.
 *
 * - يستخدم دالة PostgreSQL `fn_inventory_item_ledger` بصلاحية المستدعي (RLS) لاحتساب
 *   رصيد أول المدة والرصيد التراكمي والترقيم مباشرة داخل قاعدة البيانات دون مشكلة حد 1,000 سجل.
 * - يعود تلقائيًا لمسار الجلب الدفعي الموحّد عند عدم تطبيق الترحيل بعد.
 * - يثري الحركات بأرقام المستندات التجارية الفعلية وحالاتها وأسماء المستخدمين وطبقات التكلفة
 *   التاريخية والقيود المحاسبية المرتبطة، مع حجب التكلفة كليًا عمّن لا يملك صلاحيتها.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isMissingMovementUnitSchema, MOVEMENT_UNIT_SELECT } from "@/lib/units/movement-unit";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  movementDocumentTarget,
  resolveMovementDocumentNumbers,
} from "@/domains/inventory/services/stock-movement-documents";
import { applyCostVisibility } from "../cost-visibility";
import { InventoryMovementsFilterSchema } from "../data-providers/filter-schemas";
import { DOCUMENT_STATUS_COLUMNS, parseTechnicalReference } from "../inventory-ledger-documents";
import {
  buildInventoryLedger,
  computeOpeningBalanceFromMovements,
  type InventoryLedgerRawMovement,
} from "../inventory-ledger-engine";
import { resolveDateRangeBoundaries, round6 } from "../rules";
import {
  canViewReportCost,
  fetchAllReportRows,
  IN_FILTER_CHUNK_SIZE,
  paginationSchema,
  toNumber,
} from "./shared";
import { withReportResponse } from "./contract";
import { resolveCompanyCurrencySymbol } from "./currency";

const inventoryRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: InventoryMovementsFilterSchema,
  pagination: paginationSchema,
});

function isMissingRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; details?: string };
  if (e.code === "42883" || e.code === "PGRST202") return true;
  return /fn_inventory_item_ledger/i.test(`${e.message ?? ""} ${e.details ?? ""}`);
}

/** جلب حالات المستندات التجارية الفعلية على دفعات حسب الجدول. */
async function resolveDocumentStatuses(
  supabase: any,
  rows: InventoryLedgerRawMovement[],
): Promise<Map<string, string>> {
  const targets = new Map<string, { table: string; id: string }>();
  const idsByTable = new Map<string, Set<string>>();

  for (const row of rows) {
    const parsed = parseTechnicalReference(row.reference);
    const target = movementDocumentTarget({
      source_type: row.source_type ?? row.reference_type ?? parsed.type,
      source_id: row.source_id ?? row.reference_id ?? parsed.id,
      reference_type: row.reference_type ?? parsed.type,
      reference_id: row.reference_id ?? parsed.id,
      production_order_id: row.production_order_id ?? null,
    });
    if (!target) continue;
    const statusCol = DOCUMENT_STATUS_COLUMNS[target.table];
    if (!statusCol) continue;
    targets.set(row.id, { table: target.table, id: target.id });
    const set = idsByTable.get(target.table) ?? new Set<string>();
    set.add(target.id);
    idsByTable.set(target.table, set);
  }

  const statusesByKey = new Map<string, string>();
  await Promise.all(
    Array.from(idsByTable.entries()).map(async ([table, idsSet]) => {
      const ids = Array.from(idsSet);
      for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK_SIZE) {
        try {
          const { data, error } = await supabase
            .from(table)
            .select("id,status")
            .in("id", ids.slice(i, i + IN_FILTER_CHUNK_SIZE));
          if (error || !data) continue;
          for (const doc of data) {
            if (doc?.id && doc?.status) {
              statusesByKey.set(`${table}:${doc.id}`, String(doc.status));
            }
          }
        } catch {
          // تجاهل خطأ جدول غير مصرح به دون إسقاط بقية الحالات
        }
      }
    }),
  );

  const result = new Map<string, string>();
  for (const [rowId, target] of targets) {
    const status = statusesByKey.get(`${target.table}:${target.id}`);
    if (status) result.set(rowId, status);
  }
  return result;
}

/** جلب أسماء المستخدمين المنفذين من profiles على دفعات. */
async function resolveUserNames(supabase: any, userIds: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, string>();
  for (let i = 0; i < unique.length; i += IN_FILTER_CHUNK_SIZE) {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,full_name")
        .in("id", unique.slice(i, i + IN_FILTER_CHUNK_SIZE));
      if (error || !data) continue;
      for (const profile of data) {
        if (profile?.id && profile?.full_name) map.set(profile.id, String(profile.full_name));
      }
    } catch {
      // عدم صلاحية قراءة الأسماء لا يوقف عرض التقرير
    }
  }
  return map;
}

/** إثراء الحركات ببيانات القيود المحاسبية المرتبطة عند الحاجة (المسار الاحتياطي). */
async function resolveJournalEntriesForRows(
  supabase: any,
  rows: InventoryLedgerRawMovement[],
): Promise<
  Map<
    string,
    {
      id: string;
      entry_number: string;
      entry_date: string;
      status: string;
      total_debit: number;
      total_credit: number;
    }
  >
> {
  const sourceIds = Array.from(
    new Set(rows.filter((r) => !r.journal_entry_id && r.source_id).map((r) => String(r.source_id))),
  );
  const bySource = new Map<
    string,
    {
      id: string;
      entry_number: string;
      entry_date: string;
      status: string;
      total_debit: number;
      total_credit: number;
    }
  >();
  for (let i = 0; i < sourceIds.length; i += IN_FILTER_CHUNK_SIZE) {
    try {
      const { data, error } = await supabase
        .from("journal_entries")
        .select("id,entry_number,entry_date,status,source_type,source_id,total_debit,total_credit")
        .in("source_id", sourceIds.slice(i, i + IN_FILTER_CHUNK_SIZE));
      if (error || !data) continue;
      for (const je of data) {
        if (je?.source_type && je?.source_id) {
          bySource.set(`${je.source_type}:${je.source_id}`, je);
        }
      }
    } catch {
      // قد لا يملك المستخدم صلاحية قراءة القيود المحاسبية
    }
  }
  return bySource;
}

/** إثراء الصفوف بأرقام المستندات التجارية وحالاتها وأسماء المستخدمين والقيود. */
async function enrichMovementRows(
  supabase: any,
  rows: InventoryLedgerRawMovement[],
): Promise<InventoryLedgerRawMovement[]> {
  if (rows.length === 0) return rows;

  const needsDocNumber = rows.filter((r) => !r.document_number);
  const needsUser = rows.filter((r) => r.created_by && !r.created_by_name);
  const needsJournal = rows.some((r) => !r.journal_entry_id && r.source_id);

  const [docNumbers, docStatuses, userNames, journals] = await Promise.all([
    resolveMovementDocumentNumbers(
      needsDocNumber.map((r) => {
        const parsed = parseTechnicalReference(r.reference);
        return {
          ...r,
          source_type: r.source_type ?? r.reference_type ?? parsed.type,
          source_id: r.source_id ?? r.reference_id ?? parsed.id,
        };
      }),
      (r) => r.id,
      async (table, numberColumn, ids) => {
        const { data, error } = await supabase
          .from(table)
          .select(`id,${numberColumn}`)
          .in("id", ids);
        if (error || !data) return [];
        return data.map((d: any) => ({ id: d.id, number: d[numberColumn] ?? null }));
      },
      IN_FILTER_CHUNK_SIZE,
    ),
    resolveDocumentStatuses(supabase, rows),
    needsUser.length
      ? resolveUserNames(supabase, needsUser.map((r) => r.created_by!).filter(Boolean))
      : Promise.resolve(new Map<string, string>()),
    needsJournal ? resolveJournalEntriesForRows(supabase, rows) : Promise.resolve(new Map()),
  ]);

  return rows.map((row) => {
    const parsed = parseTechnicalReference(row.reference);
    const sType = row.source_type ?? row.reference_type ?? parsed.type;
    const sId = row.source_id ?? row.reference_id ?? parsed.id;
    const je = !row.journal_entry_id && sType && sId ? journals.get(`${sType}:${sId}`) : undefined;

    return {
      ...row,
      source_type: sType ?? row.source_type ?? null,
      source_id: sId ?? row.source_id ?? null,
      document_number: row.document_number ?? docNumbers.get(row.id) ?? null,
      document_status: row.document_status ?? docStatuses.get(row.id) ?? null,
      created_by_name:
        row.created_by_name ?? (row.created_by ? (userNames.get(row.created_by) ?? null) : null),
      journal_entry_id: row.journal_entry_id ?? je?.id ?? null,
      journal_entry_number: row.journal_entry_number ?? je?.entry_number ?? null,
      journal_entry_date: row.journal_entry_date ?? je?.entry_date ?? null,
      journal_entry_status: row.journal_entry_status ?? je?.status ?? null,
      journal_total_debit: row.journal_total_debit ?? je?.total_debit ?? null,
      journal_total_credit: row.journal_total_credit ?? je?.total_credit ?? null,
    };
  });
}

export const executeInventoryMovementsReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inventoryRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
      const { filters } = data;
      const page = data.pagination?.page ?? 1;
      const pageSize = data.pagination?.pageSize ?? 50;
      const forExport = filters.forExport === true;
      const boundaries = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
      const isOpenEnd = !filters.endDate || new Date(boundaries.endIso).getTime() >= Date.now();
      const supabase: any = (context as any).supabase;

      if (!filters.productId) {
        throw new Error("اختر صنفًا واحدًا لعرض كشف حركة الصنف المخزني.");
      }

      const needsClientSideFilter = Boolean(
        (filters.search ?? "").trim() ||
        filters.documentStatus ||
        filters.documentStatuses?.length ||
        filters.movementTypes?.length ||
        filters.documentTypes?.length,
      );

      // ── المسار الأساسي: دالة PostgreSQL التراكمية (بلا حد 1,000 سجل) ──────
      let rpcResult: any = null;
      let useFallback = false;

      try {
        const { data: rpcData, error: rpcError } = await supabase.rpc("fn_inventory_item_ledger", {
          p_product_id: filters.productId,
          p_warehouse_id: filters.warehouseId ?? null,
          p_start_at: filters.startDate ? boundaries.startIso : null,
          p_end_at: filters.endDate ? boundaries.endIso : null,
          p_movement_type: filters.movementType ?? null,
          p_document_type: filters.documentType ?? null,
          p_created_by: filters.createdBy ?? null,
          p_limit: pageSize,
          p_offset: (page - 1) * pageSize,
          p_export_all: forExport || needsClientSideFilter,
        });
        if (rpcError) {
          if (isMissingRpcError(rpcError)) {
            useFallback = true;
          } else {
            throw new Error(`[Inventory ledger RPC] ${rpcError.message}`);
          }
        } else {
          rpcResult = rpcData;
        }
      } catch (err) {
        if (isMissingRpcError(err)) {
          useFallback = true;
        } else {
          throw err;
        }
      }

      let productMeta: {
        id: string;
        name: string | null;
        nameAr: string | null;
        sku: string | null;
        baseUomId: string | null;
        baseUomName: string | null;
        baseUomNameAr: string | null;
      } | null = null;

      let warehouseLabel: string | null = null;
      if (filters.warehouseId) {
        const { data: wh } = await supabase
          .from("warehouses")
          .select("name,name_ar")
          .eq("id", filters.warehouseId)
          .maybeSingle();
        warehouseLabel = wh?.name_ar || wh?.name || null;
      }

      let rawRows: InventoryLedgerRawMovement[] = [];
      let openingBalance = 0;
      let openingInventoryValue: number | null = null;
      let reconciledInventoryQty: number | null = null;
      let reconciledInventoryValue: number | null = null;
      let rpcPrePaginated = false;
      let rpcTotalCount: number | null = null;
      let rpcSummary: any = null;

      if (!useFallback && rpcResult) {
        const p = rpcResult.product;
        if (p) {
          productMeta = {
            id: p.id,
            name: p.name ?? null,
            nameAr: p.name_ar ?? p.name ?? null,
            sku: p.sku ?? null,
            baseUomId: p.base_uom_id ?? null,
            baseUomName: p.base_uom_name ?? null,
            baseUomNameAr: p.base_uom_name_ar ?? p.base_uom_name ?? null,
          };
        }
        rpcSummary = rpcResult.summary ?? {};
        openingBalance = toNumber(rpcSummary.openingBalance);
        openingInventoryValue =
          rpcSummary.openingInventoryValue == null
            ? null
            : toNumber(rpcSummary.openingInventoryValue);
        reconciledInventoryQty =
          rpcSummary.reconciledInventoryQty == null
            ? null
            : toNumber(rpcSummary.reconciledInventoryQty);
        reconciledInventoryValue =
          rpcSummary.reconciledInventoryValue == null
            ? null
            : toNumber(rpcSummary.reconciledInventoryValue);
        rpcPrePaginated = !(forExport || needsClientSideFilter);
        rpcTotalCount = toNumber(rpcResult.totalRowCount);

        rawRows = ((rpcResult.rows ?? []) as Array<Record<string, any>>).map((r) => ({
          id: r.id,
          product_id: r.product_id,
          warehouse_id: r.warehouse_id,
          warehouse_name: r.warehouse_name ?? null,
          warehouse_name_ar: r.warehouse_name_ar ?? r.warehouse_name ?? null,
          movement_type: r.movement_type,
          movement_kind: r.movement_kind ?? null,
          quantity: r.signed_quantity ?? r.quantity,
          running_balance: r.running_balance ?? null,
          unit_cost: r.unit_cost,
          total_cost: r.total_cost,
          reference: r.reference ?? null,
          reference_type: r.reference_type ?? null,
          reference_id: r.reference_id ?? null,
          source_type: r.source_type ?? null,
          source_id: r.source_id ?? null,
          production_order_id: r.production_order_id ?? null,
          adjustment_reason: r.adjustment_reason ?? null,
          uom_id: r.uom_id ?? null,
          entered_quantity: r.entered_quantity ?? null,
          uom_conversion_factor: r.uom_conversion_factor ?? null,
          uom: r.uom_id
            ? {
                name: r.uom_name ?? null,
                name_ar: r.uom_name_ar ?? null,
                short_name: r.uom_short_name ?? null,
              }
            : null,
          created_by: r.created_by ?? null,
          created_by_name: r.created_by_name ?? null,
          note: r.note ?? null,
          created_at: r.created_at,
          cost_tx_id: r.cost_tx_id ?? null,
          valuation_method: r.valuation_method ?? null,
          ctx_unit_cost: r.ctx_unit_cost ?? null,
          ctx_value: r.ctx_value ?? null,
          ctx_value_after: r.ctx_value_after ?? null,
          journal_entry_id: r.journal_entry_id ?? null,
          journal_entry_number: r.journal_entry_number ?? null,
          journal_entry_date: r.journal_entry_date ?? null,
          journal_entry_status: r.journal_entry_status ?? null,
          journal_total_debit: r.journal_total_debit ?? null,
          journal_total_credit: r.journal_total_credit ?? null,
          base_uom_id: productMeta?.baseUomId ?? null,
          base_uom_name: productMeta?.baseUomName ?? null,
          base_uom_name_ar: productMeta?.baseUomNameAr ?? null,
        }));
      } else {
        // ── المسار الاحتياطي الدفعي (قبل تطبيق الترحيل) ────────────────────
        const { data: product, error: productError } = await supabase
          .from("products")
          .select("id,name,name_ar,sku,base_uom_id,unit_id")
          .eq("id", filters.productId)
          .maybeSingle();
        if (productError) throw new Error(`[Inventory product unit] ${productError.message}`);
        const baseUomId = product?.base_uom_id ?? product?.unit_id ?? null;
        let baseUomName: string | null = null;
        let baseUomNameAr: string | null = null;
        if (baseUomId) {
          const { data: unit, error: unitError } = await supabase
            .from("units")
            .select("name,name_ar,short_name")
            .eq("id", baseUomId)
            .maybeSingle();
          if (unitError) throw new Error(`[Inventory base unit] ${unitError.message}`);
          baseUomName = unit?.name ?? null;
          baseUomNameAr = unit?.name_ar ?? unit?.name ?? unit?.short_name ?? null;
        }
        productMeta = {
          id: product?.id ?? filters.productId,
          name: product?.name ?? null,
          nameAr: product?.name_ar ?? product?.name ?? null,
          sku: product?.sku ?? null,
          baseUomId,
          baseUomName,
          baseUomNameAr,
        };

        // رصيد أول المدة الكمي بالأثر الفعلي الموقّع (لا نستخدم Math.abs قبل تحديد الاتجاه!)
        if (filters.startDate) {
          const beforeRows = await fetchAllReportRows<Record<string, any>>(() => {
            let query = supabase
              .from("stock_movements")
              .select("movement_type,quantity,source_type", { count: "exact" })
              .eq("product_id", filters.productId)
              .eq("owner_type", "COMPANY")
              .is("owner_id", null)
              .lt("created_at", boundaries.startIso)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true });
            if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
            return query;
          }, "Inventory opening balance");
          openingBalance = computeOpeningBalanceFromMovements(
            beforeRows as Array<{
              movement_type: string;
              quantity: number | string;
              source_type?: string | null;
            }>,
            filters.includeCancelled === true,
          );
        } else {
          openingInventoryValue = 0;
        }

        // الرصيد الفعلي من public.inventory للمطابقة
        try {
          let invQuery = supabase
            .from("inventory")
            .select("quantity")
            .eq("product_id", filters.productId)
            .eq("owner_type", "COMPANY")
            .is("owner_id", null);
          if (filters.warehouseId) invQuery = invQuery.eq("warehouse_id", filters.warehouseId);
          const { data: invRows } = await invQuery;
          if (invRows) {
            reconciledInventoryQty = round6(
              invRows.reduce((s: number, r: any) => s + toNumber(r.quantity), 0),
            );
          }
        } catch {
          reconciledInventoryQty = null;
        }

        // القيمة الدفترية الحالية من item_cost_layers للمطابقة
        try {
          let layerQuery = supabase
            .from("item_cost_layers")
            .select("total_value,valuation_method")
            .eq("product_id", filters.productId)
            .eq("owner_type", "COMPANY")
            .is("owner_id", null);
          if (filters.warehouseId) layerQuery = layerQuery.eq("warehouse_id", filters.warehouseId);
          const { data: layerRows } = await layerQuery;
          if (layerRows && layerRows.length > 0) {
            reconciledInventoryValue = layerRows.reduce(
              (s: number, r: any) => s + toNumber(r.total_value),
              0,
            );
          }
        } catch {
          reconciledInventoryValue = null;
        }

        const baseSelect =
          "id,product_id,warehouse_id,movement_type,movement_kind,quantity,unit_cost,total_cost,reference,reference_type,reference_id,source_type,source_id,production_order_id,adjustment_reason,created_by,note,created_at,warehouses(name,name_ar)";
        const loadMovementRows = (select: string) =>
          fetchAllReportRows<Record<string, any>>(() => {
            let query = (supabase.from("stock_movements") as any)
              .select(select, { count: "exact" })
              .eq("owner_type", "COMPANY")
              .is("owner_id", null)
              .eq("product_id", filters.productId)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true });
            if (filters.warehouseId) query = query.eq("warehouse_id", filters.warehouseId);
            if (filters.startDate) query = query.gte("created_at", boundaries.startIso);
            if (filters.endDate) query = query.lte("created_at", boundaries.endIso);
            return query;
          }, "Inventory movements");

        let loadedRows: Array<Record<string, any>>;
        try {
          loadedRows = await loadMovementRows(`${baseSelect},${MOVEMENT_UNIT_SELECT}`);
        } catch (error) {
          if (!isMissingMovementUnitSchema({ message: (error as Error)?.message })) throw error;
          loadedRows = await loadMovementRows(baseSelect);
        }

        rawRows = loadedRows.map((r) => ({
          id: r.id,
          product_id: r.product_id,
          warehouse_id: r.warehouse_id,
          warehouse_name: r.warehouses?.name ?? null,
          warehouse_name_ar: r.warehouses?.name_ar ?? r.warehouses?.name ?? null,
          movement_type: r.movement_type,
          movement_kind: r.movement_kind ?? null,
          quantity: r.quantity,
          unit_cost: r.unit_cost,
          total_cost: r.total_cost,
          reference: r.reference ?? null,
          reference_type: r.reference_type ?? null,
          reference_id: r.reference_id ?? null,
          source_type: r.source_type ?? null,
          source_id: r.source_id ?? null,
          production_order_id: r.production_order_id ?? null,
          adjustment_reason: r.adjustment_reason ?? null,
          uom_id: r.uom_id ?? null,
          entered_quantity: r.entered_quantity ?? null,
          uom_conversion_factor: r.uom_conversion_factor ?? null,
          uom: r.uom ?? null,
          created_by: r.created_by ?? null,
          note: r.note ?? null,
          created_at: r.created_at,
          base_uom_id: baseUomId,
          base_uom_name: baseUomName,
          base_uom_name_ar: baseUomNameAr,
        }));
      }

      // إثراء الصفوف بأرقام المستندات التجارية وحالاتها وأسماء المستخدمين والقيود
      const enrichedRows = await enrichMovementRows(supabase, rawRows);

      const ledger = buildInventoryLedger({
        rawMovements: enrichedRows,
        openingBalance,
        openingInventoryValue,
        baseUom: {
          id: productMeta?.baseUomId ?? null,
          name: productMeta?.baseUomName ?? null,
          name_ar: productMeta?.baseUomNameAr ?? null,
        },
        filters: {
          movementType: filters.movementType,
          movementTypes: filters.movementTypes,
          documentType: filters.documentType,
          documentTypes: filters.documentTypes,
          createdBy: filters.createdBy,
          documentStatus: filters.documentStatus,
          documentStatuses: filters.documentStatuses,
          search: filters.search,
          searchScope: filters.searchScope,
          includeCancelled: filters.includeCancelled,
        },
        page: rpcPrePaginated ? 1 : page,
        pageSize: rpcPrePaginated ? enrichedRows.length || pageSize : pageSize,
        forExport: forExport || rpcPrePaginated,
        reconciledInventoryQty,
        reconciledInventoryValue,
        isOpenEnd,
      });

      const finalTotalCount =
        rpcPrePaginated && rpcTotalCount !== null ? rpcTotalCount : ledger.filteredRows.length;
      const finalMetrics =
        rpcPrePaginated && rpcSummary
          ? {
              ...ledger.metrics,
              openingBalance: round6(toNumber(rpcSummary.openingBalance)),
              totalInbound: round6(toNumber(rpcSummary.totalInbound)),
              totalOutbound: round6(toNumber(rpcSummary.totalOutbound)),
              netMovement: round6(toNumber(rpcSummary.netMovement)),
              closingBalance: round6(toNumber(rpcSummary.closingBalance)),
              openingInventoryValue:
                rpcSummary.openingInventoryValue == null
                  ? null
                  : toNumber(rpcSummary.openingInventoryValue),
              totalInboundValue:
                rpcSummary.totalInboundValue == null
                  ? null
                  : toNumber(rpcSummary.totalInboundValue),
              totalOutboundValue:
                rpcSummary.totalOutboundValue == null
                  ? null
                  : toNumber(rpcSummary.totalOutboundValue),
              closingInventoryValue:
                rpcSummary.closingInventoryValue == null
                  ? null
                  : toNumber(rpcSummary.closingInventoryValue),
              uncostedMovementsCount: toNumber(rpcSummary.uncostedMovementsCount),
              totalRowCount: finalTotalCount,
            }
          : ledger.metrics;

      const [canViewCost, currencySymbol] = await Promise.all([
        canViewReportCost(supabase, (context as any).userId),
        resolveCompanyCurrencySymbol(supabase),
      ]);

      return applyCostVisibility(canViewCost, {
        reportId: data.reportId,
        executedAt: new Date().toISOString(),
        totalRowCount: finalTotalCount,
        rows: ledger.pageRows,
        metrics: finalMetrics as unknown as Record<string, number | null>,
        meta: {
          appliedFilters: filters,
          currencySymbol,
          page,
          pageSize,
          totalPages: Math.ceil(finalTotalCount / pageSize) || 1,
          product: productMeta,
          warehouseName: warehouseLabel,
          isOpenEnd,
          reconciliation: {
            reconciledInventoryQty: finalMetrics.reconciledInventoryQty,
            reconciliationDiff: finalMetrics.reconciliationDiff,
            isReconciled: finalMetrics.isReconciled,
            isOpenEnd,
          },
          usedRpc: !useFallback && Boolean(rpcResult),
        },
      });
    }),
  );
