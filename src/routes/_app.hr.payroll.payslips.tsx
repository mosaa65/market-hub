import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Printer, ReceiptText, Search } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { useHrPayrollRuns, useHrPayrollPayslips } from "@/hooks/use-hr-payroll";
import { PayrollRunCreateDialog } from "@/components/hr/payroll-run-create-dialog";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { withCurrencySymbol } from "@/lib/format";
import { formatFormalDate, formatAmountNumber } from "@/lib/format-preferences";
import { printPayslips } from "@/lib/hr/payslip-print";
import type { HrPayrollRun, HrPayslip } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/payslips")({
  head: () => ({ meta: [{ title: "كشوف الرواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <PayslipsPage />
    </ModuleGuard>
  ),
});

const RUN_TONE = {
  DRAFT: "neutral",
  CALCULATED: "neutral",
  REVIEWED: "info",
  APPROVED: "warning",
  POSTED: "success",
  PAID: "success",
  CLOSED: "success",
  CANCELLED: "danger",
  REVERSED: "danger",
} as const;

function PayslipsPage() {
  const { t } = useI18n();
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { data: runs = [], isLoading: runsLoading } = useHrPayrollRuns({});
  const [runId, setRunId] = useState<string>("");
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  // اختيار افتراضي: آخر تشغيلة مرت بالحساب/الترحيل، وإلا أحدث تشغيلة.
  const selectedId = useMemo(() => {
    if (runId) return runId;
    const posted = runs.find((r) =>
      ["CALCULATED", "REVIEWED", "APPROVED", "POSTED", "PAID", "CLOSED"].includes(r.status),
    );
    return posted?.id ?? runs[0]?.id ?? "";
  }, [runId, runs]);

  const { data, isLoading, error } = useHrPayrollPayslips(selectedId || undefined);
  const run = data?.run ?? runs.find((r) => r.id === selectedId) ?? null;
  const payslips = useMemo(() => data?.payslips ?? [], [data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return payslips;
    return payslips.filter((p) => {
      const name = p.employee?.full_name_ar ?? p.line.employee_name;
      const code = p.employee?.employee_code ?? p.line.employee_code ?? "";
      return name.toLowerCase().includes(q) || String(code).toLowerCase().includes(q);
    });
  }, [payslips, query]);

  function print(list: HrPayslip[], targetRun: HrPayrollRun | null) {
    if (!targetRun) return;
    printPayslips({
      run: targetRun,
      payslips: list,
      company: companyProfile
        ? {
            name: companyProfile.name,
            address: companyProfile.address,
            phone: companyProfile.phone,
            taxNumber: companyProfile.taxNumber,
          }
        : null,
      currencySymbol,
    });
  }

  const columns: DataTableColumn<HrPayslip>[] = [
    {
      key: "employee",
      header: t("hr.payslips.employee"),
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee?.full_name_ar ?? row.line.employee_name}</p>
          <p className="text-caption text-muted-foreground">
            {row.employee?.employee_code ?? row.line.employee_code ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "department",
      header: t("hr.payslips.department"),
      hideBelow: "md",
      cell: (row) => row.employee?.department_name ?? row.line.department_name ?? "—",
    },
    {
      key: "earnings",
      header: t("hr.payslips.earnings"),
      align: "end",
      hideBelow: "md",
      cell: (row) => formatMoney(row.line.earnings),
    },
    {
      key: "deductions",
      header: t("hr.payslips.deductions"),
      align: "end",
      hideBelow: "md",
      cell: (row) => formatMoney(row.line.deductions),
    },
    {
      key: "net",
      header: t("hr.payslips.net"),
      align: "end",
      cell: (row) => <span className="font-semibold">{formatMoney(row.line.net_pay)}</span>,
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <Button size="sm" variant="outline" onClick={() => print([row], run)}>
          <Printer className="size-4" />
          {t("hr.payslips.print")}
        </Button>
      ),
    },
  ];

  function formatMoney(value: number) {
    return withCurrencySymbol(
      formatAmountNumber(Number.isFinite(value) ? value : 0, { locale: "ar" }),
      currencySymbol,
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.payslips.title")}
        subtitle={t("hr.payslips.subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t("hr.payslips.new_run")}
            </Button>
            <Button onClick={() => print(filtered, run)} disabled={!filtered.length || !run}>
              <Printer className="size-4" />
              {t("hr.payslips.print_all")}
            </Button>
          </div>
        }
      />

      <PayrollRunCreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => setRunId(id)}
      />

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <label className="text-sm font-medium text-muted-foreground">
            {t("hr.payslips.run")}
          </label>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm sm:max-w-md"
            value={selectedId}
            onChange={(e) => setRunId(e.target.value)}
            disabled={runsLoading || !runs.length}
          >
            {!runs.length ? <option value="">{t("hr.payslips.no_runs")}</option> : null}
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.run_number ?? r.id} — {r.period_code ?? ""} ({r.status})
              </option>
            ))}
          </select>

          <div className="relative sm:ms-auto sm:w-64">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="ps-9"
              placeholder={t("common.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {run ? (
        <div className="grid gap-3 sm:grid-cols-4">
          <SummaryTile label={t("hr.payslips.period")} value={run.period_code ?? "—"} />
          <SummaryTile
            label={t("common.status")}
            value={<StatusBadge tone={RUN_TONE[run.status] ?? "neutral"}>{run.status}</StatusBadge>}
          />
          <SummaryTile label={t("hr.payslips.employees")} value={String(payslips.length)} />
          <SummaryTile label={t("hr.payslips.total_net")} value={formatMoney(run.total_net)} />
        </div>
      ) : null}

      {isLoading && selectedId ? (
        <div className="flex justify-center py-16">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <EmptyState
          title={t("common.error")}
          description={error instanceof Error ? error.message : undefined}
          variant="page"
        />
      ) : !selectedId ? (
        <EmptyState
          title={t("hr.payslips.no_runs")}
          description={t("hr.payslips.no_runs_hint")}
          icon={<ReceiptText className="size-5" />}
          variant="page"
        />
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={(r) => r.line.id}
          empty={{
            title: t("hr.payslips.empty"),
            description: t("hr.payslips.empty_hint"),
            icon: <ReceiptText className="size-5" />,
          }}
        />
      )}

      {run && filtered.length ? (
        <p className="text-caption text-muted-foreground">
          {t("hr.payslips.generated_note")} {formatFormalDate(run.calculated_at ?? run.created_at)}
        </p>
      ) : null}
    </div>
  );
}

function SummaryTile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-caption text-muted-foreground">{label}</p>
        <div className="mt-1 text-lg font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}
