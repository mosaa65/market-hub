/**
 * معاينة توزيع تكاليف الشراء على أسطر الفاتورة — نفس قواعد الخادم
 * (`backend/src/modules/purchasing/domain/inline-landed-cost-allocation.ts`):
 * التكلفة المرتبطة بسطر تُحمَّل عليه كاملة، والتكلفة العامة (بنود قديمة بلا سطر)
 * تُوزَّع حسب القيمة أو الكمية، وفرق التقريب يذهب لآخر سطر.
 */
export interface AllocationPreviewLine {
  lineKey: string;
  /** الكمية بوحدة الإدخال (لحساب تكلفة الوحدة الفعلية). */
  quantity: number;
  unitPrice: number;
  /** الكمية بالوحدة الأساسية (لوزن التوزيع حسب الكمية). */
  baseQuantity?: number;
}

export interface AllocationPreviewCost {
  amount: number | string;
  lineKey?: string | null;
}

export interface LineAllocationPreview {
  allocatedPerUnit: number;
  totalAllocated: number;
  effectiveUnitCost: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function previewLandedCostAllocation(
  lines: readonly AllocationPreviewLine[],
  costs: readonly AllocationPreviewCost[],
  splitMethod: "BY_VALUE" | "BY_QUANTITY",
): Map<string, LineAllocationPreview> {
  const allocated = new Map<string, number>(lines.map((l) => [l.lineKey, 0]));
  let shared = 0;

  for (const cost of costs) {
    const amount = round2(Number(cost.amount) || 0);
    if (amount <= 0) continue;
    if (cost.lineKey) {
      // تكلفة صنف حُذف من الفاتورة لا تُحتسب.
      if (allocated.has(cost.lineKey)) {
        allocated.set(cost.lineKey, round2((allocated.get(cost.lineKey) ?? 0) + amount));
      }
    } else {
      shared = round2(shared + amount);
    }
  }

  if (shared > 0 && lines.length > 0) {
    let totalWeight = 0;
    const weights = lines.map((l) => {
      const q = Math.max(0, Number(l.quantity) || 0);
      const w =
        splitMethod === "BY_QUANTITY"
          ? Math.max(0, Number(l.baseQuantity ?? l.quantity) || 0)
          : q * Math.max(0, Number(l.unitPrice) || 0);
      totalWeight += w;
      return w;
    });
    const effectiveTotal = totalWeight > 0 ? totalWeight : lines.length;
    let running = 0;
    lines.forEach((l, idx) => {
      let share: number;
      if (idx === lines.length - 1) {
        share = round2(shared - running);
      } else {
        share = round2((shared * (totalWeight > 0 ? weights[idx] : 1)) / effectiveTotal);
        running = round2(running + share);
      }
      allocated.set(l.lineKey, round2((allocated.get(l.lineKey) ?? 0) + share));
    });
  }

  const result = new Map<string, LineAllocationPreview>();
  for (const l of lines) {
    const q = Math.max(0, Number(l.quantity) || 0);
    const total = allocated.get(l.lineKey) ?? 0;
    const perUnit = q > 0 ? total / q : 0;
    result.set(l.lineKey, {
      allocatedPerUnit: perUnit,
      totalAllocated: total,
      effectiveUnitCost: (Number(l.unitPrice) || 0) + perUnit,
    });
  }
  return result;
}

/** يقسم مبلغاً على الأسطر حسب القيمة أو الكمية (لزر «توزيع» السريع). */
export function splitAmountAcrossLines(
  lines: readonly AllocationPreviewLine[],
  amount: number,
  splitMethod: "BY_VALUE" | "BY_QUANTITY",
): Map<string, number> {
  const out = new Map<string, number>();
  const map = previewLandedCostAllocation(lines, [{ amount }], splitMethod);
  for (const [key, v] of map) out.set(key, v.totalAllocated);
  return out;
}
