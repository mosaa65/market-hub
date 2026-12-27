/**
 * عرض الوحدة التي تمت بها حركة المخزون (كرتون، علبة، لتر…).
 *
 * `stock_movements.quantity` بوحدة الأساس دائمًا؛ الأعمدة `uom_id` و`entered_quantity`
 * و`uom_conversion_factor` لقطة وصفية لوحدة سطر المستند (ترحيل 20261231000002).
 */

export interface MovementUnitSource {
  quantity: number | string | null;
  entered_quantity?: number | string | null;
  uom_conversion_factor?: number | string | null;
  uom?: { name?: string | null; name_ar?: string | null; short_name?: string | null } | null;
}

export interface MovementUnitInfo {
  /** الكمية بوحدة الحركة (موجبة). */
  enteredQuantity: number;
  /** اسم وحدة الحركة. */
  unitName: string;
  /** معامل التحويل إلى وحدة الأساس. */
  factor: number;
}

function round(value: number, digits = 3) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

/** وحدة الحركة إن سُجّلت، وإلا null (حركة بوحدة الأساس أو سابقة للترحيل). */
export function movementUnitInfo(
  source: MovementUnitSource,
  isRtl: boolean,
): MovementUnitInfo | null {
  const entered = Number(source.entered_quantity);
  const factor = Number(source.uom_conversion_factor);
  if (!Number.isFinite(entered) || entered <= 0 || !Number.isFinite(factor) || factor <= 0) {
    return null;
  }
  const uom = source.uom;
  const unitName =
    (isRtl ? uom?.name_ar || uom?.name : uom?.name || uom?.name_ar) || uom?.short_name || "";
  if (!unitName) return null;
  return { enteredQuantity: round(entered, 6), unitName, factor: round(factor, 12) };
}

/** نص مختصر: «2 كرتون» ، ومع معامل ≠ 1: «2 كرتون × 12». */
export function formatMovementUnit(info: MovementUnitInfo | null): string | null {
  if (!info) return null;
  const qty = info.enteredQuantity.toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
  if (info.factor === 1) return `${qty} ${info.unitName}`;
  const factor = info.factor.toLocaleString("en-US", {
    maximumFractionDigits: 12,
  });
  return `${qty} ${info.unitName} × ${factor}`;
}

/** خطأ PostgREST/Postgres لعمود أو علاقة غير موجودة بعد (قبل تطبيق الترحيل). */
export function isMissingMovementUnitSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; details?: string; hint?: string };
  if (e.code === "42703" || e.code === "PGRST200" || e.code === "PGRST204") return true;
  const text = `${e.message ?? ""} ${e.details ?? ""} ${e.hint ?? ""}`;
  return /uom_id|entered_quantity|uom_conversion_factor|stock_movements_uom_id_fkey/i.test(text);
}

export const MOVEMENT_UNIT_SELECT =
  "uom_id,entered_quantity,uom_conversion_factor,uom:units!stock_movements_uom_id_fkey(name,name_ar,short_name)";

export interface MovementUnitDisplay {
  /** اسم الوحدة التي تمت بها الحركة (أو وحدة الأساس عند غياب اللقطة). */
  unitName: string;
  /** الكمية بوحدة الحركة (بالإشارة) عند وجود لقطة بمعامل ≠ 1، وإلا null. */
  enteredQuantity: number | null;
  /** المعامل إلى وحدة الأساس عند وجود لقطة بمعامل ≠ 1، وإلا null. */
  factor: number | null;
  /** true عندما تأتي الوحدة من لقطة المستند، false عندما تكون وحدة الأساس. */
  fromSnapshot: boolean;
}

/**
 * وحدة الحركة لعمود «الوحدة»: لقطة المستند إن وُجدت، وإلا وحدة الأساس للصنف
 * (كل الحركات القديمة أو اليدوية مسجلة بوحدة الأساس).
 */
export function resolveMovementUnit(
  source: MovementUnitSource,
  isRtl: boolean,
  baseUnit?: { name?: string | null; name_ar?: string | null; short_name?: string | null } | null,
): MovementUnitDisplay | null {
  const info = movementUnitInfo(source, isRtl);
  if (info) {
    const sign = Number(source.quantity) < 0 ? -1 : 1;
    const packed = info.factor !== 1;
    return {
      unitName: info.unitName,
      enteredQuantity: packed ? sign * info.enteredQuantity : null,
      factor: packed ? info.factor : null,
      fromSnapshot: true,
    };
  }
  const baseName =
    (isRtl ? baseUnit?.name_ar || baseUnit?.name : baseUnit?.name || baseUnit?.name_ar) ||
    baseUnit?.short_name ||
    "";
  if (!baseName) return null;
  return { unitName: baseName, enteredQuantity: null, factor: null, fromSnapshot: false };
}
