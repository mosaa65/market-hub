/**
 * Arabic PDF & Print System for Vortex ERP
 *
 * Since jsPDF doesn't natively support Arabic shaping/RTL well,
 * we use a hybrid approach:
 *   - For invoices: HTML print templates (already excellent Arabic support via browser fonts)
 *   - For PDF downloads: jsPDF with embedded Arabic font for simple text + autoTable
 *   - For reports: HTML print templates with Cairo/Amiri Google Fonts
 *
 * This module provides the unified PDF generation with Arabic font embedding.
 */
import type { PrintPaymentLine } from "@/lib/templates/types";

// Phase 5 Optimization: Dynamic lazy-loading of heavy PDF libraries
async function getPdfLibraries() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  return { jsPDF, autoTable };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface InvoiceLine {
  product: string;
  qty: number;
  price: number;
  total: number;
  /** Optional unit name (كيس، كرتون…) shown next to the quantity. */
  unit?: string;
  /** خصم البند بعملة المستند. */
  discount?: number;
  /** ضريبة البند بعملة المستند. */
  tax?: number;
  note?: string;
}

export interface InvoiceDoc {
  title: string;
  number: string;
  date: string;
  partyLabel: string;
  partyName: string;
  partyPhone?: string;
  balance?: number;
  warehouse?: string;
  payment?: string;
  status?: string;
  lines: InvoiceLine[];
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paid?: number;
  notes?: string;
  company?: {
    name?: string;
    address?: string;
    phone?: string;
    vat?: string;
    logo?: string;
    email?: string;
    footerContact?: string;
  };
  currency?: string;
  /** رمز ISO لعملة المستند — القوالب تشتق منه الرمز والتفقيط. */
  currencyCode?: string;
  /** 1 وحدة من عملة المستند = exchangeRate من الأساسية. */
  exchangeRate?: number;
  baseCurrencyCode?: string;
  /** أرجل السداد التفصيلية (مجزأ، بنك، محفظة). */
  payments?: PrintPaymentLine[];
  /** المسوّى من رصيد الطرف بعملة المستند. */
  advanceApplied?: number;
  /** الباقي المعاد للعميل. */
  change?: number;
  /** رصيد حساب الطرف بعد المستند. */
  partyBalanceAfter?: number;
  relatedRef?: string;
}

export interface ReportColumn {
  key: string;
  header: string;
  align?: "left" | "center" | "right";
  width?: number;
  format?: "money" | "number" | "text";
}

export interface ReportPrintData {
  title: string;
  subtitle?: string;
  date?: string;
  periodLabel?: string;
  columns: ReportColumn[];
  rows: Record<string, string | number>[];
  totalsRow?: Record<string, string | number>;
  summaryCards?: { label: string; value: string; color?: string }[];
  company?: { name?: string; address?: string; phone?: string; vat?: string; email?: string };
  currency?: string;
  rtl?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(s: unknown) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ---------------------------------------------------------------------------
// Generate Invoice PDF & Print
// ---------------------------------------------------------------------------

import { printInvoice, Labels } from "./invoice-print";
import { formatAmountNumber, formatFormalDateTime } from "@/lib/format-preferences";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { openPrintWindow as openSharedPrintWindow } from "@/lib/print/print-window";
import {
  alignCss,
  bidiText,
  cleanLabel,
  companyFromProfile,
  currentReportIdentity,
  densityFor,
  isNumericText,
  luxuryCell,
  luxuryDocument,
  luxuryHeadCell,
  moneyHtml,
  num,
  orientationFor,
  renderKpis,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSignatures,
  type LuxuryAlign,
  type LuxuryCompany,
  type LuxuryLang,
  type LuxuryTone,
} from "@/lib/print/luxury-document";

export function getDefaultArabicLabels(): Labels {
  return {
    invoice: "فاتورة مبيعات",
    date: "التاريخ",
    billTo: "العميل",
    warehouse: "المستودع",
    payment: "طريقة الدفع",
    status: "الحالة",
    product: "المنتج",
    qty: "الكمية",
    price: "السعر",
    total: "الإجمالي",
    subtotal: "المجموع الفرعي",
    tax: "الضريبة",
    discount: "الخصم",
    grandTotal: "الإجمالي النهائي",
    paid: "المدفوع",
    balance: "المتبقي",
    thanks: "شكرًا لتعاملكم معنا",
    poweredBy: "",
  };
}

export function generateInvoicePDF(doc: InvoiceDoc) {
  const labels = getDefaultArabicLabels();
  printInvoice(doc, "vortex-identity", labels, true);
}

async function generateInvoicePdfBlob(doc: InvoiceDoc) {
  const pdf = await generateInvoicePdfDoc(doc);
  return pdf.output("blob");
}

async function shareInvoicePDF(doc: InvoiceDoc) {
  const blob = await generateInvoicePdfBlob(doc);
  const file = new File([blob], `${doc.number}.pdf`, { type: "application/pdf" });

  if (navigator.share && typeof navigator.share === "function") {
    return navigator.share({
      title: `${doc.title} ${doc.number}`,
      text: `${doc.title} ${doc.number}`,
      files: [file],
    });
  }

  const labels = getDefaultArabicLabels();
  printInvoice(doc, "vortex-identity", labels, true);
  return Promise.resolve();
}

async function generateInvoicePdfDoc(doc: InvoiceDoc) {
  const { jsPDF, autoTable } = await getPdfLibraries();
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const w = pdf.internal.pageSize.getWidth();
  const cur = doc.currency ?? "";
  const m = (n: number) => `${cur} ${formatAmountNumber(Number(n))}`;
  const rtl = true;

  pdf.setFontSize(18).setFont("helvetica", "bold");
  pdf.text(doc.company?.name ?? "", rtl ? w - 14 : 14, 18, {
    align: rtl ? "right" : "left",
  });
  pdf.setFontSize(9).setFont("helvetica", "normal").setTextColor(120);
  if (doc.company?.address)
    pdf.text(doc.company.address, rtl ? w - 14 : 14, 24, { align: rtl ? "right" : "left" });
  if (doc.company?.phone)
    pdf.text(doc.company.phone, rtl ? w - 14 : 14, 29, { align: rtl ? "right" : "left" });
  if (doc.company?.vat)
    pdf.text(`VAT: ${doc.company.vat}`, rtl ? w - 14 : 14, 34, { align: rtl ? "right" : "left" });

  pdf.setFontSize(16).setFont("helvetica", "bold").setTextColor(0);
  pdf.text(doc.title, rtl ? w - 14 : 14, 18, { align: rtl ? "right" : "left" });
  pdf.setFontSize(10).setFont("helvetica", "normal").setTextColor(80);
  pdf.text(`${doc.number}`, rtl ? w - 14 : 14, 24, { align: rtl ? "right" : "left" });
  pdf.text(doc.date, rtl ? w - 14 : 14, 29, { align: rtl ? "right" : "left" });

  pdf.setDrawColor(220).line(14, 42, w - 14, 42);
  pdf.setFontSize(9).setTextColor(120);
  pdf.text(doc.partyLabel.toUpperCase(), rtl ? w - 14 : 14, 48, { align: rtl ? "right" : "left" });
  pdf.setFontSize(11).setTextColor(0).setFont("helvetica", "bold");
  pdf.text(doc.partyName, rtl ? w - 14 : 14, 53, { align: rtl ? "right" : "left" });
  pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(80);
  if (doc.warehouse)
    pdf.text(`${rtl ? "المستودع" : "Warehouse"}: ${doc.warehouse}`, rtl ? w - 14 : 14, 59, {
      align: rtl ? "right" : "left",
    });
  if (doc.payment)
    pdf.text(`${rtl ? "الدفع" : "Payment"}: ${doc.payment}`, rtl ? w - 14 : 14, 66, {
      align: rtl ? "right" : "left",
    });
  if (doc.status)
    pdf.text(`${rtl ? "الحالة" : "Status"}: ${doc.status}`, rtl ? w - 14 : 14, 73, {
      align: rtl ? "right" : "left",
    });

  autoTable(pdf, {
    startY: 82,
    head: [
      [
        rtl ? "م" : "#",
        rtl ? "المنتج" : "Product",
        rtl ? "الكمية" : "Qty",
        rtl ? "السعر" : "Price",
        rtl ? "الإجمالي" : "Total",
      ],
    ],
    body: doc.lines.map((l, i) => [
      String(i + 1),
      l.product,
      l.unit ? `${formatAmountNumber(Number(l.qty))} ${l.unit}` : String(l.qty),
      m(l.price),
      m(l.total),
    ]),
    theme: "striped",
    headStyles: { fillColor: [30, 30, 35], textColor: 255, fontSize: 9 },
    styles: { fontSize: 9, cellPadding: 2.5 },
    columnStyles: {
      0: { cellWidth: 12 },
      1: { halign: rtl ? "right" : "left" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
    },
  });

  const endY = (pdf as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 100;
  const tx = w - 14;
  const totRows: [string, string][] = [
    [rtl ? "المجموع" : "Subtotal", m(doc.subtotal)],
    [rtl ? "الضريبة" : "Tax", m(doc.tax)],
    [rtl ? "الخصم" : "Discount", m(doc.discount)],
    [rtl ? "الإجمالي" : "Total", m(doc.total)],
  ];
  if (doc.paid !== undefined)
    totRows.push(
      [rtl ? "المدفوع" : "Paid", m(doc.paid)],
      [rtl ? "المتبقي" : "Balance", m(doc.total - doc.paid)],
    );
  if (doc.exchangeRate && doc.exchangeRate !== 1 && doc.currencyCode)
    totRows.push([
      rtl ? "سعر الصرف" : "Exchange rate",
      `1 ${doc.currencyCode} = ${formatAmountNumber(doc.exchangeRate)} ${doc.baseCurrencyCode ?? ""}`.trim(),
    ]);

  pdf.setFontSize(10);
  totRows.forEach((r, i) => {
    const y = endY + 8 + i * 6;
    const bold = r[0] === (rtl ? "الإجمالي" : "Total") || r[0] === (rtl ? "المتبقي" : "Balance");
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setTextColor(bold ? 0 : 90);
    pdf.text(r[0], tx - 50, y, { align: "left" });
    pdf.text(r[1], tx, y, { align: "right" });
  });

  const fy = pdf.internal.pageSize.getHeight() - 12;
  pdf.setDrawColor(220).line(14, fy - 4, w - 14, fy - 4);
  pdf.setFontSize(8).setTextColor(140).setFont("helvetica", "normal");
  pdf.text(
    rtl
      ? "شكرًا لتعاملكم معنا — تم الإنشاء بواسطة Vortex ERP"
      : "Thank you for your business — Generated by Vortex ERP",
    w / 2,
    fy,
    { align: "center" },
  );

  return pdf;
}

// ---------------------------------------------------------------------------
// Print Report — الهوية الفاخرة الموحدة (src/lib/print/luxury-document.ts)
// ---------------------------------------------------------------------------

function luxuryCompanyFor(data: { company?: ReportPrintData["company"] }): LuxuryCompany {
  const profile = companyFromProfile(getCachedCompanyProfile());
  return {
    ...profile,
    name: profile.name || data.company?.name || "",
    address: profile.address || data.company?.address || null,
    phone: profile.phone || data.company?.phone || null,
    taxNumber: profile.taxNumber || data.company?.vat || null,
  };
}

/** يعرض التاريخ ISO بصيغة مقروءة بدل «2026-12-27T00:41:52.000Z». */
function readableDate(value: string | undefined, rtl: boolean): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatFormalDateTime(value, { isRtl: rtl }).full;
  return value;
}

function toneFromColor(color?: string): LuxuryTone | undefined {
  if (!color) return undefined;
  const c = color.toLowerCase();
  if (["#10b981", "#047857", "#059669", "#16a34a"].includes(c)) return "pos";
  if (["#f43f5e", "#ef4444", "#b91c1c", "#dc2626", "#e11d48"].includes(c)) return "neg";
  if (["#b8935a", "#f59e0b", "#d97706"].includes(c)) return "gold";
  return undefined;
}

export function buildPrintReportHtml(data: ReportPrintData): string {
  const rtl = data.rtl ?? true;
  const lang: LuxuryLang = rtl ? "ar" : "en";
  const cur = data.currency ?? "ر.ي";
  const company = luxuryCompanyFor(data);

  const identity = currentReportIdentity();
  const isNumericCol = (c: ReportColumn) => c.format === "money" || c.format === "number";
  // الأرقام في وسط الخلية مثل رأسها — أسهل قراءة في جداول القيود الضيقة.
  const align = (c: ReportColumn): LuxuryAlign =>
    isNumericCol(c) || c.align === "center" ? "center" : "start";
  // رمز العملة حسب إعداد الهوية: في آخر عمود مالي فقط (الرصيد الجاري عادةً)،
  // أو في كل الأعمدة المالية، أو بدونه (العملة مذكورة في شريط البيانات).
  const moneyKeys = data.columns.filter((c) => c.format === "money").map((c) => c.key);
  const unitFor = (c: ReportColumn): string | undefined => {
    if (identity.tableCurrency === "none") return undefined;
    if (identity.tableCurrency === "all") return cur;
    return c.key === moneyKeys[moneyKeys.length - 1] ? cur : undefined;
  };

  const render = (val: string | number | undefined, c: ReportColumn): string => {
    if (val === undefined || val === null || val === "")
      return luxuryCell("", { lang, align: align(c) });
    if (c.format === "money" && typeof val === "number")
      return luxuryCell("", {
        lang,
        align: align(c),
        numeric: true,
        html: moneyHtml(formatAmountNumber(val), unitFor(c)),
      });
    if (c.format === "number" && typeof val === "number")
      return luxuryCell("", {
        lang,
        align: align(c),
        numeric: true,
        html: num(val.toLocaleString("en-US")),
      });
    return luxuryCell(String(val), { lang, align: align(c) });
  };

  const head = data.columns.map((c) => luxuryHeadCell(c.header, lang, align(c))).join("");
  const body = data.rows.length
    ? data.rows
        .map((row) => `<tr>${data.columns.map((c) => render(row[c.key], c)).join("")}</tr>`)
        .join("")
    : `<tr><td class="empty" colspan="${data.columns.length}">${rtl ? "لا توجد بيانات للعرض" : "No data"}</td></tr>`;
  const totals = data.totalsRow
    ? `<tfoot><tr class="lx-total">${data.columns
        .map((c, i) => {
          const v = data.totalsRow![c.key];
          if (i === 0 && (v === undefined || v === ""))
            return `<td class="lx-total-label">${rtl ? "الإجمالي" : "Total"}</td>`;
          if (typeof v === "string" && !isNumericCol(c))
            return `<td class="lx-total-label" style="text-align:${alignCss(align(c), lang)}">${esc(v)}</td>`;
          if (v === undefined || v === null || v === "") return "<td></td>";
          return render(v, c);
        })
        .join("")}</tr></tfoot>`
    : "";

  const html = `
  ${renderLuxuryHeader({ lang, company, title: data.title, kicker: rtl ? "التقارير المالية" : "Financial reports" })}
  ${renderMetaRibbon(
    [
      {
        label: rtl ? "البيان" : "Scope",
        value: data.subtitle ? cleanLabel(data.subtitle, lang) : undefined,
      },
      { label: rtl ? "الفترة" : "Period", value: data.periodLabel },
      { label: rtl ? "التاريخ" : "Date", value: readableDate(data.date, rtl) },
      { label: rtl ? "العملة" : "Currency", value: cur },
      { label: rtl ? "عدد السجلات" : "Records", value: String(data.rows.length) },
    ],
    lang,
  )}
  ${renderKpis(
    data.summaryCards?.map((s) => ({
      label: s.label,
      // مبلغ بلا رمز عملة ← يُلحق رمز عملة التقرير (عدا بطاقات العدد والنسب).
      ...(isNumericText(s.value) && !/عدد|count|records|%|نسبة/i.test(`${s.label} ${s.value}`)
        ? { html: moneyHtml(String(s.value).trim(), cur) }
        : { value: s.value }),
      tone:
        toneFromColor(s.color) ??
        (/^(الرصيد|الرصيد الختامي|صافي|Balance)/.test(s.label.trim()) ? "gold" : undefined),
    })),
    lang,
  )}
  <table class="lx-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${totals}</table>
  ${renderSignatures(lang, rtl ? ["المحاسب المسؤول", "المراجع والمدقق", "المدير العام"] : undefined)}`;

  return luxuryDocument({
    lang,
    title: data.title,
    body: html,
    density: densityFor(data.columns.length),
    orientation: orientationFor(data.columns.length),
  });
}

export function printReport(data: ReportPrintData) {
  openSharedPrintWindow(buildPrintReportHtml(data), { title: data.title });
}

// ---------------------------------------------------------------------------
// Print Financial Statement (P&L / Balance Sheet style)
// ---------------------------------------------------------------------------

export interface FinancialStatementSection {
  title: string;
  items: { label: string; value: number; bold?: boolean; color?: string }[];
  total?: { label: string; value: number; color?: string };
}

export interface FinancialStatementData {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  sections: FinancialStatementSection[];
  grandTotal?: { label: string; value: number; color?: string };
  company?: { name?: string; address?: string; phone?: string; vat?: string; email?: string };
  currency?: string;
  rtl?: boolean;
  twoColumn?: boolean;
  columnTitles?: [string, string];
}

export function buildFinancialStatementHtml(data: FinancialStatementData): string {
  const rtl = data.rtl ?? true;
  const lang: LuxuryLang = rtl ? "ar" : "en";
  const cur = data.currency ?? "ر.ي";
  const m = (n: number) => moneyHtml(formatAmountNumber(Number(n)), cur);
  const company = luxuryCompanyFor(data);
  const colorStyle = (color?: string) => (color ? ` style="color:${esc(color)}"` : "");

  const renderSection = (sec: FinancialStatementSection) => `
    <div class="lx-fs">
      <div class="lx-fs-h">${bidiText(cleanLabel(sec.title, lang), lang)}</div>
      ${sec.items
        .map(
          (item) => `<div class="lx-fs-row${item.bold ? " bold" : ""}">
            <span class="lbl">${bidiText(cleanLabel(item.label, lang), lang)}</span><span class="dots"></span>
            <span class="amt"${colorStyle(item.color)}>${m(item.value)}</span></div>`,
        )
        .join("")}
      ${
        sec.total
          ? `<div class="lx-fs-total"><span>${bidiText(cleanLabel(sec.total.label, lang), lang)}</span><span${colorStyle(
              sec.total.color,
            )}>${m(sec.total.value)}</span></div>`
          : ""
      }
    </div>`;

  let content: string;
  if (data.twoColumn && data.sections.length >= 2) {
    const mid = Math.ceil(data.sections.length / 2);
    content = `<div class="lx-fs-cols">
      <div>${data.columnTitles ? `<div class="lx-fs-col-title">${esc(data.columnTitles[0])}</div>` : ""}${data.sections
        .slice(0, mid)
        .map(renderSection)
        .join("")}</div>
      <div>${data.columnTitles ? `<div class="lx-fs-col-title">${esc(data.columnTitles[1])}</div>` : ""}${data.sections
        .slice(mid)
        .map(renderSection)
        .join("")}</div>
    </div>`;
  } else {
    content = data.sections.map(renderSection).join("");
  }

  const grand = data.grandTotal
    ? `<div class="lx-grand"><span class="lbl">${bidiText(cleanLabel(data.grandTotal.label, lang), lang)}</span><span class="amt">${m(
        data.grandTotal.value,
      )}</span></div>`
    : "";

  const html = `
  ${renderLuxuryHeader({ lang, company, title: data.title, kicker: rtl ? "القوائم المالية" : "Financial statements" })}
  ${renderMetaRibbon(
    [
      {
        label: rtl ? "البيان" : "Scope",
        value: data.subtitle ? cleanLabel(data.subtitle, lang) : undefined,
      },
      { label: rtl ? "الفترة" : "Period", value: data.periodLabel },
      { label: rtl ? "العملة" : "Currency", value: cur },
    ],
    lang,
  )}
  ${content}
  ${grand}
  ${renderSignatures(lang, rtl ? ["المحاسب المسؤول", "المراجع والمدقق", "المدير العام"] : undefined)}`;

  return luxuryDocument({ lang, title: data.title, body: html });
}

export function printFinancialStatement(data: FinancialStatementData) {
  openSharedPrintWindow(buildFinancialStatementHtml(data), { title: data.title });
}
