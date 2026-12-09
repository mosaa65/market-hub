import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { LogOut, Plus, CheckCircle2, Wallet, Ban } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { ListPage } from "@/components/ui/list-page";
import type { DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatFormalDate, formatSystemNumber } from "@/lib/format-preferences";
import { useHrTerminationMutations, useHrTerminations } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { HrTermination, TerminationStatus, TerminationType } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/terminations")({
  head: () => ({ meta: [{ title: "إنهاء الخدمة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <TerminationsPage />
    </ModuleGuard>
  ),
});

const TONE: Record<TerminationStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
  DRAFT: "neutral",
  APPROVED: "warning",
  SETTLED: "success",
  CANCELLED: "danger",
};

const TERMINATION_TYPES: TerminationType[] = [
  "RESIGNATION",
  "DISMISSAL",
  "CONTRACT_END",
  "RETIREMENT",
  "DEATH",
];

function typeLabel(t: (k: string) => string, v: TerminationType) {
  return t(`hr.terminations.type_${v.toLowerCase()}`);
}

function statusLabel(t: (k: string) => string, v: TerminationStatus) {
  return t(`hr.terminations.status_${v.toLowerCase()}`);
}

function TerminationsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrTerminations();
  const { data: empData } = useHrEmployees({ status: "ACTIVE" });
  const employees = empData?.employees ?? [];
  const { create, approve, settle, cancel } = useHrTerminationMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    employee_id: "",
    termination_type: "RESIGNATION" as TerminationType,
    last_working_day: "",
    reason: "",
    notes: "",
  });
  const [settleFor, setSettleFor] = useState<HrTermination | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payAccount, setPayAccount] = useState("1101");
  const [cancelFor, setCancelFor] = useState<HrTermination | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.termination_number, r.employee_name, r.employee_code]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const columns: DataTableColumn<HrTermination>[] = [
    {
      key: "employee",
      header: t("hr.terminations.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">
            {row.termination_number ?? "—"} · {row.employee_code ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.terminations.type"),
      hideBelow: "md",
      cell: (row) => typeLabel(t, row.termination_type),
    },
    {
      key: "last_day",
      header: t("hr.terminations.last_working_day"),
      hideBelow: "md",
      cell: (row) => formatFormalDate(row.last_working_day),
    },
    {
      key: "total",
      header: t("hr.terminations.total"),
      align: "end",
      cell: (row) => (
        <span className="font-medium tabular-nums">{formatSystemNumber(row.total_settlement)}</span>
      ),
    },
    {
      key: "status",
      header: t("hr.terminations.status"),
      cell: (row) => (
        <StatusBadge tone={TONE[row.status]}>{statusLabel(t, row.status)}</StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          {row.status === "DRAFT" ? (
            <IconButton
              ariaLabel={t("hr.terminations.approve")}
              icon={<CheckCircle2 className="size-4" />}
              onClick={() => approve.mutate(row.id)}
            />
          ) : null}
          {row.status === "APPROVED" ? (
            <IconButton
              ariaLabel={t("hr.terminations.settle")}
              icon={<Wallet className="size-4" />}
              onClick={() => {
                setSettleFor(row);
                setPayAmount(row.total_settlement);
                setPayAccount("1101");
              }}
            />
          ) : null}
          {row.status === "DRAFT" || row.status === "APPROVED" ? (
            <IconButton
              ariaLabel={t("hr.terminations.cancel")}
              variant="danger"
              icon={<Ban className="size-4" />}
              onClick={() => {
                setCancelFor(row);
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
        title={t("hr.terminations.title")}
        subtitle={t("hr.terminations.subtitle")}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("hr.terminations.new")}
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
          title: t("hr.terminations.empty"),
          icon: <LogOut className="size-5" />,
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.terminations.new")}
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
                disabled={!form.employee_id || !form.last_working_day}
                onClick={() =>
                  create.mutate(
                    {
                      employee_id: form.employee_id,
                      termination_type: form.termination_type,
                      last_working_day: form.last_working_day,
                      reason: form.reason.trim() || null,
                      notes: form.notes.trim() || null,
                    },
                    { onSuccess: () => setOpen(false) },
                  )
                }
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <FormSection title={t("hr.terminations.section_basic")}>
            <FormGrid cols={2}>
              <FormField label={t("hr.terminations.employee")} required>
                <Select
                  value={form.employee_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, employee_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("hr.terminations.choose_employee")} />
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
              <FormField label={t("hr.terminations.type")} required>
                <Select
                  value={form.termination_type}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, termination_type: v as TerminationType }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TERMINATION_TYPES.map((v) => (
                      <SelectItem key={v} value={v}>
                        {typeLabel(t, v)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={t("hr.terminations.last_working_day")} required>
                <Input
                  type="date"
                  value={form.last_working_day}
                  onChange={(e) => setForm((f) => ({ ...f, last_working_day: e.target.value }))}
                />
              </FormField>
            </FormGrid>
          </FormSection>
          <FormSection title={t("hr.terminations.section_notes")}>
            <FormGrid cols={1}>
              <FormField label={t("hr.terminations.reason")}>
                <Input
                  value={form.reason}
                  onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.terminations.notes")}>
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

      <Modal
        open={Boolean(settleFor)}
        onClose={() => setSettleFor(null)}
        title={t("hr.terminations.settle")}
        size="md"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setSettleFor(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={settle.isPending}
                onClick={() =>
                  settleFor &&
                  settle.mutate(
                    {
                      id: settleFor.id,
                      paid_amount: payAmount,
                      payment_account_code: payAccount,
                    },
                    { onSuccess: () => setSettleFor(null) },
                  )
                }
              >
                {t("hr.terminations.settle_confirm")}
              </Button>
            }
          />
        }
      >
        {settleFor ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Kpi
                label={t("hr.terminations.unpaid_salary")}
                value={formatSystemNumber(settleFor.unpaid_salary)}
              />
              <Kpi
                label={t("hr.terminations.leave_encashment")}
                value={formatSystemNumber(settleFor.leave_encashment)}
              />
              <Kpi
                label={t("hr.terminations.eos_benefit")}
                value={formatSystemNumber(settleFor.eos_benefit)}
              />
              <Kpi
                label={t("hr.terminations.loan_settlement")}
                value={formatSystemNumber(settleFor.loan_settlement)}
              />
              <Kpi
                label={t("hr.terminations.total")}
                value={formatSystemNumber(settleFor.total_settlement)}
              />
            </div>
            <FormField label={t("hr.terminations.paid_amount")}>
              <Input
                type="number"
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value) || 0)}
              />
            </FormField>
            <FormField label={t("hr.terminations.payment_account")} required>
              <Select value={payAccount} onValueChange={setPayAccount}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1101">1101 — النقدية بالصندوق</SelectItem>
                  <SelectItem value="1111">1111 — حسابات البنوك</SelectItem>
                  <SelectItem value="1131">1131 — المحافظ الإلكترونية</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(cancelFor)}
        onClose={() => setCancelFor(null)}
        title={t("hr.terminations.cancel")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setCancelFor(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={cancel.isPending}
                disabled={!cancelReason.trim()}
                onClick={() =>
                  cancelFor &&
                  cancel.mutate(
                    { id: cancelFor.id, reason: cancelReason.trim() },
                    { onSuccess: () => setCancelFor(null) },
                  )
                }
              >
                {t("hr.terminations.cancel")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.terminations.cancel_reason")} required>
          <Textarea
            rows={3}
            autoFocus
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </FormField>
      </Modal>
    </div>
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
