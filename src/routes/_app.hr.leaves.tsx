import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { CalendarDays, Check, Plus, X } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { ListPage } from "@/components/ui/list-page";
import type { DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { QuantityInput } from "@/components/ui/quantity-input";
import { formatFormalDate } from "@/lib/format-preferences";
import { useHrLeaveMutations, useHrLeaveRequests, useHrLeaveTypes } from "@/hooks/use-hr-leave";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { HrLeaveRequest, LeaveStatus } from "@/lib/hr/types";
import { LeaveBalancesTab } from "@/components/hr/leave-balances-tab";
import { LeaveTypesTab } from "@/components/hr/leave-types-tab";

export const Route = createFileRoute("/_app/hr/leaves")({
  head: () => ({ meta: [{ title: "الإجازات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <LeavesPage />
    </ModuleGuard>
  ),
});

const TONE = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
} as const;

function statusLabel(t: (k: string) => string, s: LeaveStatus) {
  return t(`hr.leaves.status_${s.toLowerCase()}`);
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function inclusiveDays(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  return Math.round((e - s) / 86_400_000) + 1;
}

function LeavesPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"requests" | "balances" | "types">("requests");
  const [status, setStatus] = useState<LeaveStatus | "">("");
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState<HrLeaveRequest | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [cancelling, setCancelling] = useState<HrLeaveRequest | null>(null);

  const {
    data: requests = [],
    isLoading,
    error,
    refetch,
  } = useHrLeaveRequests(status ? { status } : {});
  const { data: types = [] } = useHrLeaveTypes();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const employees = employeesData?.employees ?? [];
  const { save, decide, cancel } = useHrLeaveMutations();

  const [form, setForm] = useState({
    employee_id: "",
    leave_type_id: "",
    start_date: todayKey(),
    end_date: todayKey(),
    reason: "",
  });

  const computedDays = inclusiveDays(form.start_date, form.end_date);
  const selectedType = types.find((ty) => ty.id === form.leave_type_id);

  function resetForm() {
    setForm({
      employee_id: "",
      leave_type_id: "",
      start_date: todayKey(),
      end_date: todayKey(),
      reason: "",
    });
  }

  const columns: DataTableColumn<HrLeaveRequest>[] = [
    {
      key: "number",
      header: t("hr.leaves.request_number"),
      cell: (row) => (
        <div>
          <p className="font-mono text-xs">{row.request_number ?? "—"}</p>
          <p className="text-caption text-muted-foreground">{row.employee_name}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.leaves.type"),
      cell: (row) => row.leave_type_name,
    },
    {
      key: "period",
      header: `${t("hr.leaves.start")} — ${t("hr.leaves.end")}`,
      hideBelow: "md",
      cell: (row) => (
        <span className="text-caption">
          {formatFormalDate(row.start_date)} — {formatFormalDate(row.end_date)}
        </span>
      ),
    },
    {
      key: "days",
      header: t("hr.leaves.days"),
      align: "end",
      cell: (row) => row.days,
    },
    {
      key: "status",
      header: t("common.status"),
      align: "center",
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
          {row.status === "SUBMITTED" || row.status === "DRAFT" ? (
            <>
              <IconButton
                ariaLabel={t("hr.leaves.approve")}
                icon={<Check className="size-4" />}
                onClick={() => decide.mutate({ id: row.id, approve: true })}
              />
              <IconButton
                ariaLabel={t("hr.leaves.reject")}
                variant="danger"
                icon={<X className="size-4" />}
                onClick={() => {
                  setRejecting(row);
                  setRejectReason("");
                }}
              />
            </>
          ) : null}
          {row.status === "APPROVED" || row.status === "SUBMITTED" ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-caption"
              onClick={() => setCancelling(row)}
            >
              {t("hr.leaves.cancel")}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.leaves.title")}
        subtitle={t("hr.leaves.subtitle")}
        actions={
          <Button
            onClick={() => {
              resetForm();
              setOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t("hr.leaves.new")}
          </Button>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "requests", label: t("hr.leaves.tab_requests") },
          { value: "balances", label: t("hr.leaves.tab_balances") },
          { value: "types", label: t("hr.leaves.tab_types") },
        ]}
      />

      {tab === "requests" ? (
        <ListPage
          columns={columns}
          rows={requests}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error instanceof Error ? error : null}
          onRetry={() => void refetch()}
          filters={{
            definitions: [
              {
                key: "status",
                label: t("common.status"),
                type: "select",
                options: (["SUBMITTED", "APPROVED", "REJECTED", "DRAFT", "CANCELLED"] as const).map(
                  (s) => ({ value: s, label: statusLabel(t, s) }),
                ),
              },
            ],
            values: { status: status || undefined },
            onValueChange: (v) => setStatus((v.status as LeaveStatus) ?? ""),
          }}
          empty={{
            title: t("hr.leaves.empty"),
            icon: <CalendarDays className="size-5" />,
            action: (
              <Button
                size="sm"
                onClick={() => {
                  resetForm();
                  setOpen(true);
                }}
              >
                <Plus className="size-4" />
                {t("hr.leaves.new")}
              </Button>
            ),
          }}
        />
      ) : null}

      {tab === "balances" ? <LeaveBalancesTab /> : null}
      {tab === "types" ? <LeaveTypesTab /> : null}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.leaves.new")}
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
                loading={save.isPending}
                disabled={!form.employee_id || !form.leave_type_id || computedDays <= 0}
                onClick={() => {
                  save.mutate(
                    {
                      employee_id: form.employee_id,
                      leave_type_id: form.leave_type_id,
                      start_date: form.start_date,
                      end_date: form.end_date,
                      days: computedDays,
                      reason: form.reason.trim() || null,
                      submit: true,
                    },
                    { onSuccess: () => setOpen(false) },
                  );
                }}
              >
                {t("hr.leaves.submit")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.leaves.title")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.attendance.employee")} required>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.employee_id}
                onChange={(e) => setForm({ ...form, employee_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name_ar} {e.employee_code ? `(${e.employee_code})` : ""}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.leaves.type")} required>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.leave_type_id}
                onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {types
                  .filter((ty) => ty.is_active)
                  .map((ty) => (
                    <option key={ty.id} value={ty.id}>
                      {ty.name_ar}
                      {ty.is_paid ? "" : " (غير مدفوعة)"}
                    </option>
                  ))}
              </select>
            </FormField>
            <FormField label={t("hr.leaves.start")} required>
              <Input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.leaves.end")} required>
              <Input
                type="date"
                value={form.end_date}
                onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.leaves.days")} hint={t("hr.leaves.days_auto")}>
              <div className="flex h-10 items-center gap-2">
                <QuantityInput
                  value={computedDays}
                  onValueChange={() => undefined}
                  decimals={0}
                  min={0}
                  className="w-24"
                />
                <StatusBadge tone="info">{computedDays}</StatusBadge>
              </div>
            </FormField>
            {selectedType && !selectedType.is_paid ? (
              <FormField label={t("hr.leaves.balance_hint")}>
                <StatusBadge tone="warning">
                  {t("common.notes")}: {selectedType.name_ar}
                </StatusBadge>
              </FormField>
            ) : null}
            <FormField label={t("hr.leaves.reason")} span={2}>
              <Textarea
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={2}
              />
            </FormField>
          </FormGrid>
        </FormSection>
      </Modal>

      <Modal
        open={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title={t("hr.leaves.reject")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setRejecting(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={decide.isPending}
                disabled={!rejectReason.trim()}
                onClick={() => {
                  if (rejecting) {
                    decide.mutate(
                      { id: rejecting.id, approve: false, reason: rejectReason.trim() },
                      { onSuccess: () => setRejecting(null) },
                    );
                  }
                }}
              >
                {t("hr.leaves.reject")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.leaves.reject_reason")} required>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            rows={3}
            autoFocus
          />
        </FormField>
      </Modal>

      <Modal
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        title={t("hr.leaves.cancel")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setCancelling(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                loading={cancel.isPending}
                onClick={() => {
                  if (cancelling) {
                    cancel.mutate({ id: cancelling.id }, { onSuccess: () => setCancelling(null) });
                  }
                }}
              >
                {t("common.confirm")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("hr.leaves.cancel_confirm")}</p>
        <p className="mt-2 font-medium">
          {cancelling?.employee_name} — {cancelling?.leave_type_name} ({cancelling?.days})
        </p>
      </Modal>
    </div>
  );
}
