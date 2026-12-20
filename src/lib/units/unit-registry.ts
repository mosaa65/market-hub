/**
 * سجل وحدات القياس — منطق واحد تستخدمه شاشة «وحدات القياس» ونموذج الوحدة
 * ونموذج الصنف، حتى لا يختلف تعريف «الوحدة المرجعية» أو «الوحدة المبنية» بين شاشة وأخرى.
 *
 * المفاهيم:
 *  • النوع (dimension): عدد، وزن، حجم، طول، مساحة، زمن، تعبئة، مخصصة.
 *  • الوحدة المرجعية: الوحدة صاحبة المعامل 1 في نوعها (جرام، مليلتر، مليمتر،
 *    متر مربع، ثانية، قطعة). كل تحويل في النوع يمر عبرها، ويضعها النظام.
 *  • وحدة قياسية نظامية: وحدة من كتالوج النظام لها معامل ثابت إلى المرجع (كيلوجرام = 1000 جرام).
 *  • وحدة مبنية على مرجع: ينشئها المستخدم بمعامل ثابت (شوال 50 كجم = 50000 جرام).
 *  • وحدة تعبئة / مخصصة: بلا معامل عام؛ محتواها يُحدَّد داخل كل صنف (كرتون = 24 حبة لهذا الصنف).
 *  • وحدة الأساس: تُختار داخل كل صنف من الوحدات الصالحة للأساس، وبها يُحفظ مخزونه وتكلفته.
 */

import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { productKeys } from "@/lib/query-keys";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  UNIT_DIMENSION_META,
  UNIT_DIMENSION_ORDER,
  type UnitDimensionCode,
} from "@/components/products/unit-dimensions";
import type { Tone } from "@/design/styles";

export interface UnitRecord {
  id: string;
  name: string;
  name_ar: string | null;
  short_name: string | null;
  dimension_code: string | null;
  factor_to_reference: number | null;
  is_base_eligible?: boolean | null;
  is_active?: boolean | null;
  is_system?: boolean | null;
  sort_order?: number | null;
  created_at?: string | null;
}

export type UnitRole = "reference" | "standard" | "derived" | "packaging" | "custom";

export const UNIT_ROLE_ORDER: UnitRole[] = [
  "reference",
  "standard",
  "derived",
  "packaging",
  "custom",
];

export const UNIT_ROLE_META: Record<
  UnitRole,
  { labelAr: string; labelEn: string; hintAr: string; hintEn: string; tone: Tone }
> = {
  reference: {
    labelAr: "وحدة مرجعية",
    labelEn: "Reference unit",
    hintAr: "معاملها 1 في نوعها، وكل التحويلات تمر عبرها",
    hintEn: "Factor 1 in its type; every conversion goes through it",
    tone: "primary",
  },
  standard: {
    labelAr: "قياسية نظامية",
    labelEn: "System standard",
    hintAr: "من كتالوج النظام بمعامل ثابت إلى المرجع",
    hintEn: "System catalogue unit with a fixed factor",
    tone: "info",
  },
  derived: {
    labelAr: "مبنية على مرجع",
    labelEn: "Built on reference",
    hintAr: "أنشأتها بمعامل ثابت إلى الوحدة المرجعية",
    hintEn: "Created by you with a fixed factor to the reference",
    tone: "success",
  },
  packaging: {
    labelAr: "وحدة تعبئة",
    labelEn: "Packaging",
    hintAr: "محتواها يُحدَّد داخل كل صنف",
    hintEn: "Content is defined per item",
    tone: "warning",
  },
  custom: {
    labelAr: "وحدة مخصصة",
    labelEn: "Custom",
    hintAr: "تحويلها خاص بكل صنف",
    hintEn: "Conversion is defined per item",
    tone: "neutral",
  },
};

export const STANDARD_DIMENSIONS = UNIT_DIMENSION_ORDER.filter(
  (code) => UNIT_DIMENSION_META[code].standard,
);

export const UNITS_QUERY_KEY = ["units", "registry"] as const;
export const UNIT_USAGE_QUERY_KEY = ["units", "usage"] as const;

export const isUnitActive = (unit: Pick<UnitRecord, "is_active">) => unit.is_active !== false;

export function dimensionOf(unit: Pick<UnitRecord, "dimension_code">): UnitDimensionCode {
  const code = unit.dimension_code as UnitDimensionCode;
  return UNIT_DIMENSION_META[code] ? code : "CUSTOM";
}

export function isStandardDimension(code: string | null | undefined): boolean {
  return Boolean(UNIT_DIMENSION_META[code as UnitDimensionCode]?.standard);
}

const factorOf = (unit: Pick<UnitRecord, "factor_to_reference">) => {
  const value = Number(unit.factor_to_reference);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** يحوّل معاملاً إلى رقم مقروء بلا أصفار زائدة (12.000000 ← 12). */
export function cleanFactor(value: number): number {
  return Number(value.toPrecision(12));
}

export function unitRole(unit: UnitRecord): UnitRole {
  const dimension = dimensionOf(unit);
  if (dimension === "PACKAGING") return "packaging";
  if (!UNIT_DIMENSION_META[dimension].standard) return "custom";
  const factor = factorOf(unit);
  if (factor == null) return "custom";
  // قاعدة قديمة بلا عمود is_system: المعامل 1 هو المرجع.
  if (factor === 1 && unit.is_system !== false) return "reference";
  return unit.is_system ? "standard" : "derived";
}

export function unitLabel(
  unit: Pick<UnitRecord, "name" | "name_ar"> | null | undefined,
  ar = true,
) {
  if (!unit) return "";
  return ar ? unit.name_ar || unit.name : unit.name || unit.name_ar || "";
}

export function unitSecondaryLabel(unit: Pick<UnitRecord, "name" | "name_ar">, ar = true) {
  const primary = unitLabel(unit, ar);
  const secondary = ar ? unit.name : unit.name_ar;
  return secondary && secondary !== primary ? secondary : null;
}

/** المرجع في النوع: المعامل 1 (النظامي أولاً)، وإلا أصغر وحدة لها معامل. */
export function referenceUnitOf(
  dimension: string | null | undefined,
  units: UnitRecord[],
): UnitRecord | undefined {
  const peers = units.filter((u) => u.dimension_code === dimension && factorOf(u) != null);
  return (
    peers.find((u) => factorOf(u) === 1 && u.is_system) ??
    peers.find((u) => factorOf(u) === 1) ??
    [...peers].sort((a, b) => (factorOf(a) ?? 0) - (factorOf(b) ?? 0))[0]
  );
}

/** «1 كيلوجرام = 1000 جرام» بالنسبة للمرجع، أو null للعبوات والمخصصة. */
export function describeUnitAgainstReference(
  unit: UnitRecord,
  units: UnitRecord[],
  ar = true,
): string | null {
  const factor = factorOf(unit);
  if (factor == null || !isStandardDimension(unit.dimension_code)) return null;
  const reference = referenceUnitOf(unit.dimension_code, units);
  if (!reference || reference.id === unit.id) {
    return ar ? "المرجع: معامل 1" : "Reference: factor 1";
  }
  const ratio = cleanFactor(factor / (factorOf(reference) ?? 1));
  return `${toSystemDigits("1")} ${unitLabel(unit, ar)} = ${toSystemDigits(String(ratio))} ${unitLabel(reference, ar)}`;
}

export function compareUnits(a: UnitRecord, b: UnitRecord): number {
  const dimA = UNIT_DIMENSION_ORDER.indexOf(dimensionOf(a));
  const dimB = UNIT_DIMENSION_ORDER.indexOf(dimensionOf(b));
  if (dimA !== dimB) return dimA - dimB;
  const sortA = Number(a.sort_order ?? 0);
  const sortB = Number(b.sort_order ?? 0);
  if (sortA !== sortB) return sortA - sortB;
  const fa = factorOf(a) ?? Number.MAX_SAFE_INTEGER;
  const fb = factorOf(b) ?? Number.MAX_SAFE_INTEGER;
  if (fa !== fb) return fa - fb;
  return unitLabel(a).localeCompare(unitLabel(b), "ar");
}

/** توحيد الكتابة العربية واللاتينية لكشف التكرار: «كيلو جرام» = «كيلوجرام». */
export function normalizeUnitText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\s._\-·]+/g, "")
    .trim();
}

export interface UnitDraft {
  id?: string | null;
  name_ar: string;
  name?: string | null;
  short_name: string;
  dimension_code: string;
  factor_to_reference: number | null;
}

export interface UnitConflicts {
  /** وحدة بالاسم نفسه (عربي أو لاتيني) في أي نوع. */
  sameName?: UnitRecord;
  /** وحدة بالرمز نفسه في النوع نفسه. */
  sameShort?: UnitRecord;
  /** وحدة تساوي هذه تمامًا (النوع والمعامل نفسه). */
  equivalent?: UnitRecord;
}

export function findUnitConflicts(draft: UnitDraft, units: UnitRecord[]): UnitConflicts {
  const others = units.filter((u) => u.id !== draft.id);
  const names = [draft.name_ar, draft.name].map(normalizeUnitText).filter(Boolean);
  const short = normalizeUnitText(draft.short_name);
  const sameName = others.find((u) =>
    [u.name_ar, u.name].map(normalizeUnitText).some((n) => n && names.includes(n)),
  );
  const sameShort = short
    ? others.find(
        (u) =>
          u.dimension_code === draft.dimension_code && normalizeUnitText(u.short_name) === short,
      )
    : undefined;
  const factor = draft.factor_to_reference;
  const equivalent =
    factor != null && factor > 0 && isStandardDimension(draft.dimension_code)
      ? others.find(
          (u) =>
            u.dimension_code === draft.dimension_code &&
            factorOf(u) != null &&
            Math.abs((factorOf(u) ?? 0) - factor) <= Math.max(1e-9, factor * 1e-9),
        )
      : undefined;
  return { sameName, sameShort, equivalent };
}

/** الوحدات التي تبدو مكررة في السجل الحالي (لشارة «مكررة محتملة» وفلترتها). */
export function findDuplicateUnitIds(units: UnitRecord[]): Map<string, UnitRecord> {
  const result = new Map<string, UnitRecord>();
  for (const unit of units) {
    const conflicts = findUnitConflicts(
      {
        id: unit.id,
        name_ar: unit.name_ar || unit.name,
        name: unit.name,
        short_name: unit.short_name ?? "",
        dimension_code: dimensionOf(unit),
        factor_to_reference: factorOf(unit),
      },
      units,
    );
    const twin = conflicts.sameName ?? conflicts.equivalent ?? conflicts.sameShort;
    if (twin) result.set(unit.id, twin);
  }
  return result;
}

const REGISTRY_COLUMNS =
  "id, name, name_ar, short_name, dimension_code, factor_to_reference, is_base_eligible, is_active, is_system, sort_order, created_at";
const LEGACY_COLUMNS = "id, name, name_ar, short_name, dimension_code, factor_to_reference";

/** كل الوحدات (المفعّلة وغير المفعّلة)، مع توافق قواعد لم تطبّق ترحيل التفعيل بعد. */
export async function fetchUnitsRegistry(): Promise<UnitRecord[]> {
  const db = supabase as any;
  let { data, error } = await db.from("units").select(REGISTRY_COLUMNS);
  if (error && /42703|column/i.test(String(error.code ?? error.message))) {
    ({ data, error } = await db.from("units").select(LEGACY_COLUMNS));
  }
  if (error) throw error;
  return ((data ?? []) as UnitRecord[]).sort(compareUnits);
}

/** عدد الأصناف التي تستخدم كل وحدة. يعيد خريطة فارغة إن لم يُطبَّق الترحيل. */
export async function fetchUnitUsage(): Promise<Record<string, number>> {
  const { data, error } = await (supabase as any)
    .from("unit_usage_summary")
    .select("unit_id, product_count");
  if (error) return {};
  const usage: Record<string, number> = {};
  for (const row of (data ?? []) as { unit_id: string; product_count: number | null }[]) {
    usage[row.unit_id] = Number(row.product_count ?? 0);
  }
  return usage;
}

/**
 * قائمة وحدات قوائم الاختيار: المفعّلة فقط، مع إبقاء أي وحدة مطلوبة لعرض قيمة
 * محفوظة (مثل وحدة صنف قديم) حتى لا يظهر الحقل فارغًا.
 */
export function selectableUnits<T extends Pick<UnitRecord, "id" | "is_active">>(
  units: T[],
  keepIds: (string | null | undefined)[] = [],
): T[] {
  const keep = new Set(keepIds.filter(Boolean) as string[]);
  return units.filter((u) => u.is_active !== false || keep.has(u.id));
}

/** رسالة مفهومة لأخطاء حراسة الوحدات في القاعدة. */
export function explainUnitError(error: unknown, ar = true): string {
  const e = error as { code?: string; message?: string } | null;
  const message = String(e?.message ?? "");
  const used = message.match(/used by (\d+)/);
  if (/UNIT_IN_USE/.test(message)) {
    return ar
      ? used
        ? `الوحدة مستخدمة في ${toSystemDigits(used[1])} صنف، لذلك لا يمكن إلغاء تفعيلها. أزلها من الأصناف أولاً.`
        : "الوحدة مستخدمة في أصناف أو مستندات، لذلك لا يمكن حذفها."
      : "This unit is in use and cannot be removed or deactivated.";
  }
  if (/UNIT_SYSTEM_LOCKED/.test(message)) {
    return ar
      ? "وحدة نظامية: لا تُحذف ولا يتغير نوعها أو تحويلها. يمكنك إلغاء تفعيلها أو تعديل اسمها ورمزها."
      : "System unit: it cannot be deleted and its type/conversion are fixed.";
  }
  if (e?.code === "23505" || /duplicate|unique/i.test(message)) {
    return ar ? "يوجد وحدة بالاسم نفسه مسبقًا." : "A unit with the same name already exists.";
  }
  if (e?.code === "42501" || /permission|row-level security/i.test(message)) {
    return ar ? "لا تملك صلاحية تعديل وحدات القياس." : "You are not allowed to change units.";
  }
  return ar ? "تعذّر الحفظ. تحقق من الاتصال ثم أعد المحاولة." : "Could not save. Please retry.";
}

const OPTIONAL_COLUMNS = ["is_active", "is_system", "sort_order", "is_base_eligible"] as const;

/** يكتب صف وحدة، ويعيد المحاولة دون الأعمدة الجديدة إن لم يُطبَّق الترحيل بعد. */
export async function writeUnit(
  row: Record<string, unknown>,
  id?: string | null,
): Promise<UnitRecord> {
  const db = supabase as any;
  const run = (payload: Record<string, unknown>) => {
    const table = db.from("units");
    return (id ? table.update(payload).eq("id", id) : table.insert(payload)).select("*").single();
  };
  let payload = { ...row };
  let { data, error } = await run(payload);
  if (error && /42703|column/i.test(String(error.code ?? error.message))) {
    payload = Object.fromEntries(
      Object.entries(payload).filter(
        ([key]) => !(OPTIONAL_COLUMNS as readonly string[]).includes(key),
      ),
    );
    ({ data, error } = await run(payload));
  }
  if (error) throw error;
  return data as UnitRecord;
}

/** تفعيل أو إلغاء تفعيل مجموعة وحدات دفعة واحدة. */
export async function setUnitsActive(ids: string[], active: boolean): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await (supabase as any)
    .from("units")
    .update({ is_active: active })
    .in("id", ids);
  if (error) throw error;
}

/** يحدّث كل القوائم التي تعرض الوحدات بعد أي تغيير. */
export function invalidateUnitQueries(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: UNITS_QUERY_KEY });
  void qc.invalidateQueries({ queryKey: UNIT_USAGE_QUERY_KEY });
  void qc.invalidateQueries({ queryKey: productKeys.meta() });
  void qc.invalidateQueries({ queryKey: ["product-form", "reference-data"] });
  void qc.invalidateQueries({ queryKey: ["pos-live-meta"] });
  void qc.invalidateQueries({ queryKey: ["catalog-metrics-overview"] });
  void qc.invalidateQueries({ queryKey: ["products-meta"] });
}
