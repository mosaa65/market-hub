import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** المرحلة 7 — إنهاء الخدمة والتسوية النهائية. */

const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

export const createTerminationSchema = z.object({
  employee_id: uuid,
  termination_type: z.enum([
    "RESIGNATION",
    "DISMISSAL",
    "CONTRACT_END",
    "RETIREMENT",
    "DEATH",
  ]),
  last_working_day: isoDate,
  reason: z.string().trim().max(1000).nullable().optional(),
  /** مساهمة إضافية قد يمنحها المالك (مكافأة/تعويض إضافي). */
  other_amount: z.number().finite().min(0).default(0),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class CreateTerminationDto extends createZodDto(createTerminationSchema) { }

export const settleTerminationSchema = z.object({
  id: uuid,
  /** المبلغ المدفوع فعلاً (نقداً) — فارغ = صافي التسوية. */
  paid_amount: z.number().finite().min(0).optional(),
  payment_account_code: z.string().trim().min(1).max(20).optional(),
  entry_date: isoDate.nullable().optional(),
});
export class SettleTerminationDto extends createZodDto(settleTerminationSchema) { }

export const terminationActionSchema = z.object({
  id: uuid,
  reason: z.string().trim().max(1000).nullable().optional(),
});
export class TerminationActionDto extends createZodDto(terminationActionSchema) { }

export const terminationListSchema = z.object({
  status: z.enum(["DRAFT", "APPROVED", "SETTLED", "CANCELLED"]).optional(),
  employee_id: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
export class TerminationListDto extends createZodDto(terminationListSchema) { }
