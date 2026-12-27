/**
 * Generic A4 report print document.
 *
 * Reusable for any report screen (Top products, Sales, Payment mix, Low
 * stock, …). It only renders what it is given — it never queries data and
 * never recalculates figures; the caller passes already-computed rows.
 *
 * Design rules enforced here:
 *  - A4 with real print margins (not preview-only padding).
 *  - RTL for Arabic, LTR for English.
 *  - Light, paper-appropriate colours regardless of the app's dark mode,
 *    because the printed page must stay readable on white paper.
 *  - Numeric cells are LTR-isolated so signs/separators never mirror.
 *  - `tr` and section blocks avoid breaking across pages, and the table
 *    header repeats on every printed page.
 */

import { openPrintWindow } from "./print-window";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import {
  alignCss,
  companyFromProfile,
  densityFor,
  esc,
  luxuryCell,
  luxuryDocument,
  luxuryHeadCell,
  nowStamp,
  orientationFor,
  renderKpis,
  renderLuxuryFooter,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  stripBidiMarks,
} from "./luxury-document";

export interface PrintTableColumn {
  /** Machine key, used only to look values up in the row object. */
  key: string;
  /** Human label, already translated. */
  label: string;
  align?: "start" | "center" | "end";
  numeric?: boolean;
}

export type PrintRow = Record<string, string | number | null | undefined>;

export interface PrintSection {
  title: string;
  /** Optional one-line note under the section title. */
  note?: string;
  columns: PrintTableColumn[];
  rows: PrintRow[];
  totals?: PrintRow;
  emptyLabel: string;
  /** Label placed in the leading (span) cell of the totals row. */
  totalsLabel?: string;
  /** Leading cells the totals row spans before the numeric columns. */
  totalsSpan?: number;
}

export interface PrintKpi {
  label: string;
  value: string;
  tone?: "pos" | "neg";
}

export interface ReportPrintOptions {
  lang: "ar" | "en";
  title: string;
  subtitle?: string;
  /** Pre-formatted period label. */
  period?: string;
  generatedAt?: string;
  systemName?: string;
  companyName?: string;
  kpis?: PrintKpi[];
  sections: PrintSection[];
  footerNote?: string;
}

function cellValue(row: PrintRow, key: string): string {
  const v = row[key];
  if (v === null || v === undefined || v === "") return "—";
  // Arabic locales prefix negatives with U+061C (Arabic Letter Mark), a strong
  // RTL character that drags the minus sign to the wrong end of an LTR cell.
  return stripBidiMarks(v);
}

function renderSection(s: PrintSection, lang: "ar" | "en"): string {
  const head = s.columns.map((c) => luxuryHeadCell(c.label, lang, c.align)).join("");
  const body = s.rows.length
    ? s.rows
        .map(
          (r) =>
            `<tr>${s.columns
              .map((c) =>
                luxuryCell(cellValue(r, c.key), {
                  lang,
                  align: c.align ?? (c.numeric ? "end" : "start"),
                  numeric: c.numeric,
                }),
              )
              .join("")}</tr>`,
        )
        .join("")
    : `<tr><td class="empty" colspan="${s.columns.length}">${esc(s.emptyLabel)}</td></tr>`;
  const span = s.totalsSpan ?? Math.max(0, s.columns.length - 1);
  const totals = s.totals
    ? `<tfoot><tr class="lx-total"><td class="lx-total-label" colspan="${Math.max(1, span)}" style="text-align:${alignCss(
        "start",
        lang,
      )}">${esc(s.totalsLabel ?? (lang === "ar" ? "الإجمالي" : "Total"))}</td>${s.columns
        .slice(Math.max(1, span))
        .map((c) => {
          const raw = (s.totals ?? {})[c.key];
          const text = raw === null || raw === undefined || raw === "" ? "" : stripBidiMarks(raw);
          return text
            ? luxuryCell(text, {
                lang,
                align: c.align ?? (c.numeric ? "end" : "start"),
                numeric: c.numeric,
              })
            : "<td></td>";
        })
        .join("")}</tr></tfoot>`
    : "";
  return `<section>
    ${renderSectionTitle(s.title, lang, s.note)}
    <table class="lx-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${totals}</table>
  </section>`;
}

export function buildReportHtml(options: ReportPrintOptions): string {
  const { lang, title, subtitle, period, generatedAt, kpis, sections, footerNote } = options;
  const ar = lang === "ar";
  const profile = getCachedCompanyProfile();
  // Company Profile is the single source of company identity — the report never
  // invents a name of its own.
  const company = companyFromProfile(profile);
  if (options.systemName) company.name = options.systemName;
  if (options.companyName && options.companyName !== company.name)
    company.legalName = options.companyName;

  const maxCols = Math.max(0, ...sections.map((s) => s.columns.length));
  const totalRows = sections.reduce((acc, s) => acc + s.rows.length, 0);

  const body = `
  ${renderLuxuryHeader({ lang, company, title, kicker: subtitle ?? (ar ? "تقرير" : "Report") })}
  ${renderMetaRibbon(
    [
      { label: ar ? "الفترة" : "Period", value: period },
      { label: ar ? "تاريخ الإعداد" : "Prepared", value: generatedAt ?? nowStamp() },
      { label: ar ? "عدد السجلات" : "Records", value: String(totalRows) },
    ],
    lang,
  )}
  ${renderKpis(
    kpis?.map((k) => ({ label: k.label, value: k.value, tone: k.tone })),
    lang,
  )}
  ${sections.map((s) => renderSection(s, lang)).join("")}
  ${renderLuxuryFooter({ lang, company, issuedAt: generatedAt ?? nowStamp(), note: footerNote })}`;

  return luxuryDocument({
    lang,
    title,
    body,
    density: densityFor(maxCols),
    orientation: orientationFor(maxCols),
  });
}

export function printReportDocument(options: ReportPrintOptions): void {
  openPrintWindow(buildReportHtml(options), { title: options.title });
}
