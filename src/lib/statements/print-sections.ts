/**
 * Statement Print Template — أقسام كشوف الحساب بالهوية الفاخرة الموحّدة
 *
 * ⚠️ لا يحسب أي رقم. يستهلك StatementResult + StatementLayout فقط.
 *
 * ما تغيّر عن القالب السابق:
 *  - كل التنسيق من src/lib/print/luxury-document.ts (لا CSS مستقل).
 *  - الأرقام والتواريخ معزولة LTR داخل النص العربي — لا انعكاس.
 *  - بطاقة الجهة وملخص الفترة يظهران في الطباعة (كانا مفقودين).
 *  - الأعمدة الاختيارية الفارغة في كل الحركات تُحذف تلقائيًا حتى لا يضيق
 *    الجدول وتُقص النصوص.
 *  - حُذف «الفرع الرئيسي» الثابت وتذييل علامة البرنامج ونقاط الملاحظات الفارغة.
 */

import type { StatementCompanyInfo } from "./company";
import {
  directionLabel,
  fmtAmount,
  fmtDate,
  fmtOrDash,
  fmtSignedAmount,
  detailCellText,
  paymentMethodLabel,
} from "./format";
import { kindLabel } from "./engine";
import type { StatementColumn, StatementFieldKey, StatementLayout, StatementResult } from "./types";
import {
  bidiText,
  esc,
  luxuryCell,
  luxuryHeadCell,
  moneyHtml,
  num,
  type LuxuryKpi,
  type LuxuryLang,
} from "@/lib/print/luxury-document";

export type { StatementCompanyInfo };

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface DebtsSummaryRow {
  /** اسم الجهة */
  party: string;
  phone?: string | null;
  /** إجمالي المديونية */
  total: number;
  /** المدفوع */
  paid: number;
  /** المتبقي */
  remaining: number;
  /** تاريخ آخر حركة */
  lastMovement?: string | null;
  /** عمر الدين بالأيام */
  ageDays?: number | null;
}

export interface StatementPrintOptions {
  result: StatementResult;
  layout: StatementLayout;
  lang: "ar" | "en";
  /** رمز العملة — يُمرَّر صريحًا لتجنب كاش localStorage في نافذة جديدة */
  currencySymbol: string;
  company?: StatementCompanyInfo;
  /** إظهار رصيد افتتاحي كسطر أول */
  includeOpeningRow?: boolean;
  /** عنوان مخصص يُطغى على عنوان القالب */
  titleOverride?: string;
  /** كشف الديون: جدول مجمّع بدل حركات */
  debtsSummary?: DebtsSummaryRow[];
  /** نص إضافي في التذييل */
  extraFooter?: string;
}

type Row = StatementResult["transactions"][number];

// ---------------------------------------------------------------------------
// Entity + Summary
// ---------------------------------------------------------------------------

function entityTypeLabel(type: string, ar: boolean): string {
  if (type === "supplier") return ar ? "مورد" : "Supplier";
  if (type === "cash") return ar ? "صندوق / بنك" : "Cash / Bank";
  return ar ? "عميل" : "Customer";
}

/** بطاقة بيانات الجهة — الاسم والتواصل والحد الائتماني. */
export function renderEntityCard(
  result: StatementResult,
  currencySymbol: string,
  lang: LuxuryLang,
): string {
  const ar = lang === "ar";
  const entity = result.entity;
  if (!entity) return "";
  const rows: { k: string; v: string }[] = [
    { k: ar ? "الاسم" : "Name", v: bidiText(entity.name, lang) },
    { k: ar ? "نوع الحساب" : "Account type", v: esc(entityTypeLabel(entity.type, ar)) },
  ];
  if (entity.phone) rows.push({ k: ar ? "الهاتف" : "Phone", v: num(entity.phone) });
  if (entity.email) rows.push({ k: ar ? "البريد" : "Email", v: num(entity.email) });
  if (entity.address)
    rows.push({ k: ar ? "العنوان" : "Address", v: bidiText(entity.address, lang) });
  if (entity.creditLimit !== null && entity.creditLimit > 0)
    rows.push({
      k: ar ? "الحد الائتماني" : "Credit limit",
      v: moneyHtml(fmtAmount(entity.creditLimit), currencySymbol),
    });

  return `<div class="lx-card">
    <div class="lx-card-h">${ar ? "بيانات الحساب" : "Account details"}</div>
    <div class="lx-card-b">${rows
      .map(
        (r) =>
          `<div class="lx-kv"><span class="k">${esc(r.k)}</span><span class="v">${r.v}</span></div>`,
      )
      .join("")}</div>
  </div>`;
}

/** مؤشرات الفترة: افتتاحي · مدين · دائن · ختامي مع اتجاهه. */
export function statementKpis(
  result: StatementResult,
  currencySymbol: string,
  lang: LuxuryLang,
): LuxuryKpi[] {
  const ar = lang === "ar";
  const isCash = result.entityType === "cash";
  const isNegCashClosing = isCash && Number(result.closingBalance ?? 0) < -0.004;
  return [
    {
      label: ar ? "الرصيد الافتتاحي" : "Opening balance",
      html: moneyHtml(fmtAmount(result.openingBalance), currencySymbol),
    },
    {
      label: isCash ? (ar ? "إجمالي الوارد (مدين)" : "Total inflow (debit)") : ar ? "إجمالي المدين" : "Total debit",
      html: moneyHtml(fmtAmount(result.totalDebit), currencySymbol),
      tone: isCash ? "pos" : "neg",
    },
    {
      label: isCash ? (ar ? "إجمالي الصادر (دائن)" : "Total outflow (credit)") : ar ? "إجمالي الدائن" : "Total credit",
      html: moneyHtml(fmtAmount(result.totalCredit), currencySymbol),
      tone: isCash ? "neg" : "pos",
    },
    {
      label: ar ? "الرصيد الختامي" : "Closing balance",
      html: moneyHtml(fmtAmount(result.closingBalance), currencySymbol),
      hint: directionLabel(
        result.direction,
        result.entityType,
        lang,
        result.entity?.treasuryKind,
      ),
      tone: isNegCashClosing ? "warn" : "ink",
    },
  ];
}

// ---------------------------------------------------------------------------
// Notices — مختصرة: سطر واحد واضح بدل فقرة طويلة
// ---------------------------------------------------------------------------

export function renderIntegrityWarning(result: StatementResult, lang: LuxuryLang): string {
  if (!result.integrity.hasGap) return "";
  const ar = lang === "ar";
  const diff = result.integrity.difference ?? 0;
  const status = result.integrity.status ?? "unclassified";
  const reasons: Record<string, [string, string]> = {
    sign_inversion_suspected: [
      "اشتباه انعكاس إشارة الرصيد — افحص طبيعة القيود قبل أي إعادة احتساب.",
      "Suspected sign inversion — audit entries before recalculating.",
    ],
    ledger_empty: [
      "الدفتر فارغ مع رصيد مخزَّن غير صفري — تحقّق من الأرصدة الافتتاحية.",
      "Ledger empty with non-zero cached balance — check opening balances.",
    ],
    orphan_reference: [
      "مراجع دفترية غير مرتبطة بمستندات قائمة.",
      "Ledger references missing source documents.",
    ],
    missing_document_movement: [
      "مستندات قائمة بلا قيد مقابل في الدفتر.",
      "Documents missing matching ledger entries.",
    ],
    gl_mismatch: ["فرق مع حساب الأستاذ العام.", "Mismatch against the general ledger."],
  };
  const key = result.integrity.signInversionSuspected ? "sign_inversion_suspected" : status;
  const reason = reasons[key] ?? [
    "يُنصح بمراجعة تقرير المطابقة قبل أي تعديل.",
    "Review the reconciliation report before adjusting.",
  ];
  return `<div class="lx-notice bad"><div>
    <b>${ar ? "تنبيه مطابقة:" : "Reconciliation:"}</b>
    ${ar ? "رصيد الدفتر" : "Ledger"} ${num(fmtAmount(result.integrity.ledgerBalance))}
    ${ar ? "مقابل المخزَّن" : "vs cached"} ${num(fmtAmount(result.integrity.cachedBalance ?? 0))}
    — ${ar ? "الفرق" : "diff"} ${num(fmtSignedAmount(diff))}. ${esc(ar ? reason[0] : reason[1])}
  </div></div>`;
}

export function renderFilterAndWarnings(result: StatementResult, lang: LuxuryLang): string {
  const ar = lang === "ar";
  if (!(result.partialData && result.warnings && result.warnings.length)) return "";
  return `<div class="lx-notice"><div><b>${ar ? "بيانات مساندة جزئية:" : "Partial data:"}</b> ${result.warnings
    .map((w) => bidiText(w, lang))
    .join(" · ")}</div></div>`;
}

// ---------------------------------------------------------------------------
// Transactions table
// ---------------------------------------------------------------------------

const ALWAYS_KEEP = new Set(["index", "date", "kind", "description", "debit", "credit", "balance"]);
const NUMERIC_KEYS = new Set(["index", "date", "reference", "debit", "credit", "balance"]);

function cellText(
  column: { key: string },
  row: Row,
  entityType: StatementResult["entityType"],
  lang: LuxuryLang,
): string {
  switch (column.key) {
    case "index":
      return String(row.index);
    case "date":
      return fmtDate(row.occurredAt, lang);
    case "reference":
      return row.reference ?? "—";
    case "kind":
      return kindLabel(row.kind, entityType, lang);
    case "description":
      return row.description ?? "—";
    case "debit":
      return fmtOrDash(row.debit);
    case "credit":
      return fmtOrDash(row.credit);
    case "balance":
      return fmtAmount(row.runningBalance);
    case "paymentMethod":
      return paymentMethodLabel(row.meta?.paymentMethod as string | undefined, lang);
    default:
      return detailCellText(row, column.key as StatementFieldKey, lang);
  }
}

const isEmptyText = (s: string) => {
  const t = s.trim();
  return !t || t === "—" || t === "-";
};

/** يحذف الأعمدة الاختيارية التي لا قيمة لها في أي حركة. */
export function printableColumns(
  result: StatementResult,
  layout: StatementLayout,
  lang: LuxuryLang,
): StatementColumn[] {
  return layout.columns.filter((c) => {
    if (ALWAYS_KEEP.has(c.key)) return true;
    if (!result.transactions.length) return false;
    return result.transactions.some((r) => !isEmptyText(cellText(c, r, result.entityType, lang)));
  });
}

function cellClass(
  key: string,
  entityType: StatementResult["entityType"],
  runningBalance?: number,
): string | undefined {
  const isCash = entityType === "cash";
  if (key === "debit") return isCash ? "inflow" : "debit";
  if (key === "credit") return isCash ? "outflow" : "credit";
  if (key === "balance") {
    return isCash && typeof runningBalance === "number" && runningBalance < -0.004
      ? "strong warn-bal"
      : "strong";
  }
  if (key === "index") return "idx";
  return undefined;
}

export function renderTransactionsTable(
  result: StatementResult,
  layout: StatementLayout,
  lang: LuxuryLang,
  includeOpeningRow: boolean,
  columns: StatementColumn[] = printableColumns(result, layout, lang),
): string {
  const ar = lang === "ar";
  const isCash = result.entityType === "cash";
  const head = columns
    .map((c) => {
      let label = c.label;
      if (isCash && c.key === "debit") label = ar ? "الوارد (مدين)" : "Inflow (debit)";
      else if (isCash && c.key === "credit") label = ar ? "الصادر (دائن)" : "Outflow (credit)";
      return luxuryHeadCell(label, lang, c.align);
    })
    .join("");
  const cell = (c: StatementColumn, text: string, extra?: string, balanceVal?: number) =>
    luxuryCell(text, {
      lang,
      align: c.align,
      numeric: NUMERIC_KEYS.has(c.key) ? !isEmptyText(text) : undefined,
      className: [cellClass(c.key, result.entityType, balanceVal), extra].filter(Boolean).join(" ") || undefined,
    });

  const openingRow =
    includeOpeningRow && layout.showOpeningRow
      ? `<tr class="lx-opening">${columns
          .map((c) => {
            let text = "";
            if (c.key === "kind") text = kindLabel("opening", result.entityType, lang);
            else if (c.key === "description")
              text = ar ? "رصيد ما قبل بداية الفترة" : "Balance before period start";
            else if (c.key === "date")
              text = result.period.from ? fmtDate(`${result.period.from}T00:00:00Z`, lang) : "";
            else if (c.key === "balance") text = fmtAmount(result.openingBalance);
            return text ? cell(c, text) : "<td></td>";
          })
          .join("")}</tr>`
      : "";

  const bodyRows = result.transactions
    .map((row) => {
      const info = row.sourceKind === "informational";
      return `<tr${info ? ' class="lx-info"' : ""}>${columns
        .map((c) => {
          const text = cellText(c, row, result.entityType, lang);
          if (c.key === "kind" && info)
            return `<td style="text-align:${ar ? "right" : "left"}">${bidiText(text, lang)}<span class="lx-badge">${
              ar ? "معلوماتي" : "info"
            }</span></td>`;
          return cell(c, text, undefined, row.runningBalance);
        })
        .join("")}</tr>`;
    })
    .join("");

  const empty = result.transactions.length
    ? ""
    : `<tr><td class="empty" colspan="${columns.length}">${
        ar
          ? "لا توجد حركات مسجَّلة خلال الفترة المحددة"
          : "No movements recorded in the selected period"
      }</td></tr>`;

  let totals = "";
  if (layout.showTotalsRow && result.transactions.length) {
    const firstNum = columns.findIndex((c) => ["debit", "credit", "balance"].includes(c.key));
    const span = Math.max(1, firstNum);
    totals = `<tfoot><tr class="lx-total"><td class="lx-total-label" colspan="${span}">${
      ar ? "الإجمالي" : "Total"
    }</td>${columns
      .slice(span)
      .map((c) => {
        if (c.key === "debit") return cell(c, fmtAmount(result.totalDebit));
        if (c.key === "credit") return cell(c, fmtAmount(result.totalCredit));
        if (c.key === "balance") return cell(c, fmtAmount(result.closingBalance));
        return "<td></td>";
      })
      .join("")}</tr></tfoot>`;
  }

  const legend = result.transactions.some((r) => r.sourceKind === "informational")
    ? `<div class="lx-legend">${ar ? "الحركات الموسومة «معلوماتي» للتوضيح فقط ولا تدخل في المجاميع والأرصدة." : "Rows tagged “info” are excluded from totals."}</div>`
    : "";

  return `<table class="lx-table"><thead><tr>${head}</tr></thead><tbody>${openingRow}${bodyRows}${empty}</tbody>${totals}</table>${legend}`;
}

// ---------------------------------------------------------------------------
// Debts summary (كشف الديون)
// ---------------------------------------------------------------------------

function ageChip(days: number | null | undefined, lang: LuxuryLang): string {
  if (days === null || days === undefined) return "—";
  const cls = days <= 30 ? "ok" : days <= 90 ? "warn" : "bad";
  return `<span class="lx-chip ${cls}">${num(days)} ${lang === "ar" ? "يوم" : "d"}</span>`;
}

export function debtsTotals(rows: DebtsSummaryRow[]) {
  return rows.reduce(
    (acc, r) => ({
      total: acc.total + r.total,
      paid: acc.paid + r.paid,
      remaining: acc.remaining + r.remaining,
    }),
    { total: 0, paid: 0, remaining: 0 },
  );
}

export function renderDebtsTable(rows: DebtsSummaryRow[], lang: LuxuryLang): string {
  const ar = lang === "ar";
  const hasPhone = rows.some((r) => r.phone && r.phone.trim());
  const hasLast = rows.some((r) => r.lastMovement);
  const hasAge = rows.some((r) => r.ageDays !== null && r.ageDays !== undefined);
  const heads = [
    luxuryHeadCell(ar ? "م" : "#", lang, "center"),
    luxuryHeadCell(ar ? "الجهة" : "Party", lang, "start"),
    hasPhone ? luxuryHeadCell(ar ? "الهاتف" : "Phone", lang, "start") : "",
    luxuryHeadCell(ar ? "إجمالي المديونية" : "Total debt", lang, "end"),
    luxuryHeadCell(ar ? "المدفوع" : "Paid", lang, "end"),
    luxuryHeadCell(ar ? "المتبقي" : "Remaining", lang, "end"),
    hasLast ? luxuryHeadCell(ar ? "آخر حركة" : "Last movement", lang, "center") : "",
    hasAge ? luxuryHeadCell(ar ? "عمر الدين" : "Age", lang, "center") : "",
  ].join("");
  const colCount = 5 + Number(hasPhone) + Number(hasLast) + Number(hasAge);

  const body = rows.length
    ? rows
        .map(
          (r, i) => `<tr>
        ${luxuryCell(String(i + 1), { lang, align: "center", className: "idx" })}
        ${luxuryCell(r.party, { lang, align: "start", className: "strong" })}
        ${hasPhone ? luxuryCell(r.phone ?? "—", { lang, align: "start", numeric: !!r.phone }) : ""}
        ${luxuryCell(fmtAmount(r.total), { lang, align: "end", numeric: true })}
        ${luxuryCell(fmtAmount(r.paid), { lang, align: "end", numeric: true, className: "credit" })}
        ${luxuryCell(fmtAmount(r.remaining), { lang, align: "end", numeric: true, className: "debit" })}
        ${hasLast ? luxuryCell(r.lastMovement ? fmtDate(r.lastMovement, lang) : "—", { lang, align: "center" }) : ""}
        ${hasAge ? `<td style="text-align:center">${ageChip(r.ageDays, lang)}</td>` : ""}
      </tr>`,
        )
        .join("")
    : `<tr><td class="empty" colspan="${colCount}">${ar ? "لا توجد مديونيات مستحقة" : "No outstanding debts"}</td></tr>`;

  const t = debtsTotals(rows);
  const span = hasPhone ? 3 : 2;
  const totals = rows.length
    ? `<tfoot><tr class="lx-total"><td class="lx-total-label" colspan="${span}">${ar ? "الإجمالي" : "Total"}</td>
        ${luxuryCell(fmtAmount(t.total), { lang, align: "end", numeric: true })}
        ${luxuryCell(fmtAmount(t.paid), { lang, align: "end", numeric: true })}
        ${luxuryCell(fmtAmount(t.remaining), { lang, align: "end", numeric: true })}
        ${hasLast ? "<td></td>" : ""}${hasAge ? "<td></td>" : ""}</tr></tfoot>`
    : "";

  return `<table class="lx-table"><thead><tr>${heads}</tr></thead><tbody>${body}</tbody>${totals}</table>`;
}
