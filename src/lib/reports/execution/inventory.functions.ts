/**
 * كشف حركة الصنف (بطاقة الصنف) في الخادم.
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
import { applyCostVisibility } from "../cost-visibility";
import { InventoryMovementsFilterSchema } from "../data-providers/filter-schemas";
import {
  calculateRunningInventoryMovements,
  isInboundMovement,
  mapDbMovementTypeToKind,
  resolveDateRangeBoundaries,
  round3,
  type RawStockMovement,
} from "../rules";
import { canViewReportCost, fetchAllReportRows, paginationSchema, toNumber } from "./shared";
import { withReportResponse } from "./contract";

const inventoryRequestSchema = z.object({
  reportId: z.string().min(1),
  filters: InventoryMovementsFilterSchema,
  pagination: paginationSchema,
});

export const executeInventoryMovementsReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => inventoryRequestSchema.parse(data))
  .handler(
    withReportResponse(async ({ data, context }: any) => {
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
          movement_unit_name:
            movementUnitInfo(source as MovementUnitSource, false)?.unitName ?? null,
          movement_unit_name_ar:
            movementUnitInfo(source as MovementUnitSource, true)?.unitName ?? null,
          movement_unit_quantity:
            movementUnitInfo(source as MovementUnitSource, true)?.enteredQuantity ?? null,
          movement_unit_factor:
            movementUnitInfo(source as MovementUnitSource, true)?.factor ?? null,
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
    }),
  );
