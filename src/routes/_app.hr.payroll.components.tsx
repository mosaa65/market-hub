import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Coins, Pencil, Plus, Trash2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { formatSystemNumber } from "@/lib/format-preferences";
import { useHrComponentMutations, useHrSalaryComponents } from "@/hooks/use-hr-employees";
import type { ComponentCalc, ComponentType, HrSalaryComponent } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/payroll/components")({
  head: () => ({ meta: [{ title: "مكوّنات الراتب — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <ComponentsPage />
    </ModuleGuard>
  ),
});

interface FormState {
  id?: string;
  code: string;
  name_ar: string;
  name_en: string;
  type: ComponentType;
  calc: ComponentCalc;
  rate: string;
  amount: string;
  account_code: string;
  is_taxable: boolean;
  is_statutory: boolean;
  is_active: boolean;
  sort_order: string;
  notes: string;
}

const EMPTY: FormState = {
  code: "",
  name_ar: "",
  name_en: "",
  type: "EARNING",
  calc: "FIXED",
  rate: "0",
  amount: "0",
  account_code: "",
  is_taxable: true,
  is_statutory: false,
  is_active: true,
  sort_order: "100",
  notes: "",
};

function typeLabel(t: (k: string) => string, type: ComponentType) {
  if (type === "EMPLOYER_CONTRIBUTION") return t("hr.salary.type_employer");
  if (type === "DEDUCTION") return t("hr.salary.type_deduction");
  return t("hr.salary.type_earning");
}

function ComponentsPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error, refetch } = useHrSalaryComponents();
  const { save, remove } = useHrComponentMutations();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [confirmDelete, setConfirmDelete] = useState<HrSalaryComponent | null>(null);

  const filtered = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.code, r.name_ar, r.name_en]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  function openNew() {
    setForm(EMPTY);
    setOpen(true);
  }

  function openEdit(row: HrSalaryComponent) {
    setForm({
      id: row.id,
      code: row.code,
      name_ar: row.name_ar,
      name_en: row.name_en ?? "",
      type: row.type,
      calc: row.calc,
      rate: String(row.rate),
      amount: String(row.amount),
      account_code: row.account_code ?? "",
      is_taxable: row.is_taxable,
      is_statutory: row.is_statutory,
      is_active: row.is_active,
      sort_order: String(row.sort_order),
      notes: row.notes ?? "",
    });
    setOpen(true);
  }

  async function submit() {
    if (!form.code.trim() || !form.name_ar.trim()) return;
    try {
      await save.mutateAsync({
        id: form.id,
        code: form.code.trim(),
        name_ar: form.name_ar.trim(),
        name_en: form.name_en.trim() || null,
        type: form.type,
        calc: form.calc,
        rate: Number(form.rate) || 0,
        amount: Number(form.amount) || 0,
        account_code: form.account_code.trim() || null,
        is_taxable: form.is_taxable,
        is_statutory: form.is_statutory,
        is_active: form.is_active,
        sort_order: Number(form.sort_order) || 100,
        notes: form.notes.trim() || null,
      });
      setOpen(false);
    } catch {
      /* الرسالة من onError */
    }
  }

  const columns: DataTableColumn<HrSalaryComponent>[] = [
    {
      key: "name",
      header: t("hr.salary.component_name"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <Coins className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{row.name_ar}</p>
            <p className="truncate text-caption text-muted-foreground">{row.code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.salary.component_type"),
      cell: (row) => (
        <StatusBadge
          tone={row.type === "EARNING" ? "success" : row.type === "DEDUCTION" ? "danger" : "info"}
        >
          {typeLabel(t, row.type)}
        </StatusBadge>
      ),
    },
    {
      key: "calc",
      header: t("hr.salary.calc"),
      hideBelow: "md",
      cell: (row) => row.calc,
    },
    {
      key: "amount",
      header: t("hr.salary.amount"),
      align: "end",
      hideBelow: "md",
      cell: (row) =>
        row.calc.startsWith("PERCENT")
          ? `${formatSystemNumber(row.rate)}%`
          : formatSystemNumber(row.amount),
    },
    {
      key: "account",
      header: t("hr.salary.account_code"),
      hideBelow: "lg",
      cell: (row) => row.account_code ?? t("hr.common.none"),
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
        title={t("hr.salary.catalog")}
        subtitle={t("hr.salary.catalog_hint")}
        actions={
          <Button onClick={openNew}>
            <Plus className="size-4" />
            {t("hr.salary.new_component")}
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
        search={{ value: query, onValueChange: setQuery, placeholder: t("common.search") }}
        empty={{
          title: t("hr.salary.empty"),
          icon: <Coins className="size-5" />,
          action: (
            <Button size="sm" onClick={openNew}>
              <Plus className="size-4" />
              {t("hr.salary.new_component")}
            </Button>
          ),
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={form.id ? t("hr.salary.edit_component") : t("hr.salary.new_component")}
        size="lg"
        footer={
          <FormActions
            cancel={
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
            }
            submit={
              <Button loading={save.isPending} onClick={() => void submit()}>
                {t("common.save")}
              </Button>
            }
          />
        }
      >
        <FormSection title={t("hr.salary.catalog")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.salary.component_code")} required>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                dir="ltr"
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.salary.component_name")} required>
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
            <FormField label={t("hr.salary.component_type")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as ComponentType })}
              >
                <option value="EARNING">{t("hr.salary.type_earning")}</option>
                <option value="DEDUCTION">{t("hr.salary.type_deduction")}</option>
                <option value="EMPLOYER_CONTRIBUTION">{t("hr.salary.type_employer")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.salary.calc")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.calc}
                onChange={(e) => setForm({ ...form, calc: e.target.value as ComponentCalc })}
              >
                {(
                  [
                    "FIXED",
                    "PERCENT_OF_BASIC",
                    "PERCENT_OF_GROSS",
                    "PER_DAY",
                    "PER_HOUR",
                    "FORMULA_REF",
                  ] as const
                ).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.salary.account_code")}>
              <Input
                value={form.account_code}
                onChange={(e) => setForm({ ...form, account_code: e.target.value })}
                dir="ltr"
                placeholder="5221"
              />
            </FormField>
            <FormField label={t("hr.salary.amount")}>
              <AmountInput
                value={form.amount === "" ? null : Number(form.amount)}
                onValueChange={(v) => setForm({ ...form, amount: v == null ? "" : String(v) })}
                showInWords={false}
              />
            </FormField>
            <FormField label={t("hr.salary.rate")}>
              <QuantityInput
                value={form.rate === "" ? null : Number(form.rate)}
                onValueChange={(v) => setForm({ ...form, rate: v == null ? "" : String(v) })}
                decimals={2}
                min={0}
                max={100}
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
            <FormField label={t("hr.salary.type_earning")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.is_taxable}
                  onCheckedChange={(v) => setForm({ ...form, is_taxable: v })}
                />
                <span className="text-caption text-muted-foreground">taxable</span>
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
        <p className="mt-2 font-medium">{confirmDelete?.name_ar}</p>
      </Modal>
    </div>
  );
}
