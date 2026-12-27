/**
 * Hooks جلسات الكاشير — بند E8. القراءة من الجداول (RLS للطاقم)، والكتابة عبر
 * endpoints الخادم فقط.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import { useAuth } from "@/lib/auth";
import {
  fetchCashierSession,
  fetchCashierSessions,
  fetchMyOpenSession,
  type CashierSessionStatus,
} from "@/lib/cashier/sessions";

export const CASHIER_SESSIONS_KEY = ["cashier", "sessions"] as const;

export function useCashierSessions(
  filter: { status?: CashierSessionStatus | "ALL"; cashboxId?: string | null } = {},
) {
  return useQuery({
    queryKey: [...CASHIER_SESSIONS_KEY, "list", filter.status ?? "ALL", filter.cashboxId ?? null],
    queryFn: () => fetchCashierSessions(filter),
    staleTime: 30_000,
  });
}

export function useCashierSession(sessionId: string | null | undefined) {
  return useQuery({
    queryKey: [...CASHIER_SESSIONS_KEY, "detail", sessionId],
    queryFn: () => fetchCashierSession(sessionId as string),
    enabled: Boolean(sessionId),
  });
}

/** جلسة المستخدم الحالي المفتوحة إن وجدت. */
export function useMyOpenCashierSession() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  return useQuery({
    queryKey: [...CASHIER_SESSIONS_KEY, "mine", userId],
    queryFn: () => fetchMyOpenSession(userId as string),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
}

/** المدير/المالك وحدهما يعتمدان الإغلاق (D8) — الواجهة تخفي الزر فقط. */
export function useCanApproveCashierSession(): boolean {
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  return isPlatformAdmin || isPlatformSuperadmin || hasRole("owner") || hasRole("manager");
}

function useInvalidateSessions() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: CASHIER_SESSIONS_KEY });
    void qc.invalidateQueries({ queryKey: ["cashboxes"] });
  };
}

export function useOpenCashierSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({
    mutationFn: nestApi.cashier.openSession,
    onSuccess: invalidate,
  });
}

export function useCloseCashierSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({
    mutationFn: nestApi.cashier.closeSession,
    onSuccess: invalidate,
  });
}

export function useApproveCashierSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({
    mutationFn: nestApi.cashier.approveSession,
    onSuccess: invalidate,
  });
}
