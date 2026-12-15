"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Award, MinusCircle } from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoucherFormActions } from "@/components/vouchers/voucher-display";
import { toNumberOrNull } from "@/components/vouchers/party-voucher-form";
import { EmployeePicker } from "@/components/hr/employee-picker";
import { SalaryBreakdown } from "@/components/hr/employee-advance-modal";
import { PayrollReceiptModal, type PayrollReceipt } from "@/components/hr/payroll-receipt-modal";
import { useI18n } from "@/lib/i18n";
import { useHrPayrollAdjustmentMutations } from "@/hooks/use-hr-payroll";
import { useEmployeeSalaryPositions } from "@/hooks/use-employee-salary-position";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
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

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * EmployeeAdjustmentModal — تسجيل مكافأة أو خصم لموظف بنفس هوية سند القبض.
 *
 * • منتقي الموظف يحمل الأفاتار والمسمى والمتبقي من الراتب في مكون واحد —
 *   لا بطاقة موظف مكررة تحته.
 * • لوحة المفاتيح: الموظف ← نوع العملية ← المبلغ ← التاريخ ← السبب ← حفظ.
 * • بعد الحفظ: نفس نافذة الإيصال الموحّدة (واتساب، SMS، نسخ، طباعة) برقم سند
 *   شهري معتمد (BON-YYYY-MM-#### / DED-YYYY-MM-####).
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
  const scopeRef = useFormNavigationScope<HTMLFormElement>();
  const amountRef = useRef<HTMLInputElement | null>(null);
  const bonusRef = useRef<HTMLButtonElement | null>(null);
  const deductionRef = useRef<HTMLButtonElement | null>(null);

  const { employees, positions } = useEmployeeSalaryPositions({ enabled: open });
  const { save: saveAdjustment } = useHrPayrollAdjustmentMutations();

  const [employeeId, setEmployeeId] = useState<string>(initialEmployeeId ?? "");
  const [kind, setKind] = useState<EmployeeAdjustmentKind>(defaultKind);
  const [amount, setAmount] = useState("");
  const [entryDate, setEntryDate] = useState(todayKey);
  const [reason, setReason] = useState("");
  const [receipt, setReceipt] = useState<PayrollReceipt | null>(null);

  const focusKind = (target: EmployeeAdjustmentKind) =>
    window.requestAnimationFrame(() =>
      (target === "BONUS" ? bonusRef : deductionRef).current?.focus(),
    );
  const focusAmount = () =>
    window.requestAnimationFrame(() => {
      amountRef.current?.focus();
      amountRef.current?.select();
    });

  useEffect(() => {
    if (!open) return;
    setEmployeeId(initialEmployeeId ?? "");
    setKind(defaultKind);
    setAmount("");
    setEntryDate(todayKey());
    setReason("");
    if (!initialEmployeeId) return;
    // الموظف محدد مسبقاً: تبدأ الخطوة التالية مباشرة (نوع العملية).
    const timer = window.setTimeout(
      () => (defaultKind === "BONUS" ? bonusRef : deductionRef).current?.focus(),
      140,
    );
    return () => window.clearTimeout(timer);
  }, [open, initialEmployeeId, defaultKind]);

  const employee = employees.find((e) => e.id === employeeId) ?? null;
  const position = employeeId ? positions.get(employeeId) : undefined;
  const balances = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const [id, pos] of positions) map.set(id, pos.remaining);
    return map;
  }, [positions]);

  const numericAmount = toNumberOrNull(amount) ?? 0;
  const isBonus = kind === "BONUS";
  const remainingBefore = position?.remaining ?? null;
  const remainingAfter =
    remainingBefore == null
      ? null
      : round2(isBonus ? remainingBefore + numericAmount : remainingBefore - numericAmount);

  /** Enter / Space على زر النوع: يختاره وينتقل للمبلغ. الأسهم تبدّل بين النوعين. */
  const onKindKeyDown =
    (target: EmployeeAdjustmentKind) => (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        setKind(target);
        focusAmount();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        const next = target === "BONUS" ? "DEDUCTION" : "BONUS";
        setKind(next);
        focusKind(next);
      }
    };

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!employeeId || numericAmount <= 0 || saveAdjustment.isPending) return;

    const fallbackReason = isBonus
      ? isRtl
        ? "مكافأة للموظف"
        : "Employee bonus"
      : isRtl
        ? "خصم على الموظف"
        : "Employee deduction";
    const finalReason = reason.trim() || fallbackReason;

    try {
      const result = await saveAdjustment.mutateAsync({
        employee_id: employeeId,
        kind,
        amount: numericAmount,
        reason: finalReason,
        entry_date: entryDate,
      });
      setReceipt({
        operationId: result.id,
        kind: isBonus ? "bonus" : "deduction",
        voucherNumber: result.adjustmentNumber ?? null,
        date: entryDate,
        amount: numericAmount,
        employeeName: employee?.full_name_ar || initialEmployeeName,
        employeePhone: employee?.phone ?? null,
        positionName: employee?.position_name ?? null,
        periodLabel: entryDate.slice(0, 7),
        reason: finalReason,
        remainingSalary: remainingAfter,
      });
      onClose();
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    }
  }

  const kindButtonClass = (active: boolean, tone: "bonus" | "deduction") =>
    cn(
      "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-bold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2",
      active
        ? tone === "bonus"
          ? "border-emerald-500 bg-emerald-500/12 text-emerald-700 shadow-xs focus-visible:ring-emerald-500/40 dark:text-emerald-300"
          : "border-rose-500 bg-rose-500/12 text-rose-700 shadow-xs focus-visible:ring-rose-500/40 dark:text-rose-300"
        : "border-border/70 bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:ring-primary/30",
    );

  return (
    <>
      <VortexDrawerDialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
        size="md"
        title={isRtl ? "تسجيل مكافأة أو خصم لموظف" : "Bonus or Deduction"}
        subtitle={
          isRtl
            ? "يُحتسب على راتب الشهر ويصدر له سند مرقّم"
            : "Applied to this month's salary with a numbered voucher"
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
        <form
          ref={scopeRef}
          data-form-nav-scope
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3 py-2"
          noValidate
        >
          {/* الموظف: الأفاتار + المسمى + المتبقي من الراتب داخل المنتقي نفسه */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "الموظف" : "Employee"}
            </label>
            <EmployeePicker
              employees={employees}
              value={employeeId}
              onChange={setEmployeeId}
              balances={balances}
              autoFocus={open && !initialEmployeeId}
              openOnFocus={!initialEmployeeId}
              onSelectForward={() => focusKind(kind)}
              placeholder={isRtl ? "اختر موظفاً..." : "Select employee..."}
            />
            {position && position.monthlySalary != null && (
              <SalaryBreakdown
                isAr={isRtl}
                salary={position.monthlySalary}
                bonuses={position.pendingBonuses}
                deductions={position.pendingDeductions}
                withdrawn={position.withdrawn}
              />
            )}
          </div>

          {/* نوع العملية */}
          <section className="space-y-1.5">
            <label className="block text-xs font-bold text-foreground">
              {isRtl ? "نوع العملية" : "Operation Type"}
            </label>
            <div
              role="radiogroup"
              aria-label={isRtl ? "نوع العملية" : "Operation type"}
              className="grid grid-cols-2 gap-2"
            >
              <button
                ref={bonusRef}
                type="button"
                role="radio"
                aria-checked={isBonus}
                data-form-nav
                onClick={() => setKind("BONUS")}
                onKeyDown={onKindKeyDown("BONUS")}
                className={kindButtonClass(isBonus, "bonus")}
              >
                <Award className="size-4 shrink-0" />
                <span>{isRtl ? "مكافأة" : "Bonus"}</span>
              </button>
              <button
                ref={deductionRef}
                type="button"
                role="radio"
                aria-checked={!isBonus}
                data-form-nav
                onClick={() => setKind("DEDUCTION")}
                onKeyDown={onKindKeyDown("DEDUCTION")}
                className={kindButtonClass(!isBonus, "deduction")}
              >
                <MinusCircle className="size-4 shrink-0" />
                <span>{isRtl ? "خصم" : "Deduction"}</span>
              </button>
            </div>
          </section>

          {/* المبلغ — التفقيط يظهر مرة واحدة من AmountInput نفسه */}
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
              data-form-nav
              min={0.01}
              value={numericAmount > 0 ? numericAmount : null}
              onValueChange={(v) => setAmount(v == null ? "" : String(v))}
              placeholder="0"
              disabled={saveAdjustment.isPending}
              aria-label={isBonus ? "مبلغ المكافأة" : "مبلغ الخصم"}
              wordsClassName="text-[10px]"
              containerClassName="min-w-0 [&_input]:h-11 [&_input]:rounded-xl [&_input]:bg-background [&_input]:text-base [&_input]:font-black"
            />
            {numericAmount > 0 && remainingAfter != null && (
              <div
                className={cn(
                  "flex items-center justify-between rounded-lg px-2 py-1 text-[11px] font-semibold",
                  isBonus
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                )}
              >
                <span>
                  {isRtl ? "صافي المتبقي من الراتب بعد العملية" : "Remaining salary after"}
                </span>
                <span className="font-mono font-bold tabular-nums [unicode-bidi:isolate]">
                  {remainingAfter < 0 ? "−" : ""}
                  {money(Math.abs(remainingAfter))}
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
                navField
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
                data-form-nav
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
            disabled={!employeeId || numericAmount <= 0}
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

      <PayrollReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </>
  );
}
