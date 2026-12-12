import { useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Banknote, Calculator, CheckCircle2, Clock, Eye, Plus, Users, Wallet } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { useI18n } from "@/lib/i18n";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import {
  useHrPayrollPeriodMutations,
  useHrPayrollPeriods,
  useHrPayrollRunActions,
  useHrPayrollRuns,
} from "@/hooks/use-hr-payroll";
import type { HrPayrollRun, PayrollRunStatus } from "@/lib/hr/types";
import { VortexMetricCard, VortexDateBadge } from "@/components/vortex-ui";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { TableToolbar, type SortOption } from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";

/**
 * PayrollPage — مسار رواتب شهري واحد مبسّط بهوية شاشة المبيعات الموحّدة.
 *
 * المنشأة الصغيرة تعمل براتب شهري ثابت: زر واحد "رواتب هذا الشهر"
 * ينشئ فترة الشهر الحالي وتشغيلته ويحسبها تلقائياً — مع بطاقات مؤشرات
 * ملونة، وشريط تصفية وبحث سريع، وعرض جدول وبطاقات.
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

type PayrollStatusTab = "all" | "pending" | "approved" | "posted" | "paid" | "cancelled";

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
  const isRtl = lang === "ar";
  const navigate = useNavigate();
  const { currencySymbol } = useCompanyCurrency();

  const { data: runs = [], isLoading: runsLoading } = useHrPayrollRuns();
  const { data: periods = [] } = useHrPayrollPeriods();
  const { create, calculate } = useHrPayrollRunActions();
  const { save: savePeriod } = useHrPayrollPeriodMutations();

  const [viewMode, setViewMode] = usePersistedViewMode("hr-payroll", "table");
  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<PayrollStatusTab>("all");
  const [sortKey, setSortKey] = useState("newest");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [salaryVoucherOpen, setSalaryVoucherOpen] = useState(false);

  /** هل توجد فترة مفتوحة لشهر ما لم تُشغَّل بعد؟ */
  const openPeriods = periods.filter((p) => p.status === "OPEN");
  const runningPeriodIds = new Set(runs.map((r) => r.period_id));
  const runnablePeriod = openPeriods.find((p) => !runningPeriodIds.has(p.id));
  const canStartMonth = Boolean(runnablePeriod) || openPeriods.length === 0;

  /**
   * "رواتب هذا الشهر" — إنشاء فترة الشهر الحالي (بتاريخ العمل الموحد دون انزياح UTC)
   * ثم تشغيلة لهما وحسابها تلقائياً.
   */
  function startCurrentMonth() {
    const today = todayKey();
    const [yearStr, monthStr] = today.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const padMonth = String(month).padStart(2, "0");
    const lastDay = String(new Date(year, month, 0).getDate()).padStart(2, "0");
    const start = `${year}-${padMonth}-01`;
    const end = `${year}-${padMonth}-${lastDay}`;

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

  const metrics = useMemo(() => {
    let totalNet = 0;
    let totalPaidNet = 0;
    let totalEmployees = 0;
    let pendingCount = 0;
    let approvedCount = 0;
    let postedCount = 0;
    let paidCount = 0;
    let cancelledCount = 0;

    for (const r of runs) {
      const net = Number(r.total_net) || 0;
      if (r.status !== "CANCELLED" && r.status !== "REVERSED") {
        totalNet += net;
        totalEmployees += Number(r.employee_count) || 0;
      }
      if (r.status === "PAID" || r.status === "CLOSED") {
        totalPaidNet += net;
        paidCount++;
      } else if (r.status === "POSTED") {
        postedCount++;
      } else if (r.status === "APPROVED") {
        approvedCount++;
      } else if (r.status === "CANCELLED" || r.status === "REVERSED") {
        cancelledCount++;
      } else {
        pendingCount++;
      }
    }

    return {
      totalNet,
      totalPaidNet,
      totalEmployees,
      pendingCount,
      approvedCount,
      postedCount,
      paidCount,
      cancelledCount,
      activeCount: runs.length - cancelledCount,
    };
  }, [runs]);

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "newest", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "net_desc", label: isRtl ? "الأعلى صافي" : "Highest net" },
      { value: "net_asc", label: isRtl ? "الأقل صافي" : "Lowest net" },
    ],
    [isRtl],
  );

  const filteredRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = runs.filter((r) => {
      if (statusTab === "pending") {
        if (!["DRAFT", "CALCULATED", "REVIEWED"].includes(r.status)) return false;
      } else if (statusTab === "approved") {
        if (r.status !== "APPROVED") return false;
      } else if (statusTab === "posted") {
        if (r.status !== "POSTED") return false;
      } else if (statusTab === "paid") {
        if (r.status !== "PAID" && r.status !== "CLOSED") return false;
      } else if (statusTab === "cancelled") {
        if (r.status !== "CANCELLED" && r.status !== "REVERSED") return false;
      }

      if (!q) return true;
      const runNum = (r.run_number ?? "").toLowerCase();
      const periodCode = (r.period_code ?? "").toLowerCase();
      return runNum.includes(q) || periodCode.includes(q);
    });

    const sorted = [...list];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      sorted.sort((a, b) => {
        if (sort.key === "net")
          return ((Number(a.total_net) || 0) - (Number(b.total_net) || 0)) * dir;
        if (sort.key === "employees")
          return ((a.employee_count || 0) - (b.employee_count || 0)) * dir;
        if (sort.key === "period")
          return (a.period_code ?? "").localeCompare(b.period_code ?? "") * dir;
        if (sort.key === "run") return (a.run_number ?? "").localeCompare(b.run_number ?? "") * dir;
        return a.created_at.localeCompare(b.created_at) * dir;
      });
    } else if (sortKey === "net_desc") {
      sorted.sort((a, b) => (Number(b.total_net) || 0) - (Number(a.total_net) || 0));
    } else if (sortKey === "net_asc") {
      sorted.sort((a, b) => (Number(a.total_net) || 0) - (Number(b.total_net) || 0));
    } else {
      sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }

    return sorted;
  }, [runs, statusTab, search, sort, sortKey]);

  const openRun = (row: HrPayrollRun) => {
    void navigate({ to: "/hr/payroll/runs/$runId", params: { runId: row.id } });
  };

  const runColumns: DataTableColumn<HrPayrollRun>[] = [
    {
      key: "run",
      header: isRtl ? "رقم المسير" : "Payroll #",
      sortable: true,
      width: "w-[210px]",
      cell: (row) => (
        <div className="flex flex-col py-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="truncate font-mono text-xs font-bold text-foreground">
              {row.run_number ?? "—"}
            </span>
            {row.journal_entry_id && (
              <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1 py-0 font-mono text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                {isRtl ? "مقيد" : "JV"}
              </span>
            )}
          </div>
          <VortexDateBadge date={row.created_at} variant="subtle" size="sm" />
        </div>
      ),
    },
    {
      key: "period",
      header: isRtl ? "الشهر" : "Month",
      sortable: true,
      cell: (row) => (
        <span className="inline-flex items-center rounded-md border border-border/60 bg-surface-2 px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
          {row.period_code ?? "—"}
        </span>
      ),
    },
    {
      key: "employees",
      header: t("hr.payroll.employees"),
      align: "center",
      sortable: true,
      hideBelow: "sm",
      cell: (row) => (
        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums">
          <Users className="size-3.5 text-muted-foreground" />
          {toSystemDigits(String(row.employee_count))}
        </span>
      ),
    },
    {
      key: "earnings",
      header: isRtl ? "الاستحقاق / الاستقطاع" : "Gross / Deductions",
      align: "end",
      hideBelow: "md",
      cell: (row) => {
        const gross = Number(row.total_earnings) || 0;
        const deductions = Number(row.total_deductions) || 0;
        return (
          <div className="flex flex-col items-end">
            <span className="font-mono text-xs font-medium tabular-nums text-foreground">
              {toSystemDigits(money(gross))} {currencySymbol}
            </span>
            {deductions > 0 ? (
              <span className="font-mono text-[10px] font-semibold tabular-nums text-rose-500">
                −{toSystemDigits(money(deductions))} {isRtl ? "استقطاع" : "ded."}
              </span>
            ) : (
              <span className="text-[10px] text-muted-foreground">
                {isRtl ? "بلا استقطاعات" : "No deductions"}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "net",
      header: isRtl ? "صافي الرواتب" : "Net Payroll",
      align: "end",
      sortable: true,
      cell: (row) => (
        <span className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
          {toSystemDigits(money(Number(row.total_net) || 0))} {currencySymbol}
        </span>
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
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      width: "w-[88px]",
      cell: (row) => (
        <div className="inline-flex items-center justify-end gap-1 pe-1">
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            ariaLabel={isRtl ? "عرض مسير الرواتب" : "View payroll"}
            icon={<Eye />}
            round
            onClick={(event) => {
              event.stopPropagation();
              openRun(row);
            }}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* ─── Unified Top Header & Quick Action Bar — مطابق لواجهة المبيعات ─── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
              {t("hr.payroll.title")}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(String(runs.length))}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isRtl
              ? "إدارة مسيرات الرواتب الشهرية، الاستحقاقات، السلف والاستقطاعات والترحيل المحاسبي"
              : "Manage monthly payrolls, earnings, advances, deductions and accounting posting"}
          </p>
        </div>

        <div className="flex w-full sm:w-auto items-center justify-end gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSalaryVoucherOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shadow-xs transition hover:bg-emerald-500/20"
          >
            <Banknote className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{isRtl ? "صرف / سحب لموظف" : "Pay / Advance Employee"}</span>
          </button>
          <Link
            to="/hr/loans"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300 shadow-xs transition hover:bg-amber-500/20"
          >
            <Banknote className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{isRtl ? "السلف والسحوبات" : "Advances"}</span>
          </Link>
          <Link
            to="/hr/employees"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-foreground shadow-xs transition hover:bg-muted/50"
          >
            <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>{isRtl ? "الموظفون" : "Employees"}</span>
          </Link>
          <button
            type="button"
            onClick={() => startCurrentMonth()}
            disabled={!canStartMonth || monthBusy}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95 disabled:opacity-50"
          >
            {monthBusy ? (
              <Calculator className="h-4 w-4 shrink-0 animate-pulse" />
            ) : (
              <Plus className="h-4 w-4 shrink-0" />
            )}
            <span>{isRtl ? "رواتب هذا الشهر" : "Run this month's payroll"}</span>
          </button>
        </div>
      </div>

      {/* ─── Vortex Metrics Cards — 4 بطاقات ملونة مثل المبيعات ─── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي صافي الرواتب" : "Total Net Payroll"}
          value={`${toSystemDigits(money(metrics.totalNet))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(String(metrics.activeCount))} ${isRtl ? "مسير نشط" : "active runs"}`}
          icon={<Wallet className="h-4 w-4 text-emerald-500" />}
          gradient="emerald"
        />
        <VortexMetricCard
          title={isRtl ? "الرواتب المدفوعة" : "Paid Payroll"}
          value={`${toSystemDigits(money(metrics.totalPaidNet))} ${currencySymbol}`}
          subtitle={`${toSystemDigits(String(metrics.paidCount))} ${isRtl ? "مسير مسدّد" : "paid runs"}`}
          icon={<CheckCircle2 className="h-4 w-4 text-blue-500" />}
          gradient="blue"
        />
        <VortexMetricCard
          title={isRtl ? "قيد المراجعة والترحيل" : "Pending & Approved"}
          value={toSystemDigits(
            String(metrics.pendingCount + metrics.approvedCount + metrics.postedCount),
          )}
          subtitle={`${toSystemDigits(String(metrics.postedCount))} ${isRtl ? "مرحّل بانتظار الدفع" : "posted awaiting payment"}`}
          icon={<Clock className="h-4 w-4 text-amber-500" />}
          gradient="amber"
        />
        <VortexMetricCard
          title={isRtl ? "إجمالي الموظفين" : "Total Employees"}
          value={toSystemDigits(String(metrics.totalEmployees))}
          subtitle={isRtl ? "في جميع المسيرات النشطة" : "across active runs"}
          icon={<Users className="h-4 w-4 text-purple-500" />}
          gradient="purple"
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar + QuickFilterBar + RecordsView ─── */}
      <RecordsView<HrPayrollRun>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={isRtl ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: isRtl
                ? "ابحث برقم المسير أو الشهر (مثلاً 2026-12)..."
                : "Search run # or period (e.g. 2026-12)...",
              resultCount: filteredRuns.length,
            }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            action={
              canStartMonth && !monthBusy ? (
                <PrimaryAction
                  label={isRtl ? "رواتب هذا الشهر" : "Run this month"}
                  icon={<Plus />}
                  onClick={() => startCurrentMonth()}
                />
              ) : undefined
            }
          >
            <QuickFilterBar
              value={statusTab}
              onChange={(id) => setStatusTab(id as PayrollStatusTab)}
              items={[
                {
                  id: "all",
                  label: isRtl ? "الكل" : "All",
                  count: runs.length,
                  tone: "primary",
                },
                {
                  id: "pending",
                  label: isRtl ? "مسودة / محسوبة" : "Draft / Calculated",
                  count: metrics.pendingCount,
                  tone: "info",
                },
                {
                  id: "approved",
                  label: isRtl ? "معتمدة" : "Approved",
                  count: metrics.approvedCount,
                  tone: "warning",
                },
                {
                  id: "posted",
                  label: isRtl ? "مرحّلة" : "Posted",
                  count: metrics.postedCount,
                  tone: "success",
                },
                {
                  id: "paid",
                  label: isRtl ? "مدفوعة" : "Paid",
                  count: metrics.paidCount,
                  tone: "success",
                },
                {
                  id: "cancelled",
                  label: isRtl ? "ملغاة" : "Cancelled",
                  count: metrics.cancelledCount,
                  tone: "danger",
                },
              ]}
            />
          </TableToolbar>
        }
        rows={filteredRuns}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={runsLoading}
        columns={runColumns}
        sort={sort}
        onSortChange={setSort}
        minWidth={760}
        onRowClick={openRun}
        empty={{
          icon: <Wallet />,
          title: t("hr.payroll.empty_runs"),
          description:
            search || statusTab !== "all"
              ? isRtl
                ? "جرّب تعديل خيارات البحث أو التصفية"
                : "Try adjusting your search or filter"
              : isRtl
                ? "اضغط على «رواتب هذا الشهر» لإنشاء وحساب مسير الرواتب تلقائياً"
                : "Click «Run this month's payroll» to generate and calculate automatically",
          action: (
            <button
              type="button"
              onClick={() => startCurrentMonth()}
              disabled={!canStartMonth || monthBusy}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
            >
              <Plus className="h-3 w-3" />
              {isRtl ? "رواتب هذا الشهر" : "Run this month's payroll"}
            </button>
          ),
        }}
        renderCard={(row) => {
          const gross = Number(row.total_earnings) || 0;
          const deductions = Number(row.total_deductions) || 0;
          const net = Number(row.total_net) || 0;
          return (
            <div className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-4 transition-all duration-200 hover:shadow-md">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-sm font-bold text-foreground transition group-hover:text-primary">
                        {row.run_number ?? "—"}
                      </span>
                      {row.journal_entry_id && (
                        <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1 py-0 font-mono text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                          {isRtl ? "مقيد" : "JV"}
                        </span>
                      )}
                    </div>
                    <span className="mt-1 inline-flex items-center rounded-md border border-border/60 bg-surface-2 px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                      {row.period_code ?? "—"}
                    </span>
                  </div>
                  <StatusBadge tone={RUN_TONE[row.status]}>
                    {runStatusLabel(t, row.status)}
                  </StatusBadge>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-border/50 bg-surface-2/40 p-2.5 text-xs">
                  <div>
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "الاستحقاق" : "Gross"}
                    </span>
                    <span className="font-mono font-semibold text-foreground">
                      {toSystemDigits(money(gross))} {currencySymbol}
                    </span>
                  </div>
                  <div className="text-end">
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "الاستقطاعات" : "Deductions"}
                    </span>
                    <span className="font-mono font-semibold text-rose-500">
                      {deductions > 0 ? `−${toSystemDigits(money(deductions))}` : "0"}{" "}
                      {currencySymbol}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">
                      {t("hr.payroll.employees")}
                    </span>
                    <span className="font-mono font-bold text-foreground">
                      {toSystemDigits(String(row.employee_count))}
                    </span>
                  </div>
                  <div className="text-end">
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "صافي الرواتب" : "Net"}
                    </span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {toSystemDigits(money(net))} {currencySymbol}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-border/50 pt-2.5 text-xs">
                <VortexDateBadge date={row.created_at} variant="subtle" size="sm" />
                <span className="inline-flex items-center gap-1 font-semibold text-primary">
                  <Eye className="size-3.5" />
                  {isRtl ? "عرض التفاصيل" : "View details"}
                </span>
              </div>
            </div>
          );
        }}
      />

      <EmployeeAdvanceModal open={salaryVoucherOpen} onClose={() => setSalaryVoucherOpen(false)} />
    </div>
  );
}
