/**
 * وحدات عرض رصيد الصنف (الوحدة الأساسية + وحدات التعبئة) بلا تكرار.
 *
 * جدول `product_uoms` يحوي سطر الوحدة الأساسية نفسها (معامل 1)، فإذا أُضيفت
 * الوحدة الأساسية يدويًا ثم أُلحقت بها وحدات الصنف ظهرت مكررة («قطمة قطمة»).
 * هذه الدالة تبني قائمة واحدة: الأساس أولًا ثم وحدات التعبئة تصاعديًا بالمعامل.
 */
import type { DecomposeUnit } from "@/lib/stock-decompose";

export interface StockDisplayUnit {
  /** "" للوحدة الأساسية، وإلا معرف الوحدة. */
  id: string;
  label: string;
  factor: number;
  isBase: boolean;
}

function norm(label: string) {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

export function buildStockDisplayUnits(
  uoms: DecomposeUnit[] | null | undefined,
  baseLabel: string,
  baseUnitId?: string | null,
): StockDisplayUnit[] {
  const base: StockDisplayUnit = { id: "", label: baseLabel.trim(), factor: 1, isBase: true };
  const seenIds = new Set<string>(baseUnitId ? [baseUnitId] : []);
  const seenLabels = new Set<string>(base.label ? [norm(base.label)] : []);
  const extra: StockDisplayUnit[] = [];

  for (const u of uoms ?? []) {
    const factor = Number(u.factor_to_base);
    const label = (u.label ?? "").trim();
    if (!u.unit_id || !label || !Number.isFinite(factor) || factor <= 0) continue;
    if (seenIds.has(u.unit_id)) continue;
    // سطر الوحدة الأساسية في product_uoms (معامل 1) — الأساس معروض بالفعل.
    if (factor === 1) {
      if (!base.label) base.label = label;
      seenIds.add(u.unit_id);
      continue;
    }
    const key = norm(label);
    if (seenLabels.has(key)) continue;
    seenIds.add(u.unit_id);
    seenLabels.add(key);
    extra.push({ id: u.unit_id, label, factor, isBase: false });
  }

  extra.sort((a, b) => a.factor - b.factor);
  return [base, ...extra];
}
