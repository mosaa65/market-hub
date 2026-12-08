import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { useHrDepartments, useHrDepartmentMutations } from "@/hooks/use-hr";
import type { HrDepartment } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/departments")({
  head: () => ({ meta: [{ title: "الإدارات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <DepartmentsPage />
    </ModuleGuard>
  ),
});

interface FormState {
  id?: string;
  name_ar: string;
  name_en: string;
  code: string;
  parent_id: string;
  is_active: boolean;
  sort_order: string;
  notes: string;
}

const EMPTY: FormState = {
  name_ar: "",
  name_en: "",
  code: "",
  parent_id: "",
  is_active: true,
  sort_order: "100",
  notes: "",
};

function DepartmentsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrDepartments();
  const { save, remove } = useHrDepartmentMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<HrDepartment | null>(null);

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.name_ar, r.name_en, r.code]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [rows, query]);

  function openNew() {
    setForm(EMPTY);
    setOpen(true);
  }

  function openEdit(row: HrDepartment) {
    setForm({
      id: row.id,
      name_ar: row.name_ar,
      name_en: row.name_en ?? "",
      code: row.code ?? "",
      parent_id: row.parent_id ?? "",
      is_active: row.is_active,
      sort_order: String(row.sort_order),
      notes: row.notes ?? "",
    });
    setOpen(true);
  }

  async function submit() {
    if (!form.name_ar.trim()) return;
    await save.mutateAsync({
      id: form.id,
      name_ar: form.name_ar.trim(),
      name_en: form.name_en.trim() || null,
      code: form.code.trim() || null,
      parent_id: form.parent_id || null,
      is_active: form.is_active,
      sort_order: Number(form.sort_order) || 100,
      notes: form.notes.trim() || null,
    });
    setOpen(false);
  }

  const columns: DataTableColumn<HrDepartment>[] = [
    {
      key: "name_ar",
      header: t("hr.departments.name_ar"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <Building2 className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{row.name_ar}</p>
            {row.name_en ? (
              <p className="truncate text-caption text-muted-foreground">{row.name_en}</p>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "code",
      header: t("hr.departments.code"),
      hideBelow: "md",
      cell: (row) => row.code ?? t("hr.common.none"),
    },
    {
      key: "parent_id",
      header: t("hr.departments.parent"),
      hideBelow: "lg",
      cell: (row) =>
        row.parent_id ? (byId.get(row.parent_id)?.name_ar ?? "—") : t("hr.departments.no_parent"),
    },
    {
      key: "cost_center",
      header: t("hr.departments.cost_center"),
      hideBelow: "lg",
      cell: (row) => row.cost_center_name ?? t("hr.common.none"),
    },
    {
      key: "is_active",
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
            icon={<Trash2 className="size-4" />}
            variant="danger"
            onClick={() => setConfirmDelete(row)}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.departments.title")}
        subtitle={t("hr.departments.subtitle")}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t("hr.departments.new")}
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
        search={{
          value: query,
          onValueChange: setQuery,
          placeholder: t("hr.departments.search"),
        }}
        empty={{
          title: t("hr.departments.empty"),
          description: t("hr.departments.empty_hint"),
          icon: <Building2 className="size-5" />,
          action: (
            <Button onClick={openNew} size="sm">
              <Plus className="size-4" />
              {t("hr.departments.new")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.departments.edit") : t("hr.departments.new")}
        size="lg"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button onClick={() => void submit()} loading={save.isPending}>
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.departments.title")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.departments.name_ar")} required>
              <Input
                value={form.name_ar}
                onChange={(e) => setForm({ ...form, name_ar: e.target.value })}
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.departments.name_en")}>
              <Input
                value={form.name_en}
                onChange={(e) => setForm({ ...form, name_en: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.departments.code")}>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.departments.sort_order")}>
              <QuantityInput
                value={form.sort_order === "" ? null : Number(form.sort_order)}
                onValueChange={(v) => setForm({ ...form, sort_order: v == null ? "" : String(v) })}
                decimals={0}
                min={0}
              />
            </FormField>
            <FormField label={t("hr.departments.parent")} span={2}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.parent_id}
                onChange={(e) => setForm({ ...form, parent_id: e.target.value })}
              >
                <option value="">{t("hr.departments.no_parent")}</option>
                {rows
                  .filter((r) => r.id !== form.id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name_ar}
                    </option>
                  ))}
              </select>
            </FormField>
            <FormField label={t("hr.departments.notes")} span={2}>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={3}
              />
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
        <p className="text-sm text-muted-foreground">{t("hr.departments.delete_confirm")}</p>
        <p className="mt-2 font-medium">{confirmDelete?.name_ar}</p>
      </Modal>
    </div>
  );
}
