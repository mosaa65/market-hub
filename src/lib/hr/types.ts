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
  basic_salary?: number | null;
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

export interface HrAttendanceImportRow {
  employee_code: string;
  work_date: string;
  status: AttendanceStatus;
  check_in?: string | null;
  check_out?: string | null;
  worked_minutes?: number;
  late_minutes?: number;
  early_minutes?: number;
  overtime_minutes?: number;
  notes?: string | null;
}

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

export interface HrShiftAssignment {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  shift_id: string;
  shift_name: string;
  effective_from: string;
  effective_to: string | null;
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

/* ------------------------------------------------------------------ */
/*  الرواتب (المرحلة 5)                                                */
/* ------------------------------------------------------------------ */

export type PayrollRunStatus =
  | "DRAFT"
  | "CALCULATED"
  | "REVIEWED"
  | "APPROVED"
  | "POSTED"
  | "PAID"
  | "CLOSED"
  | "CANCELLED"
  | "REVERSED";

export interface HrPayrollPeriod {
  id: string;
  code: string;
  year: number;
  month: number;
  start_date: string;
  end_date: string;
  pay_date: string | null;
  status: "OPEN" | "CLOSED";
  notes: string | null;
}

export interface HrPayrollRun {
  id: string;
  run_number: string | null;
  period_id: string;
  period_code: string | null;
  status: PayrollRunStatus;
  currency: string;
  employee_count: number;
  total_earnings: number;
  total_deductions: number;
  total_employer_contributions: number;
  total_net: number;
  proration_basis: string;
  working_days: number;
  journal_entry_id: string | null;
  calculated_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface HrPayrollLine {
  id: string;
  run_id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  branch_id: string | null;
  cost_center_id: string | null;
  basic_salary: number;
  payable_days: number;
  absent_days: number;
  unpaid_leave_days: number;
  overtime_minutes: number;
  earnings: number;
  deductions: number;
  employer_contributions: number;
  net_pay: number;
  loans_recovered: number;
  tax_amount: number;
  social_employee: number;
  social_employer: number;
  notes: string | null;
}

export interface HrPayrollLineComponent {
  id: string;
  line_id?: string;
  component_code: string;
  component_name: string;
  component_type: ComponentType;
  calc: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number;
  source: string;
  account_code: string | null;
}

export interface HrPayslipEmployee {
  line_id: string;
  employee_id: string;
  employee_code: string;
  full_name_ar: string;
  full_name_en: string | null;
  national_id: string | null;
  department_name: string | null;
  position_name: string | null;
  branch_name: string | null;
  bank_name: string | null;
  iban: string | null;
  bank_account: string | null;
  hire_date: string | null;
}

export interface HrPayslip {
  line: HrPayrollLine;
  employee: HrPayslipEmployee | null;
  components: HrPayrollLineComponent[];
}

export interface HrPayrollException {
  employeeId: string;
  employeeName: string;
  message: string;
}

export interface HrPayrollAdjustment {
  id: string;
  employee_id: string;
  employee_name: string;
  component_id: string;
  component_name: string;
  component_type: ComponentType;
  amount: number;
  reason: string;
  status: "PENDING" | "APPLIED" | "CANCELLED";
  created_at: string;
  /** رقم سند المكافأة/الخصم (BON-YYYY-MM-0001 / DED-…) — null قبل تطبيق الترحيل. */
  adjustment_number?: string | null;
}

/* ------------------------------------------------------------------ */
/*  محاسبة الرواتب (المرحلة 6)                                         */
/* ------------------------------------------------------------------ */

export const HR_MAPPING_ROLES = [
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

export type HrMappingRole = (typeof HR_MAPPING_ROLES)[number];

export const MAPPING_ROLE_LABELS: Record<
  HrMappingRole,
  { ar: string; en: string; side: "debit" | "credit" }
> = {
  SALARY_EXPENSE: { ar: "مصروف الرواتب (مدين)", en: "Salary expense (debit)", side: "debit" },
  EMPLOYER_CONTRIBUTION_EXPENSE: {
    ar: "مصروف مساهمة المنشأة (مدين)",
    en: "Employer contribution expense (debit)",
    side: "debit",
  },
  NET_PAY: { ar: "صافي الرواتب المستحقة", en: "Net salaries payable", side: "credit" },
  SI_EMPLOYEE: { ar: "تأمينات — حصة الموظف", en: "Social insurance — employee", side: "credit" },
  SI_EMPLOYER: { ar: "تأمينات — حصة المنشأة", en: "Social insurance — employer", side: "credit" },
  INCOME_TAX: { ar: "ضريبة دخل مستحقة", en: "Income tax payable", side: "credit" },
  OTHER_DEDUCTION: { ar: "خصومات لجهات أخرى", en: "Third-party deductions", side: "credit" },
  EMPLOYEE_LOAN: { ar: "سلف وقروض الموظفين", en: "Employee advances & loans", side: "debit" },
  EOS_PROVISION: { ar: "مخصص مكافأة نهاية الخدمة", en: "EOS provision", side: "credit" },
  EOS_PAYABLE: { ar: "مستحقات نهاية الخدمة", en: "EOS payable", side: "credit" },
  EOS_EXPENSE: { ar: "مصروف مكافأة نهاية الخدمة", en: "EOS expense", side: "debit" },
  FINES_INCOME: { ar: "إيرادات الجزاءات (اختياري)", en: "Fines income (optional)", side: "credit" },
};

export interface HrLedgerMapping {
  role: HrMappingRole;
  account_code: string;
  account_name_ar: string | null;
  account_type: string | null;
  is_active: boolean | null;
  is_postable: boolean | null;
  updated_by: string | null;
  updated_at: string;
}

export interface HrPostableAccount {
  code: string;
  name_ar: string;
  account_type: string;
}

export interface HrJournalEntryView {
  id: string;
  entry_number: string;
  entry_date: string;
  memo: string;
  status: "DRAFT" | "POSTED" | "REVERSED";
  source_type: string | null;
  source_id: string | null;
  total_debit: number;
  total_credit: number;
  created_at: string;
  reverses_id: string | null;
  reversed_by_id: string | null;
}

export interface HrJournalLineView {
  id: string;
  account_code: string;
  account_name_ar: string;
  account_type: string;
  debit: number;
  credit: number;
  memo: string | null;
  partner_type: string | null;
  partner_id: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
}

export interface HrPayrollJournalResponse {
  run: HrPayrollRun;
  accrual: HrJournalEntryView | null;
  accrualLines: HrJournalLineView[];
  reversal: HrJournalEntryView | null;
  reversalLines: HrJournalLineView[];
}

export interface HrPostPayrollRunResult {
  ok: true;
  alreadyPosted: boolean;
  runId: string;
  journalEntryId: string;
  entryNumber: string | null;
  entryDate?: string;
  totals?: {
    debit: number;
    credit: number;
    earnings: number;
    employerContributions: number;
    net: number;
  };
}

export interface HrReversePayrollRunResult {
  ok: true;
  alreadyReversed: boolean;
  runId: string;
  reversalEntryId: string;
  reversalNumber?: string;
  originalEntryId?: string;
}

/* ------------------------------------------------------------------ */
/*  المرحلة 7 — القروض والمستندات والعهد والتقارير                      */
/* ------------------------------------------------------------------ */

export type LoanStatus = "DRAFT" | "ACTIVE" | "SETTLED" | "WRITTEN_OFF" | "CANCELLED";
export type LoanKind = "LOAN" | "ADVANCE";
export type TerminationStatus = "DRAFT" | "APPROVED" | "SETTLED" | "CANCELLED";
export type TerminationType = "RESIGNATION" | "DISMISSAL" | "CONTRACT_END" | "RETIREMENT" | "DEATH";
export type AssetStatus = "ASSIGNED" | "RETURNED" | "LOST" | "DAMAGED";

export interface HrLoan {
  id: string;
  loan_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  kind: LoanKind;
  principal: number;
  outstanding: number;
  installment_amount: number;
  installments_count: number;
  start_period_id: string | null;
  start_period_code: string | null;
  status: LoanStatus;
  disbursement_entry_id: string | null;
  disbursed_at: string | null;
  recovered_to_date: number;
  reason: string | null;
  notes: string | null;
  created_at: string;
}

export interface HrLoanInstallment {
  id: string;
  loan_id: string;
  installment_no: number;
  due_period_id: string | null;
  due_period_code: string | null;
  amount: number;
  recovered_amount: number;
  payroll_line_id: string | null;
  recovered_at: string | null;
}

export interface HrPaymentLine {
  line_id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  net_pay: number;
  paid: number;
}

export interface HrPaymentRecord {
  id: string;
  payment_number: string | null;
  run_id: string;
  employee_id: string | null;
  employee_name: string | null;
  amount: number;
  payment_method: string;
  payment_date: string;
  reference: string | null;
  journal_entry_id: string | null;
  status: string;
  created_at: string;
}

export interface HrPaymentsSummary {
  lines: HrPaymentLine[];
  payments: HrPaymentRecord[];
  paidTotal: number;
  outstanding: number;
}

export interface HrTermination {
  id: string;
  termination_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  termination_type: TerminationType;
  last_working_day: string;
  notice_days: number;
  reason: string | null;
  unpaid_salary: number;
  leave_encashment: number;
  eos_benefit: number;
  loan_settlement: number;
  other_amount: number;
  total_settlement: number;
  final_run_id: string | null;
  settlement_entry_id: string | null;
  status: TerminationStatus;
  approved_at: string | null;
  settled_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface HrTerminationPreview {
  employee: {
    id: string;
    employee_code: string | null;
    full_name_ar: string;
    hire_date: string;
    status: string;
  };
  basicSalary: number;
  leaveDays: number;
  loanOutstanding: number;
  eosBenefit: number;
  leaveEncashment: number;
  settlement: { gross: number; deductions: number; net: number };
}

export interface HrDocumentType {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  requires_expiry: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface HrEmployeeDocument {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  document_type_id: string;
  document_type_name: string;
  document_number: string | null;
  issued_date: string | null;
  expiry_date: string | null;
  days_to_expiry: number | null;
  file_path: string | null;
  notes: string | null;
}

export interface HrEmployeeAsset {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  fixed_asset_id: string | null;
  asset_name: string;
  asset_code: string | null;
  assigned_date: string;
  returned_date: string | null;
  status: AssetStatus;
  value: number | null;
  notes: string | null;
}

export interface HrDashboard {
  activeEmployees: number;
  terminatedEmployees: number;
  newThisMonth: number;
  payrollCostMonth: number;
  presentToday: number;
  absentToday: number;
  leaveToday: number;
  pendingLeaves: number;
  pendingOvertime: number;
  pendingRuns: number;
  loansOutstanding: number;
  docsExpiring30d: number;
  assetsAssigned: number;
}

export interface HrReportsFilters {
  run_id?: string;
  employee_id?: string;
  department_id?: string;
  cost_center_id?: string;
  from?: string;
  to?: string;
  year?: number;
  months?: number;
  window_days?: number;
  status?: string;
  limit?: number;
}
