/**
 * Expenses Execution Bridge
 *
 * جسر موحد لحركات واعتمادات المصروفات:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.expenses`.
 *  2. إذا تعذر الوصول لخادم NestJS المستقل، يعود تلقائياً (Graceful Fallback) إلى
 *     الدوال المدمجة.
 */
import { nestApi } from "@/lib/api/nest-client";
import { createExpenseFn } from "@/functions/expenses/create-expense";
import { submitExpenseFn, postExpenseFn } from "@/functions/expenses/expense-transitions";

export async function executeCreateExpense(args: {
  lines: Array<{
    description?: string | null;
    category_id?: string | null;
    quantity?: number;
    unit_price?: number;
    tax_rate?: number;
    cost_center_id?: string | null;
    project_id?: string | null;
    note?: string | null;
  }>;
  expenseDate?: string | null;
  dueDate?: string | null;
  entryType?: string | null;
  payeeType?: string | null;
  payeeName?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  warehouseId?: string | null;
  costCenterId?: string | null;
  projectId?: string | null;
  description?: string | null;
  note?: string | null;
  submit?: boolean;
}): Promise<{ ok: boolean; entryId?: string; entry?: any }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.expenses.createExpense(args);
      return { ok: true, entryId: res.entryId, entry: res };
    } catch (err: any) {
      console.warn("[Bridge] NestJS create expense failed, falling back to internal runner:", err.message);
    }
  }

  const res = await createExpenseFn({ data: args as any });
  return { ok: res.ok, entry: (res as any).entry };
}

export async function executeSubmitExpense(entryId: string): Promise<{ ok: boolean }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.expenses.submitExpense(entryId);
      return res;
    } catch (err: any) {
      console.warn("[Bridge] NestJS submit expense failed, falling back to internal runner:", err.message);
    }
  }

  const res = await submitExpenseFn({ data: { entryId } });
  return { ok: res.ok };
}
