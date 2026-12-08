/**
 * HR — خطّافات البيانات (React Query).
 *
 * لا استعلامات مباشرة على Supabase هنا: كل شيء عبر `nestApi.hr`
 * في تطابق مع ADR-001 (الباك إند مصدر الحقيقة الوحيد).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import type { HrCapability, HrDepartment, HrPosition, HrSettings } from "@/lib/hr/types";

export const hrKeys = {
  all: ["hr"] as const,
  departments: () => [...hrKeys.all, "departments"] as const,
  positions: () => [...hrKeys.all, "positions"] as const,
  settings: () => [...hrKeys.all, "settings"] as const,
  grants: () => [...hrKeys.all, "grants"] as const,
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "تعذّر إكمال العملية";
}

/* ------------------------------ الإدارات ------------------------------ */

export function useHrDepartments() {
  return useQuery({
    queryKey: hrKeys.departments(),
    queryFn: () => nestApi.hr.listDepartments(),
    select: (data) => data.departments,
    staleTime: 30_000,
  });
}

export function useHrDepartmentMutations() {
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: (dto: Partial<HrDepartment> & { name_ar: string }) =>
      nestApi.hr.saveDepartment(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.departments() });
      toast.success("تم حفظ الإدارة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteDepartment(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.departments() });
      toast.success("تم حذف الإدارة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, remove };
}

/* ------------------------------ الوظائف ------------------------------ */

export function useHrPositions() {
  return useQuery({
    queryKey: hrKeys.positions(),
    queryFn: () => nestApi.hr.listPositions(),
    select: (data) => data.positions,
    staleTime: 30_000,
  });
}

export function useHrPositionMutations() {
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: (dto: Partial<HrPosition> & { title_ar: string }) => nestApi.hr.savePosition(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.positions() });
      toast.success("تم حفظ الوظيفة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deletePosition(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.positions() });
      toast.success("تم حذف الوظيفة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, remove };
}

/* ------------------------------ الإعدادات ------------------------------ */

export function useHrSettings() {
  return useQuery({
    queryKey: hrKeys.settings(),
    queryFn: () => nestApi.hr.getSettings(),
    select: (data) => data.settings,
    staleTime: 60_000,
  });
}

export function useHrSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: Partial<HrSettings>) => nestApi.hr.updateSettings(dto),
    onSuccess: (data) => {
      qc.setQueryData(hrKeys.settings(), data);
      toast.success("تم حفظ الإعدادات");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/* ------------------------------ القدرات ------------------------------ */

export function useHrGrants() {
  return useQuery({
    queryKey: hrKeys.grants(),
    queryFn: () => nestApi.hr.listGrants(),
    select: (data) => data.grants,
    staleTime: 30_000,
  });
}

export function useHrGrantMutations() {
  const qc = useQueryClient();

  const grant = useMutation({
    mutationFn: (dto: { user_id: string; capability: HrCapability }) =>
      nestApi.hr.grantCapability(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.grants() });
      toast.success("تم منح القدرة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const revoke = useMutation({
    mutationFn: (dto: { user_id: string; capability: HrCapability }) =>
      nestApi.hr.revokeCapability(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.grants() });
      toast.success("تم سحب القدرة");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { grant, revoke };
}
