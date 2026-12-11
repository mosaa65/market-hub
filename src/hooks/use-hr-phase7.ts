/**
 * HR — المرحلة 7: القروض، الدفع، الإنهاء، المستندات، العهد، التقارير.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { nestApi } from "@/lib/api/nest-client";
import { hrKeys } from "@/hooks/use-hr";

function err(error: unknown): string {
  return error instanceof Error ? error.message : "تعذّر إكمال العملية";
}

export const p7Keys = {
  loans: (filters: { status?: string; employee_id?: string }) =>
    [...hrKeys.all, "loans", filters] as const,
  loan: (id: string) => [...hrKeys.all, "loan", id] as const,
  payments: (runId: string) => [...hrKeys.all, "payments", runId] as const,
  terminations: (filters: { status?: string; employee_id?: string }) =>
    [...hrKeys.all, "terminations", filters] as const,
  termination: (id: string) => [...hrKeys.all, "termination", id] as const,
  docTypes: () => [...hrKeys.all, "document-types"] as const,
  documents: (filters: Record<string, unknown>) => [...hrKeys.all, "documents", filters] as const,
  assets: (filters: Record<string, unknown>) => [...hrKeys.all, "assets", filters] as const,
  dashboard: () => [...hrKeys.all, "dashboard"] as const,
  report: (path: string, filters: Record<string, unknown>) =>
    [...hrKeys.all, "report", path, filters] as const,
};

/* ------------------------------ القروض ------------------------------ */

export function useHrLoans(filters: { status?: string; employee_id?: string } = {}) {
  return useQuery({
    queryKey: p7Keys.loans(filters),
    queryFn: () => nestApi.hr.listLoans(filters),
    select: (d) => d.loans,
    staleTime: 15_000,
  });
}

export function useHrLoan(id: string | undefined) {
  return useQuery({
    queryKey: p7Keys.loan(id ?? ""),
    queryFn: () => nestApi.hr.getLoan(id!),
    enabled: Boolean(id),
    staleTime: 10_000,
  });
}

export function useHrLoanMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: [...hrKeys.all, "loans"] });

  const create = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.createLoan>[0]) => nestApi.hr.createLoan(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إنشاء القرض وجدولته");
    },
    onError: (e) => toast.error(err(e)),
  });
  const disburse = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.disburseLoan>[0]) =>
      nestApi.hr.disburseLoan(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم صرف القرض وترحيل القيد");
    },
    onError: (e) => toast.error(err(e)),
  });
  const cancel = useMutation({
    mutationFn: (dto: { id: string; reason?: string }) => nestApi.hr.cancelLoan(dto.id, dto.reason),
    onSuccess: () => {
      invalidate();
      toast.success("تم إلغاء القرض");
    },
    onError: (e) => toast.error(err(e)),
  });
  return { create, disburse, cancel };
}

/* ------------------------------ الدفع (P-02) ------------------------------ */

export function useHrPaymentsSummary(runId: string | undefined) {
  return useQuery({
    queryKey: p7Keys.payments(runId ?? ""),
    queryFn: () => nestApi.hr.getPaymentsSummary(runId!),
    enabled: Boolean(runId),
    staleTime: 10_000,
  });
}

export function useHrPayRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.payRun>[0]) => nestApi.hr.payRun(dto),
    onSuccess: (d, vars) => {
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "payments", vars.run_id] });
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "payroll-run", vars.run_id] });
      void qc.invalidateQueries({ queryKey: [...hrKeys.all, "payroll-runs"] });
      toast.success(
        d.fullyPaid
          ? "تمت تسوية الرواتب بالكامل"
          : `دفعة جزئية: ${d.outstanding?.toFixed(2) ?? "?"} متبقٍ`,
      );
    },
    onError: (e) => toast.error(err(e)),
  });
}

/* ------------------------------ الإنهاء ------------------------------ */

export function useHrTerminations(filters: { status?: string; employee_id?: string } = {}) {
  return useQuery({
    queryKey: p7Keys.terminations(filters),
    queryFn: () => nestApi.hr.listTerminations(filters),
    select: (d) => d.terminations,
    staleTime: 15_000,
  });
}

export function useHrTerminationMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: [...hrKeys.all, "terminations"] });

  const create = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.createTermination>[0]) =>
      nestApi.hr.createTermination(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إنشاء الإنهاء");
    },
    onError: (e) => toast.error(err(e)),
  });
  const approve = useMutation({
    mutationFn: (id: string) => nestApi.hr.approveTermination(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم اعتماد الإنهاء");
    },
    onError: (e) => toast.error(err(e)),
  });
  const settle = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.settleTermination>[0]) =>
      nestApi.hr.settleTermination(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تمت التسوية النهائية");
    },
    onError: (e) => toast.error(err(e)),
  });
  const cancel = useMutation({
    mutationFn: (dto: { id: string; reason?: string }) =>
      nestApi.hr.cancelTermination(dto.id, dto.reason),
    onSuccess: () => {
      invalidate();
      toast.success("تم إلغاء الإنهاء");
    },
    onError: (e) => toast.error(err(e)),
  });
  return { create, approve, settle, cancel };
}

/* ------------------------------ المستندات ------------------------------ */

export function useHrDocumentTypes() {
  return useQuery({
    queryKey: p7Keys.docTypes(),
    queryFn: () => nestApi.hr.listDocumentTypes(),
    select: (d) => d.types,
    staleTime: 60_000,
  });
}

export function useHrDocumentTypeMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: p7Keys.docTypes() });
  const save = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.saveDocumentType>[0]) =>
      nestApi.hr.saveDocumentType(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ نوع المستند");
    },
    onError: (e) => toast.error(err(e)),
  });
  return { save };
}

export function useHrDocuments(
  filters: {
    employee_id?: string;
    expiring_within_days?: number;
  } = {},
) {
  return useQuery({
    queryKey: p7Keys.documents(filters),
    queryFn: () => nestApi.hr.listDocuments(filters),
    select: (d) => d.documents,
    staleTime: 15_000,
  });
}

export function useHrDocumentMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: [...hrKeys.all, "documents"] });
  const save = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.saveDocument>[0]) =>
      nestApi.hr.saveDocument(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ المستند");
    },
    onError: (e) => toast.error(err(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => nestApi.hr.deleteDocument(id),
    onSuccess: () => {
      invalidate();
      toast.success("تم حذف المستند");
    },
    onError: (e) => toast.error(err(e)),
  });
  return { save, remove };
}

/* ------------------------------ العهد ------------------------------ */

export function useHrAssets(filters: { employee_id?: string; status?: string } = {}) {
  return useQuery({
    queryKey: p7Keys.assets(filters),
    queryFn: () => nestApi.hr.listAssets(filters),
    select: (d) => d.assets,
    staleTime: 15_000,
  });
}

export function useHrAssetMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: [...hrKeys.all, "assets"] });
  const save = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.saveAsset>[0]) => nestApi.hr.saveAsset(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم حفظ العهدة");
    },
    onError: (e) => toast.error(err(e)),
  });
  const returnAsset = useMutation({
    mutationFn: (dto: Parameters<typeof nestApi.hr.returnAsset>[0]) => nestApi.hr.returnAsset(dto),
    onSuccess: () => {
      invalidate();
      toast.success("تم إرجاع العهدة");
    },
    onError: (e) => toast.error(err(e)),
  });
  return { save, returnAsset };
}

/* ------------------------------ لوحة/تقارير ------------------------------ */

export function useHrDashboard() {
  return useQuery({
    queryKey: p7Keys.dashboard(),
    queryFn: () => nestApi.hr.getHrDashboard(),
    select: (d) => d.dashboard,
    staleTime: 30_000,
  });
}

export function useHrReport<T>(
  path: string,
  filters: Record<string, unknown> = {},
  enabled = true,
) {
  return useQuery({
    queryKey: p7Keys.report(path, filters),
    queryFn: () => nestApi.hr.hrReport<T>(path, filters as never),
    enabled,
    staleTime: 30_000,
  });
}
