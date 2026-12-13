import { ModuleGuard, useModules } from "@/lib/modules";
import {
  createFileRoute,
  Link,
  useNavigate,
  useSearch,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeTable } from "@/lib/realtime";
import { money } from "@/lib/format";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import { usePaymentMethodOverrides } from "@/hooks/use-payment-methods";
import { PrimaryAction } from "@/components/ui/primary-action";
import { Eye, FileText, Plus, Printer, RotateCcw, Truck, Wallet } from "lucide-react";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import type { UnifiedDocumentData } from "@/lib/templates";
import { IconButton } from "@/components/ui/icon-button";
import {
  VortexDateBadge,
  VortexInvoiceDetailsSheet,
  VortexMetricCard,
  type VortexInvoiceItem,
} from "@/components/vortex-ui";
import { formatFormalDate } from "@/lib/format-preferences";
import { RecordsView } from "@/components/ui/records-view";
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
import {
  InvoiceDocumentStatusBadge,
  InvoiceDualStatusBadges,
  InvoicePaymentStatusBadge,
} from "@/components/invoices/invoice-status-badges";
import {
  type InvoiceReturnQuantitiesSummary,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import { fetchInvoiceReturnsAndSummary } from "@/lib/invoices/fetch-invoice-returns-summary";
import {
  normalizeLinkedInvoice,
  resolveReturnLinkedBreakdown,
  useReturnRegisterHighlight,
  type LinkedInvoiceSnapshot,
} from "@/lib/invoices/return-register-helpers";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";

export const Route = createFileRoute("/_app/sales-returns")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { invoiceId?: string; returnId?: string; highlightId?: string } => ({
    invoiceId: typeof search.invoiceId === "string" ? search.invoiceId : undefined,
    returnId: typeof search.returnId === "string" ? search.returnId : undefined,
    highlightId: typeof search.highlightId === "string" ? search.highlightId : undefined,
  }),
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

interface SalesReturn {
  id: string;
  invoice_id: string | null;
  return_number: string;
  customer_id: string | null;
  warehouse_id: string | null;
  subtotal: number;
  tax: number;
  total: number;
  refund_method: string | null;
  note: string | null;
  created_at: string;
  customers?: { name: string | null; phone?: string | null } | null;
  warehouses?: { name: string | null; name_ar: string | null } | null;
  sales_invoices?: LinkedInvoiceSnapshot | LinkedInvoiceSnapshot[] | null;
  linkedInvoiceReturns?: LinkedReturnSummaryRow[];
}

const SALES_RETURN_SELECT =
  "*, customers(name,phone), warehouses(name,name_ar), sales_invoices:sales_invoices!sales_returns_invoice_id_fkey(id,invoice_number,status,payment_status,subtotal,discount,tax,total,paid,payment_method,note,created_at,warehouse_id,cashbox_id,bank_account_id,revision_count,last_edited_at,last_edit_reason)";

function SalesReturnsPage() {
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const resolvedLang: "ar" | "en" = isRtl ? "ar" : "en";
  const qc = useQueryClient();
  const overrides = usePaymentMethodOverrides();
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const {
    invoiceId: searchInvoiceId,
    returnId: searchReturnId,
    highlightId: searchHighlightId,
  } = useSearch({ from: "/_app/sales-returns" });

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValues>({});
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [viewMode, setViewMode] = usePersistedViewMode("sales-returns", "table");
  const navigate = useNavigate();

  // Details sheet state
  const [detailReturn, setDetailReturn] = useState<SalesReturn | null>(null);
  const [detailItems, setDetailItems] = useState<VortexInvoiceItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailLinkedReturns, setDetailLinkedReturns] = useState<LinkedReturnSummaryRow[]>([]);
  const [detailReturnSummary, setDetailReturnSummary] =
    useState<InvoiceReturnQuantitiesSummary | null>(null);
  const [previewDoc, setPreviewDoc] = useState<UnifiedDocumentData | null>(null);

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
    queryKey: [
      "sales-returns",
      searchReturnId ?? "",
      searchInvoiceId ?? "",
      searchHighlightId ?? "",
    ],
    queryFn: async () => {
      const { data, error: qError } = await supabase
        .from("sales_returns")
        .select(SALES_RETURN_SELECT)
        .order("created_at", { ascending: false })
        .limit(100);
      if (qError) throw qError;

      const baseRows = (data ?? []) as unknown as SalesReturn[];
      const seenIds = new Set(baseRows.map((r) => r.id));

      // إذا حضر المستخدم من فاتورة أقدم من آخر 100 مرتجع نجلب السجل المستهدف مباشرة
      const explicitReturnId = searchReturnId || searchHighlightId;
      if (explicitReturnId && !seenIds.has(explicitReturnId)) {
        const { data: extraById } = await supabase
          .from("sales_returns")
          .select(SALES_RETURN_SELECT)
          .eq("id", explicitReturnId)
          .maybeSingle();
        if (extraById) {
          baseRows.unshift(extraById as unknown as SalesReturn);
          seenIds.add((extraById as { id: string }).id);
        }
      } else if (searchInvoiceId && !baseRows.some((r) => r.invoice_id === searchInvoiceId)) {
        const { data: extraByInv } = await supabase
          .from("sales_returns")
          .select(SALES_RETURN_SELECT)
          .eq("invoice_id", searchInvoiceId)
          .order("created_at", { ascending: false });
        for (const item of (extraByInv ?? []) as unknown as SalesReturn[]) {
          if (!seenIds.has(item.id)) {
            baseRows.unshift(item);
            seenIds.add(item.id);
          }
        }
      }

      // جلب إجمالي جميع المرتجعات المرتبطة بنفس الفواتير لحساب الحالة بدقة
      const uniqueInvoiceIds = Array.from(
        new Set(baseRows.map((r) => r.invoice_id).filter((id): id is string => Boolean(id))),
      );
      const returnsByInvoiceId = new Map<string, LinkedReturnSummaryRow[]>();
      if (uniqueInvoiceIds.length > 0) {
        const { data: siblingRows } = await supabase
          .from("sales_returns")
          .select("id,invoice_id,return_number,total,refund_method,created_at")
          .in("invoice_id", uniqueInvoiceIds)
          .order("created_at", { ascending: false });
        for (const sibling of (siblingRows ?? []) as Array<
          LinkedReturnSummaryRow & { invoice_id: string | null }
        >) {
          if (!sibling.invoice_id) continue;
          const bucket = returnsByInvoiceId.get(sibling.invoice_id) ?? [];
          bucket.push({
            id: sibling.id,
            return_number: sibling.return_number,
            total: sibling.total,
            refund_method: sibling.refund_method,
            created_at: sibling.created_at,
          });
          returnsByInvoiceId.set(sibling.invoice_id, bucket);
        }
      }

      return baseRows.map((r) => ({
        ...r,
        linkedInvoiceReturns: r.invoice_id
          ? (returnsByInvoiceId.get(r.invoice_id) ?? [
              {
                id: r.id,
                return_number: r.return_number,
                total: r.total,
                refund_method: r.refund_method,
                created_at: r.created_at,
              },
            ])
          : [],
      }));
    },
    staleTime: 30_000,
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
    (method: string | null) => paymentMethodLabel(method ?? "cash", resolvedLang, overrides),
    [resolvedLang, overrides],
  );

  const customerName = useCallback(
    (r: SalesReturn) => r.customers?.name ?? (isRtl ? "عميل نقدي" : "Walk-in"),
    [isRtl],
  );

  const rowBreakdown = useCallback((r: SalesReturn): InvoiceStatusBreakdown | null => {
    const inv = normalizeLinkedInvoice(r.sales_invoices);
    if (!inv) return null;
    return resolveReturnLinkedBreakdown({
      invoice: inv,
      returns: r.linkedInvoiceReturns ?? [
        {
          id: r.id,
          return_number: r.return_number,
          total: r.total,
          refund_method: r.refund_method,
          created_at: r.created_at,
        },
      ],
    });
  }, []);

  /* ---------------- search ---------------- */
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return salesReturns;
    return salesReturns.filter((r) => {
      const linkedInv = normalizeLinkedInvoice(r.sales_invoices);
      return (
        r.return_number.toLowerCase().includes(q) ||
        (linkedInv?.invoice_number ?? "").toLowerCase().includes(q) ||
        (r.customers?.name ?? "").toLowerCase().includes(q) ||
        (r.note ?? "").toLowerCase().includes(q)
      );
    });
  }, [salesReturns, search]);

  /* ---------------- filter ---------------- */
  const filterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "document_status",
        label: isRtl ? "حالة الفاتورة المرتبطة" : "Linked Invoice Status",
        type: "select",
        options: [
          { value: "partial_return", label: isRtl ? "مرتجع جزئي" : "Partial Return" },
          { value: "fully_returned", label: isRtl ? "مرتجعة بالكامل" : "Fully Returned" },
          { value: "standalone", label: isRtl ? "مرتجع مباشر" : "Direct Return" },
        ],
      },
    ];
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
      if (filters.document_status) {
        const bd = rowBreakdown(r);
        if (filters.document_status === "standalone") {
          if (bd !== null) return false;
        } else if (!bd || bd.documentStatus !== filters.document_status) {
          return false;
        }
      }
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
  }, [searched, filters, rowBreakdown]);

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
        case "document_status":
          return list.sort((a, b) => {
            const aKey = rowBreakdown(a)?.documentStatus ?? "standalone";
            const bKey = rowBreakdown(b)?.documentStatus ?? "standalone";
            return aKey.localeCompare(bKey) * dir;
          });
        case "payment_status":
          return list.sort((a, b) => {
            const aKey = rowBreakdown(a)?.paymentStatus ?? "standalone";
            const bKey = rowBreakdown(b)?.paymentStatus ?? "standalone";
            return aKey.localeCompare(bKey) * dir;
          });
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
  }, [filtered, sort, sortKey, rowBreakdown]);

  /* ---------------- deep-link scroll & glow highlight ---------------- */
  const handleResetFiltersForDeepLink = useCallback(() => {
    setSearch("");
    setFilters({});
  }, []);

  const handleClearDeepLinkUrlParams = useCallback(() => {
    void navigate({
      to: "/sales-returns",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        invoiceId: undefined,
        returnId: undefined,
        highlightId: undefined,
      }),
      replace: true,
    } as never);
  }, [navigate]);

  const { highlightedIds, triggerHighlight } = useReturnRegisterHighlight({
    rows: sortedRows,
    allRows: salesReturns,
    searchReturnId,
    searchInvoiceId,
    searchHighlightId,
    viewMode,
    isLoading,
    onResetFilters: handleResetFiltersForDeepLink,
    onClearUrlParams: handleClearDeepLinkUrlParams,
  });

  /* ---------------- details sheet loader ---------------- */
  const openReturnDetails = useCallback(
    async (r: SalesReturn) => {
      setDetailReturn(r);
      setDetailLoading(true);
      setDetailItems([]);
      setDetailLinkedReturns(r.linkedInvoiceReturns ?? []);
      setDetailReturnSummary(null);

      try {
        const linkedInv = normalizeLinkedInvoice(r.sales_invoices);
        if (linkedInv && r.invoice_id) {
          const { data, error: itemsErr } = await supabase
            .from("sales_invoice_items")
            .select(
              "id,product_id,quantity,unit_price,tax,total,line_type,stock_effect,entered_quantity,entered_unit_price,uom_id,uom_conversion_factor,uom_quantity_increment,products(name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
            )
            .eq("invoice_id", linkedInv.id);

          if (itemsErr) throw itemsErr;
          const loadedLines = (data ?? []) as unknown as Array<{
            id: string;
            product_id?: string | null;
            quantity: number;
            unit_price: number;
            total: number;
            line_type?: string | null;
            entered_quantity?: number | null;
            entered_unit_price?: number | null;
            uom_conversion_factor?: number | null;
            uom_quantity_increment?: number | null;
            products?: {
              name?: string | null;
              name_ar?: string | null;
              sku?: string | null;
            } | null;
            uom?: { name?: string | null; name_ar?: string | null } | null;
          }>;

          setDetailItems(
            loadedLines.map((l) => ({
              id: l.id,
              name: l.products?.name || "—",
              name_ar: l.products?.name_ar,
              sku: l.products?.sku,
              quantity: l.entered_quantity ?? l.quantity,
              unit: l.uom?.name_ar || l.uom?.name || null,
              unitPrice: l.entered_unit_price ?? l.unit_price,
              total: l.total,
              line_type: l.line_type,
            })),
          );

          const { returns, returnSummary } = await fetchInvoiceReturnsAndSummary(
            "sales",
            linkedInv.id,
            loadedLines,
          );
          setDetailLinkedReturns(returns);
          setDetailReturnSummary(returnSummary);
        } else {
          const { data, error: retItemsErr } = await supabase
            .from("sales_return_items")
            .select(
              "id,product_id,quantity,unit_price,tax,total,entered_quantity,entered_unit_price,uom_id,products(name,name_ar,sku),uom:units!sales_return_items_uom_id_fkey(name,name_ar)",
            )
            .eq("return_id", r.id);

          if (retItemsErr) throw retItemsErr;
          const loadedRetItems = (data ?? []) as unknown as Array<{
            id: string;
            quantity: number;
            unit_price: number;
            total: number;
            entered_quantity?: number | null;
            entered_unit_price?: number | null;
            products?: {
              name?: string | null;
              name_ar?: string | null;
              sku?: string | null;
            } | null;
            uom?: { name?: string | null; name_ar?: string | null } | null;
          }>;

          setDetailItems(
            loadedRetItems.map((l) => ({
              id: l.id,
              name: l.products?.name || "—",
              name_ar: l.products?.name_ar,
              sku: l.products?.sku,
              quantity: l.entered_quantity ?? l.quantity,
              unit: l.uom?.name_ar || l.uom?.name || null,
              unitPrice: l.entered_unit_price ?? l.unit_price,
              total: l.total,
            })),
          );
        }
      } catch {
        toast.error(
          isRtl ? "تعذر تحميل تفاصيل إشعار المرتجع" : "Failed to load return note details",
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [isRtl],
  );

  /* ---------------- classic table columns ---------------- */
  const columns = useMemo<DataTableColumn<SalesReturn>[]>(() => {
    const cols: DataTableColumn<SalesReturn>[] = [
      {
        key: "number",
        header: isRtl ? "رقم المرتجع / الفاتورة" : "Return # / Invoice",
        sortable: true,
        width: "w-[205px]",
        sortValue: (r) => new Date(r.created_at).getTime(),
        cell: (r) => {
          const linkedInv = normalizeLinkedInvoice(r.sales_invoices);
          return (
            <div className="flex flex-col py-0.5 gap-0.5">
              <span className="truncate font-mono text-xs font-bold text-foreground">
                {r.return_number}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <VortexDateBadge date={r.created_at} variant="subtle" size="sm" />
                {linkedInv ? (
                  <span className="inline-flex items-center gap-1 rounded border border-border/70 bg-surface-2/70 px-1.5 py-0 font-mono text-[10px] font-semibold text-muted-foreground">
                    <FileText className="size-2.5 shrink-0" />
                    {linkedInv.invoice_number}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded border border-border/60 bg-surface-2/50 px-1.5 py-0 text-[10px] text-muted-foreground">
                    {isRtl ? "مرتجع مباشر" : "Direct Return"}
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        key: "customer",
        header: isRtl ? "العميل" : "Customer",
        width: "w-[180px]",
        cell: (r) => (
          <div className="flex flex-col py-0.5">
            <span className="truncate text-xs font-medium text-foreground">{customerName(r)}</span>
            {r.customers?.phone && (
              <span className="dir-ltr truncate font-mono text-[10px] text-muted-foreground">
                {r.customers.phone}
              </span>
            )}
          </div>
        ),
      },
    ];
    if (hasMultiWarehouse) {
      cols.push({
        key: "warehouse",
        header: isRtl ? "المستودع" : "Warehouse",
        width: "w-[140px]",
        cell: (r) => <span className="text-xs text-muted-foreground">{whName(r.warehouses)}</span>,
      });
    }
    cols.push(
      {
        key: "document_status",
        header: isRtl ? "حالة الفاتورة / المرتجع" : "Document / Return",
        sortable: true,
        width: "w-[155px]",
        sortValue: (r) => rowBreakdown(r)?.documentStatus ?? "standalone",
        cell: (r) => {
          const bd = rowBreakdown(r);
          if (!bd) {
            return (
              <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-surface-2/70 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                {isRtl ? "مرتجع مباشر" : "Direct Return"}
              </span>
            );
          }
          return (
            <InvoiceDocumentStatusBadge status={bd.documentStatus} lang={resolvedLang} size="sm" />
          );
        },
      },
      {
        key: "payment_status",
        header: isRtl ? "حالة السداد" : "Payment Status",
        sortable: true,
        width: "w-[155px]",
        sortValue: (r) => rowBreakdown(r)?.paymentStatus ?? "standalone",
        cell: (r) => {
          const bd = rowBreakdown(r);
          if (!bd) {
            return (
              <span className="text-[11px] text-muted-foreground">
                {isRtl ? "غير مرتبط بفاتورة" : "Standalone"}
              </span>
            );
          }
          return (
            <InvoicePaymentStatusBadge status={bd.paymentStatus} lang={resolvedLang} size="sm" />
          );
        },
      },
      {
        key: "refund",
        header: isRtl ? "طريقة الاسترداد" : "Refund method",
        width: "w-[140px]",
        cell: (r) => (
          <span className="text-xs text-muted-foreground">{refundLabel(r.refund_method)}</span>
        ),
      },
      {
        key: "total",
        header: isRtl ? "قيمة المرتجع" : "Return Total",
        sortable: true,
        align: "end",
        width: "w-[130px]",
        sortValue: (r) => Number(r.total),
        cell: (r) => (
          <span className="font-mono text-sm font-semibold">{money(Number(r.total))}</span>
        ),
      },
      {
        key: "actions",
        header: isRtl ? "إجراءات" : "Actions",
        align: "end",
        width: "w-[100px]",
        cell: (r) => (
          <div className="inline-flex items-center gap-1">
            <IconButton
              size="sm"
              variant="ghost"
              tooltip
              ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
              icon={<Eye className="size-3.5" />}
              round
              onClick={(event) => {
                event.stopPropagation();
                void openReturnDetails(r);
              }}
            />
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
          </div>
        ),
      },
    );
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRtl, resolvedLang, hasMultiWarehouse, whName, refundLabel, customerName, rowBreakdown]);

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

  const rendererProps = (r: SalesReturn) => ({
    row: r,
    isRtl,
    lang: resolvedLang,
    hasMultiWarehouse,
    warehouseName: whName(r.warehouses),
    refundLabel: refundLabel(r.refund_method),
    customerName: customerName(r),
    linkedInvoiceNumber: normalizeLinkedInvoice(r.sales_invoices)?.invoice_number ?? null,
    breakdown: rowBreakdown(r),
    highlighted: highlightedIds.has(r.id),
    onDetails: () => void openReturnDetails(r),
    onPrint: () => void openReturnPrint(r),
  });

  const hasActiveCriteria = Boolean(search.trim()) || Object.keys(filters).length > 0;
  const detailLinkedInvoice = detailReturn
    ? normalizeLinkedInvoice(detailReturn.sales_invoices)
    : null;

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
                ? "ابحث برقم المرتجع أو الفاتورة أو العميل أو الملاحظة..."
                : "Search return #, invoice #, customer or note…",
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
        minWidth={hasMultiWarehouse ? 1220 : 1060}
        horizontalScroll={tableUsesHorizontalScroll}
        onRowClick={(r) => void openReturnDetails(r)}
        tableRowProps={(r) =>
          ({
            "data-return-id": r.id,
            className: highlightedIds.has(r.id) ? "vortex-record-highlight" : undefined,
          }) as React.HTMLAttributes<HTMLTableRowElement>
        }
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

      {/* ─── Unified Invoice & Return Details Sheet ─── */}
      <VortexInvoiceDetailsSheet
        open={Boolean(detailReturn)}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setDetailReturn(null);
            setDetailItems([]);
            setDetailLinkedReturns([]);
            setDetailReturnSummary(null);
          }
        }}
        type="sale"
        documentMode={detailLinkedInvoice ? "invoice" : "return"}
        invoice={
          detailReturn
            ? detailLinkedInvoice
              ? {
                  id: detailLinkedInvoice.id,
                  invoice_number: detailLinkedInvoice.invoice_number,
                  created_at: detailLinkedInvoice.created_at,
                  status: detailLinkedInvoice.status,
                  payment_status: detailLinkedInvoice.payment_status,
                  subtotal: detailLinkedInvoice.subtotal,
                  discount: detailLinkedInvoice.discount,
                  tax: detailLinkedInvoice.tax,
                  total: detailLinkedInvoice.total,
                  paid: detailLinkedInvoice.paid,
                  payment_method: detailLinkedInvoice.payment_method,
                  note: detailLinkedInvoice.note,
                  warehouseName: whName(detailReturn.warehouses),
                  revision_count: detailLinkedInvoice.revision_count,
                  last_edited_at: detailLinkedInvoice.last_edited_at,
                  last_edit_reason: detailLinkedInvoice.last_edit_reason,
                  returns:
                    detailLinkedReturns.length > 0
                      ? detailLinkedReturns
                      : (detailReturn.linkedInvoiceReturns ?? []),
                }
              : {
                  id: detailReturn.id,
                  invoice_number: detailReturn.return_number,
                  created_at: detailReturn.created_at,
                  status: "returned",
                  subtotal: detailReturn.subtotal,
                  discount: 0,
                  tax: detailReturn.tax,
                  total: detailReturn.total,
                  paid: detailReturn.total,
                  payment_method: detailReturn.refund_method ?? "cash",
                  note: detailReturn.note,
                  warehouseName: whName(detailReturn.warehouses),
                }
            : null
        }
        party={{
          name: detailReturn ? customerName(detailReturn) : isRtl ? "عميل نقدي" : "Walk-in",
          phone: detailReturn?.customers?.phone,
          roleLabel: isRtl ? "العميل" : "Customer",
        }}
        items={detailItems}
        loadingItems={detailLoading}
        hasMultiWarehouse={hasMultiWarehouse}
        returnSummary={detailLinkedInvoice ? detailReturnSummary : null}
        activeReturnId={detailReturn?.id ?? null}
        activeReturnNumber={detailReturn?.return_number ?? null}
        onNavigateToSourceInvoice={
          detailLinkedInvoice
            ? (invoiceId) => {
                setDetailReturn(null);
                void navigate({ to: "/sales", search: { invoiceId } as never });
              }
            : undefined
        }
        onNavigateToReturns={(returnId) => {
          if (!returnId) return;
          setSearch("");
          setFilters({});
          triggerHighlight(returnId);
        }}
        onPrint={
          detailReturn
            ? () => {
                void openReturnPrint(detailReturn);
              }
            : undefined
        }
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
  lang: "ar" | "en";
  hasMultiWarehouse: boolean;
  warehouseName: string;
  refundLabel: string;
  customerName: string;
  linkedInvoiceNumber: string | null;
  breakdown: InvoiceStatusBreakdown | null;
  highlighted: boolean;
  onDetails: () => void;
  onPrint: () => void;
}

function SalesReturnCard({
  row: r,
  isRtl,
  lang,
  hasMultiWarehouse,
  warehouseName,
  refundLabel,
  customerName,
  linkedInvoiceNumber,
  breakdown,
  highlighted,
  onDetails,
  onPrint,
}: SalesReturnRendererProps) {
  return (
    <div
      data-return-id={r.id}
      className={cn(
        "card-mullak group relative flex h-full cursor-pointer flex-col justify-between rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5",
        highlighted && "vortex-record-highlight",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className={cn(
            "h-12 w-1.5 shrink-0 rounded-full",
            breakdown?.documentStatus === "partial_return"
              ? "bg-orange-500 shadow-[0_0_10px_rgba(249,115,22,0.35)]"
              : "bg-violet-500 shadow-[0_0_10px_rgba(139,92,246,0.35)]",
          )}
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary transition-transform group-hover:scale-105">
          <RotateCcw className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <span className="block truncate font-mono text-xs font-bold text-foreground">
            {r.return_number}
          </span>
          <div className="truncate text-[11px] text-muted-foreground">{customerName}</div>
          {linkedInvoiceNumber && (
            <div className="mt-0.5 inline-flex items-center gap-1 rounded border border-border/70 bg-surface-2/70 px-1.5 py-0 font-mono text-[10px] font-semibold text-muted-foreground">
              <FileText className="size-2.5 shrink-0" />
              <span>{linkedInvoiceNumber}</span>
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {breakdown ? (
              <InvoiceDualStatusBadges
                breakdown={breakdown}
                lang={lang}
                size="sm"
                showConfirmedDocumentBadge
              />
            ) : (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
                {isRtl ? "مرتجع مباشر" : "Direct Return"}
              </span>
            )}
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
              {refundLabel}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        <span className="font-mono">{formatFormalDate(r.created_at, { isRtl })}</span>
        {hasMultiWarehouse && <span className="truncate">{warehouseName}</span>}
      </div>

      <div className="mt-3 flex items-end justify-between border-t border-border/60 pt-2.5">
        <span className="text-[10px] text-muted-foreground">{isRtl ? "الإجمالي" : "Total"}</span>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-base font-bold text-primary">
            {money(Number(r.total))}
          </span>
          <IconButton
            size="sm"
            variant="ghost"
            tooltip
            ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
            icon={<Eye className="size-3.5" />}
            round
            onClick={(event) => {
              event.stopPropagation();
              onDetails();
            }}
          />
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
  lang,
  hasMultiWarehouse,
  warehouseName,
  refundLabel,
  customerName,
  linkedInvoiceNumber,
  breakdown,
  highlighted,
  onDetails,
  onPrint,
}: SalesReturnRendererProps) {
  return (
    <div
      data-return-id={r.id}
      className={cn(
        "card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:p-4 md:flex-row md:items-center",
        highlighted && "vortex-record-highlight",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "h-11 w-1.5 shrink-0 rounded-full sm:h-12",
            breakdown?.documentStatus === "partial_return"
              ? "bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.35)]"
              : "bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.35)]",
          )}
        />
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
          <RotateCcw className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate font-mono text-sm font-bold leading-snug text-foreground">
              {r.return_number}
            </h4>
            {linkedInvoiceNumber && (
              <span className="inline-flex items-center gap-1 rounded border border-border/70 bg-surface-2/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                <FileText className="size-2.5 shrink-0" />
                {linkedInvoiceNumber}
              </span>
            )}
            {breakdown ? (
              <InvoiceDualStatusBadges
                breakdown={breakdown}
                lang={lang}
                size="sm"
                showConfirmedDocumentBadge
              />
            ) : (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-bold text-muted-foreground">
                {isRtl ? "مرتجع مباشر" : "Direct Return"}
              </span>
            )}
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

      <div className="flex shrink-0 items-center gap-3 border-t border-border/50 pt-2 ps-4 text-xs md:border-t-0 md:pt-0">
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
          variant="ghost"
          tooltip
          ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
          icon={<Eye className="size-3.5" />}
          round
          onClick={(event) => {
            event.stopPropagation();
            onDetails();
          }}
        />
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
