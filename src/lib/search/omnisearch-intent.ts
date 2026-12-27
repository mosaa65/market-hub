/**
 * Omnisearch intent — يخمّن ما يبحث عنه المستخدم من نص البحث وحده، ثم يرتّب النتائج.
 *
 * طبقة نقية بلا React ولا شبكة حتى تُختبر وحدها. القواعد مرتّبة من الأقوى إلى الأضعف:
 *   1) بادئة صريحة يكتبها المستخدم: «فاتورة 120»، «عميل أحمد»، «c: ali»، «> إعدادات».
 *   2) شكل الرقم: INV-…/PINV-… رقم مستند، 7+ أرقام تبدأ بـ 7 أو 0 أو +967 هاتف،
 *      8/12/13 رقمًا باركود، و1–6 أرقام رقم فاتورة غالبًا.
 *   3) نص عادي: أسماء (عملاء، موردون، أصناف، موظفون) وواجهات.
 * ثم تتعلم الخوارزمية من اختيارات المستخدم السابقة (frecency) وترفع ما اعتاد فتحه.
 */
import { normalizeSearchText } from "@/lib/navigation/route-search";

export type OmniCategory =
  "invoice" | "purchase" | "product" | "customer" | "supplier" | "employee" | "nav";

/** نطاق البحث الذي يختاره المستخدم أو تستنتجه الخوارزمية. */
export type OmniScope = "all" | "invoices" | "parties" | "products" | "employees" | "nav";

export const OMNI_SCOPES: OmniScope[] = [
  "all",
  "invoices",
  "parties",
  "products",
  "employees",
  "nav",
];

export const SCOPE_CATEGORIES: Record<OmniScope, OmniCategory[]> = {
  all: ["invoice", "purchase", "product", "customer", "supplier", "employee", "nav"],
  invoices: ["invoice", "purchase"],
  parties: ["customer", "supplier"],
  products: ["product"],
  employees: ["employee"],
  nav: ["nav"],
};

export type IntentSignal =
  "prefix" | "document-number" | "phone" | "barcode" | "short-number" | "text" | "empty";

export interface OmniIntent {
  /** النص بعد إزالة البادئة — هو ما يُرسل إلى استعلامات البيانات. */
  term: string;
  /** نص البحث في الواجهات: النص كاملًا («فاتورة شراء» تجد واجهتها) إلا مع بادئة رمزية. */
  navTerm: string;
  /** الفئات التي نجلبها فعلًا (لا نستعلم جدولًا لا علاقة له بالبحث). */
  fetch: OmniCategory[];
  /** الفئات المرجّحة: ترتفع في الترتيب وتظهر كتلميح «يبدو أنك تبحث عن…». */
  likely: OmniCategory[];
  signal: IntentSignal;
  /** نطاق ناتج عن بادئة صريحة (يُظهر في شريط النطاقات كمختار). */
  scope: OmniScope | null;
  /** هل البحث بالأرقام فقط (هاتف/رقم فاتورة/باركود)؟ */
  digits: string;
}

interface PrefixRule {
  /** كلمات مطبّعة (بعد normalizeSearchText). */
  words: string[];
  scope: OmniScope;
  likely: OmniCategory[];
}

// normalizeSearchText يوحّد الهمزات والتاء المربوطة… فنكتب الكلمات بالصيغة الطبيعية ونطبّعها.
const RAW_PREFIXES: PrefixRule[] = [
  {
    words: ["فاتورة شراء", "فاتورة مشتريات", "مشتريات", "شراء", "purchase", "pinv", "po"],
    scope: "invoices",
    likely: ["purchase"],
  },
  {
    words: [
      "فاتورة بيع",
      "فاتورة مبيعات",
      "فاتورة",
      "فواتير",
      "مبيعات",
      "بيع",
      "invoice",
      "inv",
      "#",
    ],
    scope: "invoices",
    likely: ["invoice", "purchase"],
  },
  { words: ["عميل", "عملاء", "زبون", "customer", "c"], scope: "parties", likely: ["customer"] },
  { words: ["مورد", "موردين", "supplier", "vendor", "s"], scope: "parties", likely: ["supplier"] },
  {
    words: ["منتج", "منتجات", "صنف", "اصناف", "باركود", "product", "item", "p"],
    scope: "products",
    likely: ["product"],
  },
  { words: ["موظف", "موظفين", "employee", "emp", "e"], scope: "employees", likely: ["employee"] },
  { words: ["صفحة", "واجهة", "شاشة", "اعدادات", "page", ">", "/"], scope: "nav", likely: ["nav"] },
];

const PREFIXES = RAW_PREFIXES.map((rule) => ({
  ...rule,
  words: rule.words.map((w) => normalizeSearchText(w)).sort((a, b) => b.length - a.length),
}));

const SYMBOL_PREFIX = /^([#>/]|[a-z]{1,3}:)\s*/i;

function toLatinDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

/** يزيل بادئة صريحة ويعيد قاعدتها، أو null. */
function matchPrefix(raw: string): { rule: PrefixRule; rest: string; symbol: boolean } | null {
  const trimmed = raw.trim();
  // رموز قصيرة: «#120»، «>اعدادات»، «c:ali»
  const symbol = trimmed.match(SYMBOL_PREFIX);
  if (symbol) {
    const token = normalizeSearchText(symbol[1].replace(":", ""));
    const rule = PREFIXES.find((r) => r.words.includes(token));
    if (rule) return { rule, rest: trimmed.slice(symbol[0].length).trim(), symbol: true };
  }
  const normalized = normalizeSearchText(trimmed);
  for (const rule of PREFIXES) {
    for (const word of rule.words) {
      // كلمة البادئة تحتاج نصًا بعدها؛ حرف واحد لاتيني مثل «c» لا يُعد بادئة بلا «:».
      if (word.length < 2 || /^[#>/]$/.test(word)) continue;
      if (normalized === word) return { rule, rest: "", symbol: false };
      if (normalized.startsWith(`${word} `)) {
        const wordCount = word.split(" ").length;
        const rest = trimmed.split(/\s+/).slice(wordCount).join(" ");
        return { rule, rest, symbol: false };
      }
    }
  }
  return null;
}

/** تحليل نص البحث إلى نية. */
export function detectOmniIntent(raw: string, scope: OmniScope = "all"): OmniIntent {
  const latin = toLatinDigits(raw).trim();
  const matched = matchPrefix(latin);
  // كلمة بادئة وحدها («فاتورة»، «مبيعات») غالبًا اسم واجهة: بحث نصي عادي مع ترجيح فئتها.
  const prefix = matched && (matched.symbol || matched.rest) ? matched : null;
  const hinted = matched && !prefix ? matched.rule.likely : [];
  const term = (prefix ? prefix.rest : latin).trim();
  // البادئة الرمزية (#، >، c:) تحصر النطاق؛ الكلمة («عميل أحمد») ترجّح ولا تخفي الواجهات.
  const effectiveScope: OmniScope = prefix?.symbol ? prefix.rule.scope : scope;
  const allowed =
    prefix && !prefix.symbol
      ? SCOPE_CATEGORIES[scope].filter((c) => c === "nav" || prefix.rule.likely.includes(c))
      : SCOPE_CATEGORIES[effectiveScope];
  const navTerm = prefix?.symbol ? term : latin;
  const digits = term.replace(/\D/g, "");
  const onlyDigits = term.length > 0 && /^[+\d\s-]+$/.test(term);

  let signal: IntentSignal = "text";
  let likely: OmniCategory[] = prefix ? prefix.rule.likely : hinted;
  let fetch: OmniCategory[] = allowed;

  if (!term) {
    signal = prefix ? "prefix" : "empty";
  } else if (/^p(inv|o)[-/]?\d/i.test(term)) {
    signal = "document-number";
    likely = ["purchase"];
    fetch = allowed.filter((c) => c === "purchase" || c === "invoice" || c === "nav");
  } else if (/^(inv|si|sr|pr)[-/]?\d/i.test(term) || /^[a-z]{2,5}-\d/i.test(term)) {
    signal = "document-number";
    likely = prefix ? likely : ["invoice", "purchase"];
    fetch = allowed.filter((c) => c === "invoice" || c === "purchase" || c === "nav");
  } else if (onlyDigits && (digits.length === 8 || digits.length === 12 || digits.length === 13)) {
    signal = "barcode";
    likely = prefix ? likely : ["product", "customer"];
    fetch = allowed.filter((c) => c !== "employee" || digits.length < 12);
  } else if (onlyDigits && digits.length >= 7 && /^(\+?967|0|7)/.test(term.replace(/\s/g, ""))) {
    signal = "phone";
    likely = prefix ? likely : ["customer", "supplier", "employee"];
    fetch = allowed.filter((c) => c !== "product" && c !== "nav");
  } else if (onlyDigits && digits.length <= 6) {
    signal = "short-number";
    likely = prefix ? likely : ["invoice", "purchase"];
    // رقم قصير: فاتورة غالبًا، وقد يكون باركود/رمز صنف قصير — لا نستعلم الأسماء.
    fetch = allowed.filter((c) => c === "invoice" || c === "purchase" || c === "product");
  } else if (prefix) {
    signal = "prefix";
  }

  return {
    term,
    navTerm,
    fetch,
    likely,
    signal,
    scope: prefix?.symbol ? prefix.rule.scope : null,
    digits,
  };
}

/* ───────────────────────────── ranking ───────────────────────────── */

/** جودة تطابق النص: كامل > بداية > بداية كلمة > احتواء > كل الكلمات. */
export function matchQuality(term: string, ...fields: (string | null | undefined)[]): number {
  const needle = normalizeSearchText(term);
  if (!needle) return 0;
  let best = 0;
  for (const field of fields) {
    if (!field) continue;
    const hay = normalizeSearchText(String(field));
    if (!hay) continue;
    if (hay === needle) return 100;
    if (hay.startsWith(needle)) best = Math.max(best, 80);
    else if (hay.includes(` ${needle}`)) best = Math.max(best, 65);
    else if (hay.includes(needle)) best = Math.max(best, 50);
    else {
      const tokens = needle.split(" ").filter(Boolean);
      if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) best = Math.max(best, 40);
    }
  }
  return best;
}

export interface FrecencyStore {
  /** معرف النتيجة → { عدد المرات، آخر وقت } */
  items: Record<string, { n: number; t: number }>;
  /** الفئة → عدد مرات الاختيار */
  categories: Partial<Record<OmniCategory, number>>;
}

export const EMPTY_FRECENCY: FrecencyStore = { items: {}, categories: {} };

/** نقاط إضافية لما اعتاد المستخدم فتحه؛ تتلاشى مع الزمن (نصف عمر ≈ أسبوع). */
export function frecencyBoost(store: FrecencyStore, id: string, now = Date.now()): number {
  const hit = store.items[id];
  if (!hit) return 0;
  const ageDays = Math.max(0, (now - hit.t) / 86_400_000);
  const decay = Math.pow(0.5, ageDays / 7);
  return Math.min(30, Math.round(Math.log2(1 + hit.n) * 12 * decay));
}

export function categoryAffinity(store: FrecencyStore, category: OmniCategory): number {
  const counts = Object.values(store.categories) as number[];
  const total = counts.reduce((a, b) => a + b, 0);
  if (total < 3) return 0;
  return Math.round(((store.categories[category] ?? 0) / total) * 12);
}

export function recordFrecency(
  store: FrecencyStore,
  id: string,
  category: OmniCategory,
  now = Date.now(),
): FrecencyStore {
  const prev = store.items[id];
  const items = { ...store.items, [id]: { n: (prev?.n ?? 0) + 1, t: now } };
  // نحتفظ بأحدث 200 عنصر فقط.
  const trimmed = Object.fromEntries(
    Object.entries(items)
      .sort((a, b) => b[1].t - a[1].t)
      .slice(0, 200),
  );
  return {
    items: trimmed,
    categories: { ...store.categories, [category]: (store.categories[category] ?? 0) + 1 },
  };
}

export interface RankInput {
  id: string;
  category: OmniCategory;
  /** النصوص التي يُقاس عليها التطابق (العنوان أولًا). */
  fields: (string | null | undefined)[];
}

export function scoreResult(
  item: RankInput,
  intent: OmniIntent,
  store: FrecencyStore,
  now = Date.now(),
): number {
  const quality = intent.term ? matchQuality(intent.term, ...item.fields) : 20;
  const digitQuality =
    intent.digits.length >= 3
      ? matchQuality(
          intent.digits,
          ...item.fields.map((f) => (f ? String(f).replace(/\D/g, "") : f)),
        )
      : 0;
  const likelyIndex = intent.likely.indexOf(item.category);
  const intentBoost = likelyIndex === -1 ? 0 : 35 - likelyIndex * 8;
  return (
    Math.max(quality, digitQuality) +
    intentBoost +
    frecencyBoost(store, item.id, now) +
    categoryAffinity(store, item.category)
  );
}

/** ترتيب ثابت: الأعلى نقاطًا أولًا، ثم ترتيب الوصول الأصلي. */
export function rankResults<T extends RankInput>(
  items: T[],
  intent: OmniIntent,
  store: FrecencyStore,
  now = Date.now(),
): (T & { score: number })[] {
  return items
    .map((item, index) => ({ ...item, score: scoreResult(item, intent, store, now), index }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ index: _index, ...rest }) => rest as T & { score: number });
}

/** أول فئة مرجّحة تظهر فعلًا في النتائج — لتلميح «يبدو أنك تبحث عن…». */
export function primaryCategory(
  intent: OmniIntent,
  ranked: { category: OmniCategory }[],
): OmniCategory | null {
  if (ranked.length === 0) return null;
  if (intent.likely.length > 0) {
    const hit = intent.likely.find((c) => ranked.some((r) => r.category === c));
    if (hit) return hit;
  }
  return ranked[0].category;
}

/* ───────────────────────────── cache ───────────────────────────── */

/** ذاكرة صغيرة للنتائج: الرجوع بـ Backspace أو إعادة البحث نفسه فوري بلا شبكة. */
export class OmniResultCache<V> {
  private map = new Map<string, { value: V; at: number }>();
  constructor(
    private readonly max = 40,
    private readonly ttlMs = 60_000,
  ) {}
  get(key: string, now = Date.now()): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (now - hit.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }
  set(key: string, value: V, now = Date.now()) {
    this.map.delete(key);
    this.map.set(key, { value, at: now });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
  clear() {
    this.map.clear();
  }
}

/* ───────────────────────────── grid navigation ───────────────────────────── */

export type GridKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

/**
 * التنقل بالأسهم في شبكة بطاقات مقسمة إلى أقسام. كل قسم يبدأ صفًا جديدًا، فالسهم للأسفل
 * ينتقل إلى البطاقة في العمود نفسه في الصف التالي (أو آخر بطاقة في صف أقصر).
 * في RTL يكون «التالي» إلى اليسار.
 */
export function moveInGrid(
  sections: number[],
  columns: number,
  current: number,
  key: GridKey,
  rtl: boolean,
): number {
  const total = sections.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  const cols = Math.max(1, columns);
  const index = Math.min(Math.max(current, 0), total - 1);
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const forward = (key === "ArrowLeft") === rtl;
    return forward ? (index + 1) % total : (index - 1 + total) % total;
  }

  // صفوف: [بداية القسم، عدد البطاقات في الصف]
  const rows: { start: number; length: number }[] = [];
  let offset = 0;
  for (const size of sections) {
    for (let r = 0; r < size; r += cols) {
      rows.push({ start: offset + r, length: Math.min(cols, size - r) });
    }
    offset += size;
  }
  const rowIndex = rows.findIndex((r) => index >= r.start && index < r.start + r.length);
  const col = index - rows[rowIndex].start;
  const nextRowIndex =
    key === "ArrowDown" ? (rowIndex + 1) % rows.length : (rowIndex - 1 + rows.length) % rows.length;
  const nextRow = rows[nextRowIndex];
  return nextRow.start + Math.min(col, nextRow.length - 1);
}
