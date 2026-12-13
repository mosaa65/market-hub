import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Banknote,
  BriefcaseBusiness,
  Calendar,
  ChevronLeft,
  FileText,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Trash2,
  Wallet,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { hrKeys } from "@/hooks/use-hr";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { money } from "@/lib/format";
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
import { useHrAttendance } from "@/hooks/use-hr-attendance";
import { useHrLeaveBalances, useHrLeaveRequests } from "@/hooks/use-hr-leave";
import { useHrLoans, useHrDocuments, useHrAssets } from "@/hooks/use-hr-phase7";
import { formatFormalDate, formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import type { ContractStatus, ContractType, HrContract, HrEmployeeComponent } from "@/lib/hr/types";
import { EmployeeFormModal } from "@/components/hr/employee-form-modal";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { PartyAvatar } from "@/components/commerce/party-picker";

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
} as const satisfies Record<string, "neutral" | "success" | "warning" | "danger">;

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-end font-medium">{value ?? "—"}</span>
    </div>
  );
}

function EmployeeDetailPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currencySymbol } = useCompanyCurrency();
  const { employeeId } = Route.useParams();
  const [tab, setTab] = useState<
    | "profile"
    | "contracts"
    | "salary"
    | "account"
    | "attendance"
    | "leaves"
    | "loans"
    | "documents"
    | "assets"
  >("profile");
  const [editOpen, setEditOpen] = useState(false);
  const [advanceOpen, setAdvanceOpen] = useState(false);

  const { data, isLoading, error } = useHrEmployee(employeeId);
  const { data: loans = [] } = useHrLoans({ employee_id: employeeId });

  const stats = useMemo(() => {
    const contracts = data?.contracts ?? [];
    const activeContract = contracts.find((c) => c.status === "ACTIVE") ?? contracts[0] ?? null;
    const baseSalary = Number(activeContract?.basic_salary ?? 0);
    const activeLoans = loans.filter((l) => l.status === "ACTIVE");
    const outstandingAdvances = activeLoans.reduce((s, l) => s + (Number(l.outstanding) || 0), 0);
    return {
      activeContract,
      baseSalary,
      contractsCount: contracts.length,
      activeLoansCount: activeLoans.length,
      outstandingAdvances,
    };
  }, [data, loans]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="grid min-h-[60vh] place-items-center space-y-3 text-center">
        <EmptyState
          title={t("common.error")}
          description={error instanceof Error ? error.message : undefined}
          variant="page"
        />
        <Button
          variant="outline"
          icon={<ArrowRight className="size-4" />}
          onClick={() => navigate({ to: "/hr/employees" })}
        >
          {isAr ? "عودة لقائمة الموظفين" : "Back to employees"}
        </Button>
      </div>
    );
  }

  const employee = data.employee;

  const refreshEmployee = () => {
    void queryClient.invalidateQueries({ queryKey: hrKeys.all });
  };

  const sendWhatsApp = (kind: "general" | "salary") => {
    if (!employee.phone) return;
    // عبر المحرك الموحد: يُلغي الرسالة إذا كانت القناة أو الحدث موقوفًا من الإعدادات.
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "general_customer_notice",
        language: isAr ? "ar" : "en",
        customer: {
          id: employee.id,
          name: employee.full_name_ar,
          phone: employee.phone,
          balance: 0,
        },
        payment: {
          receiptNumber: "",
          date: new Date().toISOString().slice(0, 10),
          amount: 0,
          method: "—",
          notes:
            kind === "salary"
              ? isAr
                ? `السلف النشطة: ${money(stats.outstandingAdvances)} ${currencySymbol}.`
                : `Active advances: ${money(stats.outstandingAdvances)} ${currencySymbol}.`
              : undefined,
        },
      }),
    );
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <div className="space-y-4 pb-10" dir={isAr ? "rtl" : "ltr"}>
      {/* مسار التنقل — مطابق لصفحة تفاصيل العميل */}
      <nav className="flex items-center gap-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => navigate({ to: "/hr/employees" })}
          className="font-semibold transition hover:text-primary"
        >
          {t("hr.employees.title")}
        </button>
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
        <span className="truncate font-bold text-foreground">{employee.full_name_ar}</span>
      </nav>

      {/* تخطيط العمودين المطابق لملف العميل والمورد مع هوية الموظف */}
      <div className="grid items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        {/* البطاقة الجانبية للموظف + الإجراءات + الرسائل */}
        <aside className="card-mullak rounded-2xl border border-border/80 p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <PartyAvatar name={employee.full_name_ar} className="size-13 shrink-0 text-base" />
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-foreground">
                  {employee.full_name_ar}
                </h2>
                <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                  {employee.employee_code ?? "—"}
                </p>
              </div>
            </div>
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              round
              ariaLabel={isAr ? "تحديث البيانات" : "Refresh"}
              icon={<RefreshCw className="size-3.5" />}
              onClick={refreshEmployee}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge tone={STATUS_TONE[employee.status]}>
              {t(`hr.employees.status_${employee.status.toLowerCase()}`)}
            </StatusBadge>
            {employee.position_name ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                <BriefcaseBusiness className="size-3 text-muted-foreground" />
                {employee.position_name}
              </span>
            ) : null}
          </div>

          <div className="space-y-2 border-t border-border/60 pt-3 text-xs">
            {employee.phone ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Phone className="size-3.5" />
                  {t("hr.employees.phone")}
                </span>
                <a
                  href={`tel:${employee.phone}`}
                  className="font-mono font-semibold text-primary hover:underline"
                  dir="ltr"
                >
                  {employee.phone}
                </a>
              </div>
            ) : null}
            {employee.email ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Mail className="size-3.5" />
                  {t("hr.employees.email")}
                </span>
                <span className="truncate font-mono text-foreground" dir="ltr">
                  {employee.email}
                </span>
              </div>
            ) : null}
            {employee.hire_date ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Calendar className="size-3.5" />
                  {t("hr.employees.hire_date")}
                </span>
                <span className="font-medium text-foreground">
                  {formatFormalDate(employee.hire_date)}
                </span>
              </div>
            ) : null}
          </div>

          {/* أزرار الإجراءات السريعة */}
          <div className="space-y-2 border-t border-border/60 pt-3">
            <Button
              className="w-full justify-center gap-2 font-semibold"
              onClick={() => setAdvanceOpen(true)}
            >
              <Banknote className="size-4" />
              {t("hr.advance.title")}
            </Button>
            <Button
              variant="outline"
              className="w-full justify-center gap-2"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="size-4" />
              {t("common.edit")}
            </Button>
          </div>

          {/* قسم التواصل والرسائل (واتساب / SMS / اتصال) */}
          {employee.phone ? (
            <div className="space-y-2 border-t border-border/60 pt-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {isAr ? "الرسائل والتواصل السريع" : "Messaging & Contact"}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => sendWhatsApp("general")}
                  className="gap-1.5 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-3.5" />
                  <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => sendWhatsApp("salary")}
                  className="gap-1.5"
                >
                  <MessageSquare className="size-3.5 text-primary" />
                  <span>{isAr ? "إشعار راتب" : "Salary Alert"}</span>
                </Button>
              </div>
            </div>
          ) : null}
        </aside>

        {/* المحتوى الرئيسي: 4 بطاقات KPI + التبويبات */}
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isAr ? "الراتب الشهري" : "Monthly Salary"}
              </p>
              <p className="mt-1 font-mono text-base font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                {data.canViewSalary
                  ? `${toSystemDigits(money(stats.baseSalary))} ${currencySymbol}`
                  : "•••"}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {stats.activeContract
                  ? isAr
                    ? "راتب أساسي نشط"
                    : "Active rate"
                  : isAr
                    ? "لا يوجد عقد نشط"
                    : "No active contract"}
              </p>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isAr ? "رصيد السلف المتبقي" : "Advances Balance"}
              </p>
              <p className="mt-1 font-mono text-base font-black tabular-nums text-amber-600 dark:text-amber-400">
                {toSystemDigits(money(stats.outstandingAdvances))} {currencySymbol}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {toSystemDigits(String(stats.activeLoansCount))}{" "}
                {isAr ? "سلفة / قرض نشط" : "active advances"}
              </p>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t("hr.employees.tab_contracts")}
              </p>
              <p className="mt-1 font-mono text-base font-black tabular-nums text-foreground">
                {toSystemDigits(String(stats.contractsCount))}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {employee.department_name ?? (isAr ? "عام" : "General")}
              </p>
            </div>

            <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t("hr.employees.status")}
              </p>
              <div className="mt-1.5">
                <StatusBadge tone={STATUS_TONE[employee.status]}>
                  {t(`hr.employees.status_${employee.status.toLowerCase()}`)}
                </StatusBadge>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {employee.branch_name ?? (isAr ? "الفرع الرئيسي" : "Main branch")}
              </p>
            </div>
          </div>

          <SegmentedTabs
            value={tab}
            onChange={setTab}
            items={[
              { value: "profile", label: t("hr.employees.tab_profile") },
              { value: "contracts", label: t("hr.employees.tab_contracts") },
              { value: "salary", label: t("hr.employees.tab_salary") },
              { value: "account", label: t("hr.employees.tab_account") },
              { value: "attendance", label: t("hr.employees.tab_attendance") },
              { value: "leaves", label: t("hr.employees.tab_leaves") },
              { value: "loans", label: t("hr.employees.tab_loans") },
              { value: "documents", label: t("hr.employees.tab_documents") },
              { value: "assets", label: t("hr.employees.tab_assets") },
            ]}
          />

          {tab === "profile" ? <ProfileTab data={data} /> : null}
          {tab === "contracts" ? <ContractsTab employeeId={employeeId} /> : null}
          {tab === "salary" ? (
            <SalaryTab employeeId={employeeId} canViewSalary={data.canViewSalary} />
          ) : null}
          {tab === "account" ? <AccountTab employeeId={employeeId} /> : null}
          {tab === "attendance" ? <AttendanceTab employeeId={employeeId} /> : null}
          {tab === "leaves" ? <LeavesTab employeeId={employeeId} /> : null}
          {tab === "loans" ? <LoansTab employeeId={employeeId} /> : null}
          {tab === "documents" ? <DocumentsTab employeeId={employeeId} /> : null}
          {tab === "assets" ? <AssetsTab employeeId={employeeId} /> : null}
        </div>
      </div>

      <EmployeeFormModal open={editOpen} onClose={() => setEditOpen(false)} employee={employee} />

      <EmployeeAdvanceModal
        open={advanceOpen}
        onClose={() => setAdvanceOpen(false)}
        employeeId={employeeId}
        employeeName={employee.full_name_ar}
        employeeCode={employee.employee_code ?? null}
      />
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

/* ============================ تبويبات الملف 360 ============================ */

function SectionList({
  loading,
  error,
  rows,
  empty,
}: {
  loading: boolean;
  error: unknown;
  rows: React.ReactNode;
  empty: boolean;
}) {
  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner />
      </div>
    );
  }
  if (error) {
    return (
      <EmptyState
        title="تعذّر تحميل البيانات"
        description={error instanceof Error ? error.message : undefined}
      />
    );
  }
  if (empty) {
    return <EmptyState title="لا توجد بيانات" />;
  }
  return <div className="panel-elevated -mx-1 overflow-x-auto sm:mx-0">{rows}</div>;
}

function AttendanceTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const from = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
    .toISOString()
    .slice(0, 10);
  const to = new Date().toISOString().slice(0, 10);
  const {
    data: days = [],
    isLoading,
    error,
  } = useHrAttendance({
    from,
    to,
    employee_id: employeeId,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">{t("hr.employees.tab_attendance")}</CardTitle>
      </CardHeader>
      <CardContent>
        <SectionList
          loading={isLoading}
          error={error}
          empty={!days.length}
          rows={
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-start text-muted-foreground">
                  <th className="p-2 text-start">التاريخ</th>
                  <th className="p-2 text-start">الحالة</th>
                  <th className="p-2 text-start">الوردية</th>
                  <th className="p-2 text-end">دقائق العمل</th>
                  <th className="p-2 text-end">تأخير</th>
                  <th className="p-2 text-end">إضافي</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.id} className="border-b last:border-0">
                    <td className="p-2 tabular-nums">{formatFormalDate(d.work_date)}</td>
                    <td className="p-2">
                      <StatusBadge tone="neutral">
                        {t(`hr.attendance.status_${d.status.toLowerCase()}`)}
                      </StatusBadge>
                    </td>
                    <td className="p-2">{d.shift_name ?? "—"}</td>
                    <td className="p-2 text-end tabular-nums">{d.worked_minutes}</td>
                    <td className="p-2 text-end tabular-nums">{d.late_minutes}</td>
                    <td className="p-2 text-end tabular-nums">{d.overtime_minutes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        />
      </CardContent>
    </Card>
  );
}

function LeavesTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const year = new Date().getFullYear();
  const {
    data: balances = [],
    isLoading,
    error,
  } = useHrLeaveBalances({ year, employee_id: employeeId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">
          {t("hr.employees.tab_leaves")} — {year}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <SectionList
          loading={isLoading}
          error={error}
          empty={!balances.length}
          rows={
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="p-2 text-start">نوع الإجازة</th>
                  <th className="p-2 text-end">المستحق</th>
                  <th className="p-2 text-end">مرحّل</th>
                  <th className="p-2 text-end">مستحق حتى الآن</th>
                  <th className="p-2 text-end">مستخدم</th>
                  <th className="p-2 text-end">الرصيد</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((b, i) => (
                  <tr key={`${b.leave_type_id}-${i}`} className="border-b last:border-0">
                    <td className="p-2 font-medium">{b.leave_type_name}</td>
                    <td className="p-2 text-end tabular-nums">{b.entitled_days}</td>
                    <td className="p-2 text-end tabular-nums">{b.carried_forward}</td>
                    <td className="p-2 text-end tabular-nums">{b.accrued_days}</td>
                    <td className="p-2 text-end tabular-nums">{b.used_days}</td>
                    <td className="p-2 text-end font-semibold tabular-nums">{b.balance_days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        />
      </CardContent>
    </Card>
  );
}

function LoansTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data: loans = [], isLoading, error } = useHrLoans({ employee_id: employeeId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">{t("hr.employees.tab_loans")}</CardTitle>
      </CardHeader>
      <CardContent>
        <SectionList
          loading={isLoading}
          error={error}
          empty={!loans.length}
          rows={
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="p-2 text-start">القرض</th>
                  <th className="p-2 text-start">النوع</th>
                  <th className="p-2 text-end">الأصل</th>
                  <th className="p-2 text-end">المسدد</th>
                  <th className="p-2 text-end">المتبقي</th>
                  <th className="p-2 text-start">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{l.loan_number ?? "—"}</td>
                    <td className="p-2">{l.kind === "ADVANCE" ? "سلفة" : "قرض"}</td>
                    <td className="p-2 text-end tabular-nums">{l.principal}</td>
                    <td className="p-2 text-end tabular-nums">{l.recovered_to_date}</td>
                    <td className="p-2 text-end tabular-nums">{l.outstanding}</td>
                    <td className="p-2">
                      <StatusBadge tone={l.status === "ACTIVE" ? "info" : "neutral"}>
                        {l.status}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        />
      </CardContent>
    </Card>
  );
}

function DocumentsTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data: documents = [], isLoading, error } = useHrDocuments({ employee_id: employeeId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">{t("hr.employees.tab_documents")}</CardTitle>
      </CardHeader>
      <CardContent>
        <SectionList
          loading={isLoading}
          error={error}
          empty={!documents.length}
          rows={
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="p-2 text-start">النوع</th>
                  <th className="p-2 text-start">الرقم</th>
                  <th className="p-2 text-start">الإصدار</th>
                  <th className="p-2 text-start">الانتهاء</th>
                  <th className="p-2 text-start">المتبقي</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => (
                  <tr key={d.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{d.document_type_name}</td>
                    <td className="p-2" dir="ltr">
                      {d.document_number ?? "—"}
                    </td>
                    <td className="p-2 tabular-nums">
                      {d.issued_date ? formatFormalDate(d.issued_date) : "—"}
                    </td>
                    <td className="p-2 tabular-nums">
                      {d.expiry_date ? formatFormalDate(d.expiry_date) : "—"}
                    </td>
                    <td className="p-2">
                      {d.days_to_expiry == null ? (
                        "—"
                      ) : (
                        <StatusBadge
                          tone={
                            d.days_to_expiry < 0
                              ? "danger"
                              : d.days_to_expiry <= 30
                                ? "warning"
                                : "success"
                          }
                        >
                          {d.days_to_expiry} يوم
                        </StatusBadge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        />
      </CardContent>
    </Card>
  );
}

function AssetsTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data: assets = [], isLoading, error } = useHrAssets({ employee_id: employeeId });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section">{t("hr.employees.tab_assets")}</CardTitle>
      </CardHeader>
      <CardContent>
        <SectionList
          loading={isLoading}
          error={error}
          empty={!assets.length}
          rows={
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="p-2 text-start">العهدة</th>
                  <th className="p-2 text-start">الرمز</th>
                  <th className="p-2 text-start">الاستلام</th>
                  <th className="p-2 text-start">الإرجاع</th>
                  <th className="p-2 text-start">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{a.asset_name}</td>
                    <td className="p-2" dir="ltr">
                      {a.asset_code ?? "—"}
                    </td>
                    <td className="p-2 tabular-nums">{formatFormalDate(a.assigned_date)}</td>
                    <td className="p-2 tabular-nums">
                      {a.returned_date ? formatFormalDate(a.returned_date) : "—"}
                    </td>
                    <td className="p-2">
                      <StatusBadge tone={a.status === "RETURNED" ? "neutral" : "info"}>
                        {a.status}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        />
      </CardContent>
    </Card>
  );
}

/* ============================ كشف حساب الموظف ============================ */

function AccountTab({ employeeId }: { employeeId: string }) {
  const { t } = useI18n();
  const { data: loans = [], isLoading, error } = useHrLoans({ employee_id: employeeId });

  const totals = loans.reduce(
    (acc, l) => {
      acc.principal += l.principal;
      acc.recovered += l.recovered_to_date;
      acc.outstanding += l.outstanding;
      return acc;
    },
    { principal: 0, recovered: 0, outstanding: 0 },
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label={t("hr.account.total_taken")} value={totals.principal} />
        <Summary label={t("hr.account.total_repaid")} value={totals.recovered} tone="success" />
        <Summary label={t("hr.account.remaining")} value={totals.outstanding} tone="warning" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-section">
            <span>{t("hr.account.title")}</span>
            <Button asChild variant="outline" size="sm">
              <Link to="/hr/payroll/adjustments">
                <Plus className="size-4" />
                {t("hr.account.add_adjustment")}
              </Link>
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SectionList
            loading={isLoading}
            error={error}
            empty={!loans.length}
            rows={
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="p-2 text-start">{t("hr.account.reference")}</th>
                    <th className="p-2 text-start">{t("hr.account.kind")}</th>
                    <th className="p-2 text-end">{t("hr.account.amount")}</th>
                    <th className="p-2 text-end">{t("hr.account.repaid")}</th>
                    <th className="p-2 text-end">{t("hr.account.remaining")}</th>
                    <th className="p-2 text-start">{t("common.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {loans.map((l) => (
                    <tr key={l.id} className="border-b last:border-0">
                      <td className="p-2 font-medium" dir="ltr">
                        {l.loan_number ?? "—"}
                      </td>
                      <td className="p-2">
                        {l.kind === "ADVANCE" ? t("hr.account.advance") : t("hr.account.loan")}
                      </td>
                      <td className="p-2 text-end tabular-nums">
                        {formatSystemNumber(l.principal)}
                      </td>
                      <td className="p-2 text-end tabular-nums">
                        {formatSystemNumber(l.recovered_to_date)}
                      </td>
                      <td className="p-2 text-end font-semibold tabular-nums">
                        {formatSystemNumber(l.outstanding)}
                      </td>
                      <td className="p-2">
                        <StatusBadge
                          tone={
                            l.status === "SETTLED"
                              ? "success"
                              : l.status === "ACTIVE"
                                ? "info"
                                : "neutral"
                          }
                        >
                          {l.status}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}

function Summary({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "success" | "warning";
}) {
  const color =
    tone === "success" ? "text-emerald-600" : tone === "warning" ? "text-amber-600" : "";
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-caption text-muted-foreground">{label}</p>
        <p className={`mt-1 text-lg font-semibold tabular-nums ${color}`}>
          {formatSystemNumber(value)}
        </p>
      </CardContent>
    </Card>
  );
}
