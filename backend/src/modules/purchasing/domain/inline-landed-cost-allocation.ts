/**
 * توزيع تكاليف الشراء المدمجة على أسطر الفاتورة.
 *
 * - البند الذي يحمل `targetLineIndex` يُحمَّل كاملاً على ذلك السطر (تكلفة خاصة بالصنف).
 * - البنود بلا سطر محدد تُوزَّع على كل الأسطر حسب القيمة أو الكمية (السلوك السابق).
 * التقريب لأقرب هللة، وفرق التقريب في التوزيع العام يذهب لآخر سطر حتى يطابق
 * مجموع التخصيصات مجموع البنود تماماً.
 */
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** تكاليف الوحدة تُحفظ بـ 9 منازل (numeric(24,9))؛ قصّها لمنزلتين يُحدث فروق تكلفة وهمية. */
const round9 = (n: number) => Math.round((n + Number.EPSILON) * 1e9) / 1e9;

export interface AllocationLine {
  quantity: number;
  unitCost: number;
  /**
   * الكمية بوحدة الأساس (الكمية × معامل الوحدة). التوزيع «حسب الكمية» يجب أن يزن
   * بالكمية الأساسية: كرتون واحد (12 حبة) ليس مساويًا لحبة واحدة. عند غيابها تُستخدم `quantity`.
   */
  baseQuantity?: number | null;
}

export interface AllocationCost {
  amount: number;
  targetLineIndex?: number | null;
}

export interface LineAllocation {
  allocatedCost: number;
  effectiveUnitCost: number;
}

export function allocateInlineLandedCosts(
  lines: readonly AllocationLine[],
  costs: readonly AllocationCost[],
  splitMethod: "BY_VALUE" | "BY_QUANTITY" | "MANUAL" = "BY_VALUE",
): LineAllocation[] {
  const allocated = lines.map(() => 0);

  let sharedTotal = 0;
  for (const cost of costs) {
    const amount = round2(Number(cost.amount) || 0);
    if (amount <= 0) continue;
    const target = cost.targetLineIndex;
    if (target !== null && target !== undefined) {
      if (!Number.isInteger(target) || target < 0 || target >= lines.length) {
        throw new RangeError(`سطر التكلفة غير موجود في الفاتورة: ${target}`);
      }
      allocated[target] = round2(allocated[target] + amount);
    } else {
      sharedTotal = round2(sharedTotal + amount);
    }
  }

  if (sharedTotal > 0 && lines.length > 0) {
    let totalWeight = 0;
    const weights = lines.map((line) => {
      const q = Math.max(0, Number(line.quantity) || 0);
      const u = Math.max(0, Number(line.unitCost) || 0);
      const baseQ =
        line.baseQuantity != null && Number.isFinite(Number(line.baseQuantity))
          ? Math.max(0, Number(line.baseQuantity))
          : q;
      const w = splitMethod === "BY_QUANTITY" ? baseQ : q * u;
      totalWeight += w;
      return w;
    });
    const effectiveTotal = totalWeight > 0 ? totalWeight : lines.length;
    let running = 0;
    lines.forEach((_, idx) => {
      const isLast = idx === lines.length - 1;
      let share: number;
      if (isLast) {
        share = round2(sharedTotal - running);
      } else {
        const w = totalWeight > 0 ? weights[idx] : 1;
        share = round2((sharedTotal * w) / effectiveTotal);
        running = round2(running + share);
      }
      allocated[idx] = round2(allocated[idx] + share);
    });
  }

  return lines.map((line, idx) => {
    const q = Math.max(0, Number(line.quantity) || 0);
    const perUnit = q > 0 ? allocated[idx] / q : 0;
    return {
      allocatedCost: allocated[idx],
      effectiveUnitCost: round9(line.unitCost + perUnit),
    };
  });
}
