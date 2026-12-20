import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Copy,
  Download,
  Library,
  Lock,
  Pencil,
  Plus,
  Power,
  Scale,
  Trash2,
  Workflow,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { VortexMetricCard } from "@/components/vortex-ui";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { confirmAction } from "@/components/ui/confirm-host";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import type { FilterDefinition, FilterValues } from "@/components/ui/table-toolbar";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  UNIT_DIMENSION_META,
  UNIT_DIMENSION_ORDER,
  type UnitDimensionCode,
} from "@/components/products/unit-dimensions";
import { UnitFormDialog, type UnitFormMode } from "@/components/units/unit-form-dialog";
import {
  UNIT_ROLE_META,
  UNIT_ROLE_ORDER,
  UNITS_QUERY_KEY,
  UNIT_USAGE_QUERY_KEY,
  compareUnits,
  describeUnitAgainstReference,
  dimensionOf,
  explainUnitError,
  fetchUnitUsage,
  fetchUnitsRegistry,
  invalidateUnitQueries,
  findDuplicateUnitIds,
  isStandardDimension,
  isUnitActive,
  normalizeUnitText,
  referenceUnitOf,
  setUnitsActive,
  unitLabel,
  unitRole,
  unitSecondaryLabel,
  type UnitRecord,
  type UnitRole,
} from "@/lib/units/unit-registry";

export const Route = createFileRoute("/_app/units")({
  head: () => ({ meta: [{ title: "وحدات القياس — فورتيكس ERP" }] }),
  component: UnitsPage,
});

type StatusFilter = "all" | "active" | "inactive" | "used" | "duplicates";
type DimensionFilter = UnitDimensionCode | "ALL";

const SORT_KEYS = ["structure", "name", "factor", "usage", "status"] as const;

function UnitsPage() {
  const { lang } = useI18n();
  const ar = lang !== "en";
  const tr = (a: string, e: string) => (ar ? a : e);
  const qc = useQueryClient();
  const breakpoint = useBreakpoint();
  const horizontalScroll = breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const {
    data: units = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: UNITS_QUERY_KEY,
    queryFn: fetchUnitsRegistry,
    staleTime: 30_000,
  });
  const { data: usage = {} } = useQuery({
    queryKey: UNIT_USAGE_QUERY_KEY,
    queryFn: fetchUnitUsage,
    staleTime: 30_000,
  });

  const [viewMode, setViewMode] = usePersistedViewMode("units", "table");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [dimension, setDimension] = useState<DimensionFilter>("ALL");
  const [filters, setFilters] = useState<FilterValues>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortKey, setSortKey] = useState("");
  const [sortOpen, setSortOpen] = useState(false);
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    open: boolean;
    editing: UnitRecord | null;
    mode?: UnitFormMode;
    dimension?: UnitDimensionCode | null;
  }>({ open: false, editing: null });

  const duplicates = useMemo(() => findDuplicateUnitIds(units), [units]);
  const usageOf = (unit: UnitRecord) => usage[unit.id] ?? 0;

  /* ── الإحصاءات ─────────────────────────────────────────────── */
  const stats = useMemo(() => {
    const active = units.filter(isUnitActive);
    return {
      total: units.length,
      active: active.length,
      inactive: units.length - active.length,
      derived: units.filter((u) => unitRole(u) === "derived").length,
      packaging: units.filter((u) => ["packaging", "custom"].includes(unitRole(u))).length,
      used: units.filter((u) => (usage[u.id] ?? 0) > 0).length,
      duplicates: duplicates.size,
    };
  }, [units, usage, duplicates]);

  const dimensionStats = useMemo(
    () =>
      UNIT_DIMENSION_ORDER.map((code) => {
        const rows = units.filter((u) => dimensionOf(u) === code);
        return {
          code,
          total: rows.length,
          active: rows.filter(isUnitActive).length,
          reference: isStandardDimension(code) ? referenceUnitOf(code, units) : undefined,
        };
      }).filter((d) => d.total > 0 || isStandardDimension(d.code)),
    [units],
  );

  /* ── الفلترة والترتيب ───────────────────────────────────────── */
  const filterDefinitions: FilterDefinition[] = [
    {
      key: "role",
      label: tr("دور الوحدة", "Unit role"),
      type: "select",
      options: UNIT_ROLE_ORDER.map((role) => ({
        value: role,
        label: ar ? UNIT_ROLE_META[role].labelAr : UNIT_ROLE_META[role].labelEn,
      })),
    },
    {
      key: "source",
      label: tr("المصدر", "Source"),
      type: "select",
      options: [
        { value: "system", label: tr("كتالوج النظام", "System catalogue") },
        { value: "user", label: tr("أنشأها المستخدم", "Created by you") },
      ],
    },
    {
      key: "base",
      label: tr("وحدة الأساس", "Base unit"),
      type: "select",
      options: [
        { value: "yes", label: tr("تصلح أساسًا للمخزون", "Base eligible") },
        { value: "no", label: tr("لا تصلح أساسًا", "Not base eligible") },
      ],
    },
    {
      key: "usage",
      label: tr("الاستخدام", "Usage"),
      type: "select",
      options: [
        { value: "used", label: tr("مستخدمة في أصناف", "Used by items") },
        { value: "unused", label: tr("غير مستخدمة", "Unused") },
      ],
    },
  ];
  const activeFilterCount = Object.values(filters).filter((v) => v != null && v !== "").length;

  const sortOptions = [
    {
      value: "structure",
      label: tr("حسب النوع والمرجع (افتراضي)", "By type & reference (default)"),
    },
    { value: "name", label: tr("الاسم أبجديًا", "Name A–Z") },
    { value: "factor", label: tr("المعامل من الأصغر", "Factor ascending") },
    { value: "usage", label: tr("الأكثر استخدامًا", "Most used") },
    { value: "status", label: tr("المفعّلة أولاً", "Active first") },
  ];

  const scoped = useMemo(
    () => (dimension === "ALL" ? units : units.filter((u) => dimensionOf(u) === dimension)),
    [units, dimension],
  );

  const rows = useMemo(() => {
    const q = normalizeUnitText(query);
    const fRole = filters.role as string | undefined;
    const fSource = filters.source as string | undefined;
    const fBase = filters.base as string | undefined;
    const fUsage = filters.usage as string | undefined;
    const filtered = scoped.filter((u) => {
      const used = (usage[u.id] ?? 0) > 0;
      if (status === "active" && !isUnitActive(u)) return false;
      if (status === "inactive" && isUnitActive(u)) return false;
      if (status === "used" && !used) return false;
      if (status === "duplicates" && !duplicates.has(u.id)) return false;
      if (fRole && unitRole(u) !== fRole) return false;
      if (fSource === "system" && !u.is_system) return false;
      if (fSource === "user" && u.is_system) return false;
      if (fBase === "yes" && u.is_base_eligible === false) return false;
      if (fBase === "no" && u.is_base_eligible !== false) return false;
      if (fUsage === "used" && !used) return false;
      if (fUsage === "unused" && used) return false;
      if (!q) return true;
      return [u.name_ar, u.name, u.short_name].some((v) => normalizeUnitText(v).includes(q));
    });
    const key = (SORT_KEYS as readonly string[]).includes(sortKey) ? sortKey : "structure";
    const sorted = [...filtered];
    if (key === "name")
      sorted.sort((a, b) => unitLabel(a, ar).localeCompare(unitLabel(b, ar), ar ? "ar" : "en"));
    else if (key === "factor")
      sorted.sort(
        (a, b) =>
          (Number(a.factor_to_reference) || Number.MAX_SAFE_INTEGER) -
          (Number(b.factor_to_reference) || Number.MAX_SAFE_INTEGER),
      );
    else if (key === "usage")
      sorted.sort((a, b) => (usage[b.id] ?? 0) - (usage[a.id] ?? 0) || compareUnits(a, b));
    else if (key === "status")
      sorted.sort(
        (a, b) => Number(isUnitActive(b)) - Number(isUnitActive(a)) || compareUnits(a, b),
      );
    else sorted.sort(compareUnits);
    return sorted;
  }, [scoped, query, status, filters, sortKey, usage, duplicates, ar]);

  /* ── الأفعال ─────────────────────────────────────────────────── */
  const markBusy = (ids: string[], on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  async function toggle(unit: UnitRecord, active: boolean) {
    if (!active && usageOf(unit) > 0) {
      toast.error(
        tr(
          `«${unitLabel(unit)}» مستخدمة في ${toSystemDigits(usageOf(unit))} صنف ولا يمكن إلغاء تفعيلها.`,
          `"${unitLabel(unit, false)}" is used by ${usageOf(unit)} items.`,
        ),
      );
      return;
    }
    markBusy([unit.id], true);
    const previous = qc.getQueryData<UnitRecord[]>(UNITS_QUERY_KEY);
    qc.setQueryData<UnitRecord[]>(UNITS_QUERY_KEY, (list) =>
      list?.map((row) => (row.id === unit.id ? { ...row, is_active: active } : row)),
    );
    try {
      await setUnitsActive([unit.id], active);
      invalidateUnitQueries(qc);
    } catch (err) {
      qc.setQueryData(UNITS_QUERY_KEY, previous);
      toast.error(explainUnitError(err, ar));
    } finally {
      markBusy([unit.id], false);
    }
  }

  async function bulkToggle(code: UnitDimensionCode, active: boolean) {
    const targets = units.filter(
      (u) =>
        dimensionOf(u) === code &&
        isUnitActive(u) !== active &&
        (active || (usage[u.id] ?? 0) === 0),
    );
    if (targets.length === 0) return;
    const ids = targets.map((u) => u.id);
    markBusy(ids, true);
    try {
      await setUnitsActive(ids, active);
      invalidateUnitQueries(qc);
      toast.success(
        active
          ? tr(`تم تفعيل ${toSystemDigits(ids.length)} وحدة`, `Activated ${ids.length} units`)
          : tr(
              `تم إلغاء تفعيل ${toSystemDigits(ids.length)} وحدة غير مستخدمة`,
              `Deactivated ${ids.length} unused units`,
            ),
      );
    } catch (err) {
      toast.error(explainUnitError(err, ar));
    } finally {
      markBusy(ids, false);
    }
  }

  async function remove(unit: UnitRecord) {
    const ok = await confirmAction({
      title: tr(`حذف «${unitLabel(unit)}»؟`, `Delete "${unitLabel(unit, false)}"?`),
      description: tr(
        "تُحذف الوحدة نهائيًا. الوحدات المستخدمة أو النظامية لا تُحذف؛ ألغِ تفعيلها بدلاً من ذلك.",
        "The unit is removed permanently. Used or system units cannot be deleted.",
      ),
      confirmLabel: tr("حذف", "Delete"),
      tone: "danger",
    });
    if (!ok) return;
    const { error: err } = await (supabase as any).from("units").delete().eq("id", unit.id);
    if (err) {
      toast.error(explainUnitError(err, ar));
      return;
    }
    invalidateUnitQueries(qc);
    toast.success(tr("تم حذف الوحدة", "Unit deleted"));
  }

  function copy(unit: UnitRecord) {
    const text = `${unitLabel(unit, ar)} (${unit.short_name ?? ""})`;
    void navigator.clipboard?.writeText(text);
    setCopiedId(unit.id);
    window.setTimeout(() => setCopiedId((id) => (id === unit.id ? null : id)), 1400);
  }

  function exportCsv() {
    const header = [
      "name_ar",
      "name",
      "short_name",
      "dimension",
      "role",
      "factor_to_reference",
      "active",
      "system",
      "items",
    ];
    const lines = rows.map((u) =>
      [
        u.name_ar ?? "",
        u.name,
        u.short_name ?? "",
        dimensionOf(u),
        unitRole(u),
        u.factor_to_reference ?? "",
        isUnitActive(u) ? "1" : "0",
        u.is_system ? "1" : "0",
        usage[u.id] ?? 0,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob(["\uFEFF" + [header.join(","), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "units.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  const openCreate = (mode: UnitFormMode, dim?: UnitDimensionCode | null) =>
    setDialog({
      open: true,
      editing: null,
      mode,
      dimension: dim ?? (dimension === "ALL" ? null : dimension),
    });
  const openEdit = (unit: UnitRecord) => setDialog({ open: true, editing: unit });

  const actions = {
    ar,
    usageOf,
    busyIds,
    copiedId,
    duplicates,
    units,
    onToggle: (u: UnitRecord, v: boolean) => void toggle(u, v),
    onEdit: openEdit,
    onDelete: (u: UnitRecord) => void remove(u),
    onCopy: copy,
  };

  /* ── الأعمدة ─────────────────────────────────────────────────── */
  const columns: DataTableColumn<UnitRecord>[] = [
    {
      key: "unit",
      header: tr("الوحدة", "Unit"),
      sortable: true,
      sortValue: (u) => unitLabel(u, ar),
      cell: (u) => <UnitIdentity unit={u} {...actions} />,
    },
    {
      key: "short_name",
      header: tr("الرمز", "Code"),
      sortable: true,
      width: "w-24",
      sortValue: (u) => u.short_name ?? "",
      cell: (u) => <CodeChip value={u.short_name} />,
    },
    {
      key: "dimension",
      header: tr("النوع", "Type"),
      sortable: true,
      hideBelow: "md",
      sortValue: (u) => UNIT_DIMENSION_ORDER.indexOf(dimensionOf(u)),
      cell: (u) => <DimensionChip code={dimensionOf(u)} ar={ar} />,
    },
    {
      key: "role",
      header: tr("الدور", "Role"),
      sortable: true,
      sortValue: (u) => UNIT_ROLE_ORDER.indexOf(unitRole(u)),
      cell: (u) => <RoleBadge role={unitRole(u)} ar={ar} />,
    },
    {
      key: "conversion",
      header: tr("التحويل", "Conversion"),
      hideBelow: "lg",
      sortable: true,
      sortValue: (u) => Number(u.factor_to_reference) || 0,
      cell: (u) => <ConversionText unit={u} units={units} ar={ar} />,
    },
    {
      key: "base",
      header: tr("أساس المخزون", "Base"),
      hideBelow: "lg",
      align: "center",
      cell: (u) =>
        u.is_base_eligible === false || !isStandardDimension(u.dimension_code) ? (
          <span className="text-[11px] text-muted-foreground">—</span>
        ) : (
          <CheckCircle2 className="mx-auto size-4 text-emerald-600" />
        ),
    },
    {
      key: "usage",
      header: tr("الأصناف", "Items"),
      align: "center",
      sortable: true,
      sortValue: (u) => usage[u.id] ?? 0,
      cell: (u) => <UsageCount count={usage[u.id] ?? 0} />,
    },
    {
      key: "active",
      header: tr("التفعيل", "Active"),
      align: "center",
      sortable: true,
      sortValue: (u) => Number(isUnitActive(u)),
      cell: (u) => <ActiveSwitch unit={u} {...actions} />,
    },
    {
      key: "actions",
      header: "",
      align: "end",
      width: "w-24",
      cell: (u) => <RowActions unit={u} {...actions} />,
    },
  ];

  const selectedDim = dimension === "ALL" ? null : dimensionStats.find((d) => d.code === dimension);

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={tr("وحدات القياس", "Units of measure")}
        subtitle={tr(
          "كتالوج النظام جاهز وغير مفعّل؛ فعّل ما تحتاجه، وابنِ وحداتك على الوحدات المرجعية",
          "The system catalogue is ready and inactive; activate what you need and build on reference units",
        )}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openCreate("catalog")}
              className="flex h-10 items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-4 text-xs font-semibold text-primary shadow-xs transition hover:bg-primary/20 active:scale-95"
            >
              <Library className="size-3.5" />
              <span>{tr("تفعيل من الكتالوج", "Activate from catalogue")}</span>
            </button>
            <PrimaryAction
              label={tr("وحدة جديدة", "New unit")}
              icon={<Plus className="size-4" />}
              onClick={() => openCreate("derived")}
            />
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={tr("الوحدات المفعّلة", "Active units")}
          value={stats.active}
          type="count"
          currency={false}
          icon={<Power className="size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
          badge={`${toSystemDigits(stats.active)}/${toSystemDigits(stats.total)}`}
          subtitle={tr("تظهر في قوائم الأصناف والفواتير", "Shown in item and invoice pickers")}
          onClick={() => setStatus(status === "active" ? "all" : "active")}
          highlight={status === "active"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("جاهزة للتفعيل", "Ready to activate")}
          value={stats.inactive}
          type="count"
          currency={false}
          icon={<Library className="size-5" />}
          iconClassName="bg-sky-500/10 text-sky-600 border border-sky-500/20"
          badge={tr("الكتالوج", "Catalogue")}
          subtitle={tr("مضافة من النظام وغير مفعّلة", "Added by the system, inactive")}
          onClick={() => setStatus(status === "inactive" ? "all" : "inactive")}
          highlight={status === "inactive"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("مبنية على مرجع", "Built on reference")}
          value={stats.derived}
          type="count"
          currency={false}
          icon={<Workflow className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={`${toSystemDigits(stats.packaging)} ${tr("تعبئة", "packaging")}`}
          subtitle={tr("وحداتك بمعامل ثابت مثل شوال 50 كجم", "Your fixed-factor units")}
          onClick={() => {
            setFilters((f) => ({ ...f, role: f.role === "derived" ? undefined : "derived" }));
          }}
          highlight={filters.role === "derived"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("مستخدمة في أصناف", "Used by items")}
          value={stats.used}
          type="count"
          currency={false}
          icon={<Boxes className="size-5" />}
          iconClassName="bg-amber-500/10 text-amber-600 border border-amber-500/20"
          badge={
            stats.duplicates > 0
              ? `${toSystemDigits(stats.duplicates)} ${tr("مكررة", "dupes")}`
              : tr("محمية", "Protected")
          }
          subtitle={tr("لا تُحذف ولا يُلغى تفعيلها", "Cannot be deleted or deactivated")}
          onClick={() => setStatus(status === "used" ? "all" : "used")}
          highlight={status === "used"}
          className="cursor-pointer"
        />
      </div>

      {/* أنواع القياس: كل نوع بمرجعه وعدد وحداته */}
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 custom-scrollbar">
        <DimensionTile
          active={dimension === "ALL"}
          onClick={() => setDimension("ALL")}
          icon={<Scale className="size-4" />}
          tone="bg-primary/10 text-primary"
          label={tr("كل الأنواع", "All types")}
          detail={`${toSystemDigits(stats.active)}/${toSystemDigits(stats.total)} ${tr("مفعّلة", "active")}`}
        />
        {dimensionStats.map((d) => {
          const meta = UNIT_DIMENSION_META[d.code];
          return (
            <DimensionTile
              key={d.code}
              active={dimension === d.code}
              onClick={() => setDimension(dimension === d.code ? "ALL" : d.code)}
              icon={meta.icon("size-4")}
              tone={meta.tone}
              label={ar ? meta.labelAr : meta.labelEn}
              detail={
                d.reference
                  ? `${tr("المرجع", "Ref")}: ${unitLabel(d.reference, ar)} · ${toSystemDigits(d.active)}/${toSystemDigits(d.total)}`
                  : `${meta.hintAr} · ${toSystemDigits(d.active)}/${toSystemDigits(d.total)}`
              }
            />
          );
        })}
      </div>

      {selectedDim && (
        <DimensionLadder
          ar={ar}
          code={selectedDim.code}
          units={units}
          busy={busyIds.size > 0}
          onActivateAll={() => void bulkToggle(selectedDim.code, true)}
          onDeactivateUnused={() => void bulkToggle(selectedDim.code, false)}
          onCreate={() =>
            openCreate(
              isStandardDimension(selectedDim.code) ? "derived" : "packaging",
              selectedDim.code,
            )
          }
        />
      )}

      <RecordsView<UnitRecord>
        toolbar={
          <div className="space-y-2.5">
            <RecordsToolbar
              sticky={false}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tr(
                "ابحث بالاسم أو الرمز: كيلو، kg، كرتون",
                "Search by name or code",
              )}
              resultCount={rows.length}
              searchLoading={isFetching && !isLoading}
              filterLabel={tr("فلترة", "Filter")}
              activeFilterCount={activeFilterCount}
              onFilterOpen={() => setFiltersOpen(true)}
              onClearFilters={() => setFilters({})}
              sortActive={Boolean(sortKey) && sortKey !== "structure"}
              sortLabel={tr("ترتيب", "Sort")}
              onSortOpen={() => setSortOpen(true)}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              end={
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={rows.length === 0}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 text-xs font-semibold text-muted-foreground shadow-xs transition hover:bg-muted hover:text-foreground active:scale-95 disabled:opacity-40"
                >
                  <Download className="size-3.5" />
                  <span className="hidden sm:inline">{tr("تصدير", "Export")}</span>
                </button>
              }
            />
            <QuickFilterBar
              ariaLabel={tr("حالة الوحدات", "Unit status")}
              value={status}
              onChange={(id) => setStatus(id as StatusFilter)}
              items={[
                { id: "all", label: tr("الكل", "All"), count: scoped.length, tone: "primary" },
                {
                  id: "active",
                  label: tr("مفعّلة", "Active"),
                  count: scoped.filter(isUnitActive).length,
                  tone: "success",
                },
                {
                  id: "inactive",
                  label: tr("غير مفعّلة", "Inactive"),
                  count: scoped.filter((u) => !isUnitActive(u)).length,
                  tone: "info",
                },
                {
                  id: "used",
                  label: tr("مستخدمة", "In use"),
                  count: scoped.filter((u) => (usage[u.id] ?? 0) > 0).length,
                  tone: "warning",
                },
                ...(stats.duplicates > 0
                  ? [
                      {
                        id: "duplicates",
                        label: tr("مكررة محتملة", "Possible duplicates"),
                        count: scoped.filter((u) => duplicates.has(u.id)).length,
                        tone: "danger" as const,
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        }
        rows={rows}
        getRowId={(u) => u.id}
        viewMode={viewMode}
        loading={isLoading}
        refreshing={isFetching && !isLoading}
        error={error}
        onRetry={() => void refetch()}
        columns={columns}
        sort={tableSort}
        onSortChange={setTableSort}
        minWidth={900}
        horizontalScroll={horizontalScroll}
        renderCard={(u) => <UnitCard unit={u} {...actions} />}
        renderListRow={(u) => <UnitListRow unit={u} {...actions} />}
        empty={{
          icon: <Scale className="size-8" />,
          title:
            query || activeFilterCount || status !== "all"
              ? tr("لا توجد وحدات مطابقة", "No matching units")
              : tr("لا توجد وحدات بعد", "No units yet"),
          description: tr(
            "غيّر البحث أو الفلتر، أو فعّل وحدات من كتالوج النظام.",
            "Change the search or filter, or activate units from the catalogue.",
          ),
          action: (
            <PrimaryAction
              label={tr("تفعيل من الكتالوج", "Activate from catalogue")}
              icon={<Library className="size-4" />}
              onClick={() => openCreate("catalog")}
            />
          ),
        }}
      />

      <RecordsFilterPanel
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        definitions={filterDefinitions}
        values={filters}
        onSubmit={(values) => {
          setFilters(values);
          setFiltersOpen(false);
        }}
        title={tr("فلترة الوحدات", "Filter units")}
      />
      <RecordsSortPanel
        open={sortOpen}
        onClose={() => setSortOpen(false)}
        options={sortOptions}
        value={sortKey}
        onSubmit={(value) => {
          setSortKey(value);
          setTableSort(null);
          setSortOpen(false);
        }}
        title={tr("ترتيب الوحدات", "Sort units")}
      />

      <UnitFormDialog
        open={dialog.open}
        editing={dialog.editing}
        initialMode={dialog.mode}
        initialDimension={dialog.dimension ?? null}
        usage={dialog.editing ? usageOf(dialog.editing) : 0}
        onClose={() => setDialog((d) => ({ ...d, open: false }))}
      />
    </div>
  );
}

/* ───────────────────────────────────────────── pieces ── */

interface RowProps {
  unit: UnitRecord;
  ar: boolean;
  units: UnitRecord[];
  usageOf: (unit: UnitRecord) => number;
  busyIds: Set<string>;
  copiedId: string | null;
  duplicates: Map<string, UnitRecord>;
  onToggle: (unit: UnitRecord, active: boolean) => void;
  onEdit: (unit: UnitRecord) => void;
  onDelete: (unit: UnitRecord) => void;
  onCopy: (unit: UnitRecord) => void;
}

function UnitIdentity({ unit, ar, duplicates, copiedId, onCopy }: RowProps) {
  const meta = UNIT_DIMENSION_META[dimensionOf(unit)];
  const secondary = unitSecondaryLabel(unit, ar);
  const twin = duplicates.get(unit.id);
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full",
          meta.tone,
          !isUnitActive(unit) && "opacity-50 grayscale",
        )}
      >
        {meta.icon("size-4")}
      </span>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "truncate text-sm font-bold",
              !isUnitActive(unit) && "text-muted-foreground",
            )}
          >
            {unitLabel(unit, ar)}
          </span>
          {unit.is_system && (
            <Lock
              className="size-3 shrink-0 text-muted-foreground/70"
              aria-label={ar ? "نظامية" : "System"}
            />
          )}
          {twin && (
            <span title={(ar ? "قد تكرر: " : "May duplicate: ") + unitLabel(twin, ar)}>
              <AlertTriangle className="size-3.5 shrink-0 text-rose-500" />
            </span>
          )}
          <button
            type="button"
            onClick={() => onCopy(unit)}
            className="shrink-0 rounded-md p-0.5 text-muted-foreground/60 transition hover:bg-muted hover:text-foreground"
            aria-label={ar ? "نسخ" : "Copy"}
          >
            {copiedId === unit.id ? (
              <CheckCircle2 className="size-3 text-emerald-600" />
            ) : (
              <Copy className="size-3" />
            )}
          </button>
        </div>
        {secondary && (
          <p className="truncate text-[11px] text-muted-foreground" dir="auto">
            {secondary}
          </p>
        )}
      </div>
    </div>
  );
}

function CodeChip({ value }: { value?: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className="inline-flex rounded-lg bg-muted px-2 py-0.5 font-mono text-[11px] font-bold text-foreground/80"
      dir="ltr"
    >
      {value}
    </span>
  );
}

function DimensionChip({ code, ar }: { code: UnitDimensionCode; ar: boolean }) {
  const meta = UNIT_DIMENSION_META[code];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold",
        meta.chip,
      )}
    >
      {meta.icon("size-3")}
      {ar ? meta.labelAr : meta.labelEn}
    </span>
  );
}

function RoleBadge({ role, ar }: { role: UnitRole; ar: boolean }) {
  const meta = UNIT_ROLE_META[role];
  return (
    <span title={ar ? meta.hintAr : meta.hintEn}>
      <StatusBadge tone={meta.tone}>{ar ? meta.labelAr : meta.labelEn}</StatusBadge>
    </span>
  );
}

function ConversionText({
  unit,
  units,
  ar,
}: {
  unit: UnitRecord;
  units: UnitRecord[];
  ar: boolean;
}) {
  const text = describeUnitAgainstReference(unit, units, ar);
  return (
    <span
      className={cn("text-xs", text ? "font-semibold text-foreground/85" : "text-muted-foreground")}
    >
      {text ?? (ar ? "يُحدَّد محتواها داخل كل صنف" : "Defined per item")}
    </span>
  );
}

function UsageCount({ count }: { count: number }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-7 justify-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums",
        count > 0 ? "bg-amber-500/12 text-amber-700 dark:text-amber-300" : "text-muted-foreground",
      )}
    >
      {toSystemDigits(count)}
    </span>
  );
}

function ActiveSwitch({ unit, ar, usageOf, busyIds, onToggle }: RowProps) {
  const active = isUnitActive(unit);
  const locked = active && usageOf(unit) > 0;
  return (
    <span
      className="inline-flex items-center"
      title={
        locked
          ? ar
            ? "مستخدمة في أصناف — لا يمكن إلغاء تفعيلها"
            : "In use — cannot deactivate"
          : undefined
      }
    >
      <Switch
        checked={active}
        disabled={busyIds.has(unit.id) || locked}
        onCheckedChange={(value) => onToggle(unit, value)}
        aria-label={ar ? "تفعيل الوحدة" : "Activate unit"}
      />
    </span>
  );
}

function RowActions({ unit, ar, usageOf, onEdit, onDelete }: RowProps) {
  const deletable = !unit.is_system && usageOf(unit) === 0;
  return (
    <div className="flex items-center justify-end gap-1">
      <IconAction label={ar ? "تعديل" : "Edit"} onClick={() => onEdit(unit)}>
        <Pencil className="size-3.5" />
      </IconAction>
      {deletable && (
        <IconAction label={ar ? "حذف" : "Delete"} danger onClick={() => onDelete(unit)}>
          <Trash2 className="size-3.5" />
        </IconAction>
      )}
    </div>
  );
}

function IconAction({
  label,
  danger,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className={cn(
        "grid size-8 place-items-center rounded-xl text-muted-foreground transition active:scale-95",
        danger
          ? "hover:bg-rose-500/10 hover:text-rose-600"
          : "hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function UnitCard(props: RowProps) {
  const { unit, ar, units, usageOf } = props;
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-xs transition hover:border-primary/30",
        isUnitActive(unit) ? "border-border/70" : "border-dashed border-border/70 bg-card/60",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <UnitIdentity {...props} />
        <ActiveSwitch {...props} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <CodeChip value={unit.short_name} />
        <DimensionChip code={dimensionOf(unit)} ar={ar} />
        <RoleBadge role={unitRole(unit)} ar={ar} />
      </div>
      <div className="rounded-xl bg-muted/35 px-3 py-2">
        <ConversionText unit={unit} units={units} ar={ar} />
      </div>
      <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Boxes className="size-3.5" />
          <UsageCount count={usageOf(unit)} />
          {ar ? "صنف" : "items"}
        </span>
        <RowActions {...props} />
      </div>
    </div>
  );
}

function UnitListRow(props: RowProps) {
  const { unit, ar, units } = props;
  return (
    <div className={cn("flex items-center gap-3 px-3 py-2.5", !isUnitActive(unit) && "opacity-80")}>
      <div className="min-w-0 flex-1">
        <UnitIdentity {...props} />
      </div>
      <div className="hidden min-w-0 flex-1 items-center gap-2 sm:flex">
        <RoleBadge role={unitRole(unit)} ar={ar} />
        <span className="truncate">
          <ConversionText unit={unit} units={units} ar={ar} />
        </span>
      </div>
      <CodeChip value={unit.short_name} />
      <ActiveSwitch {...props} />
      <RowActions {...props} />
    </div>
  );
}

function DimensionTile({
  active,
  onClick,
  icon,
  tone,
  label,
  detail,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  tone: string;
  label: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-w-[9.5rem] shrink-0 snap-start items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-start transition active:scale-[0.98]",
        active
          ? "border-primary/60 bg-primary/[0.07] shadow-sm shadow-primary/10"
          : "border-border/70 bg-card hover:border-primary/30",
      )}
    >
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", tone)}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className={cn("block text-xs font-black", active && "text-primary")}>{label}</span>
        <span className="block truncate text-[10px] text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/** سلّم النوع: المرجع ثم الوحدات المبنية عليه بالترتيب، مع أفعال النوع. */
function DimensionLadder({
  ar,
  code,
  units,
  busy,
  onActivateAll,
  onDeactivateUnused,
  onCreate,
}: {
  ar: boolean;
  code: UnitDimensionCode;
  units: UnitRecord[];
  busy: boolean;
  onActivateAll: () => void;
  onDeactivateUnused: () => void;
  onCreate: () => void;
}) {
  const tr = (a: string, e: string) => (ar ? a : e);
  const meta = UNIT_DIMENSION_META[code];
  const standard = isStandardDimension(code);
  const reference = standard ? referenceUnitOf(code, units) : undefined;
  const chain = units
    .filter((u) => dimensionOf(u) === code && isUnitActive(u) && u.id !== reference?.id)
    .sort((a, b) => (Number(a.factor_to_reference) || 0) - (Number(b.factor_to_reference) || 0))
    .slice(0, 10);
  const inactive = units.filter((u) => dimensionOf(u) === code && !isUnitActive(u)).length;

  return (
    <div className="rounded-2xl border border-border/70 bg-card/70 p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("grid size-8 place-items-center rounded-full", meta.tone)}>
          {meta.icon("size-4")}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">{ar ? meta.labelAr : meta.labelEn}</p>
          <p className="text-[11px] text-muted-foreground">
            {standard
              ? tr(
                  "كل وحدة في هذا النوع تُحوَّل عبر الوحدة المرجعية؛ الوحدات المبنية تُضاف فوقها بمعامل ثابت.",
                  "Every unit converts through the reference; built units sit on top with a fixed factor.",
                )
              : tr(
                  "وحدات هذا النوع بلا معامل عام؛ محتواها يُحدَّد داخل كل صنف.",
                  "No global factor; content is defined per item.",
                )}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy || inactive === 0}
            onClick={onActivateAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-300"
          >
            <Power className="size-3.5" />
            {tr("تفعيل الكل", "Activate all")} ({toSystemDigits(inactive)})
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onDeactivateUnused}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/70 bg-card px-3 text-[11px] font-bold text-muted-foreground transition hover:text-foreground disabled:opacity-40"
          >
            {tr("إلغاء غير المستخدمة", "Deactivate unused")}
          </button>
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 text-[11px] font-bold text-primary-foreground shadow-xs shadow-primary/20 transition hover:opacity-95"
          >
            <Plus className="size-3.5" />
            {standard
              ? tr("وحدة مبنية على المرجع", "Unit on reference")
              : tr("وحدة جديدة", "New unit")}
          </button>
        </div>
      </div>
      {(reference || chain.length > 0) && (
        <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar">
          {reference && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-black text-primary">
              {unitLabel(reference, ar)}
              <span className="font-mono text-[10px] opacity-70" dir="ltr">
                {reference.short_name}
              </span>
              <span className="rounded-full bg-primary/15 px-1.5 text-[9px]">
                {tr("مرجع", "ref")}
              </span>
            </span>
          )}
          {chain.map((u) => (
            <span key={u.id} className="inline-flex shrink-0 items-center gap-1.5">
              <ArrowLeft className="size-3 text-muted-foreground/60 ltr:rotate-180" />
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold",
                  unitRole(u) === "derived"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-border/70 bg-muted/40",
                )}
                title={describeUnitAgainstReference(u, units, ar) ?? undefined}
              >
                {unitLabel(u, ar)}
                <span className="font-mono text-[10px] opacity-70" dir="ltr">
                  {u.short_name}
                </span>
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
