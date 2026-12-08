import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

export const LEAVE_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CANCELLED"] as const;
export const ACCRUAL_METHODS = ["MONTHLY", "ANNUAL", "NONE"] as const;

/* ------------------------------------------------------------------ */
/*  أنواع الإجازات                                                     */
/* ------------------------------------------------------------------ */

export const upsertLeaveTypeSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1, { message: "رمز نوع الإجازة مطلوب" }).max(40),
  name_ar: z.string().trim().min(1, { message: "اسم نوع الإجازة مطلوب" }).max(160),
  name_en: z.string().trim().max(160).nullable().optional(),
  is_paid: z.boolean().default(true),
  accrual_method: z.enum(ACCRUAL_METHODS).default("ANNUAL"),
  accrual_days: z.number().min(0).max(366).default(0),
  max_carry_forward: z.number().min(0).max(366).default(0),
  requires_attachment: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(9999).default(100),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertLeaveTypeDto extends createZodDto(upsertLeaveTypeSchema) { }

/* ------------------------------------------------------------------ */
/*  الأرصدة                                                            */
/* ------------------------------------------------------------------ */

export const upsertLeaveBalanceSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  leave_type_id: z.string().uuid({ message: "نوع الإجازة مطلوب" }),
  year: z.number().int().min(2000).max(2100),
  entitled_days: z.number().min(0).max(366).default(0),
  carried_forward: z.number().min(0).max(366).default(0),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class UpsertLeaveBalanceDto extends createZodDto(upsertLeaveBalanceSchema) { }

export const runAccrualSchema = z.object({
  /** الشهر بصيغة YYYY-MM — مفتاح الفترة الذي يمنع التكرار. */
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: "الفترة يجب أن تكون YYYY-MM" }),
  employee_id: z.string().uuid().optional(),
});
export class RunAccrualDto extends createZodDto(runAccrualSchema) { }

export const balanceListSchema = z.object({
  year: z.number().int().min(2000).max(2100).optional(),
  employee_id: z.string().uuid().optional(),
  leave_type_id: z.string().uuid().optional(),
});
export class BalanceListDto extends createZodDto(balanceListSchema) { }

/* ------------------------------------------------------------------ */
/*  الطلبات                                                            */
/* ------------------------------------------------------------------ */

export const upsertLeaveRequestSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  leave_type_id: z.string().uuid({ message: "نوع الإجازة مطلوب" }),
  start_date: isoDate,
  end_date: isoDate,
  days: z.number().min(0.5).max(366).optional(),
  reason: z.string().trim().max(1000).nullable().optional(),
  submit: z.boolean().optional().default(false),
});
export class UpsertLeaveRequestDto extends createZodDto(upsertLeaveRequestSchema) { }

export const decideLeaveRequestSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
  approve: z.boolean({ required_error: "القرار مطلوب" }),
  reason: z.string().trim().max(1000).nullable().optional(),
});
export class DecideLeaveRequestDto extends createZodDto(decideLeaveRequestSchema) { }

export const cancelLeaveRequestSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
  reason: z.string().trim().max(1000).nullable().optional(),
});
export class CancelLeaveRequestDto extends createZodDto(cancelLeaveRequestSchema) { }

export const leaveRequestListSchema = z.object({
  status: z.enum(LEAVE_STATUSES).optional(),
  employee_id: z.string().uuid().optional(),
  leave_type_id: z.string().uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.number().int().min(1).max(500).optional().default(200),
});
export class LeaveRequestListDto extends createZodDto(leaveRequestListSchema) { }
