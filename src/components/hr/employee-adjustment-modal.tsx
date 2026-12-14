"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Award, MinusCircle, Wallet } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { toNumberOrNull } from "@/components/vouchers/party-voucher-form";
import { EmployeePicker } from "@/components/hr/employee-picker";
import { useI18n } from "@/lib/i18n";
import { useHrEmployee, useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrPayrollAdjustmentMutations } from "@/hooks/use-hr-payroll";
import { useHrLoans } from "@/hooks/use-hr-phase7";
import { money } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

export type EmployeeAdjustmentKind = "BONUS" | "DEDUCTION";

export interface EmployeeAdjustmentModalProps {
  open: boolean;
  onClose: () => void;
  employeeId?: string | null;
  employeeName?: string;
  defaultKind?: EmployeeAdjustmentKind;
}

/**
 * EmployeeAdjustmentModal — نافذة موحدة لتسجيل مكافأة أو خصم لموظف.
 *
 * مبنية على نفس هوية وعناصر `سند قبض عميل` (`VortexDrawerDialog` + بطاقة الموظف +
 * اختيار صريح بين «مكافأة» و«خصم» + حقل المبلغ المؤطّر مع التفقيط + التاريخ والسبب +
 * تذييل `VoucherFormActions` بزر ديناميكي).
 */
export function EmployeeAdjustmentModal({
  open,
  onClose,
  employeeId: initialEmployeeId = null,
  employeeName: initialEmployeeName = "",
  defaultKind = "BONUS",
}: EmployeeAdjustmentModalProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const amountRef = useRef<HTMLInputElement | null>(null);

  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const employees = useMemo(() => employeesData?.employees ?? [], [employeesData]);
  const { save: saveAdjustment } = useHrPayrollAdjustmentMutations();

  const [pickedEmployeeId, setPickedEmployeeId] = useState<string>(initialEmployeeId ?? "");
  const [kind, setKind] = useState<EmployeeAdjustmentKind>(defaultKind);
  const [amount, setAmount] = useState("");
  const [entryDate, setEntryDate] = useState(todayKey);
  const [reason, setReason] = useState("");

  const activeEmployeeId = initialEmployeeId || pickedEmployeeId || "";
  const { data: employeeDetail } = useHrEmployee(
    open && activeEmployeeId ? activeEmployeeId : undefined,
  );
  const { data: employeeLoans = [] } = useHrLoans(
    activeEmployeeId ? { employee_id: activeEmployeeId } : {},
    { enabled: Boolean(open && activeEmployeeId) },
  );

  useEffect(() => {
    if (!open) return;
    setPickedEmployeeId(initialEmployeeId ?? employees[0]?.id ?? "");
    setKind(defaultKind);
    setAmount("");
    setEntryDate(todayKey());
    setReason("");
    const timer = window.setTimeout(() => amountRef.current?.focus(), 140);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialEmployeeId, defaultKind]);

  const resolvedEmployee = useMemo(() => {
    if (employeeDetail?.employee) return employeeDetail.employee;
    return employees.find((e) => e.id === activeEmployeeId) ?? null;
  }, [employeeDetail, employees, activeEmployeeId]);

  const displayName =
    resolvedEmployee?.full_name_ar || initialEmployeeName || (isRtl ? "موظف" : "Employee");

  const salaryInfo = useMemo(() => {
    const contracts = employeeDetail?.contracts ?? [];
    const activeContract = contracts.find((c) => c.status === "ACTIVE") ?? contracts[0] ?? null;
    const baseSalary = Number(activeContract?.basic_salary ?? resolvedEmployee?.basic_salary ?? 0);
    const activeAdvances = employeeLoans
      .filter((l) => l.status === "ACTIVE")
      .reduce((sum, l) => sum + (Number(l.outstanding) || 0), 0);
    return {
      baseSalary,
      activeAdvances,
      remainingBefore: Math.max(0, Math.round((baseSalary - activeAdvances) * 100) / 100),
      canViewSalary: employeeDetail?.canViewSalary ?? employeesData?.canViewSalary ?? false,
    };
  }, [employeeDetail, employeeLoans, resolvedEmployee, employeesData?.canViewSalary]);

  const numericAmount = toNumberOrNull(amount) ?? 0;
  const isBonus = kind === "BONUS";
  const remainingAfter = isBonus
    ? Math.round((salaryInfo.remainingBefore + numericAmount) * 100) / 100
    : Math.max(0, Math.round((salaryInfo.remainingBefore - numericAmount) * 100) / 100);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeEmployeeId || numericAmount <= 0 || saveAdjustment.isPending) return;

    const fallbackReason = isBonus
      ? isRtl
        ? "مكافأة للموظف"
        : "Employee bonus"
      : isRtl
        ? "خصم على الموظف"
        : "Employee deduction";

    await saveAdjustment.mutateAsync({
      employee_id: activeEmployeeId,
      kind,
      amount: numericAmount,
      reason: reason.trim() || fallbackReason,
      entry_date: entryDate,
    });
    onClose();
  }

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      size="md"
      title={isRtl ? "تسجيل مكافأة أو خصم لموظف" : "Bonus or Deduction"}
      subtitle={
        isRtl
          ? "اختر المكافأة أو الخصم وحدد المبلغ والبيان لحفظه مباشرة في السجل"
          : "Choose bonus or deduction, set amount and reason to post directly"
      }
      eyebrow={isRtl ? "حركات الموظفين" : "Employee Payroll"}
      icon={
        <div
          className={cn(
            "grid size-10 place-items-center rounded-2xl shadow-md",
            isBonus ? "bg-foreground text-background" : "bg-rose-600 text-white",
          )}
        >
          {isBonus ? <Award className="size-5" /> : <MinusCircle className="size-5" />}
        </div>
      }
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 py-2" noValidate>
        {/* اختيار الموظف أو عرضه */}
        {!initialEmployeeId ? (
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "الموظف" : "Employee"}
            </label>
            <EmployeePicker
              employees={employees}
              value={activeEmployeeId}
              onChange={setPickedEmployeeId}
              placeholder={isRtl ? "اختر موظفاً..." : "Select employee..."}
            />
          </div>
        ) : null}

        {activeEmployeeId && (
          <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/80 px-3 py-2 shadow-xs">
            <div className="flex min-w-0 items-center gap-2.5">
              <PartyAvatar name={displayName} className="size-8 shrink-0 text-xs" />
              <div className="min-w-0">
                <span className="block truncate text-xs font-bold text-foreground">
                  {displayName}
                </span>
                {resolvedEmployee?.position_name && (
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {resolvedEmployee.position_name}
                  </span>
                )}
              </div>
            </div>
            {salaryInfo.canViewSalary && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] font-bold text-emerald-700 tabular-nums [unicode-bidi:isolate] dark:text-emerald-300"
                title={isRtl ? "الراتب الشهري" : "Monthly salary"}
              >
                <Wallet className="size-3 opacity-70" aria-hidden />
                {money(salaryInfo.baseSalary)}
              </span>
            )}
          </div>
        )}

        {/* نوع العملية: مكافأة أو خصم */}
        <section className="space-y-1.5">
          <label className="block text-xs font-bold text-foreground">
            {isRtl ? "نوع العملية" : "Operation Type"}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setKind("BONUS")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-bold transition cursor-pointer",
                isBonus
                  ? "border-emerald-500 bg-emerald-500/12 text-emerald-700 shadow-xs dark:text-emerald-300"
                  : "border-border/70 bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              <Award className="size-4 shrink-0" />
              <span>{isRtl ? "مكافأة" : "Bonus"}</span>
            </button>
            <button
              type="button"
              onClick={() => setKind("DEDUCTION")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-bold transition cursor-pointer",
                !isBonus
                  ? "border-rose-500 bg-rose-500/12 text-rose-700 shadow-xs dark:text-rose-300"
                  : "border-border/70 bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              <MinusCircle className="size-4 shrink-0" />
              <span>{isRtl ? "خصم" : "Deduction"}</span>
            </button>
          </div>
        </section>

        {/* صف المبلغ المؤطّر — مطابق لسند القبض */}
        <section className="space-y-1.5 rounded-2xl border border-border/70 bg-card p-2.5">
          <div className="flex min-h-5 items-center justify-between gap-2">
            <label className="truncate text-xs font-bold text-foreground">
              {isBonus
                ? isRtl
                  ? "مبلغ المكافأة"
                  : "Bonus Amount"
                : isRtl
                  ? "مبلغ الخصم"
                  : "Deduction Amount"}
            </label>
            <span
              className={cn(
                "rounded-lg px-2 py-0.5 text-[10px] font-bold",
                isBonus
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
            >
              {isBonus
                ? isRtl
                  ? "يُضاف للمستحق"
                  : "Added to payable"
                : isRtl
                  ? "يُخصم من الراتب"
                  : "Deducted from salary"}
            </span>
          </div>
          <AmountInput
            ref={amountRef}
            min={0.01}
            value={numericAmount > 0 ? numericAmount : null}
            onValueChange={(v) => setAmount(v == null ? "" : String(v))}
            placeholder="0"
            disabled={saveAdjustment.isPending}
            wordsClassName="text-[10px]"
            containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
          />
          {numericAmount > 0 && salaryInfo.canViewSalary && (
            <div
              className={cn(
                "flex items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold",
                isBonus
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
            >
              <span>
                {isRtl ? "صافي المستحق المتوقع بعد العملية" : "Estimated net payable after"}
              </span>
              <span className="font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                {money(remainingAfter)}
              </span>
            </div>
          )}
        </section>

        {/* التاريخ والسبب */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "تاريخ العملية" : "Entry Date"}
            </label>
            <PosDatePicker
              value={entryDate}
              onChange={setEntryDate}
              lang={isRtl ? "ar" : "en"}
              label={isRtl ? "تاريخ العملية" : "Entry Date"}
              compactMobile={false}
              disabled={saveAdjustment.isPending}
              className="w-full"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "السبب / البيان (اختياري)" : "Reason (optional)"}
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saveAdjustment.isPending}
              placeholder={
                isBonus
                  ? isRtl
                    ? "مثال: مكافأة إنجاز أو حافز شهري..."
                    : "e.g. Performance bonus..."
                  : isRtl
                    ? "مثال: خصم غياب أو جزاء إداري..."
                    : "e.g. Absence deduction..."
              }
              className="h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
          </div>
        </section>

        <VoucherFormActions
          onCancel={onClose}
          cancelLabel={isRtl ? "إلغاء" : "Cancel"}
          submitLabel={
            isBonus
              ? isRtl
                ? "حفظ المكافأة"
                : "Save Bonus"
              : isRtl
                ? "حفظ الخصم"
                : "Save Deduction"
          }
          submittingLabel={isRtl ? "جارٍ الحفظ..." : "Saving..."}
          isSubmitting={saveAdjustment.isPending}
          disabled={!activeEmployeeId || numericAmount <= 0}
          tone={isBonus ? "in" : "out"}
          submitIcon={
            isBonus ? (
              <Award className="size-4 shrink-0" aria-hidden />
            ) : (
              <MinusCircle className="size-4 shrink-0" aria-hidden />
            )
          }
        />
      </form>
    </VortexDrawerDialog>
  );
}
