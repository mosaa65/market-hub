import { useModules } from "@/lib/modules";
import {
  formatMovementUnit,
  isMissingMovementUnitSchema,
  MOVEMENT_UNIT_SELECT,
  movementUnitInfo,
} from "@/lib/units/movement-unit";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { supabase } from "@/integrations/supabase/client";
import { QUERY_KEYS } from "@/lib/query-keys";
import { useInventoryRealtime } from "@/domains/inventory/realtime/inventory-realtime";
import { fetchCompanyCostLayerTotals } from "@/domains/stock/services/cost-layer-summary";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import {
  Warehouse,
  Search,
  ArrowUpDown,
  AlertTriangle,
  X,
  Plus,
  Minus,
  Package,
  LayoutGrid,
  List,
  TableProperties,
  Barcode,
  Boxes,
  MapPin,
  Tag,
  CheckCircle2,
  Wallet,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Modal } from "@/components/ui/modal";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import {
  TableToolbar,
  ToolbarAction,
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { buildSearchIndex, fuzzySearch } from "@/design/fuzzy";
import { qtyCell } from "@/lib/format";
import {
  decomposeStock,
  formatDecomposed,
  formatInUnit,
  type DecomposeUnit,
} from "@/lib/stock-decompose";
import { useBreakpoint } from "@/design/breakpoints";
import { useRealtimeTable } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { money as formatMoney } from "@/lib/format";
import { ItemRoleBadge } from "@/components/item-role-badge";
import { formatFormalDateTime } from "@/lib/format-preferences";
import { VortexMetricCard } from "@/components/vortex-ui";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

export const Route = createFileRoute("/_app/inventory")({
  head: () => ({ meta: [{ title: "Inventory — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>) => ({
    productId: typeof search.productId === "string" ? search.productId : undefined,
  }),
  component: InventoryPage,
});

const INVENTORY_PAGE_SIZE = 50;

/**
 * Stock state derived purely from data already present on the row.
 * No schema change is involved — this is a client-side classification.
 */
type StockState = "negative" | "out" | "low" | "near" | "healthy" | "untracked";

/**
 * A stock row as this page needs it.
 *
 * Quantities come from public.stock_positions — the Item + Location + Owner
 * model — not from the legacy per-product `inventory` array. Catalogue rows only
 * supply presentation metadata (category, brand, barcode, shelf, min stock),
 * so the stock engine and the UI stay decoupled.
 */
type Row = {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  cost_price: number;
  min_stock: number;
  shelf_location: string | null;
  category?: { name: string; name_ar: string | null } | null;
  brand?: { name: string; name_ar: string | null } | null;
  unit?: { name?: string; short_name: string; name_ar: string | null } | null;
  /** Role columns, used to colour-code the row (see item-role-badge). */
  item_nature?: string | null;
  item_class?: string | null;
  inventory_policy?: string | null;
  byWarehouse: Record<string, number>;
  uoms?: DecomposeUnit[];
};

/** The shape public.stock_positions returns for one item/warehouse/owner. */
type StockPosition = {
  item_id: string;
  item_name: string;
  item_name_ar: string | null;
  sku: string | null;
  quantity: number;
  warehouse_id: string;
};

/**
 * Minimal typed view of the Supabase client for the stock_positions view.
 * The generated types do not know about it yet, and widening the global client
 * type would hide real type errors elsewhere.
 */
type PositionQuery = {
  data: unknown;
  error: unknown;
};
/** A resolved builder: chainable filters end in a thenable. */
type PositionBuilder = {
  eq: (column: string, value: unknown) => PositionBuilder;
  order: (column: string) => PositionBuilder;
  in: (column: string, values: string[]) => PositionBuilder;
  range: (from: number, to: number) => PositionBuilder;
  maybeSingle: () => Promise<PositionQuery>;
  then: <TResult>(onFulfilled: (value: PositionQuery) => TResult) => Promise<TResult>;
};
type PositionsTable = { select: (columns: string) => PositionBuilder };

/** Builds a typed handle on the stock_positions view (not in the generated types). */
const positionsTable = () => supabase.from("stock_positions" as never) as unknown as PositionsTable;

function InventoryPage() {
  const { t, lang } = useI18n();
  const { isModuleEnabled } = useModules();
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const canViewCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [quickFilter, setQuickFilter] = useState<"all" | "low" | "out" | "healthy">("all");
  const [viewMode, setViewMode] = usePersistedViewMode("inventory", "table");
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [detailsRow, setDetailsRow] = useState<Row | null>(null);

  const { data: warehouses } = useQuery({
    queryKey: QUERY_KEYS.warehousePicker("inventory"),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id, name, name_ar, code, is_default")
        .eq("is_active", true)
        .order("is_default", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!warehouses?.length) return;
    if (warehouseId && warehouses.some((w: any) => w.id === warehouseId)) return;
    const defaultWarehouse = warehouses.find((w: any) => w.is_default) ?? warehouses[0];
    if (defaultWarehouse?.id) setWarehouseId(defaultWarehouse.id);
  }, [warehouses, warehouseId]);

  /*
  /*
   * Streamed inventory catalogue.
   *
   * Inventory is rooted in the active physical goods (`products` with
   * `inventory_policy = 'TRACKED'` and not services), paginated by distinct
   * item IDs. For each page slice, quantities across warehouses are resolved
   * from `stock_positions` (or directly from `inventory` as fallback).
   *
   * This guarantees that even newly added products or products currently at 0 stock
   * appear in the inventory list as "out of stock" instead of vanishing completely.
   */
  const {
    data: allWarehouses,
    isLoading: isLoadingProductIds,
    isFetching: isFetchingProductIds,
  } = useQuery({
    queryKey: ["inventory", "item-ids"],
    queryFn: async () => {
      const { data, error: idsError } = await (supabase.from("products") as any)
        .select("id")
        .eq("is_active", true)
        .eq("is_custody_item", false)
        .neq("item_nature", "SERVICE")
        .neq("inventory_policy", "UNTRACKED")
        .order("name_ar", { ascending: true })
        .order("name", { ascending: true });
      if (idsError) throw idsError;
      return ((data ?? []) as { id: string }[]).map((p) => p.id);
    },
    staleTime: 30_000,
  });

  const {
    data: rowPages,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: QUERY_KEYS.inventory(warehouseId),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const from = pageParam * INVENTORY_PAGE_SIZE;
      const orderedIds = allWarehouses ?? [];
      const pageIds = orderedIds.slice(from, from + INVENTORY_PAGE_SIZE);
      if (pageIds.length === 0) return { rows: [] as Row[], hasMore: false };

      // 1. Fetch metadata for this page's products
      const { data: detailRows, error: detailsError } = await (supabase.from("products") as any)
        .select(
          "id, name, name_ar, sku, barcode, min_stock, cost_price, shelf_location, item_nature, item_class, inventory_policy, category:categories(name, name_ar), brand:brands!products_brand_id_fkey(name, name_ar), unit:units!products_unit_id_fkey(name, short_name, name_ar)",
        )
        .in("id", pageIds);
      if (detailsError) throw detailsError;

      // 2. Fetch stock quantities for this page's products across warehouses
      const byWarehouseByItem: Record<string, Record<string, number>> = {};
      for (const id of pageIds) {
        byWarehouseByItem[id] = {};
      }

      try {
        const { data: posData, error: posError } = await positionsTable()
          .select("item_id, warehouse_id, quantity")
          .eq("owner_type", "COMPANY")
          .eq("inventory_policy", "TRACKED")
          .in("item_id", pageIds);

        if (!posError && Array.isArray(posData)) {
          for (const pos of posData as StockPosition[]) {
            if (!byWarehouseByItem[pos.item_id]) byWarehouseByItem[pos.item_id] = {};
            byWarehouseByItem[pos.item_id][pos.warehouse_id] =
              (byWarehouseByItem[pos.item_id][pos.warehouse_id] ?? 0) + Number(pos.quantity ?? 0);
          }
        } else {
          // Fallback to inventory table — `owner_type` موجود في قاعدة البيانات لكنه
          // غائب عن الأنواع المولّدة، فنمرّر الطلب عبر `any` بدل حذف الفلتر
          // (الفتر ضروري لتمييز مخزون المنشأة عن الأمانات).
          const { data: invData } = await (supabase.from("inventory") as any)
            .select("product_id, warehouse_id, quantity")
            .eq("owner_type", "COMPANY")
            .in("product_id", pageIds);

          if (Array.isArray(invData)) {
            for (const inv of invData) {
              if (!byWarehouseByItem[inv.product_id]) byWarehouseByItem[inv.product_id] = {};
              byWarehouseByItem[inv.product_id][inv.warehouse_id] =
                (byWarehouseByItem[inv.product_id][inv.warehouse_id] ?? 0) +
                Number(inv.quantity ?? 0);
            }
          }
        }
      } catch {
        // Fallback gracefully with initialized 0 quantities
      }

      // 3. Fetch packaging units for stock decomposition
      const uomsByItem: Record<string, DecomposeUnit[]> = {};
      try {
        const { data: uomData } = await (supabase.from("product_uoms") as any)
          .select(
            "product_id, unit_id, factor_to_base, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)",
          )
          .in("product_id", pageIds)
          .eq("is_active", true);

        if (Array.isArray(uomData)) {
          for (const u of uomData) {
            if (!uomsByItem[u.product_id]) uomsByItem[u.product_id] = [];
            const label =
              lang === "ar"
                ? u.unit?.name_ar || u.unit?.name || u.unit?.short_name || ""
                : u.unit?.name || u.unit?.name_ar || u.unit?.short_name || "";
            uomsByItem[u.product_id].push({
              unit_id: u.unit_id,
              label,
              factor_to_base: Number(u.factor_to_base),
            });
          }
        }
      } catch {
        // Fallback gracefully without extra units
      }

      const metaById = new Map<string, any>((detailRows ?? []).map((d: any) => [d.id, d]));
      const rows: Row[] = pageIds
        .map((id): Row | null => {
          const meta = metaById.get(id);
          if (!meta) return null;
          return {
            id: meta.id,
            name: meta.name || meta.name_ar || "",
            name_ar: meta.name_ar || meta.name || null,
            sku: meta.sku ?? null,
            barcode: meta.barcode ?? null,
            min_stock: Number(meta.min_stock ?? 0),
            cost_price: Number(meta.cost_price ?? 0),
            shelf_location: meta.shelf_location ?? null,
            category: meta.category ?? null,
            brand: meta.brand ?? null,
            unit: meta.unit ?? null,
            item_nature: meta.item_nature ?? null,
            item_class: meta.item_class ?? null,
            inventory_policy: meta.inventory_policy ?? null,
            byWarehouse: byWarehouseByItem[meta.id] ?? {},
            uoms: uomsByItem[meta.id] ?? [],
          };
        })
        .filter((r): r is Row => Boolean(r));

      return { rows, hasMore: from + INVENTORY_PAGE_SIZE < orderedIds.length };
    },
    getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.length : undefined),
    enabled: allWarehouses !== undefined && !isFetchingProductIds,
    staleTime: 30_000,
  });

  // The stream never knows the catalogue size, so the total comes from the
  // id list already held in the cache — no second aggregate query, and no
  // full positions payload beyond the ids the pagination needs anyway.
  const totalCount = allWarehouses?.length ?? 0;
  const initialInventoryLoading = isLoadingProductIds || isLoading;

  // Stock value is a separate aggregate: instead of the catalogue's initial
  // cost_price, the weighted average comes from the actual cost layers the
  // stock engine maintains on every purchase/receipt movement — the same
  // moving-average number the accounting uses. Fallback to cost_price only
  // when an item has no layers at all (never transacted).
  type ValueRow = { id: string; cost_price: number | null };
  const { data: valueRows } = useQuery<ValueRow[]>({
    queryKey: ["inventory", "value"],
    queryFn: async () => {
      const { data, error: valueError } = await (supabase.from("products") as any)
        .select("id, cost_price")
        .eq("is_active", true)
        .limit(20000);
      if (valueError) throw valueError;
      return (data ?? []) as ValueRow[];
    },
    staleTime: 60_000,
  });

  // طبقات التكلفة: (كمية، قيمة) لكل صنف — المتوسط المرجح عبر خدمة المجال وRPC.
  const { data: layerRows } = useQuery<
    { product_id: string; quantity: unknown; total_value: unknown }[]
  >({
    queryKey: QUERY_KEYS.costLayers,
    queryFn: () => fetchCompanyCostLayerTotals(null),
    staleTime: 60_000,
  });

  const rows = useMemo(() => rowPages?.pages.flatMap((page) => page.rows) ?? [], [rowPages]);

  /*
   * فتح مخزون منتج مباشرة من البحث الشامل (?productId=...).
   * إن لم يكن ضمن الصفحات المحمّلة نجلب بياناته وأرصدته منفردًا.
   */
  const inventorySearch = Route.useSearch();
  const handledInventoryProduct = useRef<string | null>(null);
  useEffect(() => {
    const id = inventorySearch.productId;
    if (!id || handledInventoryProduct.current === id || isLoading) return;
    handledInventoryProduct.current = id;
    const clearParam = () =>
      navigate({
        to: "/inventory",
        search: (prev: Record<string, unknown>) => ({ ...prev, productId: undefined }),
        replace: true,
      } as never);
    const loaded = rows.find((r) => r.id === id);
    if (loaded) {
      setDetailsRow(loaded);
      clearParam();
      return;
    }
    void (async () => {
      try {
        const { data: meta } = await (supabase.from("products") as any)
          .select(
            "id, name, name_ar, sku, barcode, min_stock, cost_price, shelf_location, item_nature, item_class, inventory_policy, category:categories(name, name_ar), brand:brands!products_brand_id_fkey(name, name_ar), unit:units!products_unit_id_fkey(name, short_name, name_ar)",
          )
          .eq("id", id)
          .maybeSingle();
        if (!meta) return;
        const byWarehouse: Record<string, number> = {};
        try {
          const { data: posData } = await positionsTable()
            .select("item_id, warehouse_id, quantity")
            .eq("owner_type", "COMPANY")
            .eq("inventory_policy", "TRACKED")
            .in("item_id", [id]);
          for (const pos of (posData ?? []) as StockPosition[]) {
            byWarehouse[pos.warehouse_id] =
              (byWarehouse[pos.warehouse_id] ?? 0) + Number(pos.quantity ?? 0);
          }
        } catch {
          // الأرصدة اختيارية هنا؛ تفتح اللوحة ببيانات المنتج على الأقل.
        }
        setDetailsRow({
          id: meta.id,
          name: meta.name || meta.name_ar || "",
          name_ar: meta.name_ar || meta.name || null,
          sku: meta.sku ?? null,
          barcode: meta.barcode ?? null,
          min_stock: Number(meta.min_stock ?? 0),
          cost_price: Number(meta.cost_price ?? 0),
          shelf_location: meta.shelf_location ?? null,
          category: meta.category ?? null,
          brand: meta.brand ?? null,
          unit: meta.unit ?? null,
          item_nature: meta.item_nature ?? null,
          item_class: meta.item_class ?? null,
          inventory_policy: meta.inventory_policy ?? null,
          byWarehouse,
          uoms: [],
        });
      } catch {
        // صامت: تبقى شاشة المخزون قابلة للاستخدام.
      } finally {
        clearParam();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventorySearch.productId, isLoading, rows]);

  // Cost lookup for the valuation KPI: positions give the quantity, this map
  // gives the per-item weighted-average cost from real cost layers, and both
  // are joined in-memory for display only.
  const costById = useMemo(() => {
    const totals = new Map<string, { qty: number; value: number }>();
    for (const layer of layerRows ?? []) {
      const entry = totals.get(layer.product_id) ?? { qty: 0, value: 0 };
      entry.qty += Number(layer.quantity ?? 0);
      entry.value += Number(layer.total_value ?? 0);
      totals.set(layer.product_id, entry);
    }
    const map = new Map<string, number>();
    for (const row of valueRows ?? []) {
      const fallback = Number(row.cost_price ?? 0);
      const entry = totals.get(row.id);
      const avg = entry && entry.qty > 0 ? entry.value / entry.qty : null;
      map.set(row.id, avg != null && Number.isFinite(avg) ? avg : fallback);
    }
    return map;
  }, [valueRows, layerRows]);

  // Centralized Inventory Realtime subscription via RealtimeManager
  useInventoryRealtime({ warehouseId });

  const label = (en?: string | null, ar?: string | null) =>
    (lang === "ar" ? ar || en : en || ar) ?? "—";

  /** Quantity for the selected warehouse (or the sum across all of them). */
  const qtyFor = (r: Row) => {
    if (!warehouseId) return Object.values(r.byWarehouse).reduce((sum, value) => sum + value, 0);
    return r.byWarehouse[warehouseId] ?? 0;
  };

  /**
   * Stock classification. Derived entirely on the client from `quantity` and
   * the product's existing `min_stock` — no new column or stored state.
   */
  const stateFor = (r: Row): StockState => {
    const min = Number(r.min_stock) || 0;
    const qty = qtyFor(r);
    if (qty < 0) return "negative";
    if (min <= 0) return qty <= 0 ? "out" : "untracked";
    if (qty <= 0) return "out";
    if (qty <= min) return "low";
    if (qty <= min * 1.2) return "near";
    return "healthy";
  };

  const stateLabel = (s: StockState) =>
    s === "negative"
      ? lang === "ar"
        ? "رصيد سالب"
        : "Negative"
      : s === "out"
        ? lang === "ar"
          ? "نفد"
          : t("inventory.status.out")
        : s === "low"
          ? t("inventory.status.low")
          : s === "near"
            ? t("inventory.status.near")
            : t("inventory.status.healthy");

  /** Decomposes a quantity into higher packing units if available (e.g. 5 كرتون و 3 حبة). */
  const decomposedFor = (r: Row, qty: number) => {
    const baseLabel =
      (lang === "ar" ? r.unit?.name_ar || r.unit?.name : r.unit?.name || r.unit?.name_ar) ||
      r.unit?.short_name ||
      "";
    const segments = r.uoms && r.uoms.length > 0 ? decomposeStock(qty, r.uoms, baseLabel) : [];
    const hasPackaging = segments.length > 1 || (segments.length === 1 && segments[0].factor > 1);
    return {
      segments,
      hasPackaging,
      text: hasPackaging ? formatDecomposed(segments, lang === "ar" ? "ar" : "en") : null,
      baseText: `${qtyCell(qty)} ${baseLabel}`.trim(),
    };
  };

  const barClass = (s: StockState) =>
    s === "negative"
      ? "bg-rose-700 shadow-[0_0_8px_rgba(190,18,60,0.55)]"
      : s === "out"
        ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.45)]"
        : s === "low"
          ? "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]"
          : s === "near"
            ? "bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,0.4)]"
            : s === "healthy"
              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]"
              : "bg-muted-foreground/30";

  /* ---------------- search (fuzzy, Arabic-normalised) ---------------- */
  const searchIndex = useMemo(
    () => buildSearchIndex(rows, (r) => [r.name, r.name_ar, r.sku, r.barcode]),
    [rows],
  );

  const searched = useMemo(() => {
    const q = query.trim();
    if (!q) return rows;
    return fuzzySearch(searchIndex, q, { threshold: 0.5, requireAll: true }).map((m) => m.item);
  }, [rows, query, searchIndex]);

  /* ---------------- filters ---------------- */
  const filterDefinitions = useMemo<FilterDefinition[]>(() => {
    const defs: FilterDefinition[] = [];
    if (isModuleEnabled("multi_warehouse") && warehouses?.length) {
      defs.push({
        key: "warehouse",
        label: lang === "ar" ? "المستودع" : "Warehouse",
        type: "select",
        options: warehouses.map((w: any) => ({
          value: w.id,
          label: label(w.name, w.name_ar),
        })),
      });
    }
    defs.push({
      key: "status",
      label: t("inventory.status"),
      type: "select",
      options: [
        { value: "out", label: t("inventory.status.out") },
        { value: "low", label: t("inventory.status.low") },
        { value: "near", label: t("inventory.status.near") },
        { value: "healthy", label: t("inventory.status.healthy") },
      ],
    });
    return defs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warehouses, isModuleEnabled, lang, t]);

  const filtered = useMemo(
    () =>
      applyFilters(searched, filters, {
        status: (r) => stateFor(r),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searched, filters, warehouseId],
  );

  const displayRows = useMemo(
    () =>
      filtered.filter((r) => {
        const s = stateFor(r);
        if (quickFilter === "low") return s === "low" || s === "near";
        if (quickFilter === "out") return s === "out";
        if (quickFilter === "healthy") return s === "healthy" || s === "untracked";
        return true;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, quickFilter, warehouseId],
  );

  /* ---------------- KPI counts (over loaded rows) ---------------- */
  const kpi = useMemo(() => {
    let low = 0;
    let out = 0;
    let value = 0;
    for (const r of rows) {
      const s = stateFor(r);
      if (s === "out") out++;
      else if (s === "low" || s === "near") low++;
      if (canViewCost) value += qtyFor(r) * (costById.get(r.id) ?? (Number(r.cost_price) || 0));
    }
    return { low, out, value };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, canViewCost, warehouseId, costById]);

  /* ---------------- sort options ---------------- */
  const sortOptions = useMemo<SortOption[]>(() => {
    void sort;
    return [
      { value: "", label: lang === "ar" ? "الافتراضي (الأحدث)" : "Default (newest)" },
      { value: "on_hand", label: t("inventory.sort.on_hand") },
      { value: "min_stock", label: t("inventory.sort.min") },
      { value: "gap", label: t("inventory.sort.gap") },
      { value: "name", label: t("common.name") },
    ];
  }, [lang, t, sort]);

  const sortedRows = useMemo(() => {
    if (!sort?.key) return displayRows;
    const dir = sort.direction === "desc" ? -1 : 1;
    const val = (r: Row): string | number => {
      switch (sort.key) {
        case "on_hand":
          return qtyFor(r);
        case "min_stock":
          return Number(r.min_stock) || 0;
        case "gap":
          return Math.max(0, (Number(r.min_stock) || 0) - qtyFor(r));
        default:
          return (lang === "ar" ? r.name_ar || r.name : r.name || r.name_ar) ?? "";
      }
    };
    return [...displayRows].sort((a, b) => {
      const av = val(a);
      const bv = val(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv), lang === "ar" ? "ar" : "en") * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayRows, sort, lang, warehouseId]);

  /** التنقل إلى واجهة التسوية الكاملة مع الصنف والمستودع الحاليين. */
  const openAdjust = (r: Row) => {
    if (!warehouseId) {
      toast.error(t("inventory.select_warehouse"));
      return;
    }
    navigate({ to: "/stock-settlement", search: { productId: r.id, warehouseId } });
  };

  /* ---------------- classic table columns ---------------- */
  const columns = useMemo<DataTableColumn<Row>[]>(() => {
    const statusTone = (s: StockState) =>
      s === "negative" || s === "out"
        ? "danger"
        : s === "low" || s === "near"
          ? "warning"
          : "success";
    return [
      {
        key: "name",
        header: t("products.product"),
        sortable: true,
        width: "w-[240px]",
        sortValue: (r) => (lang === "ar" ? r.name_ar || r.name : r.name || r.name_ar) ?? "",
        cell: (r) => {
          const primary = lang === "ar" ? r.name_ar || r.name : r.name || r.name_ar || "—";
          const other = lang === "ar" ? r.name : r.name_ar;
          const secondary = other && other.trim() && other.trim() !== primary.trim() ? other : null;
          return (
            <div className="flex flex-col py-0.5">
              <span
                className="truncate text-sm font-semibold leading-snug text-foreground"
                dir={lang === "ar" ? "rtl" : "ltr"}
              >
                {primary}
              </span>
              {secondary ? (
                <span
                  className="truncate text-[11px] text-muted-foreground"
                  dir={lang === "ar" ? "ltr" : "rtl"}
                >
                  {secondary}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "role",
        header: lang === "ar" ? "الدور" : "Role",
        width: "w-[120px]",
        cell: (r) => (
          <ItemRoleBadge
            itemClass={r.item_class}
            itemNature={r.item_nature}
            inventoryPolicy={r.inventory_policy}
            isRtl={lang === "ar"}
            compact
          />
        ),
      },
      {
        key: "min_stock",
        header: t("products.min"),
        align: "end",
        sortable: true,
        width: "w-[110px]",
        sortValue: (r) => Number(r.min_stock) || 0,
        cell: (r) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {qtyCell(r.min_stock)}
          </span>
        ),
      },
      {
        key: "on_hand",
        header: t("inventory.on_hand"),
        align: "end",
        sortable: true,
        width: "w-[136px]",
        sortValue: (r) => qtyFor(r),
        cell: (r) => {
          const s = stateFor(r);
          const tone =
            s === "out"
              ? "text-red-500"
              : s === "low"
                ? "text-amber-500"
                : s === "near"
                  ? "text-orange-400"
                  : s === "healthy"
                    ? "text-emerald-500"
                    : "text-muted-foreground";
          const qty = qtyFor(r);
          const decomp = decomposedFor(r, qty);
          return (
            <div className="w-full text-right" dir="rtl">
              <span
                className={`inline-flex max-w-full items-center justify-start gap-1 font-mono text-xs font-bold tabular-nums ${tone}`}
                dir="rtl"
              >
                {decomp.hasPackaging ? (
                  <span>{decomp.text}</span>
                ) : (
                  <>
                    <span>{qtyCell(qty)}</span>
                    {(r.unit?.name_ar || r.unit?.name || r.unit?.short_name) && (
                      <span className="text-[10px] font-normal text-muted-foreground">
                        {r.unit.name_ar || r.unit.name || r.unit.short_name}
                      </span>
                    )}
                  </>
                )}
              </span>
              {decomp.hasPackaging && (
                <span className="text-[10px] font-mono text-muted-foreground/80">
                  ({decomp.baseText})
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "unit_cost_avg",
        header: lang === "ar" ? "تكلفة الوحدة (متوسط مرجح)" : "Unit cost (weighted avg)",
        align: "end",
        sortable: true,
        width: "w-[150px]",
        sortValue: (r) => costById.get(r.id) ?? (Number(r.cost_price) || 0),
        cell: (r) => {
          if (!canViewCost) return <span className="text-muted-foreground">•••</span>;
          const cost = costById.get(r.id);
          const display = cost != null ? cost : Number(r.cost_price) || 0;
          return (
            <span
              className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400"
              title={
                lang === "ar"
                  ? "المتوسط المرجح من طبقات التكلفة الفعلية"
                  : "Weighted average from actual cost layers"
              }
            >
              {formatMoney(display)}
            </span>
          );
        },
      },
      {
        key: "stock_value",
        header: lang === "ar" ? "قيمة المخزون" : "Stock value",
        align: "end",
        sortable: true,
        width: "w-[140px]",
        sortValue: (r) => qtyFor(r) * (costById.get(r.id) ?? (Number(r.cost_price) || 0)),
        cell: (r) => {
          if (!canViewCost) return <span className="text-muted-foreground">•••</span>;
          const cost = costById.get(r.id) ?? (Number(r.cost_price) || 0);
          return (
            <span className="font-mono text-xs font-bold text-foreground">
              {formatMoney(qtyFor(r) * cost)}
            </span>
          );
        },
      },
      {
        key: "status",
        header: t("inventory.status"),
        width: "w-[130px]",
        cell: (r) => {
          const s = stateFor(r);
          return (
            <StatusBadge tone={statusTone(s)} dot>
              {stateLabel(s)}
            </StatusBadge>
          );
        },
      },
      {
        key: "actions",
        header: t("common.actions"),
        align: "end",
        width: "w-[110px]",
        cell: (r) => (
          <div className="inline-flex items-center gap-1.5 pe-2">
            <IconButton
              size="sm"
              variant="outline"
              tooltip
              ariaLabel={t("inventory.adjust_stock")}
              icon={<ArrowUpDown />}
              round
              onClick={(event) => {
                event.stopPropagation();
                openAdjust(r);
              }}
            />
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, t, warehouseId, canViewCost, costById]);

  // A failed read must never look like an empty warehouse. That concealed
  // permissions/schema problems behind a misleading "no inventory" card.
  // RecordsView renders a unified error state for this now.

  return (
    <div className="space-y-4 pb-12">
      <PageHeader title={t("inventory.title")} subtitle={t("inventory.subtitle")} />

      {/* ─── KPI cards: stock health at a glance ─── */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={t("inventory.kpi.total")}
          value={totalCount ?? rows.length}
          type="count"
          subtitle={lang === "ar" ? "أصناف نشطة" : "active items"}
          icon={Package}
          tone="info"
          highlight={quickFilter === "all"}
          onClick={() => setQuickFilter("all")}
        />
        <VortexMetricCard
          title={t("inventory.kpi.low")}
          value={kpi.low}
          type="count"
          subtitle={lang === "ar" ? "تحت الحد الأدنى" : "below minimum"}
          icon={AlertTriangle}
          tone="warning"
          highlight={quickFilter === "low"}
          onClick={() => setQuickFilter("low")}
        />
        <VortexMetricCard
          title={t("inventory.kpi.out")}
          value={kpi.out}
          type="count"
          subtitle={lang === "ar" ? "بحاجة لإعادة تعبئة" : "needs restocking"}
          icon={Boxes}
          tone="danger"
          highlight={quickFilter === "out"}
          onClick={() => setQuickFilter("out")}
        />
        <VortexMetricCard
          title={t("inventory.kpi.value")}
          value={canViewCost ? kpi.value : "•••"}
          type="currency"
          currency={canViewCost}
          subtitle={lang === "ar" ? "بسعر التكلفة" : "at cost"}
          icon={Wallet}
          tone="success"
        />
      </div>

      {/* ─── Toolbar: search + filters + sort + view toggle + quick pills ─── */}
      <RecordsView
        rows={sortedRows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            countMode="total"
            loadedCount={displayRows.length}
            search={{
              value: query,
              onValueChange: setQuery,
              placeholder: t("inventory.search"),
              resultCount: totalCount ?? displayRows.length,
              loading: isFetchingProductIds || (isFetching && !isLoading),
            }}
            filters={{
              definitions: filterDefinitions,
              values: filters,
              onValueChange: (v) => {
                setFilters(v);
                const w = typeof v.warehouse === "string" ? v.warehouse : "";
                if (w) setWarehouseId(w);
              },
            }}
            sort={{
              options: sortOptions,
              value: sort?.key ?? "",
              onValueChange: (v) => setSort(v ? { key: v, direction: "asc" } : null),
              label: lang === "ar" ? "ترتيب" : "Sort",
            }}
            viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
          >
            <QuickFilterBar
              value={quickFilter}
              onChange={(id) => setQuickFilter(id as "all")}
              items={[
                {
                  id: "all",
                  label: t("inventory.quick.all"),
                  count: totalCount ?? rows.length,
                  tone: "primary",
                },
                { id: "low", label: t("inventory.quick.low"), count: kpi.low, tone: "warning" },
                { id: "out", label: t("inventory.quick.out"), count: kpi.out, tone: "danger" },
                {
                  id: "healthy",
                  label: t("inventory.quick.healthy"),
                  count: Math.max(0, rows.length - kpi.low - kpi.out),
                  tone: "success",
                },
              ]}
            />
          </TableToolbar>
        }
        loading={initialInventoryLoading}
        refreshing={isFetching && !isLoading && !isFetchingNextPage}
        error={error}
        onRetry={() => void refetch()}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        infinite
        hasMore={Boolean(hasNextPage)}
        onLoadMore={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        loadingMore={isFetchingNextPage}
        pageSize={INVENTORY_PAGE_SIZE}
        totalCount={totalCount}
        cardsInfinite
        minWidth={860}
        horizontalScroll={tableUsesHorizontalScroll}
        onRowClick={(r) => setDetailsRow(r)}
        empty={{
          icon: <Warehouse />,
          title: t("inventory.no_inventory"),
          description: t("inventory.empty_hint"),
        }}
        renderCard={(r) => {
          const s = stateFor(r);
          const primary = lang === "ar" ? r.name_ar || r.name : r.name || r.name_ar || "—";
          const other = lang === "ar" ? r.name : r.name_ar;
          const secondary = other && other.trim() && other.trim() !== primary.trim() ? other : null;
          const qty = qtyFor(r);
          const min = Number(r.min_stock) || 0;
          return (
            <div
              className={`card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-r-4 p-4 transition-all duration-200 sm:p-5 ${
                s === "out"
                  ? "border-r-red-500 hover:border-red-500/60"
                  : s === "low"
                    ? "border-r-amber-500 hover:border-amber-500/60"
                    : s === "near"
                      ? "border-r-orange-400 hover:border-orange-400/60"
                      : s === "healthy"
                        ? "border-r-emerald-500 hover:border-primary/40"
                        : "border-r-muted-foreground/40"
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="inline-flex max-w-[110px] items-center gap-1 truncate rounded-full border border-primary/20 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                    <Tag className="size-3 shrink-0" />
                    <span className="truncate">
                      {label(r.category?.name, r.category?.name_ar) ||
                        (lang === "ar" ? "عام" : "General")}
                    </span>
                  </span>
                  <ItemRoleBadge
                    itemClass={r.item_class}
                    itemNature={r.item_nature}
                    inventoryPolicy={r.inventory_policy}
                    isRtl={lang === "ar"}
                    compact
                  />
                </div>
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    s === "out"
                      ? "bg-red-500 ring-2 ring-red-500/20"
                      : s === "low"
                        ? "bg-amber-500 ring-2 ring-amber-500/20"
                        : s === "near"
                          ? "bg-orange-400 ring-2 ring-orange-400/20"
                          : s === "healthy"
                            ? "bg-emerald-500 ring-2 ring-emerald-500/20"
                            : "bg-muted-foreground/40"
                  }`}
                  title={stateLabel(s)}
                />
              </div>

              <div className="mb-3">
                <h4
                  className="line-clamp-2 text-sm font-bold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-base"
                  dir={lang === "ar" ? "rtl" : "ltr"}
                >
                  {primary}
                </h4>
              </div>

              <div className="mb-3.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                {r.barcode && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-surface-2/70 px-2 py-0.5 font-mono text-[10px]">
                    <Barcode className="size-2.5" />
                    <span>{r.barcode}</span>
                  </span>
                )}
                {r.shelf_location && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-surface-2/70 px-2 py-0.5 text-[10px]">
                    <MapPin className="size-2.5" />
                    <span>{r.shelf_location}</span>
                  </span>
                )}
                {min > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-500">
                    <Boxes className="size-2.5" />
                    <span>{qtyCell(min)}</span>
                  </span>
                )}
              </div>

              <div className="mt-auto flex items-end justify-between gap-2 border-t border-border/60 pt-3">
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground">
                    {t("inventory.on_hand")}
                  </p>
                  {(() => {
                    const decomp = decomposedFor(r, qty);
                    return (
                      <div className="flex flex-col">
                        <div className="flex items-baseline gap-1.5">
                          <p
                            className={`font-mono text-base font-bold tracking-tight ${
                              s === "out"
                                ? "text-red-500"
                                : s === "low"
                                  ? "text-amber-500"
                                  : s === "near"
                                    ? "text-orange-400"
                                    : s === "healthy"
                                      ? "text-emerald-500"
                                      : "text-foreground"
                            }`}
                          >
                            {decomp.hasPackaging ? decomp.text : qtyCell(qty)}
                          </p>
                          {!decomp.hasPackaging &&
                            (r.unit?.name_ar || r.unit?.name || r.unit?.short_name) && (
                              <span className="text-xs font-semibold text-muted-foreground">
                                {r.unit.name_ar || r.unit.name || r.unit.short_name}
                              </span>
                            )}
                        </div>
                        {decomp.hasPackaging && (
                          <p className="text-[11px] font-mono text-muted-foreground">
                            ({decomp.baseText})
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  {min > 0 && qty < min && (
                    <p className="text-[10px] font-mono text-red-500/80">
                      {t("inventory.diff")}: {qtyCell(min - qty)}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                  <IconButton
                    size="sm"
                    variant="outline"
                    tooltip
                    ariaLabel={t("inventory.adjust_stock")}
                    icon={<ArrowUpDown className="size-3.5" />}
                    round
                    onClick={(event) => {
                      event.stopPropagation();
                      openAdjust(r);
                    }}
                  />
                </div>
              </div>
            </div>
          );
        }}
        renderListRow={(r) => {
          const s = stateFor(r);
          const primary = lang === "ar" ? r.name_ar || r.name : r.name || r.name_ar || "—";
          const qty = qtyFor(r);
          const min = Number(r.min_stock) || 0;
          return (
            <div className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:p-4 md:flex-row md:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden
                  className={`h-11 w-1.5 shrink-0 rounded-full sm:h-12 ${barClass(s)}`}
                />
                <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
                  <Package className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4
                      className="truncate text-sm font-bold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-base"
                      dir={lang === "ar" ? "rtl" : "ltr"}
                    >
                      {primary}
                    </h4>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 bg-surface-2/70 px-2 py-0.5 text-[10px] text-muted-foreground">
                      {label(r.category?.name, r.category?.name_ar) ||
                        (lang === "ar" ? "عام" : "General")}
                    </span>
                    <ItemRoleBadge
                      itemClass={r.item_class}
                      itemNature={r.item_nature}
                      inventoryPolicy={r.inventory_policy}
                      isRtl={lang === "ar"}
                      compact
                    />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    {r.barcode ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">
                        <Barcode className="size-2.5" />
                        <span>{r.barcode}</span>
                      </span>
                    ) : null}
                    {r.shelf_location ? (
                      <span className="inline-flex items-center gap-1 text-[10px]">
                        <MapPin className="size-2.5" />
                        <span className="font-mono">{r.shelf_location}</span>
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-3 ps-4 text-xs sm:gap-4 md:ps-0">
                {min > 0 && (
                  <div className="hidden items-center gap-1 rounded-xl border border-border/40 bg-surface-2/60 px-2.5 py-1 text-[11px] text-muted-foreground sm:flex">
                    <Boxes className="size-3" />
                    <span className="font-mono">{qtyCell(min)}</span>
                  </div>
                )}
                <StatusBadge
                  tone={
                    s === "out" ? "danger" : s === "low" || s === "near" ? "warning" : "success"
                  }
                  dot
                >
                  {stateLabel(s)}
                </StatusBadge>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/50 ps-4 pt-2 md:justify-end md:border-t-0 md:pt-0">
                <div className="text-start md:text-end">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    {t("inventory.on_hand")}
                  </p>
                  {(() => {
                    const decomp = decomposedFor(r, qty);
                    return (
                      <div className="flex flex-col md:items-end">
                        <p
                          className={`font-mono text-base font-bold tracking-tight sm:text-lg ${
                            s === "out"
                              ? "text-red-500"
                              : s === "low"
                                ? "text-amber-500"
                                : s === "near"
                                  ? "text-orange-400"
                                  : s === "healthy"
                                    ? "text-emerald-500"
                                    : "text-foreground"
                          }`}
                        >
                          {decomp.hasPackaging
                            ? decomp.text
                            : `${qtyCell(qty)} ${(r.unit?.name_ar || r.unit?.name || r.unit?.short_name) ?? ""}`.trim()}
                        </p>
                        {decomp.hasPackaging && (
                          <p className="text-[11px] font-mono text-muted-foreground">
                            ({decomp.baseText})
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  {canViewCost && min > 0 && qty < min && (
                    <p className="text-[10px] font-mono text-red-500/80">
                      {t("inventory.diff")}: {qtyCell(min - qty)}
                    </p>
                  )}
                </div>
                <IconButton
                  size="sm"
                  variant="outline"
                  tooltip
                  ariaLabel={t("inventory.adjust_stock")}
                  icon={<ArrowUpDown className="size-3.5" />}
                  round
                  onClick={(event) => {
                    event.stopPropagation();
                    openAdjust(r);
                  }}
                />
              </div>
            </div>
          );
        }}
      />

      <p className="px-1 text-[11px] text-muted-foreground/70">{t("inventory.scope_hint")}</p>

      {/* ─── بطاقة تفاصيل الصنف: كل المعلومات والحركات والتكلفة في شيت جانبي أنيق ─── */}
      {detailsRow && (
        <InventoryItemDetailsSheet
          row={detailsRow}
          warehouseId={warehouseId}
          onClose={() => setDetailsRow(null)}
          onAdjust={() => {
            setDetailsRow(null);
            openAdjust(detailsRow);
          }}
        />
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── */
/*  بطاقة تفاصيل الصنف — نفس نمط شيت تفاصيل الأرصدة الافتتاحية               */
/*  تعرض كل معلومات الصنف + التكلفة الذكية (المتوسط المرجح) + أحدث الحركات   */
/* ──────────────────────────────────────────────────────────────────────────── */

type MovementLite = {
  id: string;
  movement_type: string;
  quantity: number;
  unit_cost: number | null;
  total_cost: number | null;
  note: string | null;
  created_at: string;
  warehouses: { name: string; name_ar: string | null } | null;
  /** لقطة وحدة الإدخال (قد تغيب قبل تطبيق ترحيل 20261231000002). */
  entered_quantity?: number | null;
  uom_conversion_factor?: number | null;
  uom?: { name: string | null; name_ar: string | null; short_name: string | null } | null;
};

function InventoryItemDetailsSheet({
  row,
  warehouseId,
  onClose,
  onAdjust,
}: {
  row: Row;
  warehouseId: string;
  onClose: () => void;
  onAdjust: () => void;
}) {
  const { lang } = useI18n();
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const isRtl = lang === "ar";
  const canSeeCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");

  const qty = (() => {
    if (!warehouseId) return Object.values(row.byWarehouse).reduce((sum, v) => sum + v, 0);
    return row.byWarehouse[warehouseId] ?? 0;
  })();

  /* التكلفة الذكية: المتوسط المرجح الفعلي من طبقات التكلفة (حركات الشراء)،
     وليس السعر المبدئي/التقديري في بطاقة الصنف. يُحسب محرك التكلفة فعلياً
     بنفس المعادلة عند كل حركة، وهنا نقرأ النتيجة للعرض فقط. */
  const avgCost = useQuery<{ avg_cost: number | null; fallback: number | null }>({
    queryKey: [...QUERY_KEYS.costLayers, "item", row.id],
    queryFn: async () => {
      const { data, error } = await (supabase.from("item_cost_layers" as never) as any)
        .select("quantity, total_value")
        .eq("product_id", row.id)
        .eq("owner_type", "COMPANY");
      if (error) throw error;
      const rows = (data ?? []) as { quantity: number | string; total_value: number | string }[];
      let totalQty = 0;
      let totalValue = 0;
      for (const layer of rows) {
        totalQty += Number(layer.quantity ?? 0);
        totalValue += Number(layer.total_value ?? 0);
      }
      return {
        avg_cost: totalQty > 0 ? totalValue / totalQty : null,
        fallback: Number(row.cost_price) || null,
      };
    },
    staleTime: 15_000,
  });

  const smartCost = avgCost.data?.avg_cost ?? avgCost.data?.fallback ?? null;
  const stockValue = canSeeCost && smartCost != null ? qty * smartCost : null;
  const unitLabel =
    (isRtl ? row.unit?.name_ar || row.unit?.name : row.unit?.name || row.unit?.name_ar) ??
    row.unit?.short_name ??
    "";
  const minimum = Number(row.min_stock) || 0;
  const stockTone =
    qty < 0 || qty <= 0 ? "danger" : minimum > 0 && qty <= minimum * 1.2 ? "warning" : "success";
  const stockLabel =
    qty < 0
      ? isRtl
        ? "رصيد سالب"
        : "Negative stock"
      : qty <= 0
        ? isRtl
          ? "نفد المخزون"
          : "Out of stock"
        : minimum > 0 && qty <= minimum
          ? isRtl
            ? "أقل من الحد الأدنى"
            : "Below minimum"
          : minimum > 0 && qty <= minimum * 1.2
            ? isRtl
              ? "قريب من الحد الأدنى"
              : "Near minimum"
            : isRtl
              ? "متوفر"
              : "In stock";
  const quantityParts = row.uoms?.length ? decomposeStock(qty, row.uoms, unitLabel) : [];
  const hasPackaging =
    quantityParts.length > 1 || (quantityParts.length === 1 && quantityParts[0].factor > 1);
  /* اختيار وحدة العرض: تفكيك مرتّب (الافتراضي) أو وحدة واحدة يحددها المستخدم */
  const [displayUnitId, setDisplayUnitId] = useState<string | null>(null);
  const displayUnits: { id: string; label: string }[] = [
    { id: "", label: unitLabel || (isRtl ? "الوحدة الأساسية" : "Base") },
    ...(row.uoms ?? []).map((u) => ({ id: u.unit_id, label: u.label })),
  ];
  const displayText =
    displayUnitId != null && row.uoms?.length
      ? formatInUnit(qty, row.uoms, displayUnitId, unitLabel)
      : hasPackaging
        ? formatDecomposed(quantityParts, isRtl ? "ar" : "en")
        : qtyCell(qty);

  /* أحدث حركات الصنف (كل المستودعات أو المستودع المحدد) */
  const movements = useQuery<MovementLite[]>({
    queryKey: ["inventory", "item-movements", row.id, warehouseId],
    queryFn: async () => {
      const baseSelect =
        "id, movement_type, quantity, unit_cost, total_cost, note, created_at, warehouses(name, name_ar)";
      const load = (select: string) => {
        let q = (supabase.from("stock_movements") as any)
          .select(select)
          .eq("product_id", row.id)
          .order("created_at", { ascending: false })
          .limit(12);
        if (warehouseId) q = q.eq("warehouse_id", warehouseId);
        return q;
      };
      let { data, error } = await load(`${baseSelect}, ${MOVEMENT_UNIT_SELECT}`);
      // قاعدة لم يُطبَّق عليها ترحيل وحدة الحركة بعد: نعرض الحركات بوحدة الأساس.
      if (error && isMissingMovementUnitSchema(error)) ({ data, error } = await load(baseSelect));
      if (error) throw error;
      return (data ?? []) as MovementLite[];
    },
    staleTime: 10_000,
  });

  const movementLabel = (type: string) => {
    const map: Record<string, { ar: string; en: string }> = {
      purchase: { ar: "شراء / توريد", en: "Purchase" },
      sale: { ar: "بيع / صرف", en: "Sale" },
      adjustment: { ar: "تسوية جردية", en: "Adjustment" },
      opening: { ar: "رصيد أول المدة", en: "Opening" },
      transfer_in: { ar: "تحويل وارد", en: "Transfer in" },
      transfer_out: { ar: "تحويل صادر", en: "Transfer out" },
      return_in: { ar: "مرتجع وارد", en: "Return in" },
      return_out: { ar: "مرتجع صادر", en: "Return out" },
      purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
      sale_return: { ar: "مرتجع مبيعات", en: "Sales return" },
      production_in: { ar: "ناتج إنتاج", en: "Production out" },
      production_out: { ar: "صرف إنتاج", en: "Production issue" },
    };
    const entry = map[type];
    return entry ? (isRtl ? entry.ar : entry.en) : type;
  };

  const infoRows: { label: string; value: string }[] = [
    { label: isRtl ? "الرمز (SKU)" : "SKU", value: row.sku ?? "—" },
    { label: isRtl ? "الباركود" : "Barcode", value: row.barcode ?? "—" },
    {
      label: isRtl ? "التصنيف" : "Category",
      value:
        (isRtl
          ? row.category?.name_ar || row.category?.name
          : row.category?.name || row.category?.name_ar) ?? "—",
    },
    {
      label: isRtl ? "الماركة" : "Brand",
      value:
        (isRtl ? row.brand?.name_ar || row.brand?.name : row.brand?.name || row.brand?.name_ar) ??
        "—",
    },
    {
      label: isRtl ? "وحدة القياس" : "Unit",
      value:
        (isRtl ? row.unit?.name_ar || row.unit?.name : row.unit?.name || row.unit?.name_ar) ??
        row.unit?.short_name ??
        "—",
    },
    { label: isRtl ? "موقع الرف" : "Shelf", value: row.shelf_location ?? "—" },
    {
      label: isRtl ? "الحد الأدنى" : "Minimum",
      value: qtyCell(row.min_stock),
    },
    { label: isRtl ? "الرصيد الحالي" : "On hand", value: `${qtyCell(qty)}` },
  ];

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="left"
        dir={isRtl ? "rtl" : "ltr"}
        className="flex h-dvh w-full flex-col gap-0 overflow-hidden border-s border-border/80 bg-background/95 p-0 shadow-2xl backdrop-blur-xl sm:max-w-xl"
      >
        <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 pe-14 sm:p-6 sm:pe-14">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-xs">
              <Package className="size-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="min-w-0 text-base font-black text-foreground sm:text-lg">
                  {isRtl ? row.name_ar || row.name : row.name || row.name_ar}
                </SheetTitle>
                <StatusBadge tone={stockTone} dot>
                  {stockLabel}
                </StatusBadge>
              </div>
              <SheetDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                {row.sku ? <span className="font-mono">{row.sku}</span> : null}
                {row.sku && row.barcode ? <span aria-hidden>·</span> : null}
                {row.barcode ? <span className="font-mono">{row.barcode}</span> : null}
                {!row.sku && !row.barcode
                  ? isRtl
                    ? "تفاصيل الرصيد والتكلفة والحركات"
                    : "Stock, cost and movement details"
                  : null}
              </SheetDescription>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 custom-scrollbar sm:p-6">
          <section className="rounded-2xl border border-primary/20 bg-primary/[0.045] p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  {isRtl ? "الرصيد المتاح" : "Available stock"}
                </p>
                <p
                  className="mt-1 font-mono text-3xl font-black leading-tight text-foreground"
                  dir="rtl"
                >
                  {displayText}
                </p>
                {row.uoms?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {displayUnits.map((u) => (
                      <button
                        key={u.id || "base"}
                        type="button"
                        onClick={() => setDisplayUnitId((prev) => (prev === u.id ? null : u.id))}
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
                          displayUnitId === u.id
                            ? "border-primary/50 bg-primary/15 text-primary"
                            : "border-border/70 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
                        )}
                      >
                        {u.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {displayUnitId
                    ? (row.uoms?.find((u) => u.unit_id === displayUnitId)?.label ?? unitLabel)
                    : unitLabel || (isRtl ? "الوحدة الأساسية" : "Base unit")}
                  <span className="mx-1.5" aria-hidden>
                    ·
                  </span>
                  {isRtl ? "في المستودع المحدد" : "in selected warehouse"}
                </p>
              </div>
              <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/15 bg-background/70 text-primary">
                <Warehouse className="size-5" />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-primary/10 pt-3 text-xs">
              <span className="text-muted-foreground">
                {isRtl ? "الحد الأدنى" : "Minimum level"}
              </span>
              <span className="font-mono font-bold text-foreground" dir="rtl">
                {qtyCell(minimum)} {unitLabel}
              </span>
            </div>
          </section>

          {canSeeCost ? (
            <section className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-border/70 bg-card p-3.5">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {isRtl ? "متوسط تكلفة الوحدة" : "Weighted unit cost"}
                </p>
                <p className="mt-2 font-mono text-base font-black text-emerald-600 dark:text-emerald-400">
                  {avgCost.isLoading ? "…" : smartCost != null ? formatMoney(smartCost) : "—"}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.045] p-3.5">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  {isRtl ? "قيمة الرصيد" : "Stock value"}
                </p>
                <p className="mt-2 font-mono text-base font-black text-emerald-600 dark:text-emerald-400">
                  {stockValue != null ? formatMoney(stockValue) : "—"}
                </p>
              </div>
            </section>
          ) : null}

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-foreground">
                {isRtl ? "بيانات الصنف" : "Item information"}
              </h4>
              <ItemRoleBadge
                itemClass={row.item_class}
                itemNature={row.item_nature}
                inventoryPolicy={row.inventory_policy}
                isRtl={isRtl}
              />
            </div>
            <dl className="grid grid-cols-2 gap-2">
              {infoRows.map((info) => (
                <div
                  key={info.label}
                  className="min-w-0 rounded-xl border border-border/60 bg-card px-3 py-2.5"
                >
                  <dt className="text-[10px] font-medium text-muted-foreground">{info.label}</dt>
                  <dd className="mt-1 truncate text-xs font-semibold text-foreground" dir="auto">
                    {info.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-bold text-foreground">
                {isRtl ? "آخر الحركات" : "Recent movements"}
              </h4>
              <span className="text-[10px] text-muted-foreground">
                {movements.data?.length ?? 0}
              </span>
            </div>
            {movements.isLoading ? (
              <div
                className="space-y-2"
                aria-label={isRtl ? "جارٍ تحميل الحركات" : "Loading movements"}
              >
                {[0, 1, 2].map((item) => (
                  <div key={item} className="h-14 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
            ) : !movements.data?.length ? (
              <div className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                {isRtl ? "لا توجد حركات مسجلة لهذا الصنف بعد." : "No movements recorded yet."}
              </div>
            ) : (
              <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card">
                {movements.data.map((movement) => {
                  const positive = Number(movement.quantity) >= 0;
                  const total =
                    movement.total_cost != null
                      ? Number(movement.total_cost)
                      : movement.unit_cost != null
                        ? Math.abs(Number(movement.quantity) * Number(movement.unit_cost))
                        : null;
                  const movementUnitText = formatMovementUnit(movementUnitInfo(movement, isRtl));
                  const movementWarehouse = isRtl
                    ? movement.warehouses?.name_ar || movement.warehouses?.name
                    : movement.warehouses?.name || movement.warehouses?.name_ar;
                  return (
                    <div
                      key={movement.id}
                      className="flex items-center justify-between gap-3 px-3 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex rounded-md px-2 py-1 text-[10px] font-bold",
                              positive
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                            )}
                          >
                            {movementLabel(movement.movement_type)}
                          </span>
                          <span className="inline-flex items-center gap-1 truncate text-[10px] text-muted-foreground">
                            <MapPin className="size-3 shrink-0" />
                            {movementWarehouse ?? "—"}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[10px] text-muted-foreground">
                          {formatFormalDateTime(movement.created_at, { isRtl }).full}
                        </p>
                      </div>
                      <div className="shrink-0 text-end" dir="rtl">
                        <p
                          className={cn(
                            "font-mono text-sm font-bold tabular-nums",
                            positive
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400",
                          )}
                        >
                          {positive ? "+" : ""}
                          {qtyCell(Number(movement.quantity))}
                        </p>
                        {movementUnitText ? (
                          <p
                            className="mt-0.5 text-[10px] font-semibold text-muted-foreground"
                            title={
                              isRtl ? "الوحدة التي تمت بها الحركة" : "Unit used on the document"
                            }
                          >
                            {movementUnitText}
                          </p>
                        ) : null}
                        {canSeeCost && total != null ? (
                          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                            {formatMoney(total)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <div className="shrink-0 border-t border-border/60 bg-background/95 p-4 sm:px-6">
          <Button className="w-full" onClick={onAdjust}>
            <ArrowUpDown className="size-4" />
            {isRtl ? "تسوية المخزون" : "Adjust stock"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
