import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { FileText, Plus, Pencil, Trash2, AlertTriangle, Tags } from "lucide-react";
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
import { formatFormalDate } from "@/lib/format-preferences";
import { useHrDocumentMutations, useHrDocuments, useHrDocumentTypes } from "@/hooks/use-hr-phase7";
import { useHrDocumentTypeMutations } from "@/hooks/use-hr-phase7";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import type { HrEmployeeDocument } from "@/lib/hr/types";
export const Route = createFileRoute("/_app/hr/documents")({
  head: () => ({ meta: [{ title: "مستندات الموظفين — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <DocumentsPage />
    </ModuleGuard>
  ),
});

interface FormState {
  id?: string;
  employee_id: string;
  document_type_id: string;
  document_number: string;
  issued_date: string;
  expiry_date: string;
  file_path: string;
  notes: string;
}

const EMPTY: FormState = {
  employee_id: "",
  document_type_id: "",
  document_number: "",
  issued_date: "",
  expiry_date: "",
  file_path: "",
  notes: "",
};

function expiryTone(days: number | null): {
  tone: "neutral" | "warning" | "danger";
  label: string;
} {
  if (days === null) return { tone: "neutral", label: "—" };
  if (days < 0) return { tone: "danger", label: "منتهي" };
  if (days <= 30) return { tone: "warning", label: `${days} يوم` };
  return { tone: "neutral", label: `${days} يوم` };
}

function DocumentsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrDocuments();
  const { data: types = [] } = useHrDocumentTypes();
  const { data: empData } = useHrEmployees({});
  const employees = empData?.employees ?? [];
  const { save, remove } = useHrDocumentMutations();
  const { save: saveType } = useHrDocumentTypeMutations();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<HrEmployeeDocument | null>(null);
  const [typesOpen, setTypesOpen] = useState(false);
  const [typeForm, setTypeForm] = useState({
    id: undefined as string | undefined,
    code: "",
    name_ar: "",
    name_en: "",
    requires_expiry: true,
    is_active: true,
    sort_order: "100",
  });

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.employee_name, r.employee_code, r.document_type_name, r.document_number]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  function openEdit(row: HrEmployeeDocument) {
    setForm({
      id: row.id,
      employee_id: row.employee_id,
      document_type_id: row.document_type_id,
      document_number: row.document_number ?? "",
      issued_date: row.issued_date ?? "",
      expiry_date: row.expiry_date ?? "",
      file_path: row.file_path ?? "",
      notes: row.notes ?? "",
    });
    setOpen(true);
  }

  const columns: DataTableColumn<HrEmployeeDocument>[] = [
    {
      key: "employee",
      header: t("hr.documents.employee"),
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium">{row.employee_name}</p>
          <p className="text-caption text-muted-foreground">{row.employee_code ?? "—"}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.documents.type"),
      cell: (row) => row.document_type_name,
    },
    {
      key: "number",
      header: t("hr.documents.number"),
      hideBelow: "md",
      cell: (row) => row.document_number ?? "—",
    },
    {
      key: "issued",
      header: t("hr.documents.issued"),
      hideBelow: "lg",
      cell: (row) => (row.issued_date ? formatFormalDate(row.issued_date) : "—"),
    },
    {
      key: "expiry",
      header: t("hr.documents.expiry"),
      hideBelow: "md",
      cell: (row) =>
        row.expiry_date ? (
          <span className="flex items-center gap-1.5">
            {formatFormalDate(row.expiry_date)}
            {row.days_to_expiry !== null && row.days_to_expiry <= 30 ? (
              <AlertTriangle className="size-3.5 text-warning" />
            ) : null}
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "status",
      header: t("hr.documents.status"),
      cell: (row) => {
        const { tone, label } = expiryTone(row.days_to_expiry);
        return <StatusBadge tone={tone}>{label}</StatusBadge>;
      },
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
    <div className="space-y-6">
      <PageHeader
        title={t("hr.documents.title")}
        subtitle={t("hr.documents.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setTypesOpen(true)}>
              <Tags className="size-4" />
              {t("hr.documents.types")}
            </Button>
            <Button
              onClick={() => {
                setForm(EMPTY);
                setOpen(true);
              }}
            >
              <Plus className="size-4" />
              {t("hr.documents.new")}
            </Button>
          </div>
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
          title: t("hr.documents.empty"),
          icon: <FileText className="size-5" />,
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.documents.edit") : t("hr.documents.new")}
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
                disabled={!form.employee_id || !form.document_type_id}
                onClick={() =>
                  save.mutate(
                    {
                      id: form.id,
                      employee_id: form.employee_id,
                      document_type_id: form.document_type_id,
                      document_number: form.document_number.trim() || null,
                      issued_date: form.issued_date || null,
                      expiry_date: form.expiry_date || null,
                      file_path: form.file_path.trim() || null,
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
          <FormSection title={t("hr.documents.section_basic")}>
            <FormGrid cols={2}>
              <FormField label={t("hr.documents.employee")} required>
                <Select
                  value={form.employee_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, employee_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("hr.documents.choose_employee")} />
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
              <FormField label={t("hr.documents.type")} required>
                <Select
                  value={form.document_type_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, document_type_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("hr.documents.choose_type")} />
                  </SelectTrigger>
                  <SelectContent>
                    {types.map((ty) => (
                      <SelectItem key={ty.id} value={ty.id}>
                        {ty.name_ar}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={t("hr.documents.number")}>
                <Input
                  value={form.document_number}
                  onChange={(e) => setForm((f) => ({ ...f, document_number: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.documents.issued")}>
                <Input
                  type="date"
                  value={form.issued_date}
                  onChange={(e) => setForm((f) => ({ ...f, issued_date: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.documents.expiry")}>
                <Input
                  type="date"
                  value={form.expiry_date}
                  onChange={(e) => setForm((f) => ({ ...f, expiry_date: e.target.value }))}
                />
              </FormField>
              <FormField label={t("hr.documents.file_path")}>
                <Input
                  value={form.file_path}
                  onChange={(e) => setForm((f) => ({ ...f, file_path: e.target.value }))}
                />
              </FormField>
            </FormGrid>
          </FormSection>
          <FormSection title={t("hr.documents.section_notes")}>
            <FormField label={t("hr.documents.notes")}>
              <Textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </FormField>
          </FormSection>
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={t("common.delete")}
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
                onClick={() =>
                  confirmDelete &&
                  remove.mutate(confirmDelete.id, { onSuccess: () => setConfirmDelete(null) })
                }
              >
                {t("common.delete")}
              </Button>
            }
          />
        }
      >
        <p className="text-sm text-muted-foreground">{t("hr.documents.delete_hint")}</p>
      </Modal>

      <Modal
        open={typesOpen}
        onClose={() => setTypesOpen(false)}
        title={t("hr.documents.types")}
        size="lg"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setTypesOpen(false)}>
                {t("common.close")}
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          <div className="panel-elevated -mx-1 overflow-x-auto sm:mx-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="p-2 text-start">الرمز</th>
                  <th className="p-2 text-start">الاسم</th>
                  <th className="p-2 text-start">يتطلب انتهاءً</th>
                  <th className="p-2 text-start">الحالة</th>
                  <th className="p-2 text-end">تعديل</th>
                </tr>
              </thead>
              <tbody>
                {types.map((ty) => (
                  <tr key={ty.id} className="border-b last:border-0">
                    <td className="p-2 font-mono text-xs">{ty.code}</td>
                    <td className="p-2 font-medium">{ty.name_ar}</td>
                    <td className="p-2">{ty.requires_expiry ? "نعم" : "لا"}</td>
                    <td className="p-2">
                      <StatusBadge tone={ty.is_active ? "success" : "neutral"}>
                        {ty.is_active ? "نشط" : "معطّل"}
                      </StatusBadge>
                    </td>
                    <td className="p-2 text-end">
                      <IconButton
                        ariaLabel="تعديل"
                        icon={<Pencil className="size-4" />}
                        onClick={() =>
                          setTypeForm({
                            id: ty.id,
                            code: ty.code,
                            name_ar: ty.name_ar,
                            name_en: ty.name_en ?? "",
                            requires_expiry: ty.requires_expiry,
                            is_active: ty.is_active,
                            sort_order: String(ty.sort_order),
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
                {!types.length ? (
                  <tr>
                    <td colSpan={5} className="p-4 text-center text-muted-foreground">
                      لا توجد أنواع مستندات
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <FormSection title={typeForm.id ? "تعديل نوع" : "نوع جديد"}>
            <FormGrid cols={2}>
              <FormField label="الرمز" required>
                <Input
                  dir="ltr"
                  value={typeForm.code}
                  onChange={(e) => setTypeForm((f) => ({ ...f, code: e.target.value }))}
                />
              </FormField>
              <FormField label="الاسم بالعربية" required>
                <Input
                  value={typeForm.name_ar}
                  onChange={(e) => setTypeForm((f) => ({ ...f, name_ar: e.target.value }))}
                />
              </FormField>
              <FormField label="الاسم بالإنجليزية">
                <Input
                  dir="ltr"
                  value={typeForm.name_en}
                  onChange={(e) => setTypeForm((f) => ({ ...f, name_en: e.target.value }))}
                />
              </FormField>
              <FormField label="الترتيب">
                <Input
                  dir="ltr"
                  value={typeForm.sort_order}
                  onChange={(e) => setTypeForm((f) => ({ ...f, sort_order: e.target.value }))}
                />
              </FormField>
            </FormGrid>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={typeForm.requires_expiry}
                  onChange={(e) =>
                    setTypeForm((f) => ({ ...f, requires_expiry: e.target.checked }))
                  }
                />
                يتطلب تاريخ انتهاء
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={typeForm.is_active}
                  onChange={(e) => setTypeForm((f) => ({ ...f, is_active: e.target.checked }))}
                />
                نشط
              </label>
              <div className="ms-auto flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    setTypeForm({
                      id: undefined,
                      code: "",
                      name_ar: "",
                      name_en: "",
                      requires_expiry: true,
                      is_active: true,
                      sort_order: "100",
                    })
                  }
                >
                  نوع جديد
                </Button>
                <Button
                  loading={saveType.isPending}
                  disabled={!typeForm.code.trim() || !typeForm.name_ar.trim()}
                  onClick={() =>
                    saveType.mutate(
                      {
                        id: typeForm.id,
                        code: typeForm.code.trim(),
                        name_ar: typeForm.name_ar.trim(),
                        name_en: typeForm.name_en.trim() || null,
                        requires_expiry: typeForm.requires_expiry,
                        is_active: typeForm.is_active,
                        sort_order: Number(typeForm.sort_order) || 100,
                      },
                      {
                        onSuccess: () =>
                          setTypeForm({
                            id: undefined,
                            code: "",
                            name_ar: "",
                            name_en: "",
                            requires_expiry: true,
                            is_active: true,
                            sort_order: "100",
                          }),
                      },
                    )
                  }
                >
                  {t("common.save")}
                </Button>
              </div>
            </div>
          </FormSection>
        </div>
      </Modal>
    </div>
  );
}
