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

import { withCurrencySymbol } from "@/lib/format";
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
          ...(metrics.netMovement !== undefined && metrics.netMovement !== null
            ? [{ label: "صافي الحركة", html: num(fmtQty(metrics.netMovement)) }]
            : []),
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

export interface SingleReconciliationPrintInput {
  document: Record<string, any>;
  lines: Array<Record<string, any>>;
  accounting?: {
    entries: Array<{
      entry_number: string;
      entry_date: string;
      status: string;
      memo: string;
      total_debit: number;
      total_credit: number;
      is_balanced: boolean;
      currency_code: string;
      exchange_rate: number;
      lines: Array<{
        account_code: string;
        account_name_ar: string;
        debit: number;
        credit: number;
        memo?: string | null;
      }>;
    }>;
  } | null;
  concurrentMovements?: Array<{
    product_name?: string;
    movement_type: string;
    quantity: string | number;
    created_at: string;
    relation: "before" | "after";
    minutes_offset: number;
  }>;
  currencySymbol?: string;
  costHidden?: boolean;
}

export function generateSingleStockReconciliationPrintHtml(
  input: SingleReconciliationPrintInput,
): string {
  const lang = "ar" as const;
  const company = companyFromProfile(getCachedCompanyProfile());
  const doc = input.document;
  const currency = input.currencySymbol || getCompanyCurrencySymbol();
  const costHidden = Boolean(input.costHidden);
  const issued = formatFormalDateTime(new Date()).full;

  const kpis: LuxuryKpi[] = [
    { label: "عدد الأصناف", value: num(Number(doc.item_count ?? input.lines.length)), tone: "ink" },
    { label: "أصناف بعجز", value: num(Number(doc.shortage_count ?? 0)), tone: "neg" },
    { label: "أصناف بزيادة", value: num(Number(doc.surplus_count ?? 0)), tone: "pos" },
    { label: "أصناف مطابقة", value: num(Number(doc.matched_count ?? 0)), tone: "muted" },
  ];
  if (!costHidden) {
    kpis.push(
      {
        label: "قيمة العجز",
        value: `${withCurrencySymbol(formatAmountNumber(Number(doc.total_shortage_value ?? 0)), currency)}`,
        tone: "neg",
      },
      {
        label: "قيمة الزيادة",
        value: `${withCurrencySymbol(formatAmountNumber(Number(doc.total_surplus_value ?? 0)), currency)}`,
        tone: "pos",
      },
      {
        label: "صافي القيمة المالية",
        value: `${withCurrencySymbol(formatAmountNumber(Number(doc.net_value_variance ?? 0)), currency)}`,
        tone: "ink",
      },
    );
  }

  const headCols: Array<{ label: string; align: LuxuryAlign }> = [
    { label: "رمز الصنف", align: "start" },
    { label: "الصنف", align: "start" },
    { label: "الوحدة", align: "center" },
    { label: "رصيد النظام", align: "end" },
    { label: "العد الفعلي", align: "end" },
    { label: "الفرق", align: "end" },
    { label: "النوع", align: "center" },
    { label: "بعد التسوية", align: "end" },
  ];
  if (!costHidden) {
    headCols.push(
      { label: "تكلفة الوحدة", align: "end" },
      { label: "قيمة الفرق", align: "end" },
      { label: "مصدر التكلفة", align: "center" },
    );
  }
  headCols.push({ label: "السبب / ملاحظة", align: "start" });

  const cell = (text: string, align: LuxuryAlign, numeric = false) =>
    luxuryCell(text, { lang, align, numeric });
  const cellHtml = (html: string, align: LuxuryAlign, numeric = true) =>
    luxuryCell("", { lang, align, numeric, html });

  const rowsHtml = input.lines
    .map((l) => {
      const qtyVar = Number(l.qty_variance ?? 0);
      const vLabel = reportValueLabel("variance_type", l.variance_type);
      const uomText =
        l.count_uom_name && l.count_uom_name !== l.base_uom_name
          ? `${l.base_uom_name} (العد: ${l.count_uom_name} × ${l.uom_conversion_factor ?? 1})`
          : (l.base_uom_name ?? "—");
      const cells = [
        cell(String(l.sku ?? "—"), "start"),
        cell(String(l.product_name ?? "—"), "start"),
        cell(String(uomText), "center"),
        cell(
          l.system_qty === null || l.system_qty === undefined
            ? "غير متاح"
            : num(Number(l.system_qty)),
          "end",
          true,
        ),
        cell(
          l.counted_qty === null || l.counted_qty === undefined
            ? "غير متاح"
            : num(Number(l.counted_qty)),
          "end",
          true,
        ),
        cell(`${qtyVar > 0 ? "+" : ""}${num(qtyVar)}`, "end", true),
        cell(String(vLabel), "center"),
        cell(
          l.post_balance === null || l.post_balance === undefined
            ? "غير متاح"
            : num(Number(l.post_balance)),
          "end",
          true,
        ),
      ];
      if (!costHidden) {
        cells.push(
          cellHtml(moneyHtml(Number(l.unit_cost ?? 0)), "end"),
          cellHtml(moneyHtml(Number(l.value_variance ?? 0)), "end"),
          cell(String(reportValueLabel("valuation_source", l.valuation_source)), "center"),
        );
      }
      cells.push(cell(String(l.note || l.reason || "—"), "start"));
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");

  const linesTable = `
    ${renderSectionTitle("تفاصيل بنود الجرد والفروقات", lang)}
    <table class="lx-table">
      <thead><tr>${headCols.map((c) => luxuryHeadCell(c.label, lang, c.align)).join("")}</tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  let accountingHtml = "";
  if (!costHidden && input.accounting && input.accounting.entries.length > 0) {
    const entryBlocks = input.accounting.entries
      .map((je) => {
        const jRows = je.lines
          .map(
            (ln) => `<tr>
              ${cell(String(ln.account_code), "center")}
              ${cell(String(ln.account_name_ar), "start")}
              ${ln.debit > 0 ? cellHtml(moneyHtml(ln.debit), "end") : cell("—", "end")}
              ${ln.credit > 0 ? cellHtml(moneyHtml(ln.credit), "end") : cell("—", "end")}
              ${cell(String(ln.memo ?? "—"), "start")}
            </tr>`,
          )
          .join("");
        return `
          <div style="margin-top:10px;">
            <div style="font-size:11px;font-weight:700;margin-bottom:4px;">
              قيد رقم ${esc(je.entry_number)} — التاريخ: ${esc(je.entry_date)} — الحالة: ${esc(reportValueLabel("reconciliation_status", je.status))} — ${je.is_balanced ? "متوازن" : "غير متوازن"}
            </div>
            <table class="lx-table">
              <thead><tr>
                ${luxuryHeadCell("رقم الحساب", lang, "center")}
                ${luxuryHeadCell("اسم الحساب", lang, "start")}
                ${luxuryHeadCell("مدين", lang, "end")}
                ${luxuryHeadCell("دائن", lang, "end")}
                ${luxuryHeadCell("البيان", lang, "start")}
              </tr></thead>
              <tbody>${jRows}</tbody>
            </table>
          </div>
        `;
      })
      .join("");
    accountingHtml = `${renderSectionTitle("الأثر المحاسبي وقيود اليومية", lang)}${entryBlocks}`;
  }

  let concurrentHtml = "";
  if (input.concurrentMovements && input.concurrentMovements.length > 0) {
    const cRows = input.concurrentMovements
      .map(
        (m) => `<tr>
          ${cell(String(m.product_name ?? "—"), "start")}
          ${cell(String(reportValueLabel("movement_type", m.movement_type)), "center")}
          ${cell(num(Number(m.quantity)), "end", true)}
          ${cell(formatBusinessDateTime(m.created_at).full, "center")}
          ${cell(m.relation === "before" ? `قبل التسوية بـ ${m.minutes_offset} دقيقة` : `بعد التسوية بـ ${m.minutes_offset} دقيقة`, "center")}
        </tr>`,
      )
      .join("");
    concurrentHtml = `
      ${renderSectionTitle("حركات مخزنية قريبة زمنياً (±24 ساعة)", lang)}
      <table class="lx-table">
        <thead><tr>
          ${luxuryHeadCell("الصنف", lang, "start")}
          ${luxuryHeadCell("نوع الحركة", lang, "center")}
          ${luxuryHeadCell("الكمية", lang, "end")}
          ${luxuryHeadCell("التاريخ والوقت", lang, "center")}
          ${luxuryHeadCell("التوقيت النسبي", lang, "center")}
        </tr></thead>
        <tbody>${cRows}</tbody>
      </table>
    `;
  }

  const bodyHtml = `
    ${renderLuxuryHeader({ lang, company, title: `محضر تسوية وجرد مخزني — ${esc(doc.document_number ?? "")}`, kicker: "تقارير المخزون والجرد" })}
    ${renderMetaRibbon(
      [
        { label: "رقم الجرد", value: esc(doc.document_number ?? "—") },
        { label: "تاريخ الجرد", value: esc(doc.effective_date ?? "—") },
        { label: "وقت الترحيل", value: esc(formatBusinessDateTime(doc.created_at).full) },
        { label: "المستودع", value: esc(doc.warehouse_name ?? "—") },
        { label: "منفذ الجرد", value: esc(doc.created_by_name ?? "—") },
        { label: "الحالة", value: esc(reportValueLabel("reconciliation_status", doc.status)) },
        { label: "السبب", value: esc(doc.reason ?? "—") },
        { label: "العملة", value: esc(currency) },
      ],
      lang,
    )}
    ${doc.note ? `<div style="font-size:11px;margin:8px 0;padding:6px 10px;border:1px solid #e2e8f0;border-radius:6px;">ملاحظات: ${esc(doc.note)}</div>` : ""}
    ${renderKpis(kpis, lang)}
    ${linesTable}
    ${accountingHtml}
    ${concurrentHtml}
    ${renderSignatures(lang, ["منفذ الجرد", "المراجع والمدقق الداخلي", "اعتماد المدير العام"])}
    ${renderLuxuryFooter({ lang, company, issuedAt: issued })}
  `;

  return luxuryDocument({
    lang,
    title: `محضر جرد ${doc.document_number ?? ""}`,
    body: bodyHtml,
    density: densityFor(headCols.length),
    orientation: orientationFor(headCols.length),
  });
}

export function printSingleStockReconciliationDocument(
  input: SingleReconciliationPrintInput,
): void {
  const html = generateSingleStockReconciliationPrintHtml(input);
  openPrintWindow(html, { title: `محضر جرد ${input.document.document_number ?? ""}` });
}
