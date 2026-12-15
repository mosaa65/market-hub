import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { EmployeePicker } from "@/components/hr/employee-picker";
import { PayrollReceiptModal, type PayrollReceipt } from "@/components/hr/payroll-receipt-modal";
import { useI18n } from "@/lib/i18n";
import { useHrLoanMutations } from "@/hooks/use-hr-phase7";
import { useHrPayrollPeriods } from "@/hooks/use-hr-payroll";
import { useEmployeeSalaryPositions } from "@/hooks/use-employee-salary-position";
import { money } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

export interface EmployeeAdvanceModalProps {
  open: boolean;
  onClose: () => void;
  employeeId?: string | null;
  employeeName?: string;
  employeeCode?: string | null;
}

function resolvePaymentAccountCode(method?: string | null): string {
  const m = (method || "").toLowerCase();
  if (m === "bank_transfer" || m === "bank" || m === "cheque" || m === "card") return "1111";
  if (m === "wallet" || m === "mobile_money") return "1131";
  return "1101";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * سند صرف / سحب من الراتب — نفس نموذج سندات القبض والصرف (`PartyVoucherForm`)
 * داخل `VortexDrawerDialog`، وبعد الاعتماد نفس نافذة الإيصال الموحدة مع واتساب.
 *
 * الترتيب بلوحة المفاتيح (Enter / Tab):
 *   الموظف ← المبلغ ← طريقة الدفع ومصدرها ← (المرجع) ← التاريخ ← الملاحظات ← الاعتماد
 *
 * المتبقي من الراتب = الراتب + المكافآت المعلّقة − الخصومات المعلّقة − المسحوب،
 * ويظهر داخل منتقي الموظف نفسه (بلا بطاقة موظف مكررة).
 */
export function EmployeeAdvanceModal({
  open,
  onClose,
  employeeId: initialEmployeeId = null,
  employeeName: initialEmployeeName = "",
}: EmployeeAdvanceModalProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { create, disburse } = useHrLoanMutations();
  const { data: periods = [] } = useHrPayrollPeriods();
  const { employees, positions } = useEmployeeSalaryPositions({ enabled: open });
  const payment = useVoucherSettlement("supplier_payment");
  const { reset: resetSettlement } = payment;

  const [employeeId, setEmployeeId] = useState<string>(initialEmployeeId ?? "");
  const [amount, setAmount] = useState("");
  const [formDate, setFormDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<PayrollReceipt | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmployeeId(initialEmployeeId ?? "");
    setAmount("");
    setFormDate(todayKey());
    setNotes("");
    resetSettlement();
  }, [open, initialEmployeeId, resetSettlement]);

  const employee = employees.find((e) => e.id === employeeId) ?? null;
  const position = employeeId ? positions.get(employeeId) : undefined;
  const balances = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const [id, pos] of positions) map.set(id, pos.remaining);
    return map;
  }, [positions]);

  const openPeriods = useMemo(
    () =>
      [...periods]
        .filter((p) => p.status === "OPEN")
        .sort((a, b) => (a.start_date > b.start_date ? 1 : -1)),
    [periods],
  );
  const defaultPeriod = useMemo(() => {
    const matching = openPeriods.find((p) => p.start_date <= formDate && formDate <= p.end_date);
    if (matching) return matching;
    const monthPrefix = formDate.slice(0, 7);
    return (
      openPeriods.find((p) => p.start_date.startsWith(monthPrefix)) ??
      openPeriods.find((p) => p.start_date >= `${monthPrefix}-01`) ??
      openPeriods[0] ??
      null
    );
  }, [openPeriods, formDate]);
  const periodLabel = defaultPeriod?.code ?? formDate.slice(0, 7);
  const defaultIndex = openPeriods.findIndex((p) => p.id === defaultPeriod?.id);
  const nextPeriod = defaultIndex >= 0 ? (openPeriods[defaultIndex + 1] ?? null) : null;
  const nextPeriodLabel = nextPeriod?.code ?? (isAr ? "الشهر القادم" : "next month");

  /*
   * المنطق المحاسبي (بلا تغيير عن السابق):
   *  • المبلغ < المتبقي  → سحب من راتب الشهر (سند سحب ADV).
   *  • المبلغ = المتبقي  → صرف كامل المتبقي (سند صرف راتب SAL).
   *  • المبلغ > المتبقي  → سند صرف للمتبقي على هذا الشهر + سند سحب للفائض على الشهر التالي.
   */
  const value = toNumberOrNull(amount) ?? 0;
  const remaining = position?.remaining ?? null;
  const remainingPositive = remaining != null ? Math.max(0, remaining) : 0;
  const isOver = remaining != null && remainingPositive > 0 && value > remainingPositive + 0.005;
  const isExact =
    remaining != null &&
    remainingPositive > 0 &&
    !isOver &&
    Math.abs(value - remainingPositive) <= 0.005;
  const currentPart = isOver ? remainingPositive : value;
  const excessPart = isOver ? round2(value - remainingPositive) : 0;
  const remainingAfter = remaining != null ? round2(Math.max(0, remaining - value)) : null;

  async function createAndDisburse(input: {
    principal: number;
    startPeriodId: string | null;
    reason: string;
    voucherKind: "advance" | "salary_payment";
  }): Promise<{ number: string | null; entryNumber?: string }> {
    const created = await create.mutateAsync({
      employee_id: employeeId,
      kind: "ADVANCE",
      principal: input.principal,
      installments_count: 1,
      installment_amount: input.principal,
      start_period_id: input.startPeriodId,
      reason: input.reason,
      notes: notes.trim() || null,
      voucher_kind: input.voucherKind,
      document_date: formDate,
    });
    const number = created.loanNumber || null;
    const paid = await disburse.mutateAsync({
      id: created.id,
      payment_account_code: resolvePaymentAccountCode(payment.legacyMethod),
      entry_date: formDate,
      reference: payment.reference || number,
    });
    return { number, entryNumber: paid.entryNumber };
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (!employeeId || !employee) {
      toast.error(isAr ? "اختر الموظف أولاً" : "Select an employee first");
      return;
    }
    if (value <= 0) {
      toast.error(t("hr.advance.amount_required"));
      return;
    }
    if (payment.needsReference && !payment.reference) {
      toast.error(isAr ? "رقم المرجع / الحوالة مطلوب لطريقة الدفع المختارة" : "Reference required");
      return;
    }

    setSaving(true);
    try {
      let voucherNumber: string | null = null;
      let entryNumber: string | undefined;
      let reason: string;

      if (isOver) {
        reason = isAr
          ? `صرف المتبقي من راتب شهر ${periodLabel}`
          : `Remaining salary payment (${periodLabel})`;
        const settled = await createAndDisburse({
          principal: currentPart,
          startPeriodId: defaultPeriod?.id ?? null,
          reason,
          voucherKind: "salary_payment",
        });
        const carried = await createAndDisburse({
          principal: excessPart,
          startPeriodId: nextPeriod?.id ?? null,
          reason: isAr
            ? `سحب مُرحّل على شهر ${nextPeriodLabel}`
            : `Carried-forward withdrawal (${nextPeriodLabel})`,
          voucherKind: "advance",
        });
        voucherNumber = [settled.number, carried.number].filter(Boolean).join(" + ") || null;
        entryNumber = [settled.entryNumber, carried.entryNumber].filter(Boolean).join(" + ");
      } else {
        const fullSalary = isExact && (position?.withdrawn ?? 0) <= 0;
        reason = isExact
          ? fullSalary
            ? isAr
              ? `صرف راتب شهر ${periodLabel}`
              : `Salary payment (${periodLabel})`
            : isAr
              ? `صرف المتبقي من راتب شهر ${periodLabel}`
              : `Remaining salary payment (${periodLabel})`
          : isAr
            ? `سحب من راتب شهر ${periodLabel}`
            : `Salary withdrawal (${periodLabel})`;
        const single = await createAndDisburse({
          principal: value,
          startPeriodId: defaultPeriod?.id ?? null,
          reason,
          voucherKind: isExact ? "salary_payment" : "advance",
        });
        voucherNumber = single.number;
        entryNumber = single.entryNumber;
      }

      const sourceName =
        payment.settlement.bankAccountName ||
        payment.settlement.cashboxName ||
        payment.methodName ||
        null;

      setReceipt({
        operationId: `${employeeId}-${Date.now()}`,
        kind: isExact || isOver ? "salary_payment" : "advance",
        voucherNumber,
        entryNumber: entryNumber || null,
        date: formDate,
        amount: value,
        employeeName: employee.full_name_ar || initialEmployeeName,
        employeePhone: employee.phone ?? null,
        positionName: employee.position_name ?? null,
        periodLabel: isOver ? `${periodLabel} + ${nextPeriodLabel}` : periodLabel,
        method: payment.legacyMethod,
        methodId: payment.methodId,
        sourceName,
        reason: notes.trim() || reason,
        remainingSalary: remainingAfter,
        carriedAmount: isOver ? excessPart : null,
        carriedPeriodLabel: isOver ? nextPeriodLabel : null,
      });
      onClose();
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    } finally {
      setSaving(false);
    }
  }

  const salaryVisible = position?.monthlySalary != null;

  return (
    <>
      <VortexDrawerDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        size="md"
        title={isAr ? "سند صرف / سحب من الراتب" : "Salary Payment / Advance"}
        subtitle={
          isAr
            ? `شهر ${periodLabel} — يُحدَّد تلقائياً من تاريخ السند`
            : `Month ${periodLabel} — from the voucher date`
        }
      >
        <PartyVoucherForm
          kind="supplier_payment"
          onSubmit={handleSubmit}
          onCancel={onClose}
          autoFocusAmount={Boolean(initialEmployeeId)}
          copyOverrides={{
            amount: isAr ? "المبلغ المصروف للموظف" : "Amount paid",
            method: isAr ? "طريقة ومصدر الصرف" : "Payment method & source",
            notes: isAr ? "سبب السحب أو ملاحظة..." : "Reason or note...",
          }}
          header={
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                {isAr ? "الموظف" : "Employee"}
              </label>
              <EmployeePicker
                employees={employees}
                value={employeeId}
                onChange={setEmployeeId}
                balances={balances}
                autoFocus={!initialEmployeeId}
                openOnFocus={!initialEmployeeId}
                placeholder={isAr ? "اختر موظفاً لصرف راتبه..." : "Select employee..."}
              />
              {employeeId && salaryVisible && position && (
                <SalaryBreakdown
                  isAr={isAr}
                  salary={position.monthlySalary ?? 0}
                  bonuses={position.pendingBonuses}
                  deductions={position.pendingDeductions}
                  withdrawn={position.withdrawn}
                />
              )}
            </div>
          }
          amount={amount}
          onAmountChange={setAmount}
          quickFill={
            remainingPositive > 0
              ? {
                  label: isAr ? "صرف كامل المتبقي" : "Pay full remaining",
                  amount: remainingPositive,
                }
              : null
          }
          amountHint={
            value > 0 && remaining != null ? (
              <p
                className={cn(
                  "rounded-lg px-2 py-1 text-[11px] font-semibold",
                  isOver
                    ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : isExact
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {isOver
                  ? isAr
                    ? `يُصرف ${money(currentPart)} من راتب هذا الشهر، و${money(excessPart)} سلفة على ${nextPeriodLabel}`
                    : `${money(currentPart)} from this month, ${money(excessPart)} carried to ${nextPeriodLabel}`
                  : isExact
                    ? isAr
                      ? `صرف كامل المتبقي من راتب شهر ${periodLabel}`
                      : `Full remaining salary for ${periodLabel}`
                    : isAr
                      ? `سحب من راتب الشهر — يتبقى ${money(remainingAfter ?? 0)}`
                      : `Withdrawal — remaining after: ${money(remainingAfter ?? 0)}`}
              </p>
            ) : null
          }
          payment={payment}
          date={formDate}
          onDateChange={setFormDate}
          notes={notes}
          onNotesChange={setNotes}
          submitLabel={isAr ? "اعتماد وصرف السند" : "Approve & Pay"}
          submitIcon={<Banknote className="size-4" />}
          isSubmitting={saving}
          disabled={!employeeId || value <= 0 || (payment.needsReference && !payment.reference)}
        />
      </VortexDrawerDialog>

      <PayrollReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}

/** تفصيل موقف الراتب في سطر مدمج: الراتب + المكافآت − الخصومات − المسحوب. */
export function SalaryBreakdown({
  isAr,
  salary,
  bonuses,
  deductions,
  withdrawn,
}: {
  isAr: boolean;
  salary: number;
  bonuses: number;
  deductions: number;
  withdrawn: number;
}) {
  const items: Array<{ label: string; value: number; sign: string; tone: string }> = [
    { label: isAr ? "الراتب" : "Salary", value: salary, sign: "", tone: "text-foreground" },
  ];
  if (bonuses > 0)
    items.push({
      label: isAr ? "مكافآت" : "Bonuses",
      value: bonuses,
      sign: "+",
      tone: "text-emerald-600 dark:text-emerald-400",
    });
  if (deductions > 0)
    items.push({
      label: isAr ? "خصومات" : "Deductions",
      value: deductions,
      sign: "−",
      tone: "text-rose-600 dark:text-rose-400",
    });
  if (withdrawn > 0)
    items.push({
      label: isAr ? "مسحوب" : "Withdrawn",
      value: withdrawn,
      sign: "−",
      tone: "text-amber-600 dark:text-amber-400",
    });
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-[10.5px]">
      {items.map((item) => (
        <span
          key={item.label}
          className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 px-1.5 py-0.5"
        >
          <span className="text-muted-foreground">{item.label}</span>
          <span
            className={cn("font-mono font-bold tabular-nums [unicode-bidi:isolate]", item.tone)}
          >
            {item.sign}
            {money(item.value)}
          </span>
        </span>
      ))}
    </div>
  );
}
