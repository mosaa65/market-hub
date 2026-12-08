/**
 * HR — عقود الأنواع وعميل الواجهة.
 *
 * كل قراءة/كتابة تمرّ عبر خادم NestJS (`/hr/...`)، ولا تتصل الواجهة
 * بقاعدة البيانات مباشرة. هذا يحافظ على ADR-001/004 ويُبقي منطق الأعمال
 * في الباك إند وحده.
 */

export interface HrDepartment {
  id: string;
  code: string | null;
  name_ar: string;
  name_en: string | null;
  parent_id: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrPosition {
  id: string;
  code: string | null;
  title_ar: string;
  title_en: string | null;
  department_id: string | null;
  department_name: string | null;
  grade: string | null;
  default_basic_salary: number | null;
  reports_to_position_id: string | null;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrSettings {
  id: number;
  working_days: number;
  weekend_days: string[];
  overtime_multiplier: number;
  holiday_overtime_multiplier: number;
  proration_basis: "CALENDAR_DAYS" | "WORKING_DAYS";
  allow_owner_self_approval: boolean;
  audit_salary_views: boolean;
  enable_performance: boolean;
  enable_self_service: boolean;
  payslip_template: string | null;
  updated_at: string;
}

export interface HrGrant {
  user_id: string;
  capability: string;
  granted_at: string;
  full_name: string | null;
}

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

export const CAPABILITY_LABELS: Record<HrCapability, { ar: string; en: string }> = {
  "hr.employee.view": { ar: "عرض الموظفين", en: "View employees" },
  "hr.employee.manage": { ar: "إدارة الموظفين والعقود", en: "Manage employees & contracts" },
  "hr.salary.view": { ar: "عرض الرواتب", en: "View salaries" },
  "hr.salary.manage": { ar: "تعديل هيكل الرواتب", en: "Manage salary structure" },
  "hr.attendance.record": { ar: "تسجيل الحضور", en: "Record attendance" },
  "hr.attendance.approve": {
    ar: "اعتماد الحضور والوقت الإضافي",
    en: "Approve attendance & overtime",
  },
  "hr.leave.request": { ar: "تقديم إجازة", en: "Request leave" },
  "hr.leave.approve": { ar: "اعتماد الإجازات", en: "Approve leave" },
  "hr.payroll.prepare": { ar: "تحضير الرواتب", en: "Prepare payroll" },
  "hr.payroll.approve": { ar: "اعتماد الرواتب", en: "Approve payroll" },
  "hr.payroll.post": { ar: "ترحيل الرواتب", en: "Post payroll" },
  "hr.payroll.pay": { ar: "دفع الرواتب", en: "Pay payroll" },
  "hr.payroll.reverse": { ar: "عكس الرواتب", en: "Reverse payroll" },
  "hr.loan.manage": { ar: "إدارة السلف والقروض", en: "Manage loans & advances" },
  "hr.termination.manage": { ar: "إدارة إنهاء الخدمة", en: "Manage termination" },
  "hr.settings.manage": { ar: "إدارة إعدادات HR", en: "Manage HR settings" },
  "hr.reports.view": { ar: "عرض تقارير HR", en: "View HR reports" },
};

/* ------------------------------------------------------------------ */
/*  الموظفون                                                           */
/* ------------------------------------------------------------------ */

export type EmploymentStatus = "DRAFT" | "ACTIVE" | "ON_LEAVE" | "SUSPENDED" | "TERMINATED";
export type ContractType = "PERMANENT" | "FIXED_TERM" | "PART_TIME" | "CONTRACTOR";
export type ContractStatus = "DRAFT" | "ACTIVE" | "ENDED" | "CANCELLED";
export type PayFrequency = "MONTHLY" | "BIWEEKLY" | "WEEKLY" | "DAILY" | "HOURLY";
export type ComponentType = "EARNING" | "DEDUCTION" | "EMPLOYER_CONTRIBUTION";
export type ComponentCalc =
  "FIXED" | "PERCENT_OF_BASIC" | "PERCENT_OF_GROSS" | "PER_DAY" | "PER_HOUR" | "FORMULA_REF";

export interface HrEmployee {
  id: string;
  employee_code: string | null;
  full_name_ar: string;
  full_name_en: string | null;
  national_id: string | null;
  birth_date: string | null;
  gender: string | null;
  marital_status: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergency_contact: string | null;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  position_id: string | null;
  position_name: string | null;
  user_id: string | null;
  hire_date: string;
  termination_date: string | null;
  status: EmploymentStatus;
  bank_name: string | null;
  bank_account?: string | null;
  iban?: string | null;
  salary_secret?: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrContract {
  id: string;
  employee_id: string;
  contract_number: string | null;
  contract_type: ContractType;
  status: ContractStatus;
  start_date: string;
  end_date: string | null;
  probation_end_date: string | null;
  notice_days: number | null;
  pay_frequency: PayFrequency;
  basic_salary?: number;
  currency: string;
  weekly_hours: number | null;
  signed_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrSalaryComponent {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  type: ComponentType;
  calc: ComponentCalc;
  rate: number;
  amount: number;
  account_code: string | null;
  is_taxable: boolean;
  is_statutory: boolean;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
}

export interface HrEmployeeComponent {
  id: string;
  employee_id: string;
  component_id: string;
  component_code: string;
  component_name_ar: string;
  component_type: ComponentType;
  amount?: number | null;
  rate?: number | null;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
}

export interface HrEmployeeListFilters {
  search?: string;
  status?: EmploymentStatus;
  department_id?: string;
  branch_id?: string;
}

/* ------------------------------------------------------------------ */
/*  الحضور والورديات والعطلات (المرحلة 3)                              */
/* ------------------------------------------------------------------ */

export type AttendanceStatus =
  "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY" | "LEAVE" | "HOLIDAY" | "REMOTE" | "REST_DAY";

export type OvertimeStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

export interface HrShift {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  start_time: string;
  end_time: string;
  break_minutes: number;
  grace_minutes: number;
  cross_midnight: boolean;
  is_active: boolean;
  notes: string | null;
}

export interface HrHoliday {
  id: string;
  holiday_date: string;
  name_ar: string;
  name_en: string | null;
  branch_id: string | null;
  branch_name: string | null;
  is_paid: boolean;
  notes: string | null;
}

export interface HrAttendanceDay {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_id: string | null;
  department_name: string | null;
  work_date: string;
  shift_id: string | null;
  shift_name: string | null;
  status: AttendanceStatus;
  source: string;
  check_in: string | null;
  check_out: string | null;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  notes: string | null;
}

export interface HrAttendanceInput {
  employee_id: string;
  work_date: string;
  shift_id?: string | null;
  status: AttendanceStatus;
  check_in?: string | null;
  check_out?: string | null;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  notes?: string | null;
}

export interface HrOvertimeRequest {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  work_date: string;
  minutes: number;
  multiplier: number;
  status: OvertimeStatus;
  reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

export interface HrAttendanceFilters {
  from: string;
  to: string;
  employee_id?: string;
  department_id?: string;
  status?: AttendanceStatus;
}

/* ------------------------------------------------------------------ */
/*  الإجازات (المرحلة 4)                                               */
/* ------------------------------------------------------------------ */

export type LeaveStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED";
export type LeaveAccrualMethod = "MONTHLY" | "ANNUAL" | "NONE";

export interface HrLeaveType {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  is_paid: boolean;
  accrual_method: LeaveAccrualMethod;
  accrual_days: number;
  max_carry_forward: number;
  requires_attachment: boolean;
  is_active: boolean;
  sort_order: number;
  notes: string | null;
}

export interface HrLeaveBalance {
  id: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  leave_type_id: string;
  leave_type_name: string;
  year: number;
  entitled_days: number;
  carried_forward: number;
  accrued_days: number;
  used_days: number;
  balance_days: number;
}

export interface HrLeaveRequest {
  id: string;
  request_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  leave_type_id: string;
  leave_type_name: string;
  start_date: string;
  end_date: string;
  days: number;
  status: LeaveStatus;
  reason: string | null;
  rejection_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface HrLeaveRequestFilters {
  status?: LeaveStatus;
  employee_id?: string;
  leave_type_id?: string;
  from?: string;
  to?: string;
}
