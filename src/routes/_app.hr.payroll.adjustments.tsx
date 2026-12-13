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
import { FormActions } from "@/components/ui/form-layout";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { useHrPayrollAdjustmentMutations, useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
import { EmployeeAdjustmentModal } from "@/components/hr/employee-adjustment-modal";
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
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const { data: rows = [], isLoading, error, refetch } = useHrPayrollAdjustments();
  const { remove } = useHrPayrollAdjustmentMutations();

  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<HrPayrollAdjustment | null>(null);

  const columns: DataTableColumn<HrPayrollAdjustment>[] = [
    {
      key: "employee",
      header: t("hr.payroll.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">{row.reason}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: isRtl ? "النوع" : "Type",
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
          {row.component_type === "DEDUCTION"
            ? isRtl
              ? "خصم"
              : "Deduction"
            : isRtl
              ? "مكافأة"
              : "Bonus"}
        </StatusBadge>
      ),
    },
    {
      key: "amount",
      header: t("hr.payroll.amount"),
      align: "end",
      cell: (row) => (
        <span className="font-mono font-bold tabular-nums">
          <Ltr>{money(Math.abs(row.amount))}</Ltr>
        </span>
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
        subtitle={
          isRtl
            ? "سجل المكافآت والخصومات الفردية للموظفين"
            : "Individual employee bonuses and deductions"
        }
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {isRtl ? "مكافأة / خصم" : "Bonus / Deduction"}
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
              {isRtl ? "مكافأة / خصم" : "Bonus / Deduction"}
            </Button>
          ),
        }}
      />

      <EmployeeAdjustmentModal open={open} onClose={() => setOpen(false)} />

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
