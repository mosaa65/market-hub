import { ModuleGuard, useModules } from "@/lib/modules";
import { createFileRoute, Link, useNavigate, Outlet, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { money } from "@/lib/format";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { usePaymentMethodOverrides } from "@/hooks/use-payment-methods";
import { PrimaryAction } from "@/components/ui/primary-action";
import { Plus, Printer, RotateCcw, Truck, Wallet } from "lucide-react";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import type { UnifiedDocumentData } from "@/lib/templates";
import { IconButton } from "@/components/ui/icon-button";
import { VortexDateBadge, VortexMetricCard } from "@/components/vortex-ui";
import { formatFormalDate } from "@/lib/format-preferences";
import { RecordsView, type RecordsViewMode } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";

export const Route = createFileRoute("/_app/sales-returns")({
  head: () => ({ meta: [{ title: "سجل مرتجع المبيعات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="returns">
      <SalesReturnsRouteContent />
    </ModuleGuard>
  ),
});

function SalesReturnsRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isRoot = pathname.replace(/\/$/, "") === "/sales-returns";
  return isRoot ? <SalesReturnsPage /> : <Outlet />;
}

interface Line {
  invoice_item_id: string;
  product_id: string;
  name: string;
  quantity: number;
  max_quantity: number;
  uom_id: string | null;
  unit_label: string;
  quantity_step: number;
  unit_price: number;
  tax_per_unit: number;
}

interface SalesReturn {
  id: string;
  return_number: string;
  customer_id: string | null;
  warehouse_id: string | null;
  subtotal: number;
  tax: number;
  total: number;
  refund_method: string | null;
  note: string | null;
  created_at: string;
  customers?: { name: string | null } | null;
  warehouses?: { name: string | null; name_ar: string | null } | null;
}

function SalesReturnsPage() {
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const qc = useQueryClient();
  const overrides = usePaymentMethodOverrides();
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("sales-returns", "cards");
  const navigate = useNavigate();

  const whName = useCallback(
    (w?: { name: string | null; name_ar?: string | null } | null) =>
      !w ? "—" : (isRtl ? w.name_ar || w.name : w.name || w.name_ar) || "—",
    [isRtl],
  );

  const {
    data: salesReturns = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ["sales-returns"],
    queryFn: async () => {
      const { data, error: qError } = await supabase
        .from("sales_returns")
        .select("*, customers(name), warehouses(name,name_ar)")
        .order("created_at", { ascending: false })
        .limit(100);
      if (qError) throw qError;
      return (data ?? []) as SalesReturn[];
    },
    staleTime: 0,
  });

  useRealtimeTable<{ id: string }>(
    {
      table: "sales_returns",
      queryKey: ["sales-returns"],
      mode: "invalidate",
      debounceMs: 150,
    },
    qc,
  );

  const refundLabel = useCallback(
    (method: string | null) => paymentMethodLabel(method ?? "cash", isRtl ? "ar" : "en", overrides),
    [isRtl, overrides],
  );

  const customerName = useCallback(
    (r: SalesReturn) => r.customers?.name ?? (isRtl ? "عميل نقدي" : "Walk-in"),
    [isRtl],
  );

  /* ---------------- search ---------------- */
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return salesReturns;
    return salesReturns.filter(
      (r) =>
        r.return_number.toLowerCase().includes(q) ||
        (r.customers?.name ?? "").toLowerCase().includes(q) ||
        (r.note ?? "").toLowerCase().includes(q),
    );
  }, [salesReturns, search]);

  /* ---------------- filter ---------------- */
  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [];
    const customerOptions = Array.from(
      new Map(
        salesReturns
          .filter((r) => r.customer_id)
          .map((r) => [
            r.customer_id as string,
            { value: r.customer_id as string, label: r.customers?.name || "—" },
          ]),
      ).values(),
    );
    if (customerOptions.length) {
      defs.push({
        key: "customer_id",
        label: isRtl ? "العميل" : "Customer",
        type: "select",
        options: customerOptions,
      });
    }
    if (hasMultiWarehouse) {
      const whOptions = Array.from(
        new Map(
          salesReturns
            .filter((r) => r.warehouse_id)
            .map((r) => [
              r.warehouse_id as string,
              { value: r.warehouse_id as string, label: whName(r.warehouses) },
            ]),
        ).values(),
      );
      if (whOptions.length) {
        defs.push({
          key: "warehouse_id",
          label: isRtl ? "المستودع" : "Warehouse",
          type: "select",
          options: whOptions,
        });
      }
    }
    const methodOptions = Array.from(
      new Set(salesReturns.map((r) => r.refund_method ?? "cash")),
    ).map((value) => ({ value, label: refundLabel(value) }));
    if (methodOptions.length) {
      defs.push({
        key: "refund_method",
        label: isRtl ? "طريقة الاسترداد" : "Refund method",
        type: "select",
        options: methodOptions,
      });
    }
    defs.push({
      key: "created_at",
      label: isRtl ? "تاريخ المرتجع" : "Return date",
      type: "date-range",
    });
    return defs;
  }, [salesReturns, hasMultiWarehouse, isRtl, whName, refundLabel]);

  const filtered = useMemo(() => {
    return searched.filter((r) => {
      if (filters.customer_id && r.customer_id !== filters.customer_id) return false;
      if (filters.warehouse_id && r.warehouse_id !== filters.warehouse_id) return false;
      if (filters.refund_method && (r.refund_method ?? "cash") !== filters.refund_method)
        return false;
      if (filters.created_at && typeof filters.created_at === "object") {
        const rowTime = new Date(r.created_at).getTime();
        if (filters.created_at.from && rowTime < new Date(filters.created_at.from).getTime())
          return false;
        if (filters.created_at.to) {
          const to = new Date(filters.created_at.to);
          to.setHours(23, 59, 59, 999);
          if (rowTime > to.getTime()) return false;
        }
      }
      return true;
    });
  }, [searched, filters]);

  /* ---------------- KPI ---------------- */
  const { totalValue, thisMonthCount, monthValue } = useMemo(() => {
    let value = 0;
    let count = 0;
    let month = 0;
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    for (const r of salesReturns) {
      const total = Number(r.total) || 0;
      value += total;
      if (new Date(r.created_at).getTime() >= startOfMonth.getTime()) {
        count++;
        month += total;
      }
    }
    return { totalValue: value, thisMonthCount: count, monthValue: month };
  }, [salesReturns]);

  /* ---------------- sort ---------------- */
  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "date_asc", label: isRtl ? "الأقدم أولاً" : "Oldest first" },
      { value: "total_desc", label: isRtl ? "الإجمالي (الأعلى)" : "Total (high)" },
      { value: "total_asc", label: isRtl ? "الإجمالي (الأقل)" : "Total (low)" },
      { value: "number_asc", label: isRtl ? "رقم المرتجع" : "Return number" },
    ],
    [isRtl],
  );

  const sortedRows = useMemo(() => {
    const list = [...filtered];
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      switch (sort.key) {
        case "number":
          return list.sort((a, b) => a.return_number.localeCompare(b.return_number) * dir);
        case "total":
          return list.sort((a, b) => (Number(a.total) - Number(b.total)) * dir);
        case "date":
          return list.sort(
            (a, b) => (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir,
          );
        default:
          break;
      }
    }
    switch (sortKey) {
      case "date_asc":
        return list.sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        );
      case "total_desc":
        return list.sort((a, b) => Number(b.total) - Number(a.total));
      case "total_asc":
        return list.sort((a, b) => Number(a.total) - Number(b.total));
      case "number_asc":
        return list.sort((a, b) => a.return_number.localeCompare(b.return_number));
      default:
        return list.sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
    }
  }, [filtered, sort, sortKey]);

  /* ---------------- classic table columns ---------------- */
  const columns = useMemo<DataTableColumn<SalesReturn>[]>(() => {
    const cols: DataTableColumn<SalesReturn>[] = [
      {
        key: "number",
        header: isRtl ? "رقم المرتجع" : "Return #",
        sortable: true,
        width: "w-[160px]",
        sortValue: (r) => r.return_number,
        cell: (r) => <span className="font-mono text-xs font-semibold">{r.return_number}</span>,
      },
      {
        key: "date",
        header: isRtl ? "التاريخ" : "Date",
        sortable: true,
        width: "w-[170px]",
        sortValue: (r) => new Date(r.created_at).getTime(),
        cell: (r) => <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />,
      },
      {
        key: "customer",
        header: isRtl ? "العميل" : "Customer",
        width: "w-[200px]",
        cell: (r) => <span>{customerName(r)}</span>,
      },
    ];
    if (hasMultiWarehouse) {
      cols.push({
        key: "warehouse",
        header: isRtl ? "المستودع" : "Warehouse",
        width: "w-[180px]",
        cell: (r) => <span className="text-muted-foreground">{whName(r.warehouses)}</span>,
      });
    }
    cols.push(
      {
        key: "refund",
        header: isRtl ? "طريقة الاسترداد" : "Refund method",
        width: "w-[160px]",
        cell: (r) => (
          <span className="text-xs text-muted-foreground">{refundLabel(r.refund_method)}</span>
        ),
      },
      {
        key: "total",
        header: isRtl ? "الإجمالي" : "Total",
        sortable: true,
        align: "end",
        width: "w-[140px]",
        sortValue: (r) => Number(r.total),
        cell: (r) => (
          <span className="font-mono text-sm font-semibold">{money(Number(r.total))}</span>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "طباعة" : "Print",
        align: "end",
        width: "w-[80px]",
        cell: (r) => (
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            ariaLabel={isRtl ? "معاينة وطباعة الإشعار" : "Print return note"}
            icon={<Printer className="size-3.5" />}
            round
            onClick={(event) => {
              event.stopPropagation();
              void openReturnPrint(r);
            }}
          />
        ),
      },
    );
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRtl, hasMultiWarehouse, whName, refundLabel, customerName]);

  const rendererProps = (r: SalesReturn) => ({
    row: r,
    isRtl,
    hasMultiWarehouse,
    warehouseName: whName(r.warehouses),
    refundLabel: refundLabel(r.refund_method),
    customerName: customerName(r),
    onPrint: () => void openReturnPrint(r),
  });

  const hasActiveCriteria = Boolean(search.trim()) || Object.keys(filters).length > 0;

  const [previewDoc, setPreviewDoc] = useState<UnifiedDocumentData | null>(null);

  async function openReturnPrint(r: SalesReturn) {
    const { data: items } = await supabase
      .from("sales_return_items")
      .select(
        "quantity, unit_price, total, tax, entered_quantity, entered_unit_price, uom_id, products(name, name_ar, sku), uom:units!sales_return_items_uom_id_fkey(name,name_ar)",
      )
      .eq("return_id", r.id);

    setPreviewDoc({
      docType: "sales_return",
      title: isRtl ? "إشعار دائن — مرتجع مبيعات" : "Sales Return Credit Note",
      number: r.return_number,
      date: r.created_at,
      partyLabel: isRtl ? "العميل" : "Customer",
      partyName: customerName(r),
      warehouse: hasMultiWarehouse ? whName(r.warehouses) : undefined,
      payment: refundLabel(r.refund_method),
      status: isRtl ? "معتمد ومسترد" : "Approved & Refunded",
      lines: (items || []).map((it: any) => ({
        product: (isRtl ? it.products?.name_ar : it.products?.name) || it.products?.name || "صنف",
        qty: Number(it.entered_quantity ?? it.quantity ?? 1),
        unit: it.uom?.name_ar || it.uom?.name || undefined,
        price: Number(it.entered_unit_price ?? it.unit_price ?? 0),
        total: Number(it.total ?? 0),
        tax: Number(it.tax ?? 0),
        code: it.products?.sku || undefined,
      })),
      subtotal: Number(r.subtotal || r.total || 0),
      tax: Number(r.tax || 0),
      discount: 0,
      total: Number(r.total || 0),
      paid: Number(r.total || 0),
      balance: 0,
      currency: "ر.ي",
      notes: r.note || undefined,
    });
  }

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={isRtl ? "سجل مرتجع المبيعات" : "Sales Return Register"}
        subtitle={isRtl ? "سجل وأداء مرتجعات المبيعات والعملاء" : "Track customer sales returns"}
      />

      {/* ─── KPI cards ─── */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي المرتجعات" : "Total returns"}
          value={salesReturns.length}
          type="count"
          currency={false}
          subtitle={isRtl ? "المحمّلة حالياً" : "Currently loaded"}
          icon={<RotateCcw className="size-5" />}
          tone="info"
        />
        <VortexMetricCard
          title={isRtl ? "قيمة المرتجعات" : "Returns value"}
          value={money(totalValue)}
          subtitle={isRtl ? "إجمالي المرتجعات من العملاء" : "Total refunded to customers"}
          icon={<Wallet className="size-5" />}
          tone="default"
        />
        <VortexMetricCard
          title={isRtl ? "هذا الشهر" : "This month"}
          value={thisMonthCount}
          type="count"
          currency={false}
          subtitle={isRtl ? "عدد المرتجعات" : "Return documents"}
          icon={<Truck className="size-5" />}
          tone="success"
        />
        <VortexMetricCard
          title={isRtl ? "قيمة هذا الشهر" : "This month value"}
          value={money(monthValue)}
          subtitle={isRtl ? "إجمالي الشهر الحالي" : "Current month total"}
          icon={<Wallet className="size-5" />}
          tone="warning"
        />
      </div>

      {/* ─── Standard VORTEX TableToolbar ─── */}
      <RecordsView<SalesReturn>
        toolbar={
          <TableToolbar
            sticky={false}
            lang={lang}
            search={{
              value: search,
              onValueChange: setSearch,
              placeholder: isRtl
                ? "ابحث برقم المرتجع أو اسم العميل أو الملاحظة..."
                : "Search return #, customer or note…",
              resultCount: filtered.length,
              loading: isFetching && !isLoading,
            }}
            filters={{ definitions: filterDefinitions, values: filters, onValueChange: setFilters }}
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
                label={isRtl ? "إنشاء مرتجع مبيعات" : "Create sales return"}
                icon={<Plus />}
                onClick={() => void navigate({ to: "/sales-returns/new" })}
              />
            }
          />
        }
        rows={sortedRows}
        getRowId={(r) => r.id}
        viewMode={viewMode}
        loading={isLoading}
        refreshing={isFetching && !isLoading}
        error={error}
        onRetry={() => void refetch()}
        columns={columns}
        sort={sort}
        onSortChange={setSort}
        minWidth={hasMultiWarehouse ? 1040 : 880}
        horizontalScroll={tableUsesHorizontalScroll}
        renderCard={(r) => <SalesReturnCard {...rendererProps(r)} />}
        renderListRow={(r) => <SalesReturnListRow {...rendererProps(r)} />}
        empty={{
          icon: <RotateCcw />,
          title: hasActiveCriteria
            ? isRtl
              ? "لا توجد مرتجعات مطابقة"
              : "No matching returns"
            : isRtl
              ? "لا توجد مرتجعات مبيعات"
              : "No sales returns",
          description: hasActiveCriteria
            ? isRtl
              ? "جرّب تعديل البحث أو الفلاتر."
              : "Try adjusting your search or filters."
            : isRtl
              ? "سجّل مرتجع مبيعات جديداً لبدء التتبع."
              : "Record a new sales return to start tracking.",
          action: (
            <Link
              to="/sales-returns/new"
              className="mt-2 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-95"
            >
              <Plus className="size-4" />
              <span>{isRtl ? "إضافة مرتجع مبيعات جديد" : "Add New Sales Return"}</span>
            </Link>
          ),
        }}
      />

      {previewDoc && (
        <LuxuryPrintPreviewModal
          open={Boolean(previewDoc)}
          onClose={() => setPreviewDoc(null)}
          doc={previewDoc}
          documentType="sales_return"
          title={isRtl ? "معاينة إشعار مرتجع المبيعات" : "Sales Return Print Preview"}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Sales-return renderers                                             */
/* ------------------------------------------------------------------ */

interface SalesReturnRendererProps {
  row: SalesReturn;
  isRtl: boolean;
  hasMultiWarehouse: boolean;
  warehouseName: string;
  refundLabel: string;
  customerName: string;
  onPrint: () => void;
}

function SalesReturnCard({
  row: r,
  isRtl,
  hasMultiWarehouse,
  warehouseName,
  refundLabel,
  customerName,
  onPrint,
}: SalesReturnRendererProps) {
  return (
    <div className="card-mullak group relative flex h-full flex-col justify-between rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5">
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="h-12 w-1.5 shrink-0 rounded-full bg-primary shadow-[0_0_10px_rgba(59,130,246,0.3)]"
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary transition-transform group-hover:scale-105">
          <RotateCcw className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <span className="block truncate font-mono text-xs font-bold text-foreground">
            {r.return_number}
          </span>
          <div className="truncate text-[11px] text-muted-foreground">{customerName}</div>
          <span className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
            {refundLabel}
          </span>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        <span className="font-mono">{formatFormalDate(r.created_at, { isRtl })}</span>
        {hasMultiWarehouse && <span className="truncate">{warehouseName}</span>}
      </div>

      <div className="mt-3 flex items-end justify-between border-t border-border/60 pt-2.5">
        <span className="text-[10px] text-muted-foreground">{isRtl ? "الإجمالي" : "Total"}</span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-bold text-primary">
            {money(Number(r.total))}
          </span>
          <IconButton
            size="sm"
            variant="outline"
            tooltip
            ariaLabel={isRtl ? "معاينة وطباعة الإشعار" : "Print return note"}
            icon={<Printer className="size-3.5" />}
            round
            onClick={(event) => {
              event.stopPropagation();
              onPrint();
            }}
          />
        </div>
      </div>
    </div>
  );
}

function SalesReturnListRow({
  row: r,
  isRtl,
  hasMultiWarehouse,
  warehouseName,
  refundLabel,
  customerName,
  onPrint,
}: SalesReturnRendererProps) {
  return (
    <div className="card-mullak group relative flex flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:p-4 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className="h-11 w-1.5 shrink-0 rounded-full bg-primary shadow-[0_0_8px_rgba(59,130,246,0.3)] sm:h-12"
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
          <RotateCcw className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate font-mono text-sm font-bold leading-snug text-foreground">
              {r.return_number}
            </h4>
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
              {refundLabel}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{customerName}</span>
            {hasMultiWarehouse && <span className="truncate">— {warehouseName}</span>}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-4 border-t border-border/50 pt-2 ps-4 text-xs md:border-t-0 md:pt-0">
        <span className="hidden sm:inline-flex">
          <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
        </span>
        <div className="text-end">
          <p className="font-mono text-base font-bold tracking-tight text-foreground">
            {money(Number(r.total))}
          </p>
          <p className="text-[10px] text-muted-foreground">{isRtl ? "الإجمالي" : "Total"}</p>
        </div>
        <IconButton
          size="sm"
          variant="outline"
          tooltip
          ariaLabel={isRtl ? "معاينة وطباعة الإشعار" : "Print return note"}
          icon={<Printer className="size-3.5" />}
          round
          onClick={(event) => {
            event.stopPropagation();
            onPrint();
          }}
        />
      </div>
    </div>
  );
}
