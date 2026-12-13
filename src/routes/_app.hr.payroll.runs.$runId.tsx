import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Eye,
  Pencil,
  RotateCcw,
  Upload,
  Wallet,
  XCircle,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { FormActions } from "@/components/ui/form-layout";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import {
  useHrPayrollAdjustmentMutations,
  useHrPayrollLineComponents,
  useHrPayrollRun,
  useHrPayrollRunActions,
} from "@/hooks/use-hr-payroll";
import { useHrSalaryComponents } from "@/hooks/use-hr-employees";
import { AmountInput } from "@/components/ui/amount-input";
import { PayRunModal } from "@/components/hr/pay-run-modal";
import type { HrPayrollLine, PayrollRunStatus } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/runs/$runId")({
  head: () => ({ meta: [{ title: "مسير رواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <RunWorkspace />
    </ModuleGuard>
  ),
});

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

function statusLabel(t: (k: string) => string, s: PayrollRunStatus) {
  return t(`hr.payroll.status_${s.toLowerCase()}`);
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function RunWorkspace() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { runId } = Route.useParams();
  const { data, isLoading, error } = useHrPayrollRun(runId);
  const { calculate, review, approve, cancel, post, reverse } = useHrPayrollRunActions();
  const { save: saveAdjustment } = useHrPayrollAdjustmentMutations();
  const { data: salaryComponents = [] } = useHrSalaryComponents();

  const [selectedLine, setSelectedLine] = useState<HrPayrollLine | null>(null);
  const [editLine, setEditLine] = useState<HrPayrollLine | null>(null);
  const [editComponentId, setEditComponentId] = useState("");
  const [editAmount, setEditAmount] = useState<number | null>(null);
  const [editReason, setEditReason] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [postOpen, setPostOpen] = useState(false);
  const [postDate, setPostDate] = useState("");
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <EmptyState
        title={t("common.error")}
        description={error instanceof Error ? error.message : undefined}
        variant="page"
      />
    );
  }

  const { run, lines } = data;
  const canCalculate = ["DRAFT", "CALCULATED", "REVIEWED"].includes(run.status);
  const canReview = run.status === "CALCULATED";
  const canApprove = run.status === "CALCULATED" || run.status === "REVIEWED";
  const canCancel = ["DRAFT", "CALCULATED", "REVIEWED", "APPROVED"].includes(run.status);
  const canPost = run.status === "APPROVED";
  const canReverse = run.status === "POSTED";
  const canPay = run.status === "POSTED" || run.status === "PAID";

  const columns: DataTableColumn<HrPayrollLine>[] = [
    {
      key: "employee",
      header: t("hr.payroll.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">
            {row.employee_code} · {row.department_name ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "days",
      header: t("hr.payroll.payable_days"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.payable_days,
    },
    {
      key: "earnings",
      header: t("hr.payroll.earnings"),
      align: "end",
      hideBelow: "md",
      cell: (row) => formatSystemNumber(row.earnings),
    },
    {
      key: "deductions",
      header: t("hr.payroll.deductions"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => formatSystemNumber(row.deductions),
    },
    {
      key: "net",
      header: t("hr.payroll.net"),
      align: "end",
      cell: (row) => (
        <span className="font-medium tabular-nums">{formatSystemNumber(row.net_pay)}</span>
      ),
    },
    {
      key: "details",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div
          className="inline-flex items-center justify-end gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {canCalculate ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditLine(row);
                setEditComponentId(salaryComponents[0]?.id ?? "");
                setEditAmount(null);
                setEditReason("");
              }}
            >
              <Pencil className="size-3.5" />
              {t("common.edit")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setSelectedLine(row)}>
            <Eye className="size-4" />
            {t("hr.payroll.details")}
          </Button>
        </div>
      ),
    },
  ];

  const exceptions = lines.filter(
    (l) => l.net_pay <= 0 || l.payable_days <= 0 || l.basic_salary <= 0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          isAr
            ? `راتب شهر ${run.period_code ?? run.run_number ?? "—"}`
            : `Payroll — ${run.period_code ?? run.run_number ?? "—"}`
        }
        subtitle={`${run.run_number ?? "—"} · ${t("hr.payroll.working_days")}: ${run.working_days}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link to="/hr/payroll">
                <ArrowRight className="size-4 rotate-180" />
                {t("hr.payroll.runs")}
              </Link>
            </Button>
            {canCalculate ? (
              <Button
                variant={run.status === "DRAFT" ? "default" : "outline"}
                loading={calculate.isPending}
                onClick={() => calculate.mutate(run.id)}
              >
                <Calculator className="size-4" />
                {run.status === "DRAFT" ? t("hr.payroll.calculate") : t("hr.payroll.recalculate")}
              </Button>
            ) : null}
            {canReview ? (
              <Button
                variant="outline"
                loading={review.isPending}
                onClick={() => review.mutate(run.id)}
              >
                <Eye className="size-4" />
                {t("hr.payroll.review")}
              </Button>
            ) : null}
            {canApprove ? (
              <Button loading={approve.isPending} onClick={() => approve.mutate(run.id)}>
                <CheckCircle2 className="size-4" />
                {t("hr.payroll.approve")}
              </Button>
            ) : null}
            {canCancel ? (
              <Button variant="ghost" onClick={() => setCancelOpen(true)}>
                <XCircle className="size-4" />
                {t("hr.payroll.cancel")}
              </Button>
            ) : null}
            {canPost ? (
              <Button loading={post.isPending} onClick={() => setPostOpen(true)}>
                <Upload className="size-4" />
                {t("hr.payroll.post")}
              </Button>
            ) : null}
            {canReverse ? (
              <Button variant="outline" onClick={() => setReverseOpen(true)}>
                <RotateCcw className="size-4" />
                {t("hr.payroll.reverse")}
              </Button>
            ) : null}
            {canPay ? (
              <Button onClick={() => setPayOpen(true)}>
                <Wallet className="size-4" />
                {t("hr.payroll.pay")}
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="flex items-center gap-2">
        <StatusBadge tone={RUN_TONE[run.status]}>{statusLabel(t, run.status)}</StatusBadge>
        {run.calculated_at ? (
          <span className="text-caption text-muted-foreground">
            {t("hr.payroll.status_calculated")}: {formatFormalDate(run.calculated_at.slice(0, 10))}
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label={t("hr.payroll.employees")} value={String(run.employee_count)} />
        <Kpi label={t("hr.payroll.earnings")} value={formatSystemNumber(run.total_earnings)} />
        <Kpi label={t("hr.payroll.deductions")} value={formatSystemNumber(run.total_deductions)} />
        <Kpi
          label={t("hr.payroll.employer")}
          value={formatSystemNumber(run.total_employer_contributions)}
        />
        <Kpi label={t("hr.payroll.net")} value={formatSystemNumber(run.total_net)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-section">
            <AlertTriangle className="size-4 text-warning" />
            {t("hr.payroll.exceptions")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("hr.payroll.no_lines")}</p>
          ) : exceptions.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-success">
              <CheckCircle2 className="size-4" />
              {t("hr.payroll.no_exceptions")}
            </p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {exceptions.slice(0, 20).map((line) => (
                <li key={line.id} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  <span>
                    <span className="font-medium">{line.employee_name}</span>
                    {" — "}
                    {line.payable_days <= 0
                      ? t("hr.payroll.payable_days") + ": 0"
                      : line.basic_salary <= 0
                        ? t("hr.payroll.basic") + ": 0"
                        : t("hr.payroll.net") + ": 0"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-section">{t("hr.payroll.lines")}</CardTitle>
        </CardHeader>
        <CardContent>
          {lines.length === 0 ? (
            <EmptyState
              title={t("hr.payroll.no_lines")}
              action={
                canCalculate ? (
                  <Button
                    size="sm"
                    loading={calculate.isPending}
                    onClick={() => calculate.mutate(run.id)}
                  >
                    <Calculator className="size-4" />
                    {t("hr.payroll.calculate")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="panel-elevated -mx-1 sm:mx-0">
              <DataTable
                columns={columns}
                rows={lines}
                rowKey={(r) => r.id}
                minWidth={640}
                onRowClick={(row) => setSelectedLine(row)}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {selectedLine ? (
        <LineDetailModal line={selectedLine} onClose={() => setSelectedLine(null)} />
      ) : null}

      <Modal
        open={Boolean(editLine)}
        onClose={() => setEditLine(null)}
        title={
          editLine
            ? isAr
              ? `تعديل راتب: ${editLine.employee_name}`
              : `Adjust Salary: ${editLine.employee_name}`
            : ""
        }
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setEditLine(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={saveAdjustment.isPending || calculate.isPending}
                disabled={!editLine || !editComponentId || !editAmount || editAmount <= 0}
                onClick={async () => {
                  if (!editLine || !editComponentId || !editAmount) return;
                  await saveAdjustment.mutateAsync({
                    employee_id: editLine.employee_id,
                    component_id: editComponentId,
                    run_id: run.id,
                    amount: editAmount,
                    reason: editReason.trim() || (isAr ? "تعديل راتب الشهر" : "Monthly adjustment"),
                  });
                  setEditLine(null);
                  calculate.mutate(run.id);
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <FormField label={isAr ? "البند (مكافأة / خصم)" : "Component"} required>
            <select
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
              value={editComponentId}
              onChange={(e) => setEditComponentId(e.target.value)}
            >
              {salaryComponents.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name_ar} (
                  {c.type === "DEDUCTION"
                    ? isAr
                      ? "خصم"
                      : "Deduction"
                    : isAr
                      ? "إضافة"
                      : "Earning"}
                  )
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t("hr.payroll.amount")} required>
            <AmountInput value={editAmount} onValueChange={setEditAmount} min={0.01} autoFocus />
          </FormField>
          <FormField label={isAr ? "السبب / الملاحظة" : "Reason"}>
            <Input
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder={isAr ? "مثال: مكافأة أداء / خصم تأخير..." : "e.g., Bonus / Deduction..."}
            />
          </FormField>
        </div>
      </Modal>

      <PayRunModal open={payOpen} runId={run.id} onClose={() => setPayOpen(false)} />

      <Modal
        open={postOpen}
        onClose={() => setPostOpen(false)}
        title={t("hr.payroll.post")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setPostOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={post.isPending}
                onClick={() =>
                  post.mutate(
                    { id: run.id, entry_date: postDate || null },
                    { onSuccess: () => setPostOpen(false) },
                  )
                }
              >
                {t("hr.payroll.post_confirm")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{t("hr.payroll.post_hint")}</p>
          <div className="grid grid-cols-2 gap-3">
            <Kpi label={t("hr.payroll.employees")} value={String(run.employee_count)} />
            <Kpi label={t("hr.payroll.earnings")} value={formatSystemNumber(run.total_earnings)} />
            <Kpi
              label={t("hr.payroll.deductions")}
              value={formatSystemNumber(run.total_deductions)}
            />
            <Kpi label={t("hr.payroll.net")} value={formatSystemNumber(run.total_net)} />
            <Kpi
              label={t("hr.payroll.employer")}
              value={formatSystemNumber(run.total_employer_contributions)}
            />
          </div>
          <FormField label={t("hr.payroll.entry_date")} hint={t("hr.payroll.entry_date_hint")}>
            <Input type="date" value={postDate} onChange={(e) => setPostDate(e.target.value)} />
          </FormField>
        </div>
      </Modal>

      <Modal
        open={reverseOpen}
        onClose={() => setReverseOpen(false)}
        title={t("hr.payroll.reverse")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setReverseOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={reverse.isPending}
                disabled={!reverseReason.trim()}
                onClick={() =>
                  reverse.mutate(
                    { id: run.id, reason: reverseReason.trim() },
                    { onSuccess: () => setReverseOpen(false) },
                  )
                }
              >
                {t("hr.payroll.reverse")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("hr.payroll.reverse_hint")}</p>
          <FormField label={t("hr.payroll.reverse_reason")} required>
            <Textarea
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              rows={3}
              autoFocus
            />
          </FormField>
        </div>
      </Modal>

      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t("hr.payroll.cancel")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setCancelOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={cancel.isPending}
                disabled={!cancelReason.trim()}
                onClick={() =>
                  cancel.mutate(
                    { id: run.id, reason: cancelReason.trim() },
                    { onSuccess: () => setCancelOpen(false) },
                  )
                }
              >
                {t("hr.payroll.cancel")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.payroll.cancel_reason")} required>
          <Textarea
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            rows={3}
            autoFocus
          />
        </FormField>
      </Modal>
    </div>
  );
}

function LineDetailModal({ line, onClose }: { line: HrPayrollLine; onClose: () => void }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrPayrollLineComponents(line.id);

  const columns: DataTableColumn<{
    id: string;
    component_code: string;
    component_name: string;
    component_type: string;
    quantity: number | null;
    rate: number | null;
    amount: number;
    source: string;
    account_code: string | null;
  }>[] = [
    {
      key: "component",
      header: t("hr.payroll.component"),
      cell: (row) => (
        <div>
          <p className="font-medium">{row.component_name}</p>
          <p className="text-caption text-muted-foreground">{row.component_code}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.salary.component_type"),
      hideBelow: "md",
      cell: (row) => (
        <StatusBadge
          tone={
            row.component_type === "EARNING"
              ? "success"
              : row.component_type === "DEDUCTION"
                ? "danger"
                : "info"
          }
        >
          {row.component_type === "EMPLOYER_CONTRIBUTION"
            ? t("hr.salary.type_employer")
            : row.component_type === "DEDUCTION"
              ? t("hr.salary.type_deduction")
              : t("hr.salary.type_earning")}
        </StatusBadge>
      ),
    },
    {
      key: "qty",
      header: t("hr.payroll.qty"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => (row.quantity != null ? formatSystemNumber(row.quantity) : "—"),
    },
    {
      key: "rate",
      header: t("hr.payroll.rate"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => (row.rate != null ? formatSystemNumber(row.rate) : "—"),
    },
    {
      key: "amount",
      header: t("hr.payroll.amount"),
      align: "end",
      cell: (row) => formatSystemNumber(row.amount),
    },
    {
      key: "source",
      header: t("hr.payroll.source"),
      hideBelow: "md",
      cell: (row) => row.source,
    },
    {
      key: "account",
      header: t("hr.payroll.account"),
      hideBelow: "lg",
      cell: (row) => row.account_code ?? "—",
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={`${line.employee_name} — ${t("hr.payroll.details")}`}
      size="xl"
      footer={
        <FormActions
          cancel={
            <Button variant="outline" onClick={onClose}>
              {t("common.close")}
            </Button>
          }
          submit={null}
        />
      }
    >
      {isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi label={t("hr.payroll.basic")} value={formatSystemNumber(line.basic_salary)} />
            <Kpi label={t("hr.payroll.earnings")} value={formatSystemNumber(line.earnings)} />
            <Kpi label={t("hr.payroll.deductions")} value={formatSystemNumber(line.deductions)} />
            <Kpi label={t("hr.payroll.net")} value={formatSystemNumber(line.net_pay)} />
          </div>
          <div className="panel-elevated">
            <DataTable
              columns={columns}
              rows={data?.components ?? []}
              rowKey={(r) => r.id}
              minWidth={620}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}

