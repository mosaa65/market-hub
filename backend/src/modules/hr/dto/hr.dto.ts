import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/* ------------------------------------------------------------------ */
/*  الإدارات                                                           */
/* ------------------------------------------------------------------ */

export const upsertDepartmentSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().max(40).nullable().optional(),
  name_ar: z.string().trim().min(1, { message: "اسم الإدارة مطلوب" }).max(160),
  name_en: z.string().trim().max(160).nullable().optional(),
  parent_id: z.string().uuid().nullable().optional(),
  cost_center_id: z.string().uuid().nullable().optional(),
  is_active: z.boolean().optional().default(true),
  sort_order: z.number().int().min(0).max(9999).optional().default(100),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertDepartmentDto extends createZodDto(upsertDepartmentSchema) { }

export const departmentIdSchema = z.object({
  id: z.string().uuid({ message: "معرّف الإدارة مطلوب" }),
});
export class DepartmentIdDto extends createZodDto(departmentIdSchema) { }

/* ------------------------------------------------------------------ */
/*  الوظائف                                                            */
/* ------------------------------------------------------------------ */

export const upsertPositionSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().max(40).nullable().optional(),
  title_ar: z.string().trim().min(1, { message: "اسم الوظيفة مطلوب" }).max(160),
  title_en: z.string().trim().max(160).nullable().optional(),
  department_id: z.string().uuid().nullable().optional(),
  grade: z.string().trim().max(40).nullable().optional(),
  default_basic_salary: z.number().min(0).nullable().optional(),
  reports_to_position_id: z.string().uuid().nullable().optional(),
  is_active: z.boolean().optional().default(true),
  sort_order: z.number().int().min(0).max(9999).optional().default(100),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertPositionDto extends createZodDto(upsertPositionSchema) { }

export const positionIdSchema = z.object({
  id: z.string().uuid({ message: "معرّف الوظيفة مطلوب" }),
});
export class PositionIdDto extends createZodDto(positionIdSchema) { }

/* ------------------------------------------------------------------ */
/*  الإعدادات                                                          */
/* ------------------------------------------------------------------ */

export const updateHrSettingsSchema = z.object({
  working_days: z.number().min(1).max(31).optional(),
  weekend_days: z.array(z.string().trim().min(1)).max(7).optional(),
  overtime_multiplier: z.number().min(1).max(10).optional(),
  holiday_overtime_multiplier: z.number().min(1).max(10).optional(),
  proration_basis: z.enum(["CALENDAR_DAYS", "WORKING_DAYS"]).optional(),
  allow_owner_self_approval: z.boolean().optional(),
  audit_salary_views: z.boolean().optional(),
  enable_performance: z.boolean().optional(),
  enable_self_service: z.boolean().optional(),
  payslip_template: z.string().trim().max(120).nullable().optional(),
});
export class UpdateHrSettingsDto extends createZodDto(updateHrSettingsSchema) { }

/* ------------------------------------------------------------------ */
/*  منح القدرات                                                        */
/* ------------------------------------------------------------------ */

export const HR_CAPABILITIES = [
  "hr.employee.view",
  "hr.employee.manage",
  "hr.salary.view",
  "hr.salary.manage",
  "hr.attendance.record",
  "hr.attendance.approve",
  "hr.leave.request",
  "hr.leave.approve",
  "hr.payroll.prepare",
  "hr.payroll.approve",
  "hr.payroll.post",
  "hr.payroll.pay",
  "hr.payroll.reverse",
  "hr.loan.manage",
  "hr.termination.manage",
  "hr.settings.manage",
  "hr.reports.view",
] as const;

export type HrCapability = (typeof HR_CAPABILITIES)[number];

export const grantCapabilitySchema = z.object({
  user_id: z.string().uuid({ message: "معرّف المستخدم مطلوب" }),
  capability: z.enum(HR_CAPABILITIES, {
    errorMap: () => ({ message: "قدرة غير معروفة" }),
  }),
});
export class GrantCapabilityDto extends createZodDto(grantCapabilitySchema) { }

export const revokeCapabilitySchema = z.object({
  user_id: z.string().uuid({ message: "معرّف المستخدم مطلوب" }),
  capability: z.enum(HR_CAPABILITIES),
});
export class RevokeCapabilityDto extends createZodDto(revokeCapabilitySchema) { }
