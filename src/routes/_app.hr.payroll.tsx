import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Calculator, Plus, Wallet } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { formatSystemNumber } from "@/lib/format-preferences";
import {
  useHrPayrollPeriodMutations,
  useHrPayrollPeriods,
  useHrPayrollRunActions,
  useHrPayrollRuns,
} from "@/hooks/use-hr-payroll";
import type { HrPayrollRun, PayrollRunStatus } from "@/lib/hr/types";

/**
 * PayrollPage — مسار رواتب شهري واحد مبسّط.
 *
 * المنشأة الصغيرة تعمل براتب شهري ثابت: زر واحد "رواتب هذا الشهر"
 * ينشئ فترة الشهر الحالي وتشغيلته ويحسبها تلقائياً — بدون شاشات
 * فترات أو تشغيلات يدوية. المفاهيم (Period/Run) تعمل تحت الغطاء كما هي.
 */

export const Route = createFileRoute("/_app/hr/payroll")({
  head: () => ({ meta: [{ title: "الرواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <PayrollRouteContent />
    </ModuleGuard>
  ),
});

/** مسار أب لكل صفحات الرواتب الفرعية (runs, payslips, ledger, components, adjustments). */
function PayrollRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/hr/payroll") return <Outlet />;
  return <PayrollPage />;
}

const RUN_TONE = {
  DRAFT: "neutral",
  CALCULATED: "info",
  REVIEWED: "info",
  APPROVED: "warning",
  POSTED: "success",
  PAID: "success",
  CLOSED: "success",
  CANCELLED: "danger",
  REVERSED: "danger",
} as const;

function runStatusLabel(t: (k: string) => string, s: PayrollRunStatus) {
  return t(`hr.payroll.status_${s.toLowerCase()}`);
}

function PayrollPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";

  const { data: runs = [], isLoading: runsLoading } = useHrPayrollRuns();
  const { data: periods = [] } = useHrPayrollPeriods();
  const { create, calculate } = useHrPayrollRunActions();
  const { save: savePeriod } = useHrPayrollPeriodMutations();

  /** هل توجد فترة مفتوحة لشهر ما لم تُشغَّل بعد؟ */
  const openPeriods = periods.filter((p) => p.status === "OPEN");
  const runningPeriodIds = new Set(runs.map((r) => r.period_id));
  const runnablePeriod = openPeriods.find((p) => !runningPeriodIds.has(p.id));
  const canStartMonth = Boolean(runnablePeriod);

  /**
   * "رواتب هذا الشهر" — إنشاء فترة الشهر الحالي (إن لم توجد) ثم تشغيلة
   * لهما وحسابها تلقائياً. لا نوافذ ولا خطوات يدوية.
   */
  function startCurrentMonth() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const start = new Date(year, month - 1, 1).toISOString().slice(0, 10);
    const end = new Date(year, month, 0).toISOString().slice(0, 10);

    const createRunForPeriod = (periodId: string) => {
      create.mutate(
        { period_id: periodId },
        {
          onSuccess: (run) => {
            const runId = (run as { id?: string })?.id;
            if (runId) calculate.mutate(runId);
          },
        },
      );
    };

    const existing = periods.find(
      (p) => p.year === year && p.month === month && p.status === "OPEN",
    );
    if (existing) {
      createRunForPeriod(existing.id);
      return;
    }
    savePeriod.mutate(
      {
        year,
        month,
        start_date: start,
        end_date: end,
        pay_date: end,
      },
      {
        onSuccess: (saved) => {
          const periodId = (saved as { id?: string })?.id;
          if (periodId) createRunForPeriod(periodId);
        },
      },
    );
  }

  const monthBusy = savePeriod.isPending || create.isPending || calculate.isPending;

  const runColumns: DataTableColumn<HrPayrollRun>[] = [
    {
      key: "run",
      header: t("hr.payroll.run_number"),
      cell: (row) => (
        <Link
          to="/hr/payroll/runs/$runId"
          params={{ runId: row.id }}
          className="font-mono text-xs text-primary hover:underline"
        >
          {row.run_number ?? "—"}
        </Link>
      ),
    },
    {
      key: "period",
      header: t("hr.payroll.period"),
      cell: (row) => row.period_code ?? "—",
    },
    {
      key: "employees",
      header: t("hr.payroll.employees"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.employee_count,
    },
    {
      key: "net",
      header: t("hr.payroll.net"),
      align: "end",
      cell: (row) => (
        <span className="font-medium tabular-nums">{formatSystemNumber(row.total_net)}</span>
      ),
    },
    {
      key: "status",
      header: t("common.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={RUN_TONE[row.status]}>{runStatusLabel(t, row.status)}</StatusBadge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.payroll.title")}
        subtitle={t("hr.payroll.subtitle")}
        actions={
          <Button onClick={() => startCurrentMonth()} disabled={!canStartMonth || monthBusy}>
            {monthBusy ? (
              <Calculator className="size-4 animate-pulse" />
            ) : (
              <Plus className="size-4" />
            )}
            {isAr ? "رواتب هذا الشهر" : "Run this month's payroll"}
          </Button>
        }
      />

      {runsLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : runs.length === 0 ? (
        <EmptyState
          title={t("hr.payroll.empty_runs")}
          icon={<Wallet className="size-5" />}
          action={
            <Button
              size="sm"
              onClick={() => startCurrentMonth()}
              disabled={!canStartMonth || monthBusy}
            >
              <Plus className="size-4" />
              {isAr ? "رواتب هذا الشهر" : "Run this month's payroll"}
            </Button>
          }
        />
      ) : (
        <div className="panel-elevated -mx-1 sm:mx-0">
          <DataTable columns={runColumns} rows={runs} rowKey={(r) => r.id} minWidth={620} />
        </div>
      )}
    </div>
  );
}
