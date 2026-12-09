import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { HandCoins, Plus, Banknote, Ban, Eye } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { ListPage } from "@/components/ui/list-page";
import type { DataTableColumn } from "@/components/ui/data-table";
import { DataTable } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import { useHrLoan, useHrLoanMutations, useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { HrLoan, LoanKind, LoanStatus } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/loans")({
  head: () => ({ meta: [{ title: "السلف والقروض — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <LoansPage />
    </ModuleGuard>
  ),
});

const LOAN_TONE: Record<LoanStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
  DRAFT: "neutral",
  ACTIVE: "success",
  SETTLED: "info",
  WRITTEN_OFF: "warning",
  CANCELLED: "danger",
};

const PAYMENT_ACCOUNTS = [
  { code: "1101", label: "النقدية بالصندوق" },
  { code: "1111", label: "حسابات البنوك" },
  { code: "1131", label: "المحافظ الإلكترونية" },
];

interface FormState {
  employee_id: string;
  kind: LoanKind;
  principal: number | null;
  installments_count: string;
  installment_amount: number | null;
  reason: string;
  notes: string;
}

const EMPTY: FormState = {
  employee_id: "",
  kind: "LOAN",
  principal: null,
  installments_count: "1",
  installment_amount: null,
  reason: "",
  notes: "",
};

function statusLabel(t: (k: string) => string, s: LoanStatus) {
  return t(`hr.loans.status_${s.toLowerCase()}`);
}

function kindLabel(t: (k: string) => string, k: LoanKind) {
  return k === "ADVANCE" ? t("hr.loans.kind_advance") : t("hr.loans.kind_loan");
}

function LoansPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrLoans();
  const { data: employeesData } = useHrEmployees({});
  const employees = employeesData?.employees ?? [];
  const { create, disburse, cancel } = useHrLoanMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [detail, setDetail] = useState<HrLoan | null>(null);
  const [payLoan, setPayLoan] = useState<HrLoan | null>(null);
  const [payAccount, setPayAccount] = useState("1101");
  const [cancelLoan, setCancelLoan] = useState<HrLoan | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.loan_number, r.employee_name, r.employee_code]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  function openNew() {
    setForm(EMPTY);
    setOpen(true);
  }

  const principal = form.principal ?? 0;
  const count = Number(form.installments_count) || 1;
  const installment = form.installment_amount ?? (count > 0 ? principal / count : 0);
  const remainder = Math.max(0, principal - installment * count);

  async function submit() {
    if (!form.employee_id || principal <= 0) return;
    try {
      await create.mutateAsync({
        employee_id: form.employee_id,
        kind: form.kind,
        principal,
        installments_count: count,
        installment_amount: Number(installment.toFixed(2)),
        reason: form.reason.trim() || null,
        notes: form.notes.trim() || null,
      });
      setOpen(false);
    } catch {
      /* onError */
    }
  }

  const columns: DataTableColumn<HrLoan>[] = [
    {
      key: "employee",
      header: t("hr.loans.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">
            {row.loan_number ?? "—"} · {row.employee_code ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "kind",
      header: t("hr.loans.kind"),
      hideBelow: "md",
      cell: (row) => <span className="text-sm">{kindLabel(t, row.kind)}</span>,
    },
    {
      key: "principal",
      header: t("hr.loans.principal"),
      align: "end",
      cell: (row) => formatSystemNumber(row.principal),
    },
    {
      key: "outstanding",
      header: t("hr.loans.outstanding"),
      align: "end",
      cell: (row) => (
        <span className="font-medium tabular-nums">{formatSystemNumber(row.outstanding)}</span>
      ),
    },
    {
      key: "installment",
      header: t("hr.loans.installment"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => `${formatSystemNumber(row.installment_amount)} × ${row.installments_count}`,
    },
    {
      key: "status",
      header: t("hr.loans.status"),
      cell: (row) => (
        <StatusBadge tone={LOAN_TONE[row.status]}>{statusLabel(t, row.status)}</StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton
            ariaLabel={t("hr.loans.details")}
            icon={<Eye className="size-4" />}
            onClick={() => setDetail(row)}
          />
          {row.status === "DRAFT" ? (
            <IconButton
              ariaLabel={t("hr.loans.disburse")}
              icon={<Banknote className="size-4" />}
              onClick={() => {
                setPayLoan(row);
                setPayAccount("1101");
              }}
            />
          ) : null}
          {row.status === "DRAFT" || row.status === "ACTIVE" ? (
            <IconButton
              ariaLabel={t("hr.loans.cancel")}
              variant="danger"
              icon={<Ban className="size-4" />}
              onClick={() => {
                setCancelLoan(row);
                setCancelReason("");
              }}
            />
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.loans.title")}
        subtitle={t("hr.loans.subtitle")}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t("hr.loans.new")}
          </Button>
        }
      />

      <ListPage
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error instanceof Error ? error : null}
        onRetry={() => void refetch()}
        search={{ value: query, onValueChange: setQuery, placeholder: t("common.search") }}
        empty={{
          title: t("hr.loans.empty"),
          icon: <HandCoins className="size-5" />,
          action: (
            <Button size="sm" onClick={openNew}>
              <Plus className="size-4" />
              {t("hr.loans.new")}
            </Button>
          ),
        }}
      />

      {/* إنشاء قرض */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.loans.new")}
        size="lg"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={create.isPending}
                disabled={!form.employee_id || principal <= 0}
                onClick={submit}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <FormSection title={t("hr.loans.section_basic")}>
            <FormGrid cols={2}>
              <FormField label={t("hr.loans.employee")} required>
                <Select
                  value={form.employee_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, employee_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("hr.loans.choose_employee")} />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.full_name_ar} · {e.employee_code ?? "—"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={t("hr.loans.kind")} required>
                <Select
                  value={form.kind}
                  onValueChange={(v) => setForm((f) => ({ ...f, kind: v as LoanKind }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LOAN">{t("hr.loans.kind_loan")}</SelectItem>
                    <SelectItem value="ADVANCE">{t("hr.loans.kind_advance")}</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title={t("hr.loans.section_schedule")}>
            <FormGrid cols={3}>
              <FormField label={t("hr.loans.principal")} required>
                <AmountInput
                  value={form.principal}
                  onValueChange={(v) => setForm((f) => ({ ...f, principal: v }))}
                />
              </FormField>
              <FormField label={t("hr.loans.installments_count")}>
                <QuantityInput
                  value={Number(form.installments_count) || null}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, installments_count: String(v ?? 1) }))
                  }
                  decimals={0}
                  min={1}
                />
              </FormField>
              <FormField label={t("hr.loans.installment")}>
                <AmountInput
                  value={form.installment_amount ?? Number(installment.toFixed(2))}
                  onValueChange={(v) => setForm((f) => ({ ...f, installment_amount: v }))}
                />
              </FormField>
            </FormGrid>
            {principal > 0 ? (
              <p className="text-caption text-muted-foreground">
                {t("hr.loans.schedule_hint")}: {formatSystemNumber(installment)} × {count}
                {remainder > 0.009 ? ` (+${formatSystemNumber(remainder)})` : ""}
              </p>
            ) : null}
          </FormSection>

          <FormSection title={t("hr.loans.section_notes")}>
            <FormGrid cols={1}>
              <FormField label={t("hr.loans.reason")}>
                <Input
                  value={form.reason}
                  onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.loans.notes")}>
                <Textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </FormField>
            </FormGrid>
          </FormSection>
        </div>
      </Modal>

      {/* صرف القرض */}
      <Modal
        open={Boolean(payLoan)}
        onClose={() => setPayLoan(null)}
        title={t("hr.loans.disburse")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setPayLoan(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={disburse.isPending}
                onClick={() =>
                  payLoan &&
                  disburse.mutate(
                    { id: payLoan.id, payment_account_code: payAccount },
                    { onSuccess: () => setPayLoan(null) },
                  )
                }
              >
                {t("hr.loans.disburse_confirm")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("hr.loans.disburse_hint")}</p>
          <FormField label={t("hr.loans.payment_account")} required>
            <Select value={payAccount} onValueChange={setPayAccount}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_ACCOUNTS.map((a) => (
                  <SelectItem key={a.code} value={a.code}>
                    {a.code} — {a.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {payLoan ? (
            <p className="text-sm">
              {payLoan.employee_name} — {formatSystemNumber(payLoan.principal)}
            </p>
          ) : null}
        </div>
      </Modal>

      {/* إلغاء القرض */}
      <Modal
        open={Boolean(cancelLoan)}
        onClose={() => setCancelLoan(null)}
        title={t("hr.loans.cancel")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setCancelLoan(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={cancel.isPending}
                disabled={!cancelReason.trim()}
                onClick={() =>
                  cancelLoan &&
                  cancel.mutate(
                    { id: cancelLoan.id, reason: cancelReason.trim() },
                    { onSuccess: () => setCancelLoan(null) },
                  )
                }
              >
                {t("hr.loans.cancel")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.loans.cancel_reason")} required>
          <Textarea
            rows={3}
            autoFocus
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </FormField>
      </Modal>

      {detail ? <LoanDetailModal loan={detail} onClose={() => setDetail(null)} /> : null}
    </div>
  );
}

function LoanDetailModal({ loan, onClose }: { loan: HrLoan; onClose: () => void }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrLoan(loan.id);

  const installments = data?.installments ?? [];

  const columns: DataTableColumn<(typeof installments)[number]>[] = [
    { key: "no", header: "#", cell: (r) => r.installment_no },
    {
      key: "period",
      header: t("hr.loans.period"),
      cell: (r) => r.due_period_code ?? "—",
    },
    {
      key: "amount",
      header: t("hr.loans.installment"),
      align: "end",
      cell: (r) => formatSystemNumber(r.amount),
    },
    {
      key: "recovered",
      header: t("hr.loans.recovered"),
      align: "end",
      cell: (r) => formatSystemNumber(r.recovered_amount),
    },
    {
      key: "date",
      header: t("hr.loans.recovered_at"),
      hideBelow: "md",
      cell: (r) => (r.recovered_at ? formatFormalDate(r.recovered_at.slice(0, 10)) : "—"),
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={`${loan.loan_number ?? "—"} · ${loan.employee_name}`}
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
            <Kpi label={t("hr.loans.principal")} value={formatSystemNumber(loan.principal)} />
            <Kpi label={t("hr.loans.outstanding")} value={formatSystemNumber(loan.outstanding)} />
            <Kpi
              label={t("hr.loans.recovered")}
              value={formatSystemNumber(loan.recovered_to_date)}
            />
            <Kpi label={t("hr.loans.status")} value={statusLabel(t, loan.status)} />
          </div>
          {installments.length === 0 ? (
            <EmptyState title={t("hr.loans.no_installments")} variant="inline" />
          ) : (
            <div className="panel-elevated">
              <DataTable
                columns={columns}
                rows={installments}
                rowKey={(r) => r.id}
                minWidth={560}
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
