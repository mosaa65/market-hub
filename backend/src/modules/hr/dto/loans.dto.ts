import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** المرحلة 7 — القروض والسلف. */

const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });
const money = z.number().finite().min(0, { message: "المبلغ لا يمكن أن يكون سالباً" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

export const createLoanSchema = z.object({
  employee_id: uuid,
  kind: z.enum(["LOAN", "ADVANCE"]).default("LOAN"),
  principal: z.number().finite().positive({ message: "مبلغ القرض يجب أن يكون أكبر من صفر" }),
  installments_count: z.number().int().min(1, { message: "عدد الأقساط 1 على الأقل" }),
  installment_amount: money.default(0),
  start_period_id: uuid.nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  /** نوع سند السلفة للترقيم: سحب من الراتب (ADV) أو صرف راتب/المتبقي (SAL). */
  voucher_kind: z.enum(["advance", "salary_payment"]).nullable().optional(),
  /** تاريخ السند — يحدد شهر/سنة رقم السند. */
  document_date: isoDate.nullable().optional(),
});
export class CreateLoanDto extends createZodDto(createLoanSchema) {}

export const disburseLoanSchema = z.object({
  id: uuid,
  payment_account_code: z.string().trim().min(1).max(20),
  entry_date: isoDate.nullable().optional(),
  reference: z.string().trim().max(200).nullable().optional(),
});
export class DisburseLoanDto extends createZodDto(disburseLoanSchema) {}

export const loanActionSchema = z.object({
  id: uuid,
  reason: z.string().trim().max(500).nullable().optional(),
});
export class LoanActionDto extends createZodDto(loanActionSchema) {}

export const loanListSchema = z.object({
  status: z.enum(["DRAFT", "ACTIVE", "SETTLED", "WRITTEN_OFF", "CANCELLED"]).optional(),
  employee_id: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
export class LoanListDto extends createZodDto(loanListSchema) {}
