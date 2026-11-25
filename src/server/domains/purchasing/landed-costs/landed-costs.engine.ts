/**
 * محرك وخوارزميات توزيع تكاليف المشتريات الإضافية (Landed Cost Engine).
 * يدعم التوزيع حسب:
 *  1. القيمة (BY_VALUE)
 *  2. الكمية (BY_QUANTITY)
 *  3. الوزن بالكيلوجرام (BY_WEIGHT)
 *  4. يدوياً / بالتساوي (MANUAL)
 *
 * مع تطبيق قاعدة معيار IAS 2 لمعالجة الكميات المباعة سابقاً (Absorption between Inventory & COGS)
 * وموازنة الكسور العشرية على آخر سطر لضمان توازن المبلغ 100%.
 */

import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";
import type { TargetInvoiceItemDetails } from "./landed-costs.repository";

export interface ComputedAllocationLine {
  invoiceItemId: string;
  productId: string;
  productName: string;
  productNameAr: string | null;
  itemClass: string;
  warehouseId: string;
  originalQty: number;
  remainingQty: number;
  originalUnitCost: number;
  allocatedCost: number;
  costPerUnit: number;
  inventoryAbsorbed: number;
  cogsAbsorbed: number;
  newUnitCost: number;
}

export interface SplitEngineResult {
  lines: ComputedAllocationLine[];
  totalAllocated: number;
  inventoryAbsorbedTotal: number;
  cogsAbsorbedTotal: number;
}

export function computeLandedCostAllocations(
  items: TargetInvoiceItemDetails[],
  totalNetCostToAllocate: number,
  splitMethod: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT" | "MANUAL",
): SplitEngineResult {
  if (items.length === 0 || totalNetCostToAllocate <= 0) {
    return {
      lines: [],
      totalAllocated: 0,
      inventoryAbsorbedTotal: 0,
      cogsAbsorbedTotal: 0,
    };
  }

  // حساب أوزان التوزيع بناءً على الطريقة المختارة
  let basisWeights: number[] = [];

  switch (splitMethod) {
    case "BY_QUANTITY":
      basisWeights = items.map((i) => Math.max(i.quantity, 0));
      break;

    case "BY_WEIGHT":
      basisWeights = items.map((i) => {
        // الوزن الإجمالي = كمية الأساس × سعة العبوة كجم (أو 1 كجم إذا لم تكن عبوة)
        const unitWeight = i.packageWeightKg && i.packageWeightKg > 0 ? i.packageWeightKg : 1;
        return Math.max(i.quantity * unitWeight, 0);
      });
      break;

    case "MANUAL":
      // بالتساوي بين السطور
      basisWeights = items.map(() => 1);
      break;

    case "BY_VALUE":
    default:
      basisWeights = items.map((i) => Math.max(i.quantity * i.unitCost, 0));
      break;
  }

  const totalBasis = basisWeights.reduce((sum, w) => sum + w, 0);

  // إذا كانت الأوزان كلها أصفار، نسقط إلى التوزيع المتساوي
  const finalWeights = totalBasis > 0 ? basisWeights : items.map(() => 1);
  const effectiveTotalBasis = totalBasis > 0 ? totalBasis : items.length;

  const lines: ComputedAllocationLine[] = [];
  let runningAllocated = 0;
  let runningInventoryAbsorbed = 0;
  let runningCogsAbsorbed = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const weight = finalWeights[idx];
    const isLast = idx === items.length - 1;

    // حصة السطر مع موازنة الكسور على السطر الأخير
    let lineAllocated: number;
    if (isLast) {
      lineAllocated = roundN(totalNetCostToAllocate - runningAllocated, 2);
    } else {
      lineAllocated = roundN((totalNetCostToAllocate * weight) / effectiveTotalBasis, 2);
      runningAllocated = roundN(runningAllocated + lineAllocated, 2);
    }

    const costPerUnit = item.quantity > 0 ? roundN(lineAllocated / item.quantity, 6) : 0;
    // Keep the invoice's immutable base unit cost separate from prior voucher
    // allocations, then add the cumulative additional cost exactly once.
    const cumulativeCostPerUnit =
      item.quantity > 0
        ? roundN((item.allocatedAdditionalCost + lineAllocated) / item.quantity, 6)
        : 0;
    const newUnitCost = roundN(item.unitCost + cumulativeCostPerUnit, 4);

    // نسبة امتصاص المخزون مقابل تكلفة المبيعات:
    // إذا كان رصيد المخزون الحالي أقل من الكمية المشتراة، يعني تم بيع أو استهلاك جزء منها!
    const effectiveRemaining = Math.max(0, Math.min(item.quantity, item.currentWarehouseStock));
    const remainingRatio = item.quantity > 0 ? effectiveRemaining / item.quantity : 0;

    let invAbsorbed: number;
    let cogsAbsorbed: number;

    if (isLast) {
      invAbsorbed = roundN(lineAllocated * remainingRatio, 2);
      cogsAbsorbed = roundN(lineAllocated - invAbsorbed, 2);
    } else {
      invAbsorbed = roundN(lineAllocated * remainingRatio, 2);
      cogsAbsorbed = roundN(lineAllocated - invAbsorbed, 2);
    }

    runningInventoryAbsorbed = roundN(runningInventoryAbsorbed + invAbsorbed, 2);
    runningCogsAbsorbed = roundN(runningCogsAbsorbed + cogsAbsorbed, 2);

    lines.push({
      invoiceItemId: item.invoiceItemId,
      productId: item.productId,
      productName: item.productName,
      productNameAr: item.productNameAr,
      itemClass: item.itemClass,
      warehouseId: item.warehouseId,
      originalQty: item.quantity,
      remainingQty: effectiveRemaining,
      originalUnitCost: item.unitCost,
      allocatedCost: lineAllocated,
      costPerUnit,
      inventoryAbsorbed: invAbsorbed,
      cogsAbsorbed: cogsAbsorbed,
      newUnitCost,
    });
  }

  return {
    lines,
    totalAllocated: totalNetCostToAllocate,
    inventoryAbsorbedTotal: runningInventoryAbsorbed,
    cogsAbsorbedTotal: runningCogsAbsorbed,
  };
}
