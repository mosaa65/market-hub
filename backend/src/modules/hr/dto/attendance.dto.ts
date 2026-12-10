import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });
const timeStr = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, { message: "وقت غير صالح (HH:MM)" });

export const ATTENDANCE_STATUSES = [
  "PRESENT",
  "ABSENT",
  "LATE",
  "HALF_DAY",
  "LEAVE",
  "HOLIDAY",
  "REMOTE",
  "REST_DAY",
] as const;

/* ------------------------------------------------------------------ */
/*  الورديات                                                           */
/* ------------------------------------------------------------------ */

export const upsertShiftSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1, { message: "رمز الوردية مطلوب" }).max(40),
  name_ar: z.string().trim().min(1, { message: "اسم الوردية مطلوب" }).max(160),
  name_en: z.string().trim().max(160).nullable().optional(),
  start_time: timeStr,
  end_time: timeStr,
  break_minutes: z.number().int().min(0).max(720).default(0),
  grace_minutes: z.number().int().min(0).max(240).default(0),
  cross_midnight: z.boolean().default(false),
  is_active: z.boolean().default(true),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class UpsertShiftDto extends createZodDto(upsertShiftSchema) {}

export const assignShiftSchema = z.object({
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  shift_id: z.string().uuid({ message: "الوردية مطلوبة" }),
  effective_from: isoDate,
  effective_to: isoDate.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class AssignShiftDto extends createZodDto(assignShiftSchema) {}

/* ------------------------------------------------------------------ */
/*  العطلات                                                            */
/* ------------------------------------------------------------------ */

export const upsertHolidaySchema = z.object({
  id: z.string().uuid().optional(),
  holiday_date: isoDate,
  name_ar: z.string().trim().min(1, { message: "اسم العطلة مطلوب" }).max(160),
  name_en: z.string().trim().max(160).nullable().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  is_paid: z.boolean().default(true),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class UpsertHolidayDto extends createZodDto(upsertHolidaySchema) {}

/* ------------------------------------------------------------------ */
/*  الحضور                                                             */
/* ------------------------------------------------------------------ */

export const attendanceListSchema = z.object({
  from: isoDate,
  to: isoDate,
  employee_id: z.string().uuid().optional(),
  department_id: z.string().uuid().optional(),
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  limit: z.number().int().min(1).max(2000).optional().default(1000),
});
export class AttendanceListDto extends createZodDto(attendanceListSchema) {}

export const attendanceRowSchema = z.object({
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  work_date: isoDate,
  shift_id: z.string().uuid().nullable().optional(),
  status: z.enum(ATTENDANCE_STATUSES).default("PRESENT"),
  check_in: timeStr.nullable().optional(),
  check_out: timeStr.nullable().optional(),
  worked_minutes: z.number().int().min(0).max(1440).default(0),
  late_minutes: z.number().int().min(0).max(1440).default(0),
  early_minutes: z.number().int().min(0).max(1440).default(0),
  overtime_minutes: z.number().int().min(0).max(1440).default(0),
  notes: z.string().trim().max(500).nullable().optional(),
});
export type AttendanceRowInput = z.infer<typeof attendanceRowSchema>;

export const saveAttendanceSchema = z.object({
  rows: z.array(attendanceRowSchema).min(1, { message: "لا توجد صفوف لحفظها" }).max(500),
});
export class SaveAttendanceDto extends createZodDto(saveAttendanceSchema) {}

/**
 * استيراد الحضور: صفوف خام كما في الملف (رمز الموظف + التاريخ + حالة + أوقات).
 * التحويل إلى employee_id يتم على الخادم، والصفوف الفاشلة تُعاد بأسبابها.
 */
export const importAttendanceRowSchema = z.object({
  employee_code: z.string().trim().min(1, { message: "رمز الموظف مطلوب" }).max(40),
  work_date: isoDate,
  status: z.enum(ATTENDANCE_STATUSES).default("PRESENT"),
  check_in: timeStr.nullable().optional(),
  check_out: timeStr.nullable().optional(),
  worked_minutes: z.number().int().min(0).max(1440).optional(),
  late_minutes: z.number().int().min(0).max(1440).optional(),
  early_minutes: z.number().int().min(0).max(1440).optional(),
  overtime_minutes: z.number().int().min(0).max(1440).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export type ImportAttendanceRow = z.infer<typeof importAttendanceRowSchema>;

export const importAttendanceSchema = z.object({
  rows: z
    .array(importAttendanceRowSchema)
    .min(1, { message: "لا توجد صفوف للاستيراد" })
    .max(5000, { message: "الحد الأقصى 5000 صف في المرة الواحدة" }),
});
export class ImportAttendanceDto extends createZodDto(importAttendanceSchema) {}

export const attendanceDaySchema = z.object({
  employee_id: z.string().uuid(),
  work_date: isoDate,
});
export class AttendanceDayDto extends createZodDto(attendanceDaySchema) {}

/* ------------------------------------------------------------------ */
/*  الوقت الإضافي                                                      */
/* ------------------------------------------------------------------ */

export const OVERTIME_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"] as const;

export const upsertOvertimeSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  work_date: isoDate,
  minutes: z.number().int().min(1).max(1440),
  multiplier: z.number().min(1).max(5).default(1.5),
  reason: z.string().trim().max(500).nullable().optional(),
  submit: z.boolean().optional().default(false),
});
export class UpsertOvertimeDto extends createZodDto(upsertOvertimeSchema) {}

export const decideOvertimeSchema = z.object({
  id: z.string().uuid({ message: "المعرّف مطلوب" }),
  approve: z.boolean({ required_error: "القرار مطلوب" }),
  reason: z.string().trim().max(500).nullable().optional(),
});
export class DecideOvertimeDto extends createZodDto(decideOvertimeSchema) {}
