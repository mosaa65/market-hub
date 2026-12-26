/**
 * /milling/operations — سجل عمليات الطحن (سندات الطحن والتشغيل).
 *
 * بنفس هوية سجلات الاستلام والتسليم وفواتير المبيعات: بطاقات إجماليات، شريط
 * أدوات موحّد (بحث/فلترة/ترتيب/تبديل العرض)، فلترة سريعة، جدول/بطاقات/قائمة،
 * رقم السند ملوّن مع شارة النسخة وزر النسخ والتاريخ والوقت في نفس العمود،
 * لوحة تفاصيل، تعديل في شاشة الطحن، عكس الطحنة، وطباعة.
 */
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cog,
  Wheat,
  PackageCheck,
  Percent,
  Wallet,
  Plus,
  Eye,
  Printer,
  Pencil,
  Undo2,
  Building2,
  Scale,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { useAuth } from "@/lib/auth";
import { ModuleGuard, useModules } from "@/lib/modules";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { useBreakpoint } from "@/design/breakpoints";
import { VortexMetricCard, VortexDateBadge } from "@/components/vortex-ui";
import { type DataTableColumn } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsFilterPanel, RecordsSortPanel } from "@/components/ui/records-panels";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import {
  applyFilters,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { partyFilterOptions, partyPicker } from "@/components/ui/filter-option-presets";
import { IconButton } from "@/components/ui/icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { CopyNumberButton, VoucherRevisionBadge } from "@/components/vouchers/voucher-display";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import {
  fetchMillingOperations,
  reverseMillingOperation,
  type MillingOperationRecord,
  fetchMillingOperationPackaging,
} from "@/lib/milling/custody";
import {
  MillingOperationDetailsSheet,
  fmtQty,
  millingOperationStatus,
  yieldTone,
} from "@/components/milling/milling-operation-details-sheet";

export const Route = createFileRoute("/_app/milling/operations")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { highlight?: string; customerId?: string } => ({
    highlight: typeof search.highlight === "string" ? search.highlight : undefined,
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
  }),
  head: () => ({ meta: [{ title: "سجل عمليات الطحن — فورتكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="milling_operations">
      <MillingOperationsPage />
    </ModuleGuard>
  ),
});

const QUERY_KEY = ["milling", "operations-register"] as const;
type StatusTab = "all" | "posted" | "edited" | "reversed" | "low_yield";

function MillingOperationsPage() {
  const { highlight, customerId: searchCustomerId } = useSearch({
    from: "/_app/milling/operations",
  });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const canEdit = hasRole("accountant");
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [viewMode, setViewMode] = usePersistedViewMode("milling-operations", "table");
  const [sortKey, setSortKey] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [filters, setFilters] = useState<FilterValues>({});
  const [selected, setSelected] = useState<MillingOperationRecord | null>(null);
  const [revisionsTarget, setRevisionsTarget] = useState<MillingOperationRecord | null>(null);
  const [reverseTarget, setReverseTarget] = useState<MillingOperationRecord | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);

  const {
    data: rows = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => fetchMillingOperations(),
    staleTime: 30_000,
  });

  useMillingRealtime({
    queryKey: QUERY_KEY,
    onDocumentChange: () => {
      void refetch();
    },
  });

  // فتح تفاصيل السند تلقائياً عند القدوم من البحث أو بعد التعديل
  useEffect(() => {
    if (!highlight || rows.length === 0) return;
    const match = rows.find((r) => r.operation_number === highlight);
    if (match) setSelected(match);
  }, [highlight, rows]);

  // مزامنة اللوحة المفتوحة مع أحدث بيانات بعد التحديث
  useEffect(() => {
    if (!selected) return;
    const fresh = rows.find((r) => r.id === selected.id);
    if (fresh && fresh !== selected) setSelected(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const isLowYield = (r: MillingOperationRecord) =>
    !r.reversed_at && r.yield_pct != null && r.yield_pct < 85;

  const metrics = useMemo(() => {
    const active = rows.filter((r) => !r.reversed_at);
    const grainKg = active.reduce((s, r) => s + r.grain_kg, 0);
    const outputKg = active.reduce((s, r) => s + r.output_kg, 0);
    const lossKg = active.reduce((s, r) => s + r.loss_kg, 0);
    const cost = active.reduce((s, r) => s + r.total_cost, 0);
    return {
      total: rows.length,
      active: active.length,
      posted: rows.filter((r) => millingOperationStatus(r).key === "posted").length,
      edited: rows.filter((r) => millingOperationStatus(r).key === "edited").length,
      reversed: rows.filter((r) => r.reversed_at).length,
      lowYield: rows.filter(isLowYield).length,
      grainKg,
      outputKg,
      lossKg,
      cost,
      yieldPct: grainKg > 0 ? (outputKg / grainKg) * 100 : null,
    };
  }, [rows]);

  const warehouses = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.warehouse_id, r.warehouse_name);
    return [...m.entries()];
  }, [rows]);

  /** عملاء العمليات المعروضة — لفلتر العميل بالأفاتار الدائري. */
  const filterCustomers = useMemo(() => {
    const map = new Map<string, { id: string; name: string; phone?: string | null }>();
    for (const r of rows) {
      if (r.customer_id && !map.has(r.customer_id)) {
        map.set(r.customer_id, {
          id: r.customer_id,
          name: r.customer_name,
          phone: r.customer_phone,
        });
      }
    }
    return Array.from(map.values());
  }, [rows]);

  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "state",
        label: "حالة السند",
        type: "select",
        options: [
          { value: "posted", label: "معتمدة ومرحّلة" },
          { value: "edited", label: "معدّلة" },
          { value: "reversed", label: "معكوسة" },
        ],
      },
      {
        key: "source",
        label: "مصدر العملية",
        type: "select",
        options: [
          { value: "direct", label: "طحن مباشر" },
          { value: "service", label: "ضمن مستند خدمة" },
        ],
      },
    ];
    if (filterCustomers.length) {
      defs.push({
        key: "customer_id",
        label: "العميل",
        type: "select",
        options: partyFilterOptions(filterCustomers, "customer", true),
        picker: partyPicker("customer", true),
      });
    }
    if (hasMultiWarehouse && warehouses.length > 1) {
      defs.push({
        key: "warehouse",
        label: "المستودع",
        type: "select",
        options: warehouses.map(([value, label]) => ({ value, label })),
      });
    }
    defs.push({ key: "date", label: "تاريخ السند", type: "date-range" });
    return defs;
  }, [hasMultiWarehouse, warehouses, filterCustomers]);

  const sortOptions: SortOption[] = [
    { value: "", label: "الافتراضي (الأحدث)" },
    { value: "created_at", label: "تاريخ السند" },
    { value: "operation_number", label: "رقم السند" },
    { value: "customer", label: "اسم العميل" },
    { value: "grain_kg", label: "الحبوب المطحونة" },
    { value: "yield_pct", label: "نسبة الاستخلاص" },
    { value: "total_cost", label: "تكلفة التشغيل" },
  ];

  const filteredRows = useMemo(() => {
    const q = search.trim();
    const base = rows.filter((r) => {
      if (searchCustomerId && r.customer_id !== searchCustomerId) return false;
      if (statusTab === "low_yield" && !isLowYield(r)) return false;
      if (
        statusTab !== "all" &&
        statusTab !== "low_yield" &&
        millingOperationStatus(r).key !== statusTab
      )
        return false;
      if (!q) return true;
      const hay = [
        r.operation_number,
        r.customer_name,
        r.customer_phone ?? "",
        r.warehouse_name,
        r.milling_document_number ?? "",
        ...r.grains.map((g) => g.item_name),
        ...r.outputs.map((o) => o.item_name),
      ].join(" ");
      return fuzzyMatch(hay, q);
    });
    return applyFilters(
      base,
      filters,
      {
        state: (r) => millingOperationStatus(r).key,
        source: (r) => (r.milling_document_id ? "service" : "direct"),
        customer_id: (r) => r.customer_id,
        warehouse: (r) => r.warehouse_id,
      },
      { dateAccessors: { date: (r) => r.created_at } },
    );
  }, [rows, search, statusTab, filters, searchCustomerId]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    const numeric = ["grain_kg", "yield_pct", "total_cost", "created_at"].includes(sortKey);
    const dir = numeric ? -1 : 1;
    const valueOf = (r: MillingOperationRecord): string | number => {
      switch (sortKey) {
        case "created_at":
          return new Date(r.created_at).getTime();
        case "customer":
          return r.customer_name;
        case "grain_kg":
          return r.grain_kg;
        case "yield_pct":
          return r.yield_pct ?? -1;
        case "total_cost":
          return r.total_cost;
        default:
          return r.operation_number;
      }
    };
    return [...filteredRows].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
      return String(av).localeCompare(String(bv), "ar") * dir;
    });
  }, [filteredRows, sortKey]);

  const activeFilterCount = Object.values(filters).filter((v) => {
    if (v == null) return false;
    if (typeof v === "string") return v !== "";
    return Boolean(v.from || v.to);
  }).length;

  const canModify = (r: MillingOperationRecord) =>
    canEdit && !r.reversed_at && !r.milling_document_id;

  const handleEdit = (r: MillingOperationRecord) => {
    setSelected(null);
    void navigate({ to: "/milling/milling", search: { editId: r.operation_number } as any });
  };

  const handleOpenServiceDoc = (r: MillingOperationRecord) => {
    if (!r.milling_document_id) return;
    void navigate({
      to: "/milling/intake-records",
      search: { customerId: r.customer_id ?? undefined } as any,
    });
  };

  const handlePrint = async (r: MillingOperationRecord) => {
    const packaging = await fetchMillingOperationPackaging(
      r.operation_number,
      !!r.reversed_at,
    ).catch(() => []);
    setPrintDoc({
      docType: "mill_document",
      id: r.id,
      title: "سند طحن وتشغيل",
      number: r.operation_number,
      revision: r.revision_count,
      relatedRef: r.milling_document_number ? `مستند خدمة ${r.milling_document_number}` : undefined,
      date: r.created_at,
      partyLabel: "العميل:",
      partyName: r.customer_name,
      partyPhone: r.customer_phone || undefined,
      warehouse: r.warehouse_name,
      movementType: "طحن حبوب أمانات",
      status: millingOperationStatus(r).label,
      lines: [
        ...r.grains.map((g) => ({
          product: `حبوب مصروفة: ${g.item_name}`,
          qty: g.bags || g.kg,
          unit: g.bags ? "" : "كجم",
          code: g.item_sku || undefined,
          note: `${fmtQty(g.kg)} كجم`,
        })),
        ...r.outputs.map((o) => ({
          product: `ناتج: ${o.item_name}`,
          qty: o.bags || o.kg,
          unit: o.bags ? "" : "كجم",
          code: o.item_sku || undefined,
          note: `${fmtQty(o.kg)} كجم`,
        })),
        ...packaging.map((p) => ({
          product:
            p.direction === "RECEIVED"
              ? `أكياس مستلمة من العميل: ${p.product_name}`
              : `مواد تعبئة${p.billing === "INCLUDED" ? " (ضمن الخدمة)" : ""}: ${p.product_name}`,
          qty: p.quantity,
          unit: "",
          note:
            p.billing === "INCLUDED"
              ? undefined
              : `${p.direction === "RECEIVED" ? "خصم " : ""}${money(p.line_total)}`,
        })),
      ],
      notes:
        [
          `الاستخلاص: ${r.yield_pct == null ? "—" : r.yield_pct.toFixed(1) + "%"} — الفاقد: ${fmtQty(r.loss_kg)} كجم`,
          r.notes,
        ]
          .filter(Boolean)
          .join(" — ") || undefined,
      options: { showFinancialDetails: false, showBarcode: true, showSignatures: true },
    } as UnifiedDocumentData);
  };

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!reverseTarget) throw new Error("لا يوجد سند محدد");
      return reverseMillingOperation(reverseTarget.operation_number, reverseReason);
    },
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر عكس الطحنة");
        return;
      }
      toast.success(
        `تم عكس الطحنة ${reverseTarget?.operation_number} — أُعيد ${fmtQty(res.data?.grainsReturnedKg ?? 0)} كجم حبوب للأمانة`,
      );
      setReverseTarget(null);
      setReverseReason("");
      void qc.invalidateQueries({ queryKey: ["milling"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  const renderStatus = (r: MillingOperationRecord) => {
    const s = millingOperationStatus(r);
    const Icon = s.icon;
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold",
          s.tone,
        )}
      >
        <Icon className="size-3" />
        {s.label}
      </span>
    );
  };

  const renderNumberCell = (r: MillingOperationRecord, size: "sm" | "md" = "sm") => (
    <div className="flex min-w-0 flex-col gap-1 py-0.5">
      <div
        className={cn(
          "flex items-center gap-1 font-mono font-bold text-primary",
          size === "sm" ? "text-xs" : "text-sm",
          r.reversed_at && "line-through decoration-rose-500/60",
        )}
      >
        <span className="truncate">{r.operation_number}</span>
        <VoucherRevisionBadge
          revision={r.revision_count}
          onClick={(e) => {
            e.stopPropagation();
            setRevisionsTarget(r);
          }}
        />
        <CopyNumberButton value={r.operation_number} />
      </div>
      <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
    </div>
  );

  const renderActions = (r: MillingOperationRecord) => (
    <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        ariaLabel="طباعة"
        icon={<Printer />}
        round
        onClick={() => handlePrint(r)}
      />
      {canModify(r) && (
        <>
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            ariaLabel="تعديل في شاشة الطحن"
            icon={<Pencil className="text-amber-500" />}
            round
            onClick={() => handleEdit(r)}
          />
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            ariaLabel="عكس الطحنة"
            icon={<Undo2 className="text-rose-500" />}
            round
            onClick={() => setReverseTarget(r)}
          />
        </>
      )}
      <IconButton
        size="sm"
        variant="ghost"
        tooltip
        ariaLabel="عرض التفاصيل"
        icon={<Eye />}
        round
        onClick={() => setSelected(r)}
      />
    </div>
  );

  const itemsSummary = (lines: MillingOperationRecord["grains"]) =>
    Array.from(new Set(lines.map((l) => l.item_name))).join("، ");

  const columns: DataTableColumn<MillingOperationRecord>[] = [
    {
      key: "operation_number",
      header: "رقم السند",
      width: "w-[190px]",
      cell: (r) => renderNumberCell(r),
    },
    {
      key: "customer",
      header: "العميل",
      width: "w-[190px]",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2">
          <PartyAvatar name={r.customer_name} className="size-8" />
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-foreground">{r.customer_name}</div>
            {r.customer_phone ? (
              <div className="font-mono text-[10px] text-muted-foreground" dir="ltr">
                {toSystemDigits(r.customer_phone)}
              </div>
            ) : (
              <div className="truncate text-[10px] text-muted-foreground">{r.warehouse_name}</div>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "grains",
      header: "الحبوب المصروفة",
      cell: (r) => (
        <div className="text-xs">
          <span className="font-mono font-bold text-amber-600 tabular-nums dark:text-amber-400">
            {fmtQty(r.grain_kg)} كجم
          </span>
          {r.grain_bags > 0 && (
            <span className="text-[11px] text-muted-foreground"> ({fmtQty(r.grain_bags)})</span>
          )}
          <div className="max-w-[200px] truncate text-[10px] text-muted-foreground">
            {itemsSummary(r.grains)}
          </div>
        </div>
      ),
    },
    {
      key: "outputs",
      header: "النواتج",
      cell: (r) => (
        <div className="text-xs">
          <span className="font-mono font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
            {fmtQty(r.output_kg)} كجم
          </span>
          {r.output_bags > 0 && (
            <span className="text-[11px] text-muted-foreground"> ({fmtQty(r.output_bags)})</span>
          )}
          <div className="max-w-[200px] truncate text-[10px] text-muted-foreground">
            {itemsSummary(r.outputs)}
          </div>
        </div>
      ),
    },
    {
      key: "yield",
      header: "الاستخلاص / الفاقد",
      width: "w-[130px]",
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5 text-xs">
          <span className={cn("font-mono font-bold tabular-nums", yieldTone(r.yield_pct))}>
            {r.yield_pct == null ? "—" : `${toSystemDigits(r.yield_pct.toFixed(1))}%`}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            فاقد {fmtQty(r.loss_kg)} كجم
          </span>
        </div>
      ),
    },
    {
      key: "cost",
      header: "تكلفة التشغيل",
      width: "w-[130px]",
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <span className="font-mono text-xs font-bold tabular-nums text-foreground">
            {toSystemDigits(money(r.total_cost))}
          </span>
          <span className="text-[10px] text-muted-foreground">
            وقود {toSystemDigits(money(r.diesel_total_cost))}
          </span>
        </div>
      ),
    },
    { key: "status", header: "الحالة", width: "w-[140px]", cell: (r) => renderStatus(r) },
    {
      key: "actions",
      header: "الإجراءات",
      align: "end",
      width: "w-[150px]",
      cell: (r) => renderActions(r),
    },
  ];

  return (
    <div className="min-w-0 flex-1 space-y-6 pb-12" dir="rtl">
      <PageHeader
        title="سجل عمليات الطحن"
        subtitle="أرشيف سندات الطحن والتشغيل: الحبوب المصروفة من أمانات العملاء والنواتج المستخرجة ونسب الاستخلاص والفاقد وتكاليف الوقود والعمالة، مع التعديل والعكس والطباعة"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/milling/milling"
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3.5 text-xs font-bold text-primary-foreground shadow-xs transition hover:bg-primary/90"
            >
              <Plus className="size-4" />
              <span>عملية طحن جديدة</span>
            </Link>
            <Link
              to="/milling/intake-records"
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted"
            >
              <Wheat className="size-4 text-amber-500" />
              <span>سجلات الاستلام</span>
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <VortexMetricCard
          currency={false}
          title="عمليات الطحن"
          value={toSystemDigits(metrics.active)}
          subtitle={`${toSystemDigits(metrics.edited)} معدّلة · ${toSystemDigits(metrics.reversed)} معكوسة`}
          icon={<Cog className="size-4" />}
          tone="default"
        />
        <VortexMetricCard
          currency={false}
          title="الحبوب المطحونة"
          value={`${fmtQty(metrics.grainKg)}`}
          subtitle="كجم مصروفة من الأمانات"
          icon={<Wheat className="size-4 text-amber-500" />}
          tone="warning"
        />
        <VortexMetricCard
          currency={false}
          title="النواتج المستخرجة"
          value={`${fmtQty(metrics.outputKg)}`}
          subtitle={`كجم · فاقد ${fmtQty(metrics.lossKg)} كجم`}
          icon={<PackageCheck className="size-4 text-emerald-500" />}
          tone="success"
        />
        <VortexMetricCard
          currency={false}
          title="متوسط الاستخلاص"
          value={metrics.yieldPct == null ? "—" : `${toSystemDigits(metrics.yieldPct.toFixed(1))}%`}
          subtitle={`${toSystemDigits(metrics.lowYield)} عملية استخلاص منخفض`}
          icon={<Percent className="size-4 text-sky-500" />}
          tone={metrics.lowYield > 0 ? "danger" : "info"}
        />
        <VortexMetricCard
          title="تكاليف التشغيل"
          value={toSystemDigits(money(metrics.cost))}
          subtitle="وقود + عمالة مباشرة"
          icon={<Wallet className="size-4 text-primary" />}
          tone="default"
        />
      </div>

      <RecordsView<MillingOperationRecord>
        toolbar={
          <div className="pt-2 sm:pt-3.5">
            <RecordsToolbar
              sticky={false}
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="بحث برقم السند / العميل / الهاتف / الصنف…"
              resultCount={sortedRows.length}
              searchLoading={isRefetching && !isLoading}
              filterLabel="فلترة"
              activeFilterCount={activeFilterCount}
              onFilterOpen={() => setFiltersOpen(true)}
              onClearFilters={() => setFilters({})}
              sortActive={Boolean(sortKey)}
              sortLabel="ترتيب"
              onSortOpen={() => setSortOpen(true)}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
            >
              <QuickFilterBar
                value={statusTab}
                onChange={(id) => setStatusTab(id as StatusTab)}
                ariaLabel="فلترة سندات الطحن السريعة"
                items={[
                  { id: "all", label: "الكل", count: metrics.total, tone: "primary" },
                  { id: "posted", label: "معتمدة", count: metrics.posted, tone: "success" },
                  { id: "edited", label: "معدّلة", count: metrics.edited, tone: "warning" },
                  { id: "reversed", label: "معكوسة", count: metrics.reversed, tone: "danger" },
                  {
                    id: "low_yield",
                    label: "استخلاص منخفض",
                    count: metrics.lowYield,
                    tone: "info",
                  },
                ]}
              />
            </RecordsToolbar>
            <RecordsFilterPanel
              open={filtersOpen}
              onClose={() => setFiltersOpen(false)}
              definitions={filterDefinitions}
              values={filters}
              onSubmit={(next) => {
                setFilters(next);
                setFiltersOpen(false);
              }}
            />
            <RecordsSortPanel
              open={sortOpen}
              onClose={() => setSortOpen(false)}
              options={sortOptions}
              value={sortKey}
              onSubmit={(value) => {
                setSortKey(value);
                setSortOpen(false);
              }}
            />
          </div>
        }
        viewMode={viewMode}
        cardsGridClassName="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-4"
        rows={sortedRows}
        loading={isLoading}
        columns={columns}
        minWidth={1180}
        horizontalScroll={tableUsesHorizontalScroll}
        getRowId={(r) => r.id}
        onRowClick={(r) => setSelected(r)}
        renderCard={(r) => {
          const s = millingOperationStatus(r);
          return (
            <div
              key={r.id}
              onClick={() => setSelected(r)}
              className="card-mullak group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-border/80 bg-card p-5 transition-all duration-200 hover:border-primary/50 hover:shadow-md"
            >
              <span className={cn("absolute inset-y-0 start-0 w-1", s.strip)} aria-hidden />
              <div>
                <div className="mb-3 flex flex-col items-stretch gap-2 border-b border-border/60 pb-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary/10 text-primary shadow-2xs">
                      <Cog className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">{renderNumberCell(r)}</div>
                  </div>
                  <div className="flex min-w-0 justify-start">{renderStatus(r)}</div>
                </div>
                <div className="flex items-center gap-2.5">
                  <PartyAvatar name={r.customer_name} className="size-9" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-foreground">
                      {r.customer_name}
                    </div>
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Building2 className="size-3" />
                      {r.warehouse_name}
                    </div>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-2">
                    <div className="text-[10px] text-muted-foreground">حبوب</div>
                    <div className="font-mono text-xs font-black text-amber-600 dark:text-amber-400">
                      {fmtQty(r.grain_kg)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-2">
                    <div className="text-[10px] text-muted-foreground">نواتج</div>
                    <div className="font-mono text-xs font-black text-emerald-600 dark:text-emerald-400">
                      {fmtQty(r.output_kg)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-surface-2/50 p-2">
                    <div className="text-[10px] text-muted-foreground">استخلاص</div>
                    <div className={cn("font-mono text-xs font-black", yieldTone(r.yield_pct))}>
                      {r.yield_pct == null ? "—" : `${toSystemDigits(r.yield_pct.toFixed(1))}%`}
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                <div>
                  <div className="text-[10px] text-muted-foreground">تكلفة التشغيل</div>
                  <div className="font-mono text-sm font-bold text-foreground">
                    {toSystemDigits(money(r.total_cost))}
                  </div>
                </div>
                {renderActions(r)}
              </div>
            </div>
          );
        }}
        renderListRow={(r) => {
          const s = millingOperationStatus(r);
          return (
            <div
              key={r.id}
              onClick={() => setSelected(r)}
              className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 overflow-hidden rounded-2xl border border-border/80 bg-card p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:flex-row sm:items-center sm:p-4"
            >
              <span className={cn("absolute inset-y-0 start-0 w-1", s.strip)} aria-hidden />
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <PartyAvatar name={r.customer_name} className="size-11 text-sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {renderNumberCell(r, "md")}
                    {renderStatus(r)}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="font-bold text-foreground">{r.customer_name}</span>
                    <span className="text-amber-600 dark:text-amber-400">
                      <Wheat className="me-0.5 inline size-3" />
                      {fmtQty(r.grain_kg)} كجم
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      <PackageCheck className="me-0.5 inline size-3" />
                      {fmtQty(r.output_kg)} كجم
                    </span>
                    <span>
                      <Scale className="me-0.5 inline size-3" />
                      فاقد {fmtQty(r.loss_kg)}
                    </span>
                    <span>
                      <Building2 className="me-0.5 inline size-3" />
                      {r.warehouse_name}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                <div className="min-w-[110px] text-start sm:text-end">
                  <div className="text-[10px] text-muted-foreground">التكلفة · الاستخلاص</div>
                  <div className="font-mono text-sm font-bold text-foreground">
                    {toSystemDigits(money(r.total_cost))}
                  </div>
                  <div
                    className={cn("font-mono text-[10px] font-semibold", yieldTone(r.yield_pct))}
                  >
                    {r.yield_pct == null ? "—" : `${toSystemDigits(r.yield_pct.toFixed(1))}%`}
                  </div>
                </div>
                {renderActions(r)}
              </div>
            </div>
          );
        }}
      />

      <MillingOperationDetailsSheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        record={selected}
        canEdit={canEdit}
        onEdit={handleEdit}
        onReverse={(r) => setReverseTarget(r)}
        onPrint={handlePrint}
        onViewRevisions={(r) => setRevisionsTarget(r)}
        onOpenServiceDocument={handleOpenServiceDoc}
      />

      <InvoiceRevisionsDrawer
        open={Boolean(revisionsTarget)}
        onOpenChange={(open) => {
          if (!open) setRevisionsTarget(null);
        }}
        type="milling_operation"
        invoiceId={revisionsTarget?.operation_number ?? null}
        invoiceNumber={revisionsTarget?.operation_number}
      />

      <Dialog
        open={Boolean(reverseTarget)}
        onOpenChange={(open) => {
          if (!open && !reverseMutation.isPending) {
            setReverseTarget(null);
            setReverseReason("");
          }
        }}
      >
        <DialogContent dir="rtl" className="sm:max-w-md">
          <DialogHeader className="text-start">
            <DialogTitle className="flex items-center gap-2">
              <Undo2 className="size-5 text-rose-500" />
              عكس الطحنة {reverseTarget?.operation_number}
            </DialogTitle>
            <DialogDescription>
              سيتم إرجاع {fmtQty(reverseTarget?.grain_kg ?? 0)} كجم حبوب إلى أمانة العميل وسحب{" "}
              {fmtQty(reverseTarget?.output_kg ?? 0)} كجم نواتج، وإعادة الوقود للمخزون وعكس قيود
              التكاليف. لا يمكن التراجع عن العكس.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="سبب العكس (إلزامي)"
            rows={3}
          />
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              onClick={() => reverseMutation.mutate()}
              disabled={reverseReason.trim().length < 3 || reverseMutation.isPending}
              className="gap-2 bg-rose-600 text-white hover:bg-rose-700"
            >
              {reverseMutation.isPending ? (
                <RefreshCw className="size-4 animate-spin" />
              ) : (
                <Undo2 className="size-4" />
              )}
              تأكيد العكس
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setReverseTarget(null);
                setReverseReason("");
              }}
              disabled={reverseMutation.isPending}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LuxuryPrintPreviewModal
        open={Boolean(printDoc)}
        onClose={() => setPrintDoc(null)}
        doc={printDoc}
        documentType="mill"
        title={printDoc?.title}
      />
    </div>
  );
}
