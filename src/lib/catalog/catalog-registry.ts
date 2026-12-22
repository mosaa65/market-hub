/**
 * سجل أبعاد الفهرس — مصدر واحد لكل ما تحتاجه شاشة «التصنيفات والمجموعات»
 * ونماذجها: تعريف كل بُعد (الجدول، الأعمدة، الشكل)، جلب السجلات، حساب
 * الاستخدام في الأصناف، وبناء شجرة المجموعات والتصنيفات.
 *
 * بنية المجموعات: جدول `categories` شجري عبر `parent_id`؛ العقدة الجذرية
 * «مجموعة رئيسية» وأبناؤها «تصنيفات» (حتى ثلاثة مستويات كما يعرضها نموذج الصنف).
 * حذف عقدة في القاعدة يجعل أبناءها وأصنافها بلا أب (`ON DELETE SET NULL`)،
 * لذلك تعرض الشاشة الأثر قبل الحذف.
 */

import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { COUNTRIES } from "@/lib/country-data";
import type { CatalogModulesConfig } from "@/lib/catalog-modules";

export type CatalogTab = "categories" | "brands" | "origins" | "qualities" | "makes" | "models";

export const CATALOG_TABS: CatalogTab[] = [
  "categories",
  "brands",
  "origins",
  "qualities",
  "makes",
  "models",
];

/** أقصى عمق للشجرة: مجموعة ← تصنيف ← تصنيف فرعي. */
export const MAX_CATEGORY_DEPTH = 2;

export interface CatalogItem {
  id: string;
  name: string;
  name_ar: string | null;
  code?: string | null;
  sort_order?: number | null;
  parent_id?: string | null;
  make_id?: string | null;
  created_at?: string | null;
}

export interface DimensionMeta {
  table: string;
  columns: string;
  labelAr: string;
  labelEn: string;
  singularAr: string;
  singularEn: string;
  hintAr: string;
  hintEn: string;
  /** أصناف Tailwind لدائرة الأيقونة. */
  tone: string;
  /** أصناف Tailwind للشارة. */
  chip: string;
  /** مفتاح التفعيل في إعداد النشاط؛ `null` = أساسي دائمًا. */
  configKey: keyof CatalogModulesConfig | null;
  hasCreatedAt: boolean;
}

export const DIMENSION_META: Record<CatalogTab, DimensionMeta> = {
  categories: {
    table: "categories",
    columns: "id, name, name_ar, parent_id, created_at",
    labelAr: "المجموعات والتصنيفات",
    labelEn: "Groups & categories",
    singularAr: "تصنيف",
    singularEn: "category",
    hintAr: "شجرة تنظّم الأصناف: مجموعة رئيسية وتحتها تصنيفاتها",
    hintEn: "A tree that organises items: groups and their categories",
    tone: "bg-primary/10 text-primary",
    chip: "border-primary/25 bg-primary/[0.07] text-primary",
    configKey: null,
    hasCreatedAt: true,
  },
  brands: {
    table: "brands",
    columns: "id, name, name_ar, created_at",
    labelAr: "العلامات التجارية",
    labelEn: "Brands",
    singularAr: "علامة تجارية",
    singularEn: "brand",
    hintAr: "الشركة أو العلامة المصنّعة للصنف",
    hintEn: "The maker or brand of an item",
    tone: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    chip: "border-sky-500/25 bg-sky-500/[0.07] text-sky-700 dark:text-sky-300",
    configKey: "enableBrands",
    hasCreatedAt: true,
  },
  origins: {
    table: "countries_of_origin",
    columns: "id, name, name_ar, code",
    labelAr: "بلدان المنشأ",
    labelEn: "Countries of origin",
    singularAr: "بلد منشأ",
    singularEn: "origin",
    hintAr: "بلد صنع الصنف أو مصدره",
    hintEn: "Where an item is made or sourced",
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    chip: "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-700 dark:text-emerald-300",
    configKey: "enableOrigins",
    hasCreatedAt: false,
  },
  qualities: {
    table: "quality_grades",
    columns: "id, name, name_ar, code, sort_order",
    labelAr: "درجات الجودة",
    labelEn: "Quality grades",
    singularAr: "درجة جودة",
    singularEn: "quality grade",
    hintAr: "سلّم مرتب لدرجات جودة الأصناف",
    hintEn: "An ordered ladder of quality levels",
    tone: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    chip: "border-amber-500/25 bg-amber-500/[0.07] text-amber-700 dark:text-amber-300",
    configKey: "enableQualityGrades",
    hasCreatedAt: false,
  },
  makes: {
    table: "vehicle_makes",
    columns: "id, name, name_ar",
    labelAr: "ماركات المركبات",
    labelEn: "Vehicle makes",
    singularAr: "ماركة",
    singularEn: "make",
    hintAr: "الشركات المصنعة للمركبات لربط قطع الغيار",
    hintEn: "Vehicle manufacturers for spare-part fitment",
    tone: "bg-violet-500/10 text-violet-600 dark:text-violet-300",
    chip: "border-violet-500/25 bg-violet-500/[0.07] text-violet-700 dark:text-violet-300",
    configKey: "enableMakesAndModels",
    hasCreatedAt: false,
  },
  models: {
    table: "vehicle_models",
    columns: "id, name, name_ar, make_id",
    labelAr: "موديلات المركبات",
    labelEn: "Vehicle models",
    singularAr: "موديل",
    singularEn: "model",
    hintAr: "طرازات كل ماركة؛ تُربط بها توافقية الأصناف",
    hintEn: "Models of each make, used for item fitment",
    tone: "bg-rose-500/10 text-rose-600 dark:text-rose-300",
    chip: "border-rose-500/25 bg-rose-500/[0.07] text-rose-700 dark:text-rose-300",
    configKey: "enableMakesAndModels",
    hasCreatedAt: false,
  },
};

export const catalogQueryKey = (tab: CatalogTab) => ["catalog", tab] as const;
export const CATALOG_USAGE_QUERY_KEY = ["catalog", "usage"] as const;

/* ── النصوص ─────────────────────────────────────────────────────────── */

export function normalizeCatalogText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\s._\-·/]+/g, "")
    .trim();
}

export function itemLabel(item: Pick<CatalogItem, "name" | "name_ar">, ar = true): string {
  return ar ? item.name_ar || item.name || "—" : item.name || item.name_ar || "—";
}

/** الاسم الثاني فقط إن اختلف عن الأول. */
export function itemSecondaryLabel(
  item: Pick<CatalogItem, "name" | "name_ar">,
  ar = true,
): string | null {
  const first = itemLabel(item, ar);
  const second = ar ? item.name : item.name_ar;
  if (!second || normalizeCatalogText(second) === normalizeCatalogText(first)) return null;
  return second;
}

export function countryOf(code?: string | null) {
  if (!code) return undefined;
  const c = code.trim().toUpperCase();
  return COUNTRIES.find((country) => country.code === c);
}

/* ── الجلب ──────────────────────────────────────────────────────────── */

const PAGE = 1000;

async function fetchAllRows<T>(table: string, columns: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 100_000; from += PAGE) {
    const { data, error } = await (supabase as any)
      .from(table)
      .select(columns)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function fetchCatalogDimension(tab: CatalogTab): Promise<CatalogItem[]> {
  const meta = DIMENSION_META[tab];
  return fetchAllRows<CatalogItem>(meta.table, meta.columns);
}

export interface CatalogUsage {
  totalProducts: number;
  uncategorized: number;
  /** عدد الأصناف المرتبطة مباشرة بكل سجل، مفهرسًا بالبعد ثم المعرّف. */
  byTab: Record<CatalogTab, Record<string, number>>;
}

/**
 * يحسب استخدام كل سجل في الأصناف. للموديلات: عدد الأصناف المتوافقة معها؛
 * وللماركات يُحسب من موديلاتها في الشاشة.
 */
export async function fetchCatalogUsage(): Promise<CatalogUsage> {
  const byTab: CatalogUsage["byTab"] = {
    categories: {},
    brands: {},
    origins: {},
    qualities: {},
    makes: {},
    models: {},
  };
  const bump = (tab: CatalogTab, id?: string | null) => {
    if (!id) return;
    byTab[tab][id] = (byTab[tab][id] ?? 0) + 1;
  };

  const products = await fetchAllRows<{
    category_id: string | null;
    brand_id: string | null;
    origin_id: string | null;
    quality_grade_id: string | null;
  }>("products", "category_id, brand_id, origin_id, quality_grade_id");

  let uncategorized = 0;
  for (const p of products) {
    if (!p.category_id) uncategorized += 1;
    bump("categories", p.category_id);
    bump("brands", p.brand_id);
    bump("origins", p.origin_id);
    bump("qualities", p.quality_grade_id);
  }

  try {
    const compat = await fetchAllRows<{ vehicle_model_id: string }>(
      "product_compatibilities",
      "vehicle_model_id",
    );
    for (const row of compat) bump("models", row.vehicle_model_id);
  } catch {
    // التوافقية اختيارية؛ غيابها لا يمنع عرض الفهرس.
  }

  return { totalProducts: products.length, uncategorized, byTab };
}

export function invalidateCatalogQueries(qc: QueryClient, tab?: CatalogTab) {
  if (tab) qc.invalidateQueries({ queryKey: catalogQueryKey(tab) });
  else qc.invalidateQueries({ queryKey: ["catalog"] });
  qc.invalidateQueries({ queryKey: CATALOG_USAGE_QUERY_KEY });
  qc.invalidateQueries({ queryKey: ["catalog-metrics-overview"] });
  qc.invalidateQueries({ queryKey: ["products-meta"] });
  qc.invalidateQueries({ queryKey: ["products"] });
  qc.invalidateQueries({ queryKey: ["pos-live-meta"] });
  qc.invalidateQueries({ queryKey: ["vehicle-makes-filter"] });
}

/* ── شجرة المجموعات ─────────────────────────────────────────────────── */

export interface CategoryNode extends CatalogItem {
  depth: number;
  /** سلسلة الأسلاف من الجذر حتى الأب المباشر. */
  ancestors: CatalogItem[];
  rootId: string;
  childIds: string[];
  descendantIds: string[];
  /** ارتفاع الفرع تحت العقدة (0 لعقدة بلا أبناء). */
  height: number;
  /** ترتيبها في العرض الشجري. */
  order: number;
  directItems: number;
  totalItems: number;
}

export function buildCategoryTree(
  rows: CatalogItem[],
  usage: Record<string, number>,
  ar = true,
): Map<string, CategoryNode> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const children = new Map<string | null, CatalogItem[]>();
  for (const r of rows) {
    // أب مفقود أو حلقة ذاتية ⇒ نعامل العقدة كجذر حتى لا تختفي.
    const parent =
      r.parent_id && byId.has(r.parent_id) && r.parent_id !== r.id ? r.parent_id : null;
    const list = children.get(parent) ?? [];
    list.push(r);
    children.set(parent, list);
  }
  const collator = new Intl.Collator(ar ? "ar" : "en");
  for (const list of children.values())
    list.sort((a, b) => collator.compare(itemLabel(a, ar), itemLabel(b, ar)));

  const nodes = new Map<string, CategoryNode>();
  let order = 0;
  const visit = (item: CatalogItem, ancestors: CatalogItem[], rootId: string): CategoryNode => {
    const node: CategoryNode = {
      ...item,
      depth: ancestors.length,
      ancestors,
      rootId,
      childIds: [],
      descendantIds: [],
      height: 0,
      order: order++,
      directItems: usage[item.id] ?? 0,
      totalItems: usage[item.id] ?? 0,
    };
    nodes.set(item.id, node);
    for (const child of children.get(item.id) ?? []) {
      if (nodes.has(child.id) || ancestors.some((a) => a.id === child.id)) continue; // حماية من الحلقات
      const c = visit(child, [...ancestors, item], rootId);
      node.childIds.push(c.id);
      node.descendantIds.push(c.id, ...c.descendantIds);
      node.height = Math.max(node.height, c.height + 1);
      node.totalItems += c.totalItems;
    }
    return node;
  };
  for (const root of children.get(null) ?? []) visit(root, [], root.id);
  // عقد داخل حلقة بلا جذر: تُعرض كجذور.
  for (const r of rows) if (!nodes.has(r.id)) visit(r, [], r.id);
  return nodes;
}

export function categoryPath(node: CategoryNode, ar = true): string {
  return [...node.ancestors, node].map((n) => itemLabel(n, ar)).join(" › ");
}

/* ── الأخطاء ────────────────────────────────────────────────────────── */

export function explainCatalogError(error: unknown, ar = true): string {
  const e = error as { code?: string; message?: string; details?: string } | null;
  const message = `${e?.message ?? ""} ${e?.details ?? ""}`;
  if (e?.code === "23505" || /duplicate key|unique/i.test(message)) {
    if (/code/i.test(message))
      return ar ? "هذا الرمز مستخدم لسجل آخر. اختر رمزًا مختلفًا." : "This code is already used.";
    return ar
      ? "يوجد سجل بالاسم نفسه. استخدم الموجود أو غيّر الاسم."
      : "A record with this name exists.";
  }
  if (e?.code === "23503" || /foreign key/i.test(message))
    return ar
      ? "السجل مرتبط ببيانات أخرى ولا يمكن حذفه الآن."
      : "This record is linked to other data and cannot be removed.";
  if (e?.code === "42501" || /permission|row-level security/i.test(message))
    return ar ? "لا تملك صلاحية تعديل الفهرس." : "You don't have permission to edit the catalogue.";
  return e?.message || (ar ? "تعذّر تنفيذ العملية" : "The operation failed");
}
