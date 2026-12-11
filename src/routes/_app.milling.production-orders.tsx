import { useCallback, useMemo, useState } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  Check,
  ClipboardList,
  Copy,
  Factory,
  FileText,
  History,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard, useModules } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { ProductionCostDetailDrawer } from "@/components/production/production-cost-detail-drawer";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { VortexDateBadge, VortexMetricCard } from "@/components/vortex-ui";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { StatusBadge } from "@/components/ui/status-badge";
import { IconButton } from "@/components/ui/icon-button";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import { useRealtimeTable } from "@/lib/realtime";
import {
  loadProductionOrderCostDetail,
  loadProductionOrderHistory,
  type ProductionOrderCostDetail,
  type ProductionOrderSummary,
} from "@/lib/production/production-orders";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import type { UnifiedDocumentData } from "@/lib/templates";
import { cn } from "@/lib/utils";

/**
 * المسار القديم /milling/production-orders أصبح تحويلًا توافقيًا إلى
 * الوحدة المستقلة /production/orders. مكوّن الشاشة يبقى مُصدَّرًا من هنا
 * ويُقدَّم فعليًا عبر _app.production.orders.tsx — بنفس الصلاحيات والوحدة.
 */
export const Route = createFileRoute("/_app/milling/production-orders")({
  head: () => ({ meta: [{ title: "سجل تشغيلات الإنتاج — فورتكس ERP" }] }),
  beforeLoad: () => {
    throw redirect({ to: "/production/orders" });
  },
});

/**
 * badge التاريخ والوقت للتشغيلة: التاريخ وحده هو تاريخ الإنتاج (يوم بلا وقت)،
 * فالوقت يُقرأ من created_at (لحظة الترحيل الفعلي). تمرير التاريخ وحده إلى
 * VortexDateBadge كان ينتج «١٢:٠٠ ص» زائفاً (منتصف ليل اليوم الذي يسبق المنطقة
 * الزمنية) ويخفي الوقت الحقيقي — لذلك يُدمج الاثنان صراحةً هنا.
 */
function orderDateTime(order: ProductionOrderSummary): string {
  const created = order.created_at;
  const day = String(order.production_date ?? "").slice(0, 10);
  if (!created) return order.production_date;
  const parsed = new Date(created);
  if (Number.isNaN(parsed.getTime())) return created;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${day || created.slice(0, 10)}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:00`;
}

type StatusFilterTab = "all" | "posted" | "reversed" | "other";

export function ProductionOrderHistoryPage() {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { lang } = useI18n();
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const canEditOrders = hasRole("owner") || hasRole("manager") || hasRole("accountant");
  const isRtl = lang === "ar";

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusFilterTab>("all");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("production_orders", "table");

  /** التشغيلة المفتوحة في نافذة التفاصيل. */
  const [costOrder, setCostOrder] = useState<ProductionOrderSummary | null>(null);
  /** التشغيلة المفتوحة في سجل التعديلات. */
  const [revisionsOrder, setRevisionsOrder] = useState<ProductionOrderSummary | null>(null);
  /** سند الطباعة/المعاينة — يُبنى عند الطلب. */
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [preparingOrderId, setPreparingOrderId] = useState<string | null>(null);
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);

  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const query = useQuery({
    queryKey: ["company-production-order-history"],
    queryFn: loadProductionOrderHistory,
  });

  // مزامنة فورية Realtime عند أي إضافة أو تعديل في جدول production_orders
  useRealtimeTable<ProductionOrderSummary>({
    table: "production_orders",
    queryKey: ["company-production-order-history"],
    debounceMs: 150,
  });

  const warehousesById = useMemo(
    () =>
      new Map<string, string | null>(
        ((query.data as any)?.warehouses ?? []).map(
          (w: { id: string; name: string; name_ar: string | null }) => [
            w.id,
            isRtl ? w.name_ar || w.name : w.name || w.name_ar,
          ],
        ),
      ),
    [query.data, isRtl],
  );

  const statusLabel = useCallback(
    (status: string) => {
      switch (status) {
        case "POSTED":
          return isRtl ? "مرحّلة" : "Posted";
        case "REVERSED":
          return isRtl ? "معكوسة" : "Reversed";
        case "CANCELLED":
          return isRtl ? "ملغاة" : "Cancelled";
        case "DRAFT":
          return isRtl ? "مسودة" : "Draft";
        default:
          return status;
      }
    },
    [isRtl],
  );

  /**
   * بناء سند تشغيلة للطباعة/المعاينة من بيانات الخادم الرسمية
   * (`production_order_cost_detail`) — نفس الأرقام المعروضة في التفاصيل.
   * الطابعة القديمة كانت `window.print()` فتُخرج واجهة التطبيق كلها.
   */
  const openPrintPreview = useCallback(
    async (order: ProductionOrderSummary) => {
      setPreparingOrderId(order.id);
      try {
        const detail: ProductionOrderCostDetail = await loadProductionOrderCostDetail(order.id);
        /*
         * السند يحتاج أن يفرّق بين المدخلات والمخرجات. كان البند يُوسم برقم الحساب
         * (حساب 1311) بدل نوعه، فيختلط المخزون المصروف بالمنتج التام على الورق.
         * هنا يُوسم كل سطر بما هو: مادة مصروفة / ناتج تام / ناتج جانبي.
         */
        const materials = (detail.materials ?? []).map((raw: any) => ({
          product: raw.product_name ?? raw.product_id ?? "—",
          qty: Number(raw.entered_quantity ?? raw.base_quantity ?? 0),
          unit: raw.entered_uom ?? raw.base_uom ?? "",
          price: Number(raw.unit_cost ?? 0),
          total: Number(raw.total_cost ?? 0),
          note: isRtl ? "مادة مصروفة" : "Material issued",
        }));
        const outputs = (detail.outputs ?? []).map((raw: any) => ({
          product: `${raw.product_name ?? raw.product_id ?? "—"}${
            raw.item_class === "BY_PRODUCT" ? (isRtl ? " (ناتج جانبي)" : " (by-product)") : ""
          }`,
          qty: Number(raw.base_quantity ?? 0),
          unit: raw.base_uom ?? "",
          price: Number(raw.unit_cost ?? 0),
          total: Number(raw.allocated_cost ?? raw.actual_stock_cost ?? 0),
          note: [
            isRtl
              ? raw.item_class === "BY_PRODUCT"
                ? "ناتج جانبي"
                : "منتج تام"
              : raw.item_class === "BY_PRODUCT"
                ? "By-product"
                : "Finished good",
            raw.batch_number ? `${isRtl ? "دفعة" : "Batch"} ${raw.batch_number}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        }));
        setPrintDoc({
          docType: "production_order",
          title: isRtl ? "سند تشغيلة إنتاج" : "Production Run Voucher",
          number: order.order_number,
          date: orderDateTime(order),
          partyLabel: isRtl ? "المستودع:" : "Warehouse:",
          partyName: warehousesById.get(order.warehouse_id) ?? undefined,
          warehouse: warehousesById.get(order.warehouse_id) ?? undefined,
          movementType: isRtl ? "تشغيلة إنتاج" : "Production run",
          status: statusLabel(order.status),
          lines: [
            ...materials,
            ...outputs,
            /* تكاليف التحويل سطر صريح — قالب الطباعة يوسم حقل tax بـ«الضريبة» */
            ...(Number(order.conversion_cost) > 0
              ? [
                  {
                    product: isRtl ? "تكاليف تحويل محمّلة" : "Allocated conversion costs",
                    qty: 1,
                    unit: "",
                    price: Number(order.conversion_cost),
                    total: Number(order.conversion_cost),
                    note: "",
                  },
                ]
              : []),
          ],
          // تكلفة المواد كبند أول، ثم سطر التحويل المحمّل، ثم الإجمالي النهائي
          subtotal: Number(order.material_cost) || 0,
          total: Number(order.total_cost) || 0,
          notes: order.notes ?? undefined,
          options: { showFinancialDetails: true, showMovementInfo: true, showSignatures: true },
        });
      } catch (error) {
        toast.error(translateRpcError(error, isRtl ? "ar" : "en", "تعذر تجهيز سند الطباعة"));
      } finally {
        setPreparingOrderId(null);
      }
    },
    [isRtl, statusLabel, warehousesById],
  );

  const copyOrderNumber = useCallback(
    (num: string, id: string) => {
      void navigator.clipboard.writeText(num);
      setCopiedOrderId(id);
      toast.success(isRtl ? `تم نسخ رقم التشغيلة: ${num}` : `Copied run #: ${num}`);
      setTimeout(() => setCopiedOrderId((cur) => (cur === id ? null : cur)), 2000);
    },
    [isRtl],
  );

  // احتساب الإجماليات الإحصائية للبطاقات العليا
  const metrics = useMemo(() => {
    const orders = query.data?.orders ?? [];
    let totalCost = 0;
    let materialCost = 0;
    let conversionCost = 0;
    let outputCost = 0;
    let postedCount = 0;
    let reversedCount = 0;
    let otherCount = 0;

    for (const o of orders) {
      if (o.status === "POSTED") {
        postedCount++;
        totalCost += Number(o.total_cost) || 0;
        materialCost += Number(o.material_cost) || 0;
        conversionCost += Number(o.conversion_cost) || 0;
        outputCost += Number(o.output_cost) || 0;
      } else if (o.status === "REVERSED") {
        reversedCount++;
      } else {
        otherCount++;
      }
    }

    return {
      totalCount: orders.length,
      postedCount,
      reversedCount,
      otherCount,
      totalCost,
      materialCost,
      conversionCost,
      outputCost,
    };
  }, [query.data?.orders]);

  // شريط التصفية السريعة
  const quickFilterItems: QuickFilterItem[] = useMemo(
    () => [
      {
        id: "all",
        label: isRtl ? "الكل" : "All",
        count: metrics.totalCount,
        tone: "primary",
      },
      {
        id: "posted",
        label: isRtl ? "مرحّلة" : "Posted",
        count: metrics.postedCount,
        tone: "success",
      },
      {
        id: "reversed",
        label: isRtl ? "معكوسة" : "Reversed",
        count: metrics.reversedCount,
        tone: "danger",
      },
      ...(metrics.otherCount > 0
        ? [
            {
              id: "other",
              label: isRtl ? "مسودة / أخرى" : "Draft / Other",
              count: metrics.otherCount,
              tone: "warning" as const,
            },
          ]
        : []),
    ],
    [isRtl, metrics],
  );

  // خيارات الفرز
  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: isRtl ? "الأحدث تاريخاً" : "Newest date" },
      { value: "date_asc", label: isRtl ? "الأقدم تاريخاً" : "Oldest date" },
      { value: "cost_desc", label: isRtl ? "الأعلى تكلفة" : "Highest cost" },
      { value: "cost_asc", label: isRtl ? "الأقل تكلفة" : "Lowest cost" },
      { value: "number_asc", label: isRtl ? "رقم التشغيلة تصاعدي" : "Order # ascending" },
      { value: "number_desc", label: isRtl ? "رقم التشغيلة تنازلي" : "Order # descending" },
    ],
    [isRtl],
  );

  // خيارات الفلاتر في الشريط
  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "date",
        label: isRtl ? "الفترة الزمنية (تاريخ الإنتاج)" : "Date Range",
        type: "date-range",
      },
      {
        key: "status",
        label: isRtl ? "حالة التشغيلة" : "Run Status",
        type: "select",
        options: [
          { value: "posted", label: isRtl ? "مرحّلة" : "Posted" },
          { value: "reversed", label: isRtl ? "معكوسة" : "Reversed" },
          { value: "draft", label: isRtl ? "مسودة" : "Draft" },
          { value: "cancelled", label: isRtl ? "ملغاة" : "Cancelled" },
        ],
      },
    ];

    const centers = ((query.data as any)?.centers ?? []) as {
      id: string;
      name: string;
      name_ar: string | null;
    }[];
    if (centers.length > 0) {
      defs.push({
        key: "cost_center",
        label: isRtl ? "مركز التكلفة" : "Cost Center",
        type: "select",
        options: centers.map((c) => ({
          value: c.id,
          label: (isRtl ? c.name_ar || c.name : c.name || c.name_ar) ?? c.id,
        })),
      });
    }

    const warehouses = ((query.data as any)?.warehouses ?? []) as {
      id: string;
      name: string;
      name_ar: string | null;
    }[];
    /*
     * فلتر المستودع كان يُخفي عندما تكون وحدة المستودعات المتعددة معطّلة، فبقيت
     * الفلترة على مستوى المستودع غير موجودة رغم وجود مستودعات فعلية في الشركة.
     * عرض الفلتر يتبع وجود مستودعات مسجلة، لا تفعيل وحدة إضافية.
     */
    if (warehouses.length > 1) {
      defs.push({
        key: "warehouse",
        label: isRtl ? "المستودع" : "Warehouse",
        type: "select",
        options: [
          { value: "all", label: isRtl ? "جميع المستودعات" : "All Warehouses" },
          ...warehouses.map((w) => ({
            value: w.id,
            label: (isRtl ? w.name_ar || w.name : w.name || w.name_ar) ?? w.id,
          })),
        ],
      });
    }

    return defs;
  }, [isRtl, query.data]);

  // تصفية وترتيب السجلات
  const filteredRows = useMemo(() => {
    const rawOrders = query.data?.orders ?? [];
    const normalizedSearch = search.trim().toLocaleLowerCase("ar");

    const list = rawOrders.filter((order) => {
      // 1. فلتر الشريط السريع (حالة التشغيلة)
      if (statusTab === "posted" && order.status !== "POSTED") return false;
      if (statusTab === "reversed" && order.status !== "REVERSED") return false;
      if (statusTab === "other" && (order.status === "POSTED" || order.status === "REVERSED"))
        return false;

      // 2. فلتر المستودع
      const whFilter = filters.warehouse;
      if (
        whFilter &&
        typeof whFilter === "string" &&
        whFilter !== "all" &&
        order.warehouse_id !== whFilter
      ) {
        return false;
      }

      // 2ب. فلتر مركز التكلفة
      const centerFilter = filters.cost_center;
      if (
        centerFilter &&
        typeof centerFilter === "string" &&
        order.cost_center_id !== centerFilter
      ) {
        return false;
      }

      // 2ج. فلتر حالة محددة من الشريط
      const statusFilter = filters.status;
      if (statusFilter && typeof statusFilter === "string") {
        const wanted = statusFilter.toUpperCase();
        if (String(order.status).toUpperCase() !== wanted) return false;
      }

      // 2د. فلتر الفترة الزمنية (تاريخ الإنتاج)
      const dateFilter = filters.date as unknown as
        { from?: string; to?: string } | string | undefined;
      if (dateFilter) {
        const from = typeof dateFilter === "string" ? dateFilter : dateFilter.from;
        const to = typeof dateFilter === "string" ? undefined : dateFilter.to;
        const day = String(order.production_date ?? "").slice(0, 10);
        if (from && day && day < String(from).slice(0, 10)) return false;
        if (to && day && day > String(to).slice(0, 10)) return false;
      }

      // 3. البحث النصي الفوري
      if (normalizedSearch) {
        const whName = warehousesById.get(order.warehouse_id) ?? "";
        const notes = order.notes ?? "";
        const revReason = order.reversal_reason ?? "";
        const searchable =
          `${order.order_number} ${whName} ${order.production_date} ${notes} ${revReason}`.toLocaleLowerCase(
            "ar",
          );
        if (!searchable.includes(normalizedSearch)) return false;
      }

      return true;
    });

    // الترتيب: نقر رأس العمود في الجدول يسبق الـ preset
    list.sort((a, b) => {
      if (sort) {
        const dir = sort.direction === "asc" ? 1 : -1;
        switch (sort.key) {
          case "order_number":
            return a.order_number.localeCompare(b.order_number) * dir;
          case "production_date":
            return (
              (new Date(a.production_date).getTime() - new Date(b.production_date).getTime()) * dir
            );
          case "status":
            return a.status.localeCompare(b.status) * dir;
          case "material_cost":
            return ((Number(a.material_cost) || 0) - (Number(b.material_cost) || 0)) * dir;
          case "conversion_cost":
            return ((Number(a.conversion_cost) || 0) - (Number(b.conversion_cost) || 0)) * dir;
          case "total_cost":
            return ((Number(a.total_cost) || 0) - (Number(b.total_cost) || 0)) * dir;
          case "output_cost":
            return ((Number(a.output_cost) || 0) - (Number(b.output_cost) || 0)) * dir;
          default:
            break;
        }
      }

      switch (sortKey) {
        case "date_desc":
          return new Date(b.production_date).getTime() - new Date(a.production_date).getTime();
        case "date_asc":
          return new Date(a.production_date).getTime() - new Date(b.production_date).getTime();
        case "cost_desc":
          return (Number(b.total_cost) || 0) - (Number(a.total_cost) || 0);
        case "cost_asc":
          return (Number(a.total_cost) || 0) - (Number(b.total_cost) || 0);
        case "number_asc":
          return a.order_number.localeCompare(b.order_number);
        case "number_desc":
          return b.order_number.localeCompare(a.order_number);
        default:
          return 0;
      }
    });

    return list;
  }, [query.data?.orders, search, statusTab, filters, sort, sortKey, warehousesById]);

  // تعريف أعمدة الجدول الكلاسيكي: دمج رقم التشغيلة والتاريخ والوقت في عمود واحد متناسق
  const tableColumns = useMemo<DataTableColumn<ProductionOrderSummary>[]>(() => {
    const cols: DataTableColumn<ProductionOrderSummary>[] = [
      {
        key: "order_number",
        header: isRtl ? "رقم التشغيلة / التاريخ" : "Run # / Date",
        sortable: true,
        width: "w-[190px]",
        sortValue: (o) => o.order_number,
        cell: (order) => (
          <div className="flex flex-col py-0.5">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-mono text-xs font-bold text-foreground">
                {order.order_number}
              </span>
              {Number(order.revision_count ?? 1) > 1 && (
                <span
                  className="inline-flex items-center rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0 font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400"
                  title={order.last_edit_reason ?? undefined}
                >
                  v{toSystemDigits(String(order.revision_count))}
                </span>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  copyOrderNumber(order.order_number, order.id);
                }}
                className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                aria-label={isRtl ? "نسخ رقم التشغيلة" : "Copy order number"}
              >
                {copiedOrderId === order.id ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            </div>
            <VortexDateBadge date={orderDateTime(order)} variant="formal" size="sm" showTime />
          </div>
        ),
      },
    ];

    if (warehousesById.size > 1) {
      cols.push({
        key: "warehouse",
        header: isRtl ? "المستودع" : "Warehouse",
        sortable: true,
        width: "w-[140px]",
        sortValue: (o) => warehousesById.get(o.warehouse_id) ?? "",
        cell: (order) => (
          <div className="flex items-center gap-1.5 py-0.5">
            <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
            <span className="truncate text-xs text-muted-foreground">
              {warehousesById.get(order.warehouse_id) ?? "—"}
            </span>
          </div>
        ),
      });
    }

    cols.push(
      {
        key: "status",
        header: isRtl ? "الحالة" : "Status",
        sortable: true,
        width: "w-[110px]",
        sortValue: (o) => o.status,
        cell: (order) => (
          <div title={order.reversal_reason ?? undefined}>
            <StatusBadge
              tone={
                order.status === "POSTED"
                  ? "success"
                  : order.status === "REVERSED"
                    ? "danger"
                    : "neutral"
              }
              dot={order.status === "POSTED"}
            >
              {statusLabel(order.status)}
            </StatusBadge>
          </div>
        ),
      },
      {
        key: "material_cost",
        header: isRtl ? "تكلفة المواد" : "Material Cost",
        align: "end",
        sortable: true,
        width: "w-[125px]",
        sortValue: (o) => Number(o.material_cost) || 0,
        cell: (order) => (
          <span className="font-mono text-xs tabular-nums text-foreground/80">
            {toSystemDigits(money(Number(order.material_cost) || 0))}
          </span>
        ),
      },
      {
        key: "conversion_cost",
        header: isRtl ? "تكاليف التحويل" : "Conversion Cost",
        align: "end",
        sortable: true,
        width: "w-[125px]",
        sortValue: (o) => Number(o.conversion_cost) || 0,
        cell: (order) => (
          <span className="font-mono text-xs tabular-nums text-foreground/80">
            {toSystemDigits(money(Number(order.conversion_cost) || 0))}
          </span>
        ),
      },
      {
        key: "total_cost",
        header: isRtl ? "إجمالي التكلفة" : "Total Cost",
        align: "end",
        sortable: true,
        width: "w-[135px]",
        sortValue: (o) => Number(o.total_cost) || 0,
        cell: (order) => (
          <span className="font-mono text-xs font-bold tabular-nums text-primary">
            {toSystemDigits(money(Number(order.total_cost) || 0))}
          </span>
        ),
      },
      {
        key: "output_cost",
        header: isRtl ? "تكلفة النواتج" : "Output Cost",
        align: "end",
        sortable: true,
        width: "w-[125px]",
        sortValue: (o) => Number(o.output_cost) || 0,
        cell: (order) => (
          <span className="font-mono text-xs tabular-nums text-foreground/80">
            {toSystemDigits(money(Number(order.output_cost) || 0))}
          </span>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "الإجراءات" : "Actions",
        align: "end",
        width: "w-[172px]",
        cell: (order) => (
          <div className="inline-flex items-center gap-1 pe-2" onClick={(e) => e.stopPropagation()}>
            {/* إجراء التفاصيل بأيقونة واضحة ونص صريح — الأيقونة السابقة (Eye) كانت
                تُفهم كـ«إظهار/إخفاء» لا كـ«تفاصيل التشغيلة». */}
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "تفاصيل التشغيلة" : "Run details"}
              icon={<FileText className="size-4 text-primary" />}
              round
              onClick={() => setCostOrder(order)}
            />
            {canEditOrders && order.status === "POSTED" && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "تعديل التشغيلة" : "Edit run"}
                icon={<Pencil className="size-4 text-amber-500" />}
                round
                onClick={() => void navigate({ to: "/production", search: { editId: order.id } })}
              />
            )}
            {(Number(order.revision_count ?? 1) > 1 || canEditOrders) && (
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "سجل التعديلات" : "Revision history"}
                icon={<History className="size-4 text-muted-foreground" />}
                round
                onClick={() => setRevisionsOrder(order)}
              />
            )}
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "طباعة سند التشغيلة" : "Print run voucher"}
              icon={
                preparingOrderId === order.id ? (
                  <RefreshCw className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <Printer className="size-4 text-muted-foreground" />
                )
              }
              round
              onClick={() => void openPrintPreview(order)}
            />
          </div>
        ),
      },
    );

    return cols;
  }, [
    isRtl,
    warehousesById,
    copiedOrderId,
    copyOrderNumber,
    statusLabel,
    openPrintPreview,
    preparingOrderId,
    canEditOrders,
    navigate,
  ]);

  return (
    <ModuleGuard moduleId="milling_operations">
      <div className="min-w-0 flex-1 space-y-6 pb-12">
        {/* ─── Top Header & Quick Action Bar ─── */}
        <PageHeader
          title={isRtl ? "سجلات تشغيلات الإنتاج" : "Production Run Register"}
          subtitle={
            isRtl
              ? "متابعة تشغيلات الإنتاج، تكاليف المواد الخام ومصاريف التحويل، ومخرجات المخزون وأثرها المحاسبي."
              : "Track production runs, raw materials, conversion costs, output stock valuation, and ledger impact."
          }
          actions={
            <div className="flex items-center gap-2">
              <Link
                to="/production"
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground shadow-xs transition hover:bg-primary/90 active:scale-95"
              >
                <Plus className="size-4" />
                <span>{isRtl ? "تشغيلة إنتاج جديدة" : "New Production Run"}</span>
              </Link>
            </div>
          }
        />

        {/* ─── Metric Cards Strip — نفس شبكة بطاقات المبيعات المتجاوبة (٢ ← ٣ ← ٥) ─── */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
          <VortexMetricCard
            title={isRtl ? "إجمالي التشغيلات" : "Total Runs"}
            value={toSystemDigits(String(metrics.totalCount))}
            subtitle={
              metrics.totalCount > 0
                ? `${toSystemDigits(String(metrics.postedCount))} ${isRtl ? "مرحّلة" : "posted"}${
                    metrics.reversedCount > 0
                      ? ` • ${toSystemDigits(String(metrics.reversedCount))} ${isRtl ? "معكوسة" : "reversed"}`
                      : ""
                  }`
                : isRtl
                  ? "لا توجد تشغيلات بعد"
                  : "No runs yet"
            }
            icon={<ClipboardList className="size-4 text-blue-500" />}
            gradient="blue"
          />
          <VortexMetricCard
            title={isRtl ? "إجمالي تكاليف الإنتاج" : "Total Production Cost"}
            value={toSystemDigits(money(metrics.totalCost))}
            subtitle={isRtl ? "كافة التشغيلات المرحلة" : "All posted runs"}
            icon={<TrendingUp className="size-4 text-emerald-500" />}
            gradient="emerald"
          />
          <VortexMetricCard
            title={isRtl ? "تكلفة المواد الخام" : "Raw Material Cost"}
            value={toSystemDigits(money(metrics.materialCost))}
            subtitle={isRtl ? "المستهلكة من المخزون" : "Consumed from inventory"}
            icon={<Boxes className="size-4 text-sky-500" />}
            gradient="blue"
          />
          <VortexMetricCard
            title={isRtl ? "تكاليف التحويل والتشغيل" : "Conversion Costs"}
            value={toSystemDigits(money(metrics.conversionCost))}
            subtitle={isRtl ? "مصاريف تشغيل محملة" : "Allocated expenses"}
            icon={<Factory className="size-4 text-amber-500" />}
            gradient="amber"
          />
          <VortexMetricCard
            title={isRtl ? "تكلفة النواتج المضافة" : "Finished Output Value"}
            value={toSystemDigits(money(metrics.outputCost))}
            subtitle={isRtl ? "القيمة المضافة للمخزون" : "Added to stock"}
            icon={<Sparkles className="size-4 text-purple-500" />}
            gradient="purple"
          />
        </div>

        {/* ─── Standard Unified TableToolbar: Search + Filters + Sort + View Toggle + Action ─── */}
        <RecordsView<ProductionOrderSummary>
          toolbar={
            <TableToolbar
              sticky={false}
              lang={isRtl ? "ar" : "en"}
              search={{
                value: search,
                onValueChange: setSearch,
                placeholder: isRtl
                  ? "ابحث برقم التشغيلة، المستودع أو الملاحظات... (/)"
                  : "Search run #, warehouse, or notes... (/)",
                resultCount: filteredRows.length,
              }}
              filters={{
                definitions: filterDefinitions,
                values: filters,
                onValueChange: setFilters,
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
              action={
                <PrimaryAction
                  label={isRtl ? "تشغيلة جديدة" : "New Run"}
                  icon={<Plus />}
                  onClick={() => void navigate({ to: "/production" })}
                />
              }
            >
              {/* شريط الفلاتر السريعة الملونة المشترك بين كل أنماط العرض */}
              <QuickFilterBar
                value={statusTab}
                onChange={(id) => setStatusTab(id as StatusFilterTab)}
                items={quickFilterItems}
              />
            </TableToolbar>
          }
          rows={filteredRows}
          getRowId={(order) => order.id}
          viewMode={viewMode}
          loading={query.isLoading}
          refreshing={query.isRefetching}
          error={query.error}
          onRetry={() => void query.refetch()}
          columns={tableColumns}
          sort={sort}
          onSortChange={setSort}
          cardsGridClassName="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4"
          minWidth={warehousesById.size > 1 ? 1080 : 960}
          horizontalScroll={tableUsesHorizontalScroll}
          onRowClick={(order) => setCostOrder(order)}
          empty={{
            icon: <ClipboardList className="size-8" />,
            title: isRtl ? "لا توجد تشغيلات إنتاج مطابقة" : "No matching production runs",
            description:
              search || Object.keys(filters).length > 0 || statusTab !== "all"
                ? isRtl
                  ? "جرب تعديل خيارات البحث أو التصفية"
                  : "Try adjusting your search query or filters"
                : isRtl
                  ? "لم تُسجل أي تشغيلة إنتاج بعد. يمكنك بدء أول تشغيلة الآن."
                  : "No production orders recorded yet. Start your first run now.",
            action: (
              <Link
                to="/production"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs transition hover:bg-primary/90"
              >
                <Plus className="size-3.5" />
                {isRtl ? "تشغيلة إنتاج جديدة" : "New Production Run"}
              </Link>
            ),
          }}
          renderCard={(order) => {
            const warehouseName = warehousesById.get(order.warehouse_id);

            return (
              <div
                key={order.id}
                data-qa="production-order-card"
                onClick={() => setCostOrder(order)}
                className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-border/70 bg-card p-3.5 sm:p-4.5 transition-all duration-200 hover:border-primary/40 hover:shadow-md"
              >
                <div>
                  {/* رأس البطاقة: رقم التشغيلة، زر النسخ، والتاريخ والحالة */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="truncate font-mono text-sm font-bold text-foreground transition group-hover:text-primary">
                          {order.order_number}
                        </span>
                        {Number(order.revision_count ?? 1) > 1 && (
                          <span
                            className="inline-flex items-center rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0 font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400"
                            title={order.last_edit_reason ?? undefined}
                          >
                            v{toSystemDigits(String(order.revision_count))}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyOrderNumber(order.order_number, order.id);
                          }}
                          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                          aria-label={isRtl ? "نسخ رقم التشغيلة" : "Copy order number"}
                        >
                          {copiedOrderId === order.id ? (
                            <Check className="size-3 text-emerald-500" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <VortexDateBadge
                          date={orderDateTime(order)}
                          variant="formal"
                          size="sm"
                          showTime
                        />
                      </div>
                    </div>
                    <div className="shrink-0" title={order.reversal_reason ?? undefined}>
                      <StatusBadge
                        tone={
                          order.status === "POSTED"
                            ? "success"
                            : order.status === "REVERSED"
                              ? "danger"
                              : "neutral"
                        }
                        dot={order.status === "POSTED"}
                      >
                        {statusLabel(order.status)}
                      </StatusBadge>
                    </div>
                  </div>

                  {/* بيانات المستودع */}
                  <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                    {warehouseName && (
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
                        <span className="truncate">{warehouseName ?? ""}</span>
                      </div>
                    )}
                    {order.notes && (
                      <p className="line-clamp-2 text-[11px] text-muted-foreground/80 italic">
                        {order.notes}
                      </p>
                    )}
                    {order.status === "REVERSED" && order.reversal_reason && (
                      <p className="line-clamp-2 rounded-md bg-destructive/10 p-1.5 text-[11px] text-destructive">
                        {isRtl ? "سبب العكس: " : "Reversal: "}
                        {order.reversal_reason}
                      </p>
                    )}
                  </div>

                  {/* تفاصيل التكاليف في شبكة مدمجة وواضحة */}
                  <div className="mt-3.5 grid grid-cols-2 gap-2 rounded-xl border border-border/60 bg-muted/20 p-2.5 text-xs">
                    <div>
                      <span className="block text-[10px] text-muted-foreground">
                        {isRtl ? "تكلفة المواد" : "Materials"}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground/90">
                        {toSystemDigits(money(Number(order.material_cost) || 0))}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted-foreground">
                        {isRtl ? "تكاليف التحويل" : "Conversion"}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground/90">
                        {toSystemDigits(money(Number(order.conversion_cost) || 0))}
                      </span>
                    </div>
                    <div className="col-span-2 border-t border-border/40 pt-1.5 flex items-center justify-between">
                      <div>
                        <span className="block text-[10px] font-bold text-primary">
                          {isRtl ? "إجمالي التكلفة" : "Total Cost"}
                        </span>
                        <span className="font-mono text-sm font-black tabular-nums text-primary">
                          {toSystemDigits(money(Number(order.total_cost) || 0))}
                        </span>
                      </div>
                      <div className="text-end">
                        <span className="block text-[10px] text-muted-foreground">
                          {isRtl ? "تكلفة النواتج" : "Output Cost"}
                        </span>
                        <span className="font-mono text-xs font-semibold tabular-nums text-foreground/80">
                          {toSystemDigits(money(Number(order.output_cost) || 0))}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* فوتر البطاقة وأزرار الإجراءات السريعة */}
                <div
                  className="mt-3.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => setCostOrder(order)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface-2/60 px-2.5 py-1 text-xs font-bold text-foreground transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                  >
                    <FileText className="size-3.5 text-primary" />
                    <span>{isRtl ? "تفاصيل التشغيلة" : "Run details"}</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {canEditOrders && order.status === "POSTED" && (
                      <button
                        type="button"
                        onClick={() =>
                          void navigate({ to: "/production", search: { editId: order.id } })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 transition hover:bg-amber-500/20"
                        title={isRtl ? "تعديل التشغيلة" : "Edit run"}
                      >
                        <Pencil className="size-3" />
                        <span>{isRtl ? "تعديل" : "Edit"}</span>
                      </button>
                    )}

                    {(Number(order.revision_count ?? 1) > 1 || canEditOrders) && (
                      <button
                        type="button"
                        onClick={() => setRevisionsOrder(order)}
                        className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-surface-2/60 px-2 py-1 text-[11px] font-semibold text-muted-foreground transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                        title={isRtl ? "سجل التعديلات" : "Revision history"}
                      >
                        <History className="size-3" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void openPrintPreview(order)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-surface-2/60 px-2 py-1 text-[11px] font-semibold text-muted-foreground transition hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                      title={isRtl ? "طباعة سند التشغيلة" : "Print run voucher"}
                    >
                      {preparingOrderId === order.id ? (
                        <RefreshCw className="size-3 animate-spin" />
                      ) : (
                        <Printer className="size-3" />
                      )}
                      <span>{isRtl ? "طباعة" : "Print"}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          }}
          renderListRow={(order) => {
            return (
              <div
                key={order.id}
                data-qa="production-order-list-row"
                onClick={() => setCostOrder(order)}
                className="group flex cursor-pointer flex-col gap-2 rounded-xl border border-border/70 bg-card p-3 transition hover:border-primary/40 hover:shadow-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3">
                  <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Factory className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-foreground transition group-hover:text-primary">
                        {order.order_number}
                      </span>
                      {Number(order.revision_count ?? 1) > 1 && (
                        <span className="inline-flex items-center rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0 font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                          v{toSystemDigits(String(order.revision_count))}
                        </span>
                      )}
                      <StatusBadge
                        tone={
                          order.status === "POSTED"
                            ? "success"
                            : order.status === "REVERSED"
                              ? "danger"
                              : "neutral"
                        }
                        size="sm"
                      >
                        {statusLabel(order.status)}
                      </StatusBadge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                      <VortexDateBadge
                        date={orderDateTime(order)}
                        variant="formal"
                        size="sm"
                        showTime
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <div className="text-end">
                    <span className="block text-[10px] text-muted-foreground">
                      {isRtl ? "إجمالي التكلفة" : "Total Cost"}
                    </span>
                    <span className="font-mono text-sm font-bold tabular-nums text-primary">
                      {toSystemDigits(money(Number(order.total_cost) || 0))}
                    </span>
                  </div>

                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isRtl ? "تفاصيل التشغيلة" : "Run details"}
                      icon={<FileText className="size-4 text-primary" />}
                      round
                      onClick={() => setCostOrder(order)}
                    />
                    {canEditOrders && order.status === "POSTED" && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        tooltip
                        ariaLabel={isRtl ? "تعديل التشغيلة" : "Edit run"}
                        icon={<Pencil className="size-4 text-amber-500" />}
                        round
                        onClick={() =>
                          void navigate({ to: "/production", search: { editId: order.id } })
                        }
                      />
                    )}
                    {(Number(order.revision_count ?? 1) > 1 || canEditOrders) && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        tooltip
                        ariaLabel={isRtl ? "سجل التعديلات" : "Revision history"}
                        icon={<History className="size-4 text-muted-foreground" />}
                        round
                        onClick={() => setRevisionsOrder(order)}
                      />
                    )}
                    <IconButton
                      size="sm"
                      variant="ghost"
                      tooltip
                      ariaLabel={isRtl ? "طباعة سند التشغيلة" : "Print run voucher"}
                      icon={
                        preparingOrderId === order.id ? (
                          <RefreshCw className="size-4 animate-spin text-muted-foreground" />
                        ) : (
                          <Printer className="size-4 text-muted-foreground" />
                        )
                      }
                      round
                      onClick={() => void openPrintPreview(order)}
                    />
                  </div>
                </div>
              </div>
            );
          }}
        />

        {/* ─── Luxury Side Sheet معاينة وتفاصيل تشغيلة الإنتاج ─── */}
        <ProductionCostDetailDrawer
          order={costOrder}
          open={Boolean(costOrder)}
          onOpenChange={(open) => {
            if (!open) setCostOrder(null);
          }}
          warehouseName={costOrder ? warehousesById.get(costOrder.warehouse_id) : undefined}
          canEdit={canEditOrders}
          onEdit={(order) => void navigate({ to: "/production", search: { editId: order.id } })}
          onViewRevisions={(order) => setRevisionsOrder(order)}
        />

        {/* ─── سجل تعديلات ومراجعات تشغيلة الإنتاج ─── */}
        <InvoiceRevisionsDrawer
          open={Boolean(revisionsOrder)}
          onOpenChange={(open) => {
            if (!open) setRevisionsOrder(null);
          }}
          type="production_order"
          invoiceId={revisionsOrder?.id ?? null}
          invoiceNumber={revisionsOrder?.order_number ?? null}
        />

        {/* ─── سند الطباعة والمعاينة (لا يوجد إجراء عكس في سجل الإنتاج) ─── */}
        <LuxuryPrintPreviewModal
          open={Boolean(printDoc)}
          onClose={() => setPrintDoc(null)}
          doc={printDoc}
          documentType="production_order"
          /* سند تشغيلة A4 هو الافتراضي (كان يفتح على ورق حراري 80mm) */
          defaultFormat="a4"
          /* تسميات المستند الإنتاجي بدل تسميات الفاتورة (مجموع فرعي/ضريبة) */
          labels={
            isRtl
              ? { subtotal: "تكلفة المواد الخام", grandTotal: "إجمالي تكلفة التشغيلة" }
              : { subtotal: "Raw material cost", grandTotal: "Run total cost" }
          }
          title={isRtl ? "معاينة وطباعة سند تشغيلة الإنتاج" : "Production run voucher"}
          rtl={isRtl}
        />
      </div>
    </ModuleGuard>
  );
}
