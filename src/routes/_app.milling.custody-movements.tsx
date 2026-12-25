/**
 * حركة الأمانات — نظير «حركة المخزون» لكن لأصناف المطحنة المملوكة للعملاء:
 * كل وارد (استلام، ناتج طحن، تسوية) وكل منصرف (صرف للطحن، تسليم، تسوية)
 * مع الرصيد قبل الحركة وبعدها لكل (عميل × صنف × مستودع) ورصد السالب لحظياً.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Package,
  Warehouse,
  Wheat,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
} from "@/components/ui/table-toolbar";
import { QuickFilterBar, type QuickFilterItem } from "@/components/ui/quick-filter-bar";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import type { DataTableColumn, DataTableSort } from "@/components/ui/data-table";
import { VortexMetricCard } from "@/components/vortex-ui";
import { VortexDateBadge } from "@/components/vortex-ui/display/vortex-date-badge";
import { CopyNumberButton } from "@/components/vouchers/voucher-display";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { fmtNum } from "@/components/milling/milling-ui";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import {
  fetchCustodyMovements,
  MOVEMENT_KIND_LABELS,
  type CustodyMovementKind,
  type CustodyMovementRow,
} from "@/lib/milling/custody-movements";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/milling/custody-movements")({
  validateSearch: (search: Record<string, unknown>): { customerId?: string } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
  }),
  head: () => ({ meta: [{ title: "حركة الأمانات — فورتكس ERP" }] }),
  component: CustodyMovementsPage,
});

const QUERY_KEY = ["milling", "custody-movements"] as const;
const PAGE_SIZE = 60;
const EPS = 0.0005;

type QuickTab = "ALL" | "IN" | "OUT" | "NEGATIVE";

const KIND_TONE: Record<CustodyMovementKind, string> = {
  INTAKE: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300",
  MILLING_OUT: "bg-orange-500/12 text-orange-700 ring-orange-500/25 dark:text-orange-300",
  MILLING_IN: "bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300",
  DELIVERY: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
  ADJUSTMENT_IN: "bg-violet-500/12 text-violet-700 ring-violet-500/25 dark:text-violet-300",
  ADJUSTMENT_OUT: "bg-violet-500/12 text-violet-700 ring-violet-500/25 dark:text-violet-300",
  OPENING: "bg-slate-500/12 text-slate-700 ring-slate-500/25 dark:text-slate-300",
};

function qtyText(bags: number, kg: number) {
  const parts: string[] = [];
  if (Math.abs(bags) > EPS) parts.push(`${fmtNum(bags)} كيس`);
  if (Math.abs(kg) > EPS) parts.push(`${fmtNum(kg)} كجم`);
  return parts.length ? parts.join(" · ") : "0";
}

function KindChip({ row }: { row: CustodyMovementRow }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1",
        KIND_TONE[row.kind],
      )}
    >
      {row.direction === "IN" ? (
        <ArrowDownLeft className="size-3" />
      ) : (
        <ArrowUpRight className="size-3" />
      )}
      {MOVEMENT_KIND_LABELS[row.kind]}
    </span>
  );
}

function QtyCell({ row }: { row: CustodyMovementRow }) {
  const isIn = row.direction === "IN";
  const bags = isIn ? row.bagsIn : row.bagsOut;
  const kg = isIn ? row.kgIn : row.kgOut;
  return (
    <span
      className={cn(
        "font-mono text-xs font-extrabold tabular-nums",
        isIn ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
      )}
    >
      {isIn ? "+" : "−"}
      {qtyText(bags, kg)}
    </span>
  );
}

function BalanceCell({ row }: { row: CustodyMovementRow }) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <span
        className={cn(
          "inline-flex items-center gap-1 font-mono text-xs font-extrabold tabular-nums",
          row.isNegative ? "text-rose-600 dark:text-rose-400" : "text-foreground",
        )}
      >
        {row.isNegative && <AlertTriangle className="size-3" />}
        {qtyText(row.balanceBags, row.balanceKg)}
      </span>
      <span className="text-[10px] text-muted-foreground tabular-nums">
        قبل: {qtyText(row.balanceBeforeBags, row.balanceBeforeKg)}
      </span>
    </div>
  );
}

function ItemCell({ row }: { row: CustodyMovementRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-lg ring-1",
          row.isRaw
            ? "bg-amber-500/10 text-amber-600 ring-amber-500/20"
            : "bg-sky-500/10 text-sky-600 ring-sky-500/20",
        )}
      >
        {row.isRaw ? <Wheat className="size-3.5" /> : <Package className="size-3.5" />}
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs font-bold text-foreground">{row.itemName}</div>
        <div className="truncate text-[10px] text-muted-foreground">
          {row.sku ? `${row.sku} · ` : ""}
          {row.warehouseName}
        </div>
      </div>
    </div>
  );
}

function CustomerCell({ row }: { row: CustodyMovementRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PartyAvatar name={row.customerName} className="size-8" />
      <div className="min-w-0">
        <div className="truncate text-xs font-bold text-foreground">{row.customerName}</div>
        {row.customerPhone ? (
          <div className="truncate text-[10px] text-muted-foreground" dir="ltr">
            {row.customerPhone}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CustodyMovementsPage() {
  const { customerId } = Route.useSearch();
  const [viewMode, setViewMode] = usePersistedViewMode("milling-custody-movements", "table");
  const [tab, setTab] = useState<QuickTab>("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [filters, setFilters] = useState<FilterValues>(customerId ? { customer: customerId } : {});
  const [tableSort, setTableSort] = useState<DataTableSort | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useMillingRealtime({ queryKey: [...QUERY_KEY] });

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: fetchCustodyMovements,
    staleTime: 30_000,
  });
  const all = useMemo(() => query.data ?? [], [query.data]);

  useEffect(() => setVisibleCount(PAGE_SIZE), [tab, searchTerm, filters, tableSort]);

  const options = useMemo(() => {
    const customers = new Map<string, string>();
    const items = new Map<string, string>();
    const warehouses = new Map<string, string>();
    for (const r of all) {
      customers.set(r.customerId, r.customerName);
      items.set(r.itemId, r.itemName);
      warehouses.set(r.warehouseId, r.warehouseName);
    }
    const toOpts = (m: Map<string, string>) =>
      [...m.entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "ar"));
    return { customers: toOpts(customers), items: toOpts(items), warehouses: toOpts(warehouses) };
  }, [all]);

  const filterDefinitions: FilterDefinition[] = [
    { key: "customer", label: "العميل", type: "select", options: options.customers },
    { key: "item", label: "الصنف", type: "select", options: options.items },
    { key: "warehouse", label: "المستودع", type: "select", options: options.warehouses },
    {
      key: "kind",
      label: "نوع الحركة",
      type: "select",
      options: (Object.keys(MOVEMENT_KIND_LABELS) as CustodyMovementKind[]).map((k) => ({
        value: k,
        label: MOVEMENT_KIND_LABELS[k],
      })),
    },
    {
      key: "class",
      label: "تصنيف الصنف",
      type: "select",
      options: [
        { value: "RAW", label: "حبوب خام" },
        { value: "OUTPUT", label: "نواتج" },
      ],
    },
    { key: "date", label: "الفترة", type: "date-range" },
  ];

  // الفلاتر (بدون التبويب السريع) — أساس العدادات والمؤشرات
  const scoped = useMemo(() => {
    const f = filters as Record<string, any>;
    const date = f.date && typeof f.date === "object" ? f.date : null;
    const from = date?.from ? new Date(date.from).getTime() : null;
    const to = date?.to ? new Date(date.to).getTime() + 86_399_999 : null;
    const term = searchTerm.trim();
    return all.filter((r) => {
      if (f.customer && r.customerId !== f.customer) return false;
      if (f.item && r.itemId !== f.item) return false;
      if (f.warehouse && r.warehouseId !== f.warehouse) return false;
      if (f.kind && r.kind !== f.kind) return false;
      if (f.class === "RAW" && !r.isRaw) return false;
      if (f.class === "OUTPUT" && r.isRaw) return false;
      const t = new Date(r.createdAt).getTime();
      if (from !== null && t < from) return false;
      if (to !== null && t > to) return false;
      if (term) {
        const hay = `${r.customerName} ${r.customerPhone ?? ""} ${r.itemName} ${r.sku} ${r.docNumber ?? ""} ${r.warehouseName} ${MOVEMENT_KIND_LABELS[r.kind]}`;
        if (!fuzzyMatch(hay, term)) return false;
      }
      return true;
    });
  }, [all, filters, searchTerm]);

  const stats = useMemo(() => {
    let inBags = 0,
      inKg = 0,
      outBags = 0,
      outKg = 0,
      ins = 0,
      outs = 0,
      negatives = 0;
    for (const r of scoped) {
      if (r.direction === "IN") ins++;
      else outs++;
      inBags += r.bagsIn;
      inKg += r.kgIn;
      outBags += r.bagsOut;
      outKg += r.kgOut;
      if (r.crossedNegative) negatives++;
    }
    return { inBags, inKg, outBags, outKg, ins, outs, negatives, total: scoped.length };
  }, [scoped]);

  const filtered = useMemo(() => {
    let list = scoped;
    if (tab === "IN") list = list.filter((r) => r.direction === "IN");
    else if (tab === "OUT") list = list.filter((r) => r.direction === "OUT");
    else if (tab === "NEGATIVE") list = list.filter((r) => r.isNegative);
    if (tableSort) {
      const dir = tableSort.direction === "asc" ? 1 : -1;
      const val = (r: CustodyMovementRow): string | number => {
        switch (tableSort.key) {
          case "customer":
            return r.customerName;
          case "item":
            return r.itemName;
          case "qty":
            return r.bagsIn - r.bagsOut || r.kgIn - r.kgOut;
          case "balance":
            return r.balanceBags || r.balanceKg;
          default:
            return new Date(r.createdAt).getTime();
        }
      };
      list = [...list].sort((a, b) => {
        const x = val(a),
          y = val(b);
        return (typeof x === "string" ? x.localeCompare(String(y), "ar") : x - (y as number)) * dir;
      });
    }
    return list;
  }, [scoped, tab, tableSort]);

  const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  const quickItems = useMemo<QuickFilterItem[]>(
    () => [
      { id: "ALL", label: "كل الحركات", count: stats.total },
      { id: "IN", label: "وارد", count: stats.ins, tone: "success" },
      { id: "OUT", label: "منصرف", count: stats.outs },
      {
        id: "NEGATIVE",
        label: "رصيد سالب",
        count: scoped.filter((r) => r.isNegative).length,
        tone: "danger",
      },
    ],
    [stats, scoped],
  );

  const columns: DataTableColumn<CustodyMovementRow>[] = [
    {
      key: "date",
      header: "التاريخ والسند",
      align: "start",
      sortable: true,
      width: "w-44",
      cell: (r) => (
        <div className="flex flex-col gap-1">
          <VortexDateBadge date={r.createdAt} size="sm" />
          {r.docNumber ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-foreground">
              {r.docNumber}
              <CopyNumberButton value={r.docNumber} />
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "customer",
      header: "العميل",
      align: "start",
      sortable: true,
      cell: (r) => <CustomerCell row={r} />,
    },
    {
      key: "item",
      header: "الصنف / المستودع",
      align: "start",
      sortable: true,
      cell: (r) => <ItemCell row={r} />,
    },
    { key: "kind", header: "الحركة", align: "start", cell: (r) => <KindChip row={r} /> },
    {
      key: "qty",
      header: "الكمية",
      align: "end",
      sortable: true,
      cell: (r) => <QtyCell row={r} />,
    },
    {
      key: "balance",
      header: "الرصيد بعد الحركة",
      align: "end",
      sortable: true,
      cell: (r) => <BalanceCell row={r} />,
    },
  ];

  const toolbar = (
    <TableToolbar
      sticky={false}
      search={{
        value: searchTerm,
        onValueChange: setSearchTerm,
        placeholder: "ابحث بالعميل، الصنف، رقم السند، أو المستودع…",
        resultCount: filtered.length,
      }}
      filters={{ definitions: filterDefinitions, values: filters, onValueChange: setFilters }}
      viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
    >
      <QuickFilterBar items={quickItems} value={tab} onChange={(id) => setTab(id as QuickTab)} />
    </TableToolbar>
  );

  return (
    <ModuleGuard moduleId="milling_operations">
      <div className="min-w-0 flex-1 space-y-6 pb-12">
        <PageHeader
          title="حركة الأمانات"
          subtitle="كل وارد ومنصرف لأصناف المطحنة لدى العملاء، مع الرصيد الجاري بعد كل حركة ورصد السالب لحظياً."
        />

        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
          <VortexMetricCard
            title="إجمالي الوارد"
            value={fmtNum(stats.inBags)}
            type="quantity"
            currency={false}
            subtitle={`${fmtNum(stats.inKg)} كجم · ${stats.ins} حركة`}
            icon={<ArrowDownLeft className="size-5" />}
            iconClassName="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
            badge="وارد"
            highlight={tab === "IN"}
            onClick={() => setTab("IN")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="إجمالي المنصرف"
            value={fmtNum(stats.outBags)}
            type="quantity"
            currency={false}
            subtitle={`${fmtNum(stats.outKg)} كجم · ${stats.outs} حركة`}
            icon={<ArrowUpRight className="size-5" />}
            iconClassName="bg-rose-500/10 text-rose-600 border border-rose-500/20"
            badge="منصرف"
            highlight={tab === "OUT"}
            onClick={() => setTab("OUT")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="صافي الحركة"
            value={fmtNum(stats.inBags - stats.outBags)}
            type="quantity"
            currency={false}
            subtitle={`${fmtNum(stats.inKg - stats.outKg)} كجم ضمن النطاق`}
            icon={<ArrowRightLeft className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-600 border border-amber-500/20"
            badge="صافي"
            highlight={tab === "ALL"}
            onClick={() => setTab("ALL")}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title="حركات أدخلت الرصيد بالسالب"
            value={fmtNum(stats.negatives)}
            type="count"
            currency={false}
            subtitle={stats.negatives > 0 ? "راجع الحركات المعلّمة بالأحمر" : "لا توجد حركات سالبة"}
            icon={<AlertTriangle className="size-5" />}
            iconClassName="bg-rose-500/10 text-rose-500 border border-rose-500/20"
            badge="سالب"
            highlight={tab === "NEGATIVE"}
            onClick={() => setTab("NEGATIVE")}
            className="cursor-pointer"
          />
        </div>

        <RecordsView<CustodyMovementRow>
          toolbar={toolbar}
          rows={visible}
          getRowId={(r) => r.id}
          viewMode={viewMode}
          loading={query.isLoading}
          refreshing={query.isFetching && !query.isLoading}
          error={query.error}
          onRetry={() => void query.refetch()}
          columns={columns}
          sort={tableSort}
          onSortChange={setTableSort}
          minWidth={980}
          horizontalScroll
          infinite
          cardsInfinite
          hasMore={visible.length < filtered.length}
          onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          pageSize={PAGE_SIZE}
          totalCount={filtered.length}
          renderCard={(r) => (
            <div
              className={cn(
                "space-y-3 rounded-2xl border bg-card p-3.5 shadow-xs",
                r.isNegative ? "border-rose-500/30" : "border-border",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <CustomerCell row={r} />
                <KindChip row={r} />
              </div>
              <ItemCell row={r} />
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/40 p-2.5">
                <div>
                  <div className="text-[10px] text-muted-foreground">الكمية</div>
                  <QtyCell row={r} />
                </div>
                <div className="text-end">
                  <div className="text-[10px] text-muted-foreground">الرصيد بعد الحركة</div>
                  <BalanceCell row={r} />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <VortexDateBadge date={r.createdAt} size="sm" />
                {r.docNumber ? (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-foreground">
                    {r.docNumber}
                    <CopyNumberButton value={r.docNumber} />
                  </span>
                ) : null}
              </div>
            </div>
          )}
          renderListRow={(r) => (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-muted/40">
              <div className="flex min-w-56 items-center gap-3">
                <CustomerCell row={r} />
              </div>
              <ItemCell row={r} />
              <KindChip row={r} />
              <QtyCell row={r} />
              <BalanceCell row={r} />
            </div>
          )}
          empty={{
            icon: <Warehouse />,
            title: "لا توجد حركات أمانات مطابقة",
            description: "عدّل الفلاتر أو سجّل استلاماً أو تسليماً ليظهر هنا.",
          }}
        />
      </div>
    </ModuleGuard>
  );
}
