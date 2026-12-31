/** Transport (NestJS) — انتقالات دورة حياة المصروف عبر خادم NestJS المستقل وقاعدة البيانات.
 *
 * إصلاحات جوهرية:
 *  - `updateExpenseFn` كانت تُرجع `args.data` (صدى) ولا تحفظ شيئًا.
 *  - `recordExpensePaymentFn` كانت تستدعي `postExpense` بدل `payments`.
 *  - `cancelExpenseFn` كانت تستدعي `decide(approve:false)` → الإلغاء يُسجل رفضًا.
 *  - `closeExpenseFn` كانت تُرجع حالة محلية بلا استدعاء.
 *  - `reverseExpenseFn` كانت تستدعي RPC قديمًا غير موجود.
 */
import { nestApi } from "@/lib/api/nest-client";
import { supabase } from "@/integrations/supabase/client";

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type SerializableRow = JsonValue;

export const updateExpenseFn = async (args: { data: any }) => {
  const res = await nestApi.expenses.updateExpense(args.data);
  return { ok: true as const, entry: res };
};

export const submitExpenseFn = async (args: {
  data: { entryId: string; expectedVersion?: number | null };
}) => {
  const res = await nestApi.expenses.submitExpense(args.data.entryId);
  return { ok: true as const, entry: res };
};

export const decideExpenseFn = async (args: {
  data: {
    entryId: string;
    approve: boolean;
    reason?: string | null;
    expectedVersion?: number | null;
  };
}) => {
  const res = await nestApi.expenses.decideExpense({
    entryId: args.data.entryId,
    approve: args.data.approve,
    reason: args.data.reason ?? null,
  });
  return {
    ok: true as const,
    entry: {
      id: res.entryId,
      status: res.status,
      version: res.version,
    },
  };
};

export const postExpenseFn = async (args: { data: any }) => {
  const res = await nestApi.expenses.postExpense(args.data);
  return {
    ok: true as const,
    entry: {
      id: args.data.entryId,
      status: "POSTED" as const,
      version: args.data.expectedVersion ?? 1,
      journalEntryId: res.journalEntryId,
    },
  };
};

export const recordExpensePaymentFn = async (args: { data: any }) => {
  const res = await nestApi.expenses.recordExpensePayment(args.data);
  return { ok: true as const, entry: res };
};

export const reverseExpensePaymentFn = async (args: {
  data: { paymentId: string; reason?: string | null };
}) => {
  // RPC موجود ومستقر في القاعدة (reverse_expense_payment) وله قيد تعويضي.
  const { data, error } = await (supabase.rpc as any)("reverse_expense_payment", {
    p_payment_id: args.data.paymentId,
    p_reason: args.data.reason ?? undefined,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, entry: data };
};

export const closeExpenseFn = async (args: { data: { entryId: string } }) => {
  const res = await nestApi.expenses.closeExpense({ entryId: args.data.entryId });
  return { ok: true as const, entry: res };
};

export const cancelExpenseFn = async (args: {
  data: { entryId: string; reason: string; expectedVersion?: number | null };
}) => {
  const res = await nestApi.expenses.cancelExpense({
    entryId: args.data.entryId,
    reason: args.data.reason,
    expectedVersion: args.data.expectedVersion ?? null,
  });
  return { ok: true as const, entry: res };
};

export const reverseExpenseFn = async (args: {
  data: { entryId: string; reason?: string | null };
}) => {
  const res = await nestApi.expenses.reverseExpense({
    entryId: args.data.entryId,
    reason: args.data.reason ?? null,
  });
  return { ok: true as const, entry: res };
};
