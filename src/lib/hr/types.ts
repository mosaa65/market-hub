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
