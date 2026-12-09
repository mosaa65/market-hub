import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calculator,
  CheckCircle2,
  Eye,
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
  useHrPayrollJournal,
  useHrPayrollLineComponents,
  useHrPayrollRun,
  useHrPayrollRunActions,
} from "@/hooks/use-hr-payroll";
import { PayRunModal } from "@/components/hr/pay-run-modal";
import { PaymentsCard } from "@/components/hr/payments-card";
import type {
  HrJournalEntryView,
  HrJournalLineView,
  HrPayrollLine,
  PayrollRunStatus,
} from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/runs/$runId")({
  head: () => ({ meta: [{ title: "تشغيلة رواتب — Vortex ERP" }] }),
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
  const { t } = useI18n();
  const { runId } = Route.useParams();
  const { data, isLoading, error } = useHrPayrollRun(runId);
  const { calculate, review, approve, cancel, post, reverse } = useHrPayrollRunActions();

  const [selectedLine, setSelectedLine] = useState<HrPayrollLine | null>(null);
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
        <Button variant="ghost" size="sm" onClick={() => setSelectedLine(row)}>
          <Eye className="size-4" />
          {t("hr.payroll.details")}
        </Button>
      ),
    },
  ];

  const exceptions = lines.filter(
    (l) => l.net_pay <= 0 || l.payable_days <= 0 || l.basic_salary <= 0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${run.run_number ?? "—"} · ${run.period_code ?? ""}`}
        subtitle={`${t("hr.payroll.working_days")}: ${run.working_days} · ${t("hr.payroll.proration")}: ${run.proration_basis}`}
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

      <JournalCard runId={run.id} journalEntryId={run.journal_entry_id} />

      {canPay ? <PaymentsCard runId={run.id} /> : null}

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

/* ──────────────────────────────────────────────────────────────────────────
 * القيد المحاسبي لتشغيلة الرواتب (المرحلة 6)
 * ────────────────────────────────────────────────────────────────────────── */

const ENTRY_TONE = {
  DRAFT: "neutral",
  POSTED: "success",
  REVERSED: "danger",
} as const;

function JournalCard({ runId, journalEntryId }: { runId: string; journalEntryId: string | null }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrPayrollJournal(journalEntryId ? runId : undefined);
  const [view, setView] = useState<"accrual" | "reversal">("accrual");

  const accrual = data?.accrual ?? null;
  const reversal = data?.reversal ?? null;
  const entry: HrJournalEntryView | null = view === "reversal" ? reversal : accrual;
  const lines: HrJournalLineView[] =
    view === "reversal" ? (data?.reversalLines ?? []) : (data?.accrualLines ?? []);

  if (!journalEntryId) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-section">
            <BookOpen className="size-4 text-muted-foreground" />
            {t("hr.payroll.journal")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t("hr.payroll.journal_not_posted")}</p>
        </CardContent>
      </Card>
    );
  }

  const columns: DataTableColumn<HrJournalLineView>[] = [
    {
      key: "account",
      header: t("hr.payroll.account"),
      cell: (row) => (
        <div>
          <p className="font-medium">
            {row.account_code} — {row.account_name_ar}
          </p>
          <p className="text-caption text-muted-foreground">
            {row.cost_center_name ?? "—"}
            {row.partner_type === "EMPLOYEE" ? ` · ${t("hr.payroll.partner_employee")}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "memo",
      header: t("hr.payroll.memo"),
      hideBelow: "lg",
      cell: (row) => <span className="text-muted-foreground">{row.memo ?? "—"}</span>,
    },
    {
      key: "debit",
      header: t("hr.payroll.debit"),
      align: "end",
      cell: (row) => (row.debit > 0 ? formatSystemNumber(row.debit) : "—"),
    },
    {
      key: "credit",
      header: t("hr.payroll.credit"),
      align: "end",
      cell: (row) => (row.credit > 0 ? formatSystemNumber(row.credit) : "—"),
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-section">
          <BookOpen className="size-4 text-muted-foreground" />
          {t("hr.payroll.journal")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : !entry ? (
          <p className="text-sm text-muted-foreground">{t("hr.payroll.journal_not_posted")}</p>
        ) : (
          <>
            {reversal ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={view === "accrual" ? "default" : "outline"}
                  onClick={() => setView("accrual")}
                >
                  {t("hr.payroll.journal_accrual")}
                </Button>
                <Button
                  size="sm"
                  variant={view === "reversal" ? "default" : "outline"}
                  onClick={() => setView("reversal")}
                >
                  {t("hr.payroll.journal_reversal")}
                </Button>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-medium">{entry.entry_number}</span>
              <span className="text-muted-foreground">{formatFormalDate(entry.entry_date)}</span>
              <StatusBadge tone={ENTRY_TONE[entry.status]}>
                {t(`hr.payroll.entry_status_${entry.status.toLowerCase()}`)}
              </StatusBadge>
              <span className="text-muted-foreground">
                {t("hr.payroll.debit")}: {formatSystemNumber(entry.total_debit)} ·{" "}
                {t("hr.payroll.credit")}: {formatSystemNumber(entry.total_credit)}
              </span>
              {Math.abs(entry.total_debit - entry.total_credit) < 0.005 ? (
                <span className="flex items-center gap-1 text-success">
                  <CheckCircle2 className="size-3.5" />
                  {t("hr.payroll.balanced")}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-warning">
                  <AlertTriangle className="size-3.5" />
                  {t("hr.payroll.unbalanced")}
                </span>
              )}
            </div>

            <p className="text-sm text-muted-foreground">{entry.memo}</p>

            <div className="panel-elevated -mx-1 sm:mx-0">
              <DataTable columns={columns} rows={lines} rowKey={(r) => r.id} minWidth={560} />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
