import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BarChart3, Download } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useHrReport } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { payrollKeys, useHrPayrollRuns } from "@/hooks/use-hr-payroll";
import { useHrComplexityMode } from "@/lib/hr/complexity-mode";

export const Route = createFileRoute("/_app/hr/reports")({
  head: () => ({ meta: [{ title: "تقارير الموارد البشرية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <ReportsPage />
    </ModuleGuard>
  ),
});

type ReportId =
  | "payroll-register"
  | "payroll-summary"
  | "payroll-cost-trend"
  | "bank-transfer"
  | "advances"
  | "attendance"
  | "lateness"
  | "overtime"
  | "leave"
  | "loans"
  | "headcount"
  | "turnover"
  | "employee-cost"
  | "contract-expiry"
  | "document-expiry"
  | "asset-custody"
  | "expense-overlap"
  | "statutory"
  | "eos"
  | "reconciliation";

interface ReportSpec {
  id: ReportId;
  needsRun?: boolean;
  needsDates?: boolean;
  needsEmployee?: boolean;
  needsWindow?: boolean;
  needsStatus?: boolean;
}

/** التقارير الافتراضية للوضع الأساسي: رواتب شهرية + سلف فقط. */
const BASIC_REPORTS: ReportSpec[] = [
  { id: "payroll-register" },
  { id: "payroll-summary", needsRun: true },
  { id: "payroll-cost-trend" },
  { id: "bank-transfer", needsRun: true },
  { id: "advances" },
];

const ALL_REPORTS: ReportSpec[] = [
  { id: "payroll-register" },
  { id: "payroll-summary", needsRun: true },
  { id: "payroll-cost-trend" },
  { id: "bank-transfer", needsRun: true },
  { id: "attendance", needsDates: true },
  { id: "lateness", needsDates: true },
  { id: "overtime", needsDates: true },
  { id: "leave" },
  { id: "advances" },
  { id: "loans" },
  { id: "headcount" },
  { id: "turnover" },
  { id: "employee-cost", needsEmployee: true },
  { id: "contract-expiry", needsWindow: true },
  { id: "document-expiry", needsWindow: true },
  { id: "asset-custody", needsStatus: true },
  { id: "expense-overlap" },
  { id: "statutory", needsRun: true },
  { id: "eos" },
  { id: "reconciliation" },
];

function ReportsPage() {
  const { t } = useI18n();
  const { isAdvanced } = useHrComplexityMode();
  const REPORTS = isAdvanced ? ALL_REPORTS : BASIC_REPORTS;
  const [reportId, setReportId] = useState<ReportId>("payroll-register");
  const { data: runs = [] } = useHrPayrollRuns();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const [runId, setRunId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [windowDays, setWindowDays] = useState("60");
  const [assetStatus, setAssetStatus] = useState("");
  const year = new Date().getFullYear();
  const spec = REPORTS.find((r) => r.id === reportId) ?? { id: "payroll-register" as ReportId };

  const filters = {
    run_id: spec.needsRun ? runId : undefined,
    employee_id: spec.needsEmployee ? employeeId : undefined,
    from: spec.needsDates ? from : undefined,
    to: spec.needsDates ? to : undefined,
    window_days: spec.needsWindow ? Number(windowDays) || 60 : undefined,
    status: spec.needsStatus && assetStatus ? assetStatus : undefined,
    year: !spec.needsRun || reportId === "employee-cost" ? year : undefined,
  };

  const enabled =
    (!spec.needsRun || Boolean(runId)) &&
    (!spec.needsEmployee || Boolean(employeeId)) &&
    (!spec.needsDates || Boolean(from && to));
  const { data, isLoading, error } = useHrReport<{ rows?: Row[]; totals?: StatutoryTotals }>(
    reportId,
    filters,
    enabled,
  );

  void payrollKeys;

  const rows = data?.rows ?? [];
  const totals = data?.totals;

  return (
    <div className="space-y-6">
      <PageHeader title={t("hr.reports.title")} subtitle={t("hr.reports.subtitle")} />

      <SegmentedTabs<ReportId>
        value={reportId}
        onChange={setReportId}
        items={REPORTS.map((r) => ({
          value: r.id,
          label: t(`hr.reports.${r.id.replace(/-/g, "_")}`),
        }))}
      />

      {spec.needsRun ||
      spec.needsEmployee ||
      spec.needsDates ||
      spec.needsWindow ||
      spec.needsStatus ? (
        <div className="flex flex-wrap items-end gap-3">
          {spec.needsRun ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("hr.reports.run")}
              <Select value={runId} onValueChange={setRunId}>
                <SelectTrigger className="w-64">
                  <SelectValue placeholder={t("hr.reports.choose_run")} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {runs.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.run_number ?? "—"} · {r.period_code ?? ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          ) : null}

          {spec.needsEmployee ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("hr.reports.employee")}
              <select
                className="h-10 w-64 rounded-md border border-input bg-background px-3 text-sm"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">— {t("hr.reports.employee")} —</option>
                {(employeesData?.employees ?? []).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.employee_code} — {e.full_name_ar}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {spec.needsDates ? (
            <>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("hr.reports.from")}
                <Input
                  type="date"
                  className="w-40"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  dir="ltr"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("hr.reports.to")}
                <Input
                  type="date"
                  className="w-40"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  dir="ltr"
                />
              </label>
            </>
          ) : null}

          {spec.needsWindow ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("hr.reports.window_days")}
              <QuantityInput
                className="w-32"
                value={Number(windowDays) || null}
                onValueChange={(v) => setWindowDays(v == null ? "" : String(v))}
                decimals={0}
                min={1}
                max={365}
              />
            </label>
          ) : null}

          {spec.needsStatus ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t("common.status")}
              <select
                className="h-10 w-40 rounded-md border border-input bg-background px-3 text-sm"
                value={assetStatus}
                onChange={(e) => setAssetStatus(e.target.value)}
              >
                <option value="">{t("hr.reports.all")}</option>
                <option value="ASSIGNED">{t("hr.reports.asset_assigned")}</option>
                <option value="RETURNED">{t("hr.reports.asset_returned")}</option>
                <option value="LOST">{t("hr.reports.asset_lost")}</option>
                <option value="DAMAGED">{t("hr.reports.asset_damaged")}</option>
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-section">
            <span className="flex items-center gap-2">
              <BarChart3 className="size-4 text-muted-foreground" />
              {t(`hr.reports.${reportId.replace(/-/g, "_")}`)}
            </span>
            <span className="text-caption text-muted-foreground">
              {t("hr.reports.rows")}: {rows.length}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!enabled ? (
            <p className="text-sm text-muted-foreground">{t("hr.reports.choose_run")}</p>
          ) : isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : error ? (
            <EmptyState
              title={t("common.error")}
              description={error instanceof Error ? error.message : undefined}
              variant="inline"
            />
          ) : totals ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Kpi
                label={t("hr.reports.si_employee")}
                value={formatSystemNumber(totals.si_employee)}
              />
              <Kpi
                label={t("hr.reports.si_employer")}
                value={formatSystemNumber(totals.si_employer)}
              />
              <Kpi
                label={t("hr.reports.income_tax")}
                value={formatSystemNumber(totals.income_tax)}
              />
              <Kpi
                label={t("hr.reports.other_deduction")}
                value={formatSystemNumber(totals.other_deduction)}
              />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState title={t("hr.reports.empty")} variant="inline" />
          ) : (
            <>
              <div className="mb-3 flex justify-end">
                <Button variant="outline" size="sm" onClick={() => downloadCsv(reportId, rows)}>
                  <Download className="size-4" />
                  {t("hr.reports.export")}
                </Button>
              </div>
              <div className="panel-elevated -mx-1 sm:mx-0">
                <DataTable
                  columns={columnsFor(reportId, t)}
                  rows={rows}
                  rowKey={(r) =>
                    String(
                      r.employee_id ??
                        r.loan_id ??
                        r.run_number ??
                        r.loan_number ??
                        JSON.stringify(r),
                    )
                  }
                  minWidth={720}
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

type Row = Record<string, unknown>;

interface StatutoryTotals {
  si_employee: number;
  si_employer: number;
  income_tax: number;
  other_deduction: number;
}

function money(v: unknown) {
  return formatSystemNumber(Number(v) || 0);
}

function txt(v: unknown) {
  return v === null || v === undefined || v === "" ? "—" : String(v);
}

function columnsFor(id: ReportId, t: (k: string) => string): DataTableColumn<Row>[] {
  const emp: DataTableColumn<Row> = {
    key: "employee",
    header: t("hr.reports.employee"),
    sortable: true,
    cell: (r) => (
      <div>
        <p className="font-medium">{txt(r.employee_name)}</p>
        <p className="text-caption text-muted-foreground">{txt(r.employee_code)}</p>
      </div>
    ),
  };

  switch (id) {
    case "payroll-register":
      return [
        emp,
        { key: "period", header: t("hr.reports.period"), cell: (r) => txt(r.period_code) },
        {
          key: "dept",
          header: t("hr.reports.department"),
          hideBelow: "md",
          cell: (r) => txt(r.department_name),
        },
        {
          key: "basic",
          header: t("hr.reports.basic"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => money(r.basic_salary),
        },
        {
          key: "earnings",
          header: t("hr.reports.earnings"),
          align: "end",
          cell: (r) => money(r.earnings),
        },
        {
          key: "deductions",
          header: t("hr.reports.deductions"),
          align: "end",
          hideBelow: "md",
          cell: (r) => money(r.deductions),
        },
        { key: "net", header: t("hr.reports.net"), align: "end", cell: (r) => money(r.net_pay) },
      ];
    case "payroll-summary":
      return [
        { key: "dept", header: t("hr.reports.department"), cell: (r) => txt(r.department_name) },
        {
          key: "cc",
          header: t("hr.reports.cost_center"),
          hideBelow: "md",
          cell: (r) => txt(r.cost_center_name),
        },
        {
          key: "count",
          header: t("hr.reports.employees"),
          align: "end",
          cell: (r) => txt(r.employees),
        },
        {
          key: "earnings",
          header: t("hr.reports.earnings"),
          align: "end",
          cell: (r) => money(r.earnings),
        },
        {
          key: "employer",
          header: t("hr.reports.employer"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => money(r.employer_contributions),
        },
        { key: "net", header: t("hr.reports.net"), align: "end", cell: (r) => money(r.net) },
      ];
    case "bank-transfer":
      return [
        emp,
        {
          key: "bank",
          header: t("hr.reports.bank"),
          hideBelow: "md",
          cell: (r) => txt(r.bank_name),
        },
        { key: "iban", header: t("hr.reports.iban"), hideBelow: "lg", cell: (r) => txt(r.iban) },
        { key: "net", header: t("hr.reports.net"), align: "end", cell: (r) => money(r.net_pay) },
      ];
    case "attendance":
      return [
        emp,
        {
          key: "present",
          header: t("hr.reports.present"),
          align: "end",
          cell: (r) => txt(r.present_days),
        },
        {
          key: "absent",
          header: t("hr.reports.absent"),
          align: "end",
          cell: (r) => txt(r.absent_days),
        },
        {
          key: "late",
          header: t("hr.reports.late"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.late_minutes),
        },
        {
          key: "ot",
          header: t("hr.reports.overtime"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => txt(r.overtime_minutes),
        },
        {
          key: "leave",
          header: t("hr.reports.leave_days"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.leave_days),
        },
      ];
    case "leave":
      return [
        emp,
        { key: "type", header: t("hr.reports.leave_type"), cell: (r) => txt(r.leave_type_name) },
        {
          key: "entitled",
          header: t("hr.reports.entitled"),
          align: "end",
          cell: (r) => txt(r.entitled_days),
        },
        {
          key: "used",
          header: t("hr.reports.used"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.used_days),
        },
        {
          key: "balance",
          header: t("hr.reports.balance"),
          align: "end",
          cell: (r) => txt(r.balance_days),
        },
      ];
    case "loans":
      return [
        { key: "loan", header: t("hr.reports.loan"), cell: (r) => txt(r.loan_number) },
        { key: "employee", header: t("hr.reports.employee"), cell: (r) => txt(r.employee_name) },
        {
          key: "principal",
          header: t("hr.reports.principal"),
          align: "end",
          hideBelow: "md",
          cell: (r) => money(r.principal),
        },
        {
          key: "outstanding",
          header: t("hr.reports.outstanding"),
          align: "end",
          cell: (r) => money(r.outstanding),
        },
        {
          key: "status",
          header: t("hr.reports.status"),
          cell: (r) => (
            <StatusBadge tone={r.status === "ACTIVE" ? "success" : "info"}>
              {txt(r.status)}
            </StatusBadge>
          ),
        },
      ];
    case "headcount":
      return [
        { key: "dept", header: t("hr.reports.department"), cell: (r) => txt(r.department_name) },
        {
          key: "active",
          header: t("hr.reports.active"),
          align: "end",
          cell: (r) => txt(r.active_count),
        },
        {
          key: "terminated",
          header: t("hr.reports.terminated"),
          align: "end",
          cell: (r) => txt(r.terminated_count),
        },
      ];
    case "eos":
      return [
        emp,
        {
          key: "hire",
          header: t("hr.reports.hire_date"),
          hideBelow: "md",
          cell: (r) => txt(r.hire_date),
        },
        {
          key: "years",
          header: t("hr.reports.service_years"),
          align: "end",
          cell: (r) => Number(r.service_years ?? 0).toFixed(2),
        },
        {
          key: "basic",
          header: t("hr.reports.basic"),
          align: "end",
          hideBelow: "md",
          cell: (r) => money(r.basic_salary),
        },
        {
          key: "eos",
          header: t("hr.reports.eos_estimate"),
          align: "end",
          cell: (r) => money(r.eos_estimate),
        },
      ];
    case "reconciliation":
      return [
        {
          key: "run",
          header: t("hr.reports.run"),
          cell: (r) => (
            <div>
              <p className="font-medium">{txt(r.run_number)}</p>
              <p className="text-caption text-muted-foreground">{txt(r.period_code)}</p>
            </div>
          ),
        },
        {
          key: "entry",
          header: t("hr.reports.entry"),
          hideBelow: "md",
          cell: (r) => txt(r.entry_number),
        },
        {
          key: "run_net",
          header: t("hr.reports.run_net"),
          align: "end",
          cell: (r) => money(r.run_total_net),
        },
        {
          key: "ledger",
          header: t("hr.reports.ledger"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => money(r.ledger_credit),
        },
        {
          key: "diff",
          header: t("hr.reports.difference"),
          align: "end",
          cell: (r) => (
            <StatusBadge tone={Math.abs(Number(r.difference ?? 0)) < 0.01 ? "success" : "danger"}>
              {money(r.difference)}
            </StatusBadge>
          ),
        },
      ];
    case "payroll-cost-trend":
      return [
        { key: "period", header: t("hr.reports.period"), cell: (r) => txt(r.period_code) },
        {
          key: "count",
          header: t("hr.reports.employees"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.employee_count),
        },
        {
          key: "earnings",
          header: t("hr.reports.earnings"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => money(r.total_earnings),
        },
        { key: "net", header: t("hr.reports.net"), align: "end", cell: (r) => money(r.total_net) },
        {
          key: "change",
          header: t("hr.reports.change"),
          align: "end",
          cell: (r) =>
            r.change_pct == null ? (
              "—"
            ) : (
              <StatusBadge
                tone={
                  Number(r.change_pct) > 0
                    ? "warning"
                    : Number(r.change_pct) < 0
                      ? "success"
                      : "neutral"
                }
              >
                {Number(r.change_pct).toFixed(2)}%
              </StatusBadge>
            ),
        },
      ];
    case "lateness":
      return [
        emp,
        {
          key: "date",
          header: t("hr.reports.work_date"),
          cell: (r) => txt(r.work_date),
        },
        {
          key: "dept",
          header: t("hr.reports.department"),
          hideBelow: "md",
          cell: (r) => txt(r.department_name),
        },
        {
          key: "status",
          header: t("common.status"),
          cell: (r) => <StatusBadge tone="warning">{txt(r.status)}</StatusBadge>,
        },
        {
          key: "late",
          header: t("hr.reports.late_minutes"),
          align: "end",
          cell: (r) => txt(r.late_minutes),
        },
        {
          key: "early",
          header: t("hr.reports.early_minutes"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.early_minutes),
        },
      ];
    case "overtime":
      return [
        emp,
        { key: "date", header: t("hr.reports.work_date"), cell: (r) => txt(r.work_date) },
        {
          key: "minutes",
          header: t("hr.reports.overtime_minutes"),
          align: "end",
          cell: (r) => txt(r.minutes),
        },
        {
          key: "multiplier",
          header: t("hr.reports.multiplier"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.multiplier),
        },
        {
          key: "cost",
          header: t("hr.reports.estimated_cost"),
          align: "end",
          cell: (r) => money(r.estimated_cost),
        },
      ];
    case "advances":
      return [
        { key: "advance", header: t("hr.reports.advance"), cell: (r) => txt(r.loan_number) },
        { key: "employee", header: t("hr.reports.employee"), cell: (r) => txt(r.employee_name) },
        {
          key: "principal",
          header: t("hr.reports.principal"),
          align: "end",
          hideBelow: "md",
          cell: (r) => money(r.principal),
        },
        {
          key: "outstanding",
          header: t("hr.reports.outstanding"),
          align: "end",
          cell: (r) => money(r.outstanding),
        },
        {
          key: "status",
          header: t("hr.reports.status"),
          cell: (r) => (
            <StatusBadge tone={r.status === "ACTIVE" ? "info" : "neutral"}>
              {txt(r.status)}
            </StatusBadge>
          ),
        },
      ];
    case "turnover":
      return [
        { key: "month", header: t("hr.reports.month"), cell: (r) => txt(r.month_key) },
        {
          key: "hires",
          header: t("hr.reports.hires"),
          align: "end",
          cell: (r) => txt(r.hires),
        },
        {
          key: "exits",
          header: t("hr.reports.exits"),
          align: "end",
          cell: (r) => txt(r.exits),
        },
        {
          key: "headcount",
          header: t("hr.reports.headcount_end"),
          align: "end",
          hideBelow: "md",
          cell: (r) => txt(r.headcount_end),
        },
        {
          key: "turnover",
          header: t("hr.reports.turnover_pct"),
          align: "end",
          cell: (r) => `${Number(r.turnover_pct ?? 0).toFixed(2)}%`,
        },
      ];
    case "employee-cost":
      return [
        { key: "period", header: t("hr.reports.period"), cell: (r) => txt(r.period_code) },
        {
          key: "earnings",
          header: t("hr.reports.earnings"),
          align: "end",
          cell: (r) => money(r.earnings),
        },
        {
          key: "deductions",
          header: t("hr.reports.deductions"),
          align: "end",
          hideBelow: "md",
          cell: (r) => money(r.deductions),
        },
        {
          key: "employer",
          header: t("hr.reports.employer"),
          align: "end",
          hideBelow: "lg",
          cell: (r) => money(r.employer_contributions),
        },
        { key: "net", header: t("hr.reports.net"), align: "end", cell: (r) => money(r.net_pay) },
      ];
    case "contract-expiry":
      return [
        emp,
        {
          key: "contract",
          header: t("hr.reports.contract"),
          hideBelow: "md",
          cell: (r) => txt(r.contract_number),
        },
        { key: "end", header: t("hr.reports.end_date"), cell: (r) => txt(r.end_date) },
        {
          key: "days",
          header: t("hr.reports.days_left"),
          align: "end",
          cell: (r) => (
            <StatusBadge tone={Number(r.days_to_expiry) <= 15 ? "danger" : "warning"}>
              {txt(r.days_to_expiry)}
            </StatusBadge>
          ),
        },
      ];
    case "document-expiry":
      return [
        emp,
        {
          key: "type",
          header: t("hr.reports.document_type"),
          cell: (r) => txt(r.document_type_name),
        },
        { key: "expiry", header: t("hr.reports.expiry_date"), cell: (r) => txt(r.expiry_date) },
        {
          key: "days",
          header: t("hr.reports.days_left"),
          align: "end",
          cell: (r) => (
            <StatusBadge
              tone={
                Number(r.days_to_expiry) < 0
                  ? "danger"
                  : Number(r.days_to_expiry) <= 30
                    ? "warning"
                    : "success"
              }
            >
              {txt(r.days_to_expiry)}
            </StatusBadge>
          ),
        },
      ];
    case "asset-custody":
      return [
        emp,
        { key: "asset", header: t("hr.reports.asset"), cell: (r) => txt(r.asset_name) },
        {
          key: "code",
          header: t("hr.reports.asset_code"),
          hideBelow: "md",
          cell: (r) => txt(r.asset_code),
        },
        {
          key: "assigned",
          header: t("hr.reports.assigned_date"),
          cell: (r) => txt(r.assigned_date),
        },
        {
          key: "returned",
          header: t("hr.reports.returned_date"),
          hideBelow: "lg",
          cell: (r) => txt(r.returned_date),
        },
        {
          key: "status",
          header: t("common.status"),
          cell: (r) => (
            <StatusBadge tone={r.status === "RETURNED" ? "neutral" : "info"}>
              {txt(r.status)}
            </StatusBadge>
          ),
        },
      ];
    case "expense-overlap":
      return [
        emp,
        { key: "date", header: t("hr.reports.expense_date"), cell: (r) => txt(r.expense_date) },
        {
          key: "amount",
          header: t("hr.reports.expense_amount"),
          align: "end",
          cell: (r) => money(r.total_amount),
        },
        {
          key: "run",
          header: t("hr.reports.run"),
          hideBelow: "md",
          cell: (r) => `${txt(r.run_number)} · ${txt(r.period_code)}`,
        },
        {
          key: "status",
          header: t("common.status"),
          cell: (r) => <StatusBadge tone="warning">{txt(r.status)}</StatusBadge>,
        },
      ];
    case "statutory":
      return [emp];
    default:
      return [emp];
  }
}

function downloadCsv(id: string, rows: Row[]) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [
    headers.map(escape).join(","),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(",")),
  ].join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `hr-${id}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
