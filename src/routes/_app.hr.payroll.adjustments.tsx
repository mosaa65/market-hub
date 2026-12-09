import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { AmountInput } from "@/components/ui/amount-input";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useHrPayrollAdjustmentMutations, useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
import { useHrEmployees, useHrSalaryComponents } from "@/hooks/use-hr-employees";
import type { HrPayrollAdjustment } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/adjustments")({
  head: () => ({ meta: [{ title: "تعديلات الرواتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <AdjustmentsPage />
    </ModuleGuard>
  ),
});

const TONE = {
  PENDING: "warning",
  APPLIED: "success",
  CANCELLED: "neutral",
} as const;

function statusLabel(t: (k: string) => string, s: string) {
  if (s === "PENDING") return t("hr.payroll.adjustment_pending");
  if (s === "APPLIED") return t("hr.payroll.adjustment_applied");
  return t("hr.leaves.status_cancelled");
}

function AdjustmentsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrPayrollAdjustments();
  const { save, remove } = useHrPayrollAdjustmentMutations();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const { data: components = [] } = useHrSalaryComponents();
  const employees = employeesData?.employees ?? [];

  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<HrPayrollAdjustment | null>(null);
  const [form, setForm] = useState({
    employee_id: "",
    component_id: "",
    amount: "" as string,
    reason: "",
  });

  const selectedComponent = components.find((c) => c.id === form.component_id);

  const columns: DataTableColumn<HrPayrollAdjustment>[] = [
    {
      key: "employee",
      header: t("hr.payroll.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">{row.component_name}</p>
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
      key: "amount",
      header: t("hr.payroll.amount"),
      align: "end",
      cell: (row) => (
        <span className="font-medium tabular-nums">{formatSystemNumber(Math.abs(row.amount))}</span>
      ),
    },
    {
      key: "reason",
      header: t("hr.payroll.adjustment_reason"),
      hideBelow: "lg",
      cell: (row) => <span className="text-caption">{row.reason}</span>,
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
      cell: (row) =>
        row.status === "PENDING" ? (
          <IconButton
            ariaLabel={t("common.delete")}
            variant="danger"
            icon={<Trash2 className="size-4" />}
            onClick={() => setConfirmDelete(row)}
          />
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.payroll.adjustments")}
        subtitle={t("hr.payroll.phase6_note")}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("hr.payroll.adjustment_new")}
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
          title: t("hr.payroll.empty_adjustments"),
          icon: <SlidersHorizontal className="size-5" />,
          action: (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              {t("hr.payroll.adjustment_new")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.payroll.adjustment_new")}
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
                disabled={
                  !form.employee_id || !form.component_id || !form.amount || !form.reason.trim()
                }
                onClick={() => {
                  if (!selectedComponent) return;
                  const magnitude = Math.abs(Number(form.amount));
                  save.mutate(
                    {
                      employee_id: form.employee_id,
                      component_id: form.component_id,
                      amount: selectedComponent.type === "DEDUCTION" ? -magnitude : magnitude,
                      reason: form.reason.trim(),
                    },
                    {
                      onSuccess: () => {
                        setOpen(false);
                        setForm({ employee_id: "", component_id: "", amount: "", reason: "" });
                      },
                    },
                  );
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.payroll.adjustments")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.payroll.employee")} required span={2}>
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
            <FormField label={t("hr.payroll.component")} required>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.component_id}
                onChange={(e) => setForm({ ...form, component_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {components
                  .filter((c) => c.is_active && c.type !== "EMPLOYER_CONTRIBUTION")
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name_ar} ({c.code})
                    </option>
                  ))}
              </select>
            </FormField>
            <FormField label={t("hr.payroll.amount")} required>
              <AmountInput
                value={form.amount === "" ? null : Number(form.amount)}
                onValueChange={(v) => setForm({ ...form, amount: v == null ? "" : String(v) })}
                showInWords={false}
              />
            </FormField>
            <FormField label={t("hr.payroll.adjustment_reason")} required span={2}>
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
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={t("common.confirm_delete")}
        size="sm"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button
                variant="destructive"
                loading={remove.isPending}
                onClick={() => {
                  if (confirmDelete) {
                    remove.mutate(confirmDelete.id, { onSuccess: () => setConfirmDelete(null) });
                  }
                }}
              >
                {t("common.delete")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("common.confirm_delete")}</p>
        <p className="mt-2 font-medium">{confirmDelete?.reason}</p>
      </Modal>
    </div>
  );
}
