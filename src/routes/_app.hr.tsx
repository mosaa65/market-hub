import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  AlertCircle,
  Building2,
  BriefcaseBusiness,
  CalendarClock,
  FileWarning,
  HandCoins,
  Settings2,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner } from "@/components/ui/feedback";
import { useHrDepartments, useHrPositions } from "@/hooks/use-hr";
import { useHrDashboard } from "@/hooks/use-hr-phase7";
import { formatSystemNumber } from "@/lib/format-preferences";

export const Route = createFileRoute("/_app/hr")({
  head: () => ({ meta: [{ title: "الموارد البشرية — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <HrRouteContent />
    </ModuleGuard>
  ),
});

/**
 * مسار /hr هو أب لكل صفحات الموارد البشرية (employees, payroll, ...).
 * عندما يكون المستخدم في المسار الأصل نعرض اللوحة، وإلا نمرّر التحكم للصفحة الابنة
 * عبر <Outlet/> — بدونه يبقى مكوّن اللوحة معروضًا مهما تنقّل المستخدم.
 */
function HrRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/hr") return <Outlet />;
  return <HrDashboard />;
}

function Kpi({
  icon,
  label,
  value,
  loading,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  loading?: boolean;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-caption text-muted-foreground">{label}</p>
          <p className="text-xl font-semibold tabular-nums">
            {loading ? <Spinner size="sm" /> : value}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function HrDashboard() {
  const { t } = useI18n();
  const departments = useHrDepartments();
  const positions = useHrPositions();
  const { data: live, isLoading: liveLoading } = useHrDashboard();

  const deptRows = departments.data ?? [];
  const activeDepartments = deptRows.filter((d) => d.is_active).length;
  const linkedCostCenters = deptRows.filter((d) => d.cost_center_id).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.dashboard.title")}
        subtitle={t("hr.dashboard.subtitle")}
        actions={
          <Button asChild variant="outline">
            <Link to="/hr/settings">
              <Settings2 className="size-4" />
              {t("hr.settings.title")}
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          icon={<Users className="size-5" />}
          label={t("hr.dashboard.active_employees")}
          value={live?.activeEmployees ?? 0}
          loading={liveLoading}
        />
        <Kpi
          icon={<Wallet className="size-5" />}
          label={t("hr.dashboard.payroll_cost")}
          value={formatSystemNumber(live?.payrollCostMonth ?? 0)}
          loading={liveLoading}
        />
        <Kpi
          icon={<CalendarClock className="size-5" />}
          label={t("hr.dashboard.present_today")}
          value={live?.presentToday ?? 0}
          loading={liveLoading}
        />
        <Kpi
          icon={<AlertCircle className="size-5" />}
          label={t("hr.dashboard.pending")}
          value={
            (live?.pendingLeaves ?? 0) + (live?.pendingOvertime ?? 0) + (live?.pendingRuns ?? 0)
          }
          loading={liveLoading}
        />
        <Kpi
          icon={<HandCoins className="size-5" />}
          label={t("hr.dashboard.loans_outstanding")}
          value={formatSystemNumber(live?.loansOutstanding ?? 0)}
          loading={liveLoading}
        />
        <Kpi
          icon={<FileWarning className="size-5" />}
          label={t("hr.dashboard.docs_expiring")}
          value={live?.docsExpiring30d ?? 0}
          loading={liveLoading}
        />
        <Kpi
          icon={<Building2 className="size-5" />}
          label={t("hr.dashboard.departments")}
          value={deptRows.length}
          loading={departments.isLoading}
        />
        <Kpi
          icon={<BriefcaseBusiness className="size-5" />}
          label={t("hr.dashboard.positions")}
          value={(positions.data ?? []).length}
          loading={positions.isLoading}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-section">{t("hr.dashboard.next")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("hr.dashboard.next_hint")}</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link to="/hr/employees">
                  <Users className="size-4" />
                  {t("hr.employees.title")}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/hr/departments">
                  <Building2 className="size-4" />
                  {t("hr.departments.title")}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/hr/positions">
                  <BriefcaseBusiness className="size-4" />
                  {t("hr.positions.title")}
                </Link>
              </Button>
            </div>
            <StatusBadge tone="info">{t("hr.common.phase_note")}</StatusBadge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-section">{t("hr.departments.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            {departments.isLoading ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : deptRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("hr.departments.empty")}</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {deptRows.slice(0, 6).map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="truncate">{d.name_ar}</span>
                    <span className="flex items-center gap-2">
                      {d.cost_center_name ? (
                        <span className="text-caption text-muted-foreground">
                          {d.cost_center_name}
                        </span>
                      ) : null}
                      <StatusBadge tone={d.is_active ? "success" : "neutral"}>
                        {d.is_active ? t("hr.common.active") : t("hr.common.inactive")}
                      </StatusBadge>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
