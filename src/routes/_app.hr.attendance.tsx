import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CalendarDays, Clock, Save, Upload } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Spinner, EmptyState } from "@/components/ui/feedback";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Input } from "@/components/ui/input";
import { useHrAttendance, useHrAttendanceMutation, useHrShifts } from "@/hooks/use-hr-attendance";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrDepartments } from "@/hooks/use-hr";
import { formatFormalDate } from "@/lib/format-preferences";
import type { AttendanceStatus, HrAttendanceInput } from "@/lib/hr/types";

export const Route = createFileRoute("/_app/hr/attendance")({
  head: () => ({ meta: [{ title: "الحضور والانصراف — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="hr">
      <AttendanceRouteContent />
    </ModuleGuard>
  ),
});

/** مسار أب لصفحة الاستيراد /hr/attendance/import. */
function AttendanceRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/hr/attendance") return <Outlet />;
  return <AttendancePage />;
}

const STATUS_TONE = {
  PRESENT: "success",
  ABSENT: "danger",
  LATE: "warning",
  HALF_DAY: "warning",
  LEAVE: "info",
  HOLIDAY: "neutral",
  REMOTE: "info",
  REST_DAY: "neutral",
} as const;

const ALL_STATUSES: AttendanceStatus[] = [
  "PRESENT",
  "LATE",
  "HALF_DAY",
  "ABSENT",
  "LEAVE",
  "HOLIDAY",
  "REMOTE",
  "REST_DAY",
];

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusLabel(t: (k: string) => string, s: AttendanceStatus) {
  return t(`hr.attendance.status_${s.toLowerCase()}`);
}

interface Draft {
  status: AttendanceStatus;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  overtime_minutes: number;
  check_in: string;
  check_out: string;
  notes: string;
  dirty: boolean;
}

function AttendancePage() {
  const { t } = useI18n();
  const [date, setDate] = useState(todayKey());
  const [departmentId, setDepartmentId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  const filters = useMemo(
    () => ({ from: date, to: date, department_id: departmentId || undefined }),
    [date, departmentId],
  );

  const { data: days = [], isLoading } = useHrAttendance(filters);
  const { data: employeesData } = useHrEmployees({ status: "ACTIVE" });
  const { data: departments = [] } = useHrDepartments();
  const { data: shifts = [] } = useHrShifts();
  const save = useHrAttendanceMutation();

  const employees = employeesData?.employees ?? [];
  const byEmployee = new Map(days.map((d) => [d.employee_id, d]));

  const visibleEmployees = departmentId
    ? employees.filter((e) => e.department_id === departmentId)
    : employees;

  function draftFor(employeeId: string): Draft {
    const existing = byEmployee.get(employeeId);
    return (
      drafts[employeeId] ?? {
        status: existing?.status ?? "PRESENT",
        worked_minutes: existing?.worked_minutes ?? 0,
        late_minutes: existing?.late_minutes ?? 0,
        early_minutes: existing?.early_minutes ?? 0,
        overtime_minutes: existing?.overtime_minutes ?? 0,
        check_in: existing?.check_in ?? "",
        check_out: existing?.check_out ?? "",
        notes: existing?.notes ?? "",
        dirty: false,
      }
    );
  }

  function update(employeeId: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({
      ...prev,
      [employeeId]: { ...draftFor(employeeId), ...patch, dirty: true },
    }));
  }

  const dirtyRows = Object.entries(drafts).filter(([, d]) => d.dirty);

  function saveAll() {
    const rows: HrAttendanceInput[] = dirtyRows.map(([employeeId, d]) => ({
      employee_id: employeeId,
      work_date: date,
      status: d.status,
      check_in: d.check_in || null,
      check_out: d.check_out || null,
      worked_minutes: d.worked_minutes,
      late_minutes: d.late_minutes,
      early_minutes: d.early_minutes,
      overtime_minutes: d.overtime_minutes,
      notes: d.notes.trim() || null,
    }));
    if (rows.length === 0) return;
    save.mutate(rows, {
      onSuccess: () => setDrafts({}),
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("hr.attendance.title")}
        subtitle={t("hr.attendance.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline">
              <Link to="/hr/attendance/import">
                <Upload className="size-4" />
                {t("hr.attendance.import")}
              </Link>
            </Button>
            <Button onClick={saveAll} disabled={dirtyRows.length === 0} loading={save.isPending}>
              <Save className="size-4" />
              {t("hr.attendance.save_all")}
              {dirtyRows.length > 0 ? ` (${dirtyRows.length})` : ""}
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="space-y-1">
            <label className="text-caption text-muted-foreground">{t("hr.attendance.date")}</label>
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setDrafts({});
              }}
              dir="ltr"
              className="w-44"
            />
          </div>
          <div className="space-y-1">
            <label className="text-caption text-muted-foreground">
              {t("hr.employees.department")}
            </label>
            <select
              className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">{t("common.all")}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name_ar}
                </option>
              ))}
            </select>
          </div>
          <div className="ms-auto flex items-center gap-2 text-caption text-muted-foreground">
            <CalendarDays className="size-4" />
            {formatFormalDate(date)}
            <StatusBadge tone={dirtyRows.length > 0 ? "warning" : "neutral"}>
              {dirtyRows.length > 0
                ? `${dirtyRows.length} ${t("hr.attendance.pending")}`
                : t("hr.attendance.no_changes")}
            </StatusBadge>
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      ) : visibleEmployees.length === 0 ? (
        <EmptyState
          title={t("hr.employees.empty")}
          description={t("hr.employees.empty_hint")}
          icon={<Clock className="size-5" />}
          variant="page"
        />
      ) : (
        <div className="panel-elevated -mx-1 overflow-x-auto sm:mx-0">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border/70 text-start text-caption text-muted-foreground">
                <th className="p-3 text-start font-medium">{t("hr.attendance.employee")}</th>
                <th className="p-3 text-start font-medium">{t("common.status")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.check_in")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.check_out")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.worked")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.late")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.early")}</th>
                <th className="p-3 text-start font-medium">{t("hr.attendance.overtime")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleEmployees.map((emp) => {
                const d = draftFor(emp.id);
                const existing = byEmployee.get(emp.id);
                return (
                  <tr
                    key={emp.id}
                    className={
                      d.dirty
                        ? "border-b border-border/40 bg-warning/5"
                        : "border-b border-border/40"
                    }
                  >
                    <td className="p-3">
                      <p className="font-medium">{emp.full_name_ar}</p>
                      <p className="text-caption text-muted-foreground">
                        {emp.employee_code} · {emp.department_name ?? "—"}
                      </p>
                    </td>
                    <td className="p-3">
                      <select
                        className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                        value={d.status}
                        onChange={(e) =>
                          update(emp.id, { status: e.target.value as AttendanceStatus })
                        }
                      >
                        {ALL_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {statusLabel(t, s)}
                          </option>
                        ))}
                      </select>
                      {existing && !d.dirty ? (
                        <StatusBadge tone={STATUS_TONE[existing.status]} className="ms-2">
                          {t("common.saved")}
                        </StatusBadge>
                      ) : null}
                    </td>
                    <td className="p-3">
                      <Input
                        type="time"
                        value={d.check_in}
                        onChange={(e) => update(emp.id, { check_in: e.target.value })}
                        dir="ltr"
                        className="w-28"
                      />
                    </td>
                    <td className="p-3">
                      <Input
                        type="time"
                        value={d.check_out}
                        onChange={(e) => update(emp.id, { check_out: e.target.value })}
                        dir="ltr"
                        className="w-28"
                      />
                    </td>
                    <td className="p-3">
                      <QuantityInput
                        value={d.worked_minutes}
                        onValueChange={(v) => update(emp.id, { worked_minutes: v ?? 0 })}
                        decimals={0}
                        min={0}
                        max={1440}
                        className="w-24"
                      />
                    </td>
                    <td className="p-3">
                      <QuantityInput
                        value={d.late_minutes}
                        onValueChange={(v) => update(emp.id, { late_minutes: v ?? 0 })}
                        decimals={0}
                        min={0}
                        max={1440}
                        className="w-20"
                      />
                    </td>
                    <td className="p-3">
                      <QuantityInput
                        value={d.early_minutes}
                        onValueChange={(v) => update(emp.id, { early_minutes: v ?? 0 })}
                        decimals={0}
                        min={0}
                        max={1440}
                        className="w-20"
                      />
                    </td>
                    <td className="p-3">
                      <QuantityInput
                        value={d.overtime_minutes}
                        onValueChange={(v) => update(emp.id, { overtime_minutes: v ?? 0 })}
                        decimals={0}
                        min={0}
                        max={1440}
                        className="w-20"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {shifts.length > 0 ? (
        <p className="text-caption text-muted-foreground">
          {t("hr.shifts.title")}:{" "}
          {shifts
            .filter((s) => s.is_active)
            .map((s) => s.name_ar)
            .join(" · ")}
        </p>
      ) : null}
    </div>
  );
}
