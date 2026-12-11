import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  Banknote,
  BriefcaseBusiness,
  Building2,
  Mail,
  Phone,
  Plus,
  Users,
  Wallet,
} from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/status-badge";
import type { DataTableColumn } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { PrimaryAction } from "@/components/ui/primary-action";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
} from "@/components/ui/table-toolbar";
import { VortexMetricCard } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrDepartments } from "@/hooks/use-hr";
import type { EmploymentStatus, HrEmployee } from "@/lib/hr/types";
import { EmployeeFormModal } from "@/components/hr/employee-form-modal";

export const Route = createFileRoute("/_app/hr/employees")({
  head: () => ({ meta: [{ title: "الموظفون — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <EmployeesRouteContent />
    </ModuleGuard>
  ),
});

/** مسار أب لملف الموظف /hr/employees/$employeeId — بدون Outlet يبقى السجل معروضًا. */
function EmployeesRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/hr/employees") return <Outlet />;
  return <EmployeesPage />;
}

const STATUS_TONE: Record<EmploymentStatus, NonNullable<StatusBadgeProps["tone"]>> = {
  DRAFT: "neutral",
  ACTIVE: "success",
  ON_LEAVE: "warning",
  SUSPENDED: "warning",
  TERMINATED: "danger",
};

function statusLabel(t: (key: string) => string, status: EmploymentStatus) {
  return t(`hr.employees.status_${status.toLowerCase()}`);
}

/** شريط البطاقة الجانبي — نفس عقد بطاقة العميل (حالة الموظف). */
function accentClass(row: HrEmployee) {
  if (row.status === "TERMINATED") return "border-r-4 border-r-rose-500 hover:border-rose-500/50";
  if (row.status === "ON_LEAVE" || row.status === "SUSPENDED")
    return "border-r-4 border-r-amber-500 hover:border-amber-500/50";
  if (row.status === "DRAFT") return "border-r-4 border-r-muted-foreground/40 hover:border-border";
  return "border-r-4 border-r-primary hover:border-primary/50";
}

function statusMeta(t: (k: string) => string, status: EmploymentStatus) {
  const tone = STATUS_TONE[status];
  const bar =
    status === "TERMINATED"
      ? "bg-rose-500"
      : status === "ON_LEAVE" || status === "SUSPENDED"
        ? "bg-amber-500"
        : status === "DRAFT"
          ? "bg-muted-foreground/50"
          : "bg-primary";
  const toneClass =
    tone === "danger"
      ? "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400"
      : tone === "warning"
        ? "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400"
        : tone === "success"
          ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400"
          : "bg-muted text-muted-foreground border-border/60";
  return { bar, toneClass, label: statusLabel(t, status) };
}

function EmployeesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EmploymentStatus | "">("");
  const [departmentId, setDepartmentId] = useState("");
  const [open, setOpen] = useState(false);
  const [advanceFor, setAdvanceFor] = useState<HrEmployee | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("hr-employees", "cards");

  const filters = useMemo(
    () => ({
      search: search.trim() || undefined,
      status: status || undefined,
      department_id: departmentId || undefined,
    }),
    [search, status, departmentId],
  );

  const { data, isLoading, error, refetch } = useHrEmployees(filters);
  const { data: departments = [] } = useHrDepartments();

  const rows = data?.employees ?? [];
  const canViewSalary = data?.canViewSalary ?? false;

  const columns: DataTableColumn<HrEmployee>[] = [
    {
      key: "name",
      header: t("hr.employees.name_ar"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <PartyAvatar name={row.full_name_ar} className="size-8 text-[10px]" />
          <div className="min-w-0">
            <p className="truncate font-medium">{row.full_name_ar}</p>
            <p className="truncate text-caption text-muted-foreground">
              {row.employee_code ?? "—"}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "department",
      header: t("hr.employees.department"),
      hideBelow: "md",
      cell: (row) => row.department_name ?? t("hr.common.none"),
    },
    {
      key: "position",
      header: t("hr.employees.position"),
      hideBelow: "lg",
      cell: (row) => row.position_name ?? t("hr.common.none"),
    },
    {
      key: "branch",
      header: t("hr.employees.branch"),
      hideBelow: "lg",
      cell: (row) => row.branch_name ?? t("hr.common.none"),
    },
    {
      key: "phone",
      header: t("hr.employees.phone"),
      hideBelow: "lg",
      cell: (row) => row.phone ?? t("hr.common.none"),
    },
    {
      key: "status",
      header: t("hr.employees.status"),
      align: "center",
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.status]}>{statusLabel(t, row.status)}</StatusBadge>
      ),
    },
  ];

  const activeCount = rows.filter((r) => r.status === "ACTIVE").length;
  const onLeaveCount = rows.filter((r) => r.status === "ON_LEAVE").length;
  const departmentCount = new Set(rows.map((r) => r.department_id).filter(Boolean)).size;

  const openEmployee = (row: HrEmployee) =>
    void navigate({ to: "/hr/employees/$employeeId", params: { employeeId: row.id } });

  const filterDefinitions: FilterDefinition[] = [
    {
      key: "status",
      label: t("hr.employees.status"),
      type: "select",
      options: (["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED", "DRAFT"] as const).map((s) => ({
        value: s,
        label: statusLabel(t, s),
      })),
    },
    {
      key: "department",
      label: t("hr.employees.department"),
      type: "select",
      options: departments.map((d) => ({ value: d.id, label: d.name_ar })),
    },
  ];

  const filterValues: FilterValues = {
    status: status || undefined,
    department: departmentId || undefined,
  };

  return (
    <div className="space-y-5">
      <PageHeader title={t("hr.employees.title")} subtitle={t("hr.employees.subtitle")} />

      {/* KPI — بطاقات فورتكس المستخدمة في العملاء والموردين */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={t("hr.employees.kpi_total")}
          value={rows.length}
          type="count"
          currency=""
          subtitle={`${activeCount} ${t("hr.employees.kpi_active")}`}
          icon={<Users className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={t("hr.employees.kpi_departments")}
          value={departmentCount}
          type="count"
          currency=""
          subtitle={t("hr.employees.kpi_departments_hint")}
          icon={<Building2 className="size-4 text-sky-500" />}
          tone="default"
        />
        <VortexMetricCard
          title={t("hr.employees.kpi_on_leave")}
          value={onLeaveCount}
          type="count"
          currency=""
          subtitle={t("hr.employees.kpi_on_leave_hint")}
          icon={<BriefcaseBusiness className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={t("hr.employees.kpi_salary_access")}
          value={canViewSalary ? 1 : 0}
          type="count"
          currency=""
          subtitle={
            canViewSalary ? t("hr.employees.kpi_salary_yes") : t("hr.employees.kpi_salary_no")
          }
          icon={<Wallet className="size-4 text-emerald-500" />}
          tone={canViewSalary ? "success" : "default"}
        />
      </div>

      <RecordsView<HrEmployee>
        toolbar={
          <TableToolbar
            sticky={false}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: t("hr.employees.search"),
              resultCount: rows.length,
            }}
            filters={{
              definitions: filterDefinitions,
              values: filterValues,
              onValueChange: (values) => {
                setStatus((values.status as EmploymentStatus) ?? "");
                setDepartmentId((values.department as string) ?? "");
              },
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            action={
              <PrimaryAction
                label={t("hr.employees.new")}
                icon={<Plus />}
                onClick={() => setOpen(true)}
              />
            }
          />
        }
        rows={rows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        columns={columns}
        cardsGridClassName="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-4"
        onRowClick={openEmployee}
        empty={{
          icon: <Users />,
          title: t("hr.employees.empty"),
          description: t("hr.employees.empty_hint"),
          action: (
            <Button size="sm" icon={<Plus />} onClick={() => setOpen(true)}>
              {t("hr.employees.new")}
            </Button>
          ),
        }}
        renderCard={(row, i) => {
          const meta = statusMeta(t, row.status);
          return (
            <div
              role="button"
              tabIndex={0}
              aria-label={`${t("common.view")} ${row.full_name_ar}`}
              onClick={() => openEmployee(row)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openEmployee(row);
                }
              }}
              style={{ animationDelay: `${i * 30}ms` }}
              className={`card-mullak group relative flex h-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-border/80 p-3 transition-all duration-200 hover:shadow-md animate-in fade-in slide-in-from-bottom-2 sm:p-4.5 ${accentClass(
                row,
              )}`}
            >
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-[11px] ${meta.toneClass}`}
                >
                  <span className={`size-1.5 rounded-full ${meta.bar}`} />
                  {meta.label}
                </span>
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    row.status === "ACTIVE"
                      ? "bg-emerald-500 ring-2 ring-emerald-500/20"
                      : "bg-muted-foreground/40"
                  }`}
                />
              </div>

              <div className="mb-2 flex min-w-0 items-center gap-2">
                <PartyAvatar name={row.full_name_ar} className="size-9 shrink-0 text-xs" />
                <div className="min-w-0">
                  <h4 className="line-clamp-2 min-w-0 text-xs font-bold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-sm">
                    {row.full_name_ar}
                  </h4>
                  <p className="truncate text-[10px] text-muted-foreground" dir="ltr">
                    {row.employee_code ?? "—"}
                  </p>
                </div>
              </div>

              <div className="mb-2.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                {row.phone && (
                  <span
                    className="inline-flex max-w-[130px] items-center gap-1 truncate rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.5 font-mono"
                    dir="ltr"
                  >
                    <Phone className="size-2 shrink-0" />
                    <span className="truncate">{row.phone}</span>
                  </span>
                )}
                {row.department_name && (
                  <span className="inline-flex max-w-[130px] items-center gap-1 truncate rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.5">
                    <Building2 className="size-2 shrink-0" />
                    <span className="truncate">{row.department_name}</span>
                  </span>
                )}
                {row.email && (
                  <span
                    className="inline-flex max-w-[150px] items-center gap-1 truncate rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.5"
                    dir="ltr"
                  >
                    <Mail className="size-2 shrink-0" />
                    <span className="truncate">{row.email}</span>
                  </span>
                )}
              </div>

              <div
                className="mt-auto flex items-center justify-between gap-1.5 border-t border-border/60 pt-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  <p className="text-[9px] font-medium text-muted-foreground sm:text-[10px]">
                    {row.position_name ?? t("hr.employees.position")}
                  </p>
                  <p className="truncate font-mono text-xs font-bold tracking-tight text-foreground sm:text-sm">
                    {row.branch_name ?? t("hr.common.none")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <IconButton
                    size="sm"
                    variant="outline"
                    tooltip
                    round
                    ariaLabel={t("hr.advance.title")}
                    icon={<Banknote className="size-3.5" />}
                    onClick={() => setAdvanceFor(row)}
                  />
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(row) => {
          const meta = statusMeta(t, row.status);
          return (
            <div className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl p-3.5 transition-all hover:border-primary/40 sm:flex-row sm:items-center sm:px-4 sm:py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden
                  className={`h-10 w-1.5 shrink-0 rounded-full transition-all duration-300 ${meta.bar}`}
                />
                <PartyAvatar name={row.full_name_ar} className="size-10 shrink-0 text-sm" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="truncate text-sm font-bold text-foreground transition-colors group-hover:text-primary">
                      {row.full_name_ar}
                    </h4>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${meta.toneClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span className="font-mono text-[11px]" dir="ltr">
                      {row.employee_code ?? "—"}
                    </span>
                    {row.department_name && <span className="truncate">{row.department_name}</span>}
                    {row.phone && (
                      <span className="flex items-center gap-1 font-mono text-[11px]" dir="ltr">
                        <Phone className="size-3 shrink-0 text-muted-foreground" />
                        {row.phone}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {row.position_name ?? t("hr.common.none")}
                </span>
                <IconButton
                  size="sm"
                  variant="outline"
                  tooltip
                  round
                  ariaLabel={t("hr.advance.title")}
                  icon={<Banknote className="size-3.5" />}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAdvanceFor(row);
                  }}
                />
              </div>
            </div>
          );
        }}
      />

      <EmployeeFormModal open={open} onClose={() => setOpen(false)} />

      <EmployeeAdvanceModal
        open={Boolean(advanceFor)}
        onClose={() => setAdvanceFor(null)}
        employeeId={advanceFor?.id ?? null}
        employeeName={advanceFor?.full_name_ar ?? ""}
        employeeCode={advanceFor?.employee_code ?? null}
      />
    </div>
  );
}
