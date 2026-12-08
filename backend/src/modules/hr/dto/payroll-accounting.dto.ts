import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/**
 * عقود المرحلة 6 — الترحيل المحاسبي للرواتب.
 *
 * الأسماء هنا تُطابق عقد REST في الخطة §11.6:
 *   POST  hr/payroll/runs/:id/post
 *   POST  hr/payroll/runs/:id/reverse
 *   POST  hr/statutory/remit
 *   POST  hr/loans/disburse
 *   POST  hr/eos/provision
 *   POST  hr/eos/settlement
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });
const money = z.number().finite().min(0, { message: "المبلغ لا يمكن أن يكون سالباً" });
const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });

/** اختيار الحساب من دليل الحسابات. */
const accountCode = z
  .string()
  .trim()
  .min(1, { message: "كود الحساب مطلوب" })
  .max(20, { message: "كود الحساب طويل جداً" });

/* ---------------------------- P-01 الترحيل ---------------------------- */

export const postPayrollRunSchema = z.object({
  id: uuid,
  /**
   * تاريخ القيد المحاسبي. افتراضياً = تاريخ الدفع في الفترة، وإلا نهاية الفترة.
   * يُسمح بتجاوزه صراحةً لإعادة الترحيل بعد فتح فترة مقفلة.
   */
  entry_date: isoDate.nullable().optional(),
  /** مفتاح idempotency — النداء المعاد يُرجع القيد القائم دائماً. */
  idempotency_key: z.string().trim().max(120).optional(),
});
export class PostPayrollRunDto extends createZodDto(postPayrollRunSchema) {}

/* ---------------------------- P-07 العكس ---------------------------- */

export const reversePayrollRunSchema = z.object({
  id: uuid,
  reason: z.string().trim().min(1, { message: "سبب العكس مطلوب" }).max(1000),
  reversal_date: isoDate.nullable().optional(),
});
export class ReversePayrollRunDto extends createZodDto(reversePayrollRunSchema) {}

/* ---------------------- P-03/P-04 التسوية القانونية ---------------------- */

export const remittanceSchema = z.object({
  run_id: uuid,
  si_employee: money.default(0),
  si_employer: money.default(0),
  income_tax: money.default(0),
  payment_account_code: accountCode,
  entry_date: isoDate.nullable().optional(),
  reference: z.string().trim().max(200).nullable().optional(),
});
export class RemittanceDto extends createZodDto(remittanceSchema) {}

/* ---------------------------- P-05 صرف القرض ---------------------------- */

export const loanDisbursementSchema = z.object({
  /** معرّف سجل القرض إن وُجد (المرحلة 7) — يُستخدم كمصدر التدقيق. */
  loan_id: uuid.nullable().optional(),
  employee_id: uuid,
  amount: z.number().finite().positive({ message: "مبلغ القرض يجب أن يكون أكبر من صفر" }),
  payment_account_code: accountCode,
  entry_date: isoDate.nullable().optional(),
  reference: z.string().trim().max(200).nullable().optional(),
});
export class LoanDisbursementDto extends createZodDto(loanDisbursementSchema) {}

/* ---------------------- P-06 مكافأة نهاية الخدمة ---------------------- */

export const eosProvisionSchema = z.object({
  amount: z.number().finite().positive({ message: "مبلغ المخصص يجب أن يكون أكبر من صفر" }),
  entry_date: isoDate.nullable().optional(),
  memo: z.string().trim().max(500).nullable().optional(),
});
export class EosProvisionDto extends createZodDto(eosProvisionSchema) {}

export const eosSettlementSchema = z.object({
  employee_id: uuid,
  amount: money,
  provision_used: money.default(0),
  entry_date: isoDate.nullable().optional(),
});
export class EosSettlementDto extends createZodDto(eosSettlementSchema) {}

/* ------------------------- ربط الحسابات ------------------------- */

export const HR_MAPPING_ROLE_VALUES = [
  "SALARY_EXPENSE",
  "EMPLOYER_CONTRIBUTION_EXPENSE",
  "NET_PAY",
  "SI_EMPLOYEE",
  "SI_EMPLOYER",
  "INCOME_TAX",
  "OTHER_DEDUCTION",
  "EMPLOYEE_LOAN",
  "EOS_PROVISION",
  "EOS_PAYABLE",
  "EOS_EXPENSE",
  "FINES_INCOME",
] as const;

export const saveLedgerMappingSchema = z.object({
  role: z.enum(HR_MAPPING_ROLE_VALUES),
  account_code: accountCode,
});
export class SaveLedgerMappingDto extends createZodDto(saveLedgerMappingSchema) {}

export type HrMappingRoleDto = (typeof HR_MAPPING_ROLE_VALUES)[number];
