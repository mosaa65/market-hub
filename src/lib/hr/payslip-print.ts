import { openPrintWindow } from "@/lib/print/print-window";
import type { HrPayrollPeriod, HrPayrollRun, HrPayslip } from "@/lib/hr/types";

/**
 * كشف راتب (FR-PAY-9) — صفحة A4 مستقلة تُطبع عبر iframe المشترك.
 * لا يعيد حساب أي مبلغ: يعرض ما لُقط في hr_payroll_lines وقت الحساب.
 */

interface PayslipCompany {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  taxNumber?: string | null;
}

export interface PayslipPrintOptions {
  run: HrPayrollRun;
  period?: HrPayrollPeriod | null;
  payslips: HrPayslip[];
  company?: PayslipCompany | null;
  currencySymbol: string;
}

const TYPE_LABEL_AR: Record<string, string> = {
  EARNING: "المستحقات",
  DEDUCTION: "الاستقطاعات",
  EMPLOYER_CONTRIBUTION: "مساهمات صاحب العمل",
};

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
}

function money(value: number, symbol: string): string {
  const formatted = new Intl.NumberFormat("ar", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
  return `${formatted} <span class="cur">${esc(symbol)}</span>`;
}

function componentRows(payslip: HrPayslip, symbol: string): string {
  if (!payslip.components.length) {
    return `<tr><td colspan="3" class="muted">لا توجد مكوّنات مسجّلة</td></tr>`;
  }
  let lastType: string | null = null;
  const rows: string[] = [];
  for (const c of payslip.components) {
    if (c.component_type !== lastType) {
      lastType = c.component_type;
      rows.push(
        `<tr class="group"><td colspan="3">${esc(TYPE_LABEL_AR[c.component_type] ?? c.component_type)}</td></tr>`,
      );
    }
    rows.push(
      `<tr><td>${esc(c.component_name)} <span class="code">${esc(c.component_code)}</span></td>` +
        `<td class="num">${c.quantity != null ? esc(c.quantity) : "—"}</td>` +
        `<td class="num">${money(c.amount, symbol)}</td></tr>`,
    );
  }
  return rows.join("");
}

function payslipPage(
  payslip: HrPayslip,
  options: PayslipPrintOptions,
  index: number,
  total: number,
): string {
  const { run, period, company, currencySymbol } = options;
  const line = payslip.line;
  const emp = payslip.employee;
  const periodLabel = period?.code ?? run.period_code ?? run.run_number ?? "";

  return `<section class="payslip">
  <header class="head">
    <div>
      <div class="company">${esc(company?.name ?? "الشركة")}</div>
      <div class="muted">${esc(company?.address ?? "")}${company?.phone ? ` · ${esc(company.phone)}` : ""}</div>
      ${company?.taxNumber ? `<div class="muted">الرقم الضريبي: ${esc(company.taxNumber)}</div>` : ""}
    </div>
    <div class="title">
      <div class="doc">كشف راتب</div>
      <div class="muted">${esc(periodLabel)}</div>
      <div class="muted">${esc(run.run_number ?? "")}</div>
    </div>
  </header>

  <table class="meta">
    <tr>
      <th>الموظف</th><td>${esc(emp?.full_name_ar ?? line.employee_name)}</td>
      <th>الرقم الوظيفي</th><td class="num">${esc(emp?.employee_code ?? line.employee_code ?? "—")}</td>
    </tr>
    <tr>
      <th>القسم</th><td>${esc(emp?.department_name ?? line.department_name ?? "—")}</td>
      <th>المسمى</th><td>${esc(emp?.position_name ?? "—")}</td>
    </tr>
    <tr>
      <th>الفرع</th><td>${esc(emp?.branch_name ?? "—")}</td>
      <th>تاريخ التعيين</th><td>${esc(emp?.hire_date ?? "—")}</td>
    </tr>
    <tr>
      <th>البنك</th><td>${esc(emp?.bank_name ?? "—")}</td>
      <th>IBAN</th><td dir="ltr">${esc(emp?.iban ?? emp?.bank_account ?? "—")}</td>
    </tr>
  </table>

  <table class="lines">
    <thead>
      <tr><th>البند</th><th class="num">الكمية</th><th class="num">المبلغ</th></tr>
    </thead>
    <tbody>${componentRows(payslip, currencySymbol)}</tbody>
  </table>

  <table class="totals">
    <tr><th>أيام العمل المدفوعة</th><td class="num">${esc(line.payable_days)}</td>
        <th>أيام الغياب</th><td class="num">${esc(line.absent_days)}</td></tr>
    <tr><th>إجمالي المستحقات</th><td class="num">${money(line.earnings, currencySymbol)}</td>
        <th>إجمالي الاستقطاعات</th><td class="num">${money(line.deductions, currencySymbol)}</td></tr>
    <tr><th>التأمينات (حصة الموظف)</th><td class="num">${money(line.social_employee, currencySymbol)}</td>
        <th>الضريبة</th><td class="num">${money(line.tax_amount, currencySymbol)}</td></tr>
    <tr><th>أقساط السلف</th><td class="num">${money(line.loans_recovered, currencySymbol)}</td>
        <th>مساهمات صاحب العمل</th><td class="num">${money(line.employer_contributions, currencySymbol)}</td></tr>
    <tr class="net"><th colspan="3">صافي الراتب المستحق</th><td class="num">${money(line.net_pay, currencySymbol)}</td></tr>
  </table>

  <div class="signatures">
    <div><span>توقيع الموظف</span></div>
    <div><span>المحاسب</span></div>
    <div><span>المدير</span></div>
  </div>
  <div class="page-no">صفحة ${index + 1} من ${total}</div>
</section>`;
}

const STYLES = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Cairo", "Segoe UI", sans-serif; color: #111827; margin: 0; background: #fff; }
  .payslip { page-break-after: always; padding: 4mm 0; }
  .payslip:last-child { page-break-after: auto; }
  .head { display: flex; justify-content: space-between; align-items: flex-start;
          border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 10px; }
  .company { font-size: 16px; font-weight: 800; }
  .title { text-align: end; }
  .doc { font-size: 18px; font-weight: 800; }
  .muted { color: #6b7280; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .meta { margin-bottom: 10px; }
  .meta th { text-align: start; color: #6b7280; font-weight: 600; width: 22%; padding: 4px 6px;
             border-bottom: 1px solid #e5e7eb; }
  .meta td { padding: 4px 6px; border-bottom: 1px solid #e5e7eb; font-weight: 600; }
  .lines { margin-bottom: 10px; }
  .lines th { background: #f3f4f6; padding: 6px; text-align: start; border: 1px solid #d1d5db; }
  .lines td { padding: 5px 6px; border: 1px solid #e5e7eb; }
  .lines tr.group td { background: #f9fafb; font-weight: 700; }
  .code { color: #9ca3af; font-size: 9px; margin-inline-start: 4px; }
  .totals th { text-align: start; padding: 5px 6px; border: 1px solid #e5e7eb; color: #374151;
               font-weight: 600; background: #f9fafb; }
  .totals td { padding: 5px 6px; border: 1px solid #e5e7eb; }
  .totals tr.net th, .totals tr.net td { background: #111827; color: #fff; font-size: 13px; font-weight: 800; }
  .num { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cur { font-size: 9px; color: inherit; opacity: .7; }
  .signatures { display: flex; justify-content: space-between; gap: 12px; margin-top: 28px; }
  .signatures div { flex: 1; border-top: 1px dashed #9ca3af; padding-top: 6px; text-align: center;
                    font-size: 10.5px; color: #6b7280; }
  .page-no { text-align: center; font-size: 9px; color: #9ca3af; margin-top: 10px; }
`;

/** يفتح نافذة طباعة لكل كشوف التشغيلة (كشف لكل موظف في صفحة مستقلة). */
export function printPayslips(options: PayslipPrintOptions): void {
  if (!options.payslips.length) return;
  const body = options.payslips
    .map((payslip, index) => payslipPage(payslip, options, index, options.payslips.length))
    .join("\n");

  const html = `<!doctype html><html dir="rtl" lang="ar">
<head><meta charset="utf-8">
<title>كشوف رواتب ${esc(options.run.run_number ?? "")}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${STYLES}</style>
</head><body>${body}</body></html>`;

  openPrintWindow(html, { title: `كشوف رواتب ${options.run.run_number ?? ""}` });
}
