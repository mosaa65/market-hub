import { openPrintWindow } from "@/lib/print/print-window";
import type { HrPayrollPeriod, HrPayrollRun, HrPayslip } from "@/lib/hr/types";
import { formatAmountNumber } from "@/lib/format-preferences";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import {
  bidiText,
  companyFromProfile,
  luxuryDocument,
  moneyHtml,
  num,
  renderKpis,
  renderLuxuryHeader,
  renderMetaRibbon,
  renderSectionTitle,
  renderSignatures,
  type LuxuryCompany,
} from "@/lib/print/luxury-document";

/**
 * كشف راتب (FR-PAY-9) — صفحة A4 مستقلة لكل موظف بهوية التقارير الموحّدة.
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
  const formatted = formatAmountNumber(Number.isFinite(value) ? value : 0, { locale: "ar" });
  return moneyHtml(formatted, symbol);
}

function componentRows(payslip: HrPayslip, symbol: string): string {
  if (!payslip.components.length) {
    return `<tr><td colspan="3" class="empty">لا توجد مكوّنات مسجّلة</td></tr>`;
  }
  let lastType: string | null = null;
  const rows: string[] = [];
  for (const c of payslip.components) {
    if (c.component_type !== lastType) {
      lastType = c.component_type;
      rows.push(
        `<tr class="lx-subtotal"><td colspan="3">${esc(TYPE_LABEL_AR[c.component_type] ?? c.component_type)}</td></tr>`,
      );
    }
    rows.push(
      `<tr><td class="strong">${bidiText(c.component_name, "ar")} <span class="lx-badge">${num(c.component_code)}</span></td>` +
        `<td class="n" style="text-align:center">${c.quantity != null ? num(c.quantity) : "—"}</td>` +
        `<td class="n" style="text-align:left">${money(c.amount, symbol)}</td></tr>`,
    );
  }
  return rows.join("");
}

function kv(k: string, v: string, cls = ""): string {
  return `<div class="lx-kv ${cls}"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
}

function payslipPage(
  payslip: HrPayslip,
  options: PayslipPrintOptions,
  company: LuxuryCompany,
): string {
  const { run, period, currencySymbol: cur } = options;
  const line = payslip.line;
  const emp = payslip.employee;
  const periodLabel = period?.code ?? run.period_code ?? run.run_number ?? "";
  const lang = "ar" as const;

  return `<section class="payslip">
  ${renderLuxuryHeader({
    lang,
    company,
    title: "كشف راتب",
    kicker: "الموارد البشرية",
    titleIcon: "users",
    docLine: run.run_number ? `رقم التشغيلة: ${run.run_number}` : undefined,
  })}
  ${renderMetaRibbon(
    [
      { label: "الموظف", value: emp?.full_name_ar ?? line.employee_name, icon: "user" },
      {
        label: "الرقم الوظيفي",
        html: num(emp?.employee_code ?? line.employee_code ?? "—"),
        icon: "tag",
      },
      { label: "الفترة", value: periodLabel, icon: "calendar" },
      { label: "القسم", value: emp?.department_name ?? line.department_name ?? "—", icon: "users" },
    ],
    lang,
  )}
  ${renderKpis(
    [
      { label: "إجمالي المستحقات", html: money(line.earnings, cur), tone: "pos", icon: "chart" },
      {
        label: "إجمالي الاستقطاعات",
        html: money(line.deductions, cur),
        tone: "neg",
        icon: "chartDown",
      },
      { label: "صافي الراتب المستحق", html: money(line.net_pay, cur), tone: "ink", icon: "wallet" },
    ],
    lang,
  )}
  <div class="lx-grid2">
    <div class="lx-card"><div class="lx-card-h">بيانات الموظف</div><div class="lx-card-b">
      ${kv("المسمى", bidiText(emp?.position_name ?? "—", lang))}
      ${kv("الفرع", bidiText(emp?.branch_name ?? "—", lang))}
      ${kv("تاريخ التعيين", num(emp?.hire_date ?? "—"))}
      ${kv("البنك", bidiText(emp?.bank_name ?? "—", lang))}
      ${kv("IBAN", num(emp?.iban ?? emp?.bank_account ?? "—"))}
    </div></div>
    <div class="lx-card"><div class="lx-card-h">ملخص الاستحقاق</div><div class="lx-card-b">
      ${kv("أيام العمل المدفوعة", num(line.payable_days))}
      ${kv("أيام الغياب", num(line.absent_days))}
      ${kv("التأمينات (حصة الموظف)", money(line.social_employee, cur))}
      ${kv("الضريبة", money(line.tax_amount, cur))}
      ${kv("أقساط السلف", money(line.loans_recovered, cur))}
      ${kv("مساهمات صاحب العمل", money(line.employer_contributions, cur), "muted")}
      ${kv("صافي الراتب المستحق", money(line.net_pay, cur), "strong")}
    </div></div>
  </div>
  ${renderSectionTitle("مكوّنات الراتب", lang)}
  <table class="lx-table">
    <thead><tr><th>البند</th><th style="text-align:center">الكمية</th><th style="text-align:left">المبلغ</th></tr></thead>
    <tbody>${componentRows(payslip, cur)}</tbody>
    <tfoot><tr class="lx-total"><td colspan="2" class="lx-total-label">صافي الراتب المستحق</td><td class="n" style="text-align:left">${money(line.net_pay, cur)}</td></tr></tfoot>
  </table>
  ${renderSignatures(lang, ["توقيع الموظف", "المحاسب", "المدير"])}
</section>`;
}

const EXTRA_CSS = `
  .payslip { page-break-after: always; break-after: page; position: relative; }
  .payslip:last-child { page-break-after: auto; break-after: auto; }
`;

/** يفتح نافذة طباعة لكل كشوف التشغيلة (كشف لكل موظف في صفحة مستقلة). */
export function buildPayslipsHtml(options: PayslipPrintOptions): string {
  const profile = companyFromProfile(getCachedCompanyProfile());
  const company: LuxuryCompany = {
    ...profile,
    name: profile.name || options.company?.name || "",
    address: profile.address || options.company?.address || null,
    phone: profile.phone || options.company?.phone || null,
    taxNumber: profile.taxNumber || options.company?.taxNumber || null,
  };
  const body = options.payslips.map((p) => payslipPage(p, options, company)).join("\n");
  return luxuryDocument({
    lang: "ar",
    title: `كشوف رواتب ${options.run.run_number ?? ""}`,
    body,
    extraCss: EXTRA_CSS,
  });
}

export function printPayslips(options: PayslipPrintOptions): void {
  if (!options.payslips.length) return;
  openPrintWindow(buildPayslipsHtml(options), {
    title: `كشوف رواتب ${options.run.run_number ?? ""}`,
  });
}
