import { FormCombobox } from "@/components/products/product-form-combobox";
import { UnitFormDialog } from "@/components/units/unit-form-dialog";
import { selectableUnits } from "@/lib/units/unit-registry";
import {
  CatalogQuickAddDialog,
  unitDimensionLabel,
  type CatalogQuickAddKind,
} from "@/components/products/catalog-quick-add-dialog";
import { cn } from "@/lib/utils";
import {
  VortexTextInput,
  VortexCurrencyInput,
  VortexNumberInput,
  VortexMetricCard,
} from "@/components/vortex-ui";
import { toSystemDigits } from "@/lib/format-preferences";
import { useModules } from "@/lib/modules";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PackagePlus as PackagePlusIcon } from "lucide-react";
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/page-header";
import { InventoryItemPreview } from "@/components/stock/inventory-item-details";
import { ProductInvoiceActions } from "@/components/products/product-invoice-actions";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useCatalogModules } from "@/lib/catalog-modules";
import { CatalogModulesDialog } from "@/components/catalog-modules-dialog";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { formFields, moveFieldFocus, navigationScope } from "@/lib/keyboard/form-navigation";
import {
  Plus,
  Package,
  Pencil,
  Eye,
  Trash2,
  Settings,
  ExternalLink,
  Power,
  ScanBarcode,
  LayoutGrid,
  List,
  TableProperties,
  Boxes,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Coins,
  TrendingUp,
  Tag,
  Barcode,
  MapPin,
  Loader2,
  Check,
  SlidersHorizontal,
  X,
  Copy,
  ShieldCheck,
  Scale,
  Globe2,
  Award,
  Bookmark,
  Sparkles,
  ArrowLeft,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/lib/auth";
import {
  deleteProductSafely,
  setProductActive,
  describeReferences,
  isHistoryOnly,
  type DeleteOutcome,
  type ReferenceCounts,
} from "@/lib/safety";
import { fuzzySearch, buildSearchIndex } from "@/design/fuzzy";
import { getCompanyCurrencySymbol, moneyCell, qtyCell } from "@/lib/format";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { NumberInput, fieldSurfaceClass } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { FormField } from "@/components/ui/form-field";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import {
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsToolbarSurface } from "@/components/ui/records-toolbar-surface";
import { PrimaryAction } from "@/components/ui/primary-action";
import { RecordsSkeleton, RecordsEmpty } from "@/components/ui/records-states";
import { LoadMoreFooter } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  ItemRoleBadge,
  resolveItemClass,
  ITEM_ROLE_STYLES,
  type ItemClass,
} from "@/components/item-role-badge";
import { ProductFieldSettings } from "@/components/products/product-field-settings";
import {
  ProductUomSettingsEditor,
  buildConversionNote,
  deriveConversion,
  type ProductUomDraft,
} from "@/components/products/product-uom-settings-editor";
import { useProductFieldVisibility } from "@/hooks/use-product-field-visibility";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { PRODUCTS_COLUMNS } from "@/lib/records/registries";
import { useCanViewProfit } from "@/hooks/use-can-view-profit";
import {
  computeProfit,
  formatPct,
  profitTone,
  PROFIT_TONE_SURFACE,
  PROFIT_TONE_TEXT,
} from "@/lib/pricing/profit";
import type { ProductFieldKey } from "@/lib/product-field-visibility";
import { useBreakpoint } from "@/design/breakpoints";
import { useRealtimeTable } from "@/lib/realtime";
import { unitDimensionFilters, unitDimensionMeta } from "@/components/products/unit-dimensions";
import {
  CircleOff,
  Package as PackageIcon,
  PackageCheck,
  Recycle,
  Wheat,
  Wrench,
} from "lucide-react";

import { registerRealtimeRowPatcher } from "@/lib/realtime";
import { productKeys } from "@/lib/query-keys";
import { saveProductUomSettingsFn } from "@/functions/inventory/save-product-uom-settings";
import { getStockSettings } from "@/lib/stock-settings";
import {
  DEFAULT_USER_ITEM_POLICY_PREFERENCES,
  readUserItemPolicyPreferences,
  saveUserItemPolicyPreferences,
  type UserItemPolicyPreferences,
} from "@/lib/items/user-policy-preferences";
import {
  COSTING_METHOD_LABELS,
  DEFAULT_ITEM_POLICY,
  INVENTORY_POLICY_LABELS,
  ITEM_NATURE_LABELS,
  TRACKING_LABELS,
  validateItemPolicy,
  type CostingMethod,
  type InventoryPolicy,
  type ItemNature,
  type ItemTracking,
} from "@/lib/items";
import { invalidateProductCaches } from "@/lib/products/invalidate-product-caches";

/** وصف مختصر وأيقونة لكل دور صنف — تُعرض في قائمة «دور المنتج». */
const ITEM_ROLE_HINTS: Record<
  ItemClass,
  { ar: string; en: string; icon: React.ReactNode; tone: string }
> = {
  RAW_MATERIAL: {
    ar: "يدخل في التصنيع أو الطحن ولا يُباع كما هو غالبًا",
    en: "Consumed in production",
    icon: <Wheat className="size-3.5" />,
    tone: "bg-amber-500/12 text-amber-600 dark:text-amber-300",
  },
  FINISHED_GOOD: {
    ar: "منتج جاهز للبيع — الخيار المعتاد لأغلب الأصناف",
    en: "Ready for sale — the usual choice",
    icon: <PackageCheck className="size-3.5" />,
    tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
  },
  BY_PRODUCT: {
    ar: "ينتج تبعًا لعملية تصنيع، مثل النخالة",
    en: "Produced alongside a main product",
    icon: <Recycle className="size-3.5" />,
    tone: "bg-orange-500/12 text-orange-600 dark:text-orange-300",
  },
  SERVICE: {
    ar: "عمل أو أجرة بلا مخزون، مثل التوصيل أو الطحن",
    en: "Work or fee with no stock",
    icon: <Wrench className="size-3.5" />,
    tone: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
  },
  NON_STOCK_ITEM: {
    ar: "يُشترى أو يُباع دون تتبع رصيده في المخزن",
    en: "Bought or sold without stock tracking",
    icon: <CircleOff className="size-3.5" />,
    tone: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
  },
  PACKAGING: {
    ar: "أكياس وكراتين وعبوات تُستهلك في التعبئة",
    en: "Bags and cartons used for packing",
    icon: <PackageIcon className="size-3.5" />,
    tone: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
  },
};

export const Route = createFileRoute("/_app/products")({
  head: () => ({ meta: [{ title: "المنتجات — فورتيكس ERP" }] }),
  validateSearch: (search: Record<string, unknown>) => ({
    barcode: typeof search.barcode === "string" ? search.barcode : undefined,
    productId: typeof search.productId === "string" ? search.productId : undefined,
  }),
  component: ProductsPage,
});

const PRODUCTS_PAGE_SIZE = 50;

type ProductRow = {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  sale_price: number;
  cost_price: number;
  tax_rate: number;
  min_stock: number;
  package_type_id: string | null;
  /** الوزن الصافي الثابت للعبوة؛ يستخدم لاقتراح كمية الكيس في الشراء والطحن. */
  package_weight_kg: number | null;
  shelf_location: string | null;
  origin_id: string | null;
  quality_grade_id: string | null;
  is_active: boolean;
  category_id: string | null;
  brand_id: string | null;
  unit_id: string | null;
  base_uom_id?: string | null;
  sales_uom_id?: string | null;
  purchase_uom_id?: string | null;
  /**
   * The role the item plays — raw grain, finished flour, a by-product, a
   * service or a consumable. Selected alongside item_nature so the screen can
   * colour-code the row instead of asking the reader to interpret enum codes.
   */
  item_class: string | null;
  category?: { name: string; name_ar: string | null } | null;
  brand?: { name: string; name_ar: string | null } | null;
  unit?: { name?: string; short_name: string; name_ar: string | null } | null;
  origin?: { id: string; name: string; name_ar: string | null; code: string } | null;
  quality?: {
    id: string;
    name: string;
    name_ar: string | null;
    code: string;
    sort_order?: number;
  } | null;
  item_nature?: ItemNature;
  inventory_policy?: InventoryPolicy;
  tracking?: ItemTracking;
  costing_method?: CostingMethod;
  batch_dispatch_strategy?: "FEFO" | "FIFO" | "MANUAL" | null;
  is_sellable?: boolean;
  is_purchasable?: boolean;
  compatibilities?: { vehicle_model_id: string }[];
};

type ProductBaseRow = Omit<
  ProductRow,
  | "shelf_location"
  | "origin_id"
  | "quality_grade_id"
  | "category"
  | "brand"
  | "unit"
  | "origin"
  | "quality"
  | "compatibilities"
>;

type PackagingTypeRow = {
  id: string;
  code: string;
  name_ar: string;
  name_en: string | null;
  is_active: boolean;
  sort_order: number;
};

/** Neutral reference counts — used before the guard has answered. */
const EMPTY_COUNTS: ReferenceCounts = {
  salesItems: 0,
  purchaseItems: 0,
  salesReturns: 0,
  purchaseReturns: 0,
  transfers: 0,
  stockMovements: 0,
  inventoryRows: 0,
  compatibilities: 0,
  custodyEntries: 0,
  blockingTotal: 0,
  canDelete: false,
  hasHistory: false,
};

type QuickFilter = "all" | "active" | "inactive" | "has_min_stock";

/*
 * Realtime row contract for products.
 *
 * A catalogue row carries joined display data (`category`, `unit`, `brand`) that
 * a raw `postgres_changes` payload does not contain. Merging a payload over a
 * row that is already in the stream is fine — the joins survive the spread.
 * *Inserting* a brand-new raw row is not: the new product would appear with no
 * category and no unit until the next refetch.
 *
 * Returning `null` for that case tells the shared hook to skip the patch and
 * reconcile from the server instead, which is the only way to get a complete
 * row. UPDATE and DELETE stay on the cheap path.
 */
registerRealtimeRowPatcher<ProductRow>("products", ({ eventType }) =>
  eventType === "INSERT" ? null : ({} as ProductRow),
);

function ProductsPage() {
  const { checkQuota } = useModules();
  const { t, lang } = useI18n();
  const { config } = useCatalogModules();
  const { isModuleEnabled } = useModules();
  const { user, hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const canViewCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");
  const canViewProfit = useCanViewProfit() && canViewCost;
  const qc = useQueryClient();
  const searchParams = Route.useSearch();
  const navigateTo = useNavigate();
  /** ينتقل إلى شاشة المخزون ويفتح بطاقة الصنف مباشرة. */
  const openProductInInventory = (productId: string) => {
    setSelectedProductDetail(null);
    void navigateTo({ to: "/inventory", search: { productId } } as never);
  };
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [open, setOpen] = useState(false);
  const [prefillBarcode, setPrefillBarcode] = useState<string | undefined>(undefined);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  /*
   * View mode is persisted per screen (§2: "the choice is remembered for the
   * user"). It used to be a plain `useState`, so leaving Products and coming
   * back silently reset the operator's choice back to the grid.
   */
  const [viewMode, setViewMode] = usePersistedViewMode("products", "table");
  const [selectedProductDetail, setSelectedProductDetail] = useState<ProductRow | null>(null);
  /* معاينة مخزون الصنف داخل شيت المنتج (بدل الانتقال لشاشة المخزون). */
  const [inventoryPeekId, setInventoryPeekId] = useState<string | null>(null);
  const [peekReturn, setPeekReturn] = useState(false);
  const selectedProductDetailId = selectedProductDetail?.id ?? null;
  useEffect(() => {
    setInventoryPeekId(null);
    setPeekReturn(false);
  }, [selectedProductDetailId]);
  const [copiedBarcode, setCopiedBarcode] = useState<string | null>(null);
  const {
    visibility,
    isVisible: isFieldVisible,
    toggle: toggleField,
    reset: resetFields,
  } = useProductFieldVisibility();

  /*
   * The "visible columns" registry (§9.1). `useProductFieldVisibility` above
   * governs the *card/detail/form* markup, which is a different question from
   * which table columns are drawn — a field can be worth showing on a card and
   * not in the table. This hook owns the table, and is shared with every other
   * records screen.
   */
  const productColumns = useColumnVisibility("products", PRODUCTS_COLUMNS);
  /** حقل واحد يُسأل عنه كثيراً؛ اختصار يمنع تكرار السطر الطويل في القوالب. */
  const show = (key: ProductFieldKey) => isFieldVisible("view", key);
  /** نفس الاختصار لسطح التفاصيل. */
  const showDetail = (key: ProductFieldKey) => isFieldVisible("detail", key);
  /** وللسطح الثالث: حقول الإدخال. */
  const showForm = (key: ProductFieldKey) => isFieldVisible("form", key);

  const toggleProductActiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await setProductActive(id, isActive);
      if (!res.ok) throw new Error(res.message || "Failed to update status");
      return res;
    },
    onSuccess: (_, { isActive }) => {
      toast.success(
        isActive
          ? lang === "ar"
            ? "تم تفعيل المنتج بنجاح"
            : "Product activated"
          : lang === "ar"
            ? "تم تعطيل المنتج بنجاح"
            : "Product deactivated",
      );
      // Only the stream and its count changed. The taxonomy lookups
      // (categories/brands/units) are untouched by a status toggle and must not
      // be re-read for it.
      void qc.invalidateQueries({ queryKey: productKeys.list() });
      void qc.invalidateQueries({ queryKey: productKeys.count() });
    },
    onError: (err: any) => {
      toast.error(
        err.message || (lang === "ar" ? "تعذر تغيير حالة المنتج" : "Failed to toggle status"),
      );
    },
  });

  const [confirmDelete, setConfirmDelete] = useState<ProductRow | null>(null);
  /** Set when a delete was refused because the product has history. */
  const [blockedDelete, setBlockedDelete] = useState<{
    product: ProductRow | null;
    counts: ReferenceCounts;
  } | null>(null);

  const {
    data: productPages,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: productKeys.list(),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const from = pageParam * PRODUCTS_PAGE_SIZE;
      const to = from + PRODUCTS_PAGE_SIZE - 1;
      // Keep the catalogue read deliberately small and independent from optional
      // presentation metadata. A failed embed must never make valid products
      // disappear from the grid.
      //
      // مسارات متدرجة للتوافق مع أعمدة قاعدة البيانات (مشابه لنقطة البيع):
      // غياب عمود حديث مثل package_type_id أو batch_dispatch_strategy أو
      // is_custody_item يجب ألا يحجب المنتجات عن الظهور في الكتالوج.
      const fullCols =
        "id, name, name_ar, sku, barcode, sale_price, cost_price, tax_rate, min_stock, package_type_id, package_weight_kg, is_active, category_id, brand_id, unit_id, base_uom_id, sales_uom_id, purchase_uom_id, item_nature, item_class, inventory_policy, tracking, costing_method, batch_dispatch_strategy, is_sellable, is_purchasable";
      const compatCols =
        "id, name, name_ar, sku, barcode, sale_price, cost_price, tax_rate, min_stock, package_weight_kg, is_active, category_id, brand_id, unit_id, item_nature, item_class, inventory_policy, tracking, is_sellable";
      const legacyCols =
        "id, name, name_ar, sku, barcode, sale_price, cost_price, tax_rate, min_stock, is_active, category_id, brand_id, unit_id";

      let page: any[] | null = null;
      let productError: any = null;

      // 1. الاستعلام الكامل مع استبعاد أصناف أمانات المطحنة (مع قبول NULL للصفوف القديمة)
      ({ data: page, error: productError } = await (supabase.from("products") as any)
        .select(fullCols)
        .or("is_custody_item.eq.false,is_custody_item.is.null")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to));

      // 2. مسار بديل متوافق مع أعمدة نقطة البيع إذا نقصت أعمدة الوحدات/التكلفة الحديثة
      if (productError) {
        console.warn(
          "[products] تعذر الاستعلام الكامل؛ جارٍ استخدام التوافق الموسّع:",
          productError.message,
        );
        ({ data: page, error: productError } = await (supabase.from("products") as any)
          .select(compatCols)
          .or("is_custody_item.eq.false,is_custody_item.is.null")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to));
      }

      // 3. مسار بديل أساسي لأقدم بنية جدول (بدون أعمدة التصنيف الصناعي أو created_at)
      if (productError) {
        console.warn(
          "[products] تعذر التوافق الموسّع؛ جارٍ استخدام الأعمدة الأساسية:",
          productError.message,
        );
        ({ data: page, error: productError } = await (supabase.from("products") as any)
          .select(legacyCols)
          .order("name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to));
      }

      if (productError) throw productError;

      const baseRows = ((page as Partial<ProductBaseRow>[] | null) ?? []).map((product) => ({
        ...product,
        package_type_id: product.package_type_id ?? null,
        package_weight_kg: product.package_weight_kg ?? null,
        shelf_location: null,
        origin_id: null,
        quality_grade_id: null,
        category: null,
        brand: null,
        unit: null,
        origin: null,
        quality: null,
        compatibilities: [],
      })) as ProductRow[];
      const productIds = baseRows.map((product) => product.id);

      // These fields enrich cards and forms, but are not allowed to block the
      // base catalogue. They are fetched as SEPARATE reads on purpose: one
      // unreadable relation used to fail the whole embed, which silently blanked
      // the category, the unit and the shelf together — a product then looked
      // uncategorised and unit-less even though both were perfectly valid.
      //
      // Category and unit share a read because a card cannot be read without
      // them. Brand is isolated: it is optional in this catalogue, and it must
      // never be able to cost the category.
      //
      // Vehicle compatibility is deliberately NOT read here. It was fetched on
      // every page — a third parallel request carrying a row per model per
      // product — and nothing on the grid, the list, the table or the detail
      // drawer renders it (`compatibilities` is only ever defaulted to `[]`).
      // The field stays on `ProductRow` so a detail query can populate it when
      // a screen actually needs the data; paying for it on every catalogue page
      // does not.
      const [enrichmentResult, brandResult] = await Promise.all([
        productIds.length
          ? (supabase.from("products") as any)
              .select(
                // المفتاح مذكور صريحاً: للمنتج أربع علاقات مع units
                // (unit_id / base_uom_id / sales_uom_id / purchase_uom_id)،
                // و"unit:units(...)" يفشل بخطأ "more than one relationship"
                // لأن PostgREST لا يعرف أيها المقصود.
                "id, shelf_location, category:categories(name, name_ar), unit:units!products_unit_id_fkey(name, short_name, name_ar)",
              )
              .in("id", productIds)
          : Promise.resolve({ data: [], error: null } as any),

        // العلامة أيضاً مفتاحها صريح: brands ليست علاقة وحيدة للمنتج في المخطوطات
        // الوسيطة، والاعتماد على الاستدلال التلقائي هنا كان يُسقط العلامة بصمت.
        productIds.length
          ? (supabase.from("products") as any)
              .select("id, brand:brands!products_brand_id_fkey(name, name_ar)")
              .in("id", productIds)
          : Promise.resolve({ data: [], error: null } as any),
      ]);

      const enrichmentRows = enrichmentResult.data;
      const enrichmentError = enrichmentResult.error;
      const brandRows = brandResult.data;
      const brandError = brandResult.error;

      if (enrichmentError) {
        console.warn("[products] تعذّر جلب التصنيف/الوحدة:", enrichmentError.message);
      }
      if (brandError) {
        console.warn("[products] تعذّر جلب العلامة التجارية:", brandError.message);
      }

      const enrichmentByProduct = new Map<string, Partial<ProductRow>>(
        enrichmentError
          ? []
          : (enrichmentRows ?? []).map((product: ProductRow) => [product.id, product]),
      );
      const brandByProduct = new Map<string, ProductRow["brand"]>(
        brandError ? [] : (brandRows ?? []).map((row: ProductRow) => [row.id, row.brand ?? null]),
      );

      const rows = baseRows.map((product) => ({
        ...product,
        ...enrichmentByProduct.get(product.id),
        brand: brandByProduct.get(product.id) ?? null,
      }));
      return { rows, hasMore: rows.length === PRODUCTS_PAGE_SIZE };
    },
    getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.length : undefined),
  });

  // The stream intentionally receives fifty rows at a time. The total must come
  // from the database separately so the number beside search never pretends that
  // the first page is the whole catalogue.
  const { data: productCount } = useQuery({
    queryKey: productKeys.count(),
    queryFn: async () => {
      let { count, error: countError } = await (supabase.from("products") as any)
        .select("id", {
          count: "exact",
          head: true,
        })
        .or("is_custody_item.eq.false,is_custody_item.is.null");
      if (countError) {
        ({ count, error: countError } = await (supabase.from("products") as any).select("id", {
          count: "exact",
          head: true,
        }));
      }
      if (countError) throw countError;
      return count ?? 0;
    },
    staleTime: 30_000,
  });

  const products = useMemo(
    () => productPages?.pages.flatMap((page) => page.rows) ?? [],
    [productPages],
  );

  useEffect(() => {
    // نافذة التفاصيل كانت تحتفظ بنسخة الصنف لحظة فتحها؛ بعد الحفظ أو بعد شراء غيّر
    // التكلفة تبقى تعرض القيم القديمة. نحدّثها من صف القائمة الجديد.
    if (!selectedProductDetailId) return;
    const fresh = products.find((p) => p.id === selectedProductDetailId);
    if (fresh)
      setSelectedProductDetail((current) => (current && current !== fresh ? fresh : current));
  }, [products, selectedProductDetailId]);

  useRealtimeTable<ProductRow>(
    {
      table: "products",
      queryKey: productKeys.list(),
      // Catalogue rows are enriched beyond the table (category, unit, brand are
      // joined in the query). Patching a raw payload is correct for rows already
      // in the stream and wrong for an INSERT of a product this screen has never
      // seen, so the shared patcher defers to reconciliation for inserts.
      debounceMs: 150,
    },
    qc,
  );

  /*
   * فتح تفاصيل منتج مباشرة من البحث الشامل (?productId=...).
   * إن لم يكن المنتج ضمن الصفحات المحمّلة نجلبه منفردًا، ثم نزيل المعامل
   * من الرابط حتى لا تُعاد فتح اللوحة عند الرجوع أو التحديث.
   */
  const handledProductId = useRef<string | null>(null);
  useEffect(() => {
    const id = searchParams.productId;
    if (!id || handledProductId.current === id || isLoading) return;
    handledProductId.current = id;
    const clearParam = () =>
      navigateTo({
        to: "/products",
        search: (prev: Record<string, unknown>) => ({ ...prev, productId: undefined }),
        replace: true,
      } as never);
    const loaded = products.find((p) => p.id === id);
    if (loaded) {
      setSelectedProductDetail(loaded);
      clearParam();
      return;
    }
    void (async () => {
      try {
        const { data } = await (supabase.from("products") as any)
          .select(
            "id, name, name_ar, sku, barcode, sale_price, cost_price, tax_rate, min_stock, is_active, category_id, brand_id, unit_id",
          )
          .eq("id", id)
          .maybeSingle();
        if (data) {
          setSelectedProductDetail({
            ...data,
            package_type_id: null,
            package_weight_kg: null,
            shelf_location: null,
            origin_id: null,
            quality_grade_id: null,
            category: null,
            brand: null,
            unit: null,
            origin: null,
            quality: null,
            compatibilities: [],
          } as ProductRow);
        }
      } finally {
        clearParam();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.productId, isLoading, products]);

  useEffect(() => {
    if (!searchParams.barcode) return;
    // A barcode deep-link is also a creation entry point, so it must pass the
    // same quota/access check as the buttons rather than opening the form raw.
    openNew(searchParams.barcode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.barcode]);

  const { data: meta } = useQuery({
    queryKey: productKeys.meta(),
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const [c, b, uResponse, origins, qualities, packagingTypes] = await Promise.all([
        supabase.from("categories").select("id, name, name_ar, parent_id").order("name"),
        supabase.from("brands").select("id, name, name_ar").order("name"),
        (supabase as any)
          .from("units")
          .select(
            "id, name, name_ar, short_name, dimension_code, factor_to_reference, is_base_eligible, is_active, sort_order",
          )
          .order("name_ar"),
        (supabase as any)
          .from("countries_of_origin")
          .select("id, code, name, name_ar")
          .order("name"),
        (supabase as any)
          .from("quality_grades")
          .select("id, code, name, name_ar, sort_order")
          .order("sort_order"),
        (supabase as any)
          .from("packaging_types")
          .select("id, code, name_ar, name_en, is_active, sort_order")
          .order("sort_order")
          .order("code"),
      ]);
      // الوحدات غير المفعّلة لا تظهر في القوائم. وحدات الأصناف المحفوظة مفعّلة دائمًا
      // (القاعدة تمنع إلغاء تفعيل وحدة مستخدمة في صنف)، فلا تختفي قيمة محفوظة.
      const u = uResponse.error
        ? await (supabase as any)
            .from("units")
            .select("id, name, name_ar, short_name, dimension_code, factor_to_reference")
            .order("name_ar")
            .then((r: any) =>
              r.error
                ? supabase.from("units").select("id, name, name_ar, short_name").order("name_ar")
                : r,
            )
        : uResponse;
      return {
        categories: c.data ?? [],
        brands: b.data ?? [],
        units: selectableUnits((u.data ?? []) as any[]),
        origins: origins.data ?? [],
        qualities: qualities.data ?? [],
        packagingTypes: (packagingTypes.data ?? []) as PackagingTypeRow[],
      };
    },
  });

  /*
   * البيانات المرجعية للنموذج حيّة: وحدة قياس أو مجموعة أو علامة تجارية تُضاف
   * من أي شاشة أو جهاز تظهر فورًا في قوائم نموذج الصنف (refetch واحد مُجمّع).
   */
  useRealtimeTable<{ id: string }>(
    { table: "units", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );
  useRealtimeTable<{ id: string }>(
    { table: "categories", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );
  useRealtimeTable<{ id: string }>(
    { table: "brands", queryKey: productKeys.meta(), mode: "invalidate", debounceMs: 250 },
    qc,
  );

  const { data: companyCostingMethod = "MOVING_AVERAGE" } = useQuery<CostingMethod>({
    queryKey: ["company-costing-method"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("company_costing_settings")
        .select("costing_method")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return (data?.costing_method ?? "MOVING_AVERAGE") as CostingMethod;
    },
  });

  // Typo-tolerant, Arabic-normalised search index (see `src/design/fuzzy.ts`).
  const searchIndex = useMemo(
    () => buildSearchIndex(products ?? [], (p) => [p.name, p.name_ar, p.sku, p.barcode]),
    [products],
  );

  const searched = useMemo(() => {
    if (!products) return [];
    const q = query.trim();
    if (!q) return products;
    return fuzzySearch(searchIndex, q, { threshold: 0.55, requireAll: true }).map((m) => m.item);
  }, [products, query, searchIndex]);

  // Structured filters, applied client-side over the rows already fetched.
  const filtered = useMemo(
    () =>
      applyFilters(searched, filters, {
        category: (p) => p.category_id ?? "",
        brand: (p) => p.brand_id ?? "",
        unit: (p) => p.unit_id ?? "",
        origin: (p) => p.origin_id ?? "",
        role: (p) => p.item_class ?? "",
        status: (p) => (p.is_active ? "active" : "inactive"),
      }),
    [searched, filters],
  );

  const displayRows = useMemo(() => {
    return filtered.filter((p) => {
      if (quickFilter === "active") return Boolean(p.is_active);
      if (quickFilter === "inactive") return !p.is_active;
      /*
       * Named `has_min_stock`, not "low stock".
       *
       * This predicate is `min_stock > 0` — "a reorder threshold is
       * configured". It does NOT compare an available quantity against that
       * threshold, because the catalogue read carries no stock position. The
       * old label ("Stock Alert" / "Near or below min") claimed a comparison
       * that was never performed, so a product with 900 units on hand and a
       * threshold of 5 was reported as a stock alert.
       *
       * Getting a true low-stock count needs the stock engine
       * (`stock_positions`, as on the inventory screen) — a different query and
       * a different definition of ownership/warehouse. Until that is built,
       * the honest thing is to name what is actually computed.
       */
      if (quickFilter === "has_min_stock") return p.min_stock != null && Number(p.min_stock) > 0;
      return true;
    });
  }, [filtered, quickFilter]);

  const sortedRows = useMemo(() => {
    if (!sort?.key) return displayRows;

    const direction = sort.direction === "desc" ? -1 : 1;
    const value = (product: ProductRow): string | number => {
      switch (sort.key) {
        case "sale_price":
          return Number(product.sale_price) || 0;
        case "cost_price":
          return Number(product.cost_price) || 0;
        case "min_stock":
          return Number(product.min_stock) || 0;
        case "sku":
          return product.sku ?? "";
        case "name":
        default:
          return (
            (lang === "ar" ? product.name_ar || product.name : product.name || product.name_ar) ??
            ""
          );
      }
    };

    return [...displayRows].sort((a, b) => {
      const aValue = value(a);
      const bValue = value(b);
      if (typeof aValue === "number" && typeof bValue === "number") {
        return (aValue - bValue) * direction;
      }
      return String(aValue).localeCompare(String(bValue), lang === "ar" ? "ar" : "en") * direction;
    });
  }, [displayRows, sort, lang]);

  // Luxury KPI calculations
  const {
    totalProducts,
    activeCount,
    inactiveCount,
    hasMinStockCount,
    categoriesCount,
    brandsCount,
  } = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let withMinStock = 0;
    for (const p of products) {
      if (p.is_active) active++;
      else inactive++;
      if (p.min_stock != null && Number(p.min_stock) > 0) withMinStock++;
    }
    return {
      totalProducts: productCount ?? products.length,
      activeCount: active,
      inactiveCount: inactive,
      hasMinStockCount: withMinStock,
      categoriesCount: meta?.categories?.length ?? 0,
      brandsCount: meta?.brands?.length ?? 0,
    };
  }, [products, productCount, meta]);

  /* ---------------- filter + sort definitions (localized) ---------------- */
  const productFilterDefinitions = useMemo<FilterDefinition[]>(() => {
    const definitions: FilterDefinition[] = [
      {
        key: "status",
        label: lang === "ar" ? "الحالة" : "Status",
        type: "select",
        options: [
          { value: "active", label: t("common.active") },
          { value: "inactive", label: t("common.inactive") },
        ],
      },
      /*
        دور الصنف: أهم تبويب في شاشة مطحنة.

        الكتالوج يحمل أصنافًا خامًا ومنتجات نهائية ونواتج ثانوية وخدمات، وعين
        المشغّل تفرّقها باللون وحده. الفلترة تجعلها سؤلاً مباشرًا، وقد كانت
        غائبة عن شاشة المنتجات تمامًا.
      */
      {
        key: "role",
        label: lang === "ar" ? "دور الصنف" : "Item role",
        type: "select",
        options: [
          { value: "RAW_MATERIAL", label: lang === "ar" ? "حبوب خام" : "Raw material" },
          { value: "FINISHED_GOOD", label: lang === "ar" ? "منتج نهائي" : "Finished good" },
          { value: "BY_PRODUCT", label: lang === "ar" ? "ناتج ثانوي" : "By-product" },
          { value: "TRADED_GOOD", label: lang === "ar" ? "منتج تجاري" : "Traded good" },
        ],
      },
    ];

    if (meta?.categories?.length) {
      definitions.push({
        key: "category",
        label: t("products.category"),
        type: "select",
        options: meta.categories.map((category) => ({
          value: category.id,
          label:
            (lang === "ar"
              ? category.name_ar || category.name
              : category.name || category.name_ar) ?? category.name,
        })),
      });
    }
    if (config.enableBrands && meta?.brands?.length) {
      definitions.push({
        key: "brand",
        label: t("products.brand"),
        type: "select",
        options: meta.brands.map((brand) => ({
          value: brand.id,
          label:
            (lang === "ar" ? brand.name_ar || brand.name : brand.name || brand.name_ar) ??
            brand.name,
        })),
      });
    }
    if (config.enableUnits && meta?.units?.length) {
      definitions.push({
        key: "unit",
        label: t("products.unit"),
        type: "select",
        // `meta.units` يصل من استعلامَين مختلفَين (`any`)، فيفقد النوع حقولًا
        // موجودة فعلًا (`short_name`). القراءة عبر واجهة محلية تمنع السقوط إلى
        // `?? unit.name` وتُبقي اسم الوحدة صحيحًا حتى لو كان الحقل ناقصًا.
        options: (meta.units as { id: string; name: string; name_ar?: string | null }[]).map(
          (unit) => ({
            value: unit.id,
            label:
              (lang === "ar" ? unit.name_ar || unit.name : unit.name || unit.name_ar) || unit.id,
          }),
        ),
      });
    }
    if (config.enableOrigins && meta?.origins?.length) {
      definitions.push({
        key: "origin",
        label: lang === "ar" ? "بلد المنشأ" : "Origin",
        type: "select",
        options: meta.origins.map(
          (origin: { id: string; name: string; name_ar: string | null; code: string }) => ({
            value: origin.id,
            label: `${origin.name_ar || origin.name} (${origin.code})`,
          }),
        ),
      });
    }

    return definitions;
  }, [meta, config, lang, t]);

  const productSortOptions = useMemo<SortOption[]>(
    () => [
      { value: "", label: lang === "ar" ? "الافتراضي (الأحدث)" : "Default (newest)" },
      { value: "name", label: lang === "ar" ? "الاسم" : "Name" },
      { value: "sku", label: t("products.sku") },
      { value: "sale_price", label: t("common.price") },
      ...(canViewCost ? [{ value: "cost_price", label: t("common.cost") }] : []),
      { value: "min_stock", label: t("products.min") },
    ],
    [lang, t, canViewCost],
  );

  /**
   * Guarded delete.
   *
   * A product referenced by an invoice, return, transfer or stock movement is
   * NEVER deleted — the schema cascades to `inventory`/`stock_movements`, so a
   * naive delete would silently destroy that history. Instead the UI offers to
   * deactivate (which only flips `is_active` on that one row).
   */
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const outcome = await deleteProductSafely(id);
      if (outcome.status === "deleted") return outcome;
      // Signal the UI without throwing a raw Postgres error at the user.
      throw Object.assign(new Error("delete-blocked"), { outcome });
    },
    onSuccess: () => {
      toast.success(lang === "ar" ? "تم حذف المنتج بنجاح" : t("products.deleted"));
      qc.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e: Error & { outcome?: DeleteOutcome }) => {
      const outcome = e.outcome;
      if (outcome?.status === "blocked") {
        setBlockedDelete({ product: null, counts: outcome.counts });
        return;
      }
      if (outcome?.status === "forbidden") {
        toast.error(lang === "ar" ? "ليس لديك صلاحية حذف المنتجات" : "You cannot delete products");
        return;
      }
      toast.error(e.message);
    },
  });

  const label = (en?: string | null, ar?: string | null) =>
    (lang === "ar" ? ar || en : en || ar) ?? "—";

  /**
   * التصنيف الفارغ لا يجب أن يُعرض كشرطة: يوهم بأن الصنف مربوط باسم غير
   * موجود. يعيد null ليقرر caller: «عام» في البطاقة، أو إخفاء السطر.
   */
  const categoryLabel = (category?: { name: string; name_ar: string | null } | null) => {
    const raw =
      lang === "ar" ? category?.name_ar || category?.name : category?.name || category?.name_ar;
    const text = raw?.trim();
    return text ? text : null;
  };

  /** نفس قاعدة التصنيف للماركة: عربي أولًا حسب اللغة، و«—» عند الفراغ. */
  const brandLabel = (brand?: { name: string; name_ar: string | null } | null) => {
    const raw = lang === "ar" ? brand?.name_ar || brand?.name : brand?.name || brand?.name_ar;
    const text = raw?.trim();
    return text ? text : null;
  };

  /** الوحدة تُعرض حسب اللغة، ويرجع للاختصار عند غياب الاسم. */
  const unitLabel = (
    unit?: { name?: string; short_name?: string; name_ar: string | null } | null,
  ) => {
    const raw =
      lang === "ar"
        ? unit?.name_ar || unit?.name || unit?.short_name
        : unit?.name || unit?.short_name || unit?.name_ar;
    const text = raw?.trim();
    return text ? text : null;
  };

  /*
   * Active filters: a count for the filter button and removable chips for the
   * row under the search box. Removing one criterion at a time is the honest
   * remedy — "clear everything" throws away filters the operator still wants.
   */
  const countActiveFilters = (values: FilterValues) =>
    Object.values(values).filter((value) => {
      if (value == null) return false;
      if (typeof value === "string") return value !== "";
      return Boolean(value.from || value.to);
    }).length;

  const productLoadError = (
    <div className="card-mullak flex flex-col items-center justify-center space-y-3 p-12 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
        <AlertTriangle className="size-8" />
      </div>
      <h4 className="text-base font-bold text-foreground">
        {lang === "ar" ? "تعذر تحميل المنتجات" : "Unable to load products"}
      </h4>
      <p className="max-w-sm text-xs text-muted-foreground">
        {lang === "ar"
          ? "حدث خطأ أثناء تحميل المنتجات. حاول مرة أخرى."
          : "An error occurred while loading products. Please try again."}
      </p>
      {(error as Error | null)?.message && (
        <p className="max-w-md font-mono text-[11px] text-destructive/80" dir="ltr">
          {(error as Error).message}
        </p>
      )}
      <Button size="sm" variant="outline" onClick={() => void refetch()}>
        {lang === "ar" ? "إعادة المحاولة" : "Retry"}
      </Button>
    </div>
  );

  /* ---------------- columns ---------------- */
  /*
   * Column set driven by the shared registry (§9.1/§9.2).
   *
   * Two independent gates decide whether a column is drawn:
   *   1. Permission — `canViewCost` for cost price. No column picker may
   *      override this: a user who cannot see cost must not be able to reveal
   *      it from a menu.
   *   2. Choice — the registry map, which is what the "visible columns"
   *      control edits and what is remembered per screen.
   *
   * The Arabic name is essential and always present, so the list can never be
   * rendered without the field that identifies a row.
   */
  const col = productColumns.visibility;

  const columns = useMemo<DataTableColumn<ProductRow>[]>(() => {
    const cols: DataTableColumn<ProductRow>[] = [
      {
        key: "name",
        header: t("products.product"),
        sortable: true,
        width: "w-[240px]",
        sortValue: (p) => (lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar) ?? "",
        cell: (p) => {
          const primary = lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar || "—";
          const other = lang === "ar" ? p.name : p.name_ar;
          const secondary =
            col.name_en && other && other.trim() && other.trim() !== primary.trim() ? other : null;
          return (
            <div className="flex flex-col py-0.5">
              <span
                className="font-semibold text-foreground text-sm leading-snug truncate"
                dir={lang === "ar" ? "rtl" : "ltr"}
              >
                {primary}
              </span>
              {secondary ? (
                <span
                  className="text-[11px] text-muted-foreground truncate"
                  dir={lang === "ar" ? "ltr" : "rtl"}
                >
                  {secondary}
                </span>
              ) : null}
            </div>
          );
        },
      },
    ];

    if (col.category) {
      cols.push({
        key: "category",
        header: t("products.category"),
        sortable: true,
        width: "w-[140px]",
        sortValue: (p) => categoryLabel(p.category) ?? "",
        cell: (p) => (
          <span className="text-xs text-muted-foreground truncate block">
            {categoryLabel(p.category) ?? (lang === "ar" ? "بدون تصنيف" : "Uncategorized")}
          </span>
        ),
      });
    }

    if (col.role) {
      cols.push({
        /*
         * The role column is what turns a list of products into something an
         * operator can scan. On a mill screen full of wheat and flour the
         * distinction that matters is not the SKU but whether the row is grain
         * waiting to be milled, a finished product, or a fee — and a colour
         * answers that before the text is read.
         */
        key: "role",
        header: lang === "ar" ? "الدور" : "Role",
        sortable: true,
        width: "w-[130px]",
        sortValue: (p) => resolveItemClass(p.item_class, p.item_nature, p.inventory_policy),
        cell: (p) => (
          <ItemRoleBadge
            itemClass={p.item_class}
            itemNature={p.item_nature}
            inventoryPolicy={p.inventory_policy}
            isRtl={lang === "ar"}
          />
        ),
      });
    }

    if (col.shelf_location) {
      cols.push({
        key: "shelf_location",
        header: lang === "ar" ? "الرف" : "Shelf",
        width: "w-[110px]",
        cell: (p) => (
          <span className="font-mono text-xs text-muted-foreground">{p.shelf_location ?? "—"}</span>
        ),
      });
    }

    /*
     * Brand, unit, SKU and barcode were previously drawn unconditionally or not
     * at all. They are now real columns gated by the registry, so an operator
     * can trim a wide table down to what they actually read — which is the
     * point of the picker, and what makes the table usable at 320px.
     */
    if (col.brand) {
      cols.push({
        key: "brand",
        header: t("products.brand"),
        width: "w-[130px]",
        sortValue: (p) => brandLabel(p.brand) ?? "",
        cell: (p) => (
          <span className="text-xs text-muted-foreground truncate block">
            {brandLabel(p.brand) ?? "—"}
          </span>
        ),
      });
    }

    if (col.unit) {
      cols.push({
        key: "unit",
        header: t("products.unit"),
        width: "w-[92px]",
        sortValue: (p) => unitLabel(p.unit) ?? "",
        cell: (p) => (
          <span className="text-xs text-muted-foreground truncate block">
            {unitLabel(p.unit) ?? "—"}
          </span>
        ),
      });
    }

    if (col.sku) {
      cols.push({
        key: "sku",
        header: t("products.sku"),
        width: "w-[124px]",
        cell: (p) => (
          <span className="font-mono text-xs text-muted-foreground">{p.sku ?? "—"}</span>
        ),
      });
    }

    if (col.barcode) {
      cols.push({
        key: "barcode",
        header: t("products.barcode"),
        width: "w-[136px]",
        cell: (p) => (
          <span className="font-mono text-xs text-muted-foreground">{p.barcode ?? "—"}</span>
        ),
      });
    }

    if (col.sale_price) {
      cols.push({
        key: "sale_price",
        header: t("common.price"),
        align: "end",
        sortable: true,
        width: "w-[124px]",
        sortValue: (p) => Number(p.sale_price),
        cell: (p) => (
          <span className="font-mono text-xs font-bold tabular-nums text-foreground">
            {moneyCell(p.sale_price)}
          </span>
        ),
      });
    }

    if (canViewCost && col.cost_price) {
      cols.push({
        key: "cost_price",
        header: lang === "ar" ? "التكلفة" : "Cost",
        align: "end",
        sortable: true,
        width: "w-[118px]",
        sortValue: (p) => Number(p.cost_price) || 0,
        cell: (p) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {p.cost_price != null && Number(p.cost_price) > 0 ? moneyCell(p.cost_price) : "—"}
          </span>
        ),
      });
    }

    if (canViewProfit && col.profit) {
      cols.push({
        key: "profit",
        header: lang === "ar" ? "الربح" : "Profit",
        align: "end",
        sortable: true,
        width: "w-[128px]",
        sortValue: (p) => productProfit(p)?.profit ?? Number.NEGATIVE_INFINITY,
        cell: (p) => {
          const figures = productProfit(p);
          if (!figures) return <span className="text-xs text-muted-foreground/60">—</span>;
          const tone = profitTone(figures.marginPct);
          return (
            <span className="inline-flex flex-col items-end leading-tight">
              <span
                className={cn("font-mono text-xs font-bold tabular-nums", PROFIT_TONE_TEXT[tone])}
              >
                {moneyCell(figures.profit)}
              </span>
              <span className={cn("font-mono text-[10px] font-semibold", PROFIT_TONE_TEXT[tone])}>
                {toSystemDigits(formatPct(figures.marginPct))}
              </span>
            </span>
          );
        },
      });
    }

    if (col.min_stock) {
      cols.push({
        key: "min_stock",
        header: t("products.min"),
        align: "end",
        sortable: true,
        width: "w-[96px]",
        sortValue: (p) => Number(p.min_stock),
        cell: (p) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {qtyCell(p.min_stock)}
          </span>
        ),
      });
    }

    if (col.is_active) {
      cols.push({
        key: "is_active",
        header: t("common.status"),
        width: "w-[106px]",
        cell: (p) => (
          <StatusBadge tone={p.is_active ? "success" : "neutral"} dot>
            {p.is_active ? t("common.active") : t("common.inactive")}
          </StatusBadge>
        ),
      });
    }

    cols.push({
      key: "actions",
      header: t("common.actions"),
      align: "end",
      width: "w-[110px]",
      cell: (p) => (
        <div className="inline-flex items-center gap-1.5 pe-2">
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            ariaLabel={t("common.edit")}
            icon={<Pencil />}
            round
            onClick={(event) => {
              event.stopPropagation();
              setEditing(p);
              setPrefillBarcode(undefined);
              setOpen(true);
            }}
          />
          <IconButton
            size="sm"
            variant="danger"
            tooltip
            ariaLabel={t("common.delete")}
            icon={<Trash2 />}
            round
            onClick={(event) => {
              event.stopPropagation();
              setConfirmDelete(p);
            }}
          />
        </div>
      ),
    });

    return cols;
    /*
     * `col` is `productColumns.visibility`; it is listed explicitly rather than
     * as the enclosing object so one column's visibility rebuilds the columns
     * without rebuilding on unrelated renders. The label helpers read `lang`
     * only and are recreated per render, which is why they are not listed.
     */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, canViewCost, canViewProfit, lang, t, visibility, productColumns.visibility]);

  /*
   * The single entry point for creating a product.
   *
   * Every trigger must go through here — the toolbar action, the header
   * "Quick Add" button, a barcode deep-link and the empty-state button. They
   * used to call `setOpen(true)` directly, which bypassed the plan quota check
   * and let an account create past its limit through any of those paths.
   * Refusing *before* the form opens is the honest behaviour: the operator is
   * told why instead of filling in a form that cannot be saved.
   *
   * `barcode` seeds the barcode field for a scan-to-create flow.
   */
  const openNew = useCallback(
    (barcode?: string) => {
      const qCheck = checkQuota("products", productCount ?? products.length);
      if (!qCheck.allowed) {
        toast.error(lang === "ar" ? qCheck.message?.ar : qCheck.message?.en);
        return;
      }
      setEditing(null);
      setPrefillBarcode(barcode);
      setOpen(true);
    },
    [checkQuota, productCount, products.length, lang],
  );

  /* Stable load-more callback: `DataTable` holds it in a ref, but the identity
   * still changes per render unless it is memoised here. */
  const loadMoreProducts = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  /* Stable retry callback for the error state. */
  const retryProducts = useCallback(() => void refetch(), [refetch]);

  const productToolbar = (
    <RecordsToolbar
      sticky={false}
      searchValue={query}
      onSearchChange={setQuery}
      searchPlaceholder={lang === "ar" ? "ابحث في المنتجات" : "Search products"}
      resultCount={sortedRows.length}
      searchLoading={isFetching && !isLoading}
      filterLabel={lang === "ar" ? "فلترة" : "Filter"}
      activeFilterCount={countActiveFilters(filters)}
      onFilterOpen={() => setFiltersOpen(true)}
      onClearFilters={() => setFilters({})}
      sortActive={Boolean(sort)}
      sortLabel={lang === "ar" ? "ترتيب" : "Sort"}
      onSortOpen={() => setSortOpen(true)}
      viewMode={viewMode}
      onViewModeChange={setViewMode}
      columns={productColumns.available}
      columnVisibility={productColumns.visibility}
      onToggleColumn={productColumns.toggle}
      onResetColumns={productColumns.reset}
    >
      <QuickFilterBar
        value={quickFilter}
        onChange={(id) => setQuickFilter(id as typeof quickFilter)}
        ariaLabel={lang === "ar" ? "فلترة المنتجات السريعة" : "Product quick filters"}
        items={[
          {
            id: "all",
            label: lang === "ar" ? "الكل" : "All",
            count: productCount ?? products.length,
            tone: "primary",
          },
          {
            id: "active",
            label: lang === "ar" ? "النشطة" : "Active",
            count: activeCount,
            tone: "success",
          },
          {
            id: "inactive",
            label: lang === "ar" ? "غير النشطة" : "Inactive",
            count: inactiveCount,
            tone: "info",
          },
          {
            id: "has_min_stock",
            label: lang === "ar" ? "له حد أدنى" : "Has threshold",
            count: hasMinStockCount,
            tone: "warning",
          },
        ]}
      />
    </RecordsToolbar>
  );

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={t("products.title")}
        subtitle={t("products.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            {/*
             * §9.2: the duplicate "Quick Add" entry point was removed.
             *
             * It opened exactly the same form as the primary button (both
             * called `openNew`), so the screen offered two identical actions
             * with different labels and no way to tell what "quick" added.
             * Scanning still reaches the same form — via the barcode deep-link
             * and the scan field — so nothing was lost.
             */}
            <ProductFieldSettings
              isVisible={isFieldVisible}
              toggle={toggleField}
              reset={resetFields}
              isRtl={lang === "ar"}
            />
            <Button
              variant="outline"
              size="lg"
              icon={<PackagePlusIcon className="size-4" />}
              onClick={() => navigateTo({ to: "/product-create" })}
              title={
                lang === "ar"
                  ? "واجهة كاملة لإضافة صنف بوحداته وأسعاره"
                  : "Full screen to add an item with its units and prices"
              }
              className="hidden gap-0 rounded-full px-4 text-sm font-bold sm:inline-flex"
            >
              {lang === "ar" ? "الواجهة الكاملة" : "Full screen"}
            </Button>
            <Button
              variant="primary"
              size="lg"
              icon={<Plus className="size-4" />}
              onClick={() => openNew()}
              className="gap-0 rounded-full px-5 text-sm font-bold shadow-md shadow-primary/25"
            >
              {lang === "ar" ? "إضافة منتج جديد" : "Add new product"}
            </Button>
          </div>
        }
      />

      {/* ─── Luxury Vortex KPI Metrics Cards (2 columns on mobile, 4 on desktop) ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <VortexMetricCard
          title={lang === "ar" ? "إجمالي المنتجات" : "Total Products"}
          value={toSystemDigits(totalProducts)}
          currency=""
          subtitle={lang === "ar" ? "في الدليل والكتالوج" : "in catalogue"}
          icon={<Package className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={lang === "ar" ? "الكتالوج" : "Catalog"}
          onClick={() => setQuickFilter("all")}
          highlight={quickFilter === "all"}
          className="cursor-pointer"
        />

        <VortexMetricCard
          title={lang === "ar" ? "المنتجات النشطة" : "Active Products"}
          value={toSystemDigits(activeCount)}
          currency=""
          subtitle={
            totalProducts > 0
              ? `${toSystemDigits(Math.round((activeCount / totalProducts) * 100))}% ${lang === "ar" ? "متاح للبيع" : "for sale"}`
              : lang === "ar"
                ? "متاح للبيع"
                : "for sale"
          }
          icon={<CheckCircle2 className="size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
          badge={lang === "ar" ? "نشط" : "Active"}
          onClick={() => setQuickFilter("active")}
          highlight={quickFilter === "active"}
          className="cursor-pointer"
        />

        <VortexMetricCard
          title={lang === "ar" ? "التصنيفات والماركات" : "Categories & Brands"}
          value={`${toSystemDigits(categoriesCount)} / ${toSystemDigits(brandsCount)}`}
          currency=""
          subtitle={lang === "ar" ? "مجموعة تصنيفية" : "Taxonomy groups"}
          icon={<Layers className="size-5" />}
          iconClassName="bg-blue-500/10 text-blue-500 border border-blue-500/20"
          badge={lang === "ar" ? "تصنيف" : "Taxonomy"}
        />

        <VortexMetricCard
          title={lang === "ar" ? "له حد أدنى محدد" : "Has Reorder Threshold"}
          value={toSystemDigits(hasMinStockCount)}
          currency=""
          subtitle={lang === "ar" ? "منتجات لها حد إعادة الطلب" : "products with a min stock"}
          icon={<Boxes className="size-5" />}
          iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/20"
          badge={hasMinStockCount > 0 ? (lang === "ar" ? "محدد" : "Set") : undefined}
          onClick={() => setQuickFilter("has_min_stock")}
          highlight={quickFilter === "has_min_stock"}
          className="cursor-pointer"
        />
      </div>

      {/* ─── Unified records toolbar: search + filters + sort + view + columns ─── */}
      {viewMode !== "table" ? (
        <RecordsToolbarSurface detached>{productToolbar}</RecordsToolbarSurface>
      ) : null}
      <div>
        {/* Shared panels: bottom sheet on phones, small anchored panel on
         *  desktop. Committing only on "Apply" means choosing five filters
         *  costs one refetch, not five. */}
        <RecordsFilterPanel
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          definitions={productFilterDefinitions}
          values={filters}
          onSubmit={(next) => {
            setFilters(next);
            setFiltersOpen(false);
          }}
        />
        <RecordsSortPanel
          open={sortOpen}
          onClose={() => setSortOpen(false)}
          options={productSortOptions}
          value={sort?.key ?? ""}
          onSubmit={(value) => {
            setSort(value ? { key: value, direction: sort?.direction ?? "asc" } : null);
            setSortOpen(false);
          }}
        />
      </div>

      {/* ─── Main Records View: cards / list / table ─── */}
      {viewMode === "cards" ? (
        <div className="space-y-4">
          {isLoading ? (
            <RecordsSkeleton mode="cards" />
          ) : error && products.length === 0 ? (
            productLoadError
          ) : sortedRows.length === 0 ? (
            <RecordsEmpty
              icon={<Package className="size-8" />}
              title={t("products.no_products")}
              description={t("products.empty_hint")}
              action={
                <Button size="sm" icon={<Plus />} onClick={() => openNew()}>
                  {t("common.new")}
                </Button>
              }
            />
          ) : (
            <>
              {/* 2 columns on mobile, 3 on tablet, 4 on desktop */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
                {sortedRows.map((p) => {
                  const primary = lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar || "—";
                  const other = lang === "ar" ? p.name : p.name_ar;
                  const categoryName = categoryLabel(p.category);
                  const hasMinStockThreshold =
                    p.inventory_policy === "TRACKED" &&
                    p.min_stock != null &&
                    Number(p.min_stock) > 0;

                  return (
                    <div
                      key={p.id}
                      onClick={() => {
                        setSelectedProductDetail(p);
                      }}
                      className={`card-mullak group relative overflow-hidden rounded-2xl p-3 sm:p-4.5 flex flex-col justify-between cursor-pointer border transition-all duration-200 hover:shadow-md ${
                        !p.is_active
                          ? "border-r-4 border-r-muted-foreground/40 hover:border-border"
                          : "border-r-4 border-r-emerald-500 hover:border-primary/50 shadow-emerald-500/5"
                      }`}
                    >
                      {/* Top Badges Row */}
                      <div className="flex items-center justify-between gap-1.5 mb-2">
                        <div className="flex items-center gap-1 min-w-0">
                          {show("category") && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 border border-primary/20 px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold text-primary truncate max-w-[110px] sm:max-w-[140px]">
                              <Tag className="size-2.5 sm:size-3 shrink-0" />
                              <span className="truncate">
                                {categoryName || (lang === "ar" ? "بدون تصنيف" : "Uncategorized")}
                              </span>
                            </span>
                          )}
                          {/* What role this item plays — grain waiting to be
                              milled, a finished product, a fee, a consumable.
                              On a mill screen this is the distinction that
                              matters, and the grid is the default view, so it
                              has to be readable here and not only in the table. */}
                          {show("role") && (
                            <ItemRoleBadge
                              itemClass={p.item_class}
                              itemNature={p.item_nature}
                              inventoryPolicy={p.inventory_policy}
                              isRtl={lang === "ar"}
                              compact
                            />
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          {show("barcode") && p.barcode ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (p.barcode) {
                                  navigator.clipboard.writeText(p.barcode);
                                  setCopiedBarcode(p.id);
                                  setTimeout(() => setCopiedBarcode(null), 2000);
                                  toast.success(
                                    lang === "ar" ? "تم نسخ الباركود" : "Barcode copied",
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] sm:text-[10px] text-muted-foreground border border-border/60 hover:text-primary transition"
                              title={lang === "ar" ? "اضغط لنسخ الباركود" : "Click to copy barcode"}
                            >
                              {copiedBarcode === p.id ? (
                                <Check className="size-2.5 text-emerald-500" />
                              ) : (
                                <Barcode className="size-2.5 sm:size-3" />
                              )}
                              <span className="truncate max-w-[65px] sm:max-w-[85px]">
                                {p.barcode}
                              </span>
                            </button>
                          ) : null}

                          <span
                            className={`size-2 shrink-0 rounded-full ${
                              !p.is_active
                                ? "bg-muted-foreground/40"
                                : "bg-emerald-500 ring-2 ring-emerald-500/20"
                            }`}
                            title={p.is_active ? t("common.active") : t("common.inactive")}
                          />
                        </div>
                      </div>

                      {/* Product Title & Subtitle */}
                      <div className="mb-2">
                        <h4
                          className="font-bold text-foreground text-xs sm:text-sm leading-snug line-clamp-2 group-hover:text-primary transition-colors"
                          dir={lang === "ar" ? "rtl" : "ltr"}
                        >
                          {primary}
                        </h4>
                      </div>

                      {/* Attribute Pills: Brand, Unit, Shelf */}
                      <div className="flex flex-wrap items-center gap-1 mb-2.5 text-[10px] text-muted-foreground">
                        {show("brand") && p.brand && (
                          <span className="rounded-md bg-surface-2/70 px-1.5 py-0.2 border border-border/50 truncate max-w-[90px]">
                            {label(p.brand.name, p.brand.name_ar)}
                          </span>
                        )}
                        {show("unit") && p.unit && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 text-primary border border-primary/20 px-2 py-0.5 text-[10px] font-bold">
                            <span>{p.unit.name_ar || p.unit.name || p.unit.short_name}</span>
                          </span>
                        )}
                        {show("shelf") && p.shelf_location && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-surface-2/70 px-1.5 py-0.2 border border-border/50">
                            <MapPin className="size-2 text-muted-foreground" />
                            <span className="truncate max-w-[60px]">{p.shelf_location}</span>
                          </span>
                        )}
                        {show("minStock") && hasMinStockThreshold && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/20 px-1.5 py-0.2 font-mono">
                            <Boxes className="size-2" />
                            <span>
                              {lang === "ar" ? "تنبيه ≤ " : "Alert ≤ "}
                              {qtyCell(p.min_stock)}
                            </span>
                          </span>
                        )}
                      </div>

                      {/* Price & Action Row */}
                      <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-1.5 mt-auto">
                        <div className="min-w-0">
                          <p className="text-[9px] sm:text-[10px] text-muted-foreground font-medium">
                            {t("common.price")}
                          </p>
                          <p className="font-mono font-bold text-sm sm:text-base text-foreground tracking-tight truncate">
                            {moneyCell(p.sale_price)}
                          </p>
                          {canViewCost && show("cost") && p.cost_price != null && (
                            <p className="text-[9px] font-mono text-muted-foreground/70 truncate">
                              {lang === "ar" ? "التكلفة: " : "Cost: "}
                              {moneyCell(p.cost_price)}
                            </p>
                          )}
                        </div>

                        {/* Quick Action Buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          {/* Quick Toggle Active Status */}
                          <IconButton
                            size="sm"
                            variant="ghost"
                            tooltip
                            ariaLabel={
                              p.is_active
                                ? lang === "ar"
                                  ? "تعطيل المنتج"
                                  : "Deactivate"
                                : lang === "ar"
                                  ? "تفعيل المنتج"
                                  : "Activate"
                            }
                            icon={
                              <Power
                                className={`size-3.5 ${p.is_active ? "text-emerald-500" : "text-muted-foreground"}`}
                              />
                            }
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleProductActiveMutation.mutate({
                                id: p.id,
                                isActive: !p.is_active,
                              });
                            }}
                          />
                          <IconButton
                            size="sm"
                            variant="outline"
                            tooltip
                            ariaLabel={t("common.edit")}
                            icon={<Pencil className="size-3.5" />}
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditing(p);
                              setPrefillBarcode(undefined);
                              setOpen(true);
                            }}
                          />
                          <IconButton
                            size="sm"
                            variant="danger"
                            tooltip
                            ariaLabel={t("common.delete")}
                            icon={<Trash2 className="size-3.5" />}
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              setConfirmDelete(p);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Load More — the shared footer (same button in cards & list). */}
              <LoadMoreFooter
                hasMore={Boolean(hasNextPage)}
                loadingMore={isFetchingNextPage}
                loadedCount={sortedRows.length}
                onLoadMore={() => void fetchNextPage()}
              />
            </>
          )}
        </div>
      ) : viewMode === "list" ? (
        /* ─── Luxury Mullak Row-Cards View (List with Right Accent Strip) ─── */
        <div className="space-y-3">
          {isLoading ? (
            <RecordsSkeleton mode="list" />
          ) : error && products.length === 0 ? (
            productLoadError
          ) : sortedRows.length === 0 ? (
            <RecordsEmpty
              icon={<Package className="size-8" />}
              title={t("products.no_products")}
              description={t("products.empty_hint")}
              action={
                <Button size="sm" icon={<Plus />} onClick={() => openNew()}>
                  {t("common.new")}
                </Button>
              }
            />
          ) : (
            <>
              <div className="space-y-2.5">
                {sortedRows.map((p) => {
                  const primary = lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar || "—";
                  const other = lang === "ar" ? p.name : p.name_ar;
                  const secondary =
                    show("nameEn") && other && other.trim() && other.trim() !== primary.trim()
                      ? other
                      : null;
                  const categoryName = categoryLabel(p.category);

                  const hasMinStockThreshold =
                    p.inventory_policy === "TRACKED" &&
                    p.min_stock != null &&
                    Number(p.min_stock) > 0;
                  const barColor = !p.is_active
                    ? "bg-muted-foreground/30"
                    : "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]";

                  return (
                    <div
                      key={p.id}
                      onClick={() => {
                        setSelectedProductDetail(p);
                      }}
                      className="card-mullak group relative flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl cursor-pointer border transition-all duration-200 hover:border-primary/50 hover:shadow-md"
                    >
                      {/* Right section: Colored Accent Bar + Avatar + Product Names & Tags */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          aria-hidden
                          className={`h-11 sm:h-12 w-1.5 shrink-0 rounded-full ${barColor}`}
                        />

                        {/* Product Icon Avatar */}
                        <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary border border-primary/20 group-hover:bg-primary group-hover:text-primary-foreground group-hover:scale-105 transition-all">
                          <Package className="size-5" />
                        </div>

                        {/* Title & Metadata */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4
                              className="font-bold text-foreground text-sm sm:text-base leading-snug truncate group-hover:text-primary transition-colors"
                              dir={lang === "ar" ? "rtl" : "ltr"}
                            >
                              {primary}
                            </h4>
                            {show("category") && categoryName && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 border border-primary/20 px-2 py-0.5 text-[10px] font-semibold text-primary shrink-0">
                                <Tag className="size-2.5" />
                                <span>{categoryName}</span>
                              </span>
                            )}
                            {show("role") && (
                              <ItemRoleBadge
                                itemClass={p.item_class}
                                itemNature={p.item_nature}
                                inventoryPolicy={p.inventory_policy}
                                isRtl={lang === "ar"}
                                compact
                              />
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-muted-foreground">
                            {secondary && (
                              <span
                                className="text-muted-foreground/80 truncate max-w-[200px]"
                                dir={lang === "ar" ? "ltr" : "rtl"}
                              >
                                {secondary}
                              </span>
                            )}
                            {show("brand") && p.brand && (
                              <span className="rounded-md bg-surface-2/80 px-2 py-0.5 border border-border/50 text-[10px]">
                                {label(p.brand.name, p.brand.name_ar)}
                              </span>
                            )}
                            {show("barcode") && p.barcode ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground border border-border/50">
                                <Barcode className="size-2.5" />
                                <span>{p.barcode}</span>
                              </span>
                            ) : show("sku") && p.sku ? (
                              <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                {p.sku}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {/* Middle section: Shelf location, Min stock, Status */}
                      <div className="flex items-center gap-3 sm:gap-4 shrink-0 text-xs ps-4 md:ps-0">
                        {show("shelf") && p.shelf_location && (
                          <div className="hidden sm:flex items-center gap-1 text-muted-foreground bg-surface-2/60 px-2.5 py-1 rounded-xl border border-border/40 text-[11px]">
                            <MapPin className="size-3 text-muted-foreground" />
                            <span className="font-mono">{p.shelf_location}</span>
                          </div>
                        )}

                        {show("minStock") && hasMinStockThreshold && (
                          <div className="flex items-center gap-1 text-amber-500 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-xl text-[11px] font-mono">
                            <Boxes className="size-3" />
                            <span>
                              {lang === "ar" ? "تنبيه ≤ " : "Alert ≤ "}
                              {qtyCell(p.min_stock)}
                            </span>
                          </div>
                        )}

                        {show("status") && (
                          <StatusBadge tone={p.is_active ? "success" : "neutral"} dot>
                            {p.is_active ? t("common.active") : t("common.inactive")}
                          </StatusBadge>
                        )}
                      </div>

                      {/* Left section: Price + Actions */}
                      <div className="flex items-center justify-between md:justify-end gap-3 pt-2 md:pt-0 border-t md:border-t-0 border-border/50 shrink-0 ps-4 md:ps-0">
                        <div className="text-start md:text-end">
                          <p className="font-mono font-bold text-base sm:text-lg text-foreground tracking-tight">
                            {moneyCell(p.sale_price)}
                          </p>
                          {canViewCost && show("cost") && p.cost_price != null && (
                            <p className="text-[10px] font-mono text-muted-foreground/70">
                              {lang === "ar" ? "التكلفة: " : "Cost: "}
                              {moneyCell(p.cost_price)}
                            </p>
                          )}
                        </div>

                        {/* Quick Action buttons */}
                        <div className="flex items-center gap-1">
                          <IconButton
                            size="sm"
                            variant="ghost"
                            tooltip
                            ariaLabel={lang === "ar" ? "عرض التفاصيل" : "View details"}
                            icon={<Eye className="size-3.5 text-primary" />}
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedProductDetail(p);
                            }}
                          />
                          <IconButton
                            size="sm"
                            variant="ghost"
                            tooltip
                            ariaLabel={
                              p.is_active
                                ? lang === "ar"
                                  ? "تعطيل المنتج"
                                  : "Deactivate"
                                : lang === "ar"
                                  ? "تفعيل المنتج"
                                  : "Activate"
                            }
                            icon={
                              <Power
                                className={`size-3.5 ${p.is_active ? "text-emerald-500" : "text-muted-foreground"}`}
                              />
                            }
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleProductActiveMutation.mutate({
                                id: p.id,
                                isActive: !p.is_active,
                              });
                            }}
                          />
                          <IconButton
                            size="sm"
                            variant="outline"
                            tooltip
                            ariaLabel={t("common.edit")}
                            icon={<Pencil className="size-3.5" />}
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditing(p);
                              setPrefillBarcode(undefined);
                              setOpen(true);
                            }}
                          />
                          <IconButton
                            size="sm"
                            variant="danger"
                            tooltip
                            ariaLabel={t("common.delete")}
                            icon={<Trash2 className="size-3.5" />}
                            round
                            onClick={(event) => {
                              event.stopPropagation();
                              setConfirmDelete(p);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Load More — the shared footer. */}
              <LoadMoreFooter
                hasMore={Boolean(hasNextPage)}
                loadingMore={isFetchingNextPage}
                loadedCount={sortedRows.length}
                onLoadMore={() => void fetchNextPage()}
              />
            </>
          )}
        </div>
      ) : (
        /* ─── Classic Table View: Original DataTable with column headers & full layout ─── */
        <div className="panel-elevated -mx-1 sm:mx-0 overflow-clip rounded-2xl border border-border/70">
          <DataTable
            className="px-0"
            toolbar={productToolbar}
            columns={columns}
            rows={sortedRows}
            rowKey={(p) => p.id}
            loading={isLoading}
            initialLoading={isLoading}
            refreshing={isFetching && !isLoading && !isFetchingNextPage}
            error={(error as Error) ?? null}
            onRetry={retryProducts}
            sort={sort}
            onSortChange={setSort}
            infinite
            hasMore={Boolean(hasNextPage)}
            onLoadMore={loadMoreProducts}
            loadingMore={isFetchingNextPage}
            pageSize={PRODUCTS_PAGE_SIZE}
            totalCount={productCount}
            minWidth={canViewProfit ? 1180 : canViewCost ? 1050 : 930}
            horizontalScroll={tableUsesHorizontalScroll}
            stickyHeader
            onRowClick={(product) => {
              setSelectedProductDetail(product);
            }}
            empty={{
              icon: <Package />,
              title: t("products.no_products"),
              description: t("products.empty_hint"),
              action: (
                <Button size="sm" icon={<Plus />} onClick={() => openNew()}>
                  {t("common.new")}
                </Button>
              ),
            }}
          />
        </div>
      )}

      {/* ─── Luxury Product Detail Sheet (Matching Audit & Users Sheet Style) ─── */}
      <Sheet
        open={Boolean(selectedProductDetail)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedProductDetail(null);
        }}
      >
        <SheetContent
          side="left"
          className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
          dir={lang === "ar" ? "rtl" : "ltr"}
        >
          {selectedProductDetail && inventoryPeekId === selectedProductDetail.id ? (
            /* معاينة المخزون: البطاقة تقترب وتنزلق إلى مكانها، وبنفس تفاصيل شاشة المخزون */
            <div
              key="inventory-peek"
              className="relative flex h-full min-h-0 flex-col animate-in fade-in-0 zoom-in-95 slide-in-from-right-10 duration-300 ease-out motion-reduce:animate-none"
            >
              <InventoryItemPreview
                productId={selectedProductDetail.id}
                backLabel={lang === "ar" ? "رجوع لتفاصيل المنتج" : "Back to product"}
                onBack={() => {
                  setPeekReturn(true);
                  setInventoryPeekId(null);
                }}
                onClose={() => setSelectedProductDetail(null)}
                onOpenInInventory={() => openProductInInventory(selectedProductDetail.id)}
              />
            </div>
          ) : selectedProductDetail ? (
            <div
              key="product-details"
              className={cn(
                "relative flex h-full min-h-0 flex-col",
                peekReturn &&
                  "animate-in fade-in-0 slide-in-from-left-10 duration-300 ease-out motion-reduce:animate-none",
              )}
            >
              {/* Ambient top glow */}
              <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl pointer-events-none" />

              {/* ─── Header: Matching Audit, Users & Customer Details ─── */}
              <div className="shrink-0 p-5 sm:p-6 border-b border-border/60 bg-muted/20">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="grid size-13 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary shadow-xs">
                      <Package className="size-6 stroke-[2.2]" />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <SheetTitle className="text-lg sm:text-xl font-black text-foreground tracking-tight">
                          {lang === "ar"
                            ? selectedProductDetail.name_ar || selectedProductDetail.name
                            : selectedProductDetail.name || selectedProductDetail.name_ar}
                        </SheetTitle>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
                            selectedProductDetail.is_active
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                              : "border-border bg-muted/60 text-muted-foreground",
                          )}
                        >
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              selectedProductDetail.is_active
                                ? "bg-emerald-500 animate-pulse"
                                : "bg-muted-foreground",
                            )}
                          />
                          {selectedProductDetail.is_active
                            ? t("common.active")
                            : t("common.inactive")}
                        </span>
                      </div>

                      <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                        {selectedProductDetail.name_ar &&
                          selectedProductDetail.name &&
                          selectedProductDetail.name_ar !== selectedProductDetail.name && (
                            <span className="font-medium text-muted-foreground">
                              {lang === "ar"
                                ? selectedProductDetail.name
                                : selectedProductDetail.name_ar}
                            </span>
                          )}
                        {selectedProductDetail.sku && (
                          <>
                            <span>•</span>
                            <span className="font-mono text-foreground font-semibold">
                              SKU: {selectedProductDetail.sku}
                            </span>
                          </>
                        )}
                      </SheetDescription>
                      <ProductInvoiceActions
                        productId={selectedProductDetail.id}
                        canBuy={selectedProductDetail.is_purchasable !== false}
                        canSell={selectedProductDetail.is_sellable !== false}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* ─── Scrollable Body ─── */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
                {/* 1. Financial & Stock Overview Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      {lang === "ar" ? "سعر البيع" : "Sale Price"}
                    </span>
                    <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                      {moneyCell(selectedProductDetail.sale_price)}
                    </p>
                  </div>

                  {canViewCost && (
                    <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                      <span className="text-[11px] font-bold text-muted-foreground block">
                        {lang === "ar" ? "سعر التكلفة" : "Cost Price"}
                      </span>
                      <p className="font-mono text-lg sm:text-xl font-black text-muted-foreground">
                        {selectedProductDetail.cost_price != null
                          ? moneyCell(selectedProductDetail.cost_price)
                          : "—"}
                      </p>
                    </div>
                  )}

                  {canViewProfit &&
                    (() => {
                      const figures = productProfit(selectedProductDetail);
                      const tone = profitTone(figures?.marginPct ?? null);
                      return (
                        <div
                          className={cn(
                            "rounded-2xl border p-3.5 space-y-0.5",
                            PROFIT_TONE_SURFACE[tone],
                          )}
                        >
                          <span className="flex items-center gap-1 text-[11px] font-bold text-muted-foreground">
                            <TrendingUp className={cn("size-3.5", PROFIT_TONE_TEXT[tone])} />
                            {lang === "ar" ? "هامش الربح" : "Profit margin"}
                          </span>
                          <p
                            className={cn(
                              "font-mono text-lg sm:text-xl font-black",
                              PROFIT_TONE_TEXT[tone],
                            )}
                          >
                            {figures ? moneyCell(figures.profit) : "—"}
                          </p>
                          {figures && (
                            <span
                              className={cn(
                                "block font-mono text-[10px] font-semibold",
                                PROFIT_TONE_TEXT[tone],
                              )}
                            >
                              {toSystemDigits(formatPct(figures.marginPct))}{" "}
                              {lang === "ar" ? "من سعر البيع" : "of sale price"}
                            </span>
                          )}
                        </div>
                      );
                    })()}

                  {selectedProductDetail.inventory_policy === "TRACKED" && (
                    <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                      <span className="text-[11px] font-bold text-muted-foreground block">
                        {lang === "ar"
                          ? "حد التنبيه الأدنى للمخزون"
                          : "Minimum stock alert threshold"}
                      </span>
                      <p className="font-mono text-lg sm:text-xl font-black text-amber-500">
                        {selectedProductDetail.min_stock > 0
                          ? qtyCell(selectedProductDetail.min_stock)
                          : lang === "ar"
                            ? "غير محدد"
                            : "Not set"}
                      </p>
                    </div>
                  )}

                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      {lang === "ar" ? "نسبة الضريبة" : "Tax Rate"}
                    </span>
                    <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                      {selectedProductDetail.tax_rate ? `${selectedProductDetail.tax_rate}%` : "0%"}
                    </p>
                  </div>

                  {selectedProductDetail.inventory_policy === "TRACKED" &&
                    showDetail("packageWeight") &&
                    (selectedProductDetail.package_type_id != null ||
                      selectedProductDetail.package_weight_kg != null) && (
                      <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                        <span className="text-[11px] font-bold text-muted-foreground block">
                          {lang === "ar" ? "معلومات العبوة" : "Package details"}
                        </span>
                        {selectedProductDetail.package_type_id && (
                          <p className="text-sm font-semibold text-foreground">
                            {lang === "ar" ? "النوع: " : "Type: "}
                            {(() => {
                              const packageType = meta?.packagingTypes.find(
                                (item) => item.id === selectedProductDetail.package_type_id,
                              );
                              if (!packageType) {
                                return lang === "ar"
                                  ? "نوع محفوظ غير متاح"
                                  : "Saved type unavailable";
                              }
                              return lang === "ar"
                                ? packageType.name_ar || packageType.name_en || packageType.code
                                : packageType.name_en || packageType.name_ar || packageType.code;
                            })()}
                          </p>
                        )}
                        {selectedProductDetail.package_weight_kg != null && (
                          <p className="font-mono text-lg sm:text-xl font-black text-foreground">
                            {lang === "ar" ? "الوزن الصافي المعتاد: " : "Usual net weight: "}
                            {toSystemDigits(
                              selectedProductDetail.package_weight_kg.toString(),
                            )}{" "}
                            {lang === "ar" ? "كجم" : "kg"}
                          </p>
                        )}
                      </div>
                    )}

                  <div className="rounded-2xl border border-border/70 bg-card p-3.5 space-y-0.5">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      {lang === "ar" ? "دور الصنف" : "Item Role"}
                    </span>
                    <div className="pt-0.5">
                      <ItemRoleBadge
                        itemClass={selectedProductDetail.item_class}
                        itemNature={selectedProductDetail.item_nature}
                        inventoryPolicy={selectedProductDetail.inventory_policy}
                        isRtl={lang === "ar"}
                      />
                    </div>
                  </div>
                </div>

                {/*
                 * 2–4. بطاقات الحقائق — على نمط تفاصيل الفاتورة: بطاقتان متجاورتان في كل
                 * صف، وداخل كل بطاقة جدول «اسم الحقل ← القيمة» بأسطر مفصولة، بدل شبكة
                 * مربعات تملأ عرض الشاشة لحقول قصيرة.
                 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <DetailFactsCard
                    icon={<Tag className="size-4 text-primary" />}
                    title={lang === "ar" ? "البيانات التعريفية والرموز" : "Identity & Codes"}
                  >
                    {selectedProductDetail.name_ar && (
                      <FactRow label={lang === "ar" ? "الاسم بالعربية" : "Arabic name"}>
                        {selectedProductDetail.name_ar}
                      </FactRow>
                    )}
                    {selectedProductDetail.name && (
                      <FactRow label={lang === "ar" ? "الاسم بالإنجليزية" : "English name"}>
                        <span dir="ltr">{selectedProductDetail.name}</span>
                      </FactRow>
                    )}
                    <FactRow
                      label={lang === "ar" ? "رمز الصنف SKU" : "SKU"}
                      mono
                      onCopy={
                        selectedProductDetail.sku
                          ? () => {
                              void navigator.clipboard.writeText(selectedProductDetail.sku!);
                              toast.success(lang === "ar" ? "تم نسخ رمز SKU" : "SKU copied");
                            }
                          : undefined
                      }
                      copyLabel={lang === "ar" ? "نسخ رمز SKU" : "Copy SKU"}
                    >
                      {selectedProductDetail.sku || "—"}
                    </FactRow>
                    <FactRow
                      label={lang === "ar" ? "الباركود" : "Barcode"}
                      mono
                      onCopy={
                        selectedProductDetail.barcode
                          ? () => {
                              void navigator.clipboard.writeText(selectedProductDetail.barcode!);
                              toast.success(lang === "ar" ? "تم نسخ الباركود" : "Barcode copied");
                            }
                          : undefined
                      }
                      copyLabel={lang === "ar" ? "نسخ الباركود" : "Copy barcode"}
                    >
                      {selectedProductDetail.barcode || "—"}
                    </FactRow>
                    {selectedProductDetail.shelf_location && (
                      <FactRow label={lang === "ar" ? "موقع الرف" : "Shelf location"} mono>
                        {selectedProductDetail.shelf_location}
                      </FactRow>
                    )}
                  </DetailFactsCard>

                  <DetailFactsCard
                    icon={<Layers className="size-4 text-primary" />}
                    title={lang === "ar" ? "التصنيف والمواصفات" : "Classification & Specs"}
                  >
                    <FactRow label={lang === "ar" ? "التصنيف" : "Category"}>
                      {categoryLabel(selectedProductDetail.category) ??
                        (lang === "ar" ? "بدون تصنيف" : "Uncategorized")}
                    </FactRow>
                    <FactRow label={lang === "ar" ? "العلامة التجارية" : "Brand"}>
                      {selectedProductDetail.brand
                        ? label(
                            selectedProductDetail.brand.name,
                            selectedProductDetail.brand.name_ar,
                          )
                        : "—"}
                    </FactRow>
                    <FactRow label={lang === "ar" ? "وحدة القياس" : "Unit"}>
                      {selectedProductDetail.unit
                        ? lang === "ar"
                          ? selectedProductDetail.unit.name_ar ||
                            selectedProductDetail.unit.name ||
                            selectedProductDetail.unit.short_name
                          : selectedProductDetail.unit.name ||
                            selectedProductDetail.unit.name_ar ||
                            selectedProductDetail.unit.short_name
                        : "—"}
                    </FactRow>
                    {selectedProductDetail.origin && (
                      <FactRow label={lang === "ar" ? "بلد المنشأ" : "Country of origin"}>
                        {selectedProductDetail.origin.name_ar || selectedProductDetail.origin.name}
                      </FactRow>
                    )}
                    {selectedProductDetail.quality && (
                      <FactRow label={lang === "ar" ? "درجة الجودة" : "Quality grade"}>
                        {selectedProductDetail.quality.name_ar ||
                          selectedProductDetail.quality.name}
                      </FactRow>
                    )}
                  </DetailFactsCard>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <DetailFactsCard
                    icon={<ShieldCheck className="size-4 text-primary" />}
                    title={lang === "ar" ? "سياسة الصنف والمخزون" : "Item & Stock Policy"}
                    className={canViewCost ? undefined : "sm:col-span-2"}
                  >
                    {selectedProductDetail.item_nature && (
                      <FactRow label={lang === "ar" ? "طبيعة الصنف" : "Item nature"}>
                        {ITEM_NATURE_LABELS[selectedProductDetail.item_nature]?.[
                          lang === "ar" ? "ar" : "en"
                        ] || selectedProductDetail.item_nature}
                      </FactRow>
                    )}
                    {selectedProductDetail.inventory_policy && (
                      <FactRow label={lang === "ar" ? "سياسة المخزون" : "Inventory policy"}>
                        {INVENTORY_POLICY_LABELS[selectedProductDetail.inventory_policy]?.[
                          lang === "ar" ? "ar" : "en"
                        ] || selectedProductDetail.inventory_policy}
                      </FactRow>
                    )}
                    {selectedProductDetail.tracking && (
                      <FactRow label={lang === "ar" ? "طريقة التتبع" : "Tracking"}>
                        {TRACKING_LABELS[selectedProductDetail.tracking]?.[
                          lang === "ar" ? "ar" : "en"
                        ] || selectedProductDetail.tracking}
                      </FactRow>
                    )}
                    {selectedProductDetail.inventory_policy === "TRACKED" && (
                      <FactRow
                        label={lang === "ar" ? "تقييم المخزون" : "Stock valuation"}
                        hint={lang === "ar" ? "إعداد الشركة" : "Company setting"}
                      >
                        {COSTING_METHOD_LABELS[companyCostingMethod]?.[
                          lang === "ar" ? "ar" : "en"
                        ] || companyCostingMethod}
                      </FactRow>
                    )}
                    <FactRow
                      label={lang === "ar" ? "قابل للبيع" : "Sellable"}
                      tone={selectedProductDetail.is_sellable !== false ? "success" : "muted"}
                    >
                      {selectedProductDetail.is_sellable !== false
                        ? lang === "ar"
                          ? "نعم"
                          : "Yes"
                        : lang === "ar"
                          ? "لا"
                          : "No"}
                    </FactRow>
                    <FactRow
                      label={lang === "ar" ? "قابل للشراء" : "Purchasable"}
                      tone={selectedProductDetail.is_purchasable !== false ? "success" : "muted"}
                    >
                      {selectedProductDetail.is_purchasable !== false
                        ? lang === "ar"
                          ? "نعم"
                          : "Yes"
                        : lang === "ar"
                          ? "لا"
                          : "No"}
                    </FactRow>
                  </DetailFactsCard>

                  {canViewCost && (
                    <DetailFactsCard
                      icon={<Coins className="size-4 text-primary" />}
                      title={lang === "ar" ? "التسعير والربحية" : "Pricing & Profitability"}
                    >
                      <FactRow label={lang === "ar" ? "سعر البيع" : "Sale price"} mono>
                        {moneyCell(selectedProductDetail.sale_price)}
                      </FactRow>
                      <FactRow
                        label={lang === "ar" ? "التكلفة" : "Cost"}
                        hint={lang === "ar" ? "متوسط تكلفة المشتريات" : "Average purchase cost"}
                        mono
                      >
                        {Number(selectedProductDetail.cost_price) > 0
                          ? moneyCell(selectedProductDetail.cost_price)
                          : "—"}
                      </FactRow>
                      {canViewProfit &&
                        (() => {
                          const figures = productProfit(selectedProductDetail);
                          const tone = profitTone(figures?.marginPct ?? null);
                          return (
                            <>
                              <FactRow
                                label={lang === "ar" ? "ربح الوحدة" : "Unit profit"}
                                mono
                                valueClassName={PROFIT_TONE_TEXT[tone]}
                              >
                                {figures ? moneyCell(figures.profit) : "—"}
                              </FactRow>
                              <FactRow
                                label={lang === "ar" ? "هامش الربح" : "Profit margin"}
                                hint={
                                  figures?.markupPct != null
                                    ? `${lang === "ar" ? "فوق التكلفة" : "Markup"} ${toSystemDigits(formatPct(figures.markupPct))}`
                                    : undefined
                                }
                                mono
                                valueClassName={PROFIT_TONE_TEXT[tone]}
                              >
                                {figures ? toSystemDigits(formatPct(figures.marginPct)) : "—"}
                              </FactRow>
                            </>
                          );
                        })()}
                      <FactRow label={lang === "ar" ? "نسبة الضريبة" : "Tax rate"} mono>
                        {toSystemDigits(`${selectedProductDetail.tax_rate || 0}%`)}
                      </FactRow>
                    </DetailFactsCard>
                  )}
                </div>

                {/* 5. Inventory — preview here (animated) or open the inventory screen */}
                {selectedProductDetail.inventory_policy === "TRACKED" && (
                  <div className="rounded-2xl border border-primary/25 bg-primary/[0.045] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Boxes className="size-4 text-primary" />
                        {lang === "ar" ? "المخزون" : "Inventory"}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {lang === "ar"
                          ? "الرصيد والتكلفة وآخر الحركات بالوحدة"
                          : "Stock, cost and recent movements by unit"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPeekReturn(false);
                          setInventoryPeekId(selectedProductDetail.id);
                        }}
                        className="group flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-card px-3 py-2.5 text-start transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Eye className="size-4 shrink-0 text-primary" />
                          <span className="min-w-0">
                            <span className="block text-xs font-bold text-foreground">
                              {lang === "ar" ? "عرض تفاصيل المخزون هنا" : "Show inventory here"}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {lang === "ar"
                                ? "بطاقة المخزون دون مغادرة المنتج"
                                : "Stock card without leaving the product"}
                            </span>
                          </span>
                        </span>
                        <ArrowLeft
                          className={cn(
                            "size-4 shrink-0 text-primary transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none",
                            lang === "ar" ? "" : "rotate-180 group-hover:translate-x-0.5",
                          )}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => openProductInInventory(selectedProductDetail.id)}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-3 py-2.5 text-start transition-colors hover:border-primary/40 hover:bg-primary/[0.06]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <ExternalLink className="size-4 shrink-0 text-primary" />
                          <span className="min-w-0">
                            <span className="block text-xs font-bold text-foreground">
                              {lang === "ar" ? "فتح في شاشة المخزون" : "Open in Inventory"}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {lang === "ar"
                                ? "ينتقل للمخزون ويفتح الصنف مباشرة"
                                : "Goes to Inventory with this item open"}
                            </span>
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* ─── Adaptive Action Footer ─── */}
              <div className="shrink-0 p-4 border-t border-border/60 bg-muted/20">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                      onClick={() => {
                        toggleProductActiveMutation.mutate({
                          id: selectedProductDetail.id,
                          isActive: !selectedProductDetail.is_active,
                        });
                        setSelectedProductDetail({
                          ...selectedProductDetail,
                          is_active: !selectedProductDetail.is_active,
                        });
                      }}
                    >
                      <Power
                        className={cn(
                          "size-3.5",
                          selectedProductDetail.is_active
                            ? "text-emerald-500"
                            : "text-muted-foreground",
                        )}
                      />
                      <span>
                        {selectedProductDetail.is_active
                          ? lang === "ar"
                            ? "تعطيل المنتج"
                            : "Deactivate"
                          : lang === "ar"
                            ? "تفعيل المنتج"
                            : "Activate"}
                      </span>
                    </Button>
                  </div>

                  <div className="flex items-center gap-2 justify-end">
                    <Button
                      size="sm"
                      className="rounded-xl h-9 gap-1.5 text-xs font-bold flex-1 sm:flex-initial"
                      onClick={() => {
                        // فتح بطاقة التعديل الجديدة الكبيرة مع بيانات الصنف
                        const id = selectedProductDetail.id;
                        setSelectedProductDetail(null);
                        void navigateTo({
                          to: "/product-create",
                          search: { productId: id } as any,
                        });
                      }}
                    >
                      <Pencil className="size-3.5" />
                      <span>{lang === "ar" ? "تعديل المنتج" : "Edit Product"}</span>
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedProductDetail(null)}
                      className="rounded-xl h-9 text-xs"
                    >
                      {t("common.close") || (lang === "ar" ? "إغلاق" : "Close")}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {open && (
        <ProductDialog
          initial={editing}
          initialBarcode={prefillBarcode}
          userId={user?.id ?? null}
          canViewCost={canViewCost}
          canManageUoms={hasRole("owner") || hasRole("manager")}
          companyCostingMethod={companyCostingMethod}
          meta={
            meta ?? {
              categories: [],
              brands: [],
              units: [],
              origins: [],
              qualities: [],
              packagingTypes: [],
            }
          }
          canManageReferenceData={hasRole("owner") || hasRole("manager")}
          onClose={() => {
            setOpen(false);
            setPrefillBarcode(undefined);
          }}
          onSaved={() => {
            setOpen(false);
            setPrefillBarcode(undefined);
            // The list and its count changed. Taxonomy lookups are deliberately
            // NOT invalidated here: saving a product never adds a category, and
            // re-reading all five lookup tables on every save is pure waste.
            invalidateProductCaches(qc, editing?.id);
          }}
          onPartialSave={() => {
            invalidateProductCaches(qc, editing?.id);
          }}
        />
      )}

      <ConfirmDialog
        open={confirmDelete != null}
        onClose={() => setConfirmDelete(null)}
        tone="danger"
        title={lang === "ar" ? "تأكيد الحذف" : t("common.delete")}
        description={
          confirmDelete ? (
            <>
              {lang === "ar"
                ? `هل أنت متأكد من حذف "${confirmDelete.name_ar || confirmDelete.name}"؟`
                : `Delete "${confirmDelete.name || confirmDelete.name_ar}"?`}
              <br />
              <span className="text-caption">
                {lang === "ar"
                  ? "لا يمكن التراجع عن هذا الإجراء."
                  : "This action cannot be undone."}
              </span>
            </>
          ) : null
        }
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          if (confirmDelete) {
            setBlockedDelete({ product: confirmDelete, counts: EMPTY_COUNTS });
            remove.mutate(confirmDelete.id);
          }
          setConfirmDelete(null);
        }}
      />

      {/*
        Delete was refused: the product is referenced by documents and/or stock
        history. Explain exactly what references it and offer the safe action
        (deactivate) instead of destroying the audit trail.
      */}
      <Modal
        open={blockedDelete != null && blockedDelete.counts.blockingTotal > 0}
        onClose={() => setBlockedDelete(null)}
        size="md"
        mobile="sheet"
        title={lang === "ar" ? "لا يمكن حذف هذا المنتج" : "This product cannot be deleted"}
        eyebrow={lang === "ar" ? "محظور" : "Blocked"}
        footer={
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="primary"
              block
              icon={<Power />}
              onClick={async () => {
                const product = blockedDelete?.product;
                if (!product) return;
                const res = await setProductActive(product.id, !product.is_active);
                if (res.ok) {
                  toast.success(
                    product.is_active
                      ? lang === "ar"
                        ? "تم إيقاف تنشيط المنتج"
                        : "Product deactivated"
                      : lang === "ar"
                        ? "تم تنشيط المنتج"
                        : "Product activated",
                  );
                  qc.invalidateQueries({ queryKey: ["products"] });
                  setBlockedDelete(null);
                } else {
                  toast.error(res.message ?? "error");
                }
              }}
            >
              {blockedDelete?.product?.is_active
                ? lang === "ar"
                  ? "إيقاف التنشيط بدلًا من الحذف"
                  : "Deactivate instead"
                : lang === "ar"
                  ? "إعادة التنشيط"
                  : "Reactivate"}
            </Button>
            <Button type="button" variant="outline" block onClick={() => setBlockedDelete(null)}>
              {lang === "ar" ? "إغلاق" : "Close"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm leading-6 text-muted-foreground">
            {lang === "ar"
              ? "هذا المنتج مرتبط بسجلات قائمة، ولذلك لا يمكن حذفه. يمكنك إيقاف تنشيطه لإخفانه من القوائم وعمليات البيع الجديدة، دون فقدان أي سجل تاريخي."
              : "This product is referenced by existing records, so it cannot be deleted. You can deactivate it to hide it from lists and new sales, without losing any historical record."}
          </p>

          <div className="rounded-[12px] border-border/60 bg-surface-2/50 p-3">
            <p className="mb-2 text-label text-muted-foreground">
              {lang === "ar" ? "مرتبط بـ" : "Referenced by"}
            </p>
            <ul className="space-y-1.5">
              {describeReferences(blockedDelete?.counts ?? EMPTY_COUNTS, lang).map((line) => (
                <li key={line} className="flex items-center gap-2 text-[13px]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-tone-warning-fg/70" />
                  <span dir="auto">{line}</span>
                </li>
              ))}
            </ul>
          </div>

          {blockedDelete && isHistoryOnly(blockedDelete.counts) ? (
            <p className="text-caption text-muted-foreground">
              {lang === "ar"
                ? "المرتبط هنا هو سجل مخزون فقط، وليس فواتير. حذفه سيمسح تاريخ المخزون، لذلك ننصح بإيقاف التنشيط."
                : "Only stock history references this product (no invoices). Deleting would erase that history, so deactivation is recommended."}
            </p>
          ) : null}
        </div>
      </Modal>

      {/* Catalog Modules Customization Dialog */}
    </div>
  );
}

/** حقل مضغوط ضمن شبكة تفاصيل المنتج: العنوان فوق القيمة، مع نسخ اختياري. */
/** بطاقة حقائق على نمط بطاقات تفاصيل الفاتورة: رأس ثم جدول «الحقل ← القيمة». */
function DetailFactsCard({
  icon,
  title,
  children,
  className,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("min-w-0 rounded-2xl border border-border/70 bg-card px-3.5 py-3", className)}
    >
      <h3 className="flex items-center gap-1.5 pb-2 text-xs font-bold text-foreground">
        {icon}
        {title}
      </h3>
      <dl className="divide-y divide-border/40 border-t border-border/40">{children}</dl>
    </section>
  );
}

function FactRow({
  label,
  children,
  hint,
  mono,
  tone,
  valueClassName,
  onCopy,
  copyLabel,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  mono?: boolean;
  tone?: "success" | "muted";
  valueClassName?: string;
  onCopy?: () => void;
  copyLabel?: string;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 py-1.5 text-xs">
      <dt className="min-w-0 shrink-0 text-muted-foreground">
        <span className="block truncate">{label}</span>
        {hint && <span className="block truncate text-[9px] text-muted-foreground/70">{hint}</span>}
      </dt>
      <dd className="flex min-w-0 items-center justify-end gap-1">
        <span
          className={cn(
            "min-w-0 truncate text-end font-semibold",
            mono && "font-mono tabular-nums",
            tone === "success"
              ? "text-emerald-600 dark:text-emerald-400"
              : tone === "muted"
                ? "text-muted-foreground"
                : "text-foreground",
            valueClassName,
          )}
          dir="auto"
        >
          {children}
        </span>
        {onCopy ? (
          <button
            type="button"
            onClick={onCopy}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
            title={copyLabel}
            aria-label={copyLabel}
          >
            <Copy className="size-3.5" />
          </button>
        ) : null}
      </dd>
    </div>
  );
}

/** ربح الوحدة الأساسية من سعر البيع وسعر التكلفة الحالي (متوسط التكلفة). */
function productProfit(p: Pick<ProductRow, "sale_price" | "cost_price">) {
  const sale = Number(p.sale_price);
  const cost = Number(p.cost_price);
  if (!(sale > 0) || !(cost > 0)) return null;
  return computeProfit(sale, cost);
}

function ProductDialog({
  initial,
  initialBarcode,
  userId,
  canViewCost = true,
  canManageUoms = false,
  canManageReferenceData = false,
  companyCostingMethod,
  meta,
  onClose,
  onSaved,
  onPartialSave,
}: {
  initial: ProductRow | null;
  initialBarcode?: string;
  userId: string | null;
  canViewCost?: boolean;
  canManageUoms?: boolean;
  companyCostingMethod: CostingMethod;
  meta: {
    categories: { id: string; name: string; name_ar: string | null; parent_id?: string | null }[];
    brands: { id: string; name: string; name_ar: string | null }[];
    units: {
      id: string;
      name: string;
      name_ar: string | null;
      short_name: string;
      dimension_code?: string;
      factor_to_reference?: number | null;
    }[];
    origins: { id: string; code: string; name: string; name_ar: string }[];
    qualities: { id: string; name: string; name_ar: string; code?: string; sort_order?: number }[];
    packagingTypes: PackagingTypeRow[];
  };
  canManageReferenceData?: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** حفظ جزئي أثناء التعديل: تُحدَّث البيانات وتبقى النافذة مفتوحة. */
  onPartialSave?: () => void;
}) {
  const { t, lang } = useI18n();
  const { config } = useCatalogModules();
  const dialogQc = useQueryClient();
  const { isModuleEnabled } = useModules();
  // إعدادات إظهار الحقول موحّدة عبر الشاشة والفورم: نفس المصدر، نفس الزر.
  const { isVisible: isFieldVisible } = useProductFieldVisibility();
  const showForm = (key: ProductFieldKey) => isFieldVisible("form", key);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [showAdditional, setShowAdditional] = useState(() =>
    Boolean(
      initial &&
      (initial.brand_id ||
        initial.origin_id ||
        initial.quality_grade_id ||
        initial.package_type_id ||
        initial.shelf_location ||
        Number(initial.tax_rate) > 0 ||
        initial.tracking === "BATCH" ||
        initial.name),
    ),
  );
  const [quickAddKind, setQuickAddKind] = useState<CatalogQuickAddKind | null>(null);
  const policyFromProduct = (product: ProductRow): UserItemPolicyPreferences => {
    const inventoryPolicy = product.inventory_policy ?? "TRACKED";
    return {
      item_nature: product.item_nature ?? "GOOD",
      inventory_policy: inventoryPolicy,
      tracking: product.tracking ?? "NONE",
      costing_method:
        inventoryPolicy === "TRACKED" && product.costing_method === "NONE"
          ? "MOVING_AVERAGE"
          : (product.costing_method ?? "MOVING_AVERAGE"),
      is_sellable: product.is_sellable ?? true,
      is_purchasable: product.is_purchasable ?? true,
    };
  };
  const [policy, setPolicy] = useState<UserItemPolicyPreferences>(() =>
    initial
      ? policyFromProduct(initial)
      : userId
        ? readUserItemPolicyPreferences(userId)
        : DEFAULT_USER_ITEM_POLICY_PREFERENCES,
  );
  const [batchDispatchStrategy, setBatchDispatchStrategy] = useState<
    "INHERIT" | "FEFO" | "FIFO" | "MANUAL"
  >(initial?.batch_dispatch_strategy ?? "INHERIT");
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    name_ar: initial?.name_ar ?? "",
    // منتج جديد: الدور الافتراضي «منتج تام»، ويبقى قابلاً للتغيير.
    item_class: initial ? (initial.item_class ?? "") : "FINISHED_GOOD",
    sku: initial?.sku ?? "",
    barcode: initial?.barcode ?? initialBarcode ?? "",
    category_id: initial?.category_id ?? "",
    brand_id: initial?.brand_id ?? "",
    unit_id: initial?.base_uom_id ?? initial?.unit_id ?? "",
    cost_price: initial?.cost_price != null ? String(initial.cost_price) : "",
    sale_price: initial?.sale_price != null ? String(initial.sale_price) : "",
    tax_rate: initial?.tax_rate != null ? String(initial.tax_rate) : "",
    min_stock:
      initial?.min_stock != null
        ? String(initial.min_stock)
        : String(getStockSettings().defaultMinStock),
    package_weight_kg: initial?.package_weight_kg != null ? String(initial.package_weight_kg) : "",
    package_type_id: initial?.package_type_id ?? "",
    shelf_location: initial?.shelf_location ?? "",
    origin_id: initial?.origin_id ?? "",
    quality_grade_id: initial?.quality_grade_id ?? "",
    is_active: initial?.is_active ?? true,
  });
  const [salesUomId, setSalesUomId] = useState(
    initial?.sales_uom_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "",
  );
  const [purchaseUomId, setPurchaseUomId] = useState(
    initial?.purchase_uom_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "",
  );
  const [alternateUoms, setAlternateUoms] = useState<ProductUomDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const formScopeRef = useFormNavigationScope<HTMLFormElement>();

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const el = nameInputRef.current;
      if (!el) return;
      el.focus();
      el.select();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (saving || scannerOpen || event.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      // نافذة الإضافة السريعة تغلق نفسها بـ Esc؛ لا نغلق نموذج الصنف خلفها.
      if (quickAddKind) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [saving, scannerOpen, quickAddKind, onClose]);

  /*
   * حالة التكلفة الحية للصنف عند فتحه للتعديل.
   *
   * تكلفة الصنف هي المتوسط المتحرك لطبقات تكلفة الشركة، ويحدّثها محرك المخزون مع كل
   * شراء أو بيع. نسخة الصنف في القائمة قد تكون أقدم من آخر حركة، فلا نعتمد عليها:
   * نقرأ التكلفة والرصيد من قاعدة البيانات مباشرة. والتعديل اليدوي مسموح فقط حين
   * يكون رصيد الشركة صفراً (تحرسه قاعدة البيانات أيضاً).
   */
  const productCostStateQuery = useQuery({
    queryKey: ["product-cost-state", initial?.id],
    enabled: !!initial?.id,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      const [productResult, layersResult] = await Promise.all([
        (supabase.from("products") as any).select("cost_price").eq("id", initial!.id).single(),
        (supabase as any)
          .from("item_cost_layers")
          .select("quantity")
          .eq("product_id", initial!.id)
          .eq("owner_type", "COMPANY"),
      ]);
      if (productResult.error) throw productResult.error;
      if (layersResult.error) throw layersResult.error;
      const onHand = ((layersResult.data ?? []) as { quantity: number | string }[]).reduce(
        (sum, row) => sum + Number(row.quantity || 0),
        0,
      );
      return {
        costPrice: Number(productResult.data?.cost_price ?? 0) || 0,
        onHand,
      };
    },
  });
  const costState = productCostStateQuery.data;
  const costLockedByStock = Boolean(initial && costState && Math.abs(costState.onHand) > 1e-9);
  const costTouchedRef = useRef(false);
  useEffect(() => {
    // التكلفة الحية تحل محل نسخة القائمة ما دام المستخدم لم يكتب تكلفة بنفسه.
    if (!costState || costTouchedRef.current) return;
    setForm((current) => ({ ...current, cost_price: String(costState.costPrice) }));
  }, [costState]);

  const productUomSchemaQuery = useQuery({
    queryKey: ["product-uom-schema-ready"],
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const { error } = await (supabase as any).from("product_uoms").select("id").limit(1);
      return !error;
    },
  });
  const productUomSchemaReady = productUomSchemaQuery.data === true;
  const productUomSettingsQuery = useQuery({
    queryKey: ["product-uom-settings", initial?.id],
    enabled: !!initial?.id && productUomSchemaReady,
    retry: false,
    // تُقرأ الوحدات والأسعار والباركود من قاعدة البيانات عند كل فتح للتعديل.
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      if (!initial?.id) return { rows: [], prices: [], barcodes: [] };
      const { data: rows, error: rowsError } = await (supabase as any)
        .from("product_uoms")
        .select(
          "id, unit_id, factor_to_base, conversion_basis, conversion_note, quantity_increment, can_purchase, can_sell, is_default_purchase, is_default_sale, is_base",
        )
        .eq("product_id", initial.id)
        .order("is_base", { ascending: false });
      if (rowsError) throw rowsError;
      const ids = (rows ?? []).map((row: { id: string }) => row.id);
      if (!ids.length) return { rows: rows ?? [], prices: [], barcodes: [] };
      const [priceResult, barcodeResult] = await Promise.all([
        (supabase as any)
          .from("product_uom_prices")
          .select("product_uom_id, sale_price, purchase_price")
          .in("product_uom_id", ids),
        (supabase as any)
          .from("product_uom_barcodes")
          .select("product_uom_id, barcode, is_primary, is_active")
          .in("product_uom_id", ids)
          .eq("is_active", true),
      ]);
      if (priceResult.error) throw priceResult.error;
      if (barcodeResult.error) throw barcodeResult.error;
      return {
        rows: rows ?? [],
        prices: priceResult.data ?? [],
        barcodes: barcodeResult.data ?? [],
      };
    },
  });

  useEffect(() => {
    setPolicy(
      initial
        ? policyFromProduct(initial)
        : userId
          ? readUserItemPolicyPreferences(userId)
          : DEFAULT_USER_ITEM_POLICY_PREFERENCES,
    );
    setBatchDispatchStrategy(initial?.batch_dispatch_strategy ?? "INHERIT");
  }, [initial, userId]);

  useEffect(() => {
    const productId = initial?.id ?? null;
    const data = productUomSettingsQuery.data;
    if (!productId || !data) {
      setSalesUomId(initial?.sales_uom_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "");
      setPurchaseUomId(initial?.purchase_uom_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "");
      setAlternateUoms([]);
      return;
    }
    const priceById = new Map(data.prices.map((price: any) => [price.product_uom_id, price]));
    const codesById = new Map<string, { barcode: string; is_primary: boolean }[]>();
    for (const code of data.barcodes as any[]) {
      const current = codesById.get(code.product_uom_id) ?? [];
      current.push({ barcode: code.barcode, is_primary: code.is_primary });
      codesById.set(code.product_uom_id, current);
    }
    const base = (data.rows as any[]).find((row) => row.is_base);
    setSalesUomId(
      initial?.sales_uom_id ?? base?.unit_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "",
    );
    setPurchaseUomId(
      initial?.purchase_uom_id ?? base?.unit_id ?? initial?.base_uom_id ?? initial?.unit_id ?? "",
    );
    const loadedAlternateUoms = (data.rows as any[])
      .filter((row) => !row.is_base)
      .map((row) => {
        const price = priceById.get(row.id) as any;
        const codes = (codesById.get(row.id) ?? []).sort(
          (a, b) => Number(b.is_primary) - Number(a.is_primary),
        );
        return {
          unit_id: row.unit_id,
          factor_to_base: String(row.factor_to_base),
          conversion_basis: row.conversion_basis,
          conversion_note: row.conversion_note ?? "",
          quantity_increment: String(row.quantity_increment),
          can_purchase: row.can_purchase,
          can_sell: row.can_sell,
          sale_price: price?.sale_price == null ? "" : String(price.sale_price),
          purchase_price: price?.purchase_price == null ? "" : String(price.purchase_price),
          barcodes: codes.map((code) => code.barcode).join("\n"),
        } as ProductUomDraft;
      });
    setAlternateUoms(loadedAlternateUoms);
    if (loadedAlternateUoms.length > 0) setShowAdditional(true);
  }, [initial, productUomSettingsQuery.data]);

  useEffect(() => {
    const salesEnabled = alternateUoms.some((row) => row.unit_id === salesUomId && row.can_sell);
    const purchaseEnabled = alternateUoms.some(
      (row) => row.unit_id === purchaseUomId && row.can_purchase,
    );
    if (
      policy.is_sellable &&
      form.unit_id &&
      (!salesUomId || (salesUomId !== form.unit_id && !salesEnabled))
    ) {
      setSalesUomId(form.unit_id);
    }
    if (
      policy.is_purchasable &&
      form.unit_id &&
      (!purchaseUomId || (purchaseUomId !== form.unit_id && !purchaseEnabled))
    ) {
      setPurchaseUomId(form.unit_id);
    }
  }, [
    form.unit_id,
    salesUomId,
    purchaseUomId,
    alternateUoms,
    policy.is_sellable,
    policy.is_purchasable,
  ]);

  useKeyboardWedge({
    onScan: (barcode) => {
      setForm((current) => ({ ...current, barcode }));
      toast.success(lang === "ar" ? "تمت قراءة الباركود" : "Barcode received", { duration: 1500 });
    },
    disabled: !isModuleEnabled("barcode") || scannerOpen,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.name_ar.trim()) {
      toast.error(
        lang === "ar"
          ? "اسم المنتج بالعربية مطلوب لظهوره بشكل صحيح في بطاقات النظام."
          : "An Arabic product name is required for the Yemen catalogue.",
      );
      return;
    }
    const policyCheck = validateItemPolicy(policy);
    if (!policyCheck.valid) {
      toast.error(lang === "ar" ? policyCheck.errors[0] : "The selected item policy is not valid.");
      return;
    }
    if (canManageUoms && productUomSchemaReady && initial && productUomSettingsQuery.isLoading) {
      toast.error(
        lang === "ar"
          ? "انتظر تحميل وحدات الصنف أولًا"
          : "Wait for the item's units to load first.",
      );
      return;
    }
    if (canManageUoms && productUomSchemaReady && initial && productUomSettingsQuery.isError) {
      toast.error(
        lang === "ar"
          ? "تعذر تحميل إعدادات الوحدات؛ لم يُحفظ الصنف"
          : "Could not load unit settings; the item was not saved.",
      );
      return;
    }
    if (canManageUoms && productUomSchemaReady && alternateUoms.length > 0 && !form.unit_id) {
      toast.error(
        lang === "ar"
          ? "اختر وحدة أساس قبل حفظ الوحدات البديلة"
          : "Choose a base unit before saving alternate units.",
      );
      return;
    }
    if (
      canManageUoms &&
      productUomSchemaReady &&
      form.unit_id &&
      ((policy.is_sellable && !salesUomId) || (policy.is_purchasable && !purchaseUomId))
    ) {
      toast.error(
        lang === "ar"
          ? "حدد وحدة افتراضية للبيع والشراء المفعّلين"
          : "Choose a default unit for each enabled sales or purchase direction.",
      );
      return;
    }
    const costFieldChanged = !initial
      ? true
      : costTouchedRef.current &&
        Number(form.cost_price || 0) !== Number(costState?.costPrice ?? initial.cost_price ?? 0);
    if (initial && costFieldChanged && (costLockedByStock || !costState)) {
      toast.error(
        lang === "ar"
          ? "لا يمكن تعديل تكلفة صنف له رصيد في المخزون؛ التكلفة تُحسب تلقائياً من المشتريات. يمكن تعديلها فقط عندما يكون الرصيد صفراً."
          : "The cost of an item with stock on hand cannot be edited; it is computed from purchases. It can only be edited when stock is zero.",
      );
      return;
    }
    setSaving(true);
    /*
     * `try/finally` is what actually guarantees the form unlocks.
     *
     * Before this, `setSaving(false)` ran after the awaited write and *before*
     * the error branch — so a rejected promise (offline, DNS failure, aborted
     * fetch) skipped it entirely and left the Save button spinning forever with
     * no way to retry except closing the drawer. `finally` runs on success, on a
     * returned PostgREST error, and on a thrown network error alike.
     */
    const willSaveUoms = Boolean(
      canManageUoms && productUomSchemaReady && config.enableUnits && form.unit_id,
    );
    const deferDeactivation = Boolean(
      initial && willSaveUoms && initial.is_active && !form.is_active,
    );
    try {
      const payload = {
        name: form.name.trim() || form.name_ar.trim(),
        name_ar: form.name_ar.trim() || null,
        sku: form.sku.trim() || null,
        barcode: form.barcode.trim() || null,
        category_id: form.category_id || null,
        // تصنيف عام للعرض والتقارير؛ سياسة المخزون وأهلية الشراء/البيع حقول مستقلة.
        item_class: form.item_class || null,
        brand_id: config.enableBrands ? form.brand_id || null : null,
        unit_id: config.enableUnits ? form.unit_id || null : null,
        ...(productUomSchemaReady
          ? {
              base_uom_id: config.enableUnits ? form.unit_id || null : null,
              sales_uom_id: policy.is_sellable ? salesUomId || form.unit_id || null : null,
              purchase_uom_id: policy.is_purchasable ? purchaseUomId || form.unit_id || null : null,
            }
          : {}),
        // التكلفة تُرسل عند الإنشاء، وعند التعديل فقط إذا غيّرها المستخدم فعلاً. إرسالها
        // دائماً كان يكتب نسخة قديمة من القائمة فوق المتوسط المتحرك الذي حدّثته مشتريات لاحقة.
        ...(costFieldChanged ? { cost_price: Number(form.cost_price) || 0 } : {}),
        sale_price: Number(form.sale_price) || 0,
        tax_rate: Number(form.tax_rate) || 0,
        min_stock:
          policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED"
            ? Number(form.min_stock) || 0
            : 0,
        track_expiry: policy.tracking === "BATCH",
        package_weight_kg:
          policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED"
            ? form.package_weight_kg.trim() === ""
              ? null
              : Number(form.package_weight_kg) || null
            : null,
        package_type_id:
          policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED"
            ? form.package_type_id || null
            : null,
        shelf_location: form.shelf_location.trim() || null,
        origin_id: config.enableOrigins ? form.origin_id || null : null,
        quality_grade_id: config.enableQualityGrades ? form.quality_grade_id || null : null,
        // إيقاف الصنف يُؤجَّل حتى تُحفظ وحداته: حفظ الوحدات يرفض الصنف غير النشط،
        // فكان الإيقاف مع تعديل الوحدات في نفس الحفظ يترك الصنف محفوظاً جزئياً.
        is_active: deferDeactivation ? true : form.is_active,
        item_nature: policy.item_nature,
        inventory_policy: policy.inventory_policy,
        tracking: policy.tracking,
        costing_method: policy.inventory_policy === "TRACKED" ? companyCostingMethod : "NONE",
        is_sellable: policy.is_sellable,
        is_purchasable: policy.is_purchasable,
        batch_dispatch_strategy:
          policy.tracking === "BATCH" && batchDispatchStrategy !== "INHERIT"
            ? batchDispatchStrategy
            : null,
        is_custody_item: false,
      };
      const request: any = initial
        ? (supabase.from("products") as any)
            .update(payload)
            .eq("id", initial.id)
            .select("id")
            .single()
        : (supabase.from("products") as any).insert(payload).select("id").single();
      const { data: savedProduct, error: writeError } = await request;

      if (writeError) {
        const databaseError = writeError as { code?: string; message?: string };
        if (
          databaseError.code === "23505" ||
          /duplicate key|products_barcode_key/i.test(databaseError.message ?? "")
        ) {
          toast.error(
            lang === "ar"
              ? "هذا الباركود مستخدم لمنتج آخر بالفعل."
              : "This barcode is already used by another product.",
          );
          return;
        }
        toast.error(databaseError.message ?? "Unable to save the product.");
        return;
      }

      if (willSaveUoms) {
        const baseUnit = meta.units.find((unit) => unit.id === form.unit_id);
        const baseIncrement = ["COUNT", "PACKAGING"].includes(baseUnit?.dimension_code ?? "")
          ? 1
          : 0.001;
        const allowedSalesId = alternateUoms.some(
          (row) => row.unit_id === salesUomId && row.can_sell,
        )
          ? salesUomId
          : form.unit_id;
        const allowedPurchaseId = alternateUoms.some(
          (row) => row.unit_id === purchaseUomId && row.can_purchase,
        )
          ? purchaseUomId
          : form.unit_id;
        const unitPayload = [
          {
            unit_id: form.unit_id,
            factor_to_base: 1,
            conversion_basis: "STANDARD",
            conversion_note: null,
            quantity_increment: baseIncrement,
            can_sell: policy.is_sellable,
            can_purchase: policy.is_purchasable,
            default_sale: policy.is_sellable && allowedSalesId === form.unit_id,
            default_purchase: policy.is_purchasable && allowedPurchaseId === form.unit_id,
            is_base: true,
            sale_price: null,
            purchase_price: null,
          },
          ...alternateUoms
            .filter((row) => row.unit_id && row.unit_id !== form.unit_id)
            .map((row) => {
              // نوع التحويل يُشتق من نوعي الوحدتين كما يفرضه إجراء القاعدة؛
              // والتحويل غير القياسي يحتاج بيانًا، فنكتبه تلقائيًا إن تُرك فارغًا.
              const rowUnit = meta.units.find((unit) => unit.id === row.unit_id);
              const derived = deriveConversion(rowUnit as any, baseUnit as any);
              const basis = derived?.basis ?? row.conversion_basis;
              const factor =
                basis === "STANDARD" && derived?.factor ? derived.factor : row.factor_to_base;
              const note =
                basis === "STANDARD"
                  ? null
                  : row.conversion_note.trim() ||
                    buildConversionNote(
                      rowUnit?.name_ar || rowUnit?.name || "",
                      String(Number(factor)),
                      baseUnit?.name_ar || baseUnit?.name || "",
                    );
              return {
                unit_id: row.unit_id,
                factor_to_base: Number(factor),
                conversion_basis: basis,
                conversion_note: note,
                quantity_increment: Number(row.quantity_increment),
                can_sell: policy.is_sellable && row.can_sell,
                can_purchase: policy.is_purchasable && row.can_purchase,
                default_sale: policy.is_sellable && row.can_sell && allowedSalesId === row.unit_id,
                default_purchase:
                  policy.is_purchasable && row.can_purchase && allowedPurchaseId === row.unit_id,
                is_base: false,
                sale_price: row.sale_price.trim() === "" ? null : Number(row.sale_price),
                purchase_price:
                  row.purchase_price.trim() === "" ? null : Number(row.purchase_price),
              };
            }),
        ];
        const barcodePayload = [
          ...(form.barcode.trim()
            ? [{ unit_id: form.unit_id, barcode: form.barcode.trim(), is_primary: true }]
            : []),
          ...alternateUoms.flatMap((row) =>
            row.unit_id && row.unit_id !== form.unit_id
              ? row.barcodes
                  .split(/\r?\n/)
                  .map((barcode) => barcode.trim())
                  .filter(Boolean)
                  .map((barcode, index) => ({
                    unit_id: row.unit_id,
                    barcode,
                    is_primary: index === 0,
                  }))
              : [],
          ),
        ];
        try {
          await saveProductUomSettingsFn({
            data: {
              productId: savedProduct.id,
              units: unitPayload.map((row) => ({
                unitId: row.unit_id,
                factorToBase: Number(row.factor_to_base),
                conversionBasis: row.conversion_basis ?? null,
                conversionNote: row.conversion_note ?? null,
                quantityIncrement: Number(row.quantity_increment),
                canSell: Boolean(row.can_sell),
                canPurchase: Boolean(row.can_purchase),
                defaultSale: Boolean(row.default_sale),
                defaultPurchase: Boolean(row.default_purchase),
                isBase: Boolean(row.is_base),
                salePrice:
                  row.sale_price === null || row.sale_price === undefined
                    ? null
                    : Number(row.sale_price),
                purchasePrice:
                  row.purchase_price === null || row.purchase_price === undefined
                    ? null
                    : Number(row.purchase_price),
              })),
              barcodes: barcodePayload.map((row) => ({
                unitId: row.unit_id,
                barcode: row.barcode,
                isPrimary: Boolean(row.is_primary),
              })),
              companyId: 1,
            },
          });
        } catch (uomError) {
          console.error("[products] item unit settings save failed", uomError);
          if (initial) {
            // التعديل: تبقى النافذة مفتوحة بكل ما أدخله المستخدم ليصحح ويعيد الحفظ؛
            // إعادة الحفظ آمنة لأنها تحدّث الصنف نفسه ولا تنشئ صنفاً جديداً.
            toast.error(
              lang === "ar"
                ? `حُفظت بيانات الصنف الأساسية، لكن تعذر حفظ الوحدات والأسعار والباركود: ${(uomError as Error).message}. صحّح ثم أعد الحفظ.`
                : `The item details were saved, but its units, prices and barcodes were not: ${(uomError as Error).message}. Fix it and save again.`,
            );
            onPartialSave?.();
            return;
          }
          toast.error(
            lang === "ar"
              ? `حُفظ الصنف، لكن تعذر حفظ وحداته: ${(uomError as Error).message}`
              : `The item was saved, but its units were not: ${(uomError as Error).message}`,
          );
          onSaved();
          return;
        }
      }

      if (deferDeactivation && initial) {
        const { error: deactivateError } = await (supabase.from("products") as any)
          .update({ is_active: false })
          .eq("id", initial.id);
        if (deactivateError) {
          toast.error(
            lang === "ar"
              ? `حُفظ الصنف، لكن تعذر إيقافه: ${deactivateError.message}`
              : `The item was saved, but could not be deactivated: ${deactivateError.message}`,
          );
          onPartialSave?.();
          return;
        }
      }

      // تفضيلات سياسة الصنف الافتراضية تُحفظ عند إنشاء صنف جديد فقط؛ تعديل صنف
      // قائم لا يجوز أن يغيّر الإعدادات الافتراضية للأصناف التي ستُنشأ لاحقاً.
      if (!initial && userId) saveUserItemPolicyPreferences(userId, policy);
      toast.success(
        lang === "ar"
          ? initial
            ? "تم تحديث الصنف"
            : "تم إنشاء الصنف"
          : initial
            ? "Item updated"
            : "Item created",
      );
      onSaved();
    } catch (unexpectedError) {
      // Never surface a raw stack or driver payload to the operator.
      console.error("[products] save failed", unexpectedError);
      toast.error(
        lang === "ar"
          ? "تعذّر الاتصال بالخادم أثناء الحفظ. تحقق من الاتصال ثم أعد المحاولة."
          : "Could not reach the server while saving. Check the connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const labelOf = (en: string, ar: string | null) => (lang === "ar" ? ar || en : en || ar || "");

  /*
   * المجموعات والتصنيفات كشجرة: المجموعة الرئيسية ثم ما تحتها بإزاحة وخط،
   * مع فلاتر سريعة «رئيسية / فرعية» وبحث يطابق اسم المجموعة الأم أيضًا.
   */
  const { categoryOptions, categoryFilters } = useMemo(() => {
    const cats = meta.categories;
    const byId = new Map(cats.map((c) => [c.id, c]));
    const children = new Map<string, typeof cats>();
    for (const c of cats) {
      const parent = c.parent_id && byId.has(c.parent_id) ? c.parent_id : "";
      children.set(parent, [...(children.get(parent) ?? []), c]);
    }
    const sortByName = (list: typeof cats) =>
      [...list].sort((a, b) =>
        labelOf(a.name, a.name_ar).localeCompare(labelOf(b.name, b.name_ar), "ar"),
      );
    const out: import("@/components/products/product-form-combobox").FormComboboxOption[] = [];
    const visited = new Set<string>();
    const walk = (parentId: string, level: number, path: string) => {
      for (const c of sortByName(children.get(parentId) ?? [])) {
        if (visited.has(c.id)) continue;
        visited.add(c.id);
        const kids = children.get(c.id)?.length ?? 0;
        const name = labelOf(c.name, c.name_ar);
        out.push({
          id: c.id,
          label: name,
          level,
          filterId: level === 0 ? "root" : "child",
          icon: level === 0 ? <Layers className="size-3.5" /> : <Tag className="size-3.5" />,
          tone:
            level === 0
              ? "bg-primary/10 text-primary"
              : "bg-amber-500/12 text-amber-700 dark:text-amber-300",
          sublabel: path
            ? `${lang === "ar" ? "ضمن" : "In"} ${path}`
            : kids
              ? lang === "ar"
                ? `مجموعة رئيسية · ${kids} تصنيف`
                : `Group · ${kids}`
              : lang === "ar"
                ? "مجموعة رئيسية"
                : "Top-level group",
          keywords: path,
        });
        walk(c.id, Math.min(level + 1, 3), path ? `${path} › ${name}` : name);
      }
    };
    walk("", 0, "");
    return {
      categoryOptions: out,
      categoryFilters: [
        { id: "root", label: lang === "ar" ? "الرئيسية" : "Groups", icon: <Layers /> },
        {
          id: "child",
          label: lang === "ar" ? "التصنيفات الفرعية" : "Sub-categories",
          icon: <Tag />,
        },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.categories, lang]);

  function openQuickAdd(kind: CatalogQuickAddKind) {
    setQuickAddKind(kind);
  }

  /** يضيف الصف الجديد إلى بيانات النموذج المرجعية ويختاره مباشرة. */
  function handleQuickAddCreated(kind: CatalogQuickAddKind, row: Record<string, any>) {
    const metaKeyByKind: Record<CatalogQuickAddKind, keyof typeof meta> = {
      category: "categories",
      brand: "brands",
      unit: "units",
      origin: "origins",
      quality: "qualities",
      packagingType: "packagingTypes",
    };
    const metaKey = metaKeyByKind[kind];
    dialogQc.setQueryData(productKeys.meta(), (current: typeof meta | undefined) => {
      const next = { ...(current ?? meta) };
      const rows = [
        ...((next[metaKey] as { id?: string }[]) ?? []).filter((r) => r?.id !== row.id),
        row,
      ] as any[];
      rows.sort((a: any, b: any) => {
        if (kind === "quality" || kind === "packagingType") {
          return (a.sort_order ?? 0) - (b.sort_order ?? 0);
        }
        return String(a.name_ar || a.name).localeCompare(String(b.name_ar || b.name), "ar");
      });
      (next as any)[metaKey] = rows;
      return next;
    });
    const fieldByKind: Record<CatalogQuickAddKind, keyof typeof form> = {
      category: "category_id",
      brand: "brand_id",
      unit: "unit_id",
      origin: "origin_id",
      quality: "quality_grade_id",
      packagingType: "package_type_id",
    };
    setForm((current) => ({ ...current, [fieldByKind[kind]]: row.id }));
  }

  function movePastGroup(from: HTMLElement, groupName: string, direction: "next" | "previous") {
    const scope = navigationScope(from);
    if (!scope) return;
    const fields = formFields(scope);
    const startIndex = fields.indexOf(from);
    if (startIndex === -1) return;
    const step = direction === "next" ? 1 : -1;
    for (let i = startIndex + step; i >= 0 && i < fields.length; i += step) {
      const field = fields[i];
      if (field.getAttribute("data-nav-group") !== groupName) {
        field.focus();
        if (field instanceof HTMLInputElement && field.type !== "checkbox") {
          field.select();
        }
        return;
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(event) => {
        // أغلق فقط عند النقر على الخلفية نفسها، لا عند نقرات النوافذ الفرعية.
        if (event.target !== event.currentTarget) return;
        if (!saving) onClose();
      }}
    >
      <div
        className="flex max-h-[94dvh] w-full max-w-2xl flex-col lg:max-w-3xl overflow-hidden rounded-t-3xl border border-border/70 bg-background shadow-2xl sm:max-h-[90dvh] sm:rounded-3xl"
        onClick={(event) => event.stopPropagation()}
        dir={lang === "ar" ? "rtl" : "ltr"}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-border/60 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
              <Package className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">
                {initial ? t("products.edit_product") : t("products.new_product")}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {lang === "ar"
                  ? "الأساسيات أولاً، والتفاصيل الإضافية عند الحاجة"
                  : "Essentials first, optional details when needed"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t("common.cancel")}
            className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <form
          ref={formScopeRef}
          data-form-nav-scope=""
          id="product-form"
          onSubmit={submit}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !saving) {
              event.preventDefault();
              formScopeRef.current?.requestSubmit();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                <span className="flex items-center gap-2">
                  <Package className="size-3.5 text-primary" />
                  {lang === "ar" ? "البيانات الأساسية" : "Product details"}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    data-form-nav=""
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
                    className="size-3.5 rounded accent-primary"
                  />
                  <span>{lang === "ar" ? "مفعّل" : "Active"}</span>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium">
                  {t("products.name_ar")} <b className="text-rose-500">*</b>
                </span>
                <VortexTextInput
                  ref={nameInputRef}
                  data-form-nav=""
                  required
                  autoFocus
                  dir="rtl"
                  clearable
                  value={form.name_ar}
                  onChange={(event) => setForm({ ...form, name_ar: event.target.value })}
                  placeholder={lang === "ar" ? "مثال: زيت نباتي 1.5 لتر" : "Arabic product name"}
                  className="h-11 rounded-xl text-sm font-medium"
                />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">
                    {lang === "ar" ? "سعر البيع" : "Sale price"} <b className="text-rose-500">*</b>
                  </span>
                  <VortexCurrencyInput
                    data-form-nav=""
                    value={form.sale_price === "" ? null : Number(form.sale_price)}
                    onValueChange={(value) =>
                      setForm({ ...form, sale_price: value == null ? "" : String(value) })
                    }
                    min={0}
                    currencySymbol={getCompanyCurrencySymbol()}
                    placeholder="0.00"
                    className="h-10 rounded-xl text-sm"
                  />
                </label>
                {canViewCost && showForm("cost") && (
                  <label className="block space-y-1">
                    <span className="text-xs font-medium">
                      {lang === "ar" ? "سعر التكلفة أو الشراء" : "Cost / purchase price"}
                    </span>
                    <VortexCurrencyInput
                      data-form-nav=""
                      value={form.cost_price === "" ? null : Number(form.cost_price)}
                      onValueChange={(value) => {
                        costTouchedRef.current = true;
                        setForm({ ...form, cost_price: value == null ? "" : String(value) });
                      }}
                      min={0}
                      disabled={costLockedByStock}
                      currencySymbol={getCompanyCurrencySymbol()}
                      placeholder="0.00"
                      className="h-10 rounded-xl text-sm"
                    />
                    {costLockedByStock && (
                      <span className="block text-[11px] leading-snug text-muted-foreground">
                        {lang === "ar"
                          ? "متوسط التكلفة من المشتريات. يُعدَّل يدوياً فقط عندما يكون الرصيد صفراً."
                          : "Average cost from purchases. Editable only when stock is zero."}
                      </span>
                    )}
                  </label>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {showForm("category") && (
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {lang === "ar" ? "المجموعات والتصنيف" : "Groups & category"}
                    </label>
                    <div className="flex gap-2">
                      <FormCombobox
                        title={lang === "ar" ? "المجموعات والتصنيف" : "Groups & category"}
                        value={form.category_id}
                        onChange={(value) => setForm({ ...form, category_id: value })}
                        placeholder={lang === "ar" ? "اختر المجموعة أو التصنيف" : "Select category"}
                        clearLabel={lang === "ar" ? "بدون تصنيف" : "No category"}
                        clearable
                        icon={<Tag className="size-4" />}
                        lang={lang}
                        subtitle={
                          lang === "ar"
                            ? "المجموعات الرئيسية وما تحتها من تصنيفات"
                            : "Groups and their categories"
                        }
                        options={categoryOptions}
                        filters={categoryFilters}
                        onAddNew={
                          canManageReferenceData ? () => openQuickAdd("category") : undefined
                        }
                        addNewLabel={lang === "ar" ? "إضافة مجموعة أو تصنيف" : "Add category"}
                        className="flex-1"
                      />
                      <IconButton
                        type="button"
                        size="md"
                        round
                        variant="outline"
                        tooltip
                        ariaLabel={lang === "ar" ? "إضافة تصنيف" : "Add category"}
                        onClick={() => openQuickAdd("category")}
                        icon={<Plus className="size-4" />}
                      />
                    </div>
                  </div>
                )}
                {config.enableUnits && showForm("unit") && (
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {lang === "ar" ? "وحدة القياس" : "Unit"}
                    </label>
                    <div className="flex gap-2">
                      <FormCombobox
                        title={lang === "ar" ? "وحدة القياس" : "Unit"}
                        value={form.unit_id}
                        onChange={(value) => setForm({ ...form, unit_id: value })}
                        placeholder={lang === "ar" ? "اختر الوحدة" : "Select unit"}
                        clearLabel={lang === "ar" ? "بدون وحدة" : "No unit"}
                        clearable
                        icon={<Scale className="size-4" />}
                        lang={lang}
                        subtitle={
                          lang === "ar"
                            ? "وحدة الأساس: يُحفظ بها المخزون والتكلفة"
                            : "Base unit: stock and cost are kept in it"
                        }
                        options={meta.units
                          .map((item) => {
                            const dim = unitDimensionMeta(item.dimension_code);
                            return {
                              id: item.id,
                              label: labelOf(item.name, item.name_ar),
                              sublabel:
                                lang === "ar"
                                  ? `${dim.labelAr}${item.short_name && item.short_name !== item.name_ar ? ` · ${item.short_name}` : ""}`
                                  : dim.labelEn,
                              icon: dim.icon(),
                              tone: dim.tone,
                              filterId: dim.code,
                              group: lang === "ar" ? dim.labelAr : dim.labelEn,
                              keywords: `${item.short_name ?? ""} ${unitDimensionLabel(item.dimension_code)}`,
                            };
                          })
                          .sort((a, b) => {
                            const order = [
                              "COUNT",
                              "MASS",
                              "VOLUME",
                              "LENGTH",
                              "AREA",
                              "TIME",
                              "PACKAGING",
                              "CUSTOM",
                            ];
                            return order.indexOf(a.filterId) - order.indexOf(b.filterId);
                          })}
                        filters={unitDimensionFilters(lang === "ar")}
                        onAddNew={canManageReferenceData ? () => openQuickAdd("unit") : undefined}
                        addNewLabel={lang === "ar" ? "إضافة وحدة قياس جديدة" : "Create a unit"}
                        className="flex-1"
                      />
                      <IconButton
                        type="button"
                        size="md"
                        round
                        variant="outline"
                        tooltip
                        ariaLabel={lang === "ar" ? "إضافة وحدة" : "Add unit"}
                        onClick={() => openQuickAdd("unit")}
                        icon={<Plus className="size-4" />}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <section className="space-y-2.5 border-t border-border/50 pt-3">
              <h3 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <SlidersHorizontal className="size-3.5 text-primary" />
                {lang === "ar" ? "طبيعة المنتج ودوره" : "Product type & role"}
              </h3>
              <div
                role="radiogroup"
                aria-label={lang === "ar" ? "طبيعة المنتج ودوره" : "Product type & role"}
                className="grid grid-cols-3 gap-2"
              >
                {[
                  {
                    key: "stock",
                    title: lang === "ar" ? "سلعة مخزنية" : "Stocked good",
                    icon: <Package className="size-4" />,
                    selected:
                      policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED",
                    apply: () => {
                      setPolicy((current) => ({
                        ...current,
                        item_nature: "GOOD",
                        inventory_policy: "TRACKED",
                        costing_method: "MOVING_AVERAGE",
                        is_sellable: true,
                        is_purchasable: true,
                      }));
                      // يتبع الدور الطبيعة ما دام على قيمته التلقائية.
                      setForm((f) =>
                        ["", "FINISHED_GOOD", "SERVICE", "NON_STOCK_ITEM"].includes(f.item_class)
                          ? { ...f, item_class: "FINISHED_GOOD" }
                          : f,
                      );
                    },
                  },
                  {
                    key: "service",
                    title: lang === "ar" ? "خدمة" : "Service",
                    icon: <Sparkles className="size-4" />,
                    selected: policy.item_nature === "SERVICE",
                    apply: () => {
                      setPolicy((current) => ({
                        ...current,
                        item_nature: "SERVICE",
                        inventory_policy: "UNTRACKED",
                        tracking: "NONE",
                        costing_method: "NONE",
                        is_sellable: true,
                        is_purchasable: false,
                      }));
                      // يتبع الدور الطبيعة ما دام على قيمته التلقائية.
                      setForm((f) =>
                        ["", "FINISHED_GOOD", "SERVICE", "NON_STOCK_ITEM"].includes(f.item_class)
                          ? { ...f, item_class: "SERVICE" }
                          : f,
                      );
                    },
                  },
                  {
                    key: "nonstock",
                    title: lang === "ar" ? "غير مخزني" : "Non-stocked",
                    icon: <Boxes className="size-4" />,
                    selected:
                      policy.item_nature === "GOOD" && policy.inventory_policy === "UNTRACKED",
                    apply: () => {
                      setPolicy((current) => ({
                        ...current,
                        item_nature: "GOOD",
                        inventory_policy: "UNTRACKED",
                        tracking: "NONE",
                        costing_method: "NONE",
                        is_sellable: true,
                        is_purchasable: true,
                      }));
                      // يتبع الدور الطبيعة ما دام على قيمته التلقائية.
                      setForm((f) =>
                        ["", "FINISHED_GOOD", "SERVICE", "NON_STOCK_ITEM"].includes(f.item_class)
                          ? { ...f, item_class: "NON_STOCK_ITEM" }
                          : f,
                      );
                    },
                  },
                ].map((choice) => (
                  <button
                    key={choice.key}
                    type="button"
                    role="radio"
                    aria-checked={choice.selected}
                    data-form-nav=""
                    data-nav-group="nature"
                    onClick={choice.apply}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        choice.apply();
                        const target = event.currentTarget;
                        requestAnimationFrame(() => movePastGroup(target, "nature", "next"));
                      } else if (event.key === "ArrowDown") {
                        event.preventDefault();
                        movePastGroup(event.currentTarget, "nature", "next");
                      } else if (event.key === "ArrowUp") {
                        event.preventDefault();
                        movePastGroup(event.currentTarget, "nature", "previous");
                      }
                    }}
                    className={cn(
                      "flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-1.5 text-center text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                      choice.selected
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:bg-muted/50",
                    )}
                  >
                    {choice.icon}
                    <span>{choice.title}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {showForm("role") && (
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {lang === "ar" ? "دور المنتج" : "Product role"}
                    </label>
                    <FormCombobox
                      title={lang === "ar" ? "دور المنتج" : "Product role"}
                      value={form.item_class}
                      onChange={(value) => setForm({ ...form, item_class: value })}
                      placeholder={lang === "ar" ? "تلقائي حسب طبيعة المنتج" : "Automatic"}
                      clearLabel={lang === "ar" ? "تلقائي" : "Automatic"}
                      clearable
                      icon={<Boxes className="size-4" />}
                      lang={lang}
                      subtitle={
                        lang === "ar"
                          ? "يحدد أين يظهر الصنف في التصنيع والتقارير"
                          : "Where the item appears in production and reports"
                      }
                      options={(Object.keys(ITEM_ROLE_STYLES) as ItemClass[]).map((role) => ({
                        id: role,
                        label:
                          lang === "ar"
                            ? ITEM_ROLE_STYLES[role].labelAr
                            : ITEM_ROLE_STYLES[role].labelEn,
                        sublabel:
                          lang === "ar" ? ITEM_ROLE_HINTS[role].ar : ITEM_ROLE_HINTS[role].en,
                        icon: ITEM_ROLE_HINTS[role].icon,
                        tone: ITEM_ROLE_HINTS[role].tone,
                        keywords: ITEM_ROLE_STYLES[role].labelEn,
                      }))}
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    {lang === "ar" ? "متاح للتداول" : "Availability"}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { key: "is_sellable" as const, label: lang === "ar" ? "للبيع" : "For sale" },
                      {
                        key: "is_purchasable" as const,
                        label: lang === "ar" ? "للشراء" : "For purchase",
                      },
                    ].map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={policy[item.key]}
                        data-form-nav=""
                        onClick={() =>
                          setPolicy((current) => ({ ...current, [item.key]: !current[item.key] }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === "ArrowDown") {
                            event.preventDefault();
                            moveFieldFocus(
                              event.currentTarget,
                              event.shiftKey ? "previous" : "next",
                            );
                          } else if (event.key === "ArrowUp") {
                            event.preventDefault();
                            moveFieldFocus(event.currentTarget, "previous");
                          }
                        }}
                        className={cn(
                          "flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                          policy[item.key]
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : "border-border text-muted-foreground",
                        )}
                      >
                        {policy[item.key] && <Check className="size-3.5" />}
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section>
              <button
                type="button"
                aria-expanded={showAdditional}
                data-form-nav=""
                onClick={() => setShowAdditional((shown) => !shown)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const trigger = event.currentTarget;
                    if (!showAdditional) {
                      setShowAdditional(true);
                      requestAnimationFrame(() => moveFieldFocus(trigger, "next"));
                    } else {
                      moveFieldFocus(trigger, event.shiftKey ? "previous" : "next");
                    }
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    moveFieldFocus(event.currentTarget, "next");
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    moveFieldFocus(event.currentTarget, "previous");
                  }
                }}
                className="flex w-full items-center justify-between rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <span className="flex items-center gap-2">
                  <Plus className="size-3.5 text-primary" />
                  {lang === "ar" ? "معلومات إضافية" : "Additional information"}
                </span>
                <span className="text-primary">
                  {showAdditional
                    ? lang === "ar"
                      ? "إخفاء −"
                      : "Hide −"
                    : lang === "ar"
                      ? "إظهار +"
                      : "Show +"}
                </span>
              </button>
              {showAdditional && (
                <div className="mt-3 space-y-3">
                  {(showForm("sku") || (isModuleEnabled("barcode") && showForm("barcode"))) && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {showForm("sku") && (
                        <label className="block space-y-1">
                          <span className="text-xs font-medium">
                            {lang === "ar" ? "رمز الصنف (SKU)" : "SKU"}
                          </span>
                          <VortexTextInput
                            data-form-nav=""
                            dir="ltr"
                            clearable
                            value={form.sku}
                            onChange={(event) => setForm({ ...form, sku: event.target.value })}
                            placeholder="PRD-001"
                            className="h-10 rounded-xl font-mono text-sm"
                          />
                        </label>
                      )}
                      {isModuleEnabled("barcode") && showForm("barcode") && (
                        <div>
                          <label className="mb-1 block text-xs font-medium">
                            {lang === "ar" ? "الباركود الافتراضي" : "Default barcode"}
                          </label>
                          <div className="flex gap-2">
                            <VortexTextInput
                              data-form-nav=""
                              dir="ltr"
                              clearable
                              value={form.barcode}
                              onChange={(event) =>
                                setForm({ ...form, barcode: event.target.value })
                              }
                              placeholder="628100..."
                              className="h-10 flex-1 rounded-xl font-mono text-sm"
                            />
                            <IconButton
                              type="button"
                              size="md"
                              round
                              variant="outline"
                              tooltip
                              ariaLabel={lang === "ar" ? "مسح الباركود" : "Scan barcode"}
                              icon={<ScanBarcode className="size-4" />}
                              onClick={() => setScannerOpen(true)}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {showForm("nameEn") && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">
                        {lang === "ar" ? "اسم المنتج بالإنجليزية" : "English product name"}
                      </span>
                      <VortexTextInput
                        data-form-nav=""
                        dir="ltr"
                        clearable
                        value={form.name}
                        onChange={(event) => setForm({ ...form, name: event.target.value })}
                        placeholder="English product name"
                        className="h-10 rounded-xl text-sm"
                      />
                    </label>
                  )}
                  {config.enableUnits && canManageUoms && productUomSchemaReady && (
                    <div>
                      <label className="mb-1 block text-xs font-medium">
                        {lang === "ar"
                          ? "وحدات البيع والشراء الإضافية"
                          : "Additional sales and purchase units"}
                      </label>
                      {productUomSettingsQuery.isLoading && initial ? (
                        <p className="text-xs text-muted-foreground">
                          {lang === "ar" ? "جارٍ تحميل الوحدات..." : "Loading units..."}
                        </p>
                      ) : (
                        <ProductUomSettingsEditor
                          lang={lang}
                          units={meta.units}
                          baseUnitId={form.unit_id}
                          rows={alternateUoms}
                          onRowsChange={setAlternateUoms}
                          salesUnitId={salesUomId}
                          onSalesUnitChange={setSalesUomId}
                          purchaseUnitId={purchaseUomId}
                          onPurchaseUnitChange={setPurchaseUomId}
                          canSell={policy.is_sellable}
                          canPurchase={policy.is_purchasable}
                          disabled={saving || productUomSchemaQuery.isLoading}
                          baseSalePrice={form.sale_price === "" ? null : Number(form.sale_price)}
                          baseCostPrice={
                            canViewCost && form.cost_price !== "" ? Number(form.cost_price) : null
                          }
                          // ميزة «أساس السعر»: سعر الوحدة الإضافية ÷ معاملها = سعر
                          // وحدة الأساس، فيُكتب في سعر البيع أو التكلفة مباشرة.
                          onBasePriceChange={(kind, value) => {
                            if (kind === "purchase") {
                              if (costLockedByStock) return;
                              costTouchedRef.current = true;
                            }
                            setForm((current) =>
                              kind === "sale"
                                ? { ...current, sale_price: value == null ? "" : String(value) }
                                : { ...current, cost_price: value == null ? "" : String(value) },
                            );
                          }}
                          onCreateUnit={
                            canManageReferenceData ? () => openQuickAdd("unit") : undefined
                          }
                        />
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {config.enableBrands && showForm("brand") && (
                      <div>
                        <label className="mb-1 block text-xs font-medium">
                          {lang === "ar" ? "العلامة التجارية" : "Brand"}
                        </label>
                        <div className="flex gap-2">
                          <FormCombobox
                            title={lang === "ar" ? "العلامة التجارية" : "Brand"}
                            value={form.brand_id}
                            onChange={(value) => setForm({ ...form, brand_id: value })}
                            placeholder={lang === "ar" ? "اختر العلامة" : "Select brand"}
                            clearLabel={lang === "ar" ? "بدون علامة" : "No brand"}
                            clearable
                            icon={<Bookmark className="size-4" />}
                            lang={lang}
                            options={meta.brands.map((item) => ({
                              id: item.id,
                              label: labelOf(item.name, item.name_ar),
                            }))}
                            className="flex-1"
                          />
                          <IconButton
                            type="button"
                            size="md"
                            round
                            variant="outline"
                            tooltip
                            ariaLabel={lang === "ar" ? "إضافة علامة" : "Add brand"}
                            onClick={() => openQuickAdd("brand")}
                            icon={<Plus className="size-4" />}
                          />
                        </div>
                      </div>
                    )}
                    {config.enableOrigins && (
                      <div>
                        <label className="mb-1 block text-xs font-medium">
                          {lang === "ar" ? "بلد المنشأ" : "Country of origin"}
                        </label>
                        <div className="flex gap-2">
                          <FormCombobox
                            title={lang === "ar" ? "بلد المنشأ" : "Country of origin"}
                            value={form.origin_id}
                            onChange={(value) => setForm({ ...form, origin_id: value })}
                            placeholder={lang === "ar" ? "اختر بلد المنشأ" : "Select origin"}
                            clearLabel={lang === "ar" ? "بدون تحديد" : "Not specified"}
                            clearable
                            icon={<Globe2 className="size-4" />}
                            lang={lang}
                            options={meta.origins.map((item) => ({
                              id: item.id,
                              label: lang === "ar" ? item.name_ar : item.name,
                            }))}
                            className="flex-1"
                          />
                          <IconButton
                            type="button"
                            size="md"
                            round
                            variant="outline"
                            tooltip
                            ariaLabel={lang === "ar" ? "إضافة بلد" : "Add origin"}
                            onClick={() => openQuickAdd("origin")}
                            icon={<Plus className="size-4" />}
                          />
                        </div>
                      </div>
                    )}
                    {showForm("packageWeight") &&
                      policy.item_nature === "GOOD" &&
                      policy.inventory_policy === "TRACKED" && (
                        <>
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              {lang === "ar" ? "نوع العبوة" : "Packaging type"}
                            </label>
                            <div className="flex gap-2">
                              <FormCombobox
                                title={lang === "ar" ? "نوع العبوة" : "Packaging type"}
                                value={form.package_type_id}
                                onChange={(value) => setForm({ ...form, package_type_id: value })}
                                placeholder={lang === "ar" ? "بدون تحديد" : "Not specified"}
                                clearLabel={lang === "ar" ? "بدون تحديد" : "Not specified"}
                                clearable
                                icon={<Package className="size-4" />}
                                lang={lang}
                                options={meta.packagingTypes.map((item) => ({
                                  id: item.id,
                                  label:
                                    lang === "ar"
                                      ? item.name_ar || item.name_en || item.code
                                      : item.name_en || item.name_ar || item.code,
                                }))}
                                className="flex-1"
                              />
                              {canManageReferenceData && (
                                <IconButton
                                  type="button"
                                  size="md"
                                  round
                                  variant="outline"
                                  tooltip
                                  ariaLabel={
                                    lang === "ar" ? "إضافة نوع عبوة" : "Add packaging type"
                                  }
                                  onClick={() => openQuickAdd("packagingType")}
                                  icon={<Plus className="size-4" />}
                                />
                              )}
                            </div>
                          </div>
                          <label className="block space-y-1">
                            <span className="text-xs font-medium">
                              {lang === "ar"
                                ? "الوزن الصافي للعبوة (كجم)"
                                : "Net package weight (kg)"}
                            </span>
                            <NumberInput
                              data-form-nav=""
                              value={
                                form.package_weight_kg === ""
                                  ? null
                                  : Number(form.package_weight_kg)
                              }
                              onValueChange={(value) =>
                                setForm({
                                  ...form,
                                  package_weight_kg: value == null ? "" : String(value),
                                })
                              }
                              min={0}
                              decimal
                              placeholder={lang === "ar" ? "مثال: 25" : "e.g. 25"}
                              className="h-10 rounded-xl"
                            />
                          </label>
                        </>
                      )}
                    {showForm("shelf") && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">
                          {lang === "ar" ? "موقع الرف" : "Shelf location"}
                        </span>
                        <VortexTextInput
                          data-form-nav=""
                          value={form.shelf_location}
                          onChange={(event) =>
                            setForm({ ...form, shelf_location: event.target.value })
                          }
                          placeholder={lang === "ar" ? "رف A-12، ممر 3" : "Shelf A-12"}
                          className="h-10 rounded-xl text-sm"
                        />
                      </label>
                    )}
                    {config.enableQualityGrades && (
                      <div>
                        <label className="mb-1 block text-xs font-medium">
                          {lang === "ar" ? "درجة الجودة" : "Quality grade"}
                        </label>
                        <div className="flex gap-2">
                          <FormCombobox
                            title={lang === "ar" ? "درجة الجودة" : "Quality grade"}
                            value={form.quality_grade_id}
                            onChange={(value) => setForm({ ...form, quality_grade_id: value })}
                            placeholder={lang === "ar" ? "اختر درجة الجودة" : "Select grade"}
                            clearLabel={lang === "ar" ? "بدون درجة" : "No grade"}
                            clearable
                            icon={<Award className="size-4" />}
                            lang={lang}
                            options={meta.qualities.map((item) => ({
                              id: item.id,
                              label: lang === "ar" ? item.name_ar : item.name,
                            }))}
                            className="flex-1"
                          />
                          <IconButton
                            type="button"
                            size="md"
                            round
                            variant="outline"
                            tooltip
                            ariaLabel={lang === "ar" ? "إضافة درجة جودة" : "Add grade"}
                            onClick={() => openQuickAdd("quality")}
                            icon={<Plus className="size-4" />}
                          />
                        </div>
                      </div>
                    )}
                    {showForm("tax") && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">
                          {lang === "ar" ? "نسبة الضريبة" : "Tax rate"}
                        </span>
                        <NumberInput
                          data-form-nav=""
                          value={form.tax_rate === "" ? null : Number(form.tax_rate)}
                          onValueChange={(value) =>
                            setForm({ ...form, tax_rate: value == null ? "" : String(value) })
                          }
                          min={0}
                          max={100}
                          suffix="%"
                          placeholder="0"
                          className="h-10 rounded-xl"
                        />
                      </label>
                    )}
                    {policy.item_nature === "GOOD" &&
                      policy.inventory_policy === "TRACKED" &&
                      showForm("minStock") && (
                        <label className="block space-y-1">
                          <span className="text-xs font-medium">
                            {lang === "ar" ? "حد التنبيه الأدنى للمخزون" : "Minimum stock alert"}
                          </span>
                          <NumberInput
                            data-form-nav=""
                            value={form.min_stock === "" ? null : Number(form.min_stock)}
                            onValueChange={(value) =>
                              setForm({ ...form, min_stock: value == null ? "" : String(value) })
                            }
                            min={0}
                            decimal={false}
                            placeholder="0"
                            className="h-10 rounded-xl"
                          />
                        </label>
                      )}
                  </div>
                  {policy.item_nature === "GOOD" && policy.inventory_policy === "TRACKED" && (
                    <div className="flex items-center justify-between rounded-xl border border-border/70 px-3 py-2.5">
                      <span className="text-xs font-medium">
                        {lang === "ar" ? "تتبع الدفعات والصلاحية" : "Batch & expiry tracking"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={policy.tracking === "BATCH"}
                        data-form-nav=""
                        onClick={() =>
                          setPolicy((current) => ({
                            ...current,
                            tracking: current.tracking === "BATCH" ? "NONE" : "BATCH",
                          }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === "ArrowDown") {
                            event.preventDefault();
                            moveFieldFocus(
                              event.currentTarget,
                              event.shiftKey ? "previous" : "next",
                            );
                          } else if (event.key === "ArrowUp") {
                            event.preventDefault();
                            moveFieldFocus(event.currentTarget, "previous");
                          }
                        }}
                        className={cn(
                          "relative inline-flex h-6 w-11 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                          policy.tracking === "BATCH" ? "bg-primary" : "bg-muted",
                        )}
                      >
                        <span
                          className={cn(
                            "size-5 rounded-full bg-white shadow transition-transform",
                            policy.tracking === "BATCH"
                              ? "ltr:translate-x-5 rtl:-translate-x-5"
                              : "translate-x-0",
                          )}
                        />
                      </button>
                    </div>
                  )}
                  {policy.tracking === "BATCH" && (
                    <div>
                      <label className="mb-1 block text-xs font-medium">
                        {lang === "ar" ? "طريقة صرف الدفعات" : "Batch dispatch strategy"}
                      </label>
                      <FormCombobox
                        title={lang === "ar" ? "طريقة صرف الدفعات" : "Batch dispatch strategy"}
                        value={batchDispatchStrategy}
                        onChange={(value) =>
                          setBatchDispatchStrategy(value as "INHERIT" | "FEFO" | "FIFO" | "MANUAL")
                        }
                        placeholder={lang === "ar" ? "حسب إعدادات النظام" : "System default"}
                        clearable={false}
                        lang={lang}
                        options={[
                          {
                            id: "INHERIT",
                            label: lang === "ar" ? "افتراضي النظام" : "System default",
                          },
                          { id: "FEFO", label: "FEFO" },
                          { id: "FIFO", label: "FIFO" },
                          { id: "MANUAL", label: lang === "ar" ? "اختيار يدوي" : "Manual" },
                        ]}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
          <footer className="flex shrink-0 gap-2 border-t border-border/60 px-4 py-3 sm:px-5">
            <button
              type="submit"
              data-form-nav=""
              disabled={
                saving ||
                (canManageUoms &&
                  productUomSchemaReady &&
                  !!initial &&
                  (productUomSettingsQuery.isLoading || productUomSettingsQuery.isError))
              }
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveFieldFocus(event.currentTarget, "previous");
                }
              }}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-foreground text-xs font-bold text-background transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 sm:text-sm"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <Check className="size-4 text-primary" />
              )}
              <span>
                {saving ? (lang === "ar" ? "جارٍ الحفظ..." : "Saving...") : t("common.save")}
              </span>
            </button>
            <button
              type="button"
              data-form-nav=""
              onClick={onClose}
              disabled={saving}
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveFieldFocus(event.currentTarget, "previous");
                }
              }}
              className="flex h-11 items-center gap-1.5 rounded-xl bg-muted px-4 text-xs font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <X className="size-3.5" />
              <span>{t("common.cancel")}</span>
            </button>
          </footer>
        </form>
      </div>
      {scannerOpen && (
        <BarcodeScanner
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onDetected={(detected) => {
            setForm((current) => ({ ...current, barcode: detected }));
            setScannerOpen(false);
            toast.success(lang === "ar" ? "تم مسح الباركود بنجاح" : "Barcode scanned");
          }}
        />
      )}
      {/* وحدة القياس: النموذج الموحّد (تفعيل من كتالوج النظام أو بناء على مرجع) ويختارها مباشرة. */}
      <UnitFormDialog
        open={quickAddKind === "unit"}
        pickMode
        initialMode="catalog"
        onClose={() => setQuickAddKind(null)}
        onSaved={(unit) => handleQuickAddCreated("unit", unit as Record<string, any>)}
      />
      <CatalogQuickAddDialog
        kind={quickAddKind === "unit" ? null : quickAddKind}
        onClose={() => setQuickAddKind(null)}
        context={{
          units: meta.units,
          origins: meta.origins,
          qualities: meta.qualities,
          packagingTypes: meta.packagingTypes,
        }}
        onCreated={handleQuickAddCreated}
      />
    </div>
  );
}

function SectionHeading({
  icon,
  title,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="flex items-center justify-between gap-3 border-b border-border/60 pb-3">
      <span className="flex min-w-0 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
          {icon}
        </span>
        <span className="truncate text-sm font-bold text-foreground">{title}</span>
      </span>
      {action}
    </header>
  );
}

function SettingsChoice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="text-xs font-semibold text-foreground">{label}</legend>
      <div
        role="radiogroup"
        aria-label={label}
        className={cn("grid gap-2", options.length === 2 ? "grid-cols-2" : "grid-cols-3")}
      >
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={option.disabled || undefined}
              disabled={option.disabled}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-center text-[11px] font-semibold leading-tight transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 active:scale-[0.99] sm:gap-2 sm:px-3 sm:text-xs",
                selected
                  ? "border-primary/50 bg-primary/10 text-primary shadow-xs"
                  : option.disabled
                    ? "cursor-not-allowed border-border/40 bg-muted/30 text-muted-foreground/60"
                    : "border-border/70 bg-background/70 text-muted-foreground hover:border-primary/30 hover:bg-muted/50 hover:text-foreground",
              )}
            >
              <span className="min-w-0">{option.label}</span>
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-full border",
                  selected ? "border-primary bg-primary" : "border-border bg-background",
                )}
              >
                {selected && <Check className="size-2.5 text-primary-foreground" />}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function SettingsToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  /** نص توضيحي تحت العنوان. اختياري — يخفيه ركن التبديل إن لم يُمرَّر. */
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-border/70 bg-surface p-2.5 text-xs sm:p-3 sm:text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 shrink-0 accent-[var(--primary)]"
      />
      <span className="min-w-0 leading-tight">
        <span>{label}</span>
        {description && (
          <span className="mt-0.5 block text-[11px] text-muted-foreground">{description}</span>
        )}
      </span>
    </label>
  );
}

/* Vehicle compatibility was intentionally removed from the product form.
  const [activeMakeId, setActiveMakeId] = useState<string>("all");
  const [search, setSearch] = useState<string>("");

  // Map of makeId -> stats
  const makeStats = useMemo(() => {
    const stats: Record<string, { total: number; selected: number }> = {};
    for (const m of models) {
      if (!stats[m.make_id]) stats[m.make_id] = { total: 0, selected: 0 };
      stats[m.make_id].total += 1;
      if (selectedModelIds.includes(m.id)) {
        stats[m.make_id].selected += 1;
      }
    }
    return stats;
  }, [models, selectedModelIds]);

  // Filtered models according to activeMakeId and search
  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (activeMakeId !== "all" && m.make_id !== activeMakeId) return false;
      if (!q) return true;
      const makeObj = makes.find((mk) => mk.id === m.make_id);
      const makeName = (makeObj?.name ?? "").toLowerCase();
      const makeNameAr = (makeObj?.name_ar ?? "").toLowerCase();
      const modelName = (m.name ?? "").toLowerCase();
      const modelNameAr = (m.name_ar ?? "").toLowerCase();
      return (
        makeName.includes(q) ||
        makeNameAr.includes(q) ||
        modelName.includes(q) ||
        modelNameAr.includes(q)
      );
    });
  }, [models, makes, activeMakeId, search]);

  const toggleModel = (id: string) => {
    if (selectedModelIds.includes(id)) {
      onChange(selectedModelIds.filter((x) => x !== id));
    } else {
      onChange([...selectedModelIds, id]);
    }
  };

  const selectAllInActive = () => {
    const idsToAdd = filteredModels.map((m) => m.id).filter((id) => !selectedModelIds.includes(id));
    onChange([...selectedModelIds, ...idsToAdd]);
  };

  const deselectAllInActive = () => {
    const idsToRemove = new Set(filteredModels.map((m) => m.id));
    onChange(selectedModelIds.filter((id) => !idsToRemove.has(id)));
  };

  const clearAll = () => {
    onChange([]);
  };

  const makeLookup = useMemo(() => new Map(makes.map((mk) => [mk.id, mk])), [makes]);
  const modelLookup = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);

  const allInActiveSelected =
    filteredModels.length > 0 && filteredModels.every((m) => selectedModelIds.includes(m.id));

  return (
    <div className="rounded-2xl border border-border/80 bg-surface/80 p-3 shadow-xs">
      { / * Header controls: Search & Quick actions * /}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="relative flex-1 min-w-[160px]">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground rtl:right-3 rtl:left-auto ltr:left-3 ltr:right-auto" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              lang === "ar" ? "ابحث عن ماركة (علامة) أو موديل..." : "Search make or model..."
            }
            className="h-8 w-full rounded-xl border border-border bg-surface px-8 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary transition"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground rtl:left-2.5 rtl:right-auto ltr:right-2.5 ltr:left-auto"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {filteredModels.length > 0 && (
            <button
              type="button"
              onClick={allInActiveSelected ? deselectAllInActive : selectAllInActive}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-surface px-2.5 text-[11px] font-medium text-foreground hover:bg-surface-2 transition active:scale-95"
            >
              {allInActiveSelected ? (
                <span>{lang === "ar" ? "إلغاء تحديد هذه المجموعة" : "Deselect Group"}</span>
              ) : (
                <span>{lang === "ar" ? "تحديد كل المعروض" : "Select All Shown"}</span>
              )}
            </button>
          )}

          {selectedModelIds.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex h-7 items-center rounded-lg border border-destructive/20 bg-destructive/10 px-2 text-[11px] font-semibold text-destructive hover:bg-destructive/20 transition"
            >
              {lang === "ar" ? "مسح الكل" : "Clear"}
            </button>
          )}

          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
            {lang === "ar"
              ? `المحدد: ${selectedModelIds.length}`
              : `Selected: ${selectedModelIds.length}`}
          </span>
        </div>
      </div>

      { / * Makes Horizontal Filter Strip * /}
      <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-1.5 custom-scrollbar">
        <button
          type="button"
          onClick={() => setActiveMakeId("all")}
          className={`shrink-0 rounded-xl px-3 py-1 text-xs font-semibold transition ${
            activeMakeId === "all"
              ? "bg-primary text-primary-foreground shadow-xs shadow-primary/20"
              : "border border-border/80 bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground"
          }`}
        >
          {lang === "ar" ? "كل الماركات (العلامات)" : "All Makes"}
        </button>

        {makes.map((mk) => {
          const stats = makeStats[mk.id];
          const hasSelected = stats && stats.selected > 0;
          const makeLabel = lang === "ar" ? mk.name_ar || mk.name : mk.name;

          return (
            <button
              key={mk.id}
              type="button"
              onClick={() => setActiveMakeId(mk.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-semibold transition ${
                activeMakeId === mk.id
                  ? "bg-primary text-primary-foreground shadow-xs shadow-primary/20"
                  : hasSelected
                    ? "border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20"
                    : "border border-border/80 bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              }`}
            >
              <span>{makeLabel}</span>
              {hasSelected && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    activeMakeId === mk.id
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-primary text-primary-foreground"
                  }`}
                >
                  {stats.selected}
                </span>
              )}
            </button>
          );
        })}
      </div>

      { / * Models Grid * /}
      <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-border/70 bg-background/50 p-2 sm:grid-cols-3 custom-scrollbar">
        {filteredModels.length === 0 ? (
          <div className="col-span-full py-6 text-center text-xs text-muted-foreground">
            {models.length === 0 ? (
              <div className="flex flex-col items-center gap-1">
                <span>
                  {lang === "ar"
                    ? "لا توجد موديلات مضافة في جدول الفهرس بعد"
                    : "No models found in catalog table"}
                </span>
                <span className="text-[11px] text-primary">
                  {lang === "ar"
                    ? "يمكنك إضافة ماركات وموديلات من صفحة الفهرس"
                    : "You can add makes and models in the Catalog page"}
                </span>
              </div>
            ) : (
              <span>
                {lang === "ar"
                  ? "لا توجد نتائج مطابقة لبحثك أو لهذه الماركة"
                  : "No matching models for filter"}
              </span>
            )}
          </div>
        ) : (
          filteredModels.map((m) => {
            const isChecked = selectedModelIds.includes(m.id);
            const mk = makeLookup.get(m.make_id);
            const makeName = lang === "ar" ? mk?.name_ar || mk?.name : mk?.name;
            const modelName = lang === "ar" ? m.name_ar || m.name : m.name;

            return (
              <label
                key={m.id}
                className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs cursor-pointer transition select-none ${
                  isChecked
                    ? "border-primary/50 bg-primary/10 text-foreground font-semibold shadow-2xs"
                    : "border-border/60 bg-surface/70 text-muted-foreground hover:border-border hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleModel(m.id)}
                  className="rounded border-border text-primary focus:ring-primary h-3.5 w-3.5"
                />
                <div className="min-w-0 flex-1 truncate">
                  <span className="text-[10px] text-muted-foreground font-normal">
                    {makeName} —{" "}
                  </span>
                  <span className="truncate">{modelName}</span>
                </div>
              </label>
            );
          })
        )}
      </div>

      { / * Selected Items Summary Tags (if any) * /}
      {selectedModelIds.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-border/60 pt-2 text-[10px]">
          <span className="text-muted-foreground font-medium me-1">
            {lang === "ar" ? "الموديلات المتوافقة:" : "Compatible:"}
          </span>
          {selectedModelIds.slice(0, 8).map((id) => {
            const m = modelLookup.get(id);
            if (!m) return null;
            const mk = makeLookup.get(m.make_id);
            const makeLabel = lang === "ar" ? mk?.name_ar || mk?.name : mk?.name;
            const modelLabel = lang === "ar" ? m.name_ar || m.name : m.name;

            return (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 font-medium text-primary"
              >
                <span>
                  {makeLabel} {modelLabel}
                </span>
                <button type="button" onClick={() => toggleModel(id)} className="hover:opacity-75">
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            );
          })}
          {selectedModelIds.length > 8 && (
            <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-muted-foreground font-semibold">
              +{selectedModelIds.length - 8} {lang === "ar" ? "آخرين" : "more"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
*/
