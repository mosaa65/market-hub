import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Users, Banknote } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { ListPage } from "@/components/ui/list-page";
import type { DataTableColumn } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/status-badge";
import { RecordIdentityCell } from "@/components/ui/record-identity-cell";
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

function EmployeesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EmploymentStatus | "">("");
  const [departmentId, setDepartmentId] = useState("");
  const [open, setOpen] = useState(false);
  const [advanceFor, setAdvanceFor] = useState<HrEmployee | null>(null);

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
        <RecordIdentityCell
          number={row.employee_code ?? row.full_name_ar}
          date={row.hire_date}
          badge={<span className="text-caption text-muted-foreground">{row.full_name_ar}</span>}
        />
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
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton
            ariaLabel={t("hr.advance.title")}
            icon={<Banknote className="size-4" />}
            onClick={(e) => {
              e.stopPropagation();
              setAdvanceFor(row);
            }}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.employees.title")}
        subtitle={t("hr.employees.subtitle")}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("hr.employees.new")}
          </Button>
        }
      />

      <ListPage
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error instanceof Error ? error : null}
        onRetry={() => void refetch()}
        onRowClick={(row) =>
          void navigate({ to: "/hr/employees/$employeeId", params: { employeeId: row.id } })
        }
        search={{
          value: search,
          onValueChange: setSearch,
          placeholder: t("hr.employees.search"),
        }}
        filters={{
          definitions: [
            {
              key: "status",
              label: t("hr.employees.status"),
              type: "select",
              options: (["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED", "DRAFT"] as const).map(
                (s) => ({ value: s, label: statusLabel(t, s) }),
              ),
            },
            {
              key: "department",
              label: t("hr.employees.department"),
              type: "select",
              options: departments.map((d) => ({ value: d.id, label: d.name_ar })),
            },
          ],
          values: { status: status || undefined, department: departmentId || undefined },
          onValueChange: (values) => {
            setStatus((values.status as EmploymentStatus) ?? "");
            setDepartmentId((values.department as string) ?? "");
          },
        }}
        empty={{
          title: t("hr.employees.empty"),
          description: t("hr.employees.empty_hint"),
          icon: <Users className="size-5" />,
          action: (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              {t("hr.employees.new")}
            </Button>
          ),
        }}
        toolbarEnd={
          canViewSalary ? null : (
            <StatusBadge tone="info">{t("hr.employees.no_salary_access")}</StatusBadge>
          )
        }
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
