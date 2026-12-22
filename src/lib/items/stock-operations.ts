/**
 * Market-Hub ERP — Stock operations API.
 *
 * Every function here calls an atomic RPC. None of them writes a table
 * directly, because stock, its ledger and the owning document must move
 * together or not at all (design sections 10 and 18).
 *
 * The concepts this module keeps apart, on purpose:
 *
 *   postStockAdjustment()  a correction to a balance, NOT a purchase
 *   receiveCustomerOwned() material we hold but do not own
 *
 * (رصيد أول المدة للمنتجات أُزيل من النظام؛ القيد الافتتاحي المحاسبي
 * يتولى بقية الأقسام في واجهة الأرصدة الافتتاحية.)
 *
 * A purchase is a purchase. It goes through `create_purchase` in the
 * procurement module, and it is the only thing that shows in the purchase
 * report.
 */

import { supabase } from "@/integrations/supabase/client";
import { receiveCustomerOwnedStockFn } from "@/functions/inventory/receive-customer-owned-stock";
import { releaseCustomerOwnedStockFn } from "@/functions/inventory/release-customer-owned-stock";
import { postStockAdjustmentFn } from "@/functions/stock/post-stock-adjustment";

const db = supabase as any;

export interface StockOperationResult {
  ok: boolean;
  id?: string;
  message?: string;
}

/* ------------------------------------------------------ stock adjustment */

export interface AdjustmentLine {
  productId: string;
  /** Physically counted quantity (>= 0, up to 3 decimals). */
  countedQty: number;
  /** System balance the user saw when counting; the server rejects the post if it changed. */
  expectedQty: number;
  /** Only for a surplus of an item with no system cost; owner/accountant only. */
  manualUnitCost?: number;
  note?: string;
}

/**
 * Posts a documented stock-count adjustment. Design rule #6: this is not a purchase either.
 * The server computes the difference and its cost; the date is always the business day.
 * The reason is mandatory and is stored on the movement itself.
 */
export async function postStockAdjustment(input: {
  warehouseId: string;
  reason: string;
  note?: string;
  /** One key per document; re-sending with the same key never posts twice. */
  idempotencyKey: string;
  lines: AdjustmentLine[];
}): Promise<StockOperationResult> {
  if (!input.reason?.trim()) {
    return { ok: false, message: "سبب التسوية إلزامي." };
  }
  if (input.lines.length === 0) {
    return { ok: false, message: "لا توجد بنود في التسوية." };
  }
  const badPrecision = input.lines.find(
    (l) => Math.abs(l.countedQty * 1000 - Math.round(l.countedQty * 1000)) > 1e-6,
  );
  if (badPrecision) {
    return { ok: false, message: "الكمية المعدودة تقبل ثلاث منازل عشرية كحد أقصى." };
  }
  if (input.lines.some((l) => l.countedQty < 0)) {
    return { ok: false, message: "الكمية المعدودة لا يمكن أن تكون سالبة." };
  }

  try {
    const res = await postStockAdjustmentFn({
      data: {
        warehouseId: input.warehouseId,
        reason: input.reason,
        note: input.note ?? null,
        idempotencyKey: input.idempotencyKey,
        items: input.lines.map((line) => ({
          productId: line.productId,
          countedQty: line.countedQty,
          expectedQty: line.expectedQty,
          manualUnitCost: line.manualUnitCost ?? null,
          note: line.note ?? null,
        })),
      },
    });
    return { ok: true, id: res.adjustmentId };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

/* --------------------------------------------------- customer-owned stock */

/**
 * Records material that physically sits in our premises but belongs to a
 * customer. Because the inventory row is written under owner_type = CUSTOMER,
 * it is excluded from `company_stock_positions` and from company valuation.
 */
async function receiveCustomerOwnedStock(input: {
  customerId: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  unitCost?: number;
  note?: string;
}): Promise<StockOperationResult> {
  try {
    const res = await receiveCustomerOwnedStockFn({
      data: {
        customerId: input.customerId,
        productId: input.productId,
        warehouseId: input.warehouseId,
        quantity: input.quantity,
        unitCost: input.unitCost ?? 0,
        note: input.note ?? null,
      },
    });
    return { ok: true, id: res.movementId };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

/**
 * Releases customer-owned material — a physical hand-over, not a sale. It
 * changes no revenue and no receivable.
 */
async function releaseCustomerOwnedStock(input: {
  customerId: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  note?: string;
}): Promise<StockOperationResult> {
  try {
    const res = await releaseCustomerOwnedStockFn({
      data: {
        customerId: input.customerId,
        productId: input.productId,
        warehouseId: input.warehouseId,
        quantity: input.quantity,
        note: input.note ?? null,
      },
    });
    return { ok: true, id: res.movementId };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

/* --------------------------------------------------------------- reading */

export interface StockPositionRow {
  item_id: string;
  warehouse_id: string;
  owner_type: string;
  owner_id: string | null;
  quantity: number;
  item_nature: string;
  inventory_policy: string;
  reference_valuation: number;
  is_company_owned: boolean;
  warehouse_name: string | null;
  warehouse_name_ar: string | null;
  item_name: string;
  item_name_ar: string | null;
  sku: string | null;
}

/**
 * Company-owned, tracked stock only. This is the correct source for an
 * inventory report: it excludes services, untracked goods and — crucially —
 * customer-owned material.
 */
async function fetchCompanyStockPositions(): Promise<StockPositionRow[]> {
  const { data, error } = await db
    .from("company_stock_positions")
    .select(
      "item_id, warehouse_id, owner_type, owner_id, quantity, item_nature, inventory_policy, reference_valuation, is_company_owned, warehouse_name, warehouse_name_ar, item_name, item_name_ar, sku",
    )
    .order("item_name");

  if (error) return [];
  return (data ?? []) as StockPositionRow[];
}

/** Material held for customers. Its value is explicitly not company inventory. */
async function fetchCustomerOwnedPositions(): Promise<StockPositionRow[]> {
  const { data, error } = await db
    .from("customer_owned_positions")
    .select(
      "item_id, warehouse_id, owner_type, owner_id, quantity, item_nature, inventory_policy, reference_valuation, is_company_owned, warehouse_name, warehouse_name_ar, item_name, item_name_ar, sku",
    )
    .order("item_name");

  if (error) return [];
  return (data ?? []) as StockPositionRow[];
}
