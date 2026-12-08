import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { QuantityInput } from "@/components/ui/quantity-input";
import { useHrHolidayMutations, useHrHolidays } from "@/hooks/use-hr-attendance";
import { useQuery } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import { formatFormalDate } from "@/lib/format-preferences";
import type { HrHoliday } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/holidays")({
  head: () => ({ meta: [{ title: "العطلات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <HolidaysPage />
    </ModuleGuard>
  ),
});

function HolidayFormModal({
  open,
  onClose,
  holiday,
}: {
  open: boolean;
  onClose: () => void;
  holiday?: HrHoliday | null;
}) {
  const { t } = useI18n();
  const { save } = useHrHolidayMutations();
  const { data: warehousesData } = useQuery({
    queryKey: ["hr", "warehouses-lookup"],
    queryFn: () => nestApi.catalog.getWarehouses(),
    staleTime: 5 * 60_000,
  });
  const warehouses = (warehousesData?.warehouses ?? []) as Array<{
    id: string;
    name: string;
    name_ar: string | null;
  }>;
  const [form, setForm] = useState({
    id: holiday?.id,
    holiday_date: holiday?.holiday_date ?? new Date().toISOString().slice(0, 10),
    name_ar: holiday?.name_ar ?? "",
    name_en: holiday?.name_en ?? "",
    branch_id: holiday?.branch_id ?? "",
    is_paid: holiday?.is_paid ?? true,
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={holiday ? t("hr.holidays.edit") : t("hr.holidays.new")}
      size="md"
      footer={
        <FormActions
          cancel={
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          }
          submit={
            <Button
              loading={save.isPending}
              onClick={() => {
                if (!form.name_ar.trim()) return;
                save.mutate(
                  {
                    id: form.id,
                    holiday_date: form.holiday_date,
                    name_ar: form.name_ar.trim(),
                    name_en: form.name_en.trim() || null,
                    branch_id: form.branch_id || null,
                    is_paid: form.is_paid,
                  },
                  { onSuccess: onClose },
                );
              }}
            >
              {t("common.save")}
            </Button>
          }
        />
      }
    >
      <FormSection title={t("hr.holidays.title")}>
        <FormGrid cols={2}>
          <FormField label={t("hr.holidays.date")} required>
            <Input
              type="date"
              value={form.holiday_date}
              onChange={(e) => setForm({ ...form, holiday_date: e.target.value })}
              dir="ltr"
            />
          </FormField>
          <FormField label={t("hr.holidays.name")} required>
            <Input
              value={form.name_ar}
              onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
              autoFocus
            />
          </FormField>
          <FormField label={t("hr.holidays.branch")}>
            <select
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
              value={form.branch_id}
              onChange={(e) => setForm({ ...form, branch_id: e.target.value })}
            >
              <option value="">{t("hr.holidays.all_branches")}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name_ar ?? w.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t("hr.holidays.is_paid")}>
            <div className="flex h-10 items-center gap-2">
              <Switch
                checked={form.is_paid}
                onCheckedChange={(v) => setForm({ ...form, is_paid: v })}
              />
            </div>
          </FormField>
        </FormGrid>
      </FormSection>
    </Modal>
  );
}

function HolidaysPage() {
  const { t } = useI18n();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: rows = [], isLoading, error, refetch } = useHrHolidays(year);
  const { remove } = useHrHolidayMutations();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HrHoliday | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<HrHoliday | null>(null);

  const columns: DataTableColumn<HrHoliday>[] = [
    {
      key: "date",
      header: t("hr.holidays.date"),
      sortable: true,
      cell: (row) => (
        <span className="flex items-center gap-2">
          <CalendarDays className="size-4 text-primary" />
          {formatFormalDate(row.holiday_date)}
        </span>
      ),
    },
    { key: "name", header: t("hr.holidays.name"), cell: (row) => row.name_ar },
    {
      key: "branch",
      header: t("hr.holidays.branch"),
      hideBelow: "md",
      cell: (row) => row.branch_name ?? t("hr.holidays.all_branches"),
    },
    {
      key: "paid",
      header: t("hr.holidays.is_paid"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={row.is_paid ? "success" : "neutral"}>
          {row.is_paid ? t("common.yes") : t("common.no")}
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
            onClick={() => {
              setEditing(row);
              setOpen(true);
            }}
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
    <div className="space-y-6">
      <PageHeader
        title={t("hr.holidays.title")}
        subtitle={t("hr.holidays.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <QuantityInput
              value={year}
              onValueChange={(v) => setYear(v ?? new Date().getFullYear())}
              decimals={0}
              min={2000}
              max={2100}
              className="w-24"
            />
            <Button
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t("hr.holidays.new")}
            </Button>
          </div>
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
          title: t("hr.holidays.empty"),
          icon: <CalendarDays className="size-5" />,
          action: (
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t("hr.holidays.new")}
            </Button>
          ),
        }}
      />

      {open ? (
        <HolidayFormModal open={open} onClose={() => setOpen(false)} holiday={editing} />
      ) : null}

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
