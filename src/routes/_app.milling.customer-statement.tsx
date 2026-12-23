/**
 * /milling/customer-statement — أرصدة الحبوب والطحن.
 * /milling/custody-delivery  — أرصدة النواتج والتسليم.
 *
 * واجهتان منفصلتان بمصدر بيانات موحّد (custody_customer_statement) وتحديث لحظي:
 *   1. بطاقات إحصائية (VortexMetricCard) ترصد الرصيد القائم والحبوب والنواتج والعملاء.
 *   2. أنماط عرض متعددة (جدول، بطاقات، قائمة) مع التحميل التدريجي بالدفعات عند التمرير.
 *   3. اختصارات توجيه مباشرة لشاشات الطحن (/milling/milling) والتسليم (/milling/delivery)
 *      مع تعبئة العميل والمستودع والصنف تلقائياً عند التشغيل من سجل محدد.
 *   4. كشف حركات تفصيلي للصنف مع الطباعة والمشاركة عبر واتساب.
 */
import { createFileRoute, useSearch, useNavigate, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState, useMemo, useEffect, useCallback } from "react";
import {
  Scale,
  Cog,
  PackageCheck,
  User,
  RefreshCw,
  Printer,
  Share2,
  FileText,
  X,
  Wheat,
  Boxes,
  AlertTriangle,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
} from "@/components/ui/table-toolbar";
import { PrimaryAction } from "@/components/ui/primary-action";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { VortexMetricCard } from "@/components/vortex-ui";
import { formatFormalDate, formatFormalDateTime } from "@/lib/format-preferences";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { DocumentShareDialog } from "@/components/communication/document-share-dialog";
import { supabase } from "@/integrations/supabase/client";
import { withoutCashCustomers } from "@/lib/milling/customers";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { fetchCustodyStatement, type CustodyStatementRow } from "@/lib/milling";
import { fmtNum } from "@/components/milling/milling-ui";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import type { UnifiedDocumentData } from "@/lib/templates/types";

export const Route = createFileRoute("/_app/milling/customer-statement")({
  validateSearch: (search: Record<string, unknown>): { customerId?: string } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
  }),
  head: () => ({ meta: [{ title: "أرصدة الحبوب والطحن — فورتكس ERP" }] }),
  component: () => <CustomerCustodyPageBase mode="milling" />,
});

type TypeFilter = "ALL" | "RAW" | "OUTPUT" | "ACTIVE" | "NEGATIVE" | "ZERO";

export type CustodyMode = "milling" | "delivery";

const CUSTODY_ROUTES = {
  milling: "/milling/customer-statement",
  delivery: "/milling/custody-delivery",
} as const;

const PAGE_SIZE = 50;
const EPS = 0.0005;

export function CustomerCustodyPageBase({ mode }: { mode: CustodyMode }) {
  const navigate = useNavigate();
  const { customerId: preselectedCustomerId } = useSearch({
    from:
      mode === "milling" ? "/_app/milling/customer-statement" : "/_app/milling/custody-delivery",
  });

  /* نمط العرض الموحد: بطاقات | قائمة | جدول */
  const [viewMode, setViewMode] = usePersistedViewMode("milling-custody", "table");

  // التحديث اللحظي التلقائي عبر Supabase Realtime
  useMillingRealtime({ queryKey: ["milling", "custody-statement"] });

  // معايير البحث والفلترة
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState(preselectedCustomerId || "ALL");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(mode === "milling" ? "RAW" : "OUTPUT");
  const [custodyFilters, setCustodyFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState("");
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // نافذة كشف حركات الصنف والطباعة والمشاركة
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState<CustodyStatementRow | null>(null);
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareData, setShareData] = useState<{
    customerName: string;
    phone?: string;
    docNumber?: string;
  } | null>(null);

  useEffect(() => {
    setTypeFilter(mode === "milling" ? "RAW" : "OUTPUT");
    setVisibleCount(PAGE_SIZE);
  }, [mode]);

  useEffect(() => {
    if (preselectedCustomerId) {
      setSelectedCustomer(preselectedCustomerId);
    }
  }, [preselectedCustomerId]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchTerm, selectedCustomer, typeFilter, custodyFilters, sortKey, tableSort]);

  // استعلام سجلات الأرصدة
  const statementQuery = useQuery({
    queryKey: ["milling", "custody-statement"],
    queryFn: () => fetchCustodyStatement(),
  });

  // استعلام المستودعات للفلترة
  const warehousesQuery = useQuery({
    queryKey: ["milling", "warehouses"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id, name, name_ar")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  // استعلام العملاء للفلترة
  const customersQuery = useQuery({
    queryKey: ["milling", "customers-list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name, phone, balance, is_system")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      // العميل النقدي مستبعد من المطحنة.
      return withoutCashCustomers(data ?? []);
    },
  });

  const rawRows = useMemo(() => statementQuery.data ?? [], [statementQuery.data]);

  // الإحصائيات العلوية (KPIs)
  const stats = useMemo(() => {
    let totalRemainingBags = 0;
    let totalRemainingKg = 0;
    let rawBags = 0;
    let rawKg = 0;
    let outputBags = 0;
    let outputKg = 0;
    const activeCustomers = new Set<string>();
    const activeWarehouses = new Set<string>();

    for (const r of rawRows) {
      const remB = Number(r.remaining_bags ?? 0);
      const remK = Number(r.remaining_kg ?? 0);

      if (remB > EPS || remK > EPS) {
        totalRemainingBags += remB;
        totalRemainingKg += remK;
        activeCustomers.add(r.customer_id);
        activeWarehouses.add(r.warehouse_id);

        if (r.item_class === "RAW_MATERIAL") {
          rawBags += remB;
          rawKg += remK;
        } else {
          outputBags += remB;
          outputKg += remK;
        }
      }
    }

    return {
      totalRemainingBags,
      totalRemainingKg,
      rawBags,
      rawKg,
      outputBags,
      outputKg,
      activeCustomersCount: activeCustomers.size,
      activeWarehousesCount: activeWarehouses.size,
    };
  }, [rawRows]);

  // عدادات الفلتر السريع
  const counts = useMemo(() => {
    let active = 0;
    let raw = 0;
    let output = 0;
    let negative = 0;
    let zero = 0;
    for (const r of rawRows) {
      const remB = Number(r.remaining_bags ?? 0);
      const remK = Number(r.remaining_kg ?? 0);
      if (remB < -EPS || remK < -EPS) {
        negative++;
        continue;
      }
      if (Math.abs(remB) <= EPS && Math.abs(remK) <= EPS) {
        zero++;
        continue;
      }
      active++;
      if (r.item_class === "RAW_MATERIAL") raw++;
      else output++;
    }
    return { active, raw, output, negative, zero };
  }, [rawRows]);

  // تصفية وترتيب السجلات
  const sortedRows = useMemo(() => {
    let list = rawRows;

    const customerFilter = (custodyFilters.customer_id as string) || selectedCustomer;
    if (customerFilter && customerFilter !== "ALL") {
      list = list.filter((r) => r.customer_id === customerFilter);
    }

    const warehouseFilter = (custodyFilters.warehouse_id as string) || "ALL";
    if (warehouseFilter && warehouseFilter !== "ALL") {
      list = list.filter((r) => r.warehouse_id === warehouseFilter);
    }

    if (typeFilter === "RAW") {
      list = list.filter(
        (r) =>
          r.item_class === "RAW_MATERIAL" &&
          (Number(r.remaining_bags) > EPS || Number(r.remaining_kg) > EPS),
      );
    } else if (typeFilter === "OUTPUT") {
      list = list.filter(
        (r) =>
          r.item_class !== "RAW_MATERIAL" &&
          (Number(r.remaining_bags) > EPS || Number(r.remaining_kg) > EPS),
      );
    } else if (typeFilter === "ACTIVE") {
      list = list.filter((r) => Number(r.remaining_bags) > EPS || Number(r.remaining_kg) > EPS);
    } else if (typeFilter === "NEGATIVE") {
      list = list.filter((r) => Number(r.remaining_bags) < -EPS || Number(r.remaining_kg) < -EPS);
    } else if (typeFilter === "ZERO") {
      list = list.filter(
        (r) => Math.abs(Number(r.remaining_bags)) <= EPS && Math.abs(Number(r.remaining_kg)) <= EPS,
      );
    }

    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (r) =>
          (r.customer_name_ar || "").toLowerCase().includes(q) ||
          (r.item_name_ar || "").toLowerCase().includes(q) ||
          (r.sku || "").toLowerCase().includes(q) ||
          (r.warehouse_name_ar || "").toLowerCase().includes(q),
      );
    }

    const activeSort = tableSort
      ? { key: tableSort.key, direction: tableSort.direction }
      : sortKey
        ? {
            key:
              sortKey === "customer_asc" || sortKey === "customer_desc"
                ? "customer_name_ar"
                : sortKey === "remaining_desc" || sortKey === "remaining_asc"
                  ? "remaining_bags"
                  : "last_movement_at",
            direction: (sortKey.endsWith("_asc") ? "asc" : "desc") as "asc" | "desc",
          }
        : null;

    if (activeSort) {
      const dir = activeSort.direction === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => {
        switch (activeSort.key) {
          case "customer_name_ar":
            return (a.customer_name_ar || "").localeCompare(b.customer_name_ar || "", "ar") * dir;
          case "item_name_ar":
            return (a.item_name_ar || "").localeCompare(b.item_name_ar || "", "ar") * dir;
          case "received_bags":
            return (Number(a.received_bags) - Number(b.received_bags)) * dir;
          case "issued_bags":
            return (Number(a.issued_bags) - Number(b.issued_bags)) * dir;
          case "remaining_bags":
            return (
              (Number(a.remaining_bags) * 50 +
                Number(a.remaining_kg) -
                (Number(b.remaining_bags) * 50 + Number(b.remaining_kg))) *
              dir
            );
          case "last_movement_at":
            return (
              (new Date(a.last_movement_at || 0).getTime() -
                new Date(b.last_movement_at || 0).getTime()) *
              dir
            );
          default:
            return 0;
        }
      });
    }

    return list;
  }, [rawRows, custodyFilters, selectedCustomer, typeFilter, searchTerm, sortKey, tableSort]);

  const visibleRows = useMemo(() => sortedRows.slice(0, visibleCount), [sortedRows, visibleCount]);
  const hasMore = visibleRows.length < sortedRows.length;

  const handleLoadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, sortedRows.length));
  }, [sortedRows.length]);

  // تعريفات الفلاتر الموحدة
  const custodyFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "warehouse_id",
        label: "المستودع",
        type: "select" as const,
        options: [
          { value: "ALL", label: "كل المستودعات" },
          ...(warehousesQuery.data ?? []).map((w) => ({
            value: w.id,
            label: w.name_ar || w.name,
          })),
        ],
      },
      {
        key: "customer_id",
        label: "العميل",
        type: "select" as const,
        options: [
          { value: "ALL", label: "كل العملاء" },
          ...(customersQuery.data ?? []).map((c) => ({
            value: c.id,
            label: c.name,
          })),
        ],
      },
    ],
    [warehousesQuery.data, customersQuery.data],
  );

  // خيارات الترتيب الموحدة
  const custodySortOptions = useMemo(
    () => [
      { value: "", label: "الترتيب الافتراضي" },
      { value: "customer_asc", label: "العميل (أ - ي)" },
      { value: "customer_desc", label: "العميل (ي - أ)" },
      { value: "remaining_desc", label: "الأعلى رصيداً" },
      { value: "remaining_asc", label: "الأقل رصيداً" },
      { value: "recent_desc", label: "الأحدث حركة" },
    ],
    [],
  );

  // توجيه مباشر لصفحة الطحن مع تعبئة العميل والمستودع والصنف
  function goToMilling(row?: CustodyStatementRow) {
    void navigate({
      to: "/milling/milling",
      search: row
        ? {
            customerId: row.customer_id,
            warehouseId: row.warehouse_id,
            itemId: row.item_id,
          }
        : undefined,
    });
  }

  // توجيه مباشر لصفحة التسليم مع تعبئة العميل والمستودع والصنف
  function goToDelivery(row?: CustodyStatementRow) {
    void navigate({
      to: "/milling/delivery",
      search: row
        ? {
            customerId: row.customer_id,
            warehouseId: row.warehouse_id,
            itemId: row.item_id,
          }
        : undefined,
    });
  }

  // فتح كشف حركات الصنف للعميل
  function openHistory(row: CustodyStatementRow) {
    setSelectedRow(row);
    setHistoryModalOpen(true);
  }

  // أعمدة الجدول الموحد
  const custodyColumns: DataTableColumn<CustodyStatementRow>[] = [
    {
      key: "customer_name_ar",
      header: "العميل",
      align: "start",
      sortable: true,
      cell: (r) => <div className="font-bold text-foreground">{r.customer_name_ar || "—"}</div>,
    },
    {
      key: "item_name_ar",
      header: "الصنف",
      align: "start",
      sortable: true,
      cell: (r) => {
        const isRaw = r.item_class === "RAW_MATERIAL";
        return (
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-foreground">{r.item_name_ar}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  isRaw
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {isRaw ? "حبوب خام" : "ناتج طحن"}
              </span>
            </div>
            {r.sku && <span className="text-[10px] font-mono text-muted-foreground">{r.sku}</span>}
          </div>
        );
      },
    },
    {
      key: "warehouse_name_ar",
      header: "المستودع",
      align: "start",
      hideBelow: "md",
      cell: (r) => <span className="text-muted-foreground">{r.warehouse_name_ar || "—"}</span>,
    },
    {
      key: "received_bags",
      header: "الوارد (المستلم)",
      align: "center",
      hideBelow: "lg",
      width: "w-40",
      sortable: true,
      cell: (r) => (
        <div className="tabular-nums space-y-1 px-3 text-muted-foreground">
          <div>{fmtNum(r.received_bags)}</div>
          <div className="text-[10px]">({fmtNum(r.received_kg)} كجم)</div>
        </div>
      ),
    },
    {
      key: "issued_bags",
      header: "المنصرف (المطحون/المسلّم)",
      align: "center",
      hideBelow: "lg",
      width: "w-40",
      sortable: true,
      cell: (r) => (
        <div className="tabular-nums space-y-1 px-3 text-muted-foreground">
          <div>{fmtNum(r.issued_bags)}</div>
          <div className="text-[10px]">({fmtNum(r.issued_kg)} كجم)</div>
        </div>
      ),
    },
    {
      key: "remaining_bags",
      header: "الرصيد المتبقي الحالي",
      align: "center",
      width: "w-44",
      sortable: true,
      cell: (r) => {
        const remB = Number(r.remaining_bags ?? 0);
        const remK = Number(r.remaining_kg ?? 0);
        const isNegative = remB < -EPS || remK < -EPS;
        const isZero = Math.abs(remB) <= EPS && Math.abs(remK) <= EPS;
        if (isZero) {
          return (
            <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
              مصفّى بالكامل
            </span>
          );
        }
        return (
          <div className="tabular-nums space-y-1 px-1">
            <span
              className={`text-sm font-black ${
                isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary"
              }`}
            >
              {fmtNum(remB)}
            </span>
            <div className="text-[11px] font-bold text-foreground">{fmtNum(remK)} كجم</div>
            {isNegative && (
              <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                <AlertTriangle className="size-2.5" />
                رصيد سالب
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "last_movement_at",
      header: "آخر حركة",
      align: "center",
      hideBelow: "lg",
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatFormalDate(r.last_movement_at)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "الإجراءات السريعة",
      align: "end",
      width: "w-56",
      cell: (r) => {
        const remB = Number(r.remaining_bags ?? 0);
        const remK = Number(r.remaining_kg ?? 0);
        const isRaw = r.item_class === "RAW_MATERIAL";
        const hasPositiveBalance = remB > EPS || remK > EPS;
        return (
          <div className="inline-flex items-center gap-1.5">
            {mode === "milling"
              ? isRaw &&
                hasPositiveBalance && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goToMilling(r);
                    }}
                    title="الانتقال لطحن هذا الصنف للعميل"
                    aria-label="طحن"
                    className="grid size-8 place-items-center rounded-full bg-amber-500/15 text-amber-700 shadow-xs transition hover:bg-amber-500/30 active:scale-95 dark:text-amber-300"
                  >
                    <Cog className="h-4 w-4" />
                  </button>
                )
              : hasPositiveBalance && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goToDelivery(r);
                    }}
                    title="الانتقال لتسليم هذا الصنف للعميل"
                    aria-label="تسليم"
                    className="grid size-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-700 shadow-xs transition hover:bg-emerald-500/30 active:scale-95 dark:text-emerald-300"
                  >
                    <PackageCheck className="h-4 w-4" />
                  </button>
                )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openHistory(r);
              }}
              title="كشف حركات الصنف للعميل"
              aria-label="كشف الحركات"
              className="grid size-8 place-items-center rounded-full border border-border bg-card text-foreground shadow-xs transition hover:bg-muted active:scale-95"
            >
              <FileText className="h-4 w-4 text-muted-foreground" />
            </button>
          </div>
        );
      },
    },
  ];

  // بطاقة السجل (نمط البطاقات)
  const renderCustodyCard = (r: CustodyStatementRow) => {
    const remB = Number(r.remaining_bags ?? 0);
    const remK = Number(r.remaining_kg ?? 0);
    const isRaw = r.item_class === "RAW_MATERIAL";
    const isNegative = remB < -EPS || remK < -EPS;
    const isZero = Math.abs(remB) <= EPS && Math.abs(remK) <= EPS;
    const hasPositiveBalance = remB > EPS || remK > EPS;

    return (
      <div className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-border/80 bg-surface-1/90 p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md">
        <div>
          <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2.5">
            <div>
              <h4 className="font-bold text-sm text-foreground">{r.customer_name_ar || "—"}</h4>
              <span className="text-[11px] text-muted-foreground">
                مستودع: {r.warehouse_name_ar || "—"}
              </span>
            </div>
            <span
              className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                isRaw
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {isRaw ? "حبوب خام" : "ناتج طحن"}
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between">
            <div>
              <span className="text-xs text-muted-foreground">الصنف:</span>
              <p className="font-bold text-sm text-foreground">{r.item_name_ar}</p>
            </div>

            <div className="text-end">
              <span className="text-[11px] text-muted-foreground">الرصيد المتبقي:</span>
              {isZero ? (
                <p className="text-xs font-bold text-muted-foreground">مصفّى بالكامل</p>
              ) : (
                <div>
                  <span
                    className={`text-xl font-black tabular-nums ${
                      isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary"
                    }`}
                  >
                    {fmtNum(remB)}
                  </span>
                  <div className="text-xs font-bold text-foreground tabular-nums">
                    {fmtNum(remK)} كجم
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-3 rounded-xl bg-muted/40 p-2.5 text-[11px]">
            <div>
              <span className="block text-muted-foreground">المستلم (وارد):</span>
              <div className="mt-0.5 font-bold text-foreground tabular-nums">
                {fmtNum(r.received_bags)} ({fmtNum(r.received_kg)} كجم)
              </div>
            </div>
            <div className="border-x border-border/50 px-2">
              <span className="block text-muted-foreground">المنصرف:</span>
              <div className="mt-0.5 font-bold text-foreground tabular-nums">
                {fmtNum(r.issued_bags)} ({fmtNum(r.issued_kg)} كجم)
              </div>
            </div>
            <div>
              <span className="block text-muted-foreground">الرصيد الحالي:</span>
              <div
                className={`mt-0.5 font-bold tabular-nums ${
                  isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary"
                }`}
              >
                {isZero ? "مصفّى" : `${fmtNum(remB)} (${fmtNum(remK)} كجم)`}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <button
            type="button"
            onClick={() => openHistory(r)}
            title="كشف حركات الصنف للعميل"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <span className="grid size-7 place-items-center rounded-full border border-border bg-card transition hover:bg-muted">
              <FileText className="h-3.5 w-3.5" />
            </span>
            كشف الحركات
          </button>

          <div className="flex items-center gap-1.5">
            {mode === "milling" && isRaw && hasPositiveBalance && (
              <button
                type="button"
                onClick={() => goToMilling(r)}
                title="الانتقال لطحن هذا الصنف للعميل"
                aria-label="طحن"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-amber-500/15 px-3 text-xs font-bold text-amber-700 shadow-xs transition hover:bg-amber-500/30 active:scale-95 dark:text-amber-300"
              >
                <Cog className="h-3.5 w-3.5" />
                <span>طحن</span>
              </button>
            )}

            {mode === "delivery" && hasPositiveBalance && (
              <button
                type="button"
                onClick={() => goToDelivery(r)}
                title="الانتقال لتسليم هذا الصنف للعميل"
                aria-label="تسليم"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-600 px-3 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                <span>تسليم</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // سطر القائمة المضغوطة
  const renderCustodyListRow = (r: CustodyStatementRow) => {
    const remB = Number(r.remaining_bags ?? 0);
    const remK = Number(r.remaining_kg ?? 0);
    const isRaw = r.item_class === "RAW_MATERIAL";
    const isNegative = remB < -EPS || remK < -EPS;
    const isZero = Math.abs(remB) <= EPS && Math.abs(remK) <= EPS;
    const hasPositiveBalance = remB > EPS || remK > EPS;

    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs transition hover:bg-muted/40">
        <div className="flex min-w-56 items-center gap-3">
          <span className="font-bold text-foreground">{r.customer_name_ar}</span>
          <span className="text-muted-foreground">•</span>
          <span className="font-semibold text-muted-foreground">{r.item_name_ar}</span>
          <span
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
              isRaw
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {isRaw ? "خام" : "ناتج"}
          </span>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-muted-foreground">
            المستودع: <span className="font-semibold">{r.warehouse_name_ar}</span>
          </div>

          <div className="tabular-nums">
            الرصيد:{" "}
            {isZero ? (
              <span className="font-semibold text-muted-foreground">مصفّى</span>
            ) : (
              <strong
                className={`font-black ${
                  isNegative ? "text-rose-600 dark:text-rose-400" : "text-primary"
                }`}
              >
                {fmtNum(remB)} ({fmtNum(remK)} كجم)
              </strong>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {mode === "milling" && isRaw && hasPositiveBalance && (
              <button
                type="button"
                onClick={() => goToMilling(r)}
                className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
              >
                طحن
              </button>
            )}
            {mode === "delivery" && hasPositiveBalance && (
              <button
                type="button"
                onClick={() => goToDelivery(r)}
                className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/25 dark:text-emerald-300"
              >
                تسليم
              </button>
            )}
            <button
              type="button"
              onClick={() => openHistory(r)}
              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              كشف
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <ModuleGuard moduleId="milling_operations">
      <div className="min-w-0 flex-1 space-y-6 pb-12">
        {/* التنقل بين واجهة أرصدة الحبوب والطحن وواجهة أرصدة النواتج والتسليم */}
        <div className="grid w-full max-w-md grid-cols-2 gap-1 rounded-2xl border border-border/80 bg-muted/60 p-1">
          <Link
            to={CUSTODY_ROUTES.milling}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-all ${
              mode === "milling"
                ? "bg-background text-amber-700 shadow-xs dark:text-amber-300"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Cog className="h-4 w-4" />
            أرصدة الحبوب والطحن
            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-black text-amber-700 dark:text-amber-300">
              {counts.raw}
            </span>
          </Link>
          <Link
            to={CUSTODY_ROUTES.delivery}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-all ${
              mode === "delivery"
                ? "bg-background text-emerald-700 shadow-xs dark:text-emerald-300"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <PackageCheck className="h-4 w-4" />
            أرصدة النواتج والتسليم
            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-black text-emerald-700 dark:text-emerald-300">
              {counts.output}
            </span>
          </Link>
        </div>

        {/* رأس الصفحة */}
        <PageHeader
          title={mode === "milling" ? "أرصدة الحبوب والطحن" : "أرصدة النواتج والتسليم"}
          subtitle={
            mode === "milling"
              ? "متابعة أرصدة الحبوب الخام المودعة للعملاء والانتقال المباشر لتشغيل الطحن وإيداع النواتج."
              : "متابعة نواتج الطحن الجاهزة والانتقال المباشر لتسليمها للعميل بسند تسليم رسمي."
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {mode === "milling" ? (
                <button
                  type="button"
                  onClick={() => goToMilling()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-amber-600 active:scale-95"
                >
                  <Cog className="h-4 w-4" />
                  عملية طحن جديدة
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => goToDelivery()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
                >
                  <PackageCheck className="h-4 w-4" />
                  عملية تسليم جديدة
                </button>
              )}
            </div>
          }
        />

        {/* بطاقات الإحصائيات العلوية (VortexMetricCard الموحدة) */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
          <VortexMetricCard
            title="إجمالي الرصيد المتوفر"
            value={fmtNum(stats.totalRemainingBags)}
            type="quantity"
            currency={false}
            subtitle={`الوزن الصافي: ${fmtNum(stats.totalRemainingKg)} كجم`}
            icon={<Scale className="size-5" />}
            iconClassName="bg-primary/10 text-primary border border-primary/20"
            badge="الكلي"
            highlight={typeFilter === "ACTIVE"}
            onClick={() => setTypeFilter("ACTIVE")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="حبوب خام (بانتظار الطحن)"
            value={fmtNum(stats.rawBags)}
            type="quantity"
            currency={false}
            subtitle={`الوزن: ${fmtNum(stats.rawKg)} كجم بانتظار الطحن`}
            icon={<Wheat className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/20"
            badge="للطحن"
            highlight={typeFilter === "RAW"}
            onClick={() => setTypeFilter("RAW")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="نواتج (جاهزة للتسليم)"
            value={fmtNum(stats.outputBags)}
            type="quantity"
            currency={false}
            subtitle={`الوزن: ${fmtNum(stats.outputKg)} كجم دقيق ونخالة`}
            icon={<Boxes className="size-5" />}
            iconClassName="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
            badge="للتسليم"
            highlight={typeFilter === "OUTPUT"}
            onClick={() => setTypeFilter("OUTPUT")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="العملاء ذوو الرصيد"
            value={fmtNum(stats.activeCustomersCount)}
            type="count"
            currency={false}
            subtitle={`موزعة في ${stats.activeWarehousesCount} مستودعات`}
            icon={<User className="size-5" />}
            iconClassName="bg-sky-500/10 text-sky-500 border border-sky-500/20"
            badge="أرصدة"
            onClick={() => setTypeFilter("ALL")}
            className="cursor-pointer"
          />
        </div>

        {/* شريط الأدوات والسجلات الموحد */}
        <RecordsView<CustodyStatementRow>
          toolbar={
            <TableToolbar
              sticky={false}
              search={{
                value: searchTerm,
                onValueChange: setSearchTerm,
                placeholder: "ابحث بالعميل، الصنف، الكود، المستودع…",
                resultCount: sortedRows.length,
              }}
              filters={{
                definitions: custodyFilterDefinitions,
                values: custodyFilters,
                onValueChange: setCustodyFilters,
              }}
              sort={{
                options: custodySortOptions,
                value: sortKey,
                onValueChange: setSortKey,
              }}
              viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
              action={
                mode === "milling" ? (
                  <PrimaryAction label="عملية طحن" icon={<Cog />} onClick={() => goToMilling()} />
                ) : (
                  <PrimaryAction
                    label="تسليم نواتج"
                    icon={<PackageCheck />}
                    onClick={() => goToDelivery()}
                  />
                )
              }
            >
              <QuickFilterBar
                items={[
                  { id: "ALL", label: "جميع السجلات", count: rawRows.length },
                  {
                    id: "ACTIVE",
                    label: "أرصدة متبقية نشطة",
                    count: counts.active,
                    tone: "success",
                  },
                  ...(mode === "milling"
                    ? ([
                        {
                          id: "RAW",
                          label: "حبوب خام (للطحن)",
                          count: counts.raw,
                          tone: "warning",
                        },
                      ] as const)
                    : ([
                        {
                          id: "OUTPUT",
                          label: "نواتج (للتسليم)",
                          count: counts.output,
                          tone: "info",
                        },
                      ] as const)),
                  ...(counts.negative > 0
                    ? ([
                        {
                          id: "NEGATIVE",
                          label: "أرصدة بالسالب",
                          count: counts.negative,
                          tone: "danger",
                        },
                      ] as const)
                    : []),
                  { id: "ZERO", label: "مصفّاة بالكامل", count: counts.zero },
                ]}
                value={typeFilter}
                onChange={(id) => setTypeFilter(id as TypeFilter)}
              />
            </TableToolbar>
          }
          rows={visibleRows}
          getRowId={(r) => `${r.customer_id}-${r.item_id}-${r.warehouse_id}`}
          viewMode={viewMode}
          loading={statementQuery.isLoading}
          refreshing={statementQuery.isFetching && !statementQuery.isLoading}
          error={statementQuery.error}
          onRetry={() => void statementQuery.refetch()}
          columns={custodyColumns}
          sort={tableSort}
          onSortChange={setTableSort}
          onRowClick={openHistory}
          minWidth={1120}
          horizontalScroll
          infinite
          cardsInfinite
          hasMore={hasMore}
          onLoadMore={handleLoadMore}
          pageSize={PAGE_SIZE}
          totalCount={sortedRows.length}
          renderCard={renderCustodyCard}
          renderListRow={renderCustodyListRow}
          empty={{
            icon: mode === "milling" ? <Wheat /> : <PackageCheck />,
            title:
              mode === "milling"
                ? "لا توجد حبوب خام مطابقة لمعايير البحث الحالية"
                : "لا توجد نواتج جاهزة للتسليم مطابقة لمعايير البحث الحالية",
            description:
              mode === "milling"
                ? "سجّل استلام حبوب من شاشة الاستقبال أو غيّر معايير الفلترة."
                : "سجّل عملية طحن أولاً لتُودع النواتج في رصيد العميل، أو غيّر الفلترة.",
          }}
        />

        {/* مودال كشف حركات الصنف للعميل */}
        {historyModalOpen && selectedRow && (
          <CustomerCustodyHistoryModal
            open={historyModalOpen}
            onClose={() => setHistoryModalOpen(false)}
            row={selectedRow}
            onPrint={(doc) => {
              setPrintDoc(doc);
              setPrintModalOpen(true);
            }}
            onShare={(data) => {
              setShareData(data);
              setShareDialogOpen(true);
            }}
          />
        )}

        {/* نافذة الطباعة الفاخرة الموحدة */}
        {printDoc && (
          <LuxuryPrintPreviewModal
            open={printModalOpen}
            onClose={() => {
              setPrintModalOpen(false);
              setPrintDoc(null);
            }}
            doc={printDoc}
            documentType={printDoc.docType === "delivery_note" ? "delivery_note" : "mill_document"}
            title={
              printDoc.docType === "delivery_note"
                ? "معاينة وطباعة سند تسليم الحبوب والنواتج"
                : "معاينة وطباعة كشف حركات الصنف"
            }
            customerName={printDoc.partyName || undefined}
            customerPhone={printDoc.partyPhone || undefined}
          />
        )}

        {/* نافذة المشاركة الفورية عبر واتساب */}
        <DocumentShareDialog
          open={shareDialogOpen}
          onClose={() => setShareDialogOpen(false)}
          title="مشاركة كشف حركات العميل"
          documentType="milling_document"
          millingDocumentNumber={shareData?.docNumber || ""}
          customer={
            shareData
              ? {
                  id: selectedRow?.customer_id || "",
                  name: shareData.customerName,
                  phone: shareData.phone || undefined,
                  balance: 0,
                }
              : undefined
          }
        />
      </div>
    </ModuleGuard>
  );
}

/* =========================================================================
   مكون مودال كشف حركات الصنف للعميل وتاريخها
   ========================================================================= */
function CustomerCustodyHistoryModal({
  onClose,
  row,
  onPrint,
  onShare,
}: {
  open: boolean;
  onClose: () => void;
  row: CustodyStatementRow;
  onPrint: (doc: UnifiedDocumentData) => void;
  onShare: (data: { customerName: string; phone?: string; docNumber?: string }) => void;
}) {
  const ledgerQuery = useQuery({
    queryKey: ["milling", "customer-ledger", row.customer_id, row.item_id],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("custody_ledger")
        .select("*")
        .eq("customer_id", row.customer_id)
        .eq("item_id", row.item_id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const lines = ledgerQuery.data ?? [];

  const [typeFilter, setTypeFilter] = useState("ALL");
  const TYPE_FILTERS = [
    { v: "ALL", label: "الكل", tone: "" },
    { v: "INTAKE", label: "استلام", tone: "text-emerald-600" },
    { v: "MILLING", label: "طحن", tone: "text-amber-600" },
    { v: "DELIVERY", label: "تسليم", tone: "text-blue-600" },
    { v: "ADJUSTMENT", label: "تسويات", tone: "text-rose-600" },
  ] as const;
  const filteredLines =
    typeFilter === "ALL" ? lines : lines.filter((l: any) => l.entry_type === typeFilter);

  function handlePrintStatement() {
    const doc: UnifiedDocumentData = {
      docType: "mill_document",
      title: "كشف حساب الحبوب والنواتج للعميل",
      number: `CUST-${row.customer_id.slice(0, 8).toUpperCase()}`,
      date: new Date().toISOString(),
      partyLabel: "العميل:",
      partyName: row.customer_name_ar,
      warehouse: row.warehouse_name_ar || "المستودع الرئيسي",
      movementType: `حركات الصنف: ${row.item_name_ar} (${row.item_class === "RAW_MATERIAL" ? "حبوب خام" : "نواتج"})`,
      status:
        Number(row.remaining_bags) < 0
          ? "رصيد سالب"
          : Number(row.remaining_bags) > 0
            ? "رصيد قائم"
            : "تم التسليم بالكامل",
      lines: lines.map((l: any) => ({
        product: `${l.entry_type === "INTAKE" ? "استلام" : l.entry_type === "MILLING" ? "طحن" : l.entry_type === "DELIVERY" ? "تسليم" : "تسوية"} [${l.doc_number || "—"}]`,
        qty: Number(l.bags_in || l.bags_out || 0),
        unit: "",
        price: 0,
        total: 0,
        note: `${Number(l.kg_in || l.kg_out || 0)} كجم | ${l.notes || ""}`,
      })),
      subtotal: 0,
      total: 0,
      paid: 0,
      balance: 0,
      notes: `الرصيد المتبقي الحالي في المستودع: ${fmtNum(row.remaining_bags)} (${fmtNum(row.remaining_kg)} كجم).`,
    };
    onPrint(doc);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="my-8 w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        {/* الرأس */}
        <div className="flex items-center justify-between border-b border-border/70 bg-muted/40 p-4">
          <div className="flex items-center gap-2">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">
                كشف حركات الصنف: {row.customer_name_ar}
              </h3>
              <p className="text-xs text-muted-foreground">
                صنف: {row.item_name_ar} • المستودع: {row.warehouse_name_ar}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintStatement}
              className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90"
            >
              <Printer className="h-3.5 w-3.5" />
              طباعة الكشف
            </button>
            <button
              type="button"
              onClick={() =>
                onShare({
                  customerName: row.customer_name_ar,
                  docNumber: `CUST-${row.customer_id.slice(0, 8)}`,
                })
              }
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted"
            >
              <Share2 className="h-3.5 w-3.5 text-emerald-600" />
              واتساب
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ملخص الرصيد الحالي */}
        <div className="grid grid-cols-3 gap-3 border-b border-border/60 p-4 text-xs">
          <div className="flex flex-col items-center justify-center gap-1 rounded-xl bg-muted/40 p-3 text-center">
            <span className="block text-[11px] font-medium text-muted-foreground">
              إجمالي الوارد (مستلم)
            </span>
            <p className="text-sm font-bold leading-tight text-foreground tabular-nums">
              {fmtNum(row.received_bags)} ({fmtNum(row.received_kg)} كجم)
            </p>
          </div>
          <div className="flex flex-col items-center justify-center gap-1 rounded-xl bg-muted/40 p-3 text-center">
            <span className="block text-[11px] font-medium text-muted-foreground">
              إجمالي المنصرف (صادر)
            </span>
            <p className="text-sm font-bold leading-tight text-foreground tabular-nums">
              {fmtNum(row.issued_bags)} ({fmtNum(row.issued_kg)} كجم)
            </p>
          </div>
          <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-primary/20 bg-primary/5 p-3 text-center">
            <span className="block text-[11px] font-bold text-primary">الرصيد المتبقي حالياً</span>
            <p
              className={`text-base font-black leading-tight tabular-nums ${
                Number(row.remaining_bags) < 0 || Number(row.remaining_kg) < 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-primary"
              }`}
            >
              {fmtNum(row.remaining_bags)} ({fmtNum(row.remaining_kg)} كجم)
            </p>
          </div>
        </div>

        {/* جدول الحركات */}
        <div className="max-h-96 overflow-y-auto p-4">
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {TYPE_FILTERS.map((f) => (
              <button
                key={f.v}
                type="button"
                onClick={() => setTypeFilter(f.v)}
                className={`inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                  typeFilter === f.v
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {ledgerQuery.isLoading ? (
            <div className="flex flex-col items-center justify-center p-8 text-xs text-muted-foreground">
              <RefreshCw className="mb-2 h-4 w-4 animate-spin text-primary/60" />
              جارٍ تحميل سجل الحركات…
            </div>
          ) : filteredLines.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 p-8 text-center">
              <div className="mb-2 grid h-9 w-9 place-items-center rounded-full bg-muted/50">
                <FileText className="h-4 w-4 text-muted-foreground" />
              </div>
              <h5 className="mb-0.5 text-sm font-bold text-foreground">لا توجد حركات مطابقة</h5>
              <p className="text-xs text-muted-foreground">
                لا توجد حركات مسجلة لهذا الصنف أو ضمن التصفية المحددة.
              </p>
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/60 bg-muted/20 font-bold text-muted-foreground">
                  <th className="px-3 py-2.5 text-start text-[11px]">نوع الحركة</th>
                  <th className="px-3 py-2.5 text-start text-[11px]">رقم السند/المستند</th>
                  <th className="px-3 py-2.5 text-center text-[11px]">وارد (داخل)</th>
                  <th className="px-3 py-2.5 text-center text-[11px]">منصرف (خارج)</th>
                  <th className="px-3 py-2.5 text-start text-[11px]">الملاحظات</th>
                  <th className="px-3 py-2.5 text-end text-[11px]">التاريخ والوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/30">
                {filteredLines.map((l: any) => (
                  <tr key={l.id} className="transition-colors hover:bg-muted/20">
                    <td className="px-3 py-2.5">
                      {l.entry_type === "INTAKE" ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600">
                          استلام حبوب
                        </span>
                      ) : l.entry_type === "MILLING" ? (
                        <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600">
                          طحن
                        </span>
                      ) : l.entry_type === "DELIVERY" ? (
                        <span className="inline-flex items-center rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-600">
                          تسليم ناتج
                        </span>
                      ) : l.entry_type === "ADJUSTMENT" ? (
                        <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600">
                          تسوية موثّقة
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                          تعديل
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-semibold text-foreground">
                      {l.doc_number || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center font-semibold text-emerald-600 tabular-nums">
                      {Number(l.bags_in) > 0 || Number(l.kg_in) > 0
                        ? `${fmtNum(l.bags_in)} (${fmtNum(l.kg_in)} كجم)`
                        : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center font-semibold text-rose-600 tabular-nums">
                      {Number(l.bags_out) > 0 || Number(l.kg_out) > 0
                        ? `${fmtNum(l.bags_out)} (${fmtNum(l.kg_out)} كجم)`
                        : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                      {l.notes || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                      {formatFormalDateTime(l.created_at).full}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex justify-end border-t border-border/70 bg-muted/20 p-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-border px-4 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
