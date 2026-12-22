import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  EyeOff,
  FolderPlus,
  Layers,
  ListTree,
  Package,
  PackageX,
  Pencil,
  Plus,
  Scale,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { VortexMetricCard } from "@/components/vortex-ui";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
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
import { useCatalogModules } from "@/lib/catalog-modules";
import { CatalogModulesDialog } from "@/components/catalog-modules-dialog";
import {
  CATALOG_TABS,
  CATALOG_USAGE_QUERY_KEY,
  DIMENSION_META,
  MAX_CATEGORY_DEPTH,
  buildCategoryTree,
  catalogQueryKey,
  categoryPath,
  countryOf,
  explainCatalogError,
  fetchCatalogDimension,
  fetchCatalogUsage,
  invalidateCatalogQueries,
  itemLabel,
  itemSecondaryLabel,
  normalizeCatalogText,
  type CatalogItem,
  type CatalogTab,
  type CategoryNode,
} from "@/lib/catalog/catalog-registry";
import {
  CATEGORY_LEVEL_TONES,
  categoryLevelIcon,
  categoryLevelLabel,
  dimensionIcon,
} from "@/components/catalog/catalog-visuals";
import { CatalogItemFormDialog } from "@/components/catalog/catalog-item-form-dialog";

export const Route = createFileRoute("/_app/catalog")({
  head: () => ({ meta: [{ title: "التصنيفات والمجموعات — فورتيكس ERP" }] }),
  component: CatalogPage,
});

/* ───────────────────────────────────────────── types ── */

interface Row extends CatalogItem {
  /** عقدة الشجرة (للتصنيفات فقط). */
  node?: CategoryNode;
  /** عدد الأصناف المرتبطة (للمجموعة: مع فروعها). */
  items: number;
  /** للماركات: عدد الموديلات. */
  modelsCount?: number;
  /** للموديلات: الماركة. */
  make?: CatalogItem;
}

const SORT_KEYS = ["structure", "name", "usage", "least", "newest"] as const;
type SortKey = (typeof SORT_KEYS)[number];

const NEW_LABEL_AR: Record<CatalogTab, string> = {
  categories: "تصنيف جديد",
  brands: "علامة تجارية جديدة",
  origins: "بلد منشأ جديد",
  qualities: "درجة جودة جديدة",
  makes: "ماركة جديدة",
  models: "موديل جديد",
};

const TAB_STORAGE = "catalog.tab";
const sortStorage = (tab: CatalogTab) => `catalog.sort.${tab}`;

function readStorage(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* التخزين غير متاح — يبقى الاختيار للجلسة فقط */
  }
}

/* ───────────────────────────────────────────── page ── */

function CatalogPage() {
  const { lang } = useI18n();
  const ar = lang !== "en";
  const tr = (a: string, e: string) => (ar ? a : e);
  const qc = useQueryClient();
  const breakpoint = useBreakpoint();
  const horizontalScroll = breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";
  const { config, updateConfig, isTabEnabled } = useCatalogModules();
  const navigate = useNavigate();

  const [tab, setTabState] = useState<CatalogTab>(() => {
    const saved = readStorage(TAB_STORAGE) as CatalogTab | null;
    return saved && CATALOG_TABS.includes(saved) ? saved : "categories";
  });
  const [sortKey, setSortKeyState] = useState<SortKey>("structure");
  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [focusGroup, setFocusGroup] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modulesOpen, setModulesOpen] = useState(false);
  const [viewMode, setViewMode] = usePersistedViewMode("catalog", "table");
  const [dialog, setDialog] = useState<{
    open: boolean;
    editing: CatalogItem | null;
    parentId?: string | null;
  }>({ open: false, editing: null });

  // الفرز محفوظ لكل بُعد على حدة.
  useEffect(() => {
    const saved = readStorage(sortStorage(tab)) as SortKey | null;
    setSortKeyState(
      saved && (SORT_KEYS as readonly string[]).includes(saved) ? saved : "structure",
    );
  }, [tab]);
  const setSortKey = (key: SortKey) => {
    setSortKeyState(key);
    writeStorage(sortStorage(tab), key);
  };

  const setTab = (next: CatalogTab) => {
    setTabState(next);
    writeStorage(TAB_STORAGE, next);
    setQuick("all");
    setFilters({});
    setTableSort(null);
    setFocusGroup("");
    setQuery("");
  };

  /* ── البيانات ──────────────────────────────────────────────── */
  const current = useQuery({
    queryKey: catalogQueryKey(tab),
    queryFn: () => fetchCatalogDimension(tab),
    staleTime: 30_000,
  });
  const categoriesQ = useQuery({
    queryKey: catalogQueryKey("categories"),
    queryFn: () => fetchCatalogDimension("categories"),
    staleTime: 30_000,
  });
  const makesQ = useQuery({
    queryKey: catalogQueryKey("makes"),
    queryFn: () => fetchCatalogDimension("makes"),
    enabled: tab === "models" || tab === "makes",
    staleTime: 30_000,
  });
  const modelsQ = useQuery({
    queryKey: catalogQueryKey("models"),
    queryFn: () => fetchCatalogDimension("models"),
    enabled: tab === "makes" || tab === "models",
    staleTime: 30_000,
  });
  const { data: usage } = useQuery({
    queryKey: CATALOG_USAGE_QUERY_KEY,
    queryFn: fetchCatalogUsage,
    staleTime: 30_000,
  });
  const { data: counts } = useQuery({
    queryKey: ["catalog", "counts"],
    staleTime: 30_000,
    queryFn: async () => {
      const entries = await Promise.all(
        CATALOG_TABS.map(async (t) => {
          const { count } = await (supabase as any)
            .from(DIMENSION_META[t].table)
            .select("id", { count: "exact", head: true });
          return [t, count ?? 0] as const;
        }),
      );
      const units = await (supabase as any)
        .from("units")
        .select("id", { count: "exact", head: true })
        .eq("is_active", true);
      return {
        ...(Object.fromEntries(entries) as Record<CatalogTab, number>),
        units: units.count ?? 0,
      };
    },
  });

  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const makes = useMemo(() => makesQ.data ?? [], [makesQ.data]);
  const models = useMemo(() => modelsQ.data ?? [], [modelsQ.data]);
  const usageOf = (t: CatalogTab, id: string) => usage?.byTab[t][id] ?? 0;

  const tree = useMemo(
    () => buildCategoryTree(categories, usage?.byTab.categories ?? {}, ar),
    [categories, usage, ar],
  );

  const records = useMemo<Row[]>(() => {
    const data = current.data ?? [];
    if (tab === "categories")
      return data.map((c) => {
        const node = tree.get(c.id);
        return { ...c, node, items: node?.totalItems ?? usageOf("categories", c.id) };
      });
    if (tab === "makes") {
      const modelUsage = usage?.byTab.models ?? {};
      return data.map((m) => {
        const own = models.filter((x) => x.make_id === m.id);
        return {
          ...m,
          modelsCount: own.length,
          items: own.reduce((sum, x) => sum + (modelUsage[x.id] ?? 0), 0),
        };
      });
    }
    if (tab === "models") {
      const byId = new Map(makes.map((m) => [m.id, m]));
      return data.map((m) => ({
        ...m,
        make: m.make_id ? byId.get(m.make_id) : undefined,
        items: usageOf("models", m.id),
      }));
    }
    return data.map((r) => ({ ...r, items: usageOf(tab, r.id) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.data, tab, tree, usage, makes, models]);

  /* ── الإحصاءات ─────────────────────────────────────────────── */
  const nodes = [...tree.values()];
  const groups = nodes.filter((n) => n.depth === 0).sort((a, b) => a.order - b.order);
  const stats = {
    groups: groups.length,
    subcategories: nodes.length - groups.length,
    emptyGroups: groups.filter((g) => g.childIds.length === 0).length,
    totalProducts: usage?.totalProducts ?? 0,
    uncategorized: usage?.uncategorized ?? 0,
    enabled: CATALOG_TABS.filter((t) => isTabEnabled(t) && t !== "models").length,
  };
  const classified = Math.max(0, stats.totalProducts - stats.uncategorized);
  const classifiedPct =
    stats.totalProducts > 0 ? Math.round((classified / stats.totalProducts) * 100) : 0;
  const enabledTotal = CATALOG_TABS.length - 1; // الماركات والموديلات بُعد واحد في الإعداد

  /* ── الفلاتر ───────────────────────────────────────────────── */
  const quickItems: QuickFilterItem[] = useMemo(() => {
    const scope = focusedScope(records, tab, focusGroup, tree);
    const used = scope.filter((r) => r.items > 0).length;
    const base: QuickFilterItem[] = [
      { id: "all", label: tr("الكل", "All"), count: scope.length, tone: "primary" },
    ];
    if (tab === "categories") {
      base.push(
        {
          id: "groups",
          label: tr("مجموعات رئيسية", "Main groups"),
          count: scope.filter((r) => r.node?.depth === 0).length,
          tone: "info",
        },
        {
          id: "children",
          label: tr("تصنيفات", "Categories"),
          count: scope.filter((r) => (r.node?.depth ?? 0) > 0).length,
          tone: "success",
        },
      );
    }
    base.push(
      { id: "used", label: tr("مستخدمة في أصناف", "Used by items"), count: used, tone: "warning" },
      {
        id: "unused",
        label: tr("بدون أصناف", "No items"),
        count: scope.length - used,
        tone: "danger",
      },
    );
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, tab, focusGroup, tree, ar]);

  const filterDefinitions: FilterDefinition[] =
    tab === "categories"
      ? [
          {
            key: "group",
            label: tr("المجموعة الرئيسية", "Main group"),
            type: "select",
            options: groups.map((g) => ({ value: g.id, label: itemLabel(g, ar) })),
          },
          {
            key: "structure",
            label: tr("البنية", "Structure"),
            type: "select",
            options: [
              { value: "has-children", label: tr("لها تصنيفات تابعة", "Has categories") },
              { value: "leaf", label: tr("بلا تصنيفات تابعة", "No categories below") },
            ],
          },
        ]
      : tab === "models"
        ? [
            {
              key: "make",
              label: tr("الماركة", "Make"),
              type: "select",
              options: makes.map((m) => ({ value: m.id, label: itemLabel(m, ar) })),
            },
          ]
        : tab === "makes"
          ? [
              {
                key: "models",
                label: tr("الموديلات", "Models"),
                type: "select",
                options: [
                  { value: "with", label: tr("لها موديلات", "Has models") },
                  { value: "without", label: tr("بلا موديلات", "No models") },
                ],
              },
            ]
          : [];
  const activeFilterCount = Object.values(filters).filter((v) => v != null && v !== "").length;

  const sortOptions = [
    {
      value: "structure",
      label:
        tab === "categories"
          ? tr("حسب الشجرة (افتراضي)", "By tree (default)")
          : tab === "qualities"
            ? tr("حسب سلّم الجودة (افتراضي)", "By ladder (default)")
            : tab === "models"
              ? tr("حسب الماركة (افتراضي)", "By make (default)")
              : tr("الاسم أبجديًا (افتراضي)", "Name A–Z (default)"),
    },
    ...(tab === "categories" || tab === "qualities" || tab === "models"
      ? [{ value: "name", label: tr("الاسم أبجديًا", "Name A–Z") }]
      : []),
    { value: "usage", label: tr("الأكثر استخدامًا في الأصناف", "Most used") },
    { value: "least", label: tr("الأقل استخدامًا أولاً", "Least used first") },
    ...(DIMENSION_META[tab].hasCreatedAt
      ? [{ value: "newest", label: tr("الأحدث إضافة", "Newest first") }]
      : []),
  ];

  const rows = useMemo(() => {
    const q = normalizeCatalogText(query);
    const fGroup = filters.group as string | undefined;
    const fStructure = filters.structure as string | undefined;
    const fMake = filters.make as string | undefined;
    const fModels = filters.models as string | undefined;
    const scope = focusedScope(records, tab, focusGroup, tree);

    const filtered = scope.filter((r) => {
      if (quick === "groups" && r.node?.depth !== 0) return false;
      if (quick === "children" && (r.node?.depth ?? 0) === 0) return false;
      if (quick === "used" && r.items === 0) return false;
      if (quick === "unused" && r.items > 0) return false;
      if (fGroup && r.node?.rootId !== fGroup) return false;
      if (fStructure === "has-children" && !(r.node && r.node.childIds.length > 0)) return false;
      if (fStructure === "leaf" && r.node && r.node.childIds.length > 0) return false;
      if (fMake && r.make_id !== fMake) return false;
      if (fModels === "with" && !r.modelsCount) return false;
      if (fModels === "without" && r.modelsCount) return false;
      if (!q) return true;
      const hay = [
        r.name_ar,
        r.name,
        r.code,
        r.make?.name,
        r.make?.name_ar,
        ...(r.node?.ancestors.flatMap((a) => [a.name, a.name_ar]) ?? []),
        countryOf(r.code)?.nameAr,
      ];
      return hay.some((v) => normalizeCatalogText(v).includes(q));
    });

    const collator = new Intl.Collator(ar ? "ar" : "en");
    const byName = (a: Row, b: Row) => collator.compare(itemLabel(a, ar), itemLabel(b, ar));
    const structural = (a: Row, b: Row) => {
      if (tab === "categories") return (a.node?.order ?? 0) - (b.node?.order ?? 0);
      if (tab === "qualities")
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || byName(a, b);
      if (tab === "models")
        return (
          collator.compare(
            a.make ? itemLabel(a.make, ar) : "",
            b.make ? itemLabel(b.make, ar) : "",
          ) || byName(a, b)
        );
      return byName(a, b);
    };
    const sorted = [...filtered];
    if (sortKey === "name") sorted.sort(byName);
    else if (sortKey === "usage") sorted.sort((a, b) => b.items - a.items || structural(a, b));
    else if (sortKey === "least") sorted.sort((a, b) => a.items - b.items || structural(a, b));
    else if (sortKey === "newest")
      sorted.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
    else sorted.sort(structural);
    return sorted;
  }, [records, query, quick, filters, sortKey, tab, focusGroup, tree, ar]);

  // الشجرة تُرسم بمسافات المستوى فقط في الترتيب الشجري دون بحث.
  const treeLayout = tab === "categories" && sortKey === "structure" && !query && !tableSort;

  /* ── الأفعال ───────────────────────────────────────────────── */
  const openCreate = (parentId?: string | null) =>
    setDialog({
      open: true,
      editing: null,
      parentId:
        parentId !== undefined
          ? parentId
          : tab === "categories"
            ? focusGroup || null
            : tab === "models"
              ? (filters.make as string) || null
              : null,
    });
  const openEdit = (row: CatalogItem) => setDialog({ open: true, editing: row });

  function copy(row: Row) {
    const text = row.node ? categoryPath(row.node, ar) : itemLabel(row, ar);
    void navigator.clipboard?.writeText(text);
    setCopiedId(row.id);
    window.setTimeout(() => setCopiedId((id) => (id === row.id ? null : id)), 1400);
  }

  async function remove(row: Row) {
    const name = itemLabel(row, ar);
    const impacts: string[] = [];
    if (tab === "categories" && row.node) {
      const direct = row.node.directItems;
      if (direct > 0)
        impacts.push(
          tr(
            `${toSystemDigits(direct)} صنف مرتبط به سيصبح بلا تصنيف.`,
            `${direct} items will become uncategorised.`,
          ),
        );
      if (row.node.childIds.length > 0)
        impacts.push(
          tr(
            `${toSystemDigits(row.node.childIds.length)} تصنيف تابع سيصبح مجموعة رئيسية مستقلة.`,
            `${row.node.childIds.length} child categories become main groups.`,
          ),
        );
    } else if (tab === "makes") {
      if (row.modelsCount)
        impacts.push(
          tr(
            `ستُحذف ${toSystemDigits(row.modelsCount)} موديلات تابعة وتوافقها مع الأصناف.`,
            `${row.modelsCount} models and their fitment will be deleted.`,
          ),
        );
    } else if (tab === "models") {
      if (row.items)
        impacts.push(
          tr(
            `سيُزال توافقه مع ${toSystemDigits(row.items)} صنف.`,
            `Fitment with ${row.items} items will be removed.`,
          ),
        );
    } else if (row.items > 0) {
      impacts.push(
        tr(
          `سيُزال من ${toSystemDigits(row.items)} صنف ويبقى الحقل فارغًا فيها.`,
          `It will be cleared from ${row.items} items.`,
        ),
      );
    }
    const ok = await confirmAction({
      title: tr(`حذف «${name}»؟`, `Delete "${name}"?`),
      description:
        impacts.length > 0
          ? impacts.join(" ")
          : tr(
              "غير مستخدم في أي صنف، ويُحذف نهائيًا.",
              "Not used by any item; it will be removed.",
            ),
      confirmLabel: tr("حذف", "Delete"),
      tone: "danger",
    });
    if (!ok) return;
    const { error } = await (supabase as any)
      .from(DIMENSION_META[tab].table)
      .delete()
      .eq("id", row.id);
    if (error) {
      toast.error(explainCatalogError(error, ar));
      return;
    }
    if (focusGroup === row.id) setFocusGroup("");
    invalidateCatalogQueries(qc);
    toast.success(tr("تم الحذف", "Deleted"));
  }

  function exportCsv() {
    const header = [
      tr("الاسم العربي", "Arabic name"),
      tr("الاسم اللاتيني", "Latin name"),
      ...(tab === "categories"
        ? [tr("المستوى", "Level"), tr("المسار", "Path"), tr("التصنيفات التابعة", "Children")]
        : []),
      ...(tab === "origins" || tab === "qualities" ? [tr("الرمز", "Code")] : []),
      ...(tab === "qualities" ? [tr("الترتيب", "Rank")] : []),
      ...(tab === "models" ? [tr("الماركة", "Make")] : []),
      ...(tab === "makes" ? [tr("الموديلات", "Models")] : []),
      tr("الأصناف", "Items"),
    ];
    const lines = rows.map((r) =>
      [
        r.name_ar ?? "",
        r.name ?? "",
        ...(tab === "categories" && r.node
          ? [categoryLevelLabel(r.node.depth, ar), categoryPath(r.node, ar), r.node.childIds.length]
          : []),
        ...(tab === "origins" || tab === "qualities" ? [r.code ?? ""] : []),
        ...(tab === "qualities" ? [r.sort_order ?? ""] : []),
        ...(tab === "models" ? [r.make ? itemLabel(r.make, ar) : ""] : []),
        ...(tab === "makes" ? [r.modelsCount ?? 0] : []),
        r.items,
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
    link.download = `catalog-${tab}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(tr("تم تصدير الملف", "Exported"));
  }

  const meta = DIMENSION_META[tab];
  const tabEnabled = isTabEnabled(tab);
  const newLabel =
    tab === "categories"
      ? focusGroup
        ? tr("تصنيف في المجموعة", "Category in group")
        : tr("مجموعة أو تصنيف", "Group or category")
      : tr(NEW_LABEL_AR[tab], `New ${meta.singularEn}`);

  const actions: RowActionsProps = {
    ar,
    tab,
    copiedId,
    treeLayout,
    onCopy: copy,
    onEdit: openEdit,
    onDelete: (r) => void remove(r),
    onAddChild: (r) => openCreate(r.id),
  };

  /* ── الأعمدة ───────────────────────────────────────────────── */
  const columns: DataTableColumn<Row>[] = [
    {
      key: "name",
      header:
        tab === "categories" ? tr("المجموعة / التصنيف", "Group / category") : tr("الاسم", "Name"),
      sortable: true,
      sortValue: (r) => itemLabel(r, ar),
      cell: (r) => <Identity row={r} {...actions} />,
    },
    ...(tab === "categories"
      ? ([
          {
            key: "level",
            header: tr("المستوى", "Level"),
            sortable: true,
            sortValue: (r) => r.node?.depth ?? 0,
            cell: (r) => <LevelBadge depth={r.node?.depth ?? 0} ar={ar} />,
          },
          {
            key: "parent",
            header: tr("يتبع", "Belongs to"),
            hideBelow: "md",
            sortable: true,
            sortValue: (r) => (r.node?.ancestors.length ? categoryPath(r.node, ar) : ""),
            cell: (r) => <ParentTrail node={r.node} ar={ar} />,
          },
          {
            key: "children",
            header: tr("التصنيفات", "Categories"),
            align: "center",
            sortable: true,
            sortValue: (r) => r.node?.childIds.length ?? 0,
            cell: (r) => <CountPill count={r.node?.childIds.length ?? 0} tone="info" />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    ...(tab === "brands"
      ? ([
          {
            key: "latin",
            header: tr("الاسم اللاتيني", "Latin name"),
            hideBelow: "md",
            cell: (r) => <LatinName row={r} ar={ar} />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    ...(tab === "origins" || tab === "qualities"
      ? ([
          {
            key: "code",
            header: tr("الرمز", "Code"),
            sortable: true,
            sortValue: (r) => r.code ?? "",
            cell: (r) => <CodeChip value={r.code} />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    ...(tab === "qualities"
      ? ([
          {
            key: "rank",
            header: tr("الترتيب", "Rank"),
            align: "center",
            sortable: true,
            sortValue: (r) => Number(r.sort_order) || 0,
            cell: (r) => <RankBadge value={r.sort_order} />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    ...(tab === "makes"
      ? ([
          {
            key: "models",
            header: tr("الموديلات", "Models"),
            align: "center",
            sortable: true,
            sortValue: (r) => r.modelsCount ?? 0,
            cell: (r) => <CountPill count={r.modelsCount ?? 0} tone="info" />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    ...(tab === "models"
      ? ([
          {
            key: "make",
            header: tr("الماركة", "Make"),
            sortable: true,
            sortValue: (r) => (r.make ? itemLabel(r.make, ar) : ""),
            cell: (r) => <MakeChip make={r.make} ar={ar} />,
          },
        ] satisfies DataTableColumn<Row>[])
      : []),
    {
      key: "items",
      header:
        tab === "makes" || tab === "models"
          ? tr("أصناف متوافقة", "Fitted items")
          : tr("الأصناف", "Items"),
      align: "center",
      sortable: true,
      sortValue: (r) => r.items,
      cell: (r) => <ItemsCount row={r} ar={ar} />,
    },
    {
      key: "actions",
      header: "",
      align: "end",
      width: "w-32",
      cell: (r) => <RowActions row={r} {...actions} />,
    },
  ];

  const focused = focusGroup ? tree.get(focusGroup) : undefined;
  const emptyFiltered = Boolean(query || activeFilterCount || quick !== "all" || focusGroup);

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={tr("التصنيفات والمجموعات", "Groups & categories")}
        subtitle={tr(
          "نظّم أصنافك في مجموعات وتصنيفات، وأدر أبعاد الفهرس التي يحتاجها نشاطك",
          "Organise items into groups and categories, and manage the catalogue dimensions you need",
        )}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setModulesOpen(true)}
              className="flex h-10 items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-4 text-xs font-semibold text-primary shadow-xs transition hover:bg-primary/20 active:scale-95"
            >
              <SlidersHorizontal className="size-3.5" />
              <span className="hidden sm:inline">{tr("أبعاد الفهرس", "Dimensions")}</span>
            </button>
            <PrimaryAction
              label={newLabel}
              icon={<Plus className="size-4" />}
              onClick={() => openCreate()}
            />
          </div>
        }
      />

      {/* المؤشرات */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={tr("المجموعات الرئيسية", "Main groups")}
          value={stats.groups}
          type="count"
          currency={false}
          icon={<ListTree className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={
            stats.emptyGroups > 0
              ? `${toSystemDigits(stats.emptyGroups)} ${tr("بلا تصنيفات", "empty")}`
              : tr("الشجرة", "Tree")
          }
          subtitle={tr("أعلى مستوى في شجرة الأصناف", "Top level of the item tree")}
          onClick={() => {
            setTab("categories");
            setQuick("groups");
          }}
          highlight={tab === "categories" && quick === "groups"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("التصنيفات التابعة", "Categories")}
          value={stats.subcategories}
          type="count"
          currency={false}
          icon={<FolderPlus className="size-5" />}
          iconClassName="bg-sky-500/10 text-sky-600 border border-sky-500/20"
          badge={tr(
            `حتى ${toSystemDigits(MAX_CATEGORY_DEPTH + 1)} مستويات`,
            `${MAX_CATEGORY_DEPTH + 1} levels`,
          )}
          subtitle={tr("تصنيفات داخل المجموعات", "Categories inside groups")}
          onClick={() => {
            setTab("categories");
            setQuick("children");
          }}
          highlight={tab === "categories" && quick === "children"}
          className="cursor-pointer"
        />
        <VortexMetricCard
          title={tr("أصناف مصنّفة", "Categorised items")}
          value={classified}
          type="count"
          currency={false}
          icon={<Package className="size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
          badge={`${toSystemDigits(classifiedPct)}%`}
          subtitle={
            stats.uncategorized > 0
              ? tr(
                  `${toSystemDigits(stats.uncategorized)} صنف بلا تصنيف بعد`,
                  `${stats.uncategorized} items not categorised`,
                )
              : tr("كل الأصناف مصنّفة", "Every item is categorised")
          }
        />
        <VortexMetricCard
          title={tr("الأبعاد المفعّلة", "Active dimensions")}
          value={stats.enabled}
          type="count"
          currency={false}
          icon={<Layers className="size-5" />}
          iconClassName="bg-amber-500/10 text-amber-600 border border-amber-500/20"
          badge={`${toSystemDigits(stats.enabled)}/${toSystemDigits(enabledTotal)}`}
          subtitle={tr("تظهر حقولها في نموذج الصنف", "Their fields show in the item form")}
          onClick={() => setModulesOpen(true)}
          className="cursor-pointer"
        />
      </div>

      {/* الأبعاد */}
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 custom-scrollbar">
        {CATALOG_TABS.map((t) => {
          const m = DIMENSION_META[t];
          const enabled = isTabEnabled(t);
          return (
            <DimensionTile
              key={t}
              active={tab === t}
              enabled={enabled}
              onClick={() => setTab(t)}
              icon={dimensionIcon(t, "size-4")}
              tone={m.tone}
              label={ar ? m.labelAr : m.labelEn}
              detail={
                `${toSystemDigits(counts?.[t] ?? 0)} ${tr("سجل", "records")}` +
                (enabled ? "" : ` · ${tr("غير مفعّل", "off")}`)
              }
            />
          );
        })}
        <DimensionTile
          active={false}
          enabled
          onClick={() => void navigate({ to: "/units" })}
          icon={<Scale className="size-4" />}
          tone="bg-teal-500/10 text-teal-600 dark:text-teal-300"
          label={tr("وحدات القياس", "Units")}
          detail={`${toSystemDigits(counts?.units ?? 0)} ${tr("مفعّلة · شاشة مستقلة", "active · own screen")}`}
          trailing={
            ar ? <ChevronLeft className="size-3.5" /> : <ChevronRight className="size-3.5" />
          }
        />
      </div>

      {!tabEnabled && meta.configKey && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/[0.06] px-3.5 py-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-600">
            <EyeOff className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black text-foreground">
              {tr(`«${meta.labelAr}» غير مفعّل في نشاطك`, `${meta.labelEn} is turned off`)}
            </p>
            <p className="text-[11px] leading-5 text-muted-foreground">
              {tr(
                "تستطيع إدارة سجلاته هنا، لكن حقله لا يظهر في نموذج الصنف حتى تفعّله.",
                "You can manage its records here, but its field stays hidden in the item form until enabled.",
              )}
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-foreground">
            {tr("تفعيل", "Enable")}
            <Switch
              checked={false}
              onCheckedChange={(value) => {
                if (!meta.configKey) return;
                updateConfig({ [meta.configKey]: value } as Partial<typeof config>);
                toast.success(tr(`تم تفعيل ${meta.labelAr}`, `${meta.labelEn} enabled`));
              }}
              aria-label={tr("تفعيل البعد", "Enable dimension")}
            />
          </label>
        </div>
      )}

      {tab === "categories" && groups.length > 0 && (
        <GroupsBoard
          ar={ar}
          groups={groups}
          tree={tree}
          focus={focusGroup}
          onFocus={(id) => {
            setFocusGroup(id);
            setQuick("all");
          }}
        />
      )}

      {focused && (
        <GroupPanel
          ar={ar}
          node={focused}
          tree={tree}
          onAdd={() => openCreate(focused.id)}
          onEdit={() => openEdit(focused)}
          onClose={() => setFocusGroup("")}
          onOpenChild={(id) => {
            const child = tree.get(id);
            if (child) openEdit(child);
          }}
        />
      )}

      <RecordsView<Row>
        toolbar={
          <div className="space-y-2.5">
            <RecordsToolbar
              sticky={false}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={
                tab === "categories"
                  ? tr("ابحث باسم المجموعة أو التصنيف", "Search groups and categories")
                  : tr(`ابحث في ${meta.labelAr}`, `Search ${meta.labelEn.toLowerCase()}`)
              }
              resultCount={rows.length}
              searchLoading={current.isFetching && !current.isLoading}
              filterLabel={tr("فلترة", "Filter")}
              activeFilterCount={activeFilterCount}
              onFilterOpen={filterDefinitions.length > 0 ? () => setFiltersOpen(true) : undefined}
              onClearFilters={() => setFilters({})}
              sortActive={sortKey !== "structure"}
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
              ariaLabel={tr("تصفية سريعة", "Quick filter")}
              value={quick}
              onChange={setQuick}
              items={quickItems}
            />
          </div>
        }
        rows={rows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={current.isLoading}
        refreshing={current.isFetching && !current.isLoading}
        error={current.error}
        onRetry={() => void current.refetch()}
        columns={columns}
        sort={tableSort}
        onSortChange={setTableSort}
        minWidth={tab === "categories" ? 920 : 760}
        horizontalScroll={horizontalScroll}
        onRowClick={(r) => openEdit(r)}
        renderCard={(r) => <RecordCard row={r} {...actions} />}
        renderListRow={(r) => <RecordListRow row={r} {...actions} />}
        empty={{
          icon: dimensionIcon(tab, "size-8") as ReactNode,
          title: emptyFiltered
            ? tr("لا توجد نتائج مطابقة", "No matching records")
            : tab === "categories"
              ? tr("ابدأ ببناء شجرة أصنافك", "Start building your item tree")
              : tr(`لا توجد ${meta.labelAr} بعد`, `No ${meta.labelEn.toLowerCase()} yet`),
          description: emptyFiltered
            ? tr("غيّر البحث أو الفلتر.", "Change the search or filter.")
            : tab === "categories"
              ? tr(
                  "أنشئ مجموعة رئيسية مثل «مواد غذائية»، ثم أضف تحتها تصنيفات مثل «أرز» و«زيوت».",
                  "Create a main group such as “Food”, then add categories under it.",
                )
              : ar
                ? meta.hintAr
                : meta.hintEn,
          action: emptyFiltered ? undefined : (
            <PrimaryAction
              label={newLabel}
              icon={<Plus className="size-4" />}
              onClick={() => openCreate()}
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
        title={tr(`فلترة ${meta.labelAr}`, `Filter ${meta.labelEn.toLowerCase()}`)}
      />
      <RecordsSortPanel
        open={sortOpen}
        onClose={() => setSortOpen(false)}
        options={sortOptions}
        value={sortKey}
        onSubmit={(value) => {
          setSortKey(
            ((SORT_KEYS as readonly string[]).includes(value) ? value : "structure") as SortKey,
          );
          setTableSort(null);
          setSortOpen(false);
        }}
        title={tr(`ترتيب ${meta.labelAr}`, `Sort ${meta.labelEn.toLowerCase()}`)}
      />

      <CatalogItemFormDialog
        open={dialog.open}
        tab={tab}
        editing={dialog.editing}
        initialParentId={dialog.parentId ?? null}
        rows={current.data ?? []}
        tree={tree}
        makes={makes}
        onClose={() => setDialog((d) => ({ ...d, open: false }))}
        onSaved={() => invalidateCatalogQueries(qc)}
      />
      <CatalogModulesDialog open={modulesOpen} onClose={() => setModulesOpen(false)} />
    </div>
  );
}

/** نطاق العرض: عند تركيز مجموعة تُعرض هي وكل فروعها. */
function focusedScope(
  rows: Row[],
  tab: CatalogTab,
  focus: string,
  tree: Map<string, CategoryNode>,
): Row[] {
  if (tab !== "categories" || !focus) return rows;
  const node = tree.get(focus);
  if (!node) return rows;
  const ids = new Set([node.id, ...node.descendantIds]);
  return rows.filter((r) => ids.has(r.id));
}

/* ───────────────────────────────────────────── pieces ── */

interface RowActionsProps {
  ar: boolean;
  tab: CatalogTab;
  copiedId: string | null;
  treeLayout: boolean;
  onCopy: (row: Row) => void;
  onEdit: (row: Row) => void;
  onDelete: (row: Row) => void;
  onAddChild: (row: Row) => void;
}

function RowIcon({ row, tab, size = "size-9" }: { row: Row; tab: CatalogTab; size?: string }) {
  if (tab === "categories") {
    const depth = row.node?.depth ?? 0;
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center rounded-full",
          size,
          CATEGORY_LEVEL_TONES[Math.min(depth, 2)],
        )}
      >
        {categoryLevelIcon(depth, "size-4")}
      </span>
    );
  }
  if (tab === "origins") {
    const country = countryOf(row.code);
    if (country)
      return (
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-full bg-muted text-lg leading-none",
            size,
          )}
        >
          {country.flag}
        </span>
      );
  }
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        size,
        DIMENSION_META[tab].tone,
      )}
    >
      {dimensionIcon(tab, "size-4")}
    </span>
  );
}

function Identity({ row, tab, ar, copiedId, treeLayout, onCopy }: RowActionsProps & { row: Row }) {
  const secondary = itemSecondaryLabel(row, ar);
  const depth = row.node?.depth ?? 0;
  const sub =
    tab === "categories" && !treeLayout && row.node && row.node.ancestors.length > 0
      ? categoryPath(row.node, ar)
      : secondary;
  return (
    <div
      className="flex min-w-0 items-center gap-2.5"
      style={treeLayout && depth > 0 ? { paddingInlineStart: `${depth * 1.6}rem` } : undefined}
    >
      {treeLayout && depth > 0 && (
        <span
          aria-hidden
          className="-me-1 h-5 w-3 shrink-0 rounded-es-lg border-b-2 border-s-2 border-border/80"
        />
      )}
      <RowIcon row={row} tab={tab} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className={cn("truncate text-sm", depth === 0 ? "font-black" : "font-bold")}>
            {itemLabel(row, ar)}
          </span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onCopy(row);
            }}
            className="shrink-0 rounded-md p-0.5 text-muted-foreground/60 transition hover:bg-muted hover:text-foreground"
            aria-label={ar ? "نسخ" : "Copy"}
          >
            {copiedId === row.id ? (
              <CheckCircle2 className="size-3 text-emerald-600" />
            ) : (
              <Copy className="size-3" />
            )}
          </button>
        </div>
        {sub && (
          <p className="truncate text-[11px] text-muted-foreground" dir="auto">
            {sub}
          </p>
        )}
      </div>
    </div>
  );
}

function LevelBadge({ depth, ar }: { depth: number; ar: boolean }) {
  return (
    <StatusBadge tone={depth === 0 ? "primary" : depth === 1 ? "info" : "neutral"}>
      {categoryLevelLabel(depth, ar)}
    </StatusBadge>
  );
}

function ParentTrail({ node, ar }: { node?: CategoryNode; ar: boolean }) {
  if (!node || node.ancestors.length === 0)
    return (
      <span className="text-[11px] text-muted-foreground">
        {ar ? "— أعلى مستوى" : "— top level"}
      </span>
    );
  const parent = node.ancestors[node.ancestors.length - 1];
  return (
    <span className="inline-flex max-w-[14rem] items-center gap-1.5 truncate rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] font-bold text-foreground/80">
      {categoryLevelIcon(
        parent ? node.ancestors.length - 1 : 0,
        "size-3 shrink-0 text-muted-foreground",
      )}
      <span className="truncate">{node.ancestors.map((a) => itemLabel(a, ar)).join(" › ")}</span>
    </span>
  );
}

function LatinName({ row, ar }: { row: Row; ar: boolean }) {
  const value = ar ? row.name : row.name_ar;
  if (!value || value === itemLabel(row, ar))
    return <span className="text-muted-foreground">—</span>;
  return (
    <span className="text-xs text-muted-foreground" dir="auto">
      {value}
    </span>
  );
}

function CodeChip({ value }: { value?: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className="inline-flex rounded-lg bg-muted px-2 py-0.5 font-mono text-[11px] font-bold text-foreground/80"
      dir="ltr"
    >
      {value.trim()}
    </span>
  );
}

function RankBadge({ value }: { value?: number | null }) {
  return (
    <span className="inline-grid size-7 place-items-center rounded-full bg-amber-500/12 text-[11px] font-black tabular-nums text-amber-700 dark:text-amber-300">
      {toSystemDigits(Number(value) || 0)}
    </span>
  );
}

function MakeChip({ make, ar }: { make?: CatalogItem; ar: boolean }) {
  if (!make) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold",
        DIMENSION_META.makes.chip,
      )}
    >
      {dimensionIcon("makes", "size-3")}
      {itemLabel(make, ar)}
    </span>
  );
}

function CountPill({ count, tone }: { count: number; tone: "info" | "warning" }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-7 justify-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums",
        count === 0
          ? "text-muted-foreground"
          : tone === "info"
            ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
            : "bg-amber-500/12 text-amber-700 dark:text-amber-300",
      )}
    >
      {toSystemDigits(count)}
    </span>
  );
}

function ItemsCount({ row, ar }: { row: Row; ar: boolean }) {
  const direct = row.node?.directItems;
  const title =
    row.node && row.node.childIds.length > 0
      ? ar
        ? `${toSystemDigits(direct ?? 0)} مباشرة · ${toSystemDigits(row.items)} مع الفروع`
        : `${direct ?? 0} direct · ${row.items} incl. children`
      : undefined;
  return (
    <span title={title}>
      <CountPill count={row.items} tone="warning" />
    </span>
  );
}

function RowActions(props: RowActionsProps & { row: Row }) {
  const { row, ar, tab, onEdit, onDelete, onAddChild } = props;
  const canAddChild = tab === "categories" && (row.node?.depth ?? 0) < MAX_CATEGORY_DEPTH;
  return (
    <div className="flex items-center justify-end gap-1">
      {canAddChild && (
        <IconAction
          label={ar ? "إضافة تصنيف تابع" : "Add child category"}
          onClick={() => onAddChild(row)}
        >
          <FolderPlus className="size-3.5" />
        </IconAction>
      )}
      <IconAction label={ar ? "تعديل" : "Edit"} onClick={() => onEdit(row)}>
        <Pencil className="size-3.5" />
      </IconAction>
      <IconAction label={ar ? "حذف" : "Delete"} danger onClick={() => onDelete(row)}>
        <Trash2 className="size-3.5" />
      </IconAction>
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

function RowChips({ row, tab, ar }: { row: Row; tab: CatalogTab; ar: boolean }) {
  return (
    <>
      {tab === "categories" && <LevelBadge depth={row.node?.depth ?? 0} ar={ar} />}
      {tab === "categories" && row.node && row.node.childIds.length > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
          <FolderPlus className="size-3" />
          {toSystemDigits(row.node.childIds.length)} {ar ? "تصنيف" : "categories"}
        </span>
      )}
      {(tab === "origins" || tab === "qualities") && <CodeChip value={row.code} />}
      {tab === "qualities" && <RankBadge value={row.sort_order} />}
      {tab === "models" && <MakeChip make={row.make} ar={ar} />}
      {tab === "makes" && (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
          {dimensionIcon("models", "size-3")}
          {toSystemDigits(row.modelsCount ?? 0)} {ar ? "موديل" : "models"}
        </span>
      )}
    </>
  );
}

function RecordCard(props: RowActionsProps & { row: Row }) {
  const { row, tab, ar } = props;
  const cardProps = { ...props, treeLayout: false };
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-xs transition hover:border-primary/30",
        row.items === 0 ? "border-dashed border-border/70" : "border-border/70",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Identity {...cardProps} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <RowChips row={row} tab={tab} ar={ar} />
      </div>
      {tab === "categories" && row.node && row.node.ancestors.length > 0 && (
        <div className="rounded-xl bg-muted/35 px-3 py-2 text-[11px] font-semibold text-foreground/80">
          {row.node.ancestors.map((a) => itemLabel(a, ar)).join(" › ")}
        </div>
      )}
      <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2">
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {row.items > 0 ? <Package className="size-3.5" /> : <PackageX className="size-3.5" />}
          <ItemsCount row={row} ar={ar} />
          {tab === "makes" || tab === "models"
            ? ar
              ? "صنف متوافق"
              : "fitted items"
            : ar
              ? "صنف"
              : "items"}
        </span>
        <RowActions {...props} />
      </div>
    </div>
  );
}

function RecordListRow(props: RowActionsProps & { row: Row }) {
  const { row, tab, ar } = props;
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <Identity {...props} />
      </div>
      <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
        <RowChips row={row} tab={tab} ar={ar} />
      </div>
      <ItemsCount row={row} ar={ar} />
      <RowActions {...props} />
    </div>
  );
}

function DimensionTile({
  active,
  enabled,
  onClick,
  icon,
  tone,
  label,
  detail,
  trailing,
}: {
  active: boolean;
  enabled: boolean;
  onClick: () => void;
  icon: ReactNode;
  tone: string;
  label: string;
  detail: string;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-w-[10rem] shrink-0 snap-start items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-start transition active:scale-[0.98]",
        active
          ? "border-primary/60 bg-primary/[0.07] shadow-sm shadow-primary/10"
          : enabled
            ? "border-border/70 bg-card hover:border-primary/30"
            : "border-dashed border-border/80 bg-card/50 hover:border-primary/30",
      )}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full",
          tone,
          !enabled && "opacity-50 grayscale",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-xs font-black",
            active && "text-primary",
            !enabled && !active && "text-muted-foreground",
          )}
        >
          {label}
        </span>
        <span className="block truncate text-[10px] text-muted-foreground">{detail}</span>
      </span>
      {trailing && <span className="shrink-0 text-muted-foreground">{trailing}</span>}
    </button>
  );
}

/** لوحة المجموعات: كل مجموعة رئيسية بعدد تصنيفاتها وأصنافها؛ النقر يركّز عليها. */
function GroupsBoard({
  ar,
  groups,
  tree,
  focus,
  onFocus,
}: {
  ar: boolean;
  groups: CategoryNode[];
  tree: Map<string, CategoryNode>;
  focus: string;
  onFocus: (id: string) => void;
}) {
  const maxItems = Math.max(1, ...groups.map((g) => g.totalItems));
  const total = [...tree.values()].length;
  return (
    <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 custom-scrollbar">
      <button
        type="button"
        onClick={() => onFocus("")}
        aria-pressed={!focus}
        className={cn(
          "flex min-w-[8.5rem] shrink-0 snap-start flex-col justify-between gap-2 rounded-2xl border p-3 text-start transition active:scale-[0.98]",
          !focus
            ? "border-primary/60 bg-primary/[0.07]"
            : "border-border/70 bg-card hover:border-primary/30",
        )}
      >
        <span className="flex items-center gap-2">
          <ListTree className="size-4 text-primary" />
          <span className={cn("text-xs font-black", !focus && "text-primary")}>
            {ar ? "كل الشجرة" : "Whole tree"}
          </span>
        </span>
        <span className="text-[10px] text-muted-foreground">
          {toSystemDigits(groups.length)} {ar ? "مجموعة" : "groups"} · {toSystemDigits(total)}{" "}
          {ar ? "عقدة" : "nodes"}
        </span>
      </button>
      {groups.map((g) => {
        const active = focus === g.id;
        return (
          <button
            key={g.id}
            type="button"
            onClick={() => onFocus(active ? "" : g.id)}
            aria-pressed={active}
            className={cn(
              "flex min-w-[10.5rem] max-w-[13rem] shrink-0 snap-start flex-col gap-2 rounded-2xl border p-3 text-start transition active:scale-[0.98]",
              active
                ? "border-primary/60 bg-primary/[0.07] shadow-sm shadow-primary/10"
                : "border-border/70 bg-card hover:border-primary/30",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full",
                  CATEGORY_LEVEL_TONES[0],
                )}
              >
                {categoryLevelIcon(0, "size-3.5")}
              </span>
              <span className={cn("truncate text-xs font-black", active && "text-primary")}>
                {itemLabel(g, ar)}
              </span>
            </span>
            <span className="h-1.5 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-primary/70"
                style={{ width: `${Math.max(4, (g.totalItems / maxItems) * 100)}%` }}
              />
            </span>
            <span className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
              <span>
                {toSystemDigits(g.childIds.length)} {ar ? "تصنيف" : "categories"}
              </span>
              <span className="font-bold text-foreground/80">
                {toSystemDigits(g.totalItems)} {ar ? "صنف" : "items"}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** تفاصيل المجموعة المركّزة: تصنيفاتها كشرائح مع أفعالها. */
function GroupPanel({
  ar,
  node,
  tree,
  onAdd,
  onEdit,
  onClose,
  onOpenChild,
}: {
  ar: boolean;
  node: CategoryNode;
  tree: Map<string, CategoryNode>;
  onAdd: () => void;
  onEdit: () => void;
  onClose: () => void;
  onOpenChild: (id: string) => void;
}) {
  const children = node.childIds.map((id) => tree.get(id)).filter(Boolean) as CategoryNode[];
  return (
    <div className="space-y-3 rounded-2xl border border-primary/20 bg-gradient-to-b from-primary/[0.05] to-transparent p-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full",
            CATEGORY_LEVEL_TONES[Math.min(node.depth, 2)],
          )}
        >
          {categoryLevelIcon(node.depth, "size-5")}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black">{categoryPath(node, ar)}</p>
          <p className="text-[11px] text-muted-foreground">
            {toSystemDigits(node.descendantIds.length)} {ar ? "تصنيف تابع" : "nested categories"} ·{" "}
            {toSystemDigits(node.directItems)} {ar ? "صنف مباشرة" : "direct items"} ·{" "}
            {toSystemDigits(node.totalItems)} {ar ? "مع الفروع" : "in total"}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {node.depth < MAX_CATEGORY_DEPTH && (
            <button
              type="button"
              onClick={onAdd}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-bold text-background transition hover:opacity-90 active:scale-95"
            >
              <Plus className="size-3.5 text-primary" />
              {ar ? "تصنيف هنا" : "Add here"}
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 text-xs font-bold transition hover:border-primary/40 active:scale-95"
          >
            <Pencil className="size-3.5" />
            {ar ? "تعديل" : "Edit"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl px-3 text-xs font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            {ar ? "إغلاق" : "Close"}
          </button>
        </div>
      </div>
      {children.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {children.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpenChild(c.id)}
              className="flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 text-[11px] font-bold transition hover:border-primary/40"
            >
              {categoryLevelIcon(c.depth, "size-3 text-sky-600")}
              {itemLabel(c, ar)}
              <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
                {toSystemDigits(c.totalItems)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border/80 px-3 py-2 text-[11px] text-muted-foreground">
          {ar
            ? "لا تصنيفات داخل هذه المجموعة بعد. أضف أول تصنيف ليظهر تحتها في نموذج الصنف."
            : "No categories in this group yet."}
        </p>
      )}
    </div>
  );
}
