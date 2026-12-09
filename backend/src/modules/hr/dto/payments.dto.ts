import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** المرحلة 7 — دفعات الرواتب (P-02). */

const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

export const PAYMENT_METHODS = [
  "cash",
  "bank_transfer",
  "wallet",
  "cheque",
  "card",
  "other",
] as const;

export const payRunSchema = z
  .object({
    run_id: uuid,
    /** موظفون محددون؛ فارغ = كل السطور غير المدفوعة. */
    employee_ids: z.array(uuid).optional(),
    /** سقف المبلغ الكلي (للدفع الجزئي)؛ فارغ = صافي المستحق بالكامل. */
    amount: z.number().finite().positive().optional(),
    payment_method: z.enum(PAYMENT_METHODS).default("bank_transfer"),
    payment_date: isoDate.optional(),
    cashbox_id: uuid.nullable().optional(),
    bank_account_id: uuid.nullable().optional(),
    payment_method_id: z.string().trim().max(60).nullable().optional(),
    reference: z.string().trim().max(200).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    idempotency_key: z.string().trim().max(120).optional(),
  })
  .refine(
    (v) =>
      Boolean(v.cashbox_id) ||
      Boolean(v.bank_account_id) ||
      Boolean(v.payment_method_id) ||
      v.payment_method === "cash" ||
      v.payment_method === "cheque",
    { message: "يجب تحديد الصندوق أو الحساب البنكي أو طريقة دفع صالحة" },
  );
export class PayRunDto extends createZodDto(payRunSchema) { }

export const paymentSummarySchema = z.object({
  run_id: uuid,
});
export class PaymentSummaryDto extends createZodDto(paymentSummarySchema) { }
