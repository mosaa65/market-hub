import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { Calculator, Lock, Plus, Unlock, Wallet } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import {
  useHrPayrollPeriodMutations,
  useHrPayrollPeriods,
  useHrPayrollRunActions,
  useHrPayrollRuns,
} from "@/hooks/use-hr-payroll";
import type { HrPayrollPeriod, HrPayrollRun, PayrollRunStatus } from "@/lib/hr/types";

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
  const { t } = useI18n();
  const [tab, setTab] = useState<"runs" | "periods">("runs");
  const [runModal, setRunModal] = useState(false);
  const [periodModal, setPeriodModal] = useState(false);

  const { data: runs = [], isLoading: runsLoading } = useHrPayrollRuns();
  const { data: periods = [], isLoading: periodsLoading } = useHrPayrollPeriods();
  const { create } = useHrPayrollRunActions();
  const { save: savePeriod, setStatus } = useHrPayrollPeriodMutations();

  const [runForm, setRunForm] = useState({ period_id: "" });
  const openPeriods = periods.filter((p) => p.status === "OPEN");

  const [periodForm, setPeriodForm] = useState({
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    start_date: "",
    end_date: "",
    pay_date: "",
  });

  /** يملأ نموذج الفترة بالشهر الحالي (١ إلى آخر الشهر) ويفتحه — لتوفير خطوة يدوية. */
  function openCurrentMonthPeriod() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 0);
    setPeriodForm({
      year,
      month,
      start_date: start.toISOString().slice(0, 10),
      end_date: end.toISOString().slice(0, 10),
      pay_date: end.toISOString().slice(0, 10),
    });
    setPeriodModal(true);
  }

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
      key: "earnings",
      header: t("hr.payroll.earnings"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => formatSystemNumber(row.total_earnings),
    },
    {
      key: "deductions",
      header: t("hr.payroll.deductions"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => formatSystemNumber(row.total_deductions),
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

  const periodColumns: DataTableColumn<HrPayrollPeriod>[] = [
    { key: "code", header: t("hr.payroll.period_code"), cell: (row) => row.code },
    {
      key: "range",
      header: `${t("hr.payroll.start")} — ${t("hr.payroll.end")}`,
      hideBelow: "md",
      cell: (row) => (
        <span className="text-caption">
          {formatFormalDate(row.start_date)} — {formatFormalDate(row.end_date)}
        </span>
      ),
    },
    {
      key: "pay_date",
      header: t("hr.payroll.pay_date"),
      hideBelow: "lg",
      cell: (row) => (row.pay_date ? formatFormalDate(row.pay_date) : "—"),
    },
    {
      key: "status",
      header: t("common.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={row.status === "OPEN" ? "success" : "neutral"}>
          {row.status === "OPEN" ? t("hr.payroll.period_open") : t("hr.payroll.period_closed")}
        </StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <IconButton
          ariaLabel={
            row.status === "OPEN" ? t("hr.payroll.close_period") : t("hr.payroll.open_period")
          }
          icon={row.status === "OPEN" ? <Lock className="size-4" /> : <Unlock className="size-4" />}
          onClick={() =>
            setStatus.mutate({ id: row.id, status: row.status === "OPEN" ? "CLOSED" : "OPEN" })
          }
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.payroll.title")}
        subtitle={t("hr.payroll.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => openCurrentMonthPeriod()}>
              <Plus className="size-4" />
              {t("hr.payroll.current_period")}
            </Button>
            <Button onClick={() => setRunModal(true)} disabled={openPeriods.length === 0}>
              <Calculator className="size-4" />
              {t("hr.payroll.new_run")}
            </Button>
          </div>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "runs", label: t("hr.payroll.runs") },
          { value: "periods", label: t("hr.payroll.periods") },
        ]}
      />

      {tab === "runs" ? (
        runsLoading ? (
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
                onClick={() => setRunModal(true)}
                disabled={openPeriods.length === 0}
              >
                <Plus className="size-4" />
                {t("hr.payroll.new_run")}
              </Button>
            }
          />
        ) : (
          <div className="panel-elevated -mx-1 sm:mx-0">
            <DataTable columns={runColumns} rows={runs} rowKey={(r) => r.id} minWidth={760} />
          </div>
        )
      ) : periodsLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : periods.length === 0 ? (
        <EmptyState title={t("hr.payroll.empty_periods")} icon={<Wallet className="size-5" />} />
      ) : (
        <div className="panel-elevated -mx-1 sm:mx-0">
          <DataTable columns={periodColumns} rows={periods} rowKey={(r) => r.id} minWidth={560} />
        </div>
      )}

      <Card>
        <CardContent className="p-4 text-sm text-muted-foreground">
          {t("hr.payroll.phase6_note")}
        </CardContent>
      </Card>

      {/* إنشاء تشغيلة */}
      <Modal
        open={runModal}
        onClose={() => setRunModal(false)}
        title={t("hr.payroll.new_run")}
        size="md"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setRunModal(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={create.isPending}
                disabled={!runForm.period_id}
                onClick={() => {
                  create.mutate(
                    { period_id: runForm.period_id },
                    { onSuccess: () => setRunModal(false) },
                  );
                }}
              >
                {t("common.create")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.payroll.period")} required>
          <select
            className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
            value={runForm.period_id}
            onChange={(e) => setRunForm({ period_id: e.target.value })}
          >
            <option value="">{t("hr.common.none")}</option>
            {openPeriods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} ({formatFormalDate(p.start_date)} — {formatFormalDate(p.end_date)})
              </option>
            ))}
          </select>
        </FormField>
      </Modal>

      {/* فترة جديدة */}
      <Modal
        open={periodModal}
        onClose={() => setPeriodModal(false)}
        title={t("hr.payroll.new_period")}
        size="md"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setPeriodModal(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={savePeriod.isPending}
                onClick={() => {
                  savePeriod.mutate(
                    {
                      year: periodForm.year,
                      month: periodForm.month,
                      start_date: periodForm.start_date,
                      end_date: periodForm.end_date,
                      pay_date: periodForm.pay_date || null,
                    },
                    { onSuccess: () => setPeriodModal(false) },
                  );
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.payroll.periods")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.balances.year")}>
              <QuantityInput
                value={periodForm.year}
                onValueChange={(v) => setPeriodForm({ ...periodForm, year: v ?? periodForm.year })}
                decimals={0}
                min={2000}
                max={2100}
              />
            </FormField>
            <FormField label={t("hr.payroll.period")}>
              <QuantityInput
                value={periodForm.month}
                onValueChange={(v) =>
                  setPeriodForm({ ...periodForm, month: v ?? periodForm.month })
                }
                decimals={0}
                min={1}
                max={12}
              />
            </FormField>
            <FormField label={t("hr.payroll.start")} required>
              <Input
                type="date"
                value={periodForm.start_date}
                onChange={(e) => setPeriodForm({ ...periodForm, start_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.payroll.end")} required>
              <Input
                type="date"
                value={periodForm.end_date}
                onChange={(e) => setPeriodForm({ ...periodForm, end_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.payroll.pay_date")}>
              <Input
                type="date"
                value={periodForm.pay_date}
                onChange={(e) => setPeriodForm({ ...periodForm, pay_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
          </FormGrid>
        </FormSection>
      </Modal>
    </div>
  );
}
