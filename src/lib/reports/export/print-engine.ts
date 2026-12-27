/**
 * Vortex ERP — محرك طباعة تقارير السجل (A4 · PDF) بالهوية الفاخرة الموحّدة
 *
 * ثلاثة قوالب على نفس الهوية (src/lib/print/luxury-document.ts):
 * 1. summary: ملخص تنفيذي — المؤشرات أولًا ثم الجدول.
 * 2. detailed: جدول تفصيلي متعدد الصفحات مع تكرار الترويسة.
 * 3. movement: كشف حركات — الرصيد الافتتاحي والوارد والصادر والختامي ثم الجدول.
 *
 * ما تغيّر عن القالب السابق:
 *  - تُطبع الأعمدة الظاهرة للمستخدم فقط (لا كل الأعمدة القابلة للتصدير) —
 *    كان الجدول يتجاوز عرض الورقة فيُقص، وتظهر أعمدة تكلفة مخفية.
 *  - القيم الخام (posted، cash…) تُترجم بنفس قاموس الشاشة.
 *  - الإجماليات من مؤشرات الخادم أولًا — لا «إجمالي صفحة» مضلل.
 *  - لا خط Mono لاتيني ولا أرقام بلا عزل — لا نص معكوس.
 *  - حذف «صفحة 1 من 1» الثابت وعبارة «جميع الحقوق محفوظة»؛ ترقيم الصفحات حقيقي.
 */

import { getCompanyCurrencySymbol } from "@/lib/format";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { formatFormalDateTime, formatAmountNumber } from "@/lib/format-preferences";
import { formatBusinessDateTime } from "@/lib/time/business-date";
import { openPrintWindow } from "@/lib/print/print-window";
import { reportValueLabel } from "../labels-ar";
import {
  companyFromProfile,
  densityFor,
  esc,
  luxuryCell,
  luxuryDocument,
  luxuryHeadCell,
  moneyHtml,
  num,
  orientationFor,
  renderKpis,
  renderLuxuryFooter,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  renderSignatures,
  type LuxuryAlign,
  type LuxuryKpi,
} from "@/lib/print/luxury-document";
import { serverTotalFor } from "./server-totals";
import type { ReportExportPayload } from "./types";
import type { ReportColumnDefinition } from "../types";

type TemplateType = "summary" | "detailed" | "movement";

const DOMAIN_KICKER: Record<string, string> = {
  sales: "تقارير المبيعات",
  purchases: "تقارير المشتريات",
  inventory: "تقارير المخزون",
  customers: "تقارير العملاء",
  suppliers: "تقارير الموردين",
  operations_audit: "تقارير الرقابة والتدقيق",
};

const fmtQty = (v: unknown) =>
  Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 3 });

function colAlign(col: ReportColumnDefinition): LuxuryAlign {
  if (col.align === "center") return "center";
  if (["money", "money_pair", "quantity", "percentage"].includes(col.dataType)) return "end";
  return "start";
}

/** الأعمدة المطبوعة: ما يراه المستخدم، وإلا الافتراضية — لا أعمدة مخفية. */
export function resolvePrintColumns(payload: ReportExportPayload): ReportColumnDefinition[] {
  const exportable = payload.definition.columns.filter(
    (c) => c.exportable !== false && c.dataType !== "action_link",
  );
  if (payload.visibleColumnKeys && payload.visibleColumnKeys.length) {
    const wanted = new Set(payload.visibleColumnKeys);
    const picked = exportable.filter((c) => wanted.has(c.key));
    if (picked.length) return picked;
  }
  const defaults = exportable.filter((c) => c.defaultVisible !== false || c.essential);
  return defaults.length ? defaults : exportable;
}

function cellHtml(
  val: unknown,
  col: ReportColumnDefinition,
  row: Record<string, unknown>,
  currencySymbol: string,
): string | null {
  if (val === undefined || val === null || val === "") return null;
  switch (col.dataType) {
    case "money": {
      const n = Number(val);
      return Number.isNaN(n) ? null : moneyHtml(formatAmountNumber(n), col.unit || currencySymbol);
    }
    case "money_pair": {
      const n = Number(val);
      if (Number.isNaN(n)) return null;
      const cur = String((col.currencyKey ? row[col.currencyKey] : "") ?? "")
        .trim()
        .toUpperCase();
      return moneyHtml(formatAmountNumber(n), cur || col.unit || currencySymbol);
    }
    case "quantity":
      return col.unit ? moneyHtml(fmtQty(val), col.unit) : num(fmtQty(val));
    case "percentage":
      return num(`${formatAmountNumber(Number(val || 0), { maxDecimals: 2 })}%`);
    case "date": {
      const s = String(val);
      return num(s.includes("T") ? s.split("T")[0] : s);
    }
    case "datetime":
      return num(formatBusinessDateTime(String(val)).full);
    default:
      return null;
  }
}

function filterSummary(payload: ReportExportPayload): string {
  const parts: string[] = [];
  for (const f of payload.definition.filters ?? []) {
    if (f.controlType === "date_range") continue;
    const v = payload.appliedFilters?.[f.key];
    if (v === undefined || v === null || v === "" || v === "all") continue;
    if (Array.isArray(v) && !v.length) continue;
    const label =
      payload.appliedFilters?.[`${f.key}Label`] ?? payload.appliedFilters?.[`${f.key}_label`];
    if (label) parts.push(`${f.labelAr}: ${label}`);
  }
  return parts.join(" · ");
}

export function generateReportPrintHtml(
  payload: ReportExportPayload,
  templateType: TemplateType = "detailed",
): string {
  const {
    definition,
    rows,
    metrics,
    appliedFilters,
    currencySymbol = getCompanyCurrencySymbol(),
  } = payload;
  const lang = "ar" as const;
  const company = companyFromProfile(getCachedCompanyProfile());
  const cols = resolvePrintColumns(payload);
  const title = payload.titleAr || definition.titleAr;

  // ── المؤشرات ──
  const kpis: LuxuryKpi[] = (definition.metrics ?? [])
    .filter((m) => metrics[m.key] !== undefined && metrics[m.key] !== null)
    .map((m) => {
      const val = Number(metrics[m.key]);
      const html =
        m.format === "money"
          ? moneyHtml(formatAmountNumber(val), currencySymbol)
          : m.format === "percentage"
            ? num(`${val.toFixed(2)}%`)
            : m.format === "quantity"
              ? num(fmtQty(val))
              : num(val.toLocaleString("en-US"));
      return { label: m.labelAr, html };
    });

  const movementKpis: LuxuryKpi[] =
    templateType === "movement"
      ? [
          { label: "الرصيد الافتتاحي", html: num(fmtQty(metrics.openingBalance)) },
          { label: "إجمالي الوارد (+)", html: num(fmtQty(metrics.totalInbound)), tone: "pos" },
          { label: "إجمالي الصادر (−)", html: num(fmtQty(metrics.totalOutbound)), tone: "neg" },
          ...(metrics.netMovement !== undefined && metrics.netMovement !== null ? [{ label: "صافي الحركة", html: num(fmtQty(metrics.netMovement)) }] : []),
          { label: "الرصيد الختامي", html: num(fmtQty(metrics.closingBalance)), tone: "ink" },
        ]
      : [];
  const movementKeys = new Set([
    "openingBalance",
    "totalInbound",
    "totalOutbound",
    "netMovement",
    "closingBalance",
  ]);
  const visibleMetrics = (definition.metrics ?? []).filter(
    (m) => metrics[m.key] !== undefined && metrics[m.key] !== null,
  );
  const extraKpis =
    templateType === "movement"
      ? kpis.filter((_, i) => !movementKeys.has(visibleMetrics[i]?.key))
      : kpis;

  // ── الجدول ──
  const head = `<tr><th style="text-align:center">م</th>${cols
    .map((c) => luxuryHeadCell(c.labelAr, lang, colAlign(c)))
    .join("")}</tr>`;

  const body = rows.length
    ? rows
        .map(
          (row, idx) =>
            `<tr><td class="idx" style="text-align:center">${num(idx + 1)}</td>${cols
              .map((col) => {
                const val = row[col.key];
                const html = cellHtml(val, col, row, currencySymbol);
                const text =
                  val === undefined || val === null || val === ""
                    ? "—"
                    : reportValueLabel(col.key, val, col.valueMap);
                const numeric = html !== null;
                return luxuryCell(text, {
                  lang,
                  align: colAlign(col),
                  numeric,
                  html: html ?? undefined,
                  className: col.essential && !numeric ? "strong" : undefined,
                });
              })
              .join("")}</tr>`,
        )
        .join("")
    : `<tr><td class="empty" colspan="${cols.length + 1}">لا توجد بيانات ضمن الفترة والتصفية المحددة</td></tr>`;

  const hasAggregates = cols.some((c) => c.aggregate && c.aggregate !== "none");
  let totals = "";
  if (hasAggregates && rows.length > 0) {
    const firstAgg = cols.findIndex((c) => c.aggregate && c.aggregate !== "none");
    const span = Math.max(1, firstAgg + 1);
    totals = `<tfoot><tr class="lx-total"><td class="lx-total-label" colspan="${span}">الإجمالي</td>${cols
      .slice(span - 1)
      .map((col) => {
        if (col.aggregate === "sum") {
          const server = serverTotalFor(col.key, metrics);
          const sum = server ?? rows.reduce((acc, r) => acc + (Number(r[col.key]) || 0), 0);
          const html =
            col.dataType === "quantity"
              ? num(fmtQty(sum))
              : col.dataType === "percentage"
                ? num(`${formatAmountNumber(sum, { maxDecimals: 2 })}%`)
                : moneyHtml(formatAmountNumber(sum), col.unit || currencySymbol);
          return luxuryCell("", { lang, align: colAlign(col), numeric: true, html });
        }
        if (col.aggregate === "count")
          return luxuryCell("", {
            lang,
            align: colAlign(col),
            numeric: true,
            html: num(rows.length),
          });
        return "<td></td>";
      })
      .join("")}</tr></tfoot>`;
  }

  const period =
    payload.dateRangeText ||
    (appliedFilters?.startDate || appliedFilters?.endDate
      ? `من ${appliedFilters.startDate || "البداية"} إلى ${appliedFilters.endDate || "اليوم"}`
      : "كل الفترات");

  const costNotice =
    payload.costBasisNotice && payload.costBasisNotice !== "ACTUAL"
      ? `<div class="lx-notice"><div><b>ملاحظة التكلفة:</b> ${
          payload.costBasisNotice === "REFERENCE_ONLY"
            ? "التكاليف في هذا التقرير مرجعية تقديرية وليست تكلفة فعلية."
            : "بعض التكاليف في هذا التقرير مرجعية تقديرية."
        }</div></div>`
      : "";

  const issued = formatFormalDateTime(new Date()).full;
  const tableHtml = `${renderSectionTitle(templateType === "movement" ? "سجل الحركات" : "تفاصيل التقرير", lang, definition.rowGrainAr ? `كل سطر يمثل: ${definition.rowGrainAr}` : undefined)}
  <table class="lx-table"><thead>${head}</thead><tbody>${body}</tbody>${totals}</table>`;

  const kpiBlock =
    templateType === "movement"
      ? renderKpis(movementKpis, lang) + renderKpis(extraKpis, lang)
      : renderKpis(kpis.slice(0, 8), lang);

  const bodyHtml = `
  ${renderLuxuryHeader({ lang, company, title, kicker: DOMAIN_KICKER[definition.domain] ?? "تقرير" })}
  ${renderMetaRibbon(
    [
      { label: "الفترة", value: period },
      { label: "التصفية", value: filterSummary(payload) },
      { label: "العملة", value: currencySymbol },
      { label: "عدد السجلات", value: String(rows.length) },
    ],
    lang,
  )}
  ${costNotice}
  ${kpiBlock}
  ${tableHtml}
  ${templateType === "summary" ? "" : renderSignatures(lang, ["المحاسب المسؤول", "المراجع والمدقق الداخلي", "اعتماد المدير العام"])}
  ${renderLuxuryFooter({ lang, company, issuedAt: issued })}`;

  const colCount = cols.length + 1;
  return luxuryDocument({
    lang,
    title: `${title}${company.name ? ` - ${company.name}` : ""}`,
    body: bodyHtml,
    density: densityFor(colCount),
    orientation: orientationFor(colCount),
  });
}

export function printReportDocument(
  payload: ReportExportPayload,
  templateType: TemplateType = "detailed",
): void {
  const html = generateReportPrintHtml(payload, templateType);
  openPrintWindow(html, { title: payload.titleAr || payload.definition.titleAr });
}
