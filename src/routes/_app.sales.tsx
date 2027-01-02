import { cn } from "@/lib/utils";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import type { RecordsViewMode } from "@/components/ui/records-view";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Receipt,
  FileText,
  Eye,
  MessageSquare,
  Printer,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Plus,
  Clock,
  Copy,
  Check,
  TrendingUp,
  Wallet,
  Scale,
  ShoppingBag,
  Pencil,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { findMillingOperationForInvoice } from "@/lib/milling/linked-invoice";
import {
  fetchInvoiceSplitLegs,
  resolveSplitVesselLegs,
  type InvoiceSplitLegRow,
} from "@/lib/payments/invoice-split-vessels";
import {
  catalogPaymentMethodFilterOptions,
  iconFilterOptions,
  invoiceStatusFilterOptions,
  invoiceStatusPicker,
  partyFilterOptions,
  partyPicker,
  paymentMethodPicker,
} from "@/components/ui/filter-option-presets";
import { usePartyFilterOptions } from "@/hooks/use-party-filter-options";
import { useAuth } from "@/lib/auth";
import { useCanViewProfit } from "@/hooks/use-can-view-profit";
import {
  fetchSalesInvoiceProfit,
  type InvoiceProfitAnalysis,
} from "@/lib/pricing/sales-invoice-profit";
import { VoucherRevisionBadge, CopyNumberButton } from "@/components/vouchers/voucher-display";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { useI18n } from "@/lib/i18n";
import { useModules } from "@/lib/modules";
import { money, signedMoney } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { generateInvoicePDF, type InvoiceDoc } from "@/lib/pdf";
import {
  applyInvoiceSettlement,
  fetchStoredInvoiceSettlement,
} from "@/lib/printing/document-settlement";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import {
  VortexMetricCard,
  VortexDateBadge,
  VortexCollectionSheet,
  VortexInvoiceDetailsSheet,
} from "@/components/vortex-ui";
import { toast } from "@/components/ui/sonner";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import {
  TableToolbar,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { RecordsView } from "@/components/ui/records-view";
import { defaultDateFilterValues } from "@/lib/records/filter-settings";
import { IconButton } from "@/components/ui/icon-button";
import { useBreakpoint } from "@/design/breakpoints";
import { useSalesRealtime } from "@/domains/sales/realtime/sales-realtime";
import { QUERY_KEYS, salesKeys } from "@/lib/query-keys";
import {
  computeSalesSummaryAndPartitions,
  countActiveToolbarFilters,
  filterAndSortSalesInvoices,
  getEffectiveSalesStatus,
  nextFiltersOnStatusTabChange,
  nextStatusTabOnFiltersChange,
  parseLocalDateEnd,
  parseLocalDateStart,
  prepareSalesInvoices,
  resolveSalesDisplayStatus,
  resolveSalesStatusBreakdown,
  sanitizePostgrestSearch,
  type SalesStatusTab,
  type SalesSummaryPartitions,
  type SalesSummaryRow,
} from "@/lib/sales/sales-filters";
import {
  getDocumentStatusMeta,
  getPaymentStatusMeta,
  type InvoiceReturnQuantitiesSummary,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import { fetchInvoiceReturnsAndSummary } from "@/lib/invoices/fetch-invoice-returns-summary";
import {
  InvoiceDocumentStatusBadge,
  InvoiceDualStatusBadges,
  InvoicePaymentStatusBadge,
} from "@/components/invoices/invoice-status-badges";
import {
  defaultVesselLabel,
  isSplitPaymentValue,
  paymentMethodLabel,
} from "@/lib/payments/payment-methods";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { PartyAvatar, WalkInAvatar, WalkInBadge } from "@/components/commerce/party-picker";

export const Route = createFileRoute("/_app/sales")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { customerId?: string; invoiceId?: string } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
    // يفتح نافذة تفاصيل فاتورة محددة مباشرة (مثلاً من ملف العميل).
    invoiceId: typeof search.invoiceId === "string" ? search.invoiceId : undefined,
  }),
  head: () => ({ meta: [{ title: "المبيعات والفواتير — فورتيكس ERP" }] }),
  component: SalesPage,
});

interface CustomerInfo {
  id?: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  /** The seeded cash customer — a walk-in sale, not a named account. */
  is_system?: boolean | null;
}

/**
 * The party an invoice is addressed to.
 *
 * The screen used to invent a "عميل نقدي" label whenever `customer_id` was
 * null, which made a second cash customer that existed only in this list: the
 * sale could not be found on the real cash account's statement. The system cash
 * customer is now always linked, so the label is read from the invoice itself
 * and only falls back for genuinely unlinked historic rows (shown muted, so it
 * is obvious nobody's account holds them).
 */
const WALK_IN_FALLBACK = { ar: "عميل نقدي", en: "Walk-in" } as const;

interface Invoice {
  id: string;
  /** اسم عابر مكتوب على فاتورة العميل النقدي. */
  walk_in_name?: string | null;
  invoice_number: string;
  status: string;
  payment_status?: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  payment_method: string;
  note: string | null;
  created_at: string;
  customer_id: string | null;
  warehouse_id: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  revision_count?: number;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | null;
  base_currency_code?: string | null;
  customers: CustomerInfo | null;
  warehouses: { name: string; name_ar: string | null } | null;
  sales_returns?: LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  milling_service_documents?:
    | { id: string; document_number: string; status: string }
    | Array<{ id: string; document_number: string; status: string }>
    | null;
}

interface Line {
  id: string;
  product_id?: string | null;
  quantity: number;
  entered_quantity?: number | null;
  entered_unit_price?: number | null;
  uom_id?: string | null;
  uom_conversion_factor?: number | null;
  uom_quantity_increment?: number | null;
  uom?: { name: string; name_ar?: string | null } | null;
  unit_price: number;
  tax: number;
  total: number;
  /** SERVICE = بند أجرة (طحن/تعبئة)، GOOD = بضاعة. يميّز بنود المطحنة
   *  التي لا يخصم منها مخزون عن بضاعة مخزنية. */
  line_type?: string | null;
  stock_effect?: string | null;
  products: { name: string; name_ar?: string | null; sku: string | null } | null;
}

type StatusTab = SalesStatusTab;
/** Unified records vocabulary — `cards` (was "cards"), list, table. */
type ViewMode = RecordsViewMode;

const INVOICES_PAGE_SIZE = 50;
const SUMMARY_BATCH_SIZE = 1000;
const ID_IN_CHUNK = 80;
const SALES_INVOICE_SELECT =
  "id,invoice_number,status,payment_status,subtotal,discount,tax,total,paid,in_kind_applied,payment_method,note,created_at,customer_id,warehouse_id,cashbox_id,bank_account_id,revision_count,last_edited_at,last_edit_reason,walk_in_name,currency_code,exchange_rate,base_currency_code,customers(id,name,phone,balance,is_system),warehouses(name,name_ar),milling_service_documents(id,document_number,status),sales_returns(id,return_number,total,refund_method,created_at)";

function formatForeignSalesTotal(inv: Invoice, baseAmount: number): string | null {
  const code = inv.currency_code?.trim().toUpperCase();
  const base = inv.base_currency_code?.trim().toUpperCase();
  const rate = Number(inv.exchange_rate ?? 0);
  if (!code || !base || code === base || !(rate > 0)) return null;
  return toSystemDigits(money(baseAmount / rate, code));
}

const EMPTY_SUMMARY_PARTITIONS: SalesSummaryPartitions = {
  metrics: {
    totalRevenue: 0,
    totalPaid: 0,
    totalPending: 0,
    totalReturns: 0,
    totalCount: 0,
    paidCount: 0,
    partialCount: 0,
    unpaidCount: 0,
    cancelledCount: 0,
    partialReturnCount: 0,
    returnedCount: 0,
    draftCount: 0,
    cashCount: 0,
    avgTicket: 0,
  },
  partialIds: [],
  paidIds: [],
  unpaidIds: [],
  partialReturnIds: [],
  returnedIds: [],
};

function chunkIds(ids: readonly string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

export function SalesPage() {
  const { customerId: routeCustomerId, invoiceId: searchInvoiceId } = useSearch({
    from: "/_app/sales",
  });
  const { t, lang } = useI18n();
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { hasRole } = useAuth();
  const canEditInvoices = hasRole("accountant");
  const canViewProfit = useCanViewProfit();
  const [profitAnalysis, setProfitAnalysis] = useState<{
    invoiceId: string;
    analysis: InvoiceProfitAnalysis;
  } | null>(null);
  const [loadingProfit, setLoadingProfit] = useState(false);
  const { cashboxes } = useCashboxes();
  const { accounts: bankAccounts } = useCompanyBankAccounts();

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  // الفترة الافتراضية المحفوظة في «إعدادات الفلترة» تُطبَّق عند فتح الشاشة.
  const [filters, setFilters] = useState<FilterValues>(() =>
    defaultDateFilterValues("sales", "created_at"),
  );
  // فلتر «العميل» في شيت الفلترة يقدَّم على العميل القادم من الرابط
  // (?customerId=…)، ويمرّ بنفس مسار الاستعلام في الخادم والتصفية المحلية.
  const searchCustomerId =
    (typeof filters.customer_id === "string" && filters.customer_id) || routeCustomerId;
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [viewMode, setViewMode] = usePersistedViewMode("sales", "table");

  /*
   * Two sort channels on purpose. The toolbar's sort dropdown writes
   * `sortKey` (a preset), while the classic table lets the operator click a
   * column header, which writes `sort`. Precedence is decided in
   * `filteredRows` so a header click always wins over the stale preset.
   */
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  // Selected & Details State
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [loadingLines, setLoadingLines] = useState(false);
  const [selectedReturns, setSelectedReturns] = useState<LinkedReturnSummaryRow[]>([]);
  /** أرجل الدفع المجزأ للفاتورة المفتوحة — لعرض الوعاء الفعلي لكل جزء. */
  const [selectedSplitLegs, setSelectedSplitLegs] = useState<{
    invoiceId: string;
    rows: InvoiceSplitLegRow[];
  } | null>(null);
  const [selectedReturnSummary, setSelectedReturnSummary] =
    useState<InvoiceReturnQuantitiesSummary | null>(null);
  const [printDoc, setPrintDoc] = useState<InvoiceDoc | null>(null);
  const [copiedInvoiceId, setCopiedInvoiceId] = useState<string | null>(null);
  const [revisionsTarget, setRevisionsTarget] = useState<{
    id: string;
    number: string;
  } | null>(null);

  // Quick Collection Sheet State
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionTarget, setCollectionTarget] = useState<{
    invoiceId: string;
    customerId: string | null;
    customerName: string;
    phone?: string;
    balance: number;
  } | null>(null);

  const isRtl = lang === "ar";

  /*
   * Search has two channels, mirroring the products register.
   *
   *  - `search`  — what the operator types. It drives the *client-side* filter
   *                immediately, on the rows already in memory, with no debounce
   *                and no network. This is what makes the list react under the
   *                keystroke.
   *  - `deferredSearch` — the same value settling after a short pause. Only this
   *                one reaches the query key, so the server refetch (for rows
   *                not loaded yet) happens once the operator stops typing rather
   *                than on every keystroke.
   *
   * Before, the search went straight into the query key: each keystroke both
   * refetched the page and re-ran the summary, and the visible list did not
   * change until the round-trip finished — which is the lag this screen showed.
   */
  const deferredSearch = useDeferredValue(search);
  const isFilterPending = search !== deferredSearch;

  const openReturnForInvoice = (inv: { id: string }) => {
    void navigate({ to: "/sales-returns/new", search: { invoiceId: inv.id } });
  };

  const openEditInvoice = useCallback(
    async (inv: Invoice) => {
      // فاتورة أجور عملية طحن → شاشة تعديل الطحن (تُعدَّل الفاتورة والقيود معها)
      const millingOperation = await findMillingOperationForInvoice(inv.id);
      if (millingOperation) {
        void navigate({
          to: "/milling/milling",
          search: { editId: millingOperation } as any,
        });
        return;
      }
      const linkedMilling = Array.isArray(inv.milling_service_documents)
        ? inv.milling_service_documents[0]
        : inv.milling_service_documents;
      if (linkedMilling?.id) {
        void navigate({
          to: "/milling/intake",
          search: { editId: linkedMilling.id } as any,
        });
        return;
      }
      void navigate({
        to: "/sales-invoice/new",
        search: { editId: inv.id },
      });
    },
    [navigate],
  );

  /** Party name + whether it is the seeded cash party (walk-in). */
  const party = useCallback(
    (inv: Invoice): { name: string; isCash: boolean; isLinked: boolean; walkIn: boolean } => {
      const linked = inv.customers;
      const walkInName = (inv.walk_in_name ?? "").trim();
      if (walkInName && (!linked || linked.is_system)) {
        // اسم عابر: الفاتورة على العميل النقدي، والاسم للعرض فقط.
        return { name: walkInName, isCash: true, isLinked: true, walkIn: true };
      }
      if (linked) {
        return {
          name: linked.name,
          isCash: Boolean(linked.is_system),
          isLinked: true,
          walkIn: false,
        };
      }
      return {
        name: isRtl ? WALK_IN_FALLBACK.ar : WALK_IN_FALLBACK.en,
        isCash: true,
        isLinked: false,
        walkIn: false,
      };
    },
    [isRtl],
  );

  const whName = useCallback(
    (w: { name: string; name_ar: string | null } | null | undefined) =>
      !w ? undefined : lang === "ar" ? w.name_ar || w.name : w.name || w.name_ar || undefined,
    [lang],
  );

  // System cash-customer IDs (cached, tiny lookup so "بيع نقدي" filters on server cleanly)
  const { data: cashCustomerIdsList = [], isFetched: cashCustomerIdsReady } = useQuery({
    queryKey: [...salesKeys.all, "cash-customer-ids"],
    queryFn: async () => {
      const { data, error } = await supabase.from("customers").select("id").eq("is_system", true);
      if (error) throw error;
      return (data ?? []).map((c: { id: string }) => c.id);
    },
    staleTime: 5 * 60_000,
  });

  const cashCustomerIds = useMemo(
    () => new Set<string>(cashCustomerIdsList),
    [cashCustomerIdsList],
  );

  // Warehouses lookup for filter dropdown (independent of currently loaded invoice page)
  const { data: warehousesList = [] } = useQuery({
    queryKey: QUERY_KEYS.warehousePicker("sales"),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id,name,name_ar")
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; name: string; name_ar: string | null }>;
    },
    enabled: hasMultiWarehouse,
    staleTime: 5 * 60_000,
  });

  /** Server-side search text: settles after typing stops, never per keystroke. */
  const serverSearch = useMemo(() => sanitizePostgrestSearch(deferredSearch), [deferredSearch]);
  const activePmFilter = typeof filters.payment_method === "string" ? filters.payment_method : "";
  const activeWhFilter = typeof filters.warehouse_id === "string" ? filters.warehouse_id : "";
  const dateRangeFilter =
    filters.created_at && typeof filters.created_at === "object" ? filters.created_at : null;
  const fromDateStr = dateRangeFilter?.from ?? "";
  const toDateStr = dateRangeFilter?.to ?? "";
  const effectiveStatus = useMemo(
    () => getEffectiveSalesStatus(statusTab, filters.status),
    [statusTab, filters.status],
  );

  // When searching by text, match customer names and phones on the server too (1 tiny indexed lookup)
  const { data: matchedSearchCustomerIds = [], isFetched: searchCustomersFetched } = useQuery({
    queryKey: [...salesKeys.all, "search-customers", serverSearch],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id")
        .or(`name.ilike.%${serverSearch}%,phone.ilike.%${serverSearch}%`)
        .limit(50);
      if (error) throw error;
      return (data ?? []).map((c: { id: string }) => c.id);
    },
    enabled: serverSearch.length > 0,
    staleTime: 30_000,
  });
  const searchLookupReady = serverSearch.length === 0 || searchCustomersFetched;

  const applyBaseServerFilters = useCallback(
    <
      Q extends {
        eq: (col: "customer_id" | "warehouse_id" | "payment_method", val: string) => Q;
        gte: (col: "created_at", val: string) => Q;
        lte: (col: "created_at", val: string) => Q;
        is: (col: "customer_id", val: null) => Q;
        or: (filters: string) => Q;
      },
    >(
      query: Q,
      options: { includeCashTab: boolean },
    ): Q => {
      let q = query;
      if (searchCustomerId) {
        q = q.eq("customer_id", searchCustomerId);
      }
      if (activeWhFilter) {
        q = q.eq("warehouse_id", activeWhFilter);
      }
      if (fromDateStr) {
        const start = parseLocalDateStart(fromDateStr);
        if (start) q = q.gte("created_at", start.toISOString());
      }
      if (toDateStr) {
        const end = parseLocalDateEnd(toDateStr);
        if (end) q = q.lte("created_at", end.toISOString());
      }
      if (activePmFilter) {
        if (activePmFilter === "split") {
          q = q.or("payment_method.eq.split,note.ilike.%[دفع مجزأ:%,note.ilike.%[Split:%");
        } else {
          q = q.eq("payment_method", activePmFilter);
        }
      }
      if (serverSearch) {
        // الاسم العابر محفوظ على الفاتورة نفسها (walk_in_name) لا في جدول العملاء.
        const clauses = [
          `invoice_number.ilike.%${serverSearch}%`,
          `note.ilike.%${serverSearch}%`,
          `walk_in_name.ilike.%${serverSearch}%`,
        ];
        if (matchedSearchCustomerIds.length > 0) {
          clauses.push(`customer_id.in.(${matchedSearchCustomerIds.join(",")})`);
        }
        q = q.or(clauses.join(","));
      }
      if (options.includeCashTab && statusTab === "cash") {
        if (cashCustomerIdsList.length > 0) {
          q = q.or(`customer_id.is.null,customer_id.in.(${cashCustomerIdsList.join(",")})`);
        } else {
          q = q.is("customer_id", null);
        }
      }
      return q;
    },
    [
      searchCustomerId,
      activeWhFilter,
      fromDateStr,
      toDateStr,
      activePmFilter,
      serverSearch,
      matchedSearchCustomerIds,
      statusTab,
      cashCustomerIdsList,
    ],
  );

  // Lightweight scalar summary across all matching invoices (for KPI cards, QuickFilterBar counts, & paid/partial IDs)
  const {
    data: summaryPartitions = EMPTY_SUMMARY_PARTITIONS,
    isFetched: summaryFetched,
    isFetching: summaryFetching,
  } = useQuery({
    queryKey: [
      ...salesKeys.all,
      "summary",
      {
        customerId: searchCustomerId ?? null,
        search: serverSearch,
        matchedCustomerIds: serverSearch ? matchedSearchCustomerIds : [],
        pm: activePmFilter || null,
        wh: activeWhFilter || null,
        from: fromDateStr || null,
        to: toDateStr || null,
        cashIds: cashCustomerIdsList,
      },
    ],
    queryFn: async () => {
      const allRows: SalesSummaryRow[] = [];
      let offset = 0;
      for (let batch = 0; batch < 20; batch++) {
        let q = supabase
          .from("sales_invoices")
          .select("id,status,payment_status,total,paid,customer_id,sales_returns(id,total)");
        q = applyBaseServerFilters(q, { includeCashTab: false });
        const { data, error } = await q
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + SUMMARY_BATCH_SIZE - 1);
        if (error) throw error;
        const page = (data ?? []) as unknown as SalesSummaryRow[];
        allRows.push(...page);
        if (page.length < SUMMARY_BATCH_SIZE) break;
        offset += SUMMARY_BATCH_SIZE;
      }
      return computeSalesSummaryAndPartitions(allRows, cashCustomerIds);
    },
    enabled: searchLookupReady && cashCustomerIdsReady,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const needsSummaryIds =
    effectiveStatus === "paid" ||
    effectiveStatus === "partial" ||
    effectiveStatus === "unpaid" ||
    effectiveStatus === "partial_return";
  const serverSortDescriptor = useMemo(() => {
    if (sort) {
      return { key: sort.key, dir: sort.direction };
    }
    return { key: sortKey, dir: "desc" as const };
  }, [sort, sortKey]);

  const listQueryKey = useMemo(
    () =>
      salesKeys.list({
        customerId: searchCustomerId ?? null,
        search: serverSearch,
        matchedCustomerIds: serverSearch ? matchedSearchCustomerIds : [],
        pm: activePmFilter || null,
        wh: activeWhFilter || null,
        from: fromDateStr || null,
        to: toDateStr || null,
        statusTab,
        effectiveStatus: effectiveStatus ?? null,
        sort: serverSortDescriptor,
        cashIds: statusTab === "cash" ? cashCustomerIdsList : undefined,
        statusIdCount: needsSummaryIds
          ? effectiveStatus === "paid"
            ? summaryPartitions.paidIds.length
            : effectiveStatus === "partial"
              ? summaryPartitions.partialIds.length
              : effectiveStatus === "unpaid"
                ? summaryPartitions.unpaidIds.length
                : summaryPartitions.partialReturnIds.length
          : undefined,
      }),
    [
      searchCustomerId,
      serverSearch,
      matchedSearchCustomerIds,
      activePmFilter,
      activeWhFilter,
      fromDateStr,
      toDateStr,
      statusTab,
      effectiveStatus,
      serverSortDescriptor,
      cashCustomerIdsList,
      needsSummaryIds,
      summaryPartitions.paidIds.length,
      summaryPartitions.partialIds.length,
      summaryPartitions.unpaidIds.length,
      summaryPartitions.partialReturnIds.length,
    ],
  );

  /*
   * المفتاح الأساسي لنفس القائمة بدون الفلتر السريع (تبويب الحالة/بيع نقدي).
   *
   * شاشة المنتجات والمخزون تجلب القائمة مرة واحدة وتطبّق الفلتر السريع على
   * الصفوف المحمّلة في الذاكرة، لذلك يظهر التبويب الجديد فوراً. هنا كل تبويب
   * استعلام مستقل على الخادم (حتى يرجع كل الفواتير المطابقة وليس الصفحة
   * المحمّلة فقط)، وكان التبديل يعرض صفوف التبويب السابق ثم يصفّيها محلياً
   * بالتبويب الجديد فتظهر «لا توجد بيانات» إلى أن يصل الرد.
   *
   * الحل: أثناء جلب التبويب الجديد نعرض صفوف القائمة الأساسية المخزّنة
   * (مجموعة شاملة لكل التبويبات) مصفّاة محلياً بنفس منطق الفلتر الموحد، ثم
   * يستبدلها رد الخادم الكامل دون وميض.
   */
  const baseListQueryKey = useMemo(
    () =>
      salesKeys.list({
        customerId: searchCustomerId ?? null,
        search: serverSearch,
        matchedCustomerIds: serverSearch ? matchedSearchCustomerIds : [],
        pm: activePmFilter || null,
        wh: activeWhFilter || null,
        from: fromDateStr || null,
        to: toDateStr || null,
        statusTab: "all",
        effectiveStatus: null,
        sort: serverSortDescriptor,
        cashIds: undefined,
        statusIdCount: undefined,
      }),
    [
      searchCustomerId,
      serverSearch,
      matchedSearchCustomerIds,
      activePmFilter,
      activeWhFilter,
      fromDateStr,
      toDateStr,
      serverSortDescriptor,
    ],
  );

  // ─── Server-filtered, paginated infinite stream ───
  const {
    data: invoicePages,
    isLoading: loading,
    isFetching: listFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPlaceholderData: listIsPlaceholder,
    refetch: load,
  } = useInfiniteQuery({
    queryKey: listQueryKey,
    queryFn: async ({ pageParam = 0 }) => {
      const pageIndex = pageParam as number;
      const from = pageIndex * INVOICES_PAGE_SIZE;
      const to = from + INVOICES_PAGE_SIZE - 1;

      const applyServerOrder = <
        TQuery extends { order: (col: string, opts: { ascending: boolean }) => TQuery },
      >(
        q: TQuery,
      ): TQuery => {
        if (sort) {
          const asc = sort.direction === "asc";
          switch (sort.key) {
            case "invoice_number":
              return q.order("invoice_number", { ascending: asc });
            case "payment_method":
              return q
                .order("payment_method", { ascending: asc })
                .order("created_at", { ascending: false });
            case "total":
              return q.order("total", { ascending: asc }).order("created_at", { ascending: false });
            case "paid":
              return q.order("paid", { ascending: asc }).order("created_at", { ascending: false });
            case "created_at":
            default:
              return q.order("created_at", { ascending: asc });
          }
        }
        switch (sortKey) {
          case "date_asc":
            return q.order("created_at", { ascending: true });
          case "total_desc":
            return q.order("total", { ascending: false }).order("created_at", { ascending: false });
          case "total_asc":
            return q.order("total", { ascending: true }).order("created_at", { ascending: false });
          case "number_asc":
            return q.order("invoice_number", { ascending: true });
          case "date_desc":
          case "cash_first":
          case "remaining_desc":
          default:
            return q.order("created_at", { ascending: false });
        }
      };

      // Handle derived settlement & partial_return statuses via precomputed ID partitions
      if (
        effectiveStatus === "paid" ||
        effectiveStatus === "partial" ||
        effectiveStatus === "unpaid" ||
        effectiveStatus === "partial_return"
      ) {
        const targetIds =
          effectiveStatus === "paid"
            ? summaryPartitions.paidIds
            : effectiveStatus === "partial"
              ? summaryPartitions.partialIds
              : effectiveStatus === "unpaid"
                ? summaryPartitions.unpaidIds
                : summaryPartitions.partialReturnIds;
        if (targetIds.length === 0) {
          return { rows: [] as Invoice[], hasMore: false };
        }
        if (targetIds.length <= ID_IN_CHUNK) {
          let q = supabase.from("sales_invoices").select(SALES_INVOICE_SELECT).in("id", targetIds);
          q = applyBaseServerFilters(q, { includeCashTab: true });
          q = applyServerOrder(q);
          const { data, error } = await q.range(from, to);
          if (error) {
            console.error("Failed to load sales invoices:", error);
            toast.error(isRtl ? "تعذر تحميل فواتير المبيعات" : "Failed to load sales invoices");
            throw error;
          }
          const pageRows = (data ?? []) as any as Invoice[];
          return { rows: pageRows, hasMore: pageRows.length === INVOICES_PAGE_SIZE };
        }
        const isDefaultDateDesc = !sort && sortKey === "date_desc";
        if (isDefaultDateDesc) {
          const sliceIds = targetIds.slice(from, to + 1);
          if (sliceIds.length === 0) {
            return { rows: [] as Invoice[], hasMore: false };
          }
          let q = supabase.from("sales_invoices").select(SALES_INVOICE_SELECT).in("id", sliceIds);
          q = applyBaseServerFilters(q, { includeCashTab: true });
          const { data, error } = await q.order("created_at", { ascending: false });
          if (error) {
            console.error("Failed to load sales invoices:", error);
            toast.error(isRtl ? "تعذر تحميل فواتير المبيعات" : "Failed to load sales invoices");
            throw error;
          }
          const pageRows = (data ?? []) as any as Invoice[];
          return { rows: pageRows, hasMore: to + 1 < targetIds.length };
        }
        // Custom global sort across > ID_IN_CHUNK matching rows: fetch in safe 80-ID chunks once
        const chunks = chunkIds(targetIds, ID_IN_CHUNK);
        const results = await Promise.all(
          chunks.map(async (chunk) => {
            let q = supabase.from("sales_invoices").select(SALES_INVOICE_SELECT).in("id", chunk);
            q = applyBaseServerFilters(q, { includeCashTab: true });
            const { data, error } = await q;
            if (error) throw error;
            return (data ?? []) as any as Invoice[];
          }),
        );
        return { rows: results.flat(), hasMore: false };
      }

      let query = supabase.from("sales_invoices").select(SALES_INVOICE_SELECT);
      query = applyBaseServerFilters(query, { includeCashTab: true });

      if (
        effectiveStatus === "cancelled" ||
        effectiveStatus === "returned" ||
        effectiveStatus === "draft"
      ) {
        query = query.eq("status", effectiveStatus);
      }

      query = applyServerOrder(query);
      const { data, error } = await query.range(from, to);

      if (error) {
        console.error("Failed to load sales invoices:", error);
        toast.error(isRtl ? "تعذر تحميل فواتير المبيعات" : "Failed to load sales invoices");
        throw error;
      }
      const pageRows = (data ?? []) as any as Invoice[];
      return { rows: pageRows, hasMore: pageRows.length === INVOICES_PAGE_SIZE };
    },
    enabled:
      searchLookupReady &&
      (statusTab !== "cash" || cashCustomerIdsReady) &&
      (!needsSummaryIds || summaryFetched),
    getNextPageParam: (lastPage, pages) => (lastPage.hasMore ? pages.length : undefined),
    initialPageParam: 0,
    // القائمة الأساسية المخزّنة أولاً (تصفّى محلياً بالتبويب فوراً)، وإلا
    // البيانات السابقة كما كان — والفلتر المحلي يطبّق نفس الشروط عليها.
    placeholderData: (previousData) =>
      (qc.getQueryData(baseListQueryKey) as typeof previousData | undefined) ?? previousData,
    staleTime: 30_000,
  });

  const rows = useMemo(
    () => invoicePages?.pages.flatMap((page) => page.rows) ?? [],
    [invoicePages],
  );

  /*
   * One breakdown per row, shared by every column and by the card/list
   * renderers.
   *
   * Each of those used to call `resolveSalesStatusBreakdown(inv)` on its own
   * render — up to four breakdowns per row, with the same answer. Resolving it
   * once here is what turns a filter keystroke from "recompute 50×4 status
   * objects" into "read a Map."
   *
   * Must stay BELOW `rows`: it is read during render, and a `const` declared
   * earlier would be in its temporal dead zone (`Cannot access 'rows' before
   * initialization`).
   */
  const breakdownById = useMemo(() => {
    const map = new Map<string, InvoiceStatusBreakdown>();
    for (const inv of rows) map.set(inv.id, resolveSalesStatusBreakdown(inv));
    return map;
  }, [rows]);
  const breakdownOf = useCallback(
    (inv: Invoice) => breakdownById.get(inv.id) ?? resolveSalesStatusBreakdown(inv),
    [breakdownById],
  );

  const canEditInvoiceRow = useCallback(
    (inv: Invoice) => canEditInvoices && breakdownById.get(inv.id)?.canEdit === true,
    [canEditInvoices, breakdownById],
  );

  // زر «مرتجع» — يفتح شاشة المرتجع على الفاتورة مباشرة (?invoiceId=) ويُمنع عند الإرجاع الكامل
  const canReturnInvoiceRow = useCallback(
    (inv: Invoice) => isModuleEnabled("returns") && breakdownById.get(inv.id)?.canReturn === true,
    [isModuleEnabled, breakdownById],
  );

  // Centralized Sales Realtime subscription via RealtimeManager
  useSalesRealtime({ queryKey: salesKeys.all });

  async function openInvoice(inv: Invoice) {
    setSelected(inv);
    setLoadingLines(true);
    setSelectedReturns([]);
    setSelectedSplitLegs(null);
    if (isSplitPaymentValue(inv.payment_method, inv.note)) {
      void fetchInvoiceSplitLegs("sales", inv.id).then((rows) =>
        setSelectedSplitLegs({ invoiceId: inv.id, rows }),
      );
    }
    setSelectedReturnSummary(null);
    setProfitAnalysis(null);
    try {
      const { data, error } = await supabase
        .from("sales_invoice_items")
        .select(
          "id,product_id,quantity,unit_price,tax,total,line_type,stock_effect,entered_quantity,entered_unit_price,uom_id,uom_conversion_factor,uom_quantity_increment,products(name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
        )
        .eq("invoice_id", inv.id);

      const loadedLines = !error ? ((data ?? []) as any as Line[]) : [];
      if (!error) {
        setLines(loadedLines);
      }
      if (canViewProfit && loadedLines.length > 0) {
        setLoadingProfit(true);
        void fetchSalesInvoiceProfit(inv.id, loadedLines, Number(inv.discount) || 0)
          .then((analysis) => setProfitAnalysis({ invoiceId: inv.id, analysis }))
          .catch(() => setProfitAnalysis(null))
          .finally(() => setLoadingProfit(false));
      }
      const { returns, returnSummary } = await fetchInvoiceReturnsAndSummary(
        "sales",
        inv.id,
        loadedLines,
      );
      setSelectedReturns(returns);
      setSelectedReturnSummary(returnSummary);
    } finally {
      setLoadingLines(false);
    }
  }

  /*
   * فتح فاتورة بعينها من رابط خارجي (`/sales?invoiceId=`). نجلبها مباشرة بدل
   * انتظار ظهورها في الصفحات المحمّلة، ثم نزيل المعامل حتى لا تُفتح مجدداً عند
   * إغلاق النافذة أو تحديث الصفحة.
   */
  const handledInvoiceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!searchInvoiceId || handledInvoiceIdRef.current === searchInvoiceId) return;
    handledInvoiceIdRef.current = searchInvoiceId;
    void (async () => {
      const { data, error } = await supabase
        .from("sales_invoices")
        .select(SALES_INVOICE_SELECT)
        .eq("id", searchInvoiceId)
        .maybeSingle();
      if (!error && data) void openInvoice(data as any as Invoice);
      navigate({
        to: "/sales",
        search: (prev: Record<string, unknown>) => ({ ...prev, invoiceId: undefined }),
        replace: true,
      } as never);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInvoiceId]);

  async function openPrintPreview(inv: Invoice) {
    setSelected(inv);
    setLoadingLines(true);
    try {
      const { data, error } = await supabase
        .from("sales_invoice_items")
        .select(
          "id,quantity,unit_price,tax,total,line_type,stock_effect,entered_quantity,entered_unit_price,uom_id,uom_conversion_factor,products(name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
        )
        .eq("invoice_id", inv.id);
      if (error) throw error;

      const invoiceLines = (data ?? []) as any as Line[];
      setLines(invoiceLines);
      const doc = await buildDoc(inv, invoiceLines);
      if (doc) setPrintDoc(doc);
    } catch {
      toast.error(
        isRtl ? "تعذر تحميل بنود الفاتورة للطباعة" : "Could not load invoice items for printing.",
      );
    } finally {
      setLoadingLines(false);
    }
  }

  const copyInvoiceNumber = (invNum: string, id: string) => {
    navigator.clipboard.writeText(invNum);
    setCopiedInvoiceId(id);
    toast.success(isRtl ? `تم نسخ رقم الفاتورة: ${invNum}` : `Invoice number copied: ${invNum}`);
    setTimeout(() => setCopiedInvoiceId(null), 2000);
  };

  const pmLabel = useCallback(
    (m: string, note?: string | null) => {
      // Split detection and naming both come from the catalogue module, so this
      // screen no longer keeps its own copy of either.
      if (isSplitPaymentValue(m, note)) {
        return paymentMethodLabel("split", isRtl ? "ar" : "en");
      }
      return paymentMethodLabel(m, isRtl ? "ar" : "en");
    },
    [isRtl],
  );
  const pmChip = (m: string, note?: string | null, className?: string) => (
    <PaymentMethodChip
      value={isSplitPaymentValue(m, note) ? "split" : m}
      note={note}
      lang={isRtl ? "ar" : "en"}
      className={className}
    />
  );

  const resolveInvoiceVessel = useCallback(
    (inv: Invoice): string | null => {
      // الفاتورة المجزأة لها أكثر من وعاء؛ وعاء الرأس يخص جزءًا واحدًا فقط
      // وعرضه يوهم أن المبلغ كله دخل/خرج منه. التفاصيل تعرض كل جزء ووعاءه.
      if (isSplitPaymentValue(inv.payment_method, inv.note)) return null;
      if (inv.cashbox_id) {
        const box = cashboxes.find((c) => c.id === inv.cashbox_id);
        if (box) return isRtl ? box.name_ar : box.name_en || box.name_ar;
      }
      if (inv.bank_account_id) {
        const acc = bankAccounts.find((b) => b.id === inv.bank_account_id);
        if (acc) return isRtl ? acc.name_ar : acc.name_en || acc.name_ar;
      }
      const pm = (inv.payment_method || "").toLowerCase();
      if (pm === "credit" || pm === "split" || Number(inv.paid) <= 0) return null;
      return defaultVesselLabel(pm, isRtl ? "ar" : "en");
    },
    [cashboxes, bankAccounts, isRtl],
  );

  const invoiceStatusMeta = (status: string) => {
    const labels: Record<string, string> = {
      draft: isRtl ? "مسودة" : "Draft",
      confirmed: isRtl ? "مؤكدة" : "Confirmed",
      partial_return: isRtl ? "مرتجع جزئي" : "Partial Return",
      paid: isRtl ? "مدفوعة بالكامل" : "Paid",
      partial: isRtl ? "دفع جزئي" : "Partial",
      unpaid: isRtl ? "غير مسددة (آجل)" : "Unpaid",
      closed_by_return: isRtl ? "مغلقة بالمرتجع" : "Closed by Return",
      cancelled: isRtl ? "ملغاة" : "Cancelled",
      returned: isRtl ? "مرتجعة بالكامل" : "Fully Returned",
      received: isRtl ? "مستلمة" : "Received",
      completed: isRtl ? "مكتملة" : "Completed",
    };
    const tones: Record<string, { badge: string; bar: string }> = {
      draft: {
        badge: "border-border bg-surface-2 text-muted-foreground",
        bar: "bg-slate-400",
      },
      confirmed: {
        badge: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
        bar: "bg-sky-500",
      },
      partial_return: {
        badge: "border-orange-500/35 bg-orange-500/10 text-orange-600 dark:text-orange-400",
        bar: "bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.45)]",
      },
      paid: {
        badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
        bar: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]",
      },
      partial: {
        badge: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
        bar: "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]",
      },
      unpaid: {
        badge: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
        bar: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]",
      },
      closed_by_return: {
        badge: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
        bar: "bg-violet-500",
      },
      cancelled: {
        badge: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
        bar: "bg-red-500",
      },
      returned: {
        badge: "border-violet-500/35 bg-violet-500/10 text-violet-600 dark:text-violet-400",
        bar: "bg-violet-500",
      },
      received: {
        badge: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
        bar: "bg-cyan-500",
      },
      completed: {
        badge: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
        bar: "bg-teal-500",
      },
    };
    return {
      label: labels[status] ?? status,
      ...(tones[status] ?? {
        badge: "border-border bg-surface-2 text-muted-foreground",
        bar: "bg-muted-foreground/30",
      }),
    };
  };

  const statusLabel = (status: string) => invoiceStatusMeta(status).label;

  const statusBadge = (status: string) => {
    const meta = invoiceStatusMeta(status);
    const Icon =
      status === "paid" || status === "completed" || status === "received"
        ? CheckCircle2
        : status === "partial" || status === "confirmed" || status === "partial_return"
          ? Clock
          : status === "cancelled" || status === "returned" || status === "closed_by_return"
            ? XCircle
            : status === "unpaid"
              ? AlertCircle
              : FileText;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.badge}`}
      >
        <Icon className="h-3 w-3" />
        {meta.label}
      </span>
    );
  };

  const fetchInvoiceMessageLines = async (inv: Invoice) => {
    const sourceLines =
      selected?.id === inv.id && lines.length > 0
        ? lines
        : (((
            await supabase
              .from("sales_invoice_items")
              .select(
                "id,quantity,unit_price,tax,total,line_type,stock_effect,entered_quantity,entered_unit_price,uom_id,uom_conversion_factor,products(name,name_ar,sku),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
              )
              .eq("invoice_id", inv.id)
          ).data ?? []) as any as Line[]);

    return sourceLines.map((line) => ({
      name: isRtl
        ? line.products?.name_ar || line.products?.name || "صنف"
        : line.products?.name || line.products?.name_ar || "Item",
      quantity: Number(line.entered_quantity ?? line.quantity ?? 0),
      unit: isRtl
        ? line.uom?.name_ar || line.uom?.name || null
        : line.uom?.name || line.uom?.name_ar || null,
      total: Number(line.total ?? 0),
    }));
  };

  const renderSalesInvoiceMessage = async (inv: Invoice) => {
    // أعد قراءة رأس الفاتورة والعميل لحظة الإرسال حتى لا تُبنى الرسالة على
    // صف قديم بقي في قائمة المبيعات أو في كاش المتصفح بعد عملية تحصيل.
    const { data: freshInvoice } = await supabase
      .from("sales_invoices")
      .select(
        "id,invoice_number,status,subtotal,total,paid,payment_method,created_at,customer_id,customers(id,name,phone,balance)",
      )
      .eq("id", inv.id)
      .maybeSingle();
    const current = (freshInvoice as unknown as Invoice | null) ?? inv;
    const remaining = Math.max(0, Number(current.total) - Number(current.paid));
    const invoiceLines = await fetchInvoiceMessageLines(current);
    const customerBalance =
      current.customers?.balance != null ? Number(current.customers.balance) : remaining;
    return renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        moduleKey: "pos_sales",
        customer: {
          id: current.customer_id || "",
          name: current.customers?.name || (isRtl ? "العميل الكريم" : "Valued Customer"),
          phone: current.customers?.phone,
          balance: customerBalance,
        },
        invoice: {
          id: current.id,
          invoiceNumber: current.invoice_number,
          date: current.created_at,
          subtotal: Number(current.subtotal || current.total),
          total: Number(current.total),
          paid: Number(current.paid),
          remaining,
          status: current.status,
          linesCount: invoiceLines.length,
          lines: invoiceLines,
        },
        payment: {
          receiptNumber: current.invoice_number,
          date: current.created_at,
          amount: Number(current.paid),
          method: current.payment_method,
          remainingBalance: remaining,
          invoiceNumber: current.invoice_number,
        },
        language: isRtl ? "ar" : "en",
      }),
    );
  };

  const shareInvoiceSms = async (inv: Invoice) => {
    const rendered = await renderSalesInvoiceMessage(inv);
    if (rendered.canSendSms && rendered.smsUrl) {
      window.open(rendered.smsUrl, "_blank", "noopener,noreferrer");
      return;
    }
    toast.warning(
      isRtl
        ? "تعذر الإرسال؛ تحقق من رقم العميل وتفعيل الرسائل النصية لهذا النوع من الرسائل."
        : "Unable to send. Check the customer phone number and SMS settings for this message type.",
    );
  };

  const shareInvoiceWhatsApp = async (inv: Invoice) => {
    const whatsappWindow = window.open("about:blank", "_blank");
    const rendered = await renderSalesInvoiceMessage(inv);
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      if (whatsappWindow) {
        whatsappWindow.location.href = rendered.whatsAppUrl;
      } else {
        window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }
    whatsappWindow?.close();
    toast.warning(
      isRtl
        ? "تعذر الإرسال؛ تحقق من رقم العميل وتفعيل واتساب لهذا النوع من الرسائل."
        : "Unable to send. Check the customer phone number and WhatsApp settings for this message type.",
    );
  };

  // Quick Collect trigger مع الحماية الصارمة من السداد المزدوج أو التحصيل على فاتورة مرتجعة بالكامل
  const triggerQuickCollect = (inv: Invoice) => {
    const breakdown = breakdownOf(inv);
    const remaining = breakdown.financials.remainingDue;
    if (!breakdown.canCollect) {
      toast.info(
        breakdown.documentStatus === "fully_returned"
          ? isRtl
            ? "الفاتورة مرتجعة بالكامل ولا يمكن التحصيل عليها."
            : "Invoice is fully returned and cannot be collected."
          : isRtl
            ? "هذه الفاتورة مسددة بالكامل ولا تحتاج إلى أي تحصيل إضافي."
            : "Invoice is fully settled and requires no additional collection.",
      );
      return;
    }
    setCollectionTarget({
      invoiceId: inv.id,
      customerId: inv.customer_id,
      customerName: party(inv).name,
      phone: inv.customers?.phone || undefined,
      balance: remaining,
    });
    setCollectionOpen(true);
  };

  // Build Invoice Document for Print & PDF
  async function buildDoc(
    invoice: Invoice | null = selected,
    invoiceLines: Line[] = lines,
  ): Promise<InvoiceDoc | null> {
    if (!invoice) return null;
    const [{ data: cs }, settlement] = await Promise.all([
      supabase.from("company_settings").select("*").limit(1).maybeSingle(),
      fetchStoredInvoiceSettlement("sales", invoice.id, isRtl ? "ar" : "en"),
    ]);
    const breakdown = resolveSalesStatusBreakdown(invoice);
    const langCode = isRtl ? "ar" : "en";
    const docStatusLabel = getDocumentStatusMeta(breakdown.documentStatus, langCode).label;
    const payStatusLabel = getPaymentStatusMeta(breakdown.paymentStatus, langCode).label;
    // البنود: السعر المُدخل (entered_unit_price) بعملة المستند أصلًا؛ أما المخزن
    // بالأساسية (unit_price/total) فيُقسم على سعر الصرف حين تكون الفاتورة أجنبية.
    const rate =
      settlement?.exchangeRate && settlement.exchangeRate > 0 ? settlement.exchangeRate : 1;
    const foreignDoc = Boolean(
      settlement?.currencyCode &&
      settlement.baseCurrencyCode &&
      settlement.currencyCode !== settlement.baseCurrencyCode,
    );
    const baseDoc: InvoiceDoc = {
      title: isRtl ? "فاتورة مبيعات ضريبية" : "Tax Sales Invoice",
      number: invoice.invoice_number,
      date: invoice.created_at,
      partyLabel: isRtl ? "العميل / المشترى:" : "Bill To:",
      partyName: party(invoice).name,
      partyPhone: invoice.customers?.phone || undefined,
      warehouse: hasMultiWarehouse ? (whName(invoice.warehouses) ?? undefined) : undefined,
      payment: pmLabel(invoice.payment_method, invoice.note),
      status: breakdown.hasReturns ? `${docStatusLabel} — ${payStatusLabel}` : payStatusLabel,
      lines: invoiceLines.map((l) => ({
        product: l.products?.name_ar || l.products?.name || "—",
        qty: Number(l.entered_quantity ?? l.quantity),
        unit: (l as any).uom?.name_ar || (l as any).uom?.name || undefined,
        price:
          l.entered_unit_price != null
            ? Number(l.entered_unit_price)
            : (l as any).original_unit_price != null
              ? Number((l as any).original_unit_price)
              : foreignDoc
                ? Number(l.unit_price) / rate
                : Number(l.unit_price),
        total:
          (l as any).original_total != null
            ? Number((l as any).original_total)
            : foreignDoc
              ? Number(l.total) / rate
              : Number(l.total),
      })),
      subtotal: Number(invoice.subtotal),
      tax: Number(invoice.tax),
      discount: Number(invoice.discount),
      total: Number(invoice.total),
      paid: Number(invoice.paid),
      company: cs
        ? {
            // Company Profile only — never invent a company name or phone.
            name: (cs as any).name || undefined,
            phone: (cs as any).phone || undefined,
            logo: (cs as any).logo_url || undefined,
            address: (cs as any).address || undefined,
            email: (cs as any).email || undefined,
            vat: (cs as any).tax_number || undefined,
          }
        : undefined,
      currency:
        (cs as any)?.currency_symbol?.trim() || (cs as any)?.currency || (isRtl ? "ريال" : ""),
    };
    // الرأس مخزن بالأساسية → يُحوّل لعملة المستند، مع سعر الصرف وأرجل السداد.
    return applyInvoiceSettlement(baseDoc, settlement, { linesInDocumentCurrency: true });
  }

  async function doPDF() {
    const doc = await buildDoc();
    if (doc) generateInvoicePDF(doc);
  }

  const metrics = summaryPartitions.metrics;

  // All available warehouses (from lookup + any loaded invoice rows)
  const availableWarehouses = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of warehousesList) {
      map.set(w.id, whName(w) || w.name);
    }
    for (const r of rows) {
      if (r.warehouse_id && r.warehouses && !map.has(r.warehouse_id)) {
        map.set(r.warehouse_id, whName(r.warehouses) || r.warehouses.name);
      }
    }
    return Array.from(map.entries());
  }, [warehousesList, rows, whName]);

  const { data: filterCustomers = [] } = usePartyFilterOptions("customer");
  const salesFilterDefinitions: FilterDefinition[] = useMemo(() => {
    const defs: FilterDefinition[] = [
      {
        key: "created_at",
        label: isRtl ? "الفترة الزمنية (تاريخ الفاتورة)" : "Date Range",
        type: "date-range",
      },
      {
        key: "customer_id",
        label: isRtl ? "العميل" : "Customer",
        type: "select",
        options: partyFilterOptions(filterCustomers, "customer", isRtl),
        picker: partyPicker("customer", isRtl),
      },
      {
        key: "status",
        label: isRtl ? "حالة الفاتورة والسداد" : "Invoice & Payment Status",
        type: "select",
        options: invoiceStatusFilterOptions(
          ["paid", "partial", "unpaid", "partial_return", "returned", "cancelled", "draft"],
          isRtl,
        ),
        picker: invoiceStatusPicker(isRtl),
      },
      {
        key: "payment_method",
        label: isRtl ? "طريقة السداد" : "Payment Method",
        type: "select",
        // الخيارات من الكتالوج (قيمة `legacyValue` المخزّنة)، مع أيقونات وعائلات
        // منتقي الدفع نفسه، و«دفع بأكثر من طريقة» للفواتير المجزأة.
        options: catalogPaymentMethodFilterOptions(isRtl, {
          includeSplit: true,
          party: "customer",
        }),
        picker: paymentMethodPicker(isRtl),
      },
    ];

    if (hasMultiWarehouse && availableWarehouses.length > 0) {
      defs.push({
        key: "warehouse_id",
        label: isRtl ? "المستودع / المخزن" : "Warehouse",
        type: "select",
        options: iconFilterOptions(
          availableWarehouses.map(([id, name]) => ({ value: id, label: name })),
          WarehouseIcon,
          "from-indigo-500/90 to-violet-600/90",
        ),
        picker: {
          title: isRtl ? "المستودع / المخزن" : "Warehouse",
          subtitle: isRtl ? "اعرض فواتير مستودع محدد" : "Show one warehouse's invoices",
          icon: <WarehouseIcon />,
          allDescription: isRtl ? "كل المستودعات" : "All warehouses",
        },
      });
    }

    return defs;
  }, [isRtl, hasMultiWarehouse, availableWarehouses, filterCustomers]);

  const salesSortOptions: SortOption[] = useMemo(
    () => [
      { value: "cash_first", label: isRtl ? "البيع النقدي أولاً" : "Cash sales first" },
      { value: "date_desc", label: isRtl ? "الأحدث تاريخاً" : "Newest Date" },
      { value: "date_asc", label: isRtl ? "الأقدم تاريخاً" : "Oldest Date" },
      { value: "total_desc", label: isRtl ? "الأعلى قيمة (الإجمالي)" : "Highest Total" },
      { value: "total_asc", label: isRtl ? "الأقل قيمة (الإجمالي)" : "Lowest Total" },
      { value: "remaining_desc", label: isRtl ? "الأعلى متبقي (الآجل)" : "Highest Due" },
      { value: "number_asc", label: isRtl ? "رقم الفاتورة" : "Invoice Number" },
    ],
    [isRtl],
  );

  /*
   * Classic table columns.
   *
   * Mirrors the products table: every column carries its own `sortValue` so a
   * header click sorts on the *displayed* value (localized customer name, the
   * translated payment label) rather than a raw database field the operator
   * cannot see. Cells stay on one line and let the long values truncate, which
   * is what keeps a dense finance table scannable.
   */
  const columns = useMemo<DataTableColumn<Invoice>[]>(() => {
    const cols: DataTableColumn<Invoice>[] = [
      {
        key: "invoice_number",
        header: isRtl ? "رقم الفاتورة" : "Invoice #",
        sortable: true,
        width: "w-[190px]",
        sortValue: (inv) => inv.invoice_number,
        cell: (inv) => (
          <div className="flex flex-col py-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate font-mono text-xs font-bold text-primary">
                {inv.invoice_number}
              </span>
              <CopyNumberButton value={inv.invoice_number} />
              <VoucherRevisionBadge
                revision={inv.revision_count}
                onClick={(event) => {
                  event.stopPropagation();
                  setRevisionsTarget({ id: inv.id, number: inv.invoice_number });
                }}
              />
            </div>
            <VortexDateBadge date={inv.created_at} variant="subtle" size="sm" />
          </div>
        ),
      },
      {
        key: "customer",
        header: isRtl ? "العميل" : "Customer",
        sortable: true,
        width: "w-[220px]",
        sortValue: (inv) => party(inv).name,
        cell: (inv) => {
          const { name, isCash, isLinked, walkIn } = party(inv);
          return (
            <div className="flex items-center gap-2 py-0.5">
              {walkIn ? (
                <WalkInAvatar name={name} className="size-7 text-[10px]" />
              ) : isCash ? (
                <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-[10px] font-bold text-primary">
                  <ShoppingBag className="size-3.5" />
                </span>
              ) : (
                <PartyAvatar name={name} className="size-7 text-[10px]" />
              )}
              <div className="min-w-0">
                <span
                  className={`block truncate text-xs ${isLinked ? "font-medium text-foreground" : "font-medium italic text-muted-foreground"}`}
                >
                  {name}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">
                  {walkIn
                    ? isRtl
                      ? "اسم عابر · بيع نقدي"
                      : "Walk-in · cash sale"
                    : isCash
                      ? isRtl
                        ? "بيع نقدي"
                        : "Cash sale"
                      : (inv.customers?.phone ?? "")}
                </span>
              </div>
            </div>
          );
        },
      },
    ];

    if (hasMultiWarehouse) {
      cols.push({
        key: "warehouse",
        header: isRtl ? "المستودع" : "Warehouse",
        sortable: true,
        width: "w-[130px]",
        sortValue: (inv) => whName(inv.warehouses) ?? "",
        cell: (inv) => (
          <span className="block truncate text-xs text-muted-foreground">
            {whName(inv.warehouses) ?? "—"}
          </span>
        ),
      });
    }

    cols.push(
      {
        key: "payment_method",
        header: isRtl ? "طريقة السداد" : "Payment",
        sortable: true,
        width: "w-[160px]",
        sortValue: (inv) => pmLabel(inv.payment_method, inv.note),
        cell: (inv) => {
          const vessel = resolveInvoiceVessel(inv);
          return (
            <div className="flex flex-col items-start gap-0.5 py-0.5">
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                <PaymentMethodChip
                  value={
                    isSplitPaymentValue(inv.payment_method, inv.note) ? "split" : inv.payment_method
                  }
                  note={inv.note}
                  lang={isRtl ? "ar" : "en"}
                  className="whitespace-nowrap rounded-lg border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                />
              </span>
              {vessel && (
                <span className="max-w-[150px] truncate ps-1 text-[10px] text-muted-foreground">
                  {vessel}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "document_status",
        header: isRtl ? "حالة الفاتورة / المرتجع" : "Document / Return",
        sortable: true,
        width: "w-[155px]",
        sortValue: (inv) => breakdownOf(inv).documentStatus,
        cell: (inv) => (
          <InvoiceDocumentStatusBadge
            status={breakdownOf(inv).documentStatus}
            lang={isRtl ? "ar" : "en"}
            size="sm"
          />
        ),
      },
      {
        key: "payment_status",
        header: isRtl ? "حالة السداد" : "Payment Status",
        sortable: true,
        width: "w-[155px]",
        sortValue: (inv) => breakdownOf(inv).paymentStatus,
        cell: (inv) => (
          <InvoicePaymentStatusBadge
            status={breakdownOf(inv).paymentStatus}
            lang={isRtl ? "ar" : "en"}
            size="sm"
          />
        ),
      },
      {
        key: "total",
        header: isRtl ? "الإجمالي / الصافي" : "Total / Net",
        align: "end",
        sortable: true,
        width: "w-[144px]",
        sortValue: (inv) => Number(inv.total) || 0,
        cell: (inv) => {
          const bd = breakdownOf(inv);
          const foreignTotal = formatForeignSalesTotal(inv, bd.financials.originalTotal);
          return (
            <div className="flex flex-col py-0.5">
              <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                {toSystemDigits(money(bd.financials.originalTotal))}
              </span>
              {foreignTotal && (
                <span className="font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                  {foreignTotal}
                </span>
              )}
              {bd.hasReturns && (
                <span className="font-mono text-[10px] font-medium tabular-nums text-orange-600 dark:text-orange-400">
                  {isRtl ? "صافي: " : "Net: "}
                  {toSystemDigits(money(bd.financials.netAfterReturn))}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "paid",
        header: isRtl ? "المسدد / المستحق" : "Settled / Due",
        align: "end",
        sortable: true,
        width: "w-[146px]",
        sortValue: (inv) => Number(inv.paid) || 0,
        cell: (inv) => {
          const bd = breakdownOf(inv);
          const { netSettled, remainingDue } = bd.financials;
          return (
            <div className="flex flex-col py-0.5">
              <span className="font-mono text-xs font-medium tabular-nums text-emerald-500">
                {toSystemDigits(money(netSettled))}
              </span>
              {bd.documentStatus === "fully_returned" ? (
                <span className="text-[10px] text-violet-600 dark:text-violet-400">
                  {isRtl ? "مغلقة بالمرتجع" : "Closed by Return"}
                </span>
              ) : remainingDue > 0 ? (
                <span className="font-mono text-[10px] font-semibold tabular-nums text-rose-500">
                  {toSystemDigits(money(remainingDue))}
                </span>
              ) : (
                <span className="text-[10px] text-muted-foreground">
                  {isRtl ? "خالص" : "Settled"}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "actions",
        header: t("common.actions"),
        align: "end",
        width: "w-[144px]",
        cell: (inv) => {
          const bd = breakdownOf(inv);
          return (
            <div className="inline-flex items-center gap-1.5 pe-2">
              {canEditInvoices && bd.canEdit && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  tooltip
                  ariaLabel={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                  icon={<Pencil />}
                  round
                  onClick={(event) => {
                    event.stopPropagation();
                    openEditInvoice(inv);
                  }}
                />
              )}
              {bd.canCollect && (
                <IconButton
                  size="sm"
                  variant="outline"
                  tooltip
                  ariaLabel={isRtl ? "تحصيل سريع" : "Quick Collect"}
                  icon={<Wallet />}
                  round
                  onClick={(event) => {
                    event.stopPropagation();
                    triggerQuickCollect(inv);
                  }}
                />
              )}
              <IconButton
                size="sm"
                variant="ghost"
                tooltip
                ariaLabel={isRtl ? "عرض التفاصيل" : "View details"}
                icon={<Eye />}
                round
                onClick={(event) => {
                  event.stopPropagation();
                  openInvoice(inv);
                }}
              />
            </div>
          );
        },
      },
    );

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRtl, hasMultiWarehouse, t, resolveInvoiceVessel, canEditInvoices, breakdownOf]);

  // Every derived value the list needs (status breakdown, party, searchable
  // text, timestamp) is resolved ONCE here. Changing the search text or the
  // sort therefore never re-resolves a row — it only re-reads these records.
  const preparedRows = useMemo(
    () =>
      prepareSalesInvoices(rows, {
        lang: isRtl ? "ar" : "en",
        cashCustomerIds,
        walkInFallbackLabel: isRtl ? WALK_IN_FALLBACK.ar : WALK_IN_FALLBACK.en,
      }),
    [rows, isRtl, cashCustomerIds],
  );

  // Single-pass refinement + precomputed-key sort on the already server-filtered page rows
  const filteredRows = useMemo(
    () =>
      filterAndSortSalesInvoices<Invoice>(preparedRows, {
        statusTab,
        filters,
        // The local filter runs on the *typed* text, not the deferred one: it is
        // pure and synchronous, so there is nothing to wait for.
        search,
        sortKey,
        sort,
        customerId: searchCustomerId,
        lang: isRtl ? "ar" : "en",
        cashCustomerIds,
        walkInFallbackLabel: isRtl ? WALK_IN_FALLBACK.ar : WALK_IN_FALLBACK.en,
      }),
    [
      preparedRows,
      statusTab,
      filters,
      search,
      sortKey,
      sort,
      searchCustomerId,
      isRtl,
      cashCustomerIds,
    ],
  );

  const activeFiltersCount = useMemo(() => countActiveToolbarFilters(filters), [filters]);

  const displayMatchingCount = useMemo(() => {
    if (!summaryFetched) return filteredRows.length;
    if (statusTab === "cash" && !effectiveStatus) return metrics.cashCount;
    if (effectiveStatus === "paid") return metrics.paidCount;
    if (effectiveStatus === "partial") return metrics.partialCount;
    if (effectiveStatus === "unpaid") return metrics.unpaidCount;
    if (effectiveStatus === "partial_return") return metrics.partialReturnCount;
    if (effectiveStatus === "cancelled") return metrics.cancelledCount;
    if (effectiveStatus === "returned") return metrics.returnedCount;
    if (effectiveStatus === "draft") return metrics.draftCount;
    return metrics.totalCount;
  }, [summaryFetched, statusTab, effectiveStatus, metrics, filteredRows.length]);

  const handleStatusTabChange = useCallback((id: string) => {
    setStatusTab(id as StatusTab);
    setFilters((prev) => nextFiltersOnStatusTabChange(prev));
  }, []);

  const handleToolbarFiltersChange = useCallback((nextFilters: FilterValues) => {
    setFilters(nextFilters);
    setStatusTab((prevTab) => nextStatusTabOnFiltersChange(prevTab, nextFilters));
  }, []);

  return (
    <div className="flex items-start gap-4">
      {/* شريط التنقل الجانبي لصفحات قسم المبيعات — يظهر من lg لأعلى */}
      <SectionSideNav section="sales" />
      <div className="min-w-0 flex-1 space-y-6 pb-12">
        {/* ─── Unified Top Header & Quick Action Bar — Full width & responsive ─── */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between w-full">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
                {t("sales.title") || (isRtl ? "المبيعات والفواتير" : "Sales & Invoices")}
              </h1>
              <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                {toSystemDigits(displayMatchingCount.toString())}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t("sales.subtitle") ||
                (isRtl
                  ? "متابعة فواتير المبيعات، المدفوعات، التحصيلات الفورية والطباعة الفاخرة"
                  : "Track sales invoices, collections, payment statuses and luxury printing")}
            </p>
          </div>

          {/* Quick action buttons row */}
          <div className="flex w-full sm:w-auto items-center justify-end gap-2">
            {/* Main Action buttons */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              {isModuleEnabled("milling_operations") && (
                <Link
                  to="/milling/intake"
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 sm:px-3.5 text-xs font-semibold text-amber-700 dark:text-amber-300 shadow-xs transition hover:bg-amber-500/20"
                  title={isRtl ? "استقبال وفواتير الطحن" : "Milling Desk"}
                >
                  <Scale className="h-4 w-4 shrink-0 text-amber-600" />
                  <span className="hidden xs:inline">
                    {isRtl ? "خدمات وفواتير الطحن" : "Milling Desk"}
                  </span>
                </Link>
              )}
              <Link
                to="/pos"
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-primary px-3 sm:px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95"
                title={
                  t("sales.new_invoice") ||
                  (isRtl ? "فاتورة جديدة (نقطة البيع)" : "New Invoice (POS)")
                }
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>
                  {t("sales.new_invoice") ||
                    (isRtl ? "فاتورة جديدة (نقطة البيع)" : "New Invoice (POS)")}
                </span>
              </Link>
              <Link
                to="/sales-invoice/new"
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-primary px-3 sm:px-3.5 text-xs font-semibold text-primary-foreground shadow-xs transition hover:opacity-95"
                title={isRtl ? "إنشاء فاتورة مبيعات" : "Create sales invoice"}
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>{isRtl ? "إنشاء فاتورة مبيعات" : "Create sales invoice"}</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Vortex Metrics Cards - 2 Columns on Mobile, 4 on Desktop */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <VortexMetricCard
            title={isRtl ? "إجمالي المبيعات" : "Total Revenue"}
            value={toSystemDigits(money(metrics.totalRevenue))}
            subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${isRtl ? "فاتورة مسجلة" : "invoices"}`}
            icon={<TrendingUp className="h-4 w-4 text-emerald-500" />}
            gradient="emerald"
          />
          <VortexMetricCard
            title={isRtl ? "المبالغ المحصلة" : "Collected Cash"}
            value={toSystemDigits(money(metrics.totalPaid))}
            subtitle={`${toSystemDigits(metrics.paidCount.toString())} ${isRtl ? "مسددة بالكامل" : "fully paid"}`}
            icon={<CheckCircle2 className="h-4 w-4 text-blue-500" />}
            gradient="blue"
          />
          <VortexMetricCard
            title={isRtl ? "المتبقي والآجل" : "Receivables & Due"}
            value={toSystemDigits(money(metrics.totalPending))}
            subtitle={`${toSystemDigits((metrics.unpaidCount + metrics.partialCount).toString())} ${isRtl ? "فواتير معلقة" : "pending invoices"}`}
            icon={<Clock className="h-4 w-4 text-amber-500" />}
            gradient="amber"
          />
          <VortexMetricCard
            title={isRtl ? "متوسط قيمة الفاتورة" : "Average Ticket"}
            value={toSystemDigits(money(metrics.avgTicket))}
            subtitle={isRtl ? "لكل عملية بيع نشطة" : "per active sale"}
            icon={<Receipt className="h-4 w-4 text-purple-500" />}
            gradient="purple"
          />
        </div>

        {/* ─── Standard VORTEX TableToolbar: Search + Filters + Sort + View Toggle + Action ─── */}
        <RecordsView<Invoice>
          toolbar={
            <TableToolbar
              sticky={false}
              lang={isRtl ? "ar" : "en"}
              search={{
                value: search,
                onValueChange: setSearch,
                // No debounce on the field: the local filter is synchronous, so
                // the list reacts under the keystroke. The server refetch is
                // throttled separately through `deferredSearch`.
                loading:
                  isFilterPending || ((listFetching || summaryFetching) && !isFetchingNextPage),
                placeholder: isRtl
                  ? "ابحث برقم الفاتورة، العميل، الهاتف... (/)"
                  : "Search invoice #, customer, phone... (/)",
                resultCount: displayMatchingCount,
              }}
              filters={{
                definitions: salesFilterDefinitions,
                values: filters,
                onValueChange: handleToolbarFiltersChange,
                settingsScope: "sales",
              }}
              sort={{
                options: salesSortOptions,
                value: sortKey,
                onValueChange: (value) => {
                  setSortKey(value);
                  // Switching to a preset means the operator no longer wants the
                  // column-header order, so drop it rather than letting the table
                  // keep sorting by a column the dropdown no longer shows.
                  setSort(null);
                },
                label: isRtl ? "ترتيب" : "Sort",
              }}
              viewToggle={<RecordsViewToggle value={viewMode} onChange={setViewMode} />}
            >
              {/* Quick Filter Tabs — the shared coloured strip, visible in ALL view modes */}
              <QuickFilterBar
                value={statusTab}
                onChange={handleStatusTabChange}
                items={[
                  {
                    id: "all",
                    label: isRtl ? "الكل" : "All",
                    count: metrics.totalCount,
                    tone: "primary",
                  },
                  {
                    id: "cash",
                    label: isRtl ? "بيع نقدي" : "Cash sale",
                    count: metrics.cashCount,
                    tone: "info",
                  },
                  {
                    id: "paid",
                    label: isRtl ? "مسددة" : "Paid",
                    count: metrics.paidCount,
                    tone: "success",
                  },
                  {
                    id: "partial",
                    label: isRtl ? "دفع جزئي" : "Partial",
                    count: metrics.partialCount,
                    tone: "warning",
                  },
                  {
                    id: "unpaid",
                    label: isRtl ? "غير مسددة (آجلة)" : "Unpaid",
                    count: metrics.unpaidCount,
                    tone: "danger",
                  },
                  {
                    id: "partial_return",
                    label: isRtl ? "مرتجع جزئي" : "Partial Return",
                    count: metrics.partialReturnCount,
                    tone: "warning",
                  },
                  {
                    id: "returned",
                    label: isRtl ? "مرتجعة بالكامل" : "Fully Returned",
                    count: metrics.returnedCount,
                    tone: "info",
                  },
                  {
                    id: "cancelled",
                    label: isRtl ? "ملغاة" : "Cancelled",
                    count: metrics.cancelledCount,
                    tone: "danger",
                  },
                ]}
              />
            </TableToolbar>
          }
          rows={filteredRows}
          getRowId={(inv) => inv.id}
          viewMode={viewMode}
          // لا نعرض «لا توجد فواتير» من بيانات مؤقتة: إن لم تطابق الصفوف
          // المخزّنة التبويب الجديد ننتظر رد الخادم بحالة التحميل.
          loading={loading || (listIsPlaceholder && listFetching && filteredRows.length === 0)}
          refreshing={
            isFilterPending ||
            ((listFetching || summaryFetching) && !loading && !isFetchingNextPage)
          }
          columns={columns}
          sort={sort}
          onSortChange={setSort}
          infinite
          hasMore={Boolean(hasNextPage) && !listIsPlaceholder}
          onLoadMore={() => {
            if (hasNextPage && !isFetchingNextPage && !listIsPlaceholder) void fetchNextPage();
          }}
          loadingMore={isFetchingNextPage}
          pageSize={INVOICES_PAGE_SIZE}
          totalCount={displayMatchingCount}
          cardsInfinite
          minWidth={hasMultiWarehouse ? 1120 : 980}
          horizontalScroll={tableUsesHorizontalScroll}
          onRowClick={(inv) => openInvoice(inv)}
          empty={{
            icon: <Receipt />,
            title: isRtl ? "لا توجد فواتير مبيعات مطابقة" : "No matching sales invoices",
            description:
              search || activeFiltersCount > 0 || statusTab !== "all"
                ? isRtl
                  ? "جرب تعديل خيارات البحث أو التصفية"
                  : "Try adjusting your search query or filters"
                : isRtl
                  ? "يمكنك إنشاء أول فاتورة عبر نقطة البيع الآن"
                  : "Start creating invoices via the POS page",
            action: (
              <Link
                to="/sales-invoice/new"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
              >
                <Plus className="h-3 w-3" />
                {isRtl ? "إنشاء فاتورة مبيعات" : "Create sales invoice"}
              </Link>
            ),
          }}
          renderCard={(inv) => {
            const bd = breakdownOf(inv);
            const { originalTotal, returnsTotal, netAfterReturn, netSettled, remainingDue } =
              bd.financials;
            const { name: customerName, isCash, walkIn } = party(inv);

            return (
              <div
                data-qa="sales-card"
                className="card-mullak group relative flex h-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3 transition-all duration-200 hover:shadow-md sm:p-4.5"
              >
                <div>
                  {/* Header: invoice number and date */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate font-mono text-sm font-bold text-primary">
                          {inv.invoice_number}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyInvoiceNumber(inv.invoice_number, inv.id);
                          }}
                          className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                          aria-label={isRtl ? "نسخ رقم الفاتورة" : "Copy invoice number"}
                        >
                          {copiedInvoiceId === inv.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <VortexDateBadge date={inv.created_at} variant="subtle" size="sm" />
                        <VoucherRevisionBadge
                          revision={inv.revision_count}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRevisionsTarget({ id: inv.id, number: inv.invoice_number });
                          }}
                        />
                        <InvoiceDualStatusBadges
                          breakdown={bd}
                          lang={isRtl ? "ar" : "en"}
                          size="sm"
                          showConfirmedDocumentBadge={false}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Customer */}
                  <div className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {walkIn ? (
                        <WalkInAvatar name={customerName} className="size-6 text-[10px]" />
                      ) : isCash ? (
                        <div className="grid size-6 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary">
                          <ShoppingBag className="size-3" />
                        </div>
                      ) : (
                        <PartyAvatar name={customerName} className="size-6 text-[10px]" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 truncate font-medium text-foreground">
                          <span className="truncate">{customerName}</span>
                          {walkIn ? (
                            <WalkInBadge lang={isRtl ? "ar" : "en"} />
                          ) : (
                            isCash && (
                              <span className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-1.5 text-[9px] font-bold text-primary">
                                {isRtl ? "نقدي" : "Cash"}
                              </span>
                            )
                          )}
                        </div>
                        {inv.customers?.phone && (
                          <div className="dir-ltr truncate font-mono text-[10px] text-muted-foreground">
                            {toSystemDigits(inv.customers.phone)}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex min-w-0 items-center justify-between gap-1.5 rounded-lg border border-border/80 bg-surface-2/60 px-2 py-1.5 text-[11px] text-muted-foreground">
                      {pmChip(
                        inv.payment_method,
                        inv.note,
                        "min-w-0 truncate text-[11px] text-muted-foreground",
                      )}
                      {resolveInvoiceVessel(inv) && (
                        <span className="max-w-[120px] truncate text-[10px] font-medium text-foreground/80">
                          {resolveInvoiceVessel(inv)}
                        </span>
                      )}
                    </div>
                  </div>

                  {hasMultiWarehouse && inv.warehouses && (
                    <div className="mt-2 truncate text-[11px] text-muted-foreground">
                      {isRtl ? "المستودع: " : "Warehouse: "}
                      {whName(inv.warehouses)}
                    </div>
                  )}

                  {/* Financial summary */}
                  <div className="mt-3 space-y-1.5 rounded-xl border border-border/60 bg-surface-2/40 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {isRtl ? "إجمالي الفاتورة" : "Total"}
                      </span>
                      <div className="flex flex-col items-end">
                        <span className="truncate font-mono text-sm font-bold text-foreground">
                          {toSystemDigits(money(originalTotal, inv.currency_code ?? undefined))}
                        </span>
                        {formatForeignSalesTotal(inv, originalTotal) && (
                          <span className="truncate font-mono text-[10px] font-medium text-muted-foreground">
                            {formatForeignSalesTotal(inv, originalTotal)}
                          </span>
                        )}
                      </div>
                    </div>
                    {bd.hasReturns && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {isRtl ? "مبلغ المرتجعات" : "Returns"}
                          </span>
                          <span className="truncate font-mono font-medium text-orange-600 dark:text-orange-400">
                            {signedMoney(returnsTotal, undefined, "−")}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {isRtl ? "الصافي بعد المرتجع" : "Net After Return"}
                          </span>
                          <span className="truncate font-mono font-semibold text-foreground">
                            {toSystemDigits(money(netAfterReturn))}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {bd.hasReturns
                          ? isRtl
                            ? "صافي المسدد"
                            : "Net Settled"
                          : isRtl
                            ? "المدفوع"
                            : "Paid"}
                      </span>
                      <span className="truncate font-mono font-medium text-emerald-500">
                        {toSystemDigits(money(netSettled))}
                      </span>
                    </div>
                    {bd.documentStatus !== "fully_returned" && remainingDue > 0 && (
                      <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-1.5 font-semibold text-rose-500">
                        <span>{isRtl ? "المتبقي المستحق" : "Remaining Due"}</span>
                        <span className="truncate font-mono">
                          {toSystemDigits(money(remainingDue))}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Actions Row */}
                <div
                  className={cn(
                    "mt-3.5 grid place-items-center gap-1 border-t border-border/60 pt-3",
                    canEditInvoiceRow(inv) ? "grid-cols-5" : "grid-cols-4",
                  )}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="contents">
                    <button
                      type="button"
                      disabled={!inv.customers?.phone}
                      onClick={() => shareInvoiceWhatsApp(inv)}
                      aria-label={isRtl ? "مشاركة عبر واتساب" : "Share via WhatsApp"}
                      className={`grid size-8 place-items-center rounded-full border transition sm:size-10 ${
                        inv.customers?.phone
                          ? "border-border/70 text-muted-foreground hover:bg-surface-2 hover:text-emerald-500 cursor-pointer"
                          : "border-border/40 text-muted-foreground/30 cursor-not-allowed opacity-50"
                      }`}
                      title={
                        !inv.customers?.phone
                          ? isRtl
                            ? "هذا العميل لا يوجد لديه رقم هاتف مسجل في النظام"
                            : "This customer has no phone number registered"
                          : isRtl
                            ? "مشاركة عبر واتساب"
                            : "Share via WhatsApp"
                      }
                    >
                      <WhatsAppIcon className="size-5" />
                    </button>
                    <button
                      type="button"
                      disabled={!inv.customers?.phone}
                      onClick={() => shareInvoiceSms(inv)}
                      aria-label={isRtl ? "مشاركة عبر رسالة نصية" : "Share via SMS"}
                      className={`grid size-8 place-items-center rounded-full border transition sm:size-10 ${
                        inv.customers?.phone
                          ? "border-border/70 text-muted-foreground hover:bg-surface-2 hover:text-blue-500 cursor-pointer"
                          : "border-border/40 text-muted-foreground/30 cursor-not-allowed opacity-50"
                      }`}
                      title={
                        !inv.customers?.phone
                          ? isRtl
                            ? "هذا العميل لا يوجد لديه رقم هاتف مسجل في النظام"
                            : "This customer has no phone number registered"
                          : isRtl
                            ? "مشاركة عبر رسالة نصية SMS"
                            : "Share via SMS"
                      }
                    >
                      <MessageSquare className="size-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openInvoice(inv)}
                      aria-label={isRtl ? "عرض التفاصيل" : "View Details"}
                      className="grid size-8 place-items-center rounded-full border border-border/70 text-muted-foreground transition hover:bg-surface-2 hover:text-foreground sm:size-10"
                      title={isRtl ? "عرض التفاصيل" : "View Details"}
                    >
                      <Eye className="size-5" />
                    </button>
                    {canEditInvoiceRow(inv) && (
                      <button
                        type="button"
                        onClick={() => openEditInvoice(inv)}
                        aria-label={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                        className="grid size-8 place-items-center rounded-full border border-amber-500/30 bg-amber-500/5 text-amber-600 dark:text-amber-400 transition hover:bg-amber-500/15 sm:size-10"
                        title={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                      >
                        <Pencil className="size-4" />
                      </button>
                    )}
                  </div>

                  {bd.canCollect ? (
                    <button
                      type="button"
                      onClick={() => triggerQuickCollect(inv)}
                      aria-label={isRtl ? "تحصيل فوري" : "Collect now"}
                      title={isRtl ? "تحصيل فوري" : "Collect now"}
                      className="grid size-8 place-items-center rounded-full bg-amber-500/10 text-amber-500 transition hover:bg-amber-500/20 sm:size-10"
                    >
                      <Wallet className="size-5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void openPrintPreview(inv)}
                      aria-label={isRtl ? "طباعة الفاتورة" : "Print invoice"}
                      title={isRtl ? "طباعة الفاتورة" : "Print invoice"}
                      className="grid size-8 place-items-center rounded-full border border-border bg-surface text-foreground transition hover:bg-surface-2 sm:size-10"
                    >
                      <Printer className="size-5" />
                    </button>
                  )}
                </div>
              </div>
            );
          }}
          renderListRow={(inv) => {
            const bd = breakdownOf(inv);
            const { originalTotal, returnsTotal, netAfterReturn, remainingDue } = bd.financials;
            const { name: customerName, isCash, walkIn } = party(inv);
            const barKey =
              bd.documentStatus === "fully_returned"
                ? "returned"
                : bd.documentStatus === "partial_return"
                  ? "partial_return"
                  : bd.legacyDisplayStatus;
            const barColor = invoiceStatusMeta(barKey).bar;

            return (
              <div className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:flex-row sm:items-center sm:p-4">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span
                    aria-hidden
                    className={`h-11 sm:h-12 w-1.5 shrink-0 rounded-full ${barColor}`}
                  />
                  <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary border border-primary/20 group-hover:bg-primary group-hover:text-primary-foreground group-hover:scale-105 transition-all">
                    <Receipt className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex min-w-0 items-center gap-0.5">
                        <span className="truncate font-mono text-sm font-bold text-primary sm:text-base">
                          {inv.invoice_number}
                        </span>
                        <CopyNumberButton value={inv.invoice_number} />
                      </span>
                      <VoucherRevisionBadge
                        revision={inv.revision_count}
                        onClick={(event) => {
                          event.stopPropagation();
                          setRevisionsTarget({ id: inv.id, number: inv.invoice_number });
                        }}
                      />
                      <InvoiceDualStatusBadges
                        breakdown={bd}
                        lang={isRtl ? "ar" : "en"}
                        size="sm"
                        showConfirmedDocumentBadge={false}
                      />
                      {pmChip(
                        inv.payment_method,
                        inv.note,
                        "truncate text-[11px] text-muted-foreground",
                      )}
                      {resolveInvoiceVessel(inv) && (
                        <span className="truncate text-[10px] text-muted-foreground">
                          • {resolveInvoiceVessel(inv)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      <span
                        className={
                          isCash
                            ? "inline-flex items-center gap-1 truncate rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary"
                            : "truncate font-medium text-foreground"
                        }
                      >
                        {isCash && <ShoppingBag className="size-2.5" />}
                        {customerName}
                      </span>
                      {walkIn && <WalkInBadge lang={isRtl ? "ar" : "en"} />}
                      {inv.customers?.phone && (
                        <span className="dir-ltr truncate font-mono text-muted-foreground/80">
                          {toSystemDigits(inv.customers.phone)}
                        </span>
                      )}
                      <VortexDateBadge date={inv.created_at} variant="subtle" size="sm" />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                  <div className="min-w-0 text-start sm:min-w-[140px] sm:text-end">
                    <div className="text-[10px] text-muted-foreground">
                      {isRtl ? "الإجمالي:" : "Total:"}
                    </div>
                    <div className="truncate font-mono text-sm font-bold text-foreground sm:text-base">
                      {toSystemDigits(money(originalTotal, inv.currency_code ?? undefined))}
                    </div>
                    {formatForeignSalesTotal(inv, originalTotal) && (
                      <div className="truncate font-mono text-[10px] font-medium text-muted-foreground">
                        {formatForeignSalesTotal(inv, originalTotal)}
                      </div>
                    )}
                    {bd.hasReturns && (
                      <div className="truncate font-mono text-[10px] font-medium text-orange-600 dark:text-orange-400">
                        {isRtl ? "مرتجع: " : "Ret: "}
                        {toSystemDigits(money(returnsTotal))} • {isRtl ? "صافي: " : "Net: "}
                        {toSystemDigits(money(netAfterReturn))}
                      </div>
                    )}
                    {bd.documentStatus === "fully_returned" ? (
                      <div className="text-[10px] font-medium text-violet-600 dark:text-violet-400">
                        {isRtl ? "مغلقة بالمرتجع" : "Closed by Return"}
                      </div>
                    ) : remainingDue > 0 ? (
                      <div className="truncate font-mono text-[10px] font-semibold text-rose-500">
                        {isRtl ? "مستحق: " : "Due: "}
                        {toSystemDigits(money(remainingDue))}
                      </div>
                    ) : (
                      <div className="text-[10px] font-medium text-emerald-500">
                        {isRtl ? "مسددة بالكامل" : "Fully paid"}
                      </div>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {bd.canCollect ? (
                      <button
                        type="button"
                        onClick={() => triggerQuickCollect(inv)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500/10 px-2.5 text-xs font-semibold text-amber-500 hover:bg-amber-500/20 transition"
                        title={isRtl ? "تحصيل سريع" : "Quick Collect"}
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        <span className="hidden md:inline">{isRtl ? "تحصيل" : "Collect"}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void openPrintPreview(inv)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-2 transition"
                        title={isRtl ? "طباعة" : "Print"}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span className="hidden md:inline">{isRtl ? "طباعة" : "Print"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!inv.customers?.phone}
                      onClick={() => shareInvoiceWhatsApp(inv)}
                      className={`rounded-lg p-1.5 transition ${
                        inv.customers?.phone
                          ? "text-muted-foreground hover:bg-surface-2 hover:text-emerald-500 cursor-pointer"
                          : "text-muted-foreground/30 cursor-not-allowed opacity-50"
                      }`}
                      title={
                        !inv.customers?.phone
                          ? isRtl
                            ? "لا يوجد رقم هاتف مسجل"
                            : "No phone registered"
                          : isRtl
                            ? "مشاركة عبر واتساب"
                            : "Share via WhatsApp"
                      }
                    >
                      <WhatsAppIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!inv.customers?.phone}
                      onClick={() => shareInvoiceSms(inv)}
                      className={`rounded-lg p-1.5 transition ${
                        inv.customers?.phone
                          ? "text-muted-foreground hover:bg-surface-2 hover:text-blue-500 cursor-pointer"
                          : "text-muted-foreground/30 cursor-not-allowed opacity-50"
                      }`}
                      title={
                        !inv.customers?.phone
                          ? isRtl
                            ? "لا يوجد رقم هاتف مسجل"
                            : "No phone registered"
                          : isRtl
                            ? "مشاركة عبر رسالة SMS"
                            : "Share via SMS"
                      }
                    >
                      <MessageSquare className="h-4 w-4" />
                    </button>
                    {canEditInvoiceRow(inv) && (
                      <button
                        type="button"
                        onClick={() => openEditInvoice(inv)}
                        className="rounded-lg p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 transition"
                        title={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openInvoice(inv)}
                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                      title={isRtl ? "تفاصيل" : "Details"}
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          }}
        />

        {/* ─── Luxury Invoice Details Sheet (Vortex UI) ─── */}
        <VortexInvoiceDetailsSheet
          open={Boolean(selected)}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setSelected(null);
              setSelectedReturns([]);
              setSelectedReturnSummary(null);
              setProfitAnalysis(null);
            }
          }}
          type="sale"
          profit={
            canViewProfit
              ? {
                  loading: loadingProfit,
                  analysis:
                    profitAnalysis && profitAnalysis.invoiceId === selected?.id
                      ? profitAnalysis.analysis
                      : null,
                }
              : null
          }
          invoice={
            selected
              ? {
                  id: selected.id,
                  invoice_number: selected.invoice_number,
                  created_at: selected.created_at,
                  status: selected.status,
                  payment_status: selected.payment_status,
                  subtotal: selected.subtotal,
                  discount: selected.discount,
                  inKindApplied: (selected as { in_kind_applied?: number | string | null })
                    .in_kind_applied,
                  tax: selected.tax,
                  total: selected.total,
                  paid: selected.paid,
                  payment_method: selected.payment_method,
                  note: selected.note,
                  warehouseName: whName(selected.warehouses),
                  vesselName: resolveInvoiceVessel(selected),
                  vesselLegs:
                    selectedSplitLegs && selectedSplitLegs.invoiceId === selected.id
                      ? resolveSplitVesselLegs(
                          selectedSplitLegs.rows,
                          cashboxes,
                          bankAccounts,
                          isRtl ? "ar" : "en",
                        )
                      : null,
                  revision_count: selected.revision_count,
                  last_edited_at: selected.last_edited_at,
                  last_edit_reason: selected.last_edit_reason,
                  returns:
                    selectedReturns.length > 0 ? selectedReturns : (selected.sales_returns ?? []),
                }
              : null
          }
          returnSummary={selectedReturnSummary}
          onNavigateToReturns={(returnId) => {
            if (!selected) return;
            const targetInvoiceId = selected.id;
            setSelected(null);
            setSelectedReturns([]);
            setSelectedReturnSummary(null);
            void navigate({
              to: "/sales-returns",
              search: {
                invoiceId: targetInvoiceId,
                ...(returnId ? { returnId } : {}),
              } as any,
            });
          }}
          party={{
            name: selected ? party(selected).name : isRtl ? "عميل نقدي" : "Walk-in",
            phone: selected?.customers?.phone,
            roleLabel: isRtl ? "العميل" : "Customer",
          }}
          items={lines.map((l) => ({
            id: l.id,
            name: l.products?.name || "—",
            name_ar: l.products?.name_ar,
            sku: l.products?.sku,
            quantity: l.entered_quantity ?? l.quantity,
            unit: (l as any).uom?.name_ar || (l as any).uom?.name || null,
            unitPrice: l.entered_unit_price ?? l.unit_price,
            total: l.total,
            line_type: l.line_type,
          }))}
          loadingItems={loadingLines}
          hasMultiWarehouse={hasMultiWarehouse}
          pmLabel={pmLabel}
          statusLabel={statusLabel}
          statusBadge={statusBadge}
          onPrint={async () => {
            const doc = await buildDoc();
            if (doc) setPrintDoc(doc);
          }}
          onWhatsApp={() => {
            if (selected) shareInvoiceWhatsApp(selected);
          }}
          onSms={() => {
            if (selected) shareInvoiceSms(selected);
          }}
          onPdf={doPDF}
          onQuickCollect={
            selected && resolveSalesStatusBreakdown(selected).canCollect
              ? () => {
                  triggerQuickCollect(selected);
                  setSelected(null);
                }
              : undefined
          }
          onEditInvoice={
            selected && canEditInvoiceRow(selected)
              ? () => {
                  const target = selected;
                  setSelected(null);
                  openEditInvoice(target);
                }
              : undefined
          }
          onReturnInvoice={
            selected &&
            canReturnInvoiceRow(selected) &&
            (!selectedReturnSummary?.hasExactQuantities ||
              selectedReturnSummary.remainingReturnableQuantity > 0.0001)
              ? () => openReturnForInvoice(selected)
              : undefined
          }
          onViewRevisions={
            selected
              ? () => {
                  setRevisionsTarget({ id: selected.id, number: selected.invoice_number });
                }
              : undefined
          }
          copyInvoiceNumber={copyInvoiceNumber}
          copiedInvoiceId={copiedInvoiceId}
        />

        <InvoiceRevisionsDrawer
          open={Boolean(revisionsTarget)}
          onOpenChange={(isOpen) => {
            if (!isOpen) setRevisionsTarget(null);
          }}
          type="sale"
          invoiceId={revisionsTarget?.id ?? null}
          invoiceNumber={revisionsTarget?.number ?? null}
        />

        {/* Luxury Print Preview Modal */}
        {printDoc && (
          <LuxuryPrintPreviewModal
            open={Boolean(printDoc)}
            onClose={() => setPrintDoc(null)}
            doc={printDoc}
            documentType="customer_invoice"
            title={isRtl ? "معاينة وطباعة فاتورة المبيعات" : "Sales Invoice Print Preview"}
            customerPhone={selected?.customers?.phone || undefined}
            customerName={selected ? party(selected).name : undefined}
          />
        )}

        {/* Vortex Collection Sheet for Quick Collection */}
        <VortexCollectionSheet
          open={collectionOpen}
          onOpenChange={setCollectionOpen}
          customer={
            collectionTarget
              ? {
                  id: collectionTarget.customerId || "temp",
                  name: collectionTarget.customerName,
                  phone: collectionTarget.phone,
                  balance: collectionTarget.balance,
                }
              : null
          }
          initialInvoiceId={collectionTarget?.invoiceId}
          invoices={
            collectionTarget
              ? [{ id: collectionTarget.invoiceId, total: collectionTarget.balance, paid: 0 }]
              : []
          }
          onSuccess={() => {
            qc.invalidateQueries({ queryKey: QUERY_KEYS.invoices });
            qc.invalidateQueries({ queryKey: salesKeys.all });
            qc.invalidateQueries({ queryKey: QUERY_KEYS.customers });
            void load();
          }}
        />
      </div>
    </div>
  );
}
