import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

/* ------------------------------------------------------------------ */
/*  الموظفون                                                           */
/* ------------------------------------------------------------------ */

export const EMPLOYMENT_STATUSES = [
  "DRAFT",
  "ACTIVE",
  "ON_LEAVE",
  "SUSPENDED",
  "TERMINATED",
] as const;

export const upsertEmployeeSchema = z.object({
  id: z.string().uuid().optional(),
  full_name_ar: z.string().trim().min(1, { message: "اسم الموظف مطلوب" }).max(160),
  full_name_en: z.string().trim().max(160).nullable().optional(),
  national_id: z.string().trim().max(40).nullable().optional(),
  birth_date: isoDate.nullable().optional(),
  gender: z.enum(["male", "female"]).nullable().optional(),
  marital_status: z.enum(["single", "married", "divorced", "widowed"]).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email({ message: "بريد إلكتروني غير صالح" }).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  emergency_contact: z.string().trim().max(160).nullable().optional(),
  branch_id: z.string().uuid().nullable().optional(),
  department_id: z.string().uuid().nullable().optional(),
  position_id: z.string().uuid().nullable().optional(),
  position_name: z.string().trim().max(160).nullable().optional(),
  user_id: z.string().uuid().nullable().optional(),
  hire_date: isoDate,
  termination_date: isoDate.nullable().optional(),
  status: z.enum(EMPLOYMENT_STATUSES).optional().default("ACTIVE"),
  bank_name: z.string().trim().max(120).nullable().optional(),
  bank_account: z.string().trim().max(60).nullable().optional(),
  iban: z.string().trim().max(40).nullable().optional(),
  salary_secret: z.boolean().optional().default(false),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertEmployeeDto extends createZodDto(upsertEmployeeSchema) {}

export const employeeListSchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(EMPLOYMENT_STATUSES).optional(),
  department_id: z.string().uuid().optional(),
  branch_id: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(500).optional().default(200),
});
export class EmployeeListDto extends createZodDto(employeeListSchema) {}

/* ------------------------------------------------------------------ */
/*  العقود                                                             */
/* ------------------------------------------------------------------ */

export const CONTRACT_TYPES = ["PERMANENT", "FIXED_TERM", "PART_TIME", "CONTRACTOR"] as const;
export const CONTRACT_STATUSES = ["DRAFT", "ACTIVE", "ENDED", "CANCELLED"] as const;
export const PAY_FREQUENCIES = ["MONTHLY", "BIWEEKLY", "WEEKLY", "DAILY", "HOURLY"] as const;

export const upsertContractSchema = z.object({
  id: z.string().uuid().optional(),
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  contract_type: z.enum(CONTRACT_TYPES).default("PERMANENT"),
  status: z.enum(CONTRACT_STATUSES).default("ACTIVE"),
  start_date: isoDate,
  end_date: isoDate.nullable().optional(),
  probation_end_date: isoDate.nullable().optional(),
  notice_days: z.number().int().min(0).max(365).nullable().optional(),
  pay_frequency: z.enum(PAY_FREQUENCIES).default("MONTHLY"),
  basic_salary: z.number().min(0).default(0),
  currency: z.string().trim().min(1).max(10).default("YER"),
  weekly_hours: z.number().min(0).max(168).nullable().optional(),
  signed_date: isoDate.nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertContractDto extends createZodDto(upsertContractSchema) {}

/* ------------------------------------------------------------------ */
/*  مكوّنات الراتب                                                     */
/* ------------------------------------------------------------------ */

export const COMPONENT_TYPES = ["EARNING", "DEDUCTION", "EMPLOYER_CONTRIBUTION"] as const;
export const COMPONENT_CALCS = [
  "FIXED",
  "PERCENT_OF_BASIC",
  "PERCENT_OF_GROSS",
  "PER_DAY",
  "PER_HOUR",
  "FORMULA_REF",
] as const;

export const upsertComponentSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1, { message: "رمز المكوّن مطلوب" }).max(40),
  name_ar: z.string().trim().min(1, { message: "اسم المكوّن مطلوب" }).max(160),
  name_en: z.string().trim().max(160).nullable().optional(),
  type: z.enum(COMPONENT_TYPES),
  calc: z.enum(COMPONENT_CALCS).default("FIXED"),
  rate: z.number().min(0).max(100).default(0),
  amount: z.number().min(0).default(0),
  account_code: z.string().trim().max(20).nullable().optional(),
  is_taxable: z.boolean().default(true),
  is_statutory: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(9999).default(100),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertComponentDto extends createZodDto(upsertComponentSchema) {}

export const assignComponentSchema = z.object({
  employee_id: z.string().uuid({ message: "الموظف مطلوب" }),
  component_id: z.string().uuid({ message: "المكوّن مطلوب" }),
  amount: z.number().min(0).nullable().optional(),
  rate: z.number().min(0).max(100).nullable().optional(),
  effective_from: isoDate,
  effective_to: isoDate.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export class AssignComponentDto extends createZodDto(assignComponentSchema) {}
