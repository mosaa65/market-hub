/**
 * HR — خطّافات الإجازات (أنواع، أرصدة، استحقاق، طلبات).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import type { HrLeaveBalance, HrLeaveRequestFilters, HrLeaveType } from "@/lib/hr/types";
import { hrKeys } from "@/hooks/use-hr";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "تعذّر إكمال العملية";
}

export const leaveKeys = {
  types: () => [...hrKeys.all, "leave-types"] as const,
  balances: (filters: { year?: number; employee_id?: string; leave_type_id?: string }) =>
    [...hrKeys.all, "leave-balances", filters] as const,
  requests: (filters: HrLeaveRequestFilters) => [...hrKeys.all, "leaves", filters] as const,
};

/* ------------------------------ الأنواع ------------------------------ */

export function useHrLeaveTypes() {
  return useQuery({
    queryKey: leaveKeys.types(),
    queryFn: () => nestApi.hr.listLeaveTypes(),
    select: (data) => data.types,
    staleTime: 60_000,
  });
}

export function useHrLeaveTypeMutations() {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (dto: Partial<HrLeaveType> & { code: string; name_ar: string }) =>
      nestApi.hr.saveLeaveType(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: leaveKeys.types() });
      toast.success("تم حفظ نوع الإجازة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteLeaveType(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: leaveKeys.types() });
      toast.success("تم حذف نوع الإجازة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return { save, remove };
}

/* ------------------------------ الأرصدة ------------------------------ */

export function useHrLeaveBalances(
  filters: { year?: number; employee_id?: string; leave_type_id?: string } = {},
) {
  return useQuery({
    queryKey: leaveKeys.balances(filters),
    queryFn: () => nestApi.hr.listLeaveBalances(filters),
    select: (data) => data.balances,
    staleTime: 20_000,
  });
}

export function useHrLeaveBalanceMutations() {
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: (dto: {
      employee_id: string;
      leave_type_id: string;
      year: number;
      entitled_days: number;
      carried_forward: number;
      notes?: string | null;
    }) => nestApi.hr.saveLeaveBalance(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "leave-balances"] });
      toast.success("تم حفظ الاستحقاق");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const accrue = useMutation({
    mutationFn: (dto: { period: string; employee_id?: string }) => nestApi.hr.runLeaveAccrual(dto),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "leave-balances"] });
      toast.success(
        data.inserted > 0
          ? `تم تسجيل استحقاق ${data.inserted} صفاً`
          : "لا استحقاق جديد — الفترة مسجلة مسبقاً",
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, accrue };
}

/* ------------------------------ الطلبات ------------------------------ */

export function useHrLeaveRequests(filters: HrLeaveRequestFilters = {}) {
  return useQuery({
    queryKey: leaveKeys.requests(filters),
    queryFn: () => nestApi.hr.listLeaves(filters),
    select: (data) => data.requests,
    staleTime: 15_000,
  });
}

export function useHrLeaveMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: [...hrKeys.all, "leaves"] });
    void qc.invalidateQueries({ queryKey: [...hrKeys.all, "leave-balances"] });
  };

  const save = useMutation({
    mutationFn: (dto: {
      id?: string;
      employee_id: string;
      leave_type_id: string;
      start_date: string;
      end_date: string;
      days?: number;
      reason?: string | null;
      submit?: boolean;
    }) => nestApi.hr.saveLeave(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ طلب الإجازة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const decide = useMutation({
    mutationFn: (dto: { id: string; approve: boolean; reason?: string | null }) =>
      nestApi.hr.decideLeave(dto),
    onSuccess: (_d, vars) => {
      invalidate();
      toast.success(vars.approve ? "تم اعتماد الإجازة" : "تم رفض الإجازة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const cancel = useMutation({
    mutationFn: (dto: { id: string; reason?: string | null }) => nestApi.hr.cancelLeave(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إلغاء الطلب");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteLeave(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم حذف الطلب");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, decide, cancel, remove };
}

export type { HrLeaveBalance };
