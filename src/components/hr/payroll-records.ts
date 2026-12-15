import type { StatusBadgeProps } from "@/components/ui/status-badge";
import type { HrLoan, HrPayrollAdjustment } from "@/lib/hr/types";
import type { UnifiedDocumentData } from "@/lib/templates";

export type RecordKind = "salary" | "advance" | "bonus" | "deduction";
export type KindTab = "all" | RecordKind;

export interface PayrollRecord {
  id: string;
  source: "loan" | "adjustment";
  kind: RecordKind;
  number: string;
  employeeId: string;
  employeeCode: string | null;
  employeeName: string;
  amount: number;
  remaining: number;
  status: string;
  periodLabel: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  rawLoan?: HrLoan;
  rawAdjustment?: HrPayrollAdjustment;
}

export const PAYROLL_KIND_META: Record<
  RecordKind,
  {
    labelAr: string;
    labelEn: string;
    tone: NonNullable<StatusBadgeProps["tone"]>;
    bar: string;
    amountClass: string;
  }
> = {
  salary: {
    labelAr: "صرف راتب",
    labelEn: "Salary Payment",
    tone: "success",
    bar: "bg-emerald-500",
    amountClass: "text-emerald-600 dark:text-emerald-400",
  },
  advance: {
    labelAr: "سحب / سلفة",
    labelEn: "Advance",
    tone: "info",
    bar: "bg-sky-500",
    amountClass: "text-sky-600 dark:text-sky-400",
  },
  bonus: {
    labelAr: "مكافأة",
    labelEn: "Bonus",
    tone: "warning",
    bar: "bg-amber-500",
    amountClass: "text-amber-600 dark:text-amber-400",
  },
  deduction: {
    labelAr: "خصم",
    labelEn: "Deduction",
    tone: "danger",
    bar: "bg-rose-500",
    amountClass: "text-rose-600 dark:text-rose-400",
  },
};

function classifyLoanKind(loan: HrLoan): RecordKind {
  const combined = `${loan.reason ?? ""} ${loan.notes ?? ""}`.trim();
  const lower = combined.toLowerCase();

  if (
    combined.includes("صرف كامل المتبقي") ||
    combined.includes("صرف المتبقي") ||
    combined.includes("صرف راتب") ||
    combined.includes("تسليم راتب") ||
    combined.includes("راتب كامل") ||
    combined.includes("كامل الراتب") ||
    lower.includes("salary payment") ||
    lower.includes("full remaining salary") ||
    lower.includes("remaining salary")
  ) {
    return "salary";
  }

  return "advance";
}

export function normalizePayrollRecords(
  loans: HrLoan[],
  adjustments: HrPayrollAdjustment[],
  isRtl: boolean,
): PayrollRecord[] {
  const out: PayrollRecord[] = [];

  for (const loan of loans) {
    const kind = classifyLoanKind(loan);
    const reasonText = loan.reason?.trim() ?? "";
    const rawRemaining = Math.max(0, Number(loan.outstanding) || 0);
    // صرف الراتب لا يظهر كمديونية قائمة على الموظف
    const remaining = kind === "salary" ? 0 : rawRemaining;

    out.push({
      id: `loan-${loan.id}`,
      source: "loan",
      kind,
      number: loan.loan_number ?? `ADV-${loan.id.slice(0, 6).toUpperCase()}`,
      employeeId: loan.employee_id,
      employeeCode: loan.employee_code,
      employeeName: loan.employee_name,
      amount: Math.abs(Number(loan.principal) || 0),
      remaining,
      status: loan.status,
      periodLabel: loan.start_period_code ?? (loan.disbursed_at || loan.created_at).slice(0, 7),
      reason:
        reasonText ||
        (kind === "salary"
          ? isRtl
            ? "صرف راتب"
            : "Salary payment"
          : isRtl
            ? "سحب من الراتب"
            : "Salary withdrawal"),
      notes: loan.notes,
      createdAt: loan.disbursed_at || loan.created_at,
      rawLoan: loan,
    });
  }

  for (const adj of adjustments) {
    const isDeduction = adj.component_type === "DEDUCTION";
    out.push({
      id: `adj-${adj.id}`,
      source: "adjustment",
      kind: isDeduction ? "deduction" : "bonus",
      number:
        adj.adjustment_number ??
        `${isDeduction ? "DED" : "BON"}-${adj.id.slice(0, 6).toUpperCase()}`,
      employeeId: adj.employee_id,
      employeeCode: null,
      employeeName: adj.employee_name,
      amount: Math.abs(Number(adj.amount) || 0),
      remaining: 0,
      status: adj.status,
      periodLabel: adj.created_at.slice(0, 7),
      reason: adj.reason || adj.component_name,
      notes: adj.component_name,
      createdAt: adj.created_at,
      rawAdjustment: adj,
    });
  }

  return out;
}

export function payrollStatusLabel(
  status: string,
  isRtl: boolean,
  kind?: RecordKind,
): {
  label: string;
  tone: NonNullable<StatusBadgeProps["tone"]>;
} {
  const s = status.toUpperCase();
  if (s === "ACTIVE") {
    if (kind === "salary") {
      return { label: isRtl ? "تم الصرف" : "Disbursed", tone: "success" };
    }
    return { label: isRtl ? "مُسلّم / قائم" : "Open", tone: "info" };
  }
  if (s === "CLOSED" || s === "PAID" || s === "APPLIED" || s === "SETTLED")
    return { label: isRtl ? "معتمد / مسوّى" : "Settled", tone: "success" };
  if (s === "PENDING") return { label: isRtl ? "بانتظار التسوية" : "Pending", tone: "warning" };
  if (s === "CANCELLED") return { label: isRtl ? "ملغى" : "Cancelled", tone: "danger" };
  if (s === "DRAFT") return { label: isRtl ? "مسودة" : "Draft", tone: "neutral" };
  return { label: status, tone: "neutral" };
}

export function buildPayrollPrintDoc({
  record,
  isRtl,
  employeePhone,
  currencySymbol,
  companyProfile,
}: {
  record: PayrollRecord;
  isRtl: boolean;
  employeePhone?: string | null;
  currencySymbol: string;
  companyProfile?: { name?: string | null; address?: string | null; phone?: string | null } | null;
}): UnifiedDocumentData {
  const meta = PAYROLL_KIND_META[record.kind];
  return {
    docType: "payment_receipt",
    title: isRtl ? `سند ${meta.labelAr}` : meta.labelEn,
    number: record.number,
    date: new Date(record.createdAt).toISOString(),
    partyLabel: isRtl ? "اسم الموظف:" : "Employee:",
    partyName: record.employeeName,
    partyPhone: employeePhone || undefined,
    warehouse: isRtl ? "الخزينة الرئيسية" : "Main Treasury",
    payment: isRtl ? meta.labelAr : meta.labelEn,
    status: payrollStatusLabel(record.status, isRtl, record.kind).label,
    subtotal: record.amount,
    tax: 0,
    discount: 0,
    total: record.amount,
    paid: record.amount,
    balance: record.remaining,
    currency: currencySymbol,
    notes: record.reason,
    lines: [
      {
        product: record.reason,
        qty: 1,
        unit: isRtl ? "سند" : "Record",
        price: record.amount,
        total: record.amount,
        code: record.number,
      },
    ],
    company: {
      name: companyProfile?.name || "Vortex ERP",
      address: companyProfile?.address || undefined,
      phone: companyProfile?.phone || undefined,
    },
  };
}
