import { useState } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { QuantityInput } from "@/components/ui/quantity-input";
import {
  useHrLeaveBalanceMutations,
  useHrLeaveBalances,
  useHrLeaveTypes,
} from "@/hooks/use-hr-leave";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { HrLeaveBalance } from "@/lib/hr/types";

/**
 * الرصيد مشتق على الخادم من الاستحقاق + دفتر الحركات، فلا يمكن أن يتباين
 * مع الحركات المعتمدة. هذه اللوحة للقراءة وضبط الاستحقاق فقط.
 */
export function LeaveBalancesTab() {
  const { t } = useI18n();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: rows = [], isLoading, error, refetch } = useHrLeaveBalances({ year });
  const { data: types = [] } = useHrLeaveTypes();
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const employees = employeesData?.employees ?? [];
  const { save, accrue } = useHrLeaveBalanceMutations();

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    employee_id: "",
    leave_type_id: "",
    entitled_days: "0",
    carried_forward: "0",
    notes: "",
  });
  const [period, setPeriod] = useState(
    `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`,
  );

  const columns: DataTableColumn<HrLeaveBalance>[] = [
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
    { key: "type", header: t("hr.leaves.type"), cell: (row) => row.leave_type_name },
    {
      key: "entitled",
      header: t("hr.balances.entitled"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.entitled_days,
    },
    {
      key: "carried",
      header: t("hr.balances.carried"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => row.carried_forward,
    },
    {
      key: "accrued",
      header: t("hr.balances.accrued"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.accrued_days,
    },
    {
      key: "used",
      header: t("hr.balances.used"),
      align: "end",
      cell: (row) => row.used_days,
    },
    {
      key: "balance",
      header: t("hr.balances.balance"),
      align: "end",
      cell: (row) => (
        <StatusBadge tone={row.balance_days > 0 ? "success" : "danger"}>
          {row.balance_days.toFixed(2)}
        </StatusBadge>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <QuantityInput
          value={year}
          onValueChange={(v) => setYear(v ?? new Date().getFullYear())}
          decimals={0}
          min={2000}
          max={2100}
          className="w-24"
        />
        <div className="flex items-center gap-2">
          <Input
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="YYYY-MM"
            dir="ltr"
            className="w-32"
          />
          <Button
            variant="outline"
            loading={accrue.isPending}
            disabled={!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)}
            onClick={() => accrue.mutate({ period })}
          >
            <CalendarClock className="size-4" />
            {t("hr.balances.run_accrual")}
          </Button>
        </div>
        <Button className="ms-auto" onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          {t("hr.balances.set_entitlement")}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : error ? (
        <EmptyState
          title={t("common.error")}
          description={error instanceof Error ? error.message : undefined}
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              {t("common.retry")}
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState title={t("hr.balances.empty")} icon={<CalendarClock className="size-5" />} />
      ) : (
        <div className="panel-elevated -mx-1 sm:mx-0">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => `${r.employee_id}-${r.leave_type_id}`}
            minWidth={640}
          />
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.balances.set_entitlement")}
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
                disabled={!form.employee_id || !form.leave_type_id}
                onClick={() => {
                  save.mutate(
                    {
                      employee_id: form.employee_id,
                      leave_type_id: form.leave_type_id,
                      year,
                      entitled_days: Number(form.entitled_days) || 0,
                      carried_forward: Number(form.carried_forward) || 0,
                      notes: form.notes.trim() || null,
                    },
                    { onSuccess: () => setOpen(false) },
                  );
                }}
              >
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.balances.title")}>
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
            <FormField label={t("hr.leaves.type")} required>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.leave_type_id}
                onChange={(e) => setForm({ ...form, leave_type_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {types.map((ty) => (
                  <option key={ty.id} value={ty.id}>
                    {ty.name_ar}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.balances.year")}>
              <Input value={year} readOnly dir="ltr" />
            </FormField>
            <FormField label={t("hr.balances.entitled")}>
              <QuantityInput
                value={form.entitled_days === "" ? null : Number(form.entitled_days)}
                onValueChange={(v) =>
                  setForm({ ...form, entitled_days: v == null ? "" : String(v) })
                }
                decimals={2}
                min={0}
                max={366}
              />
            </FormField>
            <FormField label={t("hr.balances.carried")}>
              <QuantityInput
                value={form.carried_forward === "" ? null : Number(form.carried_forward)}
                onValueChange={(v) =>
                  setForm({ ...form, carried_forward: v == null ? "" : String(v) })
                }
                decimals={2}
                min={0}
                max={366}
              />
            </FormField>
            <FormField label={t("hr.employees.notes")} span={2}>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
              />
            </FormField>
          </FormGrid>
        </FormSection>
      </Modal>
    </div>
  );
}
