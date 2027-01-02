/**
 * معاينة حيّة لهوية التقارير — صفحة «دفتر أستاذ» نموذجية بأرقام توضيحية
 * تُرسم بنفس محرك الطباعة الموحّد وبالإعدادات غير المحفوظة بعد.
 */
import {
  luxuryCell,
  luxuryDocument,
  luxuryHeadCell,
  moneyHtml,
  renderKpis,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  renderSignatures,
  type LuxuryCompany,
} from "@/lib/print/luxury-document";
import type { ReportIdentity } from "@/lib/print/report-identity";

const SAMPLE_ROWS: [string, string, string, string, string, string][] = [
  ["2027-01-01", "JV-0101", "رصيد افتتاحي للحساب", "—", "—", "2,500,000.00"],
  ["2027-01-03", "JV-0102", "مبيعات نقدية — فرع صنعاء", "1,250,000.00", "—", "3,750,000.00"],
  ["2027-01-05", "JV-0103", "سداد مورد — فاتورة مشتريات", "—", "820,000.00", "2,930,000.00"],
  ["2027-01-08", "JV-0104", "تحصيل من عميل — سند قبض", "640,000.00", "—", "3,570,000.00"],
];

export function buildReportIdentityPreviewHtml(
  company: LuxuryCompany,
  identity: ReportIdentity,
  currency: string,
): string {
  const lang = "ar" as const;
  const cols = [
    { label: "التاريخ", align: "start" as const },
    { label: "رقم القيد", align: "start" as const },
    { label: "البيان", align: "start" as const },
    { label: "مدين", align: "end" as const },
    { label: "دائن", align: "end" as const },
    { label: "الرصيد", align: "end" as const },
  ];
  const head = cols.map((c) => luxuryHeadCell(c.label, lang, c.align)).join("");
  const rows = SAMPLE_ROWS.map(
    (r) =>
      `<tr>${r.map((v, i) => luxuryCell(v, { lang, align: cols[i].align, className: i === 5 ? "strong" : "" })).join("")}</tr>`,
  ).join("");
  const body = `
  ${renderLuxuryHeader({ lang, company, title: "دفتر الأستاذ", kicker: "التقارير المالية", identity })}
  ${renderMetaRibbon(
    [
      { label: "الحساب", value: "1101 — الصندوق الرئيسي" },
      { label: "الفترة", value: "2027-01-01 — 2027-01-31" },
      { label: "العملة", value: currency },
    ],
    lang,
  )}
  ${renderKpis(
    [
      { label: "إجمالي المدين", html: moneyHtml("1,890,000.00", currency), tone: "neg" },
      { label: "إجمالي الدائن", html: moneyHtml("820,000.00", currency), tone: "pos" },
      { label: "الرصيد الختامي", html: moneyHtml("3,570,000.00", currency), tone: "ink" },
      { label: "عدد القيود", value: "4" },
    ],
    lang,
  )}
  ${renderSectionTitle("تفاصيل الحركات", lang)}
  <table class="lx-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody>
  <tfoot><tr class="lx-total"><td colspan="3" class="lx-total-label">الإجمالي</td>${luxuryCell("1,890,000.00", { lang, align: "end" })}${luxuryCell("820,000.00", { lang, align: "end" })}${luxuryCell("3,570,000.00", { lang, align: "end" })}</tr></tfoot></table>
  ${renderSignatures(lang, ["المحاسب المسؤول", "المراجع والمدقق", "المدير العام"], { identity })}`;
  return luxuryDocument({ lang, title: "معاينة هوية التقارير", body, identity });
}
