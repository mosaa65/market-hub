/**
 * HR — خطّافات الحضور والورديات والعطلات والوقت الإضافي.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import type {
  HrAttendanceFilters,
  HrAttendanceImportRow,
  HrAttendanceInput,
  HrHoliday,
  HrShift,
  HrShiftAssignment,
} from "@/lib/hr/types";
import { hrKeys } from "@/hooks/use-hr";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "تعذّر إكمال العملية";
}

export const attendanceKeys = {
  shifts: () => [...hrKeys.all, "shifts"] as const,
  shiftAssignments: (filters: { employee_id?: string; shift_id?: string; active_on?: string }) =>
    [...hrKeys.all, "shift-assignments", filters] as const,
  holidays: (year?: number) => [...hrKeys.all, "holidays", year ?? "all"] as const,
  days: (filters: HrAttendanceFilters) => [...hrKeys.all, "attendance", filters] as const,
  overtime: (filters: { from?: string; to?: string; status?: string }) =>
    [...hrKeys.all, "overtime", filters] as const,
};

/* ------------------------------ الورديات ------------------------------ */

export function useHrShifts() {
  return useQuery({
    queryKey: attendanceKeys.shifts(),
    queryFn: () => nestApi.hr.listShifts(),
    select: (data) => data.shifts,
    staleTime: 60_000,
  });
}

export function useHrShiftMutations() {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (dto: Partial<HrShift> & { code: string; name_ar: string }) =>
      nestApi.hr.saveShift(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: attendanceKeys.shifts() });
      toast.success("تم حفظ الوردية");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteShift(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: attendanceKeys.shifts() });
      toast.success("تم حذف الوردية");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return { save, remove };
}

/* --------------------------- إسناد الورديات --------------------------- */

export function useHrShiftAssignments(
  filters: { employee_id?: string; shift_id?: string; active_on?: string } = {},
) {
  return useQuery({
    queryKey: attendanceKeys.shiftAssignments(filters),
    queryFn: () => nestApi.hr.listShiftAssignments(filters),
    select: (data) => data.assignments,
    staleTime: 30_000,
  });
}

export function useHrShiftAssignmentMutations() {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [...hrKeys.all, "shift-assignments"] });

  const assign = useMutation({
    mutationFn: (dto: {
      employee_id: string;
      shift_id: string;
      effective_from: string;
      effective_to?: string | null;
      notes?: string | null;
    }) => nestApi.hr.assignShift(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إسناد الوردية");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteShiftAssignment(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم إلغاء الإسناد");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { assign, remove };
}

/* ------------------------------ العطلات ------------------------------ */

export function useHrHolidays(year?: number) {
  return useQuery({
    queryKey: attendanceKeys.holidays(year),
    queryFn: () => nestApi.hr.listHolidays(year),
    select: (data) => data.holidays,
    staleTime: 60_000,
  });
}

export function useHrHolidayMutations() {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (dto: Partial<HrHoliday> & { holiday_date: string; name_ar: string }) =>
      nestApi.hr.saveHoliday(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "holidays"] });
      toast.success("تم حفظ العطلة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteHoliday(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "holidays"] });
      toast.success("تم حذف العطلة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return { save, remove };
}

/* ------------------------------ الحضور ------------------------------ */

export function useHrAttendance(filters: HrAttendanceFilters) {
  return useQuery({
    queryKey: attendanceKeys.days(filters),
    queryFn: () => nestApi.hr.listAttendance(filters),
    select: (data) => data.days,
    staleTime: 15_000,
  });
}

export function useHrAttendanceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rows: HrAttendanceInput[]) => nestApi.hr.saveAttendance(rows),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "attendance"] });
      toast.success(`تم حفظ الحضور (${data.affected} صف)`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

export function useHrAttendanceImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rows: HrAttendanceImportRow[]) => nestApi.hr.importAttendance(rows),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "attendance"] });
      toast.success(`تم استيراد ${data.imported} صف، وفشل ${data.failed}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/* --------------------------- الوقت الإضافي --------------------------- */

export function useHrOvertime(filters: { from?: string; to?: string; status?: string } = {}) {
  return useQuery({
    queryKey: attendanceKeys.overtime(filters),
    queryFn: () => nestApi.hr.listOvertime(filters),
    select: (data) => data.requests,
    staleTime: 15_000,
  });
}

export function useHrOvertimeMutations() {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: [...hrKeys.all, "overtime"] });

  const save = useMutation({
    mutationFn: (dto: {
      id?: string;
      employee_id: string;
      work_date: string;
      minutes: number;
      multiplier: number;
      reason?: string | null;
      submit?: boolean;
    }) => nestApi.hr.saveOvertime(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ طلب الوقت الإضافي");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const decide = useMutation({
    mutationFn: (dto: { id: string; approve: boolean; reason?: string | null }) =>
      nestApi.hr.decideOvertime(dto),
    onSuccess: (_d, vars) => {
      invalidate();
      toast.success(vars.approve ? "تم اعتماد الطلب" : "تم رفض الطلب");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteOvertime(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم حذف الطلب");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, decide, remove };
}
