import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, FileText, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Textarea } from "@/components/ui/textarea";
import {
  useHrEmployee,
  useHrContractMutation,
  useHrContracts,
  useHrEmployeeComponents,
  useHrEmployeeComponentMutations,
  useHrSalaryComponents,
} from "@/hooks/use-hr-employees";
import { formatFormalDate } from "@/lib/format-preferences";
import { formatSystemNumber } from "@/lib/format-preferences";
import type { ContractStatus, ContractType, HrContract, HrEmployeeComponent } from "@/lib/hr/types";
import { EmployeeFormModal } from "@/components/hr/employee-form-modal";

export const Route = createFileRoute("/_app/hr/employees/$employeeId")({
  head: () => ({ meta: [{ title: "ملف الموظف — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <EmployeeDetailPage />
    </ModuleGuard>
  ),
});

const STATUS_TONE = {
  DRAFT: "neutral",
  ACTIVE: "success",
  ON_LEAVE: "warning",
  SUSPENDED: "warning",
  TERMINATED: "danger",
} as const;

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-end font-medium">{value ?? "—"}</span>
    </div>
  );
}

function EmployeeDetailPage() {
  const { t } = useI18n();
  const { employeeId } = Route.useParams();
  const [tab, setTab] = useState<"profile" | "contracts" | "salary">("profile");
  const [editOpen, setEditOpen] = useState(false);

  const { data, isLoading, error } = useHrEmployee(employeeId);

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <EmptyState
        title={t("common.error")}
        description={error instanceof Error ? error.message : undefined}
        variant="page"
      />
    );
  }

  const employee = data.employee;

  return (
    <div className="space-y-6">
      <PageHeader
        title={employee.full_name_ar}
        subtitle={[employee.employee_code, employee.department_name, employee.position_name]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline">
              <Link to="/hr/employees">
                <ArrowRight className="size-4 rotate-180" />
                {t("hr.employees.title")}
              </Link>
            </Button>
            <Button onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" />
              {t("common.edit")}
            </Button>
          </div>
        }
      />

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { value: "profile", label: t("hr.employees.tab_profile") },
          { value: "contracts", label: t("hr.employees.tab_contracts") },
          { value: "salary", label: t("hr.employees.tab_salary") },
        ]}
      />

      {tab === "profile" ? <ProfileTab data={data} /> : null}
      {tab === "contracts" ? <ContractsTab employeeId={employeeId} /> : null}
      {tab === "salary" ? (
        <SalaryTab employeeId={employeeId} canViewSalary={data.canViewSalary} />
      ) : null}

      <EmployeeFormModal open={editOpen} onClose={() => setEditOpen(false)} employee={employee} />
    </div>
  );
}

function ProfileTab({ data }: { data: NonNullable<ReturnType<typeof useHrEmployee>["data"]> }) {
  const { t } = useI18n();
  const e = data.employee;
  const activeContract = data.contracts.find((c) => c.status === "ACTIVE");

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-section">{t("hr.employees.section_personal")}</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border/50">
          <Row
            label={t("hr.employees.status")}
            value={t(`hr.employees.status_${e.status.toLowerCase()}`)}
          />
          <Row label={t("hr.employees.code")} value={e.employee_code} />
          <Row label={t("hr.employees.name_en")} value={e.full_name_en} />
          <Row label={t("hr.employees.national_id")} value={e.national_id} />
          <Row
            label={t("hr.employees.birth_date")}
            value={e.birth_date ? formatFormalDate(e.birth_date) : null}
          />
          <Row label={t("hr.employees.phone")} value={e.phone} />
          <Row label={t("hr.employees.email")} value={e.email} />
          <Row label={t("hr.employees.address")} value={e.address} />
          <Row label={t("hr.employees.emergency")} value={e.emergency_contact} />
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-section">{t("hr.employees.section_job")}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border/50">
            <Row label={t("hr.employees.department")} value={e.department_name} />
            <Row label={t("hr.employees.position")} value={e.position_name} />
            <Row label={t("hr.employees.branch")} value={e.branch_name} />
            <Row label={t("hr.employees.hire_date")} value={formatFormalDate(e.hire_date)} />
            <Row
              label={t("hr.employees.termination_date")}
              value={e.termination_date ? formatFormalDate(e.termination_date) : null}
            />
          </CardContent>
        </Card>

        {data.canViewSalary ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-section">{t("hr.employees.section_bank")}</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border/50">
              <Row label={t("hr.employees.bank_name")} value={e.bank_name} />
              <Row label={t("hr.employees.bank_account")} value={e.bank_account ?? null} />
              <Row label={t("hr.employees.iban")} value={e.iban ?? null} />
              <Row
                label={t("hr.contracts.basic_salary")}
                value={
                  activeContract?.basic_salary != null
                    ? formatSystemNumber(activeContract.basic_salary)
                    : null
                }
              />
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-4 text-sm text-muted-foreground">
              {t("hr.employees.no_salary_access")}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function ContractsTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrContracts(employeeId);
  const save = useHrContractMutation();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    id: undefined as string | undefined,
    contract_type: "PERMANENT" as ContractType,
    status: "ACTIVE" as ContractStatus,
    start_date: new Date().toISOString().slice(0, 10),
    end_date: "",
    probation_end_date: "",
    notice_days: "30",
    pay_frequency: "MONTHLY",
    basic_salary: "" as string,
    currency: "YER",
    weekly_hours: "",
    signed_date: "",
    notes: "",
  });

  const rows = data?.contracts ?? [];

  const columns: DataTableColumn<HrContract>[] = [
    {
      key: "number",
      header: t("hr.contracts.number"),
      cell: (row) => row.contract_number ?? "—",
    },
    {
      key: "type",
      header: t("hr.contracts.type"),
      cell: (row) =>
        t(
          `hr.contracts.type_${row.contract_type === "FIXED_TERM" ? "fixed" : row.contract_type === "PART_TIME" ? "part" : row.contract_type === "CONTRACTOR" ? "contractor" : "permanent"}`,
        ),
    },
    {
      key: "start",
      header: t("hr.contracts.start"),
      cell: (row) => formatFormalDate(row.start_date),
    },
    {
      key: "end",
      header: t("hr.contracts.end"),
      hideBelow: "md",
      cell: (row) => (row.end_date ? formatFormalDate(row.end_date) : "—"),
    },
    {
      key: "basic_salary",
      header: t("hr.contracts.basic_salary"),
      align: "end",
      hideBelow: "md",
      cell: (row) =>
        row.basic_salary != null ? formatSystemNumber(row.basic_salary) : t("hr.common.none"),
    },
    {
      key: "status",
      header: t("hr.contracts.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge
          tone={
            row.status === "ACTIVE"
              ? "success"
              : row.status === "ENDED"
                ? "neutral"
                : row.status === "CANCELLED"
                  ? "danger"
                  : "info"
          }
        >
          {t(`hr.contracts.status_${row.status.toLowerCase()}`)}
        </StatusBadge>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-section">{t("hr.contracts.title")}</CardTitle>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          {t("hr.contracts.new")}
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title={t("hr.contracts.empty")} icon={<FileText className="size-5" />} />
        ) : (
          <div className="panel-elevated -mx-1 sm:mx-0">
            <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} minWidth={560} />
          </div>
        )}
      </CardContent>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.contracts.new")}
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
                  save.mutate(
                    {
                      employee_id: employeeId,
                      contract_type: form.contract_type,
                      status: form.status,
                      start_date: form.start_date,
                      end_date: form.end_date || null,
                      probation_end_date: form.probation_end_date || null,
                      notice_days: form.notice_days ? Number(form.notice_days) : null,
                      pay_frequency: form.pay_frequency as "MONTHLY",
                      basic_salary: form.basic_salary ? Number(form.basic_salary) : 0,
                      currency: form.currency,
                      weekly_hours: form.weekly_hours ? Number(form.weekly_hours) : null,
                      signed_date: form.signed_date || null,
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
        <FormSection title={t("hr.contracts.title")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.contracts.type")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.contract_type}
                onChange={(e) =>
                  setForm({ ...form, contract_type: e.target.value as ContractType })
                }
              >
                <option value="PERMANENT">{t("hr.contracts.type_permanent")}</option>
                <option value="FIXED_TERM">{t("hr.contracts.type_fixed")}</option>
                <option value="PART_TIME">{t("hr.contracts.type_part")}</option>
                <option value="CONTRACTOR">{t("hr.contracts.type_contractor")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.contracts.status")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ContractStatus })}
              >
                <option value="ACTIVE">{t("hr.contracts.status_active")}</option>
                <option value="DRAFT">{t("hr.contracts.status_draft")}</option>
                <option value="ENDED">{t("hr.contracts.status_ended")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.contracts.basic_salary")}>
              <AmountInput
                value={form.basic_salary === "" ? null : Number(form.basic_salary)}
                onValueChange={(v) =>
                  setForm({ ...form, basic_salary: v == null ? "" : String(v) })
                }
                showInWords={false}
              />
            </FormField>
            <FormField label={t("hr.contracts.start")} required>
              <Input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.contracts.end")}>
              <Input
                type="date"
                value={form.end_date}
                onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.contracts.probation_end")}>
              <Input
                type="date"
                value={form.probation_end_date}
                onChange={(e) => setForm({ ...form, probation_end_date: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.contracts.notice_days")}>
              <QuantityInput
                value={form.notice_days === "" ? null : Number(form.notice_days)}
                onValueChange={(v) => setForm({ ...form, notice_days: v == null ? "" : String(v) })}
                decimals={0}
                min={0}
              />
            </FormField>
            <FormField label={t("hr.contracts.weekly_hours")}>
              <QuantityInput
                value={form.weekly_hours === "" ? null : Number(form.weekly_hours)}
                onValueChange={(v) =>
                  setForm({ ...form, weekly_hours: v == null ? "" : String(v) })
                }
                decimals={2}
                min={0}
              />
            </FormField>
            <FormField label={t("hr.contracts.currency")}>
              <Input
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.contracts.signed_date")}>
              <Input
                type="date"
                value={form.signed_date}
                onChange={(e) => setForm({ ...form, signed_date: e.target.value })}
                dir="ltr"
              />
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
    </Card>
  );
}

function SalaryTab({ employeeId, canViewSalary }: { employeeId: string; canViewSalary: boolean }) {
  const { t } = useI18n();
  if (!canViewSalary) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Wallet className="size-4" />
          {t("hr.employees.no_salary_access")}
        </CardContent>
      </Card>
    );
  }
  return <SalaryTabBody employeeId={employeeId} />;
}

function SalaryTabBody({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data, isLoading } = useHrEmployeeComponents(employeeId);
  const { data: catalog = [] } = useHrSalaryComponents();
  const { assign, remove } = useHrEmployeeComponentMutations(employeeId);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    component_id: "",
    amount: "",
    rate: "",
    effective_from: new Date().toISOString().slice(0, 10),
    effective_to: "",
    notes: "",
  });

  const rows = data?.components ?? [];

  const total = rows
    .filter((r) => r.component_type === "EARNING" && !r.effective_to && r.amount != null)
    .reduce((sum, r) => sum + Number(r.amount ?? 0), 0);

  const columns: DataTableColumn<HrEmployeeComponent>[] = [
    {
      key: "component",
      header: t("hr.salary.component"),
      cell: (row) => (
        <div>
          <p className="font-medium">{row.component_name_ar}</p>
          <p className="text-caption text-muted-foreground">{row.component_code}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: t("hr.salary.component_type"),
      hideBelow: "md",
      cell: (row) =>
        t(
          `hr.salary.type_${row.component_type === "EMPLOYER_CONTRIBUTION" ? "employer" : row.component_type.toLowerCase()}`,
        ),
    },
    {
      key: "amount",
      header: t("hr.salary.amount"),
      align: "end",
      cell: (row) => (row.amount != null ? formatSystemNumber(row.amount) : "—"),
    },
    {
      key: "rate",
      header: t("hr.salary.rate"),
      align: "end",
      hideBelow: "md",
      cell: (row) => (row.rate != null ? `${formatSystemNumber(row.rate)}%` : "—"),
    },
    {
      key: "effective_from",
      header: t("hr.salary.effective_from"),
      hideBelow: "lg",
      cell: (row) => formatFormalDate(row.effective_from),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <IconButton
          ariaLabel={t("common.delete")}
          variant="danger"
          icon={<Trash2 className="size-4" />}
          onClick={() => remove.mutate(row.id)}
        />
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle className="text-section">{t("hr.salary.title")}</CardTitle>
          <p className="mt-1 text-caption text-muted-foreground">
            {t("hr.salary.gross")}: {formatSystemNumber(total)}
          </p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="size-4" />
          {t("hr.salary.assign")}
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title={t("hr.salary.empty")} icon={<Wallet className="size-5" />} />
        ) : (
          <div className="panel-elevated -mx-1 sm:mx-0">
            <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} minWidth={560} />
          </div>
        )}
      </CardContent>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("hr.salary.assign")}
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
                loading={assign.isPending}
                disabled={!form.component_id}
                onClick={() => {
                  const selected = catalog.find((c) => c.id === form.component_id);
                  const isPercent = selected?.calc.startsWith("PERCENT");
                  assign.mutate(
                    {
                      component_id: form.component_id,
                      amount: isPercent ? null : form.amount ? Number(form.amount) : 0,
                      rate: isPercent ? (form.rate ? Number(form.rate) : 0) : null,
                      effective_from: form.effective_from,
                      effective_to: form.effective_to || null,
                      notes: form.notes.trim() || null,
                    },
                    {
                      onSuccess: () => {
                        setOpen(false);
                        setForm({ ...form, component_id: "", amount: "", rate: "", notes: "" });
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
        <FormSection title={t("hr.salary.title")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.salary.component")} span={2}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.component_id}
                onChange={(e) => setForm({ ...form, component_id: e.target.value })}
              >
                <option value="">{t("hr.common.none")}</option>
                {catalog
                  .filter((c) => c.is_active)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name_ar} ({c.code})
                    </option>
                  ))}
              </select>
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
            <FormField label={t("hr.salary.effective_from")}>
              <Input
                type="date"
                value={form.effective_from}
                onChange={(e) => setForm({ ...form, effective_from: e.target.value })}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.salary.effective_to")}>
              <Input
                type="date"
                value={form.effective_to}
                onChange={(e) => setForm({ ...form, effective_to: e.target.value })}
                dir="ltr"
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
    </Card>
  );
}
