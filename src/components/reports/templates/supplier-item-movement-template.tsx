/**
 * Vortex ERP — قالب تقرير حركة الموردين والأصناف.
 *
 * ثلاثة عروض: حسب المورد (جدول لكل مورد مع إجمالي)، جدول مسطح، وفحوص المطابقة.
 * النقر على صف يفتح المستندات الأصلية خلفه. التكلفة والهامش محذوفان من الخادم لمن لا يملك الصلاحية.
 */
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Layers,
  ListTree,
  ShieldCheck,
  Table2,
} from "lucide-react";
import { BASE_CURRENCY_SYMBOL } from "@/lib/reports/execution/contract";
import type { ReportColumnDefinition, ReportDefinition } from "@/lib/reports/types";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import {
  executeSupplierItemMovementDetail,
  executeSupplierItemMovementReport,
} from "@/lib/reports/report-execution.functions";
import { isCostColumn } from "@/lib/reports/cost-visibility";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import { useCanViewReportCost } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { withCurrencySymbol } from "@/lib/format";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { formatBusinessDateTime } from "@/lib/time/business-date";
import type { ReportKpi } from "@/lib/reports/report-kpis";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportKpiCards } from "../shared/report-kpi-cards";
import { ReportLayout } from "../shared/report-layout";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { useReportUrlState } from "../shared/use-report-url-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Ltr } from "@/components/ltr-value";

type LinkScope = "period" | "all_time";
type Attribution = "all" | "exclusive" | "shared";
type StockState = "all" | "in_stock" | "zero" | "negative";
type Activity = "all" | "with_sales" | "no_sales" | "uncosted";

const FLAG_LABELS: Record<string, string> = {
  MULTI_CURRENCY: "عملة أجنبية",
  NO_PURCHASES_IN_PERIOD: "بلا مشتريات في الفترة",
  NO_SALES: "بلا مبيعات",
  NEGATIVE_STOCK: "رصيد سالب",
  SALES_EXCEED_SUPPLY: "المبيعات أكبر من المشتريات",
  UNCOSTED_SALES: "مبيعات بلا تكلفة",
  SHARED_ITEM: "صنف مشترك",
  INACTIVE_SUPPLIER: "مورد موقوف",
};
const DOC_LABELS: Record<string, string> = {
  purchase: "فاتورة شراء",
  purchase_return: "مرتجع شراء",
  sale: "فاتورة بيع",
  sales_return: "مرتجع بيع",
};

function kpi(
  key: string,
  label: string,
  value: unknown,
  kind: ReportKpi["kind"],
  tone: ReportKpi["tone"],
  hint?: string,
): ReportKpi {
  const n = typeof value === "number" && Number.isFinite(value) ? value : null;
  return {
    key,
    label,
    kind,
    tone,
    value: n,
    previous: null,
    changePct: null,
    direction: "neutral",
    isPositive: true,
    hint,
  };
}
const fmt = (v: unknown, max = 2) =>
  v === null || v === undefined || !Number.isFinite(Number(v))
    ? "—"
    : toSystemDigits(formatAmountNumber(Number(v), { maxDecimals: max }));

function Select<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: Array<[T, string]>;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <select
        className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SupplierItemMovementTemplate({ definition }: { definition: ReportDefinition }) {
  const { state: url } = useReportUrlState();
  const canViewCostUi = useCanViewReportCost();
  const company = useReportCompanyInfo();
  const currencySymbol = company.currencySymbol || BASE_CURRENCY_SYMBOL;

  const [linkScope, setLinkScope] = useState<LinkScope>("period");
  const [attribution, setAttribution] = useState<Attribution>("all");
  const [stockState, setStockState] = useState<StockState>("all");
  const [activity, setActivity] = useState<Activity>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [tab, setTab] = useState("grouped");
  const [detailRow, setDetailRow] = useState<Record<string, any> | null>(null);

  const filters = useMemo(
    () => ({
      startDate: url.from || undefined,
      endDate: url.to || undefined,
      supplierIds: url.supplierIds.length ? url.supplierIds : undefined,
      productIds: url.productIds.length ? url.productIds : undefined,
      warehouseIds: url.warehouseIds.length ? url.warehouseIds : undefined,
      categoryIds: url.categoryIds.length ? url.categoryIds : undefined,
      search: url.search || undefined,
      linkScope,
      attribution,
      stockState,
      activity,
    }),
    [url, linkScope, attribution, stockState, activity],
  );

  const reportQ = useQuery({
    queryKey: ["supplier-item-movement", filters, page, pageSize],
    queryFn: () =>
      executeSupplierItemMovementReport({
        data: { reportId: definition.id, filters, pagination: { page, pageSize } },
      }) as Promise<any>,
    placeholderData: (prev) => prev,
  });
  const data = reportQ.data;
  const canViewCost = Boolean(data?.canViewCost ?? canViewCostUi);
  const rows: Record<string, any>[] = data?.rows ?? [];
  const suppliers: Record<string, any>[] = data?.suppliers ?? [];
  const totals: Record<string, any> = data?.totals ?? {};
  const checks: Array<Record<string, any>> = data?.checks ?? [];
  const totalSuppliers: number = data?.totalSuppliers ?? 0;

  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, definition.columns),
    [definition],
  );
  const [visibility, setVisibility] = useState<Record<string, boolean>>(() =>
    defaultVisibility(columnRegistry),
  );
  const allowedColumns = useMemo(
    () => definition.columns.filter((c) => canViewCost || !isCostColumn(c.key)),
    [definition.columns, canViewCost],
  );
  const visibleColumns = useMemo(
    () => allowedColumns.filter((c) => visibility[c.key] !== false),
    [allowedColumns, visibility],
  );
  const groupColumns = useMemo(
    () => visibleColumns.filter((c) => c.key !== "supplier_name"),
    [visibleColumns],
  );

  const rowsBySupplier = useMemo(() => {
    const m = new Map<string, Record<string, any>[]>();
    for (const r of rows) {
      const list = m.get(r.supplier_key) ?? [];
      list.push(r);
      m.set(r.supplier_key, list);
    }
    return m;
  }, [rows]);

  const kpis: ReportKpi[] = [
    kpi("supplierCount", "عدد الموردين", totals.supplierCount, "count", "primary"),
    kpi("itemCount", "عدد الأصناف", totals.itemCount, "count", "primary"),
    kpi("netPurchases", "صافي المشتريات", totals.netPurchaseValue, "money", "primary"),
    kpi(
      "netSales",
      "صافي المبيعات",
      totals.netSalesValue,
      "money",
      "primary",
      "كل صنف مرة واحدة حتى لو تعدد موردوه",
    ),
    ...(canViewCost
      ? [
          kpi("totalCogs", "تكلفة المبيعات الفعلية", totals.totalCogs, "money", "primary"),
          kpi("grossMargin", "مجمل الربح", totals.grossProfit, "money", "emerald"),
          kpi(
            "marginPercentage",
            "هامش الربح",
            totals.grossMarginPct,
            "percent",
            "emerald",
            "من المبيعات ذات التكلفة المعروفة فقط",
          ),
        ]
      : []),
    kpi("sharedItems", "أصناف مشتركة بين موردين", totals.sharedItemCount, "count", "amber"),
  ];

  const appliedFilters = useMemo(
    () => ({
      الفترة: url.from || url.to ? `${url.from || "البداية"} — ${url.to || "اليوم"}` : "كل الفترات",
      "نطاق الموردين": linkScope === "period" ? "المشترى منهم في الفترة" : "كل من اشترينا منهم",
    }),
    [url.from, url.to, linkScope],
  );
  const dateRangeText =
    url.from || url.to ? `${url.from || "البداية"} — ${url.to || "اليوم"}` : "كل الفترات";
  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition,
      rows,
      metrics: totals,
      appliedFilters,
      titleAr: definition.titleAr,
      dateRangeText,
      currencySymbol,
      costBasisNotice: "ACTUAL",
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    }),
    [definition, rows, totals, appliedFilters, dateRangeText, currencySymbol, visibleColumns],
  );
  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    const full = (await executeSupplierItemMovementReport({
      data: { reportId: definition.id, filters: { ...filters, forExport: true } },
    })) as any;
    return { ...exportPayload, rows: full.rows ?? [], metrics: full.totals ?? {} };
  }, [definition.id, filters, exportPayload]);

  const resetPage =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
    };

  const renderCell = (
    col: ReportColumnDefinition,
    row: Record<string, any>,
    fallback: React.ReactNode,
  ) => {
    if (col.key === "product_name") {
      const flags: string[] = row.flags ?? [];
      return (
        <div className="space-y-0.5">
          <div>{fallback}</div>
          {flags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {flags
                .filter((f) => f !== "SHARED_ITEM")
                .map((f) => (
                  <span
                    key={f}
                    className="rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[10px] text-amber-700 dark:text-amber-300"
                  >
                    {FLAG_LABELS[f] ?? f}
                  </span>
                ))}
            </div>
          )}
        </div>
      );
    }
    return fallback;
  };

  return (
    <ReportLayout
      definition={definition}
      companyName={company.companyName}
      costBasisNotice="ACTUAL"
      uncostedLines={totals.uncostedLines}
      exportPayload={exportPayload}
      loadFullExportPayload={loadFullExportPayload}
      toolbar={{
        filterSet: "supplier_items",
        showPeriod: true,
        showCompare: false,
        showSearch: true,
        searchPlaceholder: "ابحث باسم المورد أو الصنف أو الرمز",
        loading: reportQ.isFetching,
        columns: allowedColumns,
        columnVisibility: visibility,
        onChangeVisibility: setVisibility,
        onResetVisibility: () => setVisibility(defaultVisibility(columnRegistry)),
        visibleColumnsCount: visibleColumns.length,
      }}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Select
            label="الموردون"
            value={linkScope}
            onChange={resetPage(setLinkScope)}
            options={[
              ["period", "المشترى منهم في الفترة"],
              ["all_time", "كل من اشترينا منهم"],
            ]}
          />
          <Select
            label="الإسناد"
            value={attribution}
            onChange={resetPage(setAttribution)}
            options={[
              ["all", "الكل"],
              ["exclusive", "حصري"],
              ["shared", "مشترك"],
            ]}
          />
          <Select
            label="الرصيد"
            value={stockState}
            onChange={resetPage(setStockState)}
            options={[
              ["all", "الكل"],
              ["in_stock", "متوفر"],
              ["zero", "صفر"],
              ["negative", "سالب"],
            ]}
          />
          <Select
            label="النشاط"
            value={activity}
            onChange={resetPage(setActivity)}
            options={[
              ["all", "الكل"],
              ["with_sales", "عليه مبيعات"],
              ["no_sales", "بلا مبيعات"],
              ["uncosted", "مبيعات بلا تكلفة"],
            ]}
          />
        </div>
      }
      kpis={
        <ReportKpiCards kpis={kpis} currencySymbol={currencySymbol} loading={reportQ.isLoading} />
      }
    >
      {reportQ.isError ? (
        <ReportErrorState
          error={
            reportQ.error instanceof Error
              ? reportQ.error.message
              : "تعذّر تحميل تقرير حركة الموردين والأصناف"
          }
          onRetry={() => reportQ.refetch()}
        />
      ) : (
        <Tabs value={tab} onValueChange={setTab} dir="rtl" className="space-y-3">
          <TabsList className="grid w-full grid-cols-3 gap-1">
            <TabsTrigger value="grouped" className="gap-1.5 text-xs">
              <ListTree className="h-3.5 w-3.5" />
              حسب المورد
            </TabsTrigger>
            <TabsTrigger value="flat" className="gap-1.5 text-xs">
              <Table2 className="h-3.5 w-3.5" />
              جدول مسطح
            </TabsTrigger>
            <TabsTrigger value="checks" className="gap-1.5 text-xs">
              <ShieldCheck className="h-3.5 w-3.5" />
              المطابقة
            </TabsTrigger>
          </TabsList>

          {Number(totals.sharedItemCount) > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-sky-500/30 bg-sky-500/5 p-2 text-xs text-sky-800 dark:text-sky-200">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                فواتير البيع لا تحدد المورد. الصنف المشترى من أكثر من مورد يظهر بمبيعاته الكاملة تحت
                كل مورد مع وسم «مشترك»، ولا تُقسَّم مبيعاته تقديريًا. الإجمالي العام يحسب كل صنف مرة
                واحدة.
              </span>
            </div>
          )}

          <TabsContent value="grouped" className="space-y-3">
            {!reportQ.isLoading && suppliers.length === 0 ? (
              <ReportEmptyState
                title="لا توجد حركة مطابقة"
                description="جرّب توسيع الفترة أو إزالة بعض الفلاتر."
              />
            ) : (
              suppliers.map((s) => {
                const list = rowsBySupplier.get(s.supplier_key) ?? [];
                return (
                  <section key={s.supplier_key} className="rounded-lg border bg-card">
                    <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <Layers className="h-4 w-4 text-muted-foreground" />
                        {s.supplier_name}
                        {!s.supplier_is_active && (
                          <span className="text-xs font-normal text-muted-foreground">(موقوف)</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                        <span>الأصناف: {fmt(s.item_count, 0)}</span>
                        <span>صافي الشراء: {fmt(s.net_purchase_value)}</span>
                        <span>مبيعات الأصناف الحصرية: {fmt(s.exclusive_net_sales_value)}</span>
                        {canViewCost && s.exclusive_gross_profit !== undefined && (
                          <span>ربح الأصناف الحصرية: {fmt(s.exclusive_gross_profit)}</span>
                        )}
                        {s.shared_item_count > 0 && (
                          <span>مشتركة: {fmt(s.shared_item_count, 0)}</span>
                        )}
                      </div>
                    </header>
                    <ReportDataTable
                      columns={groupColumns}
                      rows={list}
                      loading={reportQ.isLoading}
                      currencySymbol={currencySymbol}
                      renderCell={renderCell}
                      onRowClick={setDetailRow}
                      trailingRows={[
                        {
                          key: `total-${s.supplier_key}`,
                          label: "إجمالي المورد",
                          values: {
                            purchase_qty: s.purchase_qty,
                            purchase_net: s.purchase_net,
                            purchase_tax: s.purchase_tax,
                            purchase_return_value: s.purchase_return_value,
                            net_purchase_value: s.net_purchase_value,
                          },
                        },
                      ]}
                    />
                  </section>
                );
              })
            )}
          </TabsContent>

          <TabsContent value="flat" className="space-y-3">
            <ReportDataTable
              columns={visibleColumns}
              rows={rows}
              loading={reportQ.isLoading}
              currencySymbol={currencySymbol}
              renderCell={renderCell}
              onRowClick={setDetailRow}
            />
          </TabsContent>

          <TabsContent value="checks" className="space-y-2">
            {checks.map((c) => (
              <div
                key={c.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"
              >
                <div className="flex items-center gap-2">
                  {c.informational ? (
                    <Info className="h-4 w-4 text-sky-600" />
                  ) : c.passed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  )}
                  <span>{c.label}</span>
                </div>
                <div className="flex gap-3 text-xs text-muted-foreground">
                  <span>المتوقع: {fmt(c.expected)}</span>
                  <span>الفعلي: {fmt(c.actual)}</span>
                  <span>الفرق: {fmt(c.difference)}</span>
                </div>
              </div>
            ))}
            <div className="rounded-md border p-2 text-xs text-muted-foreground">
              مبيعات أصناف لا مورد لها في النطاق: {fmt(totals.unlinkedSalesValue)} (
              {fmt(totals.unlinkedItemCount, 0)} صنف) — مبيعات بلا تكلفة محسوبة:{" "}
              {fmt(totals.uncostedLines, 0)} سطر
              {totals.uncostedNetSales !== undefined
                ? ` بقيمة ${fmt(totals.uncostedNetSales)}`
                : ""}{" "}
              — مستندات بعملة أجنبية: {fmt(totals.foreignCurrencyDocuments, 0)} (القيم معروضة
              بالعملة الأساسية {totals.baseCurrency ?? ""}).
            </div>
          </TabsContent>

          {tab !== "checks" && totalSuppliers > 0 && (
            <ReportPagination
              page={page}
              pageSize={pageSize}
              totalPages={Math.max(1, Math.ceil(totalSuppliers / pageSize))}
              totalRowCount={totalSuppliers}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
          )}
        </Tabs>
      )}

      <SupplierItemDetailDialog
        row={detailRow}
        filters={filters}
        canViewCost={canViewCost}
        onClose={() => setDetailRow(null)}
      />
    </ReportLayout>
  );
}

function SupplierItemDetailDialog({
  row,
  filters,
  canViewCost,
  onClose,
}: {
  row: Record<string, any> | null;
  filters: Record<string, any>;
  canViewCost: boolean;
  onClose: () => void;
}) {
  const detailQ = useQuery({
    enabled: Boolean(row),
    queryKey: [
      "supplier-item-movement-detail",
      row?.supplier_key,
      row?.product_id,
      filters.startDate,
      filters.endDate,
      filters.warehouseIds,
    ],
    queryFn: () =>
      executeSupplierItemMovementDetail({
        data: {
          filters: {
            startDate: filters.startDate,
            endDate: filters.endDate,
            warehouseIds: filters.warehouseIds,
          },
          supplierKey: row!.supplier_key,
          productId: row!.product_id,
        },
      }) as Promise<any>,
  });
  const docs: Array<Record<string, any>> = detailQ.data?.documents ?? [];
  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl" dir="rtl">
        <DialogHeader>
          <DialogTitle>
            {row?.product_name} — {row?.supplier_name}
          </DialogTitle>
          <DialogDescription>
            المستندات الأصلية خلف الصف. المشتريات ومرتجعاتها لهذا المورد فقط، والمبيعات ومرتجعاتها
            للصنف في كل الشركة
            {row?.attribution === "shared" ? " (الصنف مشترك بين أكثر من مورد)" : ""}.
          </DialogDescription>
        </DialogHeader>
        {detailQ.isLoading ? (
          <div className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</div>
        ) : docs.length === 0 ? (
          <div className="p-4 text-sm text-muted-foreground">
            لا توجد مستندات في الفترة المحددة.
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="p-1.5 text-right">النوع</th>
                  <th className="p-1.5 text-right">الرقم</th>
                  <th className="p-1.5 text-right">التاريخ</th>
                  <th className="p-1.5 text-right">العميل / الفاتورة الأصلية</th>
                  <th className="p-1.5 text-left">الكمية</th>
                  <th className="p-1.5 text-left">الصافي</th>
                  <th className="p-1.5 text-left">الضريبة</th>
                  {canViewCost && <th className="p-1.5 text-left">التكلفة الفعلية</th>}
                  <th className="p-1.5 text-left">العملة الأصلية</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d, i) => (
                  <tr key={`${d.kind}-${d.document_id}-${i}`} className="border-b">
                    <td className="p-1.5">{DOC_LABELS[d.kind] ?? d.kind}</td>
                    <td className="p-1.5">
                      <Ltr>{d.document_number ?? "—"}</Ltr>
                    </td>
                    <td className="p-1.5">
                      {d.created_at ? formatBusinessDateTime(d.created_at).date : "—"}
                    </td>
                    <td className="p-1.5">{d.party ?? d.related_invoice ?? "—"}</td>
                    <td className="p-1.5 text-left">{fmt(d.quantity, 4)}</td>
                    <td className="p-1.5 text-left">{fmt(d.net_value)}</td>
                    <td className="p-1.5 text-left">{fmt(d.tax)}</td>
                    {canViewCost && <td className="p-1.5 text-left">{fmt(d.cost)}</td>}
                    <td className="p-1.5 text-left">
                      {d.original_total != null && d.currency_code ? (
                        <Ltr>{withCurrencySymbol(fmt(d.original_total), d.currency_code)}</Ltr>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
