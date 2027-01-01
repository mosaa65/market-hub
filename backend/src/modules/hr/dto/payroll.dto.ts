import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

/* ------------------------------------------------------------------ */
/*  الفترات                                                            */
/* ------------------------------------------------------------------ */

export const upsertPeriodSchema = z.object({
  id: z.string().uuid().optional(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  start_date: isoDate,
  end_date: isoDate,
  pay_date: isoDate.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class UpsertPeriodDto extends createZodDto(upsertPeriodSchema) {}

export const periodStatusSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
  status: z.enum(["OPEN", "CLOSED"]),
});
export class PeriodStatusDto extends createZodDto(periodStatusSchema) {}

/* ------------------------------------------------------------------ */
/*  التشغيلات                                                          */
/* ------------------------------------------------------------------ */

export const createRunSchema = z.object({
  period_id: z.string().uuid({ message: "الفترة مطلوبة" }),
  employee_ids: z.array(z.string().uuid()).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  /** H-6: عملة التشغيلة (اختياري) — فارغة = العملة الأساسية. تُجمَّد معها سعر الصرف. */
  currency_code: z.string().trim().length(3).optional().nullable(),
});
export class CreateRunDto extends createZodDto(createRunSchema) {}

export const runIdSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
});
export class RunIdDto extends createZodDto(runIdSchema) {}

export const runActionSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
  reason: z.string().trim().max(1000).nullable().optional(),
});
export class RunActionDto extends createZodDto(runActionSchema) {}

export const payrollRunListSchema = z.object({
  status: z
    .enum([
      "DRAFT",
      "CALCULATED",
      "REVIEWED",
      "APPROVED",
      "POSTED",
      "PAID",
      "CLOSED",
      "CANCELLED",
      "REVERSED",
    ])
    .optional(),
  period_id: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(200).optional().default(100),
});
export class PayrollRunListDto extends createZodDto(payrollRunListSchema) {}

/* ------------------------------------------------------------------ */
/*  التعديلات                                                          */
/* ------------------------------------------------------------------ */

export const upsertAdjustmentSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  component_id: z.string().uuid({ message: "المكوّن مطلوب" }).optional(),
  kind: z.enum(["BONUS", "DEDUCTION"]).optional(),
  run_id: z.string().uuid().nullable().optional(),
  amount: z.number().refine((v) => v !== 0, { message: "المبلغ لا يمكن أن يكون صفراً" }),
  reason: z.string().trim().min(1, { message: "السبب مطلوب" }).max(1000),
  entry_date: isoDate.optional(),
});
export class UpsertAdjustmentDto extends createZodDto(upsertAdjustmentSchema) {}
