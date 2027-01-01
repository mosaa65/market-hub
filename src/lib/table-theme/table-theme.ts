/**
 * مظهر الجداول الموحّد (Table Themes).
 *
 * يتحكم في شكل طريقة عرض «الجدول» في حاوية السجلات الموحدة (`DataTable` /
 * `RecordsView`) عبر النظام كله: ترويسة الجدول، تلوين الصفوف بالتناوب، الخطوط،
 * الكثافة، وتمييز الصف والعمود.
 *
 * التصميم:
 *  - الخيارات تُكتب كسمات `data-tbl-*` على عنصر الجذر `<html>`؛ ملف الأنماط يحوّلها
 *    إلى متغيرات CSS تقرؤها كل الجداول. لا إعادة رسم React لأي جدول عند التغيير.
 *  - أي حاوية (مثل المعاينات في الإعدادات) تستطيع حمل نفس السمات لتعرض مظهراً
 *    مختلفاً محلياً، لأن المتغيرات تُورث من أقرب سلف.
 *  - الألوان مزيج مدروس (`color-mix`) من لون النظام أو لون مختار مع سطح الجدول،
 *    بنسب منخفضة لا تمس وضوح النص في الوضعين الفاتح والداكن.
 */

export type TableHeaderStyle = "soft" | "tinted" | "solid" | "ink" | "minimal";
export type TableHeaderWeight = "regular" | "bold" | "heavy";
export type TableRowStyle = "plain" | "striped" | "tinted";
export type TableHoverStyle = "subtle" | "tinted";
export type TableLines = "rows" | "grid" | "none";
export type TableDensity = "compact" | "comfortable" | "spacious";
export type TableTint =
  "system" | "slate" | "emerald" | "teal" | "sky" | "indigo" | "violet" | "amber" | "rose";

export interface TableThemeOptions {
  header: TableHeaderStyle;
  headerWeight: TableHeaderWeight;
  tint: TableTint;
  rows: TableRowStyle;
  hover: TableHoverStyle;
  /** شريط لوني على حافة بداية الصف عند المرور. */
  hoverBar: boolean;
  lines: TableLines;
  density: TableDensity;
  /** تظليل خفيف لعمود الفرز النشط. */
  sortedColumn: boolean;
}

export interface TableThemePreferences extends TableThemeOptions {
  version: 1;
  updatedAt: number;
}

export type TableThemePresetId = "vortex" | "classic" | "ledger" | "brand" | "fresh" | "minimal";

export interface TableThemePreset {
  id: TableThemePresetId;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  options: TableThemeOptions;
}

export const TABLE_THEME_PRESETS: readonly TableThemePreset[] = [
  {
    id: "vortex",
    nameAr: "فورتكس الأنيق",
    nameEn: "Vortex",
    descriptionAr: "ترويسة بلون النظام الهادئ، صفوف متناوبة خفيفة وتمييز واضح للصف",
    options: {
      header: "tinted",
      headerWeight: "bold",
      tint: "system",
      rows: "striped",
      hover: "tinted",
      hoverBar: true,
      lines: "rows",
      density: "comfortable",
      sortedColumn: true,
    },
  },
  {
    id: "classic",
    nameAr: "كلاسيكي هادئ",
    nameEn: "Classic",
    descriptionAr: "ترويسة رمادية ناعمة وصفوف بيضاء بخطوط فاصلة فقط",
    options: {
      header: "soft",
      headerWeight: "regular",
      tint: "system",
      rows: "plain",
      hover: "subtle",
      hoverBar: false,
      lines: "rows",
      density: "comfortable",
      sortedColumn: false,
    },
  },
  {
    id: "ledger",
    nameAr: "دفتر محاسبي",
    nameEn: "Ledger",
    descriptionAr: "ترويسة داكنة عريضة، شبكة خطوط كاملة وكثافة مدمجة للأرقام",
    options: {
      header: "ink",
      headerWeight: "heavy",
      tint: "slate",
      rows: "striped",
      hover: "tinted",
      hoverBar: false,
      lines: "grid",
      density: "compact",
      sortedColumn: true,
    },
  },
  {
    id: "brand",
    nameAr: "هوية النظام",
    nameEn: "Brand",
    descriptionAr: "ترويسة مصمتة بلون النظام وصفوف متناوبة بنفس اللون",
    options: {
      header: "solid",
      headerWeight: "bold",
      tint: "system",
      rows: "tinted",
      hover: "tinted",
      hoverBar: true,
      lines: "rows",
      density: "comfortable",
      sortedColumn: false,
    },
  },
  {
    id: "fresh",
    nameAr: "زمردي منعش",
    nameEn: "Emerald",
    descriptionAr: "درجات زمردية هادئة مريحة للعين في الجلسات الطويلة",
    options: {
      header: "tinted",
      headerWeight: "bold",
      tint: "emerald",
      rows: "tinted",
      hover: "tinted",
      hoverBar: true,
      lines: "rows",
      density: "comfortable",
      sortedColumn: true,
    },
  },
  {
    id: "minimal",
    nameAr: "بسيط واسع",
    nameEn: "Minimal",
    descriptionAr: "بلا خلفيات، خط سفلي ملون للترويسة ومسافات مريحة",
    options: {
      header: "minimal",
      headerWeight: "bold",
      tint: "system",
      rows: "plain",
      hover: "subtle",
      hoverBar: true,
      lines: "none",
      density: "spacious",
      sortedColumn: false,
    },
  },
] as const;

export const DEFAULT_TABLE_THEME_PRESET: TableThemePresetId = "vortex";

export const DEFAULT_TABLE_THEME: TableThemeOptions = {
  ...TABLE_THEME_PRESETS.find((p) => p.id === DEFAULT_TABLE_THEME_PRESET)!.options,
};

export interface TableTintMeta {
  id: TableTint;
  nameAr: string;
  /** لون المعاينة في أزرار الاختيار (لا يُستخدم للنظام). */
  swatch: string;
}

/** الألوان مضبوطة لتعطي نصاً أبيض مقروءاً (تباين ≥ 4.5) على الترويسة المصمتة. */
export const TABLE_TINTS: readonly TableTintMeta[] = [
  { id: "system", nameAr: "لون النظام", swatch: "var(--primary)" },
  { id: "slate", nameAr: "رمادي أردوازي", swatch: "oklch(0.45 0.03 258)" },
  { id: "emerald", nameAr: "زمردي", swatch: "oklch(0.5 0.12 160)" },
  { id: "teal", nameAr: "فيروزي", swatch: "oklch(0.5 0.09 195)" },
  { id: "sky", nameAr: "سماوي", swatch: "oklch(0.52 0.13 235)" },
  { id: "indigo", nameAr: "نيلي", swatch: "oklch(0.48 0.17 270)" },
  { id: "violet", nameAr: "بنفسجي", swatch: "oklch(0.5 0.18 300)" },
  { id: "amber", nameAr: "عنبري", swatch: "oklch(0.52 0.12 60)" },
  { id: "rose", nameAr: "وردي", swatch: "oklch(0.52 0.17 12)" },
] as const;

const HEADERS: readonly TableHeaderStyle[] = ["soft", "tinted", "solid", "ink", "minimal"];
const WEIGHTS: readonly TableHeaderWeight[] = ["regular", "bold", "heavy"];
const ROWS: readonly TableRowStyle[] = ["plain", "striped", "tinted"];
const HOVERS: readonly TableHoverStyle[] = ["subtle", "tinted"];
const LINES: readonly TableLines[] = ["rows", "grid", "none"];
const DENSITIES: readonly TableDensity[] = ["compact", "comfortable", "spacious"];
const TINT_IDS = TABLE_TINTS.map((t) => t.id);

export const TABLE_THEME_STORAGE_KEY = "vortex_table_theme_v1";
export const TABLE_THEME_CHANGE_EVENT = "vortex-table-theme-change";

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** يقبل أي قيمة (نص JSON أو كائن) ويعيد تفضيلات سليمة دائماً. */
export function parseTableTheme(raw: unknown): TableThemePreferences | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const d = DEFAULT_TABLE_THEME;
  return {
    version: 1,
    header: pick(o.header, HEADERS, d.header),
    headerWeight: pick(o.headerWeight, WEIGHTS, d.headerWeight),
    tint: pick(o.tint, TINT_IDS, d.tint),
    rows: pick(o.rows, ROWS, d.rows),
    hover: pick(o.hover, HOVERS, d.hover),
    hoverBar: typeof o.hoverBar === "boolean" ? o.hoverBar : d.hoverBar,
    lines: pick(o.lines, LINES, d.lines),
    density: pick(o.density, DENSITIES, d.density),
    sortedColumn: typeof o.sortedColumn === "boolean" ? o.sortedColumn : d.sortedColumn,
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : 0,
  };
}

export function defaultTableTheme(): TableThemePreferences {
  return { version: 1, ...DEFAULT_TABLE_THEME, updatedAt: 0 };
}

const OPTION_KEYS: readonly (keyof TableThemeOptions)[] = [
  "header",
  "headerWeight",
  "tint",
  "rows",
  "hover",
  "hoverBar",
  "lines",
  "density",
  "sortedColumn",
];

export function sameTableThemeOptions(a: TableThemeOptions, b: TableThemeOptions): boolean {
  return OPTION_KEYS.every((k) => a[k] === b[k]);
}

/** النمط الجاهز المطابق تماماً، أو `null` عند التخصيص. */
export function matchTableThemePreset(options: TableThemeOptions): TableThemePresetId | null {
  return TABLE_THEME_PRESETS.find((p) => sameTableThemeOptions(p.options, options))?.id ?? null;
}

/** السمات التي تُكتب على الجذر أو على حاوية معاينة. */
export function tableThemeAttributes(options: TableThemeOptions): Record<string, string> {
  return {
    "data-tbl-head": options.header,
    "data-tbl-weight": options.headerWeight,
    "data-tbl-tint": options.tint,
    "data-tbl-rows": options.rows,
    "data-tbl-hover": options.hover,
    "data-tbl-bar": options.hoverBar ? "on" : "off",
    "data-tbl-lines": options.lines,
    "data-tbl-density": options.density,
    "data-tbl-sorted": options.sortedColumn ? "on" : "off",
  };
}

export function applyTableThemeToElement(el: HTMLElement, options: TableThemeOptions) {
  for (const [name, value] of Object.entries(tableThemeAttributes(options))) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }
}

/* ------------------------------------------------------------------ */
/*  التخزين                                                            */
/* ------------------------------------------------------------------ */

export function readStoredTableTheme(): TableThemePreferences {
  if (typeof window === "undefined") return defaultTableTheme();
  try {
    return (
      parseTableTheme(window.localStorage.getItem(TABLE_THEME_STORAGE_KEY)) ?? defaultTableTheme()
    );
  } catch {
    return defaultTableTheme();
  }
}

export function writeStoredTableTheme(prefs: TableThemePreferences) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TABLE_THEME_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* التخزين محجوب: يبقى المظهر للجلسة الحالية فقط */
  }
}

/**
 * سكربت الإقلاع: يكتب السمات على `<html>` قبل أول رسم حتى لا تومض الجداول
 * بالمظهر الافتراضي ثم تتغير.
 */
export const TABLE_THEME_BOOT_SCRIPT = `(function(){try{
var d=${JSON.stringify(tableThemeAttributes(DEFAULT_TABLE_THEME))};
var r=document.documentElement;var s=null;
try{s=JSON.parse(localStorage.getItem(${JSON.stringify(TABLE_THEME_STORAGE_KEY)})||"null");}catch(e){}
var m={header:"data-tbl-head",headerWeight:"data-tbl-weight",tint:"data-tbl-tint",rows:"data-tbl-rows",hover:"data-tbl-hover",lines:"data-tbl-lines",density:"data-tbl-density"};
for(var k in d){r.setAttribute(k,d[k]);}
if(s&&typeof s==="object"){
for(var p in m){if(typeof s[p]==="string"&&/^[a-z]+$/.test(s[p]))r.setAttribute(m[p],s[p]);}
if(typeof s.hoverBar==="boolean")r.setAttribute("data-tbl-bar",s.hoverBar?"on":"off");
if(typeof s.sortedColumn==="boolean")r.setAttribute("data-tbl-sorted",s.sortedColumn?"on":"off");
}}catch(e){}})();`;
