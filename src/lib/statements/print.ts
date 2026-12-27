/**
 * Statement Print — نقطة دخول طباعة كشوف الحساب وكشف الديون (A4 · PDF)
 *
 * ⚠️ لا يحسب أي رقم. يستهلك StatementResult + StatementLayout فقط.
 * التصميم من الهوية الفاخرة الموحّدة: src/lib/print/luxury-document.ts
 */

import type {
  StatementCompanyInfo,
  StatementPrintOptions,
  DebtsSummaryRow,
} from "./print-sections";
import {
  debtsTotals,
  printableColumns,
  renderDebtsTable,
  renderEntityCard,
  renderFilterAndWarnings,
  renderIntegrityWarning,
  renderTransactionsTable,
  statementKpis,
} from "./print-sections";
import { openPrintWindow } from "@/lib/print/print-window";
import { fmtAmount, fmtDate } from "./format";
import { STATEMENT_COMPANY } from "./company";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import {
  companyFromProfile,
  densityFor,
  luxuryDocument,
  moneyHtml,
  num,
  orientationFor,
  renderKpis,
  renderLuxuryFooter,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  renderSignatures,
  bidiText,
  type LuxuryCompany,
} from "@/lib/print/luxury-document";

export type { StatementPrintOptions, DebtsSummaryRow, StatementCompanyInfo };

/** ملف المنشأة مصدر الحقيقة؛ بيانات الكشف احتياط فقط. */
function mergedCompany(company: StatementCompanyInfo): LuxuryCompany {
  const profile = companyFromProfile(getCachedCompanyProfile());
  return {
    ...profile,
    name: profile.name || company.name,
    address: profile.address || company.address || null,
    phone: profile.phone || company.phone || null,
    taxNumber: profile.taxNumber || company.taxNumber || null,
    logoUrl: profile.logoUrl || company.logoUrl || null,
  };
}

/** ملاحظة التذييل الافتراضية تخاطب المستخدم عن نافذة الطباعة — لا تُطبع. */
function usefulFooterNote(note: string | undefined): string | undefined {
  const n = (note ?? "").trim();
  if (!n || n.includes("الطباعة") || n.toLowerCase().includes("print dialog")) return undefined;
  return n;
}

export function buildStatementHtml(options: StatementPrintOptions): string {
  const {
    result,
    layout,
    lang,
    currencySymbol,
    includeOpeningRow = true,
    titleOverride,
    debtsSummary,
    extraFooter,
  } = options;
  const ar = lang === "ar";
  const company = mergedCompany(options.company ?? STATEMENT_COMPANY);
  const title = titleOverride?.trim() || layout.title || (ar ? "كشف حساب" : "Account statement");
  const isDebtsMode = Array.isArray(debtsSummary);

  const header = renderLuxuryHeader({
    lang,
    company,
    title,
    kicker: layout.subtitle,
    showLogo: layout.header.showLogo,
    showAddress: layout.header.showAddress,
    showPhone: layout.header.showPhone,
    showTaxNumber: layout.header.showTaxNumber,
    extraLine: layout.header.customLine || undefined,
  });

  const issued = fmtDate(result.generatedAt, lang);
  let content: string;
  let colCount: number;

  if (isDebtsMode) {
    const rows = debtsSummary as DebtsSummaryRow[];
    const t = debtsTotals(rows);
    colCount = 8;
    content = `
    ${renderMetaRibbon(
      [
        { label: ar ? "الفترة" : "Period", value: result.period.label },
        { label: ar ? "العملة" : "Currency", value: currencySymbol },
        { label: ar ? "عدد الجهات" : "Parties", value: String(rows.length) },
      ],
      lang,
    )}
    ${renderKpis(
      [
        {
          label: ar ? "إجمالي المديونية" : "Total debt",
          html: moneyHtml(fmtAmount(t.total), currencySymbol),
        },
        {
          label: ar ? "المدفوع" : "Paid",
          html: moneyHtml(fmtAmount(t.paid), currencySymbol),
          tone: "pos",
        },
        {
          label: ar ? "المتبقي المستحق" : "Outstanding",
          html: moneyHtml(fmtAmount(t.remaining), currencySymbol),
          tone: "ink",
        },
      ],
      lang,
    )}
    ${renderSectionTitle(ar ? "تفاصيل المديونيات" : "Debt details", lang)}
    ${renderDebtsTable(rows, lang)}`;
  } else {
    const columns = printableColumns(result, layout, lang);
    colCount = columns.length;
    const entityCard = renderEntityCard(result, currencySymbol, lang);
    content = `
    ${renderMetaRibbon(
      [
        {
          label: ar ? "الحساب" : "Account",
          html: result.entity ? bidiText(result.entity.name, lang) : undefined,
        },
        { label: ar ? "الفترة" : "Period", value: result.period.label },
        { label: ar ? "التصفية" : "Filter", value: result.filterDescription ?? undefined },
        { label: ar ? "عدد الحركات" : "Entries", html: num(result.countedRows) },
        { label: ar ? "العملة" : "Currency", value: currencySymbol },
      ],
      lang,
    )}
    ${renderIntegrityWarning(result, lang)}
    ${renderFilterAndWarnings(result, lang)}
    ${layout.showSummaryCards ? renderKpis(statementKpis(result, currencySymbol, lang), lang) : ""}
    ${entityCard && layout.showSummaryCards ? entityCard : ""}
    ${renderSectionTitle(ar ? "تفاصيل الحركات" : "Movements", lang)}
    ${renderTransactionsTable(result, layout, lang, includeOpeningRow, columns)}`;
  }

  const notes =
    layout.showNotes && layout.notesText?.trim()
      ? `<div class="lx-notes"><b>${ar ? "ملاحظات" : "Notes"}:</b> ${bidiText(layout.notesText, lang)}</div>`
      : "";

  const footNote = [usefulFooterNote(layout.footerNote), extraFooter?.trim()]
    .filter(Boolean)
    .join(" · ");

  const body = `
  ${header}
  ${content}
  ${notes}
  ${layout.showSignatures ? renderSignatures(lang, ar ? ["المحاسب المسؤول", "المراجع والمدقق", "المدير العام"] : undefined) : ""}
  ${renderLuxuryFooter({ lang, company, issuedAt: issued, note: footNote || undefined })}`;

  return luxuryDocument({
    lang,
    title: `${title}${result.entity ? ` - ${result.entity.name}` : ""}`,
    body,
    density: densityFor(colCount),
    orientation: orientationFor(colCount),
  });
}

/** بناء وطباعة الكشف في خطوة واحدة */
export function printStatementDocument(options: StatementPrintOptions): void {
  const html = buildStatementHtml(options);
  const title = options.titleOverride?.trim() || options.layout.title;
  openPrintWindow(html, {
    title: options.result.entity ? `${title} - ${options.result.entity.name}` : title,
  });
}
