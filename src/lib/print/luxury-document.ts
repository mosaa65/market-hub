/**
 * Luxury Document Kit — الهوية الموحّدة لطباعة التقارير والكشوفات (A4 · PDF)
 *
 * كل التقارير والكشوفات (تقارير السجل، تقارير التحليلات، ميزان المراجعة،
 * دفتر الأستاذ، اليومية، القوائم المالية، كشوف الحساب والديون) تُبنى من هنا،
 * حتى يخرج ملف الـPDF بنفس الشكل الفاخر وبنفس قواعد العربية في كل مكان.
 *
 * قواعد العربية المفروضة هنا (سبب النصوص المعكوسة والمقصوصة سابقًا):
 *  1. لا `letter-spacing` ولا `text-transform` على أي نص — كلاهما يفكّك
 *     اتصال الحروف العربية فتظهر الكلمة مقطّعة أو كأنها معكوسة.
 *  2. لا خط Mono لاتيني للخلايا — الخط لا يملك حروفًا عربية فينكسر الشكل.
 *     الأرقام بخط Cairo نفسه مع أرقام جدولية `tabular-nums`.
 *  3. لا `direction:ltr` على جملة عربية كاملة (كانت تقلب «الفترة: … إلى …»).
 *     تُعزل الأرقام والتواريخ وحدها داخل `<bdi dir="ltr">` والجملة تبقى RTL.
 *  4. لا `white-space:nowrap` على العناوين والنصوص — كانت تدفع الجدول خارج
 *     عرض الورقة فيُقصّ آخره. النصوص تلتف، والأرقام فقط لا تلتف.
 *  5. كثافة الجدول (حجم الخط والحشو) والاتجاه (طولي/عرضي) تُحسب من عدد
 *     الأعمدة حتى يتسع الجدول دائمًا داخل الورقة.
 *
 * هوية 2027 (كحلي فخم + ذهبي هادئ + أبيض):
 *  - تاريخ ووقت الإصدار أعلى التقرير، ورأس مركزي: الشعار ← اسم المنشأة ←
 *    الشعار اللفظي ← العنوان وأرقام التواصل.
 *  - شارة عنوان كحلية وتحتها شارة التصنيف الذهبية.
 *  - لا فوتر: لا تكرار لمعلومات المنشأة ولا سطر حقوق المنفّذ؛ رقم الصفحة فقط
 *    في هامش الورقة.
 *  - الألوان والإظهار من إعدادات «هوية التقارير» (report-identity.ts)، فأي
 *    تغيير ينعكس على كل التقارير دون تعديل أي قالب.
 *
 * ⚠️ لا يحسب أي رقم ولا يقرأ أي بيانات — يرسم ما يُمرَّر إليه فقط.
 */

import { getCachedCompanyProfile, type CompanyProfile } from "@/lib/printing/company-profile";
import {
  DEFAULT_REPORT_IDENTITY,
  identityPalette,
  normalizeReportIdentity,
  type ReportIdentity,
} from "@/lib/print/report-identity";

export type LuxuryLang = "ar" | "en";
export type LuxuryAlign = "start" | "center" | "end";
export type LuxuryDensity = "regular" | "compact" | "dense";
export type LuxuryOrientation = "portrait" | "landscape";
export type LuxuryTone = "pos" | "neg" | "warn" | "gold" | "ink" | "muted";

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** U+061C / U+200F / U+200E: علامات اتجاه تجرّ إشارة السالب للطرف الخطأ. */
export function stripBidiMarks(value: unknown): string {
  return String(value ?? "").replace(/[\u061C\u200E\u200F]/g, "");
}

const NUMERIC_ONLY = /^[\s+\-−–()\d٠-٩.,٫٬%/:]+$/;

/** هل القيمة رقم/مبلغ/تاريخ رقمي بحت (بلا أي حرف)؟ */
export function isNumericText(value: unknown): boolean {
  const s = stripBidiMarks(value).trim();
  return s.length > 0 && /[\d٠-٩]/.test(s) && NUMERIC_ONLY.test(s);
}

/** رقم معزول LTR داخل سياق عربي — لا تنعكس الإشارة ولا الفواصل. */
export function num(value: unknown): string {
  return `<bdi dir="ltr" class="lx-n">${esc(stripBidiMarks(value))}</bdi>`;
}

/** مبلغ + رمز العملة: الرقم معزول LTR والرمز يبقى بترتيبه العربي الطبيعي. */
export function moneyHtml(amount: unknown, unit?: string): string {
  const u = unit?.trim();
  return u
    ? `<span class="lx-money">${num(amount)}<span class="lx-cur">${esc(u)}</span></span>`
    : num(amount);
}

/**
 * نص حر قد يخلط عربيًا بأرقام/تواريخ/رموز لاتينية:
 * يُعزل كل مقطع رقمي أو لاتيني وحده، فتبقى الجملة عربية سليمة الترتيب.
 */
export function bidiText(value: unknown, lang: LuxuryLang = "ar"): string {
  let s = stripBidiMarks(value);
  if (lang === "ar") s = s.replace(/→/g, "←");
  if (isNumericText(s)) return num(s.trim());
  if (lang !== "ar") return esc(s);
  // مقاطع رقمية (تواريخ/مبالغ/أرقام مستندات) أو لاتينية (INV-1024، USD) تُعزل
  // قبل التهريب حتى لا يمسّ العزل كيانات HTML.
  const parts = s.split(/([A-Za-z0-9][A-Za-z0-9_#.,:/+-]*[A-Za-z0-9%]|[0-9٠-٩][0-9٠-٩٫٬.,/-]*%?)/g);
  return parts.map((p, i) => (i % 2 === 1 ? `<bdi dir="ltr">${esc(p)}</bdi>` : esc(p))).join("");
}

/**
 * يحذف الترجمات الإنجليزية الملحقة بين قوسين في العناوين العربية
 * مثل «إجمالي المدين (Debit)» → «إجمالي المدين» — كانت تظهر مقلوبة الترتيب.
 */
export function cleanLabel(label: unknown, lang: LuxuryLang = "ar"): string {
  const s = stripBidiMarks(label).trim();
  if (lang !== "ar") return s;
  return s.replace(/\s*\((?:[A-Za-z][A-Za-z\s/&.-]*)\)\s*/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Layout decisions
// ---------------------------------------------------------------------------

export function densityFor(columnCount: number): LuxuryDensity {
  if (columnCount >= 9) return "dense";
  if (columnCount >= 7) return "compact";
  return "regular";
}

export function orientationFor(columnCount: number): LuxuryOrientation {
  return columnCount >= 10 ? "landscape" : "portrait";
}

export function alignCss(align: LuxuryAlign | undefined, lang: LuxuryLang): string {
  if (align === "center") return "center";
  const rtl = lang === "ar";
  if (align === "end") return rtl ? "left" : "right";
  return rtl ? "right" : "left";
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** إعدادات الهوية الحالية من كاش ملف المنشأة (أو الافتراضية خارج المتصفح). */
export function currentReportIdentity(): ReportIdentity {
  try {
    return normalizeReportIdentity(getCachedCompanyProfile().reportIdentity);
  } catch {
    return DEFAULT_REPORT_IDENTITY;
  }
}

// ---------------------------------------------------------------------------
// Icons — SVG مضمّنة (لا خطوط أيقونات ولا طلبات شبكة أثناء الطباعة)
// ---------------------------------------------------------------------------

const ICON_PATHS: Record<string, string> = {
  calendar:
    '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  phone:
    '<path d="M6.6 3.5h2.6l1.4 4-2 1.3a11 11 0 0 0 6.6 6.6l1.3-2 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
  receipt: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2z"/><path d="M9 7.5h6M9 11h6M9 14.5h4"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3 4.8v13.7c4-.3 7 .2 9 1.7 2-1.5 5-2 9-1.7V4.8c-4-.3-7 .2-9 1.7z"/><path d="M12 6.5v13.7M5.5 8.5c1.7 0 3.3.3 4.5.8M5.5 11.5c1.7 0 3.3.3 4.5.8M14 9.3c1.2-.5 2.8-.8 4.5-.8M14 12.3c1.2-.5 2.8-.8 4.5-.8"/>',
  doc: '<path d="M14 2.5H6.5a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z"/><path d="M14 2.5V8h5.5M8.5 13h7M8.5 16.5h5"/>',
  coins:
    '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v4c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 10v4c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-4M5 14v4c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-4"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h1.5M4 12h1.5M4 18h1.5"/>',
  chart:
    '<path d="M3.5 20.5h17"/><path d="M6 17v-4M10 17v-7M14 17v-5M18 17V7"/><path d="M5 10.5l5-4.5 4 3 5.5-5.5"/>',
  chartDown:
    '<path d="M3.5 20.5h17"/><path d="M6 17V8M10 17v-6M14 17v-4M18 17v-2"/><path d="M5 5.5l5 4.5 4-2.5 5.5 5"/>',
  scale:
    '<path d="M12 3.5v17M7.5 20.5h9M4.5 7.5h15M12 3.5l-1 1M12 3.5l1 1"/><path d="M4.5 7.5L2 13.5a2.8 2.8 0 0 0 5 0zM19.5 7.5L17 13.5a2.8 2.8 0 0 0 5 0z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.2 4-6.5 8-6.5s7.2 2.3 8 6.5"/>',
  users:
    '<circle cx="9" cy="8" r="3.6"/><path d="M2.5 20.5c.6-3.7 3.2-5.8 6.5-5.8s5.9 2.1 6.5 5.8"/><circle cx="17" cy="9" r="2.8"/><path d="M16.5 14.5c2.7.1 4.6 2 5 5"/>',
  shield:
    '<path d="M12 2.5l8 3v6c0 5-3.4 8.7-8 10-4.6-1.3-8-5-8-10v-6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  tag: '<path d="M3 12.5V4a1 1 0 0 1 1-1h8.5L21 11.5 12.5 20z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  wallet:
    '<rect x="2.5" y="6" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M16.5 15h1.5M5 6l11-3.5L17 6"/>',
  box: '<path d="M21 7.5 12 3 3 7.5v9L12 21l9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
};

export function icon(name: keyof typeof ICON_PATHS | string, cls = "lx-ic"): string {
  const path = ICON_PATHS[name] ?? ICON_PATHS.doc;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

/** أيقونة مناسبة حسب نص التسمية (مدين/دائن/رصيد/عدد/عملة/تاريخ…). */
export function iconForLabel(label: string): string {
  const l = stripBidiMarks(label);
  if (/رصيد|صافي|الفرق|balance|net/i.test(l)) return "scale";
  if (/دائن|مصروف|مشتريات|صرف|خصم|مرتجع|credit|out/i.test(l)) return "chartDown";
  if (/مدين|إيراد|مبيعات|قبض|ربح|debit|in\b|revenue|sales/i.test(l)) return "chart";
  if (/عدد|سجل|بنود|أصناف|count|records|lines/i.test(l)) return "list";
  if (/عملة|currency/i.test(l)) return "coins";
  if (/تاريخ|الفترة|period|date/i.test(l)) return "calendar";
  if (/بيان|نطاق|تصفية|scope|filter/i.test(l)) return "doc";
  if (/مخزون|كمية|stock|qty/i.test(l)) return "box";
  if (/ضريبة|نسبة|tax|%/i.test(l)) return "percent";
  if (/عميل|مورد|طرف|موظف|customer|supplier|party/i.test(l)) return "user";
  if (/دفع|سداد|نقد|صندوق|payment|cash/i.test(l)) return "wallet";
  return "coins";
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export const LUXURY_FONTS_LINK = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Cairo:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">`;

export type LuxuryPaper = "A4" | "A5";

export function luxuryStyles(opts: {
  lang: LuxuryLang;
  density?: LuxuryDensity;
  orientation?: LuxuryOrientation;
  paper?: LuxuryPaper;
  identity?: ReportIdentity;
}): string {
  const { lang } = opts;
  const identity = opts.identity ?? currentReportIdentity();
  const p = identityPalette(identity);
  const density = opts.density ?? "regular";
  const orientation = opts.orientation ?? "portrait";
  const paper = opts.paper ?? "A4";
  const a5 = paper === "A5";
  const start = lang === "ar" ? "right" : "left";
  const end = lang === "ar" ? "left" : "right";
  const k = a5 ? 0.86 : 1;
  const px = (n: number) => `${(n * k).toFixed(2)}px`;
  const tableFont = density === "dense" ? 8.6 : density === "compact" ? 9.6 : 10.6;
  const headFont = density === "dense" ? 8.4 : density === "compact" ? 9.2 : 10;
  const padY = density === "dense" ? 3.6 : density === "compact" ? 4.6 : 5.8;
  const padX = density === "dense" ? 4 : density === "compact" ? 5.5 : 8;
  const pageCorner = lang === "ar" ? "bottom-left" : "bottom-right";
  // «2 / 1» تنعكس في RTL؛ الصيغة اللفظية لا تحتمل الالتباس.
  const pageCounter =
    lang === "ar"
      ? `"صفحة " counter(page) " من " counter(pages)`
      : `"Page " counter(page) " of " counter(pages)`;
  const pageNumbers = identity.showPageNumbers
    ? `@${pageCorner} { content: ${pageCounter}; direction:${lang === "ar" ? "rtl" : "ltr"}; font-family: 'Cairo', sans-serif; font-size: 8.5pt; font-weight:700; color: ${p.ink}; }`
    : "";
  const margins = a5 ? "9mm 8mm 11mm" : "11mm 10mm 14mm";

  return `
@page { size: ${paper} ${orientation}; margin: ${margins};
  ${pageNumbers}
}
* { box-sizing: border-box; }
:root {
  --ink:${p.ink}; --ink-2:${p.ink2}; --gold:${p.gold}; --gold-2:${p.gold2}; --gold-soft:${p.goldSoft};
  --paper:#ffffff; --ivory:${p.ivory}; --line:${p.line}; --line-2:${p.line2}; --muted:#5f5a52;
  --pos:#0f6b4f; --neg:#a3242c; --warn:#b45309; --zebra:${p.zebra};
}
html, body {
  margin:0; padding:0; background:var(--paper); color:var(--ink);
  font-family:'Cairo','Segoe UI',Tahoma,sans-serif; font-size:${px(10.5)}; line-height:1.55;
  -webkit-print-color-adjust:exact !important; print-color-adjust:exact !important;
  font-variant-numeric: tabular-nums; text-rendering: optimizeLegibility;
}
bdi, .lx-n { unicode-bidi:isolate; font-variant-numeric: tabular-nums; }
.lx-page { width:100%; margin:0 auto; position:relative; }
.lx-ic { width:1.15em; height:1.15em; flex:0 0 auto; vertical-align:-0.2em; }

/* ── Decorations (corner only — never behind data) ───── */
.lx-deco { position:absolute; top:0; ${start}:0; width:${a5 ? 90 : 128}px; height:${a5 ? 58 : 80}px; pointer-events:none; z-index:0; }
.lx-deco svg { width:100%; height:100%; display:block; }
.lx-deco.end { ${start}:auto; ${end}:0; transform:scaleX(-1); opacity:.55; }

/* ── Issue stamp ─────────────────────────────────────── */
.lx-masthead { position:relative; z-index:1; display:grid; grid-template-columns:1fr auto 1fr; align-items:start; gap:10px; }
.lx-issue { grid-column:3; justify-self:end; display:flex; flex-direction:column; gap:2px; font-size:${px(9.4)};
  color:var(--ink); padding-top:2px; text-align:${start}; }
.lx-issue .row { display:flex; align-items:center; gap:5px; white-space:nowrap; }
.lx-issue .row .lx-ic { color:var(--ink); width:13px; height:13px; }
.lx-issue .k { color:var(--muted); font-weight:600; }
.lx-issue .v { font-weight:800; }

/* ── Centered brand ─────────────────────────────────── */
.lx-brandc { grid-column:2; text-align:center; display:flex; flex-direction:column; align-items:center; min-width:0; max-width:${a5 ? "96mm" : "120mm"}; }
.lx-logo { width:${a5 ? 58 : 74}px; height:${a5 ? 58 : 74}px; display:grid; place-items:center; margin-bottom:3px; }
.lx-logo img { max-width:100%; max-height:100%; object-fit:contain; }
.lx-mono { width:${a5 ? 50 : 62}px; height:${a5 ? 50 : 62}px; border-radius:50%; display:grid; place-items:center; margin-bottom:4px;
  background:radial-gradient(circle at 30% 25%,var(--ink-2),var(--ink)); color:var(--gold-2);
  font-family:'Amiri',serif; font-size:${px(28)}; font-weight:700; border:2px solid var(--gold); box-shadow:0 0 0 3px #fff, 0 0 0 4px var(--gold-2); }
.lx-co { font-family:'Cairo',sans-serif; font-size:${px(21)}; font-weight:900; line-height:1.25; color:var(--ink); }
.lx-co-sub { font-size:${px(9.5)}; color:var(--muted); margin-top:1px; }
.lx-tagline { display:flex; align-items:center; gap:10px; margin-top:2px; font-size:${px(10.5)}; font-weight:600; color:var(--ink-2); width:100%; justify-content:center; }
.lx-tagline::before, .lx-tagline::after { content:""; flex:0 1 64px; border-top:1.4px solid var(--gold); }
.lx-co-lines { margin-top:4px; display:flex; flex-wrap:wrap; justify-content:center; gap:2px 16px; font-size:${px(9.4)}; color:var(--ink-2); font-weight:600; }
.lx-co-lines span { display:inline-flex; align-items:center; gap:4px; }
.lx-co-lines .lx-ic { color:var(--gold); width:12px; height:12px; }

/* ── Title banner ───────────────────────────────────── */
.lx-titlebar { position:relative; display:flex; flex-direction:column; align-items:center; margin:${a5 ? 8 : 11}px 0 ${a5 ? 8 : 11}px; break-after:avoid; page-break-after:avoid; }
.lx-titlebar::before { content:""; position:absolute; ${start}:0; ${end}:0; top:calc(100% - 12px); border-top:1.3px solid var(--gold); z-index:0; }
.lx-title-pill { position:relative; z-index:1; display:inline-flex; align-items:center; gap:10px; padding:${a5 ? "5px 26px" : "7px 38px"};
  background:linear-gradient(135deg,var(--ink-2),var(--ink)); color:#fff; border-radius:16px;
  clip-path:polygon(4% 0,96% 0,100% 50%,96% 100%,4% 100%,0 50%); box-shadow:0 0 0 2px #fff; }
.lx-title-pill .lx-ic { color:var(--gold-2); width:${a5 ? 20 : 26}px; height:${a5 ? 20 : 26}px; }
.lx-title { font-family:'Cairo',sans-serif; font-size:${px(21)}; font-weight:900; margin:0; line-height:1.25; color:#fff; }
.lx-kicker { position:relative; z-index:1; margin-top:-3px; display:inline-block; font-size:${px(10)}; font-weight:800; color:var(--ink);
  background:linear-gradient(180deg,var(--gold-2),var(--gold)); border-radius:0 0 12px 12px; padding:2px 26px 3px; box-shadow:0 0 0 2px #fff; }
.lx-docno { position:relative; z-index:1; margin-top:4px; font-size:${px(9.6)}; color:var(--ink-2); font-weight:700; background:#fff; padding:0 8px; }

/* ── Meta ribbon ──────────────────────────────────────── */
.lx-ribbon { display:flex; flex-wrap:wrap; border:1.2px solid var(--line-2); border-radius:11px;
  background:var(--ivory); overflow:hidden; margin-bottom:10px; break-inside:avoid; page-break-inside:avoid; }
.lx-ribbon .it { flex:1 1 120px; padding:6px 12px; border-${end}:1px solid var(--line-2); min-width:0; }
.lx-ribbon .it:last-child { border-${end}:0; }
.lx-ribbon .k { display:flex; align-items:center; gap:5px; font-size:${px(9)}; color:var(--ink); font-weight:800; }
.lx-ribbon .k .lx-ic { color:var(--ink); width:14px; height:14px; }
.lx-ribbon .v { font-size:${px(10.8)}; font-weight:700; color:var(--ink); overflow-wrap:anywhere; margin-top:1px; }

/* ── KPI cards ────────────────────────────────────────── */
.lx-kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(${a5 ? 104 : 124}px,1fr)); gap:8px; margin:0 0 12px; }
.lx-kpi { position:relative; border:1.2px solid var(--line-2); border-radius:10px; background:#fff;
  overflow:hidden; break-inside:avoid; page-break-inside:avoid; display:flex; flex-direction:column; }
.lx-kpi .k { display:flex; align-items:center; gap:6px; background:var(--ink); color:#fff; font-size:${px(9.6)}; font-weight:800; line-height:1.3;
  padding:5px 11px; border-bottom:2px solid var(--gold); }
.lx-kpi .k .lx-ic { color:var(--gold-2); width:15px; height:15px; }
.lx-kpi .v { font-size:${px(15.5)}; font-weight:900; padding:6px 11px 2px; color:var(--ink); line-height:1.3; overflow-wrap:anywhere; background:linear-gradient(180deg,#fff,var(--ivory)); flex:1; }
.lx-kpi .h { font-size:${px(8.4)}; color:var(--muted); padding:0 11px 5px; background:var(--ivory); }
.lx-kpi.pos .v { color:var(--pos); } .lx-kpi.neg .v { color:var(--neg); } .lx-kpi.warn .v { color:var(--warn); }
.lx-kpi.gold .k { background:linear-gradient(180deg,var(--gold-2),var(--gold)); color:var(--ink); border-bottom-color:var(--ink); }
.lx-kpi.gold .k .lx-ic { color:var(--ink); }
.lx-kpi.ink { border-color:var(--ink); }
.lx-kpi.ink .k { background:linear-gradient(180deg,var(--gold-2),var(--gold)); color:var(--ink); border-bottom-color:var(--ink); }
.lx-kpi.ink .k .lx-ic { color:var(--ink); }
.lx-kpi.ink .v { background:linear-gradient(135deg,var(--ink-2),var(--ink)); color:#fff; }
.lx-kpi.ink .h { background:var(--ink); color:rgba(255,255,255,.72); }
.lx-money { display:inline-flex; align-items:baseline; gap:4px; white-space:nowrap; }
.lx-cur { font-size:.7em; font-weight:700; color:var(--gold); }
.lx-kpi.ink .lx-cur { color:var(--gold-2); }

/* ── Cards (party / summary) ──────────────────────────── */
.lx-grid2 { display:grid; grid-template-columns:1fr 1.25fr; gap:9px; margin-bottom:11px; }
.lx-card { border:1.2px solid var(--line-2); border-radius:10px; overflow:hidden; background:#fff; break-inside:avoid; page-break-inside:avoid; }
.lx-card-h { display:flex; align-items:center; gap:6px; padding:5px 11px; background:var(--ink); color:#fff;
  border-bottom:2px solid var(--gold); font-size:${px(9.8)}; font-weight:800; }
.lx-card-h::before { content:""; width:7px; height:7px; transform:rotate(45deg); background:var(--gold-2); }
.lx-card-b { padding:6px 11px 7px; background:linear-gradient(180deg,#fff,var(--ivory)); }
.lx-kv { display:flex; justify-content:space-between; gap:12px; padding:3px 0; border-bottom:1px dashed var(--line); font-size:${px(10)}; }
.lx-kv:last-child { border-bottom:0; }
.lx-kv .k { color:var(--muted); flex:0 0 auto; font-weight:600; }
.lx-kv .v { font-weight:800; text-align:${end}; overflow-wrap:anywhere; }
.lx-kv.strong { border-top:1.5px solid var(--ink); border-bottom:0; margin-top:3px; padding-top:5px; font-size:${px(11.5)}; }
.lx-kv.strong .k { color:var(--ink); font-weight:800; }
.lx-kv.pos .v { color:var(--pos); } .lx-kv.neg .v { color:var(--neg); } .lx-kv.accent .v { color:var(--ink); } .lx-kv.muted .v { color:var(--muted); font-weight:600; }

/* ── Sections ─────────────────────────────────────────── */
.lx-sec { margin:12px 0 6px; display:flex; align-items:center; gap:8px; break-after:avoid; page-break-after:avoid; }
.lx-sec h3 { margin:0; font-size:${px(12)}; font-weight:800; color:var(--ink); white-space:normal; }
.lx-sec::after { content:""; flex:1; border-top:1.2px solid var(--gold); }
.lx-sec .dot { width:8px; height:8px; transform:rotate(45deg); background:var(--gold); flex:0 0 8px; }
.lx-note { margin:-2px 0 6px; font-size:${px(9)}; color:var(--muted); }

/* ── Tables ───────────────────────────────────────────── */
section { page-break-inside:auto; }
table.lx-table { width:100%; border-collapse:separate; border-spacing:0; table-layout:auto;
  font-size:${px(tableFont)}; margin-bottom:8px; border:1.2px solid var(--line-2); border-radius:10px; }
thead { display:table-header-group; }
tfoot { display:table-row-group; } /* grand totals print once, at the end */
tr { page-break-inside:avoid; break-inside:avoid; }
.lx-table thead th { background:var(--ink); color:#fff; font-weight:800; font-size:${px(headFont)};
  padding:${(padY + 2.2) * k}px ${padX * k}px; text-align:${start}; vertical-align:middle; line-height:1.3;
  white-space:normal; border-bottom:2px solid var(--gold); border-${end}:1px solid rgba(255,255,255,.14); }
.lx-table thead th:last-child { border-${end}:0; }
.lx-table thead tr:first-child th:first-child { border-top-${start}-radius:9px; }
.lx-table thead tr:first-child th:last-child { border-top-${end}-radius:9px; }
.lx-table td { padding:${padY * k}px ${padX * k}px; border-bottom:1px solid var(--line); border-${end}:1px solid var(--line); vertical-align:middle;
  line-height:1.45; overflow-wrap:anywhere; word-break:normal; font-weight:600; }
.lx-table td:last-child { border-${end}:0; }
.lx-table tbody tr:nth-child(odd) td { background:var(--zebra); }
.lx-table tbody tr:nth-child(even) td { background:#fff; }
.lx-table tbody tr:last-child td { border-bottom:0; }
.lx-table td.n { white-space:nowrap; overflow-wrap:normal; font-weight:700; color:var(--ink); }
.lx-table td.idx { color:var(--muted); font-weight:700; width:1%; white-space:nowrap; text-align:center !important; }
.lx-table td.debit { color:var(--neg); } .lx-table td.credit { color:var(--pos); }
.lx-table td.inflow { color:var(--pos); } .lx-table td.outflow { color:var(--neg); }
.lx-table td.warn-bal { color:var(--warn); }
.lx-table td.strong { font-weight:800; color:var(--ink); }
.lx-table td.muted { color:var(--muted); }
.lx-table tr.lx-opening td { background:var(--gold-soft) !important; color:var(--ink-2); font-weight:700; }
.lx-table tr.lx-subtotal td { background:var(--gold-soft) !important; font-weight:800; border-top:1px solid var(--line-2); }
.lx-table tr.lx-info td { color:var(--muted); }
.lx-table tr.lx-total td { background:var(--ink) !important; color:#fff; font-weight:900; border-top:2px solid var(--gold); border-bottom:0; border-${end}-color:rgba(255,255,255,.14); }
.lx-table tr.lx-total td .lx-cur { color:var(--gold-2); }
.lx-table tfoot tr.lx-total:last-child td:first-child { border-bottom-${start}-radius:9px; }
.lx-table tfoot tr.lx-total:last-child td:last-child { border-bottom-${end}-radius:9px; }
.lx-table tr.lx-total td.debit, .lx-table tr.lx-total td.credit, .lx-table tr.lx-total td.inflow, .lx-table tr.lx-total td.outflow, .lx-table tr.lx-total td.warn-bal { color:#fff; }
.lx-table tr.lx-total td.lx-total-label { color:var(--gold-2); }
.lx-table td.empty { text-align:center; padding:22px; color:var(--muted); font-size:${px(11)}; }
.lx-badge { display:inline-block; font-size:.78em; font-weight:700; padding:0 7px; border-radius:999px;
  background:var(--gold-soft); color:var(--ink); border:1px solid var(--gold-2); margin-${start}:4px; white-space:nowrap; }
.lx-chip { display:inline-block; padding:0 8px; border-radius:999px; font-size:.86em; font-weight:700; white-space:nowrap; }
.lx-chip.ok { background:#e8f5ef; color:var(--pos); } .lx-chip.warn { background:#fdf3e1; color:#9a5b0b; } .lx-chip.bad { background:#fbeaea; color:var(--neg); }
.lx-legend { font-size:${px(8.6)}; color:var(--muted); margin:2px 0 8px; }

/* ── Notices ──────────────────────────────────────────── */
.lx-notice { display:flex; gap:8px; align-items:flex-start; border:1px solid var(--line-2); background:var(--ivory);
  border-${start}:3px solid var(--gold); border-radius:8px; padding:6px 10px; margin:0 0 10px; font-size:${px(9.6)}; color:var(--ink-2);
  break-inside:avoid; page-break-inside:avoid; }
.lx-notice b { color:var(--ink); }
.lx-notice.bad { border-color:#efc9c9; background:#fdf4f4; border-${start}-color:var(--neg); color:#7d1d22; }

/* ── Financial statements ─────────────────────────────── */
.lx-fs-cols { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.lx-fs-col-title { text-align:center; font-size:${px(14)}; font-weight:900; color:#fff;
  background:linear-gradient(135deg,var(--ink-2),var(--ink)); border-radius:9px; padding:5px; margin-bottom:8px; border-bottom:2px solid var(--gold); }
.lx-fs { border:1.2px solid var(--line-2); border-radius:10px; margin-bottom:10px; overflow:hidden; break-inside:avoid; page-break-inside:avoid; }
.lx-fs-h { padding:6px 12px; font-size:${px(11)}; font-weight:800; background:var(--ink); color:#fff; border-bottom:2px solid var(--gold); display:flex; align-items:center; gap:7px; }
.lx-fs-h::before { content:""; width:7px; height:7px; transform:rotate(45deg); background:var(--gold-2); }
.lx-fs-row { display:flex; align-items:baseline; gap:8px; padding:4px 12px; font-size:${px(10.5)}; font-weight:600; }
.lx-fs-row:nth-child(even) { background:var(--zebra); }
.lx-fs-row .lbl { flex:0 1 auto; overflow-wrap:anywhere; }
.lx-fs-row .dots { flex:1 1 auto; border-bottom:1px dotted var(--line-2); transform:translateY(-3px); min-width:16px; }
.lx-fs-row .amt { flex:0 0 auto; font-weight:800; white-space:nowrap; }
.lx-fs-row.bold { font-weight:800; }
.lx-fs-total { display:flex; justify-content:space-between; gap:10px; padding:6px 12px; font-weight:900; font-size:${px(11.5)};
  border-top:1.5px solid var(--ink); background:var(--gold-soft); }
.lx-grand { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:12px; padding:11px 18px;
  border-radius:12px; color:#fff; background:linear-gradient(135deg,var(--ink-2),var(--ink)); border-bottom:3px solid var(--gold);
  break-inside:avoid; page-break-inside:avoid; }
.lx-grand .lbl { font-size:${px(16)}; font-weight:900; }
.lx-grand .amt { font-size:${px(18)}; font-weight:900; color:var(--gold-2); white-space:nowrap; }
.lx-grand .lx-cur { color:var(--gold-2); }

/* ── Notes / signatures ───────────────────────────────── */
.lx-notes { margin-top:12px; border:1px dashed var(--line-2); border-radius:9px; padding:7px 11px; font-size:${px(9.6)}; color:var(--muted);
  break-inside:avoid; page-break-inside:avoid; background:var(--ivory); }
.lx-notes b { color:var(--ink); }
.lx-sigs { display:grid; grid-template-columns:repeat(var(--sig-cols,3),1fr); margin-top:${a5 ? 16 : 24}px; break-inside:avoid; page-break-inside:avoid; }
.lx-sig { text-align:center; padding:0 14px; border-${end}:1.4px solid var(--gold); }
.lx-sig:last-child { border-${end}:0; }
.lx-sig .t { display:inline-flex; align-items:center; gap:6px; font-size:${px(11)}; font-weight:800; color:var(--ink); }
.lx-sig .t .lx-ic { color:var(--ink); width:17px; height:17px; }
.lx-sig .pad { height:${a5 ? 24 : 32}px; }
.lx-sig .line { border-top:1.2px solid var(--ink); margin:0 6px; }
.lx-sig .sub { font-size:${px(8.2)}; color:var(--muted); margin-top:2px; }
.lx-endnote { margin-top:10px; font-size:${px(8.8)}; color:var(--muted); text-align:center; break-inside:avoid; page-break-inside:avoid; }

@media screen {
  body { background:#e9e5dc; padding:18px 0; }
  .lx-page { max-width:${a5 ? (orientation === "landscape" ? "194mm" : "132mm") : orientation === "landscape" ? "277mm" : "190mm"}; background:#fff; padding:${a5 ? "9mm 8mm" : "11mm 10mm"}; border-radius:6px;
    box-shadow:0 16px 50px rgba(13,27,42,.18); }
  .lx-deco { top:0; }
}
@media print {
  html, body { background:#fff !important; }
  .lx-page { max-width:none; padding:0; box-shadow:none; }
}
`;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export interface LuxuryCompany {
  name?: string | null;
  legalName?: string | null;
  logoUrl?: string | null;
  address?: string | null;
  phone?: string | null;
  contacts?: string[];
  taxNumber?: string | null;
}

/** شعار نظام المنفّذ لا يُطبع كشعار للمنشأة. */
const SYSTEM_LOGOS = ["/inama-soft-logo.ico"];

export function companyFromProfile(profile: CompanyProfile): LuxuryCompany {
  return {
    name: profile.arabicName || profile.name || "",
    legalName: profile.legalName ?? null,
    logoUrl: profile.logoUrl ?? null,
    address: profile.address ?? null,
    phone: profile.phone ?? null,
    contacts: profile.contacts,
    taxNumber: profile.taxNumber ?? null,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** تاريخ «YYYY-MM-DD» ووقت «hh:mm ص/م» لشريط الإصدار. */
export function issueStamp(
  value: Date | string | undefined,
  lang: LuxuryLang,
): { date: string; time: string } {
  let d = value instanceof Date ? value : value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) d = new Date();
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = lang === "ar" ? (h24 < 12 ? "ص" : "م") : h24 < 12 ? "AM" : "PM";
  return { date, time: `${pad2(h12)}:${pad2(d.getMinutes())} ${suffix}` };
}

const DECO_SVG = (ink: string, gold: string) =>
  `<svg viewBox="0 0 160 100" preserveAspectRatio="none" aria-hidden="true"><path d="M160 0H0v100C30 60 80 26 160 14z" fill="${ink}"/><path d="M0 100C34 56 86 24 160 12v5C92 29 40 58 6 100z" fill="${gold}"/><path d="M0 74C30 44 70 22 124 8" stroke="${gold}" stroke-width="1" fill="none" opacity=".55"/></svg>`;

/** أيقونة العنوان حسب نوع المستند. */
function titleIcon(title: string): string {
  if (/سند|إيصال|receipt|voucher/i.test(title)) return "receipt";
  if (/فاتورة|invoice|مردود|عرض سعر/i.test(title)) return "receipt";
  if (/كشف|statement/i.test(title)) return "doc";
  if (/ميزان|ميزانية|balance/i.test(title)) return "scale";
  if (/دخل|أرباح|income|profit/i.test(title)) return "chart";
  if (/مخزون|جرد|stock|inventory/i.test(title)) return "box";
  if (/راتب|رواتب|payslip|payroll/i.test(title)) return "users";
  return "book";
}

export function renderLuxuryHeader(opts: {
  lang: LuxuryLang;
  company: LuxuryCompany;
  title: string;
  kicker?: string;
  showLogo?: boolean;
  showAddress?: boolean;
  showPhone?: boolean;
  showTaxNumber?: boolean;
  /** إظهار بيانات المنشأة (الاسم والشعار اللفظي وسطور التواصل). */
  showCompanyInfo?: boolean;
  extraLine?: string;
  /** وقت إصدار التقرير — يُطبع أعلى الصفحة (الافتراضي: الآن). */
  issuedAt?: Date | string;
  /** سطر تحت شارة العنوان (مثل رقم المستند). */
  docLine?: string;
  /** أيقونة العنوان (تُستنتج من العنوان عند غيابها). */
  titleIcon?: string;
  identity?: ReportIdentity;
}): string {
  const { lang, company } = opts;
  const ar = lang === "ar";
  const identity = opts.identity ?? currentReportIdentity();
  const p = identityPalette(identity);
  const info = opts.showCompanyInfo !== false;
  const name = (company.name ?? "").trim();
  const logo = (company.logoUrl ?? "").trim();
  const realLogo = logo && !SYSTEM_LOGOS.includes(logo) ? logo : "";
  const showLogo = opts.showLogo !== false && identity.showLogo;
  const logoBlock = !showLogo
    ? ""
    : realLogo
      ? `<div class="lx-logo"><img src="${esc(realLogo)}" alt="${esc(name)}" /></div>`
      : name
        ? `<div class="lx-mono">${esc(Array.from(name)[0] ?? "")}</div>`
        : "";

  const lines: string[] = [];
  if (info && opts.showAddress !== false && identity.showAddress && company.address)
    lines.push(`<span>${icon("pin")}${bidiText(company.address, lang)}</span>`);
  const phone = company.phone || (company.contacts ?? []).join(" - ");
  const allContacts = Array.from(
    new Set(
      [company.phone, ...(company.contacts ?? [])].map((v) => (v ?? "").trim()).filter(Boolean),
    ),
  ).join(" - ");
  if (info && opts.showPhone !== false && identity.showContacts && (allContacts || phone))
    lines.push(`<span>${icon("phone")}${num(allContacts || phone)}</span>`);
  if (info && opts.showTaxNumber !== false && identity.showTaxNumber && company.taxNumber)
    lines.push(
      `<span>${icon("tag")}${ar ? "الرقم الضريبي" : "Tax No"}: ${num(company.taxNumber)}</span>`,
    );
  if (opts.extraLine) lines.push(`<span>${bidiText(opts.extraLine, lang)}</span>`);

  const legal =
    info && company.legalName && company.legalName.trim() && company.legalName.trim() !== name
      ? `<div class="lx-co-sub">${bidiText(company.legalName, lang)}</div>`
      : "";
  const tagline =
    info && identity.showTagline && identity.tagline
      ? `<div class="lx-tagline"><span>${bidiText(identity.tagline, lang)}</span></div>`
      : "";

  const stamp = issueStamp(opts.issuedAt, lang);
  const issue = identity.showIssuedAt
    ? `<div class="lx-issue">
        <div class="row">${icon("calendar")}<span class="k">${ar ? "تاريخ الإصدار:" : "Issued:"}</span><span class="v">${num(stamp.date)}</span></div>
        <div class="row">${icon("clock")}<span class="k">${ar ? "الوقت:" : "Time:"}</span><span class="v"><bdi dir="ltr" class="lx-n">${esc(stamp.time)}</bdi></span></div>
      </div>`
    : "";

  const deco = identity.showDecorations
    ? `<div class="lx-deco">${DECO_SVG(p.ink, p.gold)}</div>`
    : "";

  return `
  ${deco}
  <header class="lx-masthead">
    <div></div>
    <div class="lx-brandc">
      ${logoBlock}
      ${info && identity.showCompanyName && name ? `<div class="lx-co">${bidiText(name, lang)}</div>` : ""}
      ${legal}
      ${tagline}
      ${lines.length ? `<div class="lx-co-lines">${lines.join("")}</div>` : ""}
    </div>
    ${issue}
  </header>
  <div class="lx-titlebar">
    <div class="lx-title-pill">${icon(opts.titleIcon ?? titleIcon(opts.title))}<h1 class="lx-title">${bidiText(cleanLabel(opts.title, lang), lang)}</h1></div>
    ${opts.kicker ? `<span class="lx-kicker">${bidiText(cleanLabel(opts.kicker, lang), lang)}</span>` : ""}
    ${opts.docLine ? `<div class="lx-docno">${bidiText(opts.docLine, lang)}</div>` : ""}
  </div>`;
}

export interface LuxuryMetaItem {
  label: string;
  /** نص خام — يُعزل رقميًا تلقائيًا. */
  value?: string | null;
  /** HTML جاهز (يتجاوز value). */
  html?: string;
  icon?: string;
}

export function renderMetaRibbon(items: LuxuryMetaItem[], lang: LuxuryLang): string {
  const visible = items.filter((i) => i.html || (i.value && String(i.value).trim()));
  if (!visible.length) return "";
  return `<div class="lx-ribbon">${visible
    .map(
      (i) =>
        `<div class="it"><div class="k">${icon(i.icon ?? iconForLabel(i.label))}<span>${esc(cleanLabel(i.label, lang))}</span></div><div class="v">${
          i.html ?? bidiText(i.value, lang)
        }</div></div>`,
    )
    .join("")}</div>`;
}

export interface LuxuryKpi {
  label: string;
  /** نص خام (مبلغ منسق أو قيمة) — يُعزل رقميًا تلقائيًا. */
  value?: string;
  html?: string;
  hint?: string;
  tone?: LuxuryTone;
  icon?: string;
}

/** يحوّل «1,250.00 ر.ي» إلى رقم معزول + رمز عملة بترتيب عربي صحيح. */
export function smartValue(value: unknown, lang: LuxuryLang): string {
  const s = stripBidiMarks(value).trim();
  if (!s) return "—";
  if (isNumericText(s)) return num(s);
  const m = s.match(/^([+\-−]?[\d٠-٩][\d٠-٩.,٫٬]*%?)\s+(\S.{0,12})$/);
  if (m && !/[\d٠-٩]/.test(m[2])) return moneyHtml(m[1], m[2]);
  const m2 = s.match(/^([^\d٠-٩\s+-]{1,6})\s?([+\-−]?[\d٠-٩][\d٠-٩.,٫٬]*)$/);
  if (m2) return moneyHtml(m2[2], m2[1]);
  return bidiText(s, lang);
}

export function renderKpis(kpis: LuxuryKpi[] | undefined, lang: LuxuryLang): string {
  if (!kpis || !kpis.length) return "";
  return `<div class="lx-kpis">${kpis
    .map(
      (k) =>
        `<div class="lx-kpi ${k.tone ?? ""}"><div class="k">${icon(k.icon ?? iconForLabel(k.label))}<span>${esc(cleanLabel(k.label, lang))}</span></div><div class="v">${
          k.html ?? smartValue(k.value, lang)
        }</div>${k.hint ? `<div class="h">${bidiText(k.hint, lang)}</div>` : ""}</div>`,
    )
    .join("")}</div>`;
}

export function renderSectionTitle(title: string, lang: LuxuryLang, note?: string): string {
  return `<div class="lx-sec"><span class="dot"></span><h3>${bidiText(cleanLabel(title, lang), lang)}</h3></div>${
    note ? `<p class="lx-note">${bidiText(note, lang)}</p>` : ""
  }`;
}

function signatureIcon(label: string, index: number): string {
  if (/مدير|اعتماد|manager|approv/i.test(label)) return "users";
  if (/مراجع|مدقق|audit|review/i.test(label)) return "shield";
  return index === 2 ? "users" : index === 1 ? "shield" : "user";
}

/**
 * التوقيعات — تُخفى كلياً عند إيقافها في إعدادات الهوية، وتُستبدل مسمياتها
 * بمسميات الهوية عندما يحددها صاحب المنشأة.
 */
export function renderSignatures(
  lang: LuxuryLang,
  labels?: string[],
  opts?: { identity?: ReportIdentity; force?: boolean },
): string {
  const ar = lang === "ar";
  const identity = opts?.identity ?? currentReportIdentity();
  if (!identity.showSignatures && !opts?.force) return "";
  const fallback =
    labels ??
    (ar
      ? ["المحاسب المسؤول", "المراجع والمدقق", "المدير العام"]
      : ["Accountant", "Auditor", "General Manager"]);
  const custom = identity.signatureLabels;
  const list = custom.length
    ? fallback.map((l, i) => (custom[i] && custom[i].trim() ? custom[i].trim() : l))
    : fallback;
  return `<div class="lx-sigs" style="--sig-cols:${list.length}">${list
    .map(
      (l, i) =>
        `<div class="lx-sig"><div class="t">${icon(signatureIcon(l, i))}<span>${esc(l)}</span></div><div class="pad"></div><div class="line"></div><div class="sub">${
          ar ? "الاسم والتوقيع" : "Name & signature"
        }</div></div>`,
    )
    .join("")}</div>`;
}

/**
 * كان فوتراً يكرر بيانات المنشأة وتاريخ الإصدار وسطر حقوق المنفّذ.
 * الهوية الجديدة لا تطبع فوتراً: البيانات في الرأس، والإصدار أعلى الصفحة،
 * ورقم الصفحة في الهامش. تبقى الدالة لملاحظة ختامية اختيارية فقط.
 */
export function renderLuxuryFooter(opts: {
  lang: LuxuryLang;
  company?: LuxuryCompany;
  issuedAt?: string;
  note?: string;
}): string {
  const note = opts.note?.trim();
  return note ? `<div class="lx-endnote">${bidiText(note, opts.lang)}</div>` : "";
}

export function luxuryDocument(opts: {
  lang: LuxuryLang;
  title: string;
  body: string;
  density?: LuxuryDensity;
  orientation?: LuxuryOrientation;
  paper?: LuxuryPaper;
  extraCss?: string;
  identity?: ReportIdentity;
}): string {
  const { lang } = opts;
  const paperId = opts.paper === "A5" ? "a5" : "a4";
  return `<!doctype html><html dir="${lang === "ar" ? "rtl" : "ltr"}" lang="${lang}">
<head><meta charset="utf-8">
<title>${esc(stripBidiMarks(opts.title))}</title>
${LUXURY_FONTS_LINK}
<style data-paper-id="${paperId}">${luxuryStyles({ lang, density: opts.density, orientation: opts.orientation, paper: opts.paper, identity: opts.identity })}${opts.extraCss ?? ""}</style>
</head>
<body><div class="lx-page">${opts.body}</div></body></html>`;
}

/** خلية جدول: رقمية → معزولة LTR ولا تلتف؛ نصية → عربية تلتف داخل العرض. */
export function luxuryCell(
  value: unknown,
  opts: {
    lang: LuxuryLang;
    align?: LuxuryAlign;
    numeric?: boolean;
    className?: string;
    html?: string;
  },
): string {
  const raw = stripBidiMarks(value);
  const empty = raw.trim() === "" || raw.trim() === "—";
  const numeric = opts.numeric ?? isNumericText(raw);
  const align = alignCss(opts.align ?? (numeric ? "end" : "start"), opts.lang);
  const cls = [numeric && !empty ? "n" : "", empty ? "muted" : "", opts.className ?? ""]
    .filter(Boolean)
    .join(" ");
  const content =
    opts.html ?? (empty ? "—" : numeric ? smartValue(raw, opts.lang) : bidiText(raw, opts.lang));
  return `<td${cls ? ` class="${cls}"` : ""} style="text-align:${align}">${content}</td>`;
}

export function luxuryHeadCell(label: string, lang: LuxuryLang, align?: LuxuryAlign): string {
  return `<th style="text-align:${alignCss(align, lang)}">${esc(cleanLabel(label, lang))}</th>`;
}

/** تاريخ/وقت الطباعة الحالي بصيغة ثابتة بلا أحرف اتجاه. */
export function nowStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
