/**
 * صفحة إدارة تكاليف المشتريات الإضافية (Landed Costs Management Page).
 * مسار: /purchases/landed-costs
 * مطابقة بنسبة 100% لمعمارية وتصميم شاشات المشتريات والمبيعات في فورتيكس ERP:
 *  - بطاقات إحصائيات VortexMetricCard
 *  - شريط أدوات TableToolbar (بحث، فلترة، ترتيب، زر تبديل العرض Cards/Table)
 *  - جدول بيانات احترافي DataTable مع فرز الأعمدة
 *  - بطاقات عرض مرنة Cards View
 *  - درج تفاصيل المستند LandedCostDetailsSheet
 */

import { useState, useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Truck,
  Plus,
  RefreshCw,
  Eye,
  CheckCircle2,
  Layers,
  TrendingDown,
} from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { InvoiceSectionTabs } from "@/components/invoices/invoice-section-tabs";
import { PrimaryAction } from "@/components/ui/primary-action";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { VortexMetricCard } from "@/components/vortex-ui";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { LandedCostVoucherDialog } from "@/components/purchases/landed-cost-voucher-dialog";
import { LandedCostDetailsSheet } from "@/components/purchases/landed-cost-details-sheet";

export const Route = createFileRoute("/_app/purchases/landed-costs")({
  head: () => ({ meta: [{ title: "تكاليف المشتريات الإضافية — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="purchases">
      <LandedCostsPage />
    </ModuleGuard>
  ),
});

interface LandedCostVoucherItem {
  id: string;
  voucher_number: string;
  voucher_date: string;
  status: string;
  split_method: string;
  total_cost_amount: number;
  total_tax_amount: number;
  grand_total: number;
  inventory_absorbed_total: number;
  cogs_absorbed_total: number;
  created_at: string;
  warehouses: { name: string; name_ar: string | null } | null;
}

function LandedCostsPage() {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("landed_costs", "table");

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);

  // استعلام جلب مستندات تكاليف المشتريات
  const {
    data: vouchers = [],
    isLoading,
    isFetching,
    refetch,
  } = useQuery<LandedCostVoucherItem[]>({
    queryKey: ["landed-cost-vouchers"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("landed_cost_vouchers" as any)
        .select(
          `
          id,
          voucher_number,
          voucher_date,
          status,
          split_method,
          total_cost_amount,
          total_tax_amount,
          grand_total,
          inventory_absorbed_total,
          cogs_absorbed_total,
          created_at,
          warehouses (name, name_ar)
        `,
        )
        .order("created_at", { ascending: false });

      if (error) throw error;
      return (data ?? []) as unknown as LandedCostVoucherItem[];
    },
  });

  // حساب الإحصائيات المالية
  const metrics = useMemo(() => {
    let totalCost = 0;
    let totalTax = 0;
    let totalInventory = 0;
    let totalCogs = 0;
    let postedCount = 0;
    let draftCount = 0;

    for (const v of vouchers) {
      totalCost += Number(v.total_cost_amount) || 0;
      totalTax += Number(v.total_tax_amount) || 0;
      totalInventory += Number(v.inventory_absorbed_total) || 0;
      totalCogs += Number(v.cogs_absorbed_total) || 0;

      if (v.status === "POSTED") postedCount++;
      else draftCount++;
    }

    return {
      totalCount: vouchers.length,
      totalCost,
      totalTax,
      totalInventory,
      totalCogs,
      postedCount,
      draftCount,
    };
  }, [vouchers]);

  // إعداد الفلاتر والترتيب
  const filterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "status",
        label: isRtl ? "الحالة" : "Status",
        type: "select",
        options: [
          { value: "POSTED", label: isRtl ? "مرحّل ومُرسمل" : "Posted" },
          { value: "DRAFT", label: isRtl ? "مسودة" : "Draft" },
        ],
      },
      {
        key: "split_method",
        label: isRtl ? "أساس التوزيع" : "Split Method",
        type: "select",
        options: [
          { value: "BY_VALUE", label: isRtl ? "حسب القيمة" : "By Value" },
          { value: "BY_QUANTITY", label: isRtl ? "حسب الكمية" : "By Quantity" },
          { value: "BY_WEIGHT", label: isRtl ? "حسب الوزن" : "By Weight" },
          { value: "MANUAL", label: isRtl ? "بالتساوي" : "Manual / Equal" },
        ],
      },
    ],
    [isRtl],
  );

  const sortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: isRtl ? "الأحدث تاريخاً" : "Newest first" },
      { value: "date_asc", label: isRtl ? "الأقدم تاريخاً" : "Oldest first" },
      { value: "total_desc", label: isRtl ? "الأعلى تكلفة" : "Highest cost" },
      { value: "total_asc", label: isRtl ? "الأقل تكلفة" : "Lowest cost" },
    ],
    [isRtl],
  );

  // تصفية وترتيب البيانات
  const filtered = useMemo(() => {
    let list = vouchers;

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((r) => r.voucher_number.toLowerCase().includes(q));
    }

    if (filters.status) {
      list = list.filter((r) => r.status === filters.status);
    }

    if (filters.split_method) {
      list = list.filter((r) => r.split_method === filters.split_method);
    }

    return [...list].sort((a, b) => {
      if (sort) {
        const aVal = (a as any)[sort.key];
        const bVal = (b as any)[sort.key];
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;
        const cmp = aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
        return sort.direction === "asc" ? cmp : -cmp;
      }

      switch (sortKey) {
        case "date_asc":
          return new Date(a.voucher_date).getTime() - new Date(b.voucher_date).getTime();
        case "total_desc":
          return Number(b.total_cost_amount) - Number(a.total_cost_amount);
        case "total_asc":
          return Number(a.total_cost_amount) - Number(b.total_cost_amount);
        case "date_desc":
        default:
          return new Date(b.voucher_date).getTime() - new Date(a.voucher_date).getTime();
      }
    });
  }, [vouchers, search, filters, sort, sortKey]);

  // أعمدة جدول البيانات
  const columns: DataTableColumn<LandedCostVoucherItem>[] = useMemo(
    () => [
      {
        key: "voucher_number",
        header: isRtl ? "رقم المستند" : "Voucher #",
        sortable: true,
        cell: (v) => (
          <div className="font-mono text-xs font-bold text-foreground">
            {v.voucher_number}
          </div>
        ),
      },
      {
        key: "voucher_date",
        header: isRtl ? "التاريخ" : "Date",
        sortable: true,
        cell: (v) => <div className="text-xs text-muted-foreground">{v.voucher_date}</div>,
      },
      {
        key: "warehouses",
        header: isRtl ? "المستودع" : "Warehouse",
        cell: (v) => (
          <div className="text-xs text-foreground">
            {isRtl
              ? v.warehouses?.name_ar || v.warehouses?.name || "المستودع الرئيسي"
              : v.warehouses?.name || "Main Warehouse"}
          </div>
        ),
      },
      {
        key: "split_method",
        header: isRtl ? "أساس التوزيع" : "Split Method",
        cell: (v) => (
          <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-foreground">
            {v.split_method}
          </span>
        ),
      },
      {
        key: "total_cost_amount",
        header: isRtl ? "صافي التكاليف" : "Net Costs",
        sortable: true,
        cell: (v) => (
          <div className="font-mono text-xs font-bold text-foreground text-end">
            {toSystemDigits(money(v.total_cost_amount))}
          </div>
        ),
      },
      {
        key: "inventory_absorbed_total",
        header: isRtl ? "رسملة المخزون" : "To Inventory",
        sortable: true,
        cell: (v) => (
          <div className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 text-end">
            {toSystemDigits(money(v.inventory_absorbed_total))}
          </div>
        ),
      },
      {
        key: "cogs_absorbed_total",
        header: isRtl ? "محمل لـ COGS" : "To COGS",
        sortable: true,
        cell: (v) => (
          <div className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 text-end">
            {toSystemDigits(money(v.cogs_absorbed_total))}
          </div>
        ),
      },
      {
        key: "status",
        header: isRtl ? "الحالة" : "Status",
        cell: (v) => (
          <div className="flex justify-center">
            <StatusBadge tone={v.status === "POSTED" ? "success" : "muted"}>
              {v.status === "POSTED"
                ? isRtl
                  ? "مرحّل ومُرسمل"
                  : "Posted"
                : isRtl
                  ? "مسودة"
                  : "Draft"}
            </StatusBadge>
          </div>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "إجراءات" : "Actions",
        cell: (v) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setSelectedVoucherId(v.id)}
              className="size-7 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              title={isRtl ? "عرض التفاصيل والقيود" : "View Details"}
            >
              <Eye className="size-3.5" />
            </Button>
          </div>
        ),
      },
    ],
    [isRtl],
  );

  return (
    <div className="min-w-0 flex-1 space-y-5 pb-12 max-w-7xl mx-auto px-4 sm:px-6">
      {/* التبويبات العلوية */}
      <InvoiceSectionTabs kind="purchase" active="landed-costs" />

      {/* الترويسة الرئيسية والإجراءات السريعة */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight flex items-center gap-2">
              <span className="p-1.5 rounded-xl bg-primary/10 text-primary">
                <Truck className="size-5" />
              </span>
              {isRtl ? "تكاليف المشتريات الإضافية (Landed Costs)" : "Purchase Landed Costs"}
            </h1>
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {toSystemDigits(vouchers.length.toString())}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isRtl
              ? "رسملة وتوزيع مصاريف الشحن والنقل والتخليص الجمركي على تكلفة أصناف المخزون طبقاً للمعيار IAS 2"
              : "Capitalize shipping, customs and freight into inventory cost layers per IAS 2"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="h-9 gap-1.5 text-xs font-medium"
          >
            <RefreshCw className={isFetching ? "animate-spin size-3.5 text-primary" : "size-3.5"} />
            <span>{isRtl ? "تحديث" : "Refresh"}</span>
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setIsDialogOpen(true)}
            className="h-9 gap-2 text-xs font-semibold shadow-xs"
          >
            <Plus className="size-4" />
            <span>{isRtl ? "مستند تكاليف جديد" : "New Landed Cost"}</span>
          </Button>
        </div>
      </div>

      {/* بطاقات الإحصائيات الفاخرة (VortexMetricCard) */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        <VortexMetricCard
          title={isRtl ? "إجمالي التكاليف الموزعة" : "Total Landed Costs"}
          value={toSystemDigits(money(metrics.totalCost))}
          subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${isRtl ? "مستند تكاليف" : "vouchers"}`}
          icon={<Truck className="size-5" />}
          iconClassName="bg-primary/10 text-primary border border-primary/20"
          badge={isRtl ? "التكاليف" : "Costs"}
        />

        <VortexMetricCard
          title={isRtl ? "المحمل على المخزون" : "Capitalized to Inventory"}
          value={toSystemDigits(money(metrics.totalInventory))}
          subtitle={`${toSystemDigits(metrics.postedCount.toString())} ${isRtl ? "مستند مرحل" : "posted"}`}
          icon={<CheckCircle2 className="size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
          badge={isRtl ? "أصول مخزنية (131x)" : "Assets"}
        />

        <VortexMetricCard
          title={isRtl ? "المحمل على تكلفة المبيعات" : "Absorbed to COGS"}
          value={toSystemDigits(money(metrics.totalCogs))}
          subtitle={isRtl ? "لبضاعة بيعت قبل التكلفة" : "for pre-sold stock"}
          icon={<TrendingDown className="size-5" />}
          iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/20"
          badge={isRtl ? "تكلفة مبيعات (5111)" : "COGS"}
        />

        <VortexMetricCard
          title={isRtl ? "المستندات المعتمدة" : "Posted Vouchers"}
          value={toSystemDigits(metrics.postedCount.toString())}
          subtitle={`${toSystemDigits(metrics.draftCount.toString())} ${isRtl ? "مسودة غير مرحلة" : "drafts"}`}
          icon={<Layers className="size-5" />}
          iconClassName="bg-purple-500/10 text-purple-500 border border-purple-500/20"
          badge={isRtl ? "حالة الترحيل" : "Status"}
        />
      </div>

      {/* شريط الأدوات القياسي (TableToolbar) */}
      <TableToolbar
        sticky
        search={{
          value: search,
          onValueChange: setSearch,
          placeholder: isRtl
            ? "ابحث برقم المستند..."
            : "Search voucher number...",
          resultCount: filtered.length,
        }}
        filters={{
          definitions: filterDefinitions,
          values: filters,
          onValueChange: setFilters,
        }}
        sort={{
          options: sortOptions,
          value: sortKey,
          onValueChange: (val) => {
            setSortKey(val);
            setSort(null);
          },
          label: isRtl ? "ترتيب" : "Sort",
        }}
        viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
        action={
          <PrimaryAction
            label={isRtl ? "مستند تكاليف جديد" : "New Landed Cost"}
            icon={<Plus />}
            onClick={() => setIsDialogOpen(true)}
          />
        }
      />

      {/* عرض السجلات (جدول أو بطاقات) */}
      {viewMode === "table" ? (
        <DataTable
          columns={columns}
          data={filtered}
          loading={isLoading}
          sort={sort}
          onSortChange={setSort}
          emptyMessage={
            isRtl
              ? "لا توجد مستندات تكاليف مشتريات مطابقة"
              : "No landed cost vouchers match your filters"
          }
          onRowClick={(row) => setSelectedVoucherId(row.id)}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((v) => (
            <div
              key={v.id}
              onClick={() => setSelectedVoucherId(v.id)}
              className="p-4 rounded-xl border border-border/70 bg-surface-1 hover:bg-surface-2/40 cursor-pointer transition shadow-2xs space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold text-foreground">
                  {v.voucher_number}
                </span>
                <StatusBadge tone={v.status === "POSTED" ? "success" : "muted"}>
                  {v.status === "POSTED"
                    ? isRtl
                      ? "مرحّل"
                      : "Posted"
                    : isRtl
                      ? "مسودة"
                      : "Draft"}
                </StatusBadge>
              </div>

              <div className="text-xs text-muted-foreground flex items-center justify-between">
                <span>{v.voucher_date}</span>
                <span>
                  {isRtl
                    ? v.warehouses?.name_ar || v.warehouses?.name || "المستودع الرئيسي"
                    : v.warehouses?.name || "Main Warehouse"}
                </span>
              </div>

              <div className="border-t border-border/50 pt-2 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-muted-foreground">{isRtl ? "صافي التكاليف:" : "Net:"}</span>
                  <div className="font-mono font-bold text-foreground">
                    {toSystemDigits(money(v.total_cost_amount))}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">{isRtl ? "للمخزون:" : "To Inv:"}</span>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {toSystemDigits(money(v.inventory_absorbed_total))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* حوار إنشاء مستند تكاليف جديد */}
      <LandedCostVoucherDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["landed-cost-vouchers"] });
          queryClient.invalidateQueries({ queryKey: ["purchases"] });
        }}
      />

      {/* درج عرض تفاصيل المستند والقيود */}
      <LandedCostDetailsSheet
        open={!!selectedVoucherId}
        onOpenChange={(op) => !op && setSelectedVoucherId(null)}
        voucherId={selectedVoucherId}
      />
    </div>
  );
}
