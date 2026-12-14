/**
 * HR — خطّافات الموظفين والعقود ومكوّنات الراتب.
 * كل شيء عبر `nestApi.hr` — لا استعلامات مباشرة على Supabase.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import type {
  HrContract,
  HrEmployee,
  HrEmployeeListFilters,
  HrSalaryComponent,
} from "@/lib/hr/types";
import { hrKeys } from "@/hooks/use-hr";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "تعذّر إكمال العملية";
}

export const employeeKeys = {
  list: (filters: HrEmployeeListFilters = {}) => [...hrKeys.all, "employees", filters] as const,
  detail: (id: string) => [...hrKeys.all, "employee", id] as const,
  contracts: (id: string) => [...hrKeys.all, "employee", id, "contracts"] as const,
  employeeComponents: (id: string) => [...hrKeys.all, "employee", id, "components"] as const,
  components: () => [...hrKeys.all, "salary-components"] as const,
};

/* ------------------------------ الموظفون ------------------------------ */

export function useHrEmployees(filters: HrEmployeeListFilters = {}) {
  return useQuery({
    queryKey: employeeKeys.list(filters),
    queryFn: () => nestApi.hr.listEmployees(filters),
    staleTime: 20_000,
  });
}

export function useHrEmployee(id: string | undefined) {
  return useQuery({
    queryKey: employeeKeys.detail(id ?? ""),
    queryFn: () => nestApi.hr.getEmployee(id!),
    enabled: Boolean(id),
    staleTime: 20_000,
  });
}

export function useHrEmployeeMutations() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: Partial<HrEmployee> & { full_name_ar: string; hire_date: string }) =>
      nestApi.hr.saveEmployee(dto),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "employees"] });
      void qc.invalidateQueries({ queryKey: hrKeys.positions() });
      const targetId = res?.id ?? vars.id;
      if (targetId) {
        void qc.invalidateQueries({ queryKey: employeeKeys.detail(targetId) });
      }
      toast.success("تم حفظ الموظف");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/* ------------------------------ العقود ------------------------------ */

export function useHrContracts(employeeId: string | undefined) {
  return useQuery({
    queryKey: employeeKeys.contracts(employeeId ?? ""),
    queryFn: () => nestApi.hr.listContracts(employeeId!),
    enabled: Boolean(employeeId),
    staleTime: 20_000,
  });
}

export function useHrContractMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: Partial<HrContract> & { employee_id: string; start_date: string }) =>
      nestApi.hr.saveContract(dto),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: employeeKeys.contracts(vars.employee_id) });
      void qc.invalidateQueries({ queryKey: employeeKeys.detail(vars.employee_id) });
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "employees"] });
      toast.success("تم حفظ العقد");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/* --------------------------- مكوّنات الراتب --------------------------- */

export function useHrSalaryComponents() {
  return useQuery({
    queryKey: employeeKeys.components(),
    queryFn: () => nestApi.hr.listComponents(),
    select: (data) => data.components,
    staleTime: 60_000,
  });
}

export function useHrComponentMutations() {
  const qc = useQueryClient();

  const save = useMutation({
    mutationFn: (dto: Partial<HrSalaryComponent> & { code: string; name_ar: string }) =>
      nestApi.hr.saveComponent(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: employeeKeys.components() });
      toast.success("تم حفظ المكوّن");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteComponent(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: employeeKeys.components() });
      toast.success("تم حذف المكوّن");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { save, remove };
}

export function useHrEmployeeComponents(employeeId: string | undefined) {
  return useQuery({
    queryKey: employeeKeys.employeeComponents(employeeId ?? ""),
    queryFn: () => nestApi.hr.listEmployeeComponents(employeeId!),
    enabled: Boolean(employeeId),
    staleTime: 20_000,
  });
}

export function useHrEmployeeComponentMutations(employeeId: string) {
  const qc = useQueryClient();

  const assign = useMutation({
    mutationFn: (dto: {
      component_id: string;
      amount?: number | null;
      rate?: number | null;
      effective_from: string;
      effective_to?: string | null;
      notes?: string | null;
    }) => nestApi.hr.assignComponent({ employee_id: employeeId, ...dto }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: employeeKeys.employeeComponents(employeeId) });
      void qc.invalidateQueries({ queryKey: employeeKeys.detail(employeeId) });
      toast.success("تم إسناد المكوّن");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.removeEmployeeComponent(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: employeeKeys.employeeComponents(employeeId) });
      toast.success("تمت إزالة الإسناد");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return { assign, remove };
}
