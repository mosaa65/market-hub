/** أنواع الإقفال السنوي — مطابقة لاستجابات FiscalYearsController في الخادم. */
export type FiscalStatus = "OPEN" | "CLOSED";
export type DrawingsTarget = "NONE" | "3111" | "3911";

export interface FiscalYearSummary {
  year: number;
  status: FiscalStatus;
  periods_total: number;
  periods_closed: number;
  entries_count: number;
  total_debit: number;
  total_credit: number;
  revenue: number;
  expense: number;
  net_result: number;
  closing_entry_id: string | null;
  closing_entry_number: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  reopen_count: number;
}

export type ChecklistSeverity = "blocker" | "warning" | "info" | "ok";
export interface ChecklistItem {
  key: string;
  severity: ChecklistSeverity;
  title: string;
  detail: string;
  count?: number;
  link?: string;
}

export interface ClosingLine {
  account_code: string;
  account_name: string;
  account_type: string;
  balance: number;
  debit: number;
  credit: number;
  role: "revenue" | "expense" | "current_result" | "drawings" | "retained" | "drawings_target";
}

export interface FiscalClosePreview {
  year: number;
  status: FiscalStatus;
  closeDate: string;
  periodsTotal: number;
  periodsClosed: number;
  checklist: ChecklistItem[];
  blockers: number;
  warnings: number;
  canClose: boolean;
  closing: {
    year: number;
    lines: ClosingLine[];
    revenue: number;
    expense: number;
    net: number;
    drawings: number;
    totalDebit: number;
    totalCredit: number;
  };
}

export interface FiscalYearEvent {
  id: string;
  fiscal_year: number;
  action: "YEAR_OPENED" | "YEAR_CLOSED" | "YEAR_REOPENED" | "PERIOD_CLOSED" | "PERIOD_OPENED";
  period_code: string | null;
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  net_result: number | null;
  reason: string | null;
  created_at: string;
  actor_name: string | null;
}

export interface FiscalPeriodRow {
  id: string;
  code: string;
  fiscal_year: number;
  period_no: number;
  start_date: string;
  end_date: string;
  status: FiscalStatus;
  closed_at: string | null;
}
