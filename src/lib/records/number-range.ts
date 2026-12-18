import type { FilterValues, NumberRangeOperator } from "@/components/ui/table-toolbar";

/** فهرس رقمي مُطبَّع جاهز للمقارنة. */
export interface NumberRangeIndex {
  op: NumberRangeOperator;
  min: number | null;
  max: number | null;
}

function toNumber(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** يحوّل قيمة فلتر `number-range` إلى فهرس، أو null إن لم يكن مفعّلًا. */
export function parseNumberRange(value: FilterValues[string]): NumberRangeIndex | null {
  if (!value || typeof value !== "object") return null;
  const op = value.op ?? (value.from && value.to ? "between" : value.to ? "lt" : "gt");
  const min = toNumber(value.from);
  const max = toNumber(value.to);
  if (op === "gt" && min == null) return null;
  if (op === "lt" && max == null) return null;
  if (op === "between" && min == null && max == null) return null;
  return { op, min, max };
}

/** هل تحقق القيمة الفهرس؟ «بين» شاملة للحدّين ويقبل حدًا واحدًا. */
export function matchesNumberRange(amount: number, index: NumberRangeIndex | null): boolean {
  if (!index) return true;
  const n = Number(amount ?? 0);
  if (index.op === "gt") return index.min == null || n > index.min;
  if (index.op === "lt") return index.max == null || n < index.max;
  const lo = index.min ?? Number.NEGATIVE_INFINITY;
  const hi = index.max ?? Number.POSITIVE_INFINITY;
  return n >= Math.min(lo, hi) && n <= Math.max(lo, hi);
}

/** وصف قصير للفهرس لعرضه كشارة. */
export function describeNumberRange(index: NumberRangeIndex, isAr: boolean): string {
  const f = (n: number | null) => (n == null ? "…" : n.toLocaleString("en-US"));
  if (index.op === "gt") return `${isAr ? "أكبر من" : ">"} ${f(index.min)}`;
  if (index.op === "lt") return `${isAr ? "أصغر من" : "<"} ${f(index.max)}`;
  return `${isAr ? "بين" : "Between"} ${f(index.min)} – ${f(index.max)}`;
}
