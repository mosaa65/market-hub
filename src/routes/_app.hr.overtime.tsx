import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Plus, Timer, X } from "lucide-react";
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
import { QuantityInput } from "@/components/ui/quantity-input";
import { useHrOvertime, useHrOvertimeMutations } from "@/hooks/use-hr-attendance";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { formatFormalDate } from "@/lib/format-preferences";
import type { HrOvertimeRequest, OvertimeStatus } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/overtime")({
  head: () => ({ meta: [{ title: "الوقت الإضافي — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <OvertimePage />
    </ModuleGuard>
  ),
});

const TONE = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  APPROVED: "success",
  REJECTED: "danger",
} as const;

function statusLabel(t: (k: string) => string, s: OvertimeStatus) {
  return t(`hr.overtime.status_${s.toLowerCase()}`);
}

function OvertimePage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrOvertime();
  const { save, decide } = useHrOvertimeMutations();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const employees = employeesData?.employees ?? [];

  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState<HrOvertimeRequest | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [form, setForm] = useState({
    employee_id: "",
    work_date: new Date().toISOString().slice(0, 10),
    hours: "2",
    multiplier: "1.5",
    reason: "",
  });

  const columns: DataTableColumn<HrOvertimeRequest>[] = [
    {
      key: "employee",
      header: t("hr.attendance.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">{row.employee_code}</p>
        </div>
      ),
    },
    {
      key: "date",
      header: t("hr.attendance.date"),
      cell: (row) => formatFormalDate(row.work_date),
    },
    {
      key: "hours",
      header: t("hr.overtime.hours"),
      align: "end",
      cell: (row) => (row.minutes / 60).toFixed(2),
    },
    {
      key: "multiplier",
      header: t("hr.overtime.multiplier"),
      align: "end",
      hideBelow: "md",
      cell: (row) => `×${row.multiplier}`,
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
                ariaLabel={t("hr.overtime.approve")}
                icon={<Check className="size-4" />}
                onClick={() => decide.mutate({ id: row.id, approve: true })}
              />
              <IconButton
                ariaLabel={t("hr.overtime.reject")}
                variant="danger"
                icon={<X className="size-4" />}
                onClick={() => {
                  setRejecting(row);
                  setRejectReason("");
                }}
              />
            </>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.overtime.title")}
        subtitle={t("hr.overtime.subtitle")}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("hr.overtime.new")}
          </Button>
        }
      />

      <ListPage
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error instanceof Error ? error : null}
        onRetry={() => void refetch()}
        empty={{
          title: t("hr.overtime.empty"),
          icon: <Timer className="size-5" />,
          action: (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              {t("hr.overtime.new")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.overtime.new")}
        size="md"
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
                disabled={!form.employee_id}
                onClick={() => {
                  save.mutate(
                    {
                      employee_id: form.employee_id,
                      work_date: form.work_date,
                      minutes: Math.round((Number(form.hours) || 0) * 60),
                      multiplier: Number(form.multiplier) || 1.5,
                      reason: form.reason.trim() || null,
                      submit: true,
                    },
                    { onSuccess: () => setOpen(false) },
                  );
                }}
              >
                {t("hr.overtime.submit")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.overtime.title")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.attendance.employee")} required span={2}>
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
            <FormField label={t("hr.attendance.date")} required>
              <Input
                type="date"
                value={form.work_date}
                onChange={(e) => setForm({ ...form, work_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.overtime.hours")} required>
              <QuantityInput
                value={form.hours === "" ? null : Number(form.hours)}
                onValueChange={(v) => setForm({ ...form, hours: v == null ? "" : String(v) })}
                decimals={2}
                min={0}
                max={24}
              />
            </FormField>
            <FormField label={t("hr.overtime.multiplier")}>
              <QuantityInput
                value={form.multiplier === "" ? null : Number(form.multiplier)}
                onValueChange={(v) => setForm({ ...form, multiplier: v == null ? "" : String(v) })}
                decimals={2}
                min={1}
                max={5}
              />
            </FormField>
            <FormField label={t("hr.overtime.reason")} span={2}>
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
        title={t("hr.overtime.reject")}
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
                {t("hr.overtime.reject")}
              </Button>
            }
          />
        }
      >
        <FormField label={t("hr.overtime.reject_reason")} required>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            rows={3}
            autoFocus
          />
        </FormField>
      </Modal>
    </div>
  );
}
