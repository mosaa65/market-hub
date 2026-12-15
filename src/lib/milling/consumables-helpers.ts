import type { MillingConsumablesLookups } from "@/lib/milling";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";

export interface ConsumableDraft {
  productId: string;
  warehouseId: string;
  uomId: string;
  quantity: string;
  expenseAccountCode: "5352" | "5354";
  note: string;
  isAutoSuggested?: boolean;
}

export interface DirectCostDraft {
  categoryId: string;
  amount: string;
  paymentMethod: string;
  settlement: PaymentSettlementSelection;
  note: string;
}

export function round3(n: number): number {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function computeSuggestedConsumableQty(args: {
  basis: "PER_BAG" | "PER_KG" | null | undefined;
  rate: number | null | undefined;
  grainsBags: number;
  grainsKg: number;
}): number | null {
  const rate = Number(args.rate ?? 0);
  if (!args.basis || !Number.isFinite(rate) || rate <= 0) return null;
  const baseCount =
    args.basis === "PER_BAG" ? Number(args.grainsBags || 0) : Number(args.grainsKg || 0);
  if (!Number.isFinite(baseCount) || baseCount <= 0) return null;
  const qty = round3(baseCount * rate);
  return qty > 0 ? qty : null;
}

export interface ConsumableLineEvaluation {
  factor: number;
  enteredQty: number;
  baseQuantity: number;
  availableBaseQty: number;
  availableInUom: number;
  unitCostBase: number;
  estimatedTotalCost: number;
  exceedsStock: boolean;
  blockedByStock: boolean;
}

export function evaluateConsumableLine(args: {
  line: Pick<ConsumableDraft, "productId" | "warehouseId" | "uomId" | "quantity">;
  defaultWarehouseId: string;
  item: MillingConsumablesLookups["items"][number] | null | undefined;
  allowNegativeSales: boolean;
}): ConsumableLineEvaluation {
  const enteredQty = Number(args.line.quantity) || 0;
  if (!args.item) {
    return {
      factor: 1,
      enteredQty,
      baseQuantity: 0,
      availableBaseQty: 0,
      availableInUom: 0,
      unitCostBase: 0,
      estimatedTotalCost: 0,
      exceedsStock: false,
      blockedByStock: false,
    };
  }

  const targetWh = args.line.warehouseId || args.defaultWarehouseId;
  const uom = args.item.uoms.find((u) => u.unitId === args.line.uomId);
  const factor = uom && uom.factorToBase > 0 ? uom.factorToBase : 1;
  const baseQuantity = enteredQty > 0 ? round3(enteredQty * factor) : 0;

  const bal = args.item.balances.find((b) => b.warehouseId === targetWh);
  const availableBaseQty = Number(bal?.quantity ?? 0);
  const availableInUom = factor > 0 ? round3(availableBaseQty / factor) : availableBaseQty;

  const unitCostBase =
    bal?.estimatedUnitCost !== null &&
    bal?.estimatedUnitCost !== undefined &&
    bal.estimatedUnitCost > 0
      ? Number(bal.estimatedUnitCost)
      : Number(args.item.defaultCost ?? 0);
  const estimatedTotalCost = baseQuantity > 0 ? round2(baseQuantity * unitCostBase) : 0;

  const exceedsStock = baseQuantity > 0 && round3(availableBaseQty - baseQuantity) < 0;
  const blockedByStock = exceedsStock && !args.allowNegativeSales;

  return {
    factor,
    enteredQty,
    baseQuantity,
    availableBaseQty,
    availableInUom,
    unitCostBase,
    estimatedTotalCost,
    exceedsStock,
    blockedByStock,
  };
}

export function hasFuelDirectCostConflict(
  consumables: Array<{
    productId: string;
    quantity: string | number;
    expenseAccountCode?: "5352" | "5354";
  }>,
  directCosts: Array<{ categoryId: string; amount: string | number }>,
  categories: MillingConsumablesLookups["directCostCategories"],
): boolean {
  const hasFuelConsumable = consumables.some(
    (c) =>
      c.productId && (Number(c.quantity) || 0) > 0 && (c.expenseAccountCode ?? "5352") === "5352",
  );
  if (!hasFuelConsumable) return false;

  return directCosts.some((dc) => {
    if (!dc.categoryId || (Number(dc.amount) || 0) <= 0) return false;
    const cat = categories.find((c) => c.id === dc.categoryId);
    return cat?.account_code === "5352";
  });
}
