import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { BriefcaseBusiness, Pencil, Plus, Trash2 } from "lucide-react";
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
import { QuantityInput } from "@/components/ui/quantity-input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { AmountInput } from "@/components/ui/amount-input";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useHrDepartments, useHrPositions, useHrPositionMutations } from "@/hooks/use-hr";
import type { HrPosition } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/positions")({
  head: () => ({ meta: [{ title: "الوظائف والدرجات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <PositionsPage />
    </ModuleGuard>
  ),
});

interface FormState {
  id?: string;
  title_ar: string;
  title_en: string;
  code: string;
  department_id: string;
  grade: string;
  default_basic_salary: string;
  is_active: boolean;
  sort_order: string;
  notes: string;
}

const EMPTY: FormState = {
  title_ar: "",
  title_en: "",
  code: "",
  department_id: "",
  grade: "",
  default_basic_salary: "",
  is_active: true,
  sort_order: "100",
  notes: "",
};

function PositionsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrPositions();
  const { data: departments = [] } = useHrDepartments();
  const { save, remove } = useHrPositionMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<HrPosition | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.title_ar, r.title_en, r.code, r.department_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [rows, query]);

  function openNew() {
    setForm(EMPTY);
    setOpen(true);
  }

  function openEdit(row: HrPosition) {
    setForm({
      id: row.id,
      title_ar: row.title_ar,
      title_en: row.title_en ?? "",
      code: row.code ?? "",
      department_id: row.department_id ?? "",
      grade: row.grade ?? "",
      default_basic_salary:
        row.default_basic_salary != null ? String(row.default_basic_salary) : "",
      is_active: row.is_active,
      sort_order: String(row.sort_order),
      notes: row.notes ?? "",
    });
    setOpen(true);
  }

  async function submit() {
    if (!form.title_ar.trim()) return;
    const salary = form.default_basic_salary.trim();
    await save.mutateAsync({
      id: form.id,
      title_ar: form.title_ar.trim(),
      title_en: form.title_en.trim() || null,
      code: form.code.trim() || null,
      department_id: form.department_id || null,
      grade: form.grade.trim() || null,
      default_basic_salary: salary === "" ? null : Number(salary),
      is_active: form.is_active,
      sort_order: Number(form.sort_order) || 100,
      notes: form.notes.trim() || null,
    });
    setOpen(false);
  }

  const columns: DataTableColumn<HrPosition>[] = [
    {
      key: "title_ar",
      header: t("hr.positions.title_ar"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <BriefcaseBusiness className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{row.title_ar}</p>
            {row.title_en ? (
              <p className="truncate text-caption text-muted-foreground">{row.title_en}</p>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: "department",
      header: t("hr.positions.department"),
      hideBelow: "md",
      cell: (row) => row.department_name ?? t("hr.common.none"),
    },
    {
      key: "grade",
      header: t("hr.positions.grade"),
      hideBelow: "lg",
      cell: (row) => row.grade ?? t("hr.common.none"),
    },
    {
      key: "default_basic_salary",
      header: t("hr.positions.default_salary"),
      align: "end",
      hideBelow: "md",
      cell: (row) =>
        row.default_basic_salary != null
          ? formatSystemNumber(row.default_basic_salary)
          : t("hr.common.none"),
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
        title={t("hr.positions.title")}
        subtitle={t("hr.positions.subtitle")}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t("hr.positions.new")}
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
        search={{ value: query, onValueChange: setQuery, placeholder: t("hr.positions.search") }}
        empty={{
          title: t("hr.positions.empty"),
          description: t("hr.positions.empty_hint"),
          icon: <BriefcaseBusiness className="size-5" />,
          action: (
            <Button onClick={openNew} size="sm">
              <Plus className="size-4" />
              {t("hr.positions.new")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.positions.edit") : t("hr.positions.new")}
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
        <FormSection title={t("hr.positions.title")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.positions.title_ar")} required>
              <Input
                value={form.title_ar}
                onChange={(e) => setForm({ ...form, title_ar: e.target.value })}
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.positions.title_en")}>
              <Input
                value={form.title_en}
                onChange={(e) => setForm({ ...form, title_en: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.positions.code")}>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.positions.grade")}>
              <Input
                value={form.grade}
                onChange={(e) => setForm({ ...form, grade: e.target.value })}
              />
            </FormField>
            <FormField label={t("hr.positions.department")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.department_id}
                onChange={(e) => setForm({ ...form, department_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name_ar}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.positions.default_salary")}>
              <AmountInput
                value={
                  form.default_basic_salary.trim() === "" ? null : Number(form.default_basic_salary)
                }
                onValueChange={(v) =>
                  setForm({ ...form, default_basic_salary: v == null ? "" : String(v) })
                }
                showInWords={false}
              />
            </FormField>
            <FormField label={t("hr.positions.sort_order")}>
              <QuantityInput
                value={form.sort_order === "" ? null : Number(form.sort_order)}
                onValueChange={(v) => setForm({ ...form, sort_order: v == null ? "" : String(v) })}
                decimals={0}
                min={0}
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
            <FormField label={t("hr.departments.notes")} span={2}>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={3}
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
        <p className="text-sm text-muted-foreground">{t("hr.positions.delete_confirm")}</p>
        <p className="mt-2 font-medium">{confirmDelete?.title_ar}</p>
      </Modal>
    </div>
  );
}
