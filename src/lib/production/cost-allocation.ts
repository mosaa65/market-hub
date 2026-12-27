/**
 * محرّك توزيع تكلفة تشغيلة الإنتاج على النواتج — دالة نقية بلا قاعدة بيانات.
 *
 * نسخة مطابقة حرفياً في الخادم: backend/src/modules/production/domain/cost-allocation.ts
 * (المعاينة الفورية في السلة تستخدم القاعدة نفسها التي يرحّل بها الخادم).
 * أي تعديل هنا يجب أن ينعكس هناك، واختبارات الطرفين تتحقق من الأمثلة نفسها.
 *
 * الفكرة: التكلفة لا تُصبّ في وعاء واحد ثم تُقسم، بل تُتتبع «مجمّعات تكلفة»:
 *   - كل مادة مصروفة مجمّع مستقل بتكلفتها الفعلية من المخزون.
 *   - المادة «المخصّصة» لناتج أو أكثر (حبوب بر الحصان ← بر مطحون الحصان،
 *     أكياس قطمة 25 ← ناتج القطمة) تذهب تكلفتها لتلك النواتج فقط.
 *   - المادة «المشتركة» (بلا تخصيص) والتكاليف المباشرة والديزل تتوزع على كل النواتج.
 *   - داخل أي مجمّع: التوزيع بالوزن (كجم) أولاً — كيس 50 كجم يأخذ ضعف قطمة 25 كجم —
 *     ثم بالقيمة النسبية إن أدخلها المستخدم مختلفة صراحةً، ثم بالكمية احتياطاً أخيراً.
 *   - التوزيع بالهللات الصحيحة (cents) بطريقة الباقي الأكبر: مجموع الأنصبة = مبلغ المجمّع تماماً.
 */

export type AllocationMode = "QUANTITY" | "MASS" | "VALUE";

export interface AllocationOutput {
  productId: string;
  baseQty: number;
  massKg: number | null;
  explicitValuePerBase: number | null;
}

export interface CostPool {
  /** معرّف للتتبع والرسائل (مثلاً معرف المادة أو "conversion"). */
  id: string;
  amount: number;
  /** نواتج مخصّصة بمعرّف الصنف؛ فراغ/null = مشترك على كل النواتج. */
  targetProductIds?: string[] | null;
}

export interface PoolAllocation {
  poolId: string;
  mode: AllocationMode;
  /** نصيب كل ناتج (بنفس ترتيب outputs) من هذا المجمّع. */
  shares: number[];
}

export interface AllocationResult {
  /** إجمالي ما يخص كل ناتج (بترتيب outputs). */
  perOutput: number[];
  pools: PoolAllocation[];
}

const round = (value: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON) * f) / f;
};

/**
 * أوزان التوزيع لمجموعة نواتج. الكتلة هي الأصل؛ القيمة الصريحة لا تُعتمد إلا إذا
 * أدخلها المستخدم مختلفة بين النواتج (قيمة واحدة متساوية لا معنى لها وتُهمل).
 */
export function resolveOutputAllocationWeights(
  outputs: Array<Omit<AllocationOutput, "productId">>,
): {
  mode: AllocationMode;
  weights: number[];
} {
  const allHaveExplicitValue = outputs.every(
    (o) => o.explicitValuePerBase !== null && o.explicitValuePerBase > 0,
  );
  const distinctExplicitValues = new Set(
    outputs.map((o) => round(o.explicitValuePerBase as number, 9)),
  );
  const useExplicitValue =
    allHaveExplicitValue && outputs.length > 1 && distinctExplicitValues.size > 1;
  const allHaveMass = outputs.every((o) => o.massKg != null && o.massKg > 0);

  // الوزن أولاً: هو ما يعكس استهلاك الحبوب الفعلي في كل ناتج.
  if (allHaveMass) {
    return { mode: "MASS", weights: outputs.map((o) => round(o.massKg as number, 6)) };
  }
  if (useExplicitValue) {
    return {
      mode: "VALUE",
      weights: outputs.map((o) => round(o.baseQty * (o.explicitValuePerBase as number), 6)),
    };
  }
  return { mode: "QUANTITY", weights: outputs.map((o) => round(o.baseQty, 6)) };
}

/** يقسم مبلغاً بالهللات على أوزان بطريقة الباقي الأكبر؛ المجموع يساوي المبلغ تماماً. */
export function splitByWeights(amount: number, weights: number[]): number[] {
  const cents = Math.round(amount * 100);
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (weights.length === 0) return [];
  if (!(total > 0)) {
    // أوزان صفرية: بالتساوي.
    return splitByWeights(
      amount,
      weights.map(() => 1),
    );
  }
  const raw = weights.map((w) => (cents * Math.max(0, w)) / total);
  const floors = raw.map((r) => Math.floor(r));
  let leftover = cents - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; leftover > 0 && k < order.length; k++, leftover--) floors[order[k].i] += 1;
  return floors.map((c) => c / 100);
}

export class CostAllocationError extends Error {}

/** يوزّع كل مجمّع تكلفة على النواتج المؤهلة له ويجمع أنصبة كل ناتج. */
export function allocateProductionCosts(
  outputs: AllocationOutput[],
  pools: CostPool[],
): AllocationResult {
  const perOutput = outputs.map(() => 0);
  const poolResults: PoolAllocation[] = [];
  if (outputs.length === 0) return { perOutput, pools: poolResults };

  for (const pool of pools) {
    const amount = round(pool.amount, 2);
    if (!(amount > 0)) continue;
    const targets = (pool.targetProductIds ?? []).filter(Boolean);
    const eligible = outputs
      .map((o, index) => ({ o, index }))
      .filter(({ o }) => targets.length === 0 || targets.includes(o.productId));
    if (eligible.length === 0) {
      throw new CostAllocationError(
        "مادة مخصّصة لناتج غير موجود في التشغيلة — أعد اختيار الناتج المخصّص أو اجعلها مشتركة",
      );
    }
    const { mode, weights } = resolveOutputAllocationWeights(eligible.map(({ o }) => o));
    const split = splitByWeights(amount, weights);
    const shares = outputs.map(() => 0);
    eligible.forEach(({ index }, k) => {
      shares[index] = split[k];
      perOutput[index] = round(perOutput[index] + split[k], 2);
    });
    poolResults.push({ poolId: pool.id, mode, shares });
  }
  return { perOutput, pools: poolResults };
}

/**
 * يخصم مبلغاً (فاقد غير طبيعي أو قيمة أكياس مستردة) من مجمّعات محددة ويعيد المجمّعات بعد الخصم.
 *
 * - بلا أوزان: الخصم بنسبة مبالغ المجمّعات.
 * - مع أوزان (مثلاً كجم كل حبوب): الشوالات المستردة تتبع عدد الأكياس المطحونة لا سعرها،
 *   فحبوب 2500 كجم تُخصم منها ضعف حبوب 1250 كجم ولو كانت أرخص. إن تجاوز نصيب مجمّع
 *   رصيده نعود للتوزيع بالمبالغ حتى لا تصبح تكلفة أي مادة سالبة.
 * يرفض الخصم إن تجاوز رصيد المجمّعات.
 */
export function deductFromPools(
  pools: CostPool[],
  eligibleIds: Set<string>,
  deduction: number,
  label: string,
  weightById?: Map<string, number> | null,
): CostPool[] {
  const amount = round(deduction, 2);
  if (!(amount > 0)) return pools;
  const eligible = pools.filter((p) => eligibleIds.has(p.id) && p.amount > 0);
  const available = round(
    eligible.reduce((s, p) => s + p.amount, 0),
    2,
  );
  if (amount > available + 0.005) {
    throw new CostAllocationError(
      `${label} (${amount}) أكبر من تكلفة المواد التي تُخصم منها (${available})`,
    );
  }
  const byAmount = () =>
    splitByWeights(
      amount,
      eligible.map((p) => p.amount),
    );
  let cuts = byAmount();
  if (weightById && eligible.length > 1) {
    const weights = eligible.map((p) => weightById.get(p.id) ?? 0);
    if (weights.every((w) => w > 0)) {
      const weighted = splitByWeights(amount, weights);
      if (weighted.every((cut, i) => cut <= eligible[i].amount + 0.005)) cuts = weighted;
    }
  }
  const cutById = new Map(eligible.map((p, i) => [p.id, cuts[i]]));
  return pools.map((p) =>
    cutById.has(p.id) ? { ...p, amount: round(p.amount - (cutById.get(p.id) ?? 0), 2) } : p,
  );
}
