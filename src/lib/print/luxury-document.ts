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
 * ⚠️ لا يحسب أي رقم ولا يقرأ أي بيانات — يرسم ما يُمرَّر إليه فقط.
 */

import { COMPANY_RIGHTS_TEXT } from "@/lib/printing/footer";
import type { CompanyProfile } from "@/lib/printing/company-profile";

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
// Styles
// ---------------------------------------------------------------------------

export const LUXURY_FONTS_LINK = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Cairo:wght@400;500;600;700;800&display=swap" rel="stylesheet">`;

export function luxuryStyles(opts: {
  lang: LuxuryLang;
  density?: LuxuryDensity;
  orientation?: LuxuryOrientation;
}): string {
  const { lang } = opts;
  const density = opts.density ?? "regular";
  const orientation = opts.orientation ?? "portrait";
  const start = lang === "ar" ? "right" : "left";
  const end = lang === "ar" ? "left" : "right";
  const tableFont = density === "dense" ? 8.6 : density === "compact" ? 9.6 : 10.6;
  const headFont = density === "dense" ? 8.2 : density === "compact" ? 9 : 9.8;
  const padY = density === "dense" ? 3.5 : density === "compact" ? 4.5 : 6;
  const padX = density === "dense" ? 4 : density === "compact" ? 5.5 : 8;
  const pageCorner = lang === "ar" ? "bottom-left" : "bottom-right";
  // «2 / 1» تنعكس في RTL؛ الصيغة اللفظية لا تحتمل الالتباس.
  const pageCounter =
    lang === "ar"
      ? `"صفحة " counter(page) " من " counter(pages)`
      : `"Page " counter(page) " of " counter(pages)`;

  return `
@page { size: A4 ${orientation}; margin: 13mm 11mm 15mm;
  @${pageCorner} { content: ${pageCounter}; direction:${lang === "ar" ? "rtl" : "ltr"}; font-family: 'Cairo', sans-serif; font-size: 8pt; color: #8b7d63; }
}
* { box-sizing: border-box; }
:root {
  --ink:#0d1b2a; --ink-2:#1b2d45; --gold:#b38b4d; --gold-2:#d8bd8a; --gold-soft:#f5ecdc;
  --paper:#ffffff; --ivory:#fbf8f2; --line:#e7dfcf; --line-2:#d9ccb2; --muted:#6f6656;
  --pos:#0f6b4f; --neg:#a3242c; --warn:#b45309; --zebra:#fcfaf5;
}
html, body {
  margin:0; padding:0; background:var(--paper); color:var(--ink);
  font-family:'Cairo','Segoe UI',Tahoma,sans-serif; font-size:10.5px; line-height:1.55;
  -webkit-print-color-adjust:exact !important; print-color-adjust:exact !important;
  font-variant-numeric: tabular-nums; text-rendering: optimizeLegibility;
}
bdi, .lx-n { unicode-bidi:isolate; font-variant-numeric: tabular-nums; }
.lx-page { width:100%; margin:0 auto; position:relative; }

/* ── Header ───────────────────────────────────────────── */
.lx-topbar { height:5px; border-radius:3px; margin-bottom:10px;
  background:linear-gradient(90deg,var(--ink) 0%,var(--ink-2) 58%,var(--gold) 58%,var(--gold-2) 100%); }
.lx-head { display:flex; justify-content:space-between; align-items:center; gap:18px; }
.lx-brand { display:flex; align-items:center; gap:11px; min-width:0; flex:1 1 auto; }
.lx-logo { width:54px; height:54px; flex:0 0 54px; border-radius:12px; overflow:hidden;
  display:grid; place-items:center; background:var(--ivory); border:1px solid var(--line-2); }
.lx-logo img { width:100%; height:100%; object-fit:contain; padding:4px; }
.lx-mono { width:54px; height:54px; flex:0 0 54px; border-radius:50%; display:grid; place-items:center;
  background:radial-gradient(circle at 30% 25%,#24395a,var(--ink)); color:var(--gold-2);
  font-family:'Amiri',serif; font-size:26px; font-weight:700; border:2px solid var(--gold); }
.lx-co { font-family:'Amiri','Cairo',serif; font-size:20px; font-weight:700; line-height:1.25; color:var(--ink); }
.lx-co-sub { font-size:9.5px; color:var(--muted); margin-top:1px; }
.lx-co-lines { font-size:9px; color:var(--muted); margin-top:3px; display:flex; flex-wrap:wrap; gap:2px 10px; }
.lx-doc { text-align:${end}; flex:0 1 auto; max-width:52%; }
.lx-kicker { display:inline-block; font-size:9px; font-weight:700; color:var(--gold);
  border:1px solid var(--gold-2); background:var(--gold-soft); border-radius:999px; padding:1px 10px; }
.lx-title { font-family:'Amiri','Cairo',serif; font-size:24px; font-weight:700; margin:3px 0 0; line-height:1.2; color:var(--ink); }
.lx-rule { position:relative; height:10px; margin:10px 0 9px; }
.lx-rule::before { content:""; position:absolute; inset:4px 0 auto 0; border-top:1.6px solid var(--ink); }
.lx-rule::after { content:""; position:absolute; inset:7px 0 auto 0; border-top:0.8px solid var(--gold); }
.lx-rule span { position:absolute; top:0; ${start}:50%; width:10px; height:10px; transform:translateX(${lang === "ar" ? "50%" : "-50%"}) rotate(45deg);
  background:var(--gold); border:2px solid #fff; box-shadow:0 0 0 1px var(--gold); z-index:1; }

/* ── Meta ribbon ──────────────────────────────────────── */
.lx-ribbon { display:flex; flex-wrap:wrap; gap:0; border:1px solid var(--line); border-radius:10px;
  background:var(--ivory); overflow:hidden; margin-bottom:10px; }
.lx-ribbon .it { flex:1 1 120px; padding:5px 11px; border-${end}:1px solid var(--line); min-width:0; }
.lx-ribbon .it:last-child { border-${end}:0; }
.lx-ribbon .k { font-size:8.5px; color:var(--muted); font-weight:600; }
.lx-ribbon .v { font-size:10.5px; font-weight:700; color:var(--ink); overflow-wrap:anywhere; }

/* ── KPI cards ────────────────────────────────────────── */
.lx-kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(118px,1fr)); gap:7px; margin:0 0 11px; }
.lx-kpi { position:relative; border:1px solid var(--line); border-radius:10px; background:#fff;
  padding:7px 11px 7px; overflow:hidden; break-inside:avoid; page-break-inside:avoid; }
.lx-kpi::before { content:""; position:absolute; top:0; ${start}:0; width:100%; height:2.5px; background:var(--gold); }
.lx-kpi .k { font-size:8.8px; color:var(--muted); font-weight:600; line-height:1.35; }
.lx-kpi .v { font-size:14px; font-weight:800; margin-top:2px; color:var(--ink); line-height:1.3; overflow-wrap:anywhere; }
.lx-kpi .h { font-size:8.3px; color:var(--muted); margin-top:1px; }
.lx-kpi.pos .v { color:var(--pos); } .lx-kpi.neg .v { color:var(--neg); } .lx-kpi.warn .v { color:var(--warn); }
.lx-kpi.gold .v { color:var(--gold); }
.lx-kpi.ink { background:linear-gradient(135deg,var(--ink),var(--ink-2)); border-color:var(--ink); }
.lx-kpi.ink::before { background:linear-gradient(90deg,var(--gold),var(--gold-2)); }
.lx-kpi.ink .k, .lx-kpi.ink .h { color:rgba(255,255,255,.72); } .lx-kpi.ink .v { color:#fff; }
.lx-money { display:inline-flex; align-items:baseline; gap:3px; white-space:nowrap; }
.lx-cur { font-size:.72em; font-weight:600; color:var(--muted); }
.lx-kpi.ink .lx-cur { color:var(--gold-2); }

/* ── Cards (party / summary) ──────────────────────────── */
.lx-grid2 { display:grid; grid-template-columns:1fr 1.25fr; gap:9px; margin-bottom:11px; }
.lx-card { border:1px solid var(--line); border-radius:10px; overflow:hidden; background:#fff; break-inside:avoid; page-break-inside:avoid; }
.lx-card-h { display:flex; align-items:center; gap:6px; padding:5px 11px; background:var(--ivory);
  border-bottom:1px solid var(--line); font-size:9.5px; font-weight:800; color:var(--ink); }
.lx-card-h::before { content:""; width:6px; height:6px; border-radius:50%; background:var(--gold); }
.lx-card-b { padding:6px 11px 7px; }
.lx-kv { display:flex; justify-content:space-between; gap:12px; padding:2.5px 0; border-bottom:1px dashed var(--line); font-size:10px; }
.lx-kv:last-child { border-bottom:0; }
.lx-kv .k { color:var(--muted); flex:0 0 auto; }
.lx-kv .v { font-weight:700; text-align:${end}; overflow-wrap:anywhere; }

/* ── Sections ─────────────────────────────────────────── */
.lx-sec { margin:12px 0 6px; display:flex; align-items:center; gap:8px; break-after:avoid; page-break-after:avoid; }
.lx-sec h3 { margin:0; font-size:12px; font-weight:800; color:var(--ink); white-space:normal; }
.lx-sec::after { content:""; flex:1; border-top:1px solid var(--line-2); }
.lx-sec .dot { width:8px; height:8px; transform:rotate(45deg); background:var(--gold); flex:0 0 8px; }
.lx-note { margin:-2px 0 6px; font-size:9px; color:var(--muted); }

/* ── Tables ───────────────────────────────────────────── */
section { page-break-inside:auto; }
table.lx-table { width:100%; border-collapse:separate; border-spacing:0; table-layout:auto;
  font-size:${tableFont}px; margin-bottom:6px; border:1px solid var(--line-2); border-radius:9px; overflow:hidden; }
thead { display:table-header-group; }
tfoot { display:table-footer-group; }
tr { page-break-inside:avoid; break-inside:avoid; }
.lx-table thead th { background:var(--ink); color:#fff; font-weight:700; font-size:${headFont}px;
  padding:${padY + 1.5}px ${padX}px; text-align:${start}; vertical-align:bottom; line-height:1.3;
  white-space:normal; border-bottom:2px solid var(--gold); }
.lx-table td { padding:${padY}px ${padX}px; border-bottom:1px solid var(--line); vertical-align:top;
  line-height:1.45; overflow-wrap:anywhere; word-break:normal; }
.lx-table tbody tr:nth-child(even) td { background:var(--zebra); }
.lx-table tbody tr:last-child td { border-bottom:0; }
.lx-table td.n { white-space:nowrap; overflow-wrap:normal; font-weight:600; }
.lx-table td.idx { color:var(--muted); font-weight:600; width:1%; white-space:nowrap; }
.lx-table td.debit { color:var(--neg); } .lx-table td.credit { color:var(--pos); }
.lx-table td.inflow { color:var(--pos); } .lx-table td.outflow { color:var(--neg); }
.lx-table td.warn-bal { color:var(--warn); }
.lx-table td.strong { font-weight:800; color:var(--ink); }
.lx-table td.muted { color:var(--muted); }
.lx-table tr.lx-opening td { background:var(--gold-soft) !important; color:var(--ink-2); font-weight:600; }
.lx-table tr.lx-subtotal td { background:#f1ebde !important; font-weight:800; border-top:1px solid var(--line-2); }
.lx-table tr.lx-info td { color:var(--muted); }
.lx-table tr.lx-total td { background:var(--ink) !important; color:#fff; font-weight:800; border-top:2px solid var(--gold); border-bottom:0; }
.lx-table tr.lx-total td.debit, .lx-table tr.lx-total td.credit, .lx-table tr.lx-total td.inflow, .lx-table tr.lx-total td.outflow, .lx-table tr.lx-total td.warn-bal { color:#fff; }
.lx-table tr.lx-total td.lx-total-label { color:var(--gold-2); }
.lx-table td.empty { text-align:center; padding:22px; color:var(--muted); font-size:11px; }
.lx-badge { display:inline-block; font-size:.78em; font-weight:700; padding:0 7px; border-radius:999px;
  background:var(--gold-soft); color:var(--gold); border:1px solid var(--gold-2); margin-${start === "right" ? "right" : "left"}:4px; white-space:nowrap; }
.lx-chip { display:inline-block; padding:0 8px; border-radius:999px; font-size:.86em; font-weight:700; white-space:nowrap; }
.lx-chip.ok { background:#e8f5ef; color:var(--pos); } .lx-chip.warn { background:#fdf3e1; color:#9a5b0b; } .lx-chip.bad { background:#fbeaea; color:var(--neg); }
.lx-legend { font-size:8.6px; color:var(--muted); margin:2px 0 8px; }

/* ── Notices ──────────────────────────────────────────── */
.lx-notice { display:flex; gap:8px; align-items:flex-start; border:1px solid #ecd9b0; background:#fdf8ee;
  border-${start}:3px solid var(--gold); border-radius:8px; padding:6px 10px; margin:0 0 10px; font-size:9.5px; color:#6b4f1d;
  break-inside:avoid; page-break-inside:avoid; }
.lx-notice b { color:#57400f; }
.lx-notice.bad { border-color:#efc9c9; background:#fdf4f4; border-${start}-color:var(--neg); color:#7d1d22; }

/* ── Financial statements ─────────────────────────────── */
.lx-fs-cols { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.lx-fs-col-title { text-align:center; font-family:'Amiri',serif; font-size:15px; font-weight:700; color:#fff;
  background:linear-gradient(135deg,var(--ink),var(--ink-2)); border-radius:9px; padding:5px; margin-bottom:8px; border-bottom:2px solid var(--gold); }
.lx-fs { border:1px solid var(--line); border-radius:10px; margin-bottom:10px; overflow:hidden; break-inside:avoid; page-break-inside:avoid; }
.lx-fs-h { padding:6px 12px; font-size:11px; font-weight:800; background:var(--ivory); border-bottom:1px solid var(--line); display:flex; align-items:center; gap:7px; }
.lx-fs-h::before { content:""; width:7px; height:7px; transform:rotate(45deg); background:var(--gold); }
.lx-fs-row { display:flex; align-items:baseline; gap:8px; padding:4px 12px; font-size:10.5px; }
.lx-fs-row:nth-child(even) { background:var(--zebra); }
.lx-fs-row .lbl { flex:0 1 auto; overflow-wrap:anywhere; }
.lx-fs-row .dots { flex:1 1 auto; border-bottom:1px dotted var(--line-2); transform:translateY(-3px); min-width:16px; }
.lx-fs-row .amt { flex:0 0 auto; font-weight:700; white-space:nowrap; }
.lx-fs-row.bold { font-weight:800; }
.lx-fs-total { display:flex; justify-content:space-between; gap:10px; padding:6px 12px; font-weight:800; font-size:11.5px;
  border-top:1.5px solid var(--ink); background:var(--gold-soft); }
.lx-grand { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:12px; padding:11px 18px;
  border-radius:12px; color:#fff; background:linear-gradient(135deg,var(--ink),var(--ink-2)); border-bottom:3px solid var(--gold);
  break-inside:avoid; page-break-inside:avoid; }
.lx-grand .lbl { font-family:'Amiri',serif; font-size:17px; font-weight:700; }
.lx-grand .amt { font-size:18px; font-weight:800; color:var(--gold-2); white-space:nowrap; }
.lx-grand .lx-cur { color:var(--gold-2); }

/* ── Notes / signatures / footer ──────────────────────── */
.lx-notes { margin-top:12px; border:1px dashed var(--line-2); border-radius:9px; padding:7px 11px; font-size:9.5px; color:var(--muted);
  break-inside:avoid; page-break-inside:avoid; }
.lx-notes b { color:var(--ink); }
.lx-sigs { display:grid; grid-template-columns:repeat(3,1fr); gap:20px; margin-top:22px; break-inside:avoid; page-break-inside:avoid; }
.lx-sig { text-align:center; }
.lx-sig .pad { height:34px; }
.lx-sig .line { border-top:1.2px solid var(--ink); padding-top:4px; font-size:9.5px; font-weight:700; color:var(--ink-2); }
.lx-sig .sub { font-size:8px; color:var(--muted); }
.lx-foot { margin-top:16px; padding-top:7px; border-top:1px solid var(--line-2); display:flex; justify-content:space-between;
  align-items:flex-start; gap:12px; font-size:8.5px; color:var(--muted); break-inside:avoid; page-break-inside:avoid; }
.lx-foot .co { font-weight:800; color:var(--ink); font-size:9px; }
.lx-foot .mid { text-align:center; flex:1; }
.lx-foot .side { flex:0 0 auto; max-width:32%; }
.lx-foot .side.end { text-align:${end}; }
.lx-rights { text-align:center; font-size:7px; color:#a79d8a; margin-top:4px; }

@media screen {
  body { background:#ece7dc; padding:18px 0; }
  .lx-page { max-width:${orientation === "landscape" ? "277mm" : "188mm"}; background:#fff; padding:12mm 11mm; border-radius:6px;
    box-shadow:0 16px 50px rgba(13,27,42,.18); }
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
    name: profile.name || profile.arabicName || "",
    legalName: profile.legalName ?? null,
    logoUrl: profile.logoUrl ?? null,
    address: profile.address ?? null,
    phone: profile.phone ?? null,
    contacts: profile.contacts,
    taxNumber: profile.taxNumber ?? null,
  };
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
  extraLine?: string;
}): string {
  const { lang, company } = opts;
  const ar = lang === "ar";
  const name = (company.name ?? "").trim();
  const logo = (company.logoUrl ?? "").trim();
  const realLogo = logo && !SYSTEM_LOGOS.includes(logo) ? logo : "";
  const logoBlock =
    opts.showLogo === false
      ? ""
      : realLogo
        ? `<div class="lx-logo"><img src="${esc(realLogo)}" alt="${esc(name)}" /></div>`
        : name
          ? `<div class="lx-mono">${esc(name.charAt(0))}</div>`
          : "";

  const lines: string[] = [];
  if (opts.showAddress !== false && company.address)
    lines.push(`<span>${bidiText(company.address, lang)}</span>`);
  const phone = company.phone || (company.contacts ?? []).join(" · ");
  if (opts.showPhone !== false && phone)
    lines.push(`<span>${ar ? "هاتف" : "Tel"}: ${num(phone)}</span>`);
  if (opts.showTaxNumber !== false && company.taxNumber)
    lines.push(`<span>${ar ? "الرقم الضريبي" : "Tax No"}: ${num(company.taxNumber)}</span>`);
  if (opts.extraLine) lines.push(`<span>${bidiText(opts.extraLine, lang)}</span>`);

  const legal =
    company.legalName && company.legalName.trim() && company.legalName.trim() !== name
      ? `<div class="lx-co-sub">${bidiText(company.legalName, lang)}</div>`
      : "";

  return `
  <div class="lx-topbar"></div>
  <header class="lx-head">
    <div class="lx-brand">
      ${logoBlock}
      <div>
        ${name ? `<div class="lx-co">${bidiText(name, lang)}</div>` : ""}
        ${legal}
        ${lines.length ? `<div class="lx-co-lines">${lines.join("")}</div>` : ""}
      </div>
    </div>
    <div class="lx-doc">
      ${opts.kicker ? `<span class="lx-kicker">${bidiText(cleanLabel(opts.kicker, lang), lang)}</span>` : ""}
      <h1 class="lx-title">${bidiText(cleanLabel(opts.title, lang), lang)}</h1>
    </div>
  </header>
  <div class="lx-rule"><span></span></div>`;
}

export interface LuxuryMetaItem {
  label: string;
  /** نص خام — يُعزل رقميًا تلقائيًا. */
  value?: string | null;
  /** HTML جاهز (يتجاوز value). */
  html?: string;
}

export function renderMetaRibbon(items: LuxuryMetaItem[], lang: LuxuryLang): string {
  const visible = items.filter((i) => i.html || (i.value && String(i.value).trim()));
  if (!visible.length) return "";
  return `<div class="lx-ribbon">${visible
    .map(
      (i) =>
        `<div class="it"><div class="k">${esc(cleanLabel(i.label, lang))}</div><div class="v">${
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
        `<div class="lx-kpi ${k.tone ?? ""}"><div class="k">${esc(cleanLabel(k.label, lang))}</div><div class="v">${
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

export function renderSignatures(lang: LuxuryLang, labels?: string[]): string {
  const ar = lang === "ar";
  const list =
    labels ??
    (ar ? ["المحاسب", "المراجع", "المدير العام"] : ["Accountant", "Auditor", "General Manager"]);
  return `<div class="lx-sigs">${list
    .map(
      (l) =>
        `<div class="lx-sig"><div class="pad"></div><div class="line">${esc(l)}</div><div class="sub">${
          ar ? "الاسم والتوقيع" : "Name & signature"
        }</div></div>`,
    )
    .join("")}</div>`;
}

export function renderLuxuryFooter(opts: {
  lang: LuxuryLang;
  company: LuxuryCompany;
  issuedAt?: string;
  note?: string;
}): string {
  const { lang, company } = opts;
  const ar = lang === "ar";
  const contact = company.phone || (company.contacts ?? []).join(" · ");
  const mid = [
    company.name ? `<div class="co">${bidiText(company.name, lang)}</div>` : "",
    contact ? `<div>${num(contact)}</div>` : "",
    company.address ? `<div>${bidiText(company.address, lang)}</div>` : "",
  ]
    .filter(Boolean)
    .join("");
  const issued = opts.issuedAt?.trim()
    ? `${ar ? "تاريخ الإصدار" : "Issued"}: ${bidiText(opts.issuedAt, lang)}`
    : "";
  return `<div class="universal-footer"><footer class="lx-foot" dir="${ar ? "rtl" : "ltr"}">
    <div class="side">${opts.note ? bidiText(opts.note, lang) : ""}</div>
    <div class="mid">${mid}</div>
    <div class="side end">${issued}</div>
  </footer>
  <div class="lx-rights">${esc(COMPANY_RIGHTS_TEXT)}</div></div>`;
}

export function luxuryDocument(opts: {
  lang: LuxuryLang;
  title: string;
  body: string;
  density?: LuxuryDensity;
  orientation?: LuxuryOrientation;
  extraCss?: string;
}): string {
  const { lang } = opts;
  return `<!doctype html><html dir="${lang === "ar" ? "rtl" : "ltr"}" lang="${lang}">
<head><meta charset="utf-8">
<title>${esc(stripBidiMarks(opts.title))}</title>
${LUXURY_FONTS_LINK}
<style data-paper-id="a4">${luxuryStyles({ lang, density: opts.density, orientation: opts.orientation })}${opts.extraCss ?? ""}</style>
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
