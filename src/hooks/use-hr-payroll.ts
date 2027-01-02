/**
 * HR — خطّافات الرواتب: الفترات، التشغيلات، السطور، التعديلات.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import type { HrPayrollPeriod } from "@/lib/hr/types";
import { hrKeys } from "@/hooks/use-hr";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "تعذّر إكمال العملية";
}

const payrollKeys = {
  periods: () => [...hrKeys.all, "payroll-periods"] as const,
  runs: (filters: { status?: string; period_id?: string }) =>
    [...hrKeys.all, "payroll-runs", filters] as const,
  run: (id: string) => [...hrKeys.all, "payroll-run", id] as const,
  payslips: (runId: string) => [...hrKeys.all, "payroll-payslips", runId] as const,
  line: (lineId: string) => [...hrKeys.all, "payroll-line", lineId] as const,
  journal: (runId: string) => [...hrKeys.all, "payroll-journal", runId] as const,
  ledgerMappings: () => [...hrKeys.all, "ledger-mappings"] as const,
  adjustments: () => [...hrKeys.all, "payroll-adjustments"] as const,
};

/* ------------------------------ الفترات ------------------------------ */

export function useHrPayrollPeriods() {
  return useQuery({
    queryKey: payrollKeys.periods(),
    queryFn: () => nestApi.hr.listPayrollPeriods(),
    select: (data) => data.periods,
    staleTime: 30_000,
  });
}

function useHrPayrollPeriodMutations() {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: payrollKeys.periods() });

  const save = useMutation({
    mutationFn: (dto: {
      id?: string;
      year: number;
      month: number;
      start_date: string;
      end_date: string;
      pay_date?: string | null;
      notes?: string | null;
    }) => nestApi.hr.savePayrollPeriod(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ الفترة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const setStatus = useMutation({
    mutationFn: (dto: { id: string; status: "OPEN" | "CLOSED" }) =>
      nestApi.hr.setPayrollPeriodStatus(dto),
    onSuccess: (_d, vars) => {
      invalidate();
      toast.success(vars.status === "CLOSED" ? "تم إقفال الفترة" : "تم فتح الفترة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, setStatus };
}

/* ------------------------------ التشغيلات ------------------------------ */

export function useHrPayrollRuns(filters: { status?: string; period_id?: string } = {}) {
  return useQuery({
    queryKey: payrollKeys.runs(filters),
    queryFn: () => nestApi.hr.listPayrollRuns(filters),
    select: (data) => data.runs,
    staleTime: 15_000,
  });
}

function useHrPayrollRun(id: string | undefined) {
  return useQuery({
    queryKey: payrollKeys.run(id ?? ""),
    queryFn: () => nestApi.hr.getPayrollRun(id!),
    enabled: Boolean(id),
    staleTime: 10_000,
  });
}

export function useHrPayrollPayslips(runId: string | undefined) {
  return useQuery({
    queryKey: payrollKeys.payslips(runId ?? ""),
    queryFn: () => nestApi.hr.getPayrollPayslips(runId!),
    enabled: Boolean(runId),
    staleTime: 30_000,
  });
}

function useHrPayrollLineComponents(lineId: string | null) {
  return useQuery({
    queryKey: payrollKeys.line(lineId ?? ""),
    queryFn: () => nestApi.hr.getPayrollLine(lineId!),
    enabled: Boolean(lineId),
    staleTime: 60_000,
  });
}

export function useHrPayrollRunActions() {
  const qc = useQueryClient();
  const invalidate = (id?: string) => {
    void qc.invalidateQueries({ queryKey: [...hrKeys.all, "payroll-runs"] });
    if (id) void qc.invalidateQueries({ queryKey: payrollKeys.run(id) });
  };

  const create = useMutation({
    mutationFn: (dto: {
      period_id: string;
      notes?: string | null;
      currency_code?: string | null;
    }) => nestApi.hr.createPayrollRun(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إنشاء التشغيلة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const calculate = useMutation({
    mutationFn: (id: string) => nestApi.hr.calculatePayrollRun(id),
    onSuccess: (data, id) => {
      invalidate(id);
      const count = data.exceptions.length;
      if (count > 0) {
        toast.warning(`تم الحساب — ${count} استثناء يحتاج مراجعة`);
      } else {
        toast.success(`تم الحساب: ${data.totals.employeeCount} موظف`);
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const review = useMutation({
    mutationFn: (id: string) => nestApi.hr.reviewPayrollRun(id),
    onSuccess: (_d, id) => {
      invalidate(id);
      toast.success("تمت المراجعة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const approve = useMutation({
    mutationFn: (id: string) => nestApi.hr.approvePayrollRun(id),
    onSuccess: (_d, id) => {
      invalidate(id);
      toast.success("تم اعتماد التشغيلة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const cancel = useMutation({
    mutationFn: (dto: { id: string; reason: string }) =>
      nestApi.hr.cancelPayrollRun(dto.id, dto.reason),
    onSuccess: (_d, vars) => {
      invalidate(vars.id);
      toast.success("تم إلغاء التشغيلة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const post = useMutation({
    mutationFn: (dto: { id: string; entry_date?: string | null }) =>
      nestApi.hr.postPayrollRun(dto.id, { entry_date: dto.entry_date }),
    onSuccess: (data, vars) => {
      invalidate(vars.id);
      void qc.invalidateQueries({ queryKey: payrollKeys.journal(vars.id) });
      toast.success(
        data.alreadyPosted
          ? `التشغيلة مُرحّلة بالفعل — القيد ${data.entryNumber ?? ""}`
          : `تم الترحيل — القيد ${data.entryNumber ?? ""}`,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const reverse = useMutation({
    mutationFn: (dto: { id: string; reason: string; reversal_date?: string | null }) =>
      nestApi.hr.reversePayrollRun(dto.id, {
        reason: dto.reason,
        reversal_date: dto.reversal_date,
      }),
    onSuccess: (data, vars) => {
      invalidate(vars.id);
      void qc.invalidateQueries({ queryKey: payrollKeys.journal(vars.id) });
      toast.success(
        data.alreadyReversed
          ? "التشغيلة معكوسة بالفعل"
          : `تم عكس القيد — ${data.reversalNumber ?? ""}`,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { create, calculate, review, approve, cancel, post, reverse };
}

/* ------------------------------ التعديلات ------------------------------ */

export function useHrPayrollAdjustments(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: payrollKeys.adjustments(),
    queryFn: () => nestApi.hr.listPayrollAdjustments(),
    select: (data) => data.adjustments,
    enabled: options?.enabled ?? true,
    staleTime: 20_000,
  });
}

export function useHrPayrollAdjustmentMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: payrollKeys.adjustments() });
    void qc.invalidateQueries({ queryKey: [...hrKeys.all, "employees"] });
  };

  const save = useMutation({
    mutationFn: (dto: {
      id?: string;
      employee_id: string;
      component_id?: string;
      kind?: "BONUS" | "DEDUCTION";
      run_id?: string | null;
      amount: number;
      reason: string;
      entry_date?: string;
    }) => nestApi.hr.savePayrollAdjustment(dto),
    onSuccess: (_data, vars) => {
      invalidate();
      toast.success(vars.kind === "DEDUCTION" ? "تم حفظ الخصم" : "تم حفظ المكافأة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deletePayrollAdjustment(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم حذف السجل");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, remove };
}

export type { HrPayrollPeriod };

/* ------------------------ محاسبة الرواتب (المرحلة 6) ------------------------ */

function useHrPayrollJournal(runId: string | undefined) {
  return useQuery({
    queryKey: payrollKeys.journal(runId ?? ""),
    queryFn: () => nestApi.hr.getPayrollJournal(runId!),
    enabled: Boolean(runId),
    staleTime: 10_000,
  });
}

export function useHrLedgerMappings() {
  return useQuery({
    queryKey: payrollKeys.ledgerMappings(),
    queryFn: () => nestApi.hr.listLedgerMappings(),
    staleTime: 60_000,
  });
}

export function useHrLedgerMappingMutations() {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (dto: { role: string; account_code: string }) => nestApi.hr.saveLedgerMapping(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: payrollKeys.ledgerMappings() });
      toast.success("تم حفظ ربط الحساب");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return { save };
}
