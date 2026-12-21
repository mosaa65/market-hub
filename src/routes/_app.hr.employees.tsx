import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { PhoneText } from "@/components/phone-text";
import { useMemo, useState } from "react";
import {
  Banknote,
  BriefcaseBusiness,
  CheckCircle2,
  Eye,
  Pencil,
  Phone,
  Plus,
  UserX,
  Users,
} from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { EmployeeAdvanceModal } from "@/components/hr/employee-advance-modal";
import { EmployeeAdjustmentModal } from "@/components/hr/employee-adjustment-modal";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/status-badge";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { VortexEmployeeDetailsSheet, VortexMetricCard } from "@/components/vortex-ui";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { HrMoney } from "@/components/hr/hr-money";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { openWhatsAppGated } from "@/lib/communication/send-policy";
import { toSystemDigits } from "@/lib/format-preferences";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";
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

/** شريط البطاقة الجانبي — نفس عقد بطاقة العميل والمورد. */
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

type EmployeeQuickFilter = "all" | "ACTIVE" | "ON_LEAVE" | "SUSPENDED" | "TERMINATED";

function EmployeesPage() {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const navigate = useNavigate();

  const [search, setSearch] = useState("");
  const [quickFilter, setQuickFilter] = useState<EmployeeQuickFilter>("all");
  const [statusFilter, setStatusFilter] = useState<EmploymentStatus | "">("");
  const [sortKey, setSortKey] = useState("name_asc");
  const [sort, setSort] = useState<DataTableSort | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<HrEmployee | null>(null);
  const [editEmployee, setEditEmployee] = useState<HrEmployee | null>(null);
  const [advanceFor, setAdvanceFor] = useState<HrEmployee | null>(null);
  const [adjustmentFor, setAdjustmentFor] = useState<HrEmployee | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("hr-employees", "table");

  const { data, isLoading, error, refetch } = useHrEmployees({});
  const { data: loans = [], isLoading: loansLoading } = useHrLoans(
    selectedEmployee ? { employee_id: selectedEmployee.id } : {},
    { enabled: Boolean(selectedEmployee) },
  );
  const { data: adjustments = [], isLoading: adjustmentsLoading } = useHrPayrollAdjustments({
    enabled: Boolean(selectedEmployee),
  });
  const rows = useMemo(() => data?.employees ?? [], [data]);
  const canViewSalary = data?.canViewSalary ?? false;

  const activeCount = useMemo(() => rows.filter((r) => r.status === "ACTIVE").length, [rows]);
  const onLeaveCount = useMemo(() => rows.filter((r) => r.status === "ON_LEAVE").length, [rows]);
  const suspendedOrDraftCount = useMemo(
    () => rows.filter((r) => r.status === "SUSPENDED" || r.status === "DRAFT").length,
    [rows],
  );
  const terminatedCount = useMemo(
    () => rows.filter((r) => r.status === "TERMINATED").length,
    [rows],
  );

  const openEmployee = (row: HrEmployee) => setSelectedEmployee(row);
  const goToProfile = (row: HrEmployee) =>
    void navigate({ to: "/hr/employees/$employeeId", params: { employeeId: row.id } });

  const openWhatsApp = (row: HrEmployee) => {
    if (!row.phone) return;
    // عبر بوابة الإرسال الموحدة: تحترم قناة واتساب وحدث "رسالة عامة للعميل" من الإعدادات.
    openWhatsAppGated({
      phone: row.phone,
      message: renderMessage(
        buildUnifiedContext({
          event: "general_customer_notice",
          language: isRtl ? "ar" : "en",
          customer: {
            id: row.id,
            name: isRtl ? row.full_name_ar : row.full_name_ar,
            phone: row.phone,
            balance: 0,
          },
        }),
      ).text,
      eventKey: "general_customer_notice",
    });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const effectiveStatus = statusFilter || (quickFilter !== "all" ? quickFilter : "");

    const list = rows.filter((r) => {
      if (effectiveStatus && r.status !== effectiveStatus) return false;
      if (!q) return true;
      return (
        r.full_name_ar.toLowerCase().includes(q) ||
        (r.employee_code ?? "").toLowerCase().includes(q) ||
        (r.phone ?? "").toLowerCase().includes(q) ||
        (r.position_name ?? "").toLowerCase().includes(q) ||
        (r.department_name ?? "").toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      sorted.sort((a, b) => {
        if (sort.key === "name") return a.full_name_ar.localeCompare(b.full_name_ar) * dir;
        if (sort.key === "position")
          return (a.position_name ?? "").localeCompare(b.position_name ?? "") * dir;
        if (sort.key === "salary")
          return ((Number(a.basic_salary) || 0) - (Number(b.basic_salary) || 0)) * dir;
        if (sort.key === "status") return a.status.localeCompare(b.status) * dir;
        return (a.employee_code ?? "").localeCompare(b.employee_code ?? "") * dir;
      });
    } else if (sortKey === "name_desc") {
      sorted.sort((a, b) => b.full_name_ar.localeCompare(a.full_name_ar));
    } else if (sortKey === "code_asc") {
      sorted.sort((a, b) => (a.employee_code ?? "").localeCompare(b.employee_code ?? ""));
    } else {
      sorted.sort((a, b) => a.full_name_ar.localeCompare(b.full_name_ar));
    }
    return sorted;
  }, [rows, search, quickFilter, statusFilter, sort, sortKey]);

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "name_asc", label: isRtl ? "الاسم (أ ← ي)" : "Name (A-Z)" },
      { value: "name_desc", label: isRtl ? "الاسم (ي ← أ)" : "Name (Z-A)" },
      { value: "code_asc", label: isRtl ? "الرمز الوظيفي" : "Employee Code" },
    ],
    [isRtl],
  );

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
  ];

  const filterValues: FilterValues = {
    status: statusFilter || undefined,
  };

  const columns: DataTableColumn<HrEmployee>[] = [
    {
      key: "name",
      header: t("hr.employees.name_ar"),
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2.5 py-0.5">
          <PartyAvatar name={row.full_name_ar} className="size-9 shrink-0 text-xs" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground">{row.full_name_ar}</p>
            <p className="truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
              {row.employee_code ?? "—"}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "position",
      header: t("hr.employees.position"),
      sortable: true,
      hideBelow: "md",
      cell: (row) => (
        <span className="text-xs font-medium text-foreground">
          {row.position_name ?? t("hr.common.none")}
        </span>
      ),
    },
    {
      key: "phone",
      header: t("hr.employees.phone"),
      hideBelow: "lg",
      cell: (row) =>
        row.phone ? (
          <span className="font-mono text-xs text-muted-foreground" dir="ltr">
            <PhoneText phone={row.phone} />
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "salary",
      header: isRtl ? "الراتب الشهري" : "Monthly Salary",
      align: "start",
      sortable: true,
      cell: (row) => (
        <span className="font-mono text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
          {!canViewSalary ? (
            "•••"
          ) : row.basic_salary != null ? (
            <HrMoney amount={Number(row.basic_salary)} />
          ) : (
            "—"
          )}
        </span>
      ),
    },
    {
      key: "status",
      header: t("hr.employees.status"),
      align: "center",
      sortable: true,
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.status]}>{statusLabel(t, row.status)}</StatusBadge>
      ),
    },
    {
      key: "actions",
      header: t("common.actions"),
      align: "end",
      width: "w-[168px]",
      cell: (row) => (
        <div
          className="inline-flex items-center justify-end gap-1 pe-1"
          onClick={(e) => e.stopPropagation()}
        >
          {row.phone && (
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              round
              ariaLabel={isRtl ? "رسالة واتساب" : "WhatsApp"}
              icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
              onClick={() => openWhatsApp(row)}
            />
          )}
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            round
            ariaLabel={t("hr.advance.title")}
            icon={<Banknote className="size-3.5" />}
            onClick={() => setAdvanceFor(row)}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={t("common.edit")}
            icon={<Pencil className="size-3.5" />}
            onClick={() => setEditEmployee(row)}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            round
            ariaLabel={t("common.view")}
            icon={<Eye className="size-3.5" />}
            onClick={() => openEmployee(row)}
          />
        </div>
      ),
    },
  ];

  const activeRatio = rows.length > 0 ? Math.round((activeCount / rows.length) * 100) : 0;

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title={t("hr.employees.title")}
        subtitle={t("hr.employees.subtitle")}
        actions={
          <Button
            variant="primary"
            size="lg"
            icon={<Plus className="size-4" />}
            onClick={() => setCreateOpen(true)}
            className="gap-0 rounded-full px-5 text-sm font-bold shadow-md shadow-primary/25"
          >
            {isRtl ? "إضافة موظف جديد" : "Add new employee"}
          </Button>
        }
      />

      {/* ─── 4 بطاقات مؤشرات فورتكس — مطابقة تماماً للعملاء والموردين ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <VortexMetricCard
          title={t("hr.employees.kpi_total")}
          value={rows.length}
          type="count"
          currency=""
          subtitle={`${toSystemDigits(String(activeCount))} ${t("hr.employees.kpi_active")}`}
          icon={<Users className="size-4 text-primary" />}
          tone="default"
        />
        <VortexMetricCard
          title={isRtl ? "الموظفون النشطون" : "Active Employees"}
          value={activeCount}
          type="count"
          currency=""
          subtitle={
            isRtl
              ? `${toSystemDigits(String(activeRatio))}% من إجمالي الكادر`
              : `${activeRatio}% of workforce`
          }
          icon={<CheckCircle2 className="size-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          title={t("hr.employees.kpi_on_leave")}
          value={onLeaveCount + suspendedOrDraftCount}
          type="count"
          currency=""
          subtitle={
            isRtl
              ? `${toSystemDigits(String(onLeaveCount))} إجازة · ${toSystemDigits(String(suspendedOrDraftCount))} موقوف/مسودة`
              : `${onLeaveCount} on leave · ${suspendedOrDraftCount} suspended/draft`
          }
          icon={<BriefcaseBusiness className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          title={isRtl ? "منتهية خدماتهم" : "Terminated"}
          value={terminatedCount}
          type="count"
          currency=""
          subtitle={isRtl ? "ملفات مؤرشفة / منتهية" : "Archived / offboarded"}
          icon={<UserX className="size-4 text-rose-500" />}
          tone={terminatedCount > 0 ? "danger" : "default"}
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar: Search + Filters + Sort + View Toggle + New Employee ─── */}
      <RecordsView<HrEmployee>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={isRtl ? "ar" : "en"}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: isRtl
                ? "ابحث بالاسم، الرمز الوظيفي، الهاتف أو المسمى..."
                : "Search by name, code, phone or position...",
              resultCount: filtered.length,
            }}
            filters={{
              definitions: filterDefinitions,
              values: filterValues,
              onValueChange: (values) => {
                setStatusFilter((values.status as EmploymentStatus) ?? "");
              },
            }}
            sort={{
              options: sortOptions,
              value: sortKey,
              onValueChange: (value) => {
                setSortKey(value);
                setSort(null);
              },
              label: isRtl ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
          >
            {/* شريط التصفية السريعة الملون — مطابق للعملاء والموردين */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-x-none">
              {[
                {
                  id: "all" as const,
                  label: isRtl ? "الكل" : "All",
                  count: rows.length,
                  active: "border-primary bg-primary text-primary-foreground",
                  idle: "border-border/70 bg-surface/70 text-muted-foreground hover:bg-primary/10 hover:text-primary",
                  badge: "bg-primary/10 text-primary",
                },
                {
                  id: "ACTIVE" as const,
                  label: statusLabel(t, "ACTIVE"),
                  count: activeCount,
                  active: "border-emerald-600 bg-emerald-600 text-white",
                  idle: "border-emerald-500/25 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
                  badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                },
                {
                  id: "ON_LEAVE" as const,
                  label: statusLabel(t, "ON_LEAVE"),
                  count: onLeaveCount,
                  active: "border-amber-600 bg-amber-600 text-white",
                  idle: "border-amber-500/25 bg-amber-500/5 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300",
                  badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                },
                {
                  id: "SUSPENDED" as const,
                  label: statusLabel(t, "SUSPENDED"),
                  count: rows.filter((r) => r.status === "SUSPENDED").length,
                  active: "border-sky-600 bg-sky-600 text-white",
                  idle: "border-sky-500/25 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300",
                  badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                },
                {
                  id: "TERMINATED" as const,
                  label: statusLabel(t, "TERMINATED"),
                  count: terminatedCount,
                  active: "border-rose-600 bg-rose-600 text-white",
                  idle: "border-rose-500/25 bg-rose-500/5 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300",
                  badge: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setQuickFilter(f.id);
                    setStatusFilter("");
                  }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${quickFilter === f.id && !statusFilter ? `${f.active} shadow-xs` : f.idle}`}
                >
                  <span>{f.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${quickFilter === f.id && !statusFilter ? "bg-white/20 text-white" : f.badge}`}
                  >
                    {toSystemDigits(String(f.count))}
                  </span>
                </button>
              ))}
            </div>
          </TableToolbar>
        }
        rows={filtered}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        cardsGridClassName="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4"
        onRowClick={openEmployee}
        empty={{
          icon: <Users />,
          title: t("hr.employees.empty"),
          description: t("hr.employees.empty_hint"),
          action: (
            <Button size="sm" icon={<Plus />} onClick={() => setCreateOpen(true)}>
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
              style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}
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
                  <p className="truncate font-mono text-[10px] text-muted-foreground" dir="ltr">
                    {row.employee_code ?? "—"}
                  </p>
                </div>
              </div>

              <div className="mb-2.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                {row.phone && (
                  <span
                    className="inline-flex max-w-[135px] items-center gap-1 truncate rounded-md border border-border/50 bg-surface-2/70 px-1.5 py-0.5 font-mono"
                    dir="ltr"
                  >
                    <Phone className="size-2.5 shrink-0" />
                    <span className="truncate">
                      <PhoneText phone={row.phone} />
                    </span>
                  </span>
                )}
              </div>

              <div
                className="mt-auto flex items-center justify-between gap-1.5 border-t border-border/60 pt-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  <p className="text-[9px] font-medium text-muted-foreground sm:text-[10px]">
                    {isRtl ? "الراتب الشهري" : "Monthly Salary"}
                  </p>
                  <p className="truncate font-mono text-xs font-bold tracking-tight text-emerald-600 dark:text-emerald-400 sm:text-xs">
                    {!canViewSalary ? (
                      "•••"
                    ) : row.basic_salary != null ? (
                      <HrMoney amount={Number(row.basic_salary)} />
                    ) : (
                      "—"
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {row.phone && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      round
                      ariaLabel={isRtl ? "واتساب" : "WhatsApp"}
                      icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                      onClick={() => openWhatsApp(row)}
                    />
                  )}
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
                    {row.position_name && <span>{row.position_name}</span>}
                    {row.phone && (
                      <span className="flex items-center gap-1 font-mono text-[11px]" dir="ltr">
                        <Phone className="size-3 shrink-0 text-muted-foreground" />
                        <PhoneText phone={row.phone} />
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div
                className="flex shrink-0 items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                {row.phone && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    tooltip
                    round
                    ariaLabel={isRtl ? "واتساب" : "WhatsApp"}
                    icon={<WhatsAppIcon className="size-3.5 text-emerald-600" />}
                    onClick={() => openWhatsApp(row)}
                  />
                )}
                <IconButton
                  size="sm"
                  variant="outline"
                  tooltip
                  round
                  ariaLabel={t("hr.advance.title")}
                  icon={<Banknote className="size-3.5" />}
                  onClick={() => setAdvanceFor(row)}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  round
                  ariaLabel={t("common.edit")}
                  icon={<Pencil className="size-3.5" />}
                  onClick={() => setEditEmployee(row)}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  round
                  ariaLabel={t("common.view")}
                  icon={<Eye className="size-3.5" />}
                  onClick={() => openEmployee(row)}
                />
              </div>
            </div>
          );
        }}
      />

      <VortexEmployeeDetailsSheet
        open={Boolean(selectedEmployee)}
        onOpenChange={(open) => {
          if (!open) setSelectedEmployee(null);
        }}
        employee={selectedEmployee}
        canViewSalary={canViewSalary}
        loans={loans}
        adjustments={adjustments}
        loadingActivity={loansLoading || adjustmentsLoading}
        onViewProfile={() => selectedEmployee && goToProfile(selectedEmployee)}
        onEdit={() => selectedEmployee && setEditEmployee(selectedEmployee)}
        onPayOrAdvance={() => selectedEmployee && setAdvanceFor(selectedEmployee)}
        onBonusOrDeduction={() => selectedEmployee && setAdjustmentFor(selectedEmployee)}
        onWhatsApp={selectedEmployee?.phone ? () => openWhatsApp(selectedEmployee) : undefined}
      />

      <EmployeeFormModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <EmployeeFormModal
        open={Boolean(editEmployee)}
        onClose={() => setEditEmployee(null)}
        employee={editEmployee ?? undefined}
      />

      <EmployeeAdvanceModal
        open={Boolean(advanceFor)}
        onClose={() => setAdvanceFor(null)}
        employeeId={advanceFor?.id ?? null}
        employeeName={advanceFor?.full_name_ar ?? ""}
        employeeCode={advanceFor?.employee_code ?? null}
      />

      <EmployeeAdjustmentModal
        open={Boolean(adjustmentFor)}
        onClose={() => setAdjustmentFor(null)}
        employeeId={adjustmentFor?.id ?? null}
        employeeName={adjustmentFor?.full_name_ar ?? ""}
      />
    </div>
  );
}
