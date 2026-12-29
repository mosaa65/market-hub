/**
 * Expenses Execution Bridge
 *
 * جسر موحد لحركات واعتمادات المصروفات.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import { nestApi } from "@/lib/api/nest-client";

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
  /** مفتاح إعادة الإرسال — يمنع إنشاء مصروفين عند تكرار النقر. */
  idempotencyKey?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
}): Promise<{ ok: boolean; entryId?: string; entry?: any }> {
  const res = await nestApi.expenses.createExpense(args);
  return {
    ok: true,
    entryId: res.entryId,
    entry: {
      id: res.entryId,
      reference: res.entryNumber,
      status: res.status,
      version: res.version,
      total_amount: res.totalAmount,
    },
  };
}

async function executeSubmitExpense(entryId: string): Promise<{ ok: boolean }> {
  return nestApi.expenses.submitExpense(entryId);
}
