import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { QuantityInput } from "@/components/ui/quantity-input";
import { useHrLeaveTypeMutations, useHrLeaveTypes } from "@/hooks/use-hr-leave";
import type { HrLeaveType, LeaveAccrualMethod } from "@/lib/hr/types";

function methodLabel(t: (k: string) => string, m: LeaveAccrualMethod) {
  if (m === "MONTHLY") return t("hr.leave_types.method_monthly");
  if (m === "ANNUAL") return t("hr.leave_types.method_annual");
  return t("hr.leave_types.method_none");
}

export function LeaveTypesTab() {
  const { t } = useI18n();
  const { data: rows = [], isLoading } = useHrLeaveTypes();
  const { save, remove } = useHrLeaveTypeMutations();
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<HrLeaveType | null>(null);
  const [form, setForm] = useState({
    id: undefined as string | undefined,
    code: "",
    name_ar: "",
    name_en: "",
    is_paid: true,
    accrual_method: "ANNUAL" as LeaveAccrualMethod,
    accrual_days: "0",
    max_carry_forward: "0",
    requires_attachment: false,
    is_active: true,
    notes: "",
  });

  function openNew() {
    setForm({
      id: undefined,
      code: "",
      name_ar: "",
      name_en: "",
      is_paid: true,
      accrual_method: "ANNUAL",
      accrual_days: "0",
      max_carry_forward: "0",
      requires_attachment: false,
      is_active: true,
      notes: "",
    });
    setOpen(true);
  }

  function openEdit(row: HrLeaveType) {
    setForm({
      id: row.id,
      code: row.code,
      name_ar: row.name_ar,
      name_en: row.name_en ?? "",
      is_paid: row.is_paid,
      accrual_method: row.accrual_method,
      accrual_days: String(row.accrual_days),
      max_carry_forward: String(row.max_carry_forward),
      requires_attachment: row.requires_attachment,
      is_active: row.is_active,
      notes: row.notes ?? "",
    });
    setOpen(true);
  }

  const columns: DataTableColumn<HrLeaveType>[] = [
    {
      key: "name",
      header: t("hr.leave_types.name"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.name_ar}</p>
          <p className="text-caption text-muted-foreground">{row.code}</p>
        </div>
      ),
    },
    {
      key: "paid",
      header: t("hr.leave_types.paid"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={row.is_paid ? "success" : "neutral"}>
          {row.is_paid ? t("common.yes") : t("common.no")}
        </StatusBadge>
      ),
    },
    {
      key: "method",
      header: t("hr.leave_types.accrual_method"),
      hideBelow: "md",
      cell: (row) => methodLabel(t, row.accrual_method),
    },
    {
      key: "accrual",
      header: t("hr.leave_types.accrual_days"),
      align: "end",
      hideBelow: "md",
      cell: (row) => row.accrual_days,
    },
    {
      key: "carry",
      header: t("hr.leave_types.carry"),
      align: "end",
      hideBelow: "lg",
      cell: (row) => row.max_carry_forward,
    },
    {
      key: "active",
      header: t("common.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? t("hr.common.active") : t("hr.common.inactive")}
        </StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton
            ariaLabel={t("common.edit")}
            icon={<Pencil className="size-4" />}
            onClick={() => openEdit(row)}
          />
          <IconButton
            ariaLabel={t("common.delete")}
            variant="danger"
            icon={<Trash2 className="size-4" />}
            onClick={() => setConfirmDelete(row)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={openNew}>
          <Plus className="size-4" />
          {t("hr.leave_types.new")}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title={t("hr.leave_types.title")} icon={<Plus className="size-5" />} />
      ) : (
        <div className="panel-elevated -mx-1 sm:mx-0">
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} minWidth={620} />
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.leave_types.edit") : t("hr.leave_types.new")}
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
                onClick={() => {
                  if (!form.code.trim() || !form.name_ar.trim()) return;
                  save.mutate(
                    {
                      id: form.id,
                      code: form.code.trim(),
                      name_ar: form.name_ar.trim(),
                      name_en: form.name_en.trim() || null,
                      is_paid: form.is_paid,
                      accrual_method: form.accrual_method,
                      accrual_days: Number(form.accrual_days) || 0,
                      max_carry_forward: Number(form.max_carry_forward) || 0,
                      requires_attachment: form.requires_attachment,
                      is_active: form.is_active,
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
        <FormSection title={t("hr.leave_types.title")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.leave_types.code")} required>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                dir="ltr"
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.leave_types.name")} required>
              <Input
                value={form.name_ar}
                onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
              />
            </FormField>
            <FormField label={t("hr.employees.name_en")}>
              <Input
                value={form.name_en}
                onChange={(e) => setForm({ ...form, name_en: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.leave_types.accrual_method")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.accrual_method}
                onChange={(e) =>
                  setForm({ ...form, accrual_method: e.target.value as LeaveAccrualMethod })
                }
              >
                <option value="ANNUAL">{t("hr.leave_types.method_annual")}</option>
                <option value="MONTHLY">{t("hr.leave_types.method_monthly")}</option>
                <option value="NONE">{t("hr.leave_types.method_none")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.leave_types.accrual_days")}>
              <QuantityInput
                value={form.accrual_days === "" ? null : Number(form.accrual_days)}
                onValueChange={(v) =>
                  setForm({ ...form, accrual_days: v == null ? "" : String(v) })
                }
                decimals={2}
                min={0}
                max={366}
              />
            </FormField>
            <FormField label={t("hr.leave_types.carry")}>
              <QuantityInput
                value={form.max_carry_forward === "" ? null : Number(form.max_carry_forward)}
                onValueChange={(v) =>
                  setForm({ ...form, max_carry_forward: v == null ? "" : String(v) })
                }
                decimals={2}
                min={0}
                max={366}
              />
            </FormField>
            <FormField label={t("hr.leave_types.paid")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.is_paid}
                  onCheckedChange={(v) => setForm({ ...form, is_paid: v })}
                />
              </div>
            </FormField>
            <FormField label={t("hr.leave_types.attachment")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.requires_attachment}
                  onCheckedChange={(v) => setForm({ ...form, requires_attachment: v })}
                />
              </div>
            </FormField>
            <FormField label={t("common.status")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.is_active}
                  onCheckedChange={(v) => setForm({ ...form, is_active: v })}
                />
                <span className="text-sm">
                  {form.is_active ? t("hr.common.active") : t("hr.common.inactive")}
                </span>
              </div>
            </FormField>
            <FormField label={t("hr.employees.notes")} span={3}>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
                  if (confirmDelete)
                    remove.mutate(confirmDelete.id, { onSuccess: () => setConfirmDelete(null) });
                }}
              >
                {t("common.delete")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("common.confirm_delete")}</p>
        <p className="mt-2 font-medium">{confirmDelete?.name_ar}</p>
      </Modal>
    </div>
  );
}
