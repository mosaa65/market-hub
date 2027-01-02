import { PrimaryAction } from "@/components/ui/primary-action";
import { PaymentMethodChip } from "@/components/ui/payment-method";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import type { CurrencySettlement } from "@/lib/currency/purchase-currency";
import { fetchPurchaseCurrencySettlement } from "@/lib/purchases/fetch-purchase-currency-settlement";
import { defaultQuantityForUnit, safeFactor } from "@/lib/units/unit-switch";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { cn } from "@/lib/utils";
import { ModuleGuard, useModules } from "@/lib/modules";
import { createFileRoute, Link, useNavigate, useSearch, redirect } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useCallback, useDeferredValue } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ShoppingCart,
  Plus,
  Eye,
  RotateCcw,
  X,
  Loader2,
  Trash2,
  LayoutGrid,
  List,
  TableProperties,
  Wallet,
  PackageCheck,
  TrendingDown,
  Clock,
  CheckCircle2,
  Printer,
  Receipt,
  FileDown,
  Copy,
  Check,
  MessageSquare,
  RefreshCw,
  FileText,
  AlertCircle,
  Pencil,
  Layers,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchInvoiceSplitLegs,
  resolveSplitVesselLegs,
  type InvoiceSplitLegRow,
} from "@/lib/payments/invoice-split-vessels";
import {
  catalogPaymentMethodFilterOptions,
  invoiceStatusFilterOptions,
  invoiceStatusPicker,
  partyFilterOptions,
  partyPicker,
  paymentMethodPicker,
} from "@/components/ui/filter-option-presets";
import { usePartyFilterOptions } from "@/hooks/use-party-filter-options";
import { useAuth } from "@/lib/auth";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { VoucherRevisionBadge, CopyNumberButton } from "@/components/vouchers/voucher-display";
import { useI18n } from "@/lib/i18n";
import { money, signedMoney } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { Ltr } from "@/components/ltr-value";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import {
  lineTotalInDocument,
  useStoredInvoiceSettlement,
} from "@/hooks/use-stored-invoice-settlement";
import { applyInvoiceSettlement } from "@/lib/printing/document-settlement";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import {
  VortexMetricCard,
  VortexDateBadge,
  VortexInvoiceDetailsSheet,
} from "@/components/vortex-ui";
import {
  TableToolbar,
  ToolbarAction,
  type FilterDefinition,
  type FilterValues,
  type SortOption,
} from "@/components/ui/table-toolbar";
import { RecordsViewToggle } from "@/components/ui/records-view-toggle";
import { RecordsView } from "@/components/ui/records-view";
import { defaultDateFilterValues } from "@/lib/records/filter-settings";
import { QuickFilterBar } from "@/components/ui/quick-filter-bar";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
import { useBreakpoint } from "@/design/breakpoints";
import { toast } from "@/components/ui/sonner";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import {
  PaymentSplitCatalogDialog,
  type PaymentSplitTender,
} from "@/components/ui/payment-method/payment-split-catalog-dialog";
import type { SplitPaymentEditorLine } from "@/components/payments/split-payment-editor";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  defaultVesselLabel,
  isSplitPaymentValue,
  getPaymentMethodDefinition,
  paymentMethodLabel,
  toLegacyPaymentValue,
} from "@/lib/payments/payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { createPurchaseFn } from "@/functions/purchasing/create-purchase";
import { purchaseKeys } from "@/lib/query-keys";
import { usePurchasesRealtime } from "@/domains/purchases/realtime/purchases-realtime";
import { useRealtimeTable } from "@/lib/realtime";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import {
  getDocumentStatusMeta,
  getPaymentStatusMeta,
  type InvoiceReturnQuantitiesSummary,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import {
  computePurchaseSummary,
  filterAndSortPurchaseInvoices,
  getEffectivePurchaseStatus,
  nextPurchaseFiltersOnTabChange,
  nextPurchaseTabOnFiltersChange,
  preparePurchaseInvoices,
  resolvePurchaseStatusBreakdown,
  type PurchaseStatusTab,
} from "@/lib/invoices/purchase-filters";
import { fetchInvoiceReturnsAndSummary } from "@/lib/invoices/fetch-invoice-returns-summary";
import {
  InvoiceDocumentStatusBadge,
  InvoiceDualStatusBadges,
  InvoicePaymentStatusBadge,
} from "@/components/invoices/invoice-status-badges";
import { PartyAvatar, WalkInAvatar, WalkInBadge } from "@/components/commerce/party-picker";
import { documentPartyName } from "@/lib/parties/walk-in-names";
import {
  SupplierPaymentVoucherDialog,
  type PaymentVoucherSupplier,
} from "@/components/suppliers/supplier-payment-voucher-dialog";

export const Route = createFileRoute("/_app/purchases")({
  validateSearch: (search: Record<string, unknown>): { invoiceId?: string } => ({
    // يفتح نافذة تفاصيل فاتورة شراء محددة مباشرة (مثلاً من ملف المورد أو سجل المرتجعات).
    invoiceId: typeof search.invoiceId === "string" ? search.invoiceId : undefined,
  }),
  head: () => ({ meta: [{ title: "المشتريات — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="purchases">
      <PurchasesPage />
    </ModuleGuard>
  ),
});

interface Invoice {
  id: string;
  /** اسم عابر مكتوب على فاتورة المورد النقدي. */
  walk_in_name?: string | null;
  invoice_number: string;
  status: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  payment_method: string;
  supplier_id?: string | null;
  created_at: string;
  note?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  revision_count?: number;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | null;
  base_currency_code?: string | null;
  purchase_returns?: LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  suppliers: { name: string; phone?: string | null } | null;
  warehouses: { name: string; name_ar: string | null } | null;
}

const PURCHASE_INVOICE_SELECT =
  "id,invoice_number,status,subtotal,discount,tax,total,paid,payment_method,created_at,note,cashbox_id,bank_account_id,supplier_id,revision_count,last_edited_at,last_edit_reason,walk_in_name,currency_code,exchange_rate,base_currency_code,purchase_returns(id,return_number,total,refund_method,created_at),suppliers(name,phone),warehouses(name,name_ar)";

function formatForeignInvoiceTotal(
  inv: Invoice,
  baseAmount: number,
  fallbackBase: string,
): string | null {
  const code = inv.currency_code?.trim().toUpperCase();
  const base = (inv.base_currency_code || fallbackBase)?.trim().toUpperCase();
  const rate = Number(inv.exchange_rate ?? 0);
  if (!code || !base || code === base || !(rate > 0)) return null;
  return toSystemDigits(money(baseAmount / rate, code));
}

type ViewMode = "cards" | "list" | "table";
type StatusTab = PurchaseStatusTab;

interface Line {
  id: string;
  product_id?: string | null;
  quantity: number;
  entered_quantity?: number | null;
  entered_unit_cost?: number | null;
  uom_id?: string | null;
  uom_conversion_factor?: number | null;
  uom_quantity_increment?: number | null;
  uom?: { name?: string | null; name_ar?: string | null } | null;
  unit_cost: number;
  tax: number;
  total: number;
  products: { id?: string; name: string; name_ar?: string | null; sku: string | null } | null;
}

interface Product {
  id: string;
  name: string;
  name_ar: string | null;
  sku: string | null;
  barcode: string | null;
  category_id?: string | null;
  cost_price: number;
  unit_id?: string | null;
  purchase_uoms?: PurchaseUomOption[];
  tax_rate: number;
  tracking?: string | null;
  unit?: { short_name?: string | null; name?: string | null; name_ar?: string | null } | null;
  category?: { id?: string; name?: string | null; name_ar?: string | null } | null;
  inventory?: { warehouse_id: string; quantity: number }[] | null;
}

interface PurchaseUomOption {
  unit_id: string;
  factor_to_base: number;
  purchase_price: number;
  label: string;
  quantity_increment: number;
  is_default_purchase: boolean;
  barcodes: string[];
}

interface Supplier {
  id: string;
  name: string;
  is_system?: boolean | null;
}

interface Warehouse {
  id: string;
  name: string;
  name_ar: string | null;
}

interface CartLine {
  line_id: string;
  product_id: string;
  name: string;
  unit_cost: number;
  tax_rate: number;
  quantity: number;
  quantity_increment: number;
  uom_id: string | null;
  uom_factor: number;
  uom_label: string;
  purchase_uoms: PurchaseUomOption[];
  tracking: string;
  batch_number: string;
  expiry_date: string;
}

function PurchasesPage() {
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();
  const { hasRole } = useAuth();
  const canEditInvoices = hasRole("accountant");
  const isRtl = lang === "ar";
  const { cashboxes } = useCashboxes();
  const { accounts: bankAccounts } = useCompanyBankAccounts();
  const whName = (w?: { name: string; name_ar: string | null } | null) =>
    !w ? "—" : lang === "ar" ? w.name_ar || w.name : w.name || w.name_ar || "—";
  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  // الفترة الافتراضية المحفوظة في «إعدادات الفلترة» تُطبَّق عند فتح الشاشة.
  const [filters, setFilters] = useState<FilterValues>(() =>
    defaultDateFilterValues("purchases", "created_at"),
  );
  const supplierFilterId =
    typeof filters.supplier_id === "string" && filters.supplier_id ? filters.supplier_id : null;
  const {
    data: rows = [],
    isLoading: loading,
    isFetching,
    error: purchasesError,
  } = useQuery<Invoice[]>({
    // فلتر المورد يُطبَّق في الاستعلام نفسه حتى لا تختفي فواتير مورد قديمة
    // خارج آخر 200 فاتورة. المفتاح يبدأ بـ list() فيبقى الإبطال كما هو.
    queryKey: supplierFilterId
      ? [...purchaseKeys.list(), { supplierId: supplierFilterId }]
      : purchaseKeys.list(),
    queryFn: async () => {
      let query = supabase
        .from("purchase_invoices")
        .select(PURCHASE_INVOICE_SELECT)
        .order("created_at", { ascending: false })
        .limit(200);
      if (supplierFilterId) query = query.eq("supplier_id", supplierFilterId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as unknown as Invoice[];
    },
    // Keep cached rows fresh briefly to avoid redundant refetches on quick navigation.
    staleTime: 30_000,
  });
  const [sortKey, setSortKey] = useState<string>("date_desc");
  const [viewMode, setViewMode] = usePersistedViewMode("purchases", "table");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [loadingLines, setLoadingLines] = useState(false);
  const [selectedReturns, setSelectedReturns] = useState<LinkedReturnSummaryRow[]>([]);
  /** أرجل الدفع المجزأ للفاتورة المفتوحة — لعرض الوعاء الفعلي لكل جزء. */
  const [selectedCurrency, setSelectedCurrency] = useState<{
    invoiceId: string;
    settlement: CurrencySettlement;
  } | null>(null);
  const { currencyCode: companyBaseCurrency } = useCompanyCurrency();
  const [selectedSplitLegs, setSelectedSplitLegs] = useState<{
    invoiceId: string;
    rows: InvoiceSplitLegRow[];
  } | null>(null);
  const [selectedReturnSummary, setSelectedReturnSummary] =
    useState<InvoiceReturnQuantitiesSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [copiedInvoiceId, setCopiedInvoiceId] = useState<string | null>(null);
  const [directPrintInvoice, setDirectPrintInvoice] = useState<Invoice | null>(null);
  const [directPrintLines, setDirectPrintLines] = useState<Line[]>([]);
  const directPrintSettlement = useStoredInvoiceSettlement(
    "purchase",
    directPrintInvoice?.id,
    isRtl ? "ar" : "en",
    Boolean(directPrintInvoice),
  );
  const [revisionsTarget, setRevisionsTarget] = useState<{
    id: string;
    number: string;
  } | null>(null);

  /*
   * One breakdown per invoice, shared by the KPI summary, every column's
   * `sortValue`, every cell, and the card/list renderers.
   *
   * The screen previously called `resolvePurchaseStatusBreakdown` inside each
   * of those places — roughly ten times per row per render, always with the same
   * answer. Resolving it once here is what makes a filter click or a keystroke
   * cheap instead of quadratic in the number of columns.
   */
  const breakdownById = useMemo(() => {
    const map = new Map<string, InvoiceStatusBreakdown>();
    for (const inv of rows) map.set(inv.id, resolvePurchaseStatusBreakdown(inv));
    return map;
  }, [rows]);
  const breakdownOf = useCallback(
    (inv: Invoice) => breakdownById.get(inv.id) ?? resolvePurchaseStatusBreakdown(inv),
    [breakdownById],
  );

  const canEditInvoiceRow = useCallback(
    (inv: Invoice) => canEditInvoices && breakdownOf(inv).canEdit,
    [canEditInvoices, breakdownOf],
  );

  // زر «مرتجع» — يفتح شاشة المرتجع على الفاتورة مباشرة (?invoiceId=) ويُمنع عند الإرجاع الكامل
  const canReturnInvoiceRow = useCallback(
    (inv: Invoice) => isModuleEnabled("returns") && breakdownOf(inv).canReturn,
    [isModuleEnabled, breakdownOf],
  );
  const openReturnForInvoice = (inv: { id: string }) => {
    void navigate({ to: "/purchase-returns/new", search: { invoiceId: inv.id } });
  };

  // زر «سداد سريع» في عمود الإجراءات — نفس فكرة «تحصيل سريع» في المبيعات:
  // يفتح سند صرف المورد الموحد على الفاتورة مباشرة، ويُمنع على المسددة أو المرتجعة بالكامل.
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState<{
    invoiceId: string;
    invoiceNumber: string;
    total: number;
    paid: number;
    supplier: PaymentVoucherSupplier;
  } | null>(null);

  const triggerQuickPay = async (inv: Invoice) => {
    const breakdown = breakdownOf(inv);
    if (!breakdown.canCollect) {
      toast.info(
        breakdown.documentStatus === "fully_returned"
          ? isRtl
            ? "الفاتورة مرتجعة بالكامل ولا يمكن السداد عليها."
            : "Invoice is fully returned and cannot be paid."
          : isRtl
            ? "هذه الفاتورة مسددة بالكامل ولا تحتاج إلى أي سداد إضافي."
            : "Invoice is fully settled and requires no additional payment.",
      );
      return;
    }
    if (!inv.supplier_id) {
      toast.warning(
        isRtl ? "لا يوجد مورد مرتبط بهذه الفاتورة." : "No supplier is linked to this invoice.",
      );
      return;
    }
    const remaining = breakdown.financials.remainingDue;
    // رصيد المورد الفعلي لمعاينة «المتبقي للمورد بعد السند»؛ عند التعذر نكتفي بمتبقي الفاتورة.
    const { data: sup } = await supabase
      .from("suppliers")
      .select("balance")
      .eq("id", inv.supplier_id)
      .maybeSingle();
    const supplierBalance = Number((sup as { balance?: number | null } | null)?.balance);
    setPaymentTarget({
      invoiceId: inv.id,
      invoiceNumber: inv.invoice_number,
      // المتبقي بعد المرتجعات: نمرره كإجمالي حتى يكون سقف السداد صحيحاً.
      total: Number(inv.paid) + remaining,
      paid: Number(inv.paid),
      supplier: {
        id: inv.supplier_id,
        name: inv.suppliers?.name || (isRtl ? "المورد" : "Supplier"),
        phone: inv.suppliers?.phone ?? null,
        balance: Number.isFinite(supplierBalance) ? supplierBalance : remaining,
      },
    });
    setPaymentOpen(true);
  };

  const openEditInvoice = useCallback(
    (inv: Invoice) => {
      void navigate({
        to: "/purchase-invoice",
        search: { editId: inv.id },
      });
    },
    [navigate],
  );

  /*
   * Column-header sorting for the classic table, kept separate from the
   * toolbar preset (`sortKey`).
   */
  const [sort, setSort] = useState<DataTableSort | null>(null);
  /*
   * Search is applied locally, instantly — the same pattern as the products
   * register (and as `_app.sales.tsx`). Nothing about a keystroke touches the
   * network: the rows already in memory are re-filtered synchronously.
   */
  const deferredSearch = useDeferredValue(search);
  const isFilterPending = search !== deferredSearch;
  const breakpoint = useBreakpoint();
  const tableUsesHorizontalScroll =
    breakpoint === "xs" || breakpoint === "sm" || breakpoint === "md";

  const copyInvoiceNumber = (invoiceNumber: string, id: string) => {
    navigator.clipboard.writeText(invoiceNumber);
    setCopiedInvoiceId(id);
    toast.success(isRtl ? "تم نسخ رقم الفاتورة" : "Invoice number copied");
    setTimeout(() => setCopiedInvoiceId(null), 2000);
  };

  const renderPurchaseInvoiceMessage = (inv: Invoice) => {
    const remaining = Math.max(0, Number(inv.total) - Number(inv.paid));
    return renderMessage(
      buildUnifiedContext({
        event: "purchase_invoice_share",
        moduleKey: "purchases",
        customer: {
          id: "",
          name: inv.suppliers?.name || (isRtl ? "المورد الكريم" : "Valued Supplier"),
          phone: inv.suppliers?.phone,
          balance: remaining,
        },
        invoice: {
          id: inv.id,
          invoiceNumber: inv.invoice_number,
          date: inv.created_at,
          subtotal: Number(inv.subtotal || inv.total),
          discount: Number(inv.discount || 0),
          tax: Number(inv.tax || 0),
          total: Number(inv.total),
          paid: Number(inv.paid),
          remaining,
          status: inv.status,
        },
        payment: {
          receiptNumber: inv.invoice_number,
          date: inv.created_at,
          amount: Number(inv.paid),
          method: inv.payment_method,
          remainingBalance: remaining,
          invoiceNumber: inv.invoice_number,
        },
        language: isRtl ? "ar" : "en",
      }),
    );
  };

  const shareInvoiceWhatsApp = (inv: Invoice) => {
    const rendered = renderPurchaseInvoiceMessage(inv);
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
      return;
    }
    toast.warning(
      isRtl
        ? "تعذر الإرسال؛ تحقق من رقم المورد وتفعيل واتساب لهذا النوع من الرسائل."
        : "Unable to send. Check the supplier phone number and WhatsApp settings for this message type.",
    );
  };

  const shareInvoiceSms = (inv: Invoice) => {
    const rendered = renderPurchaseInvoiceMessage(inv);
    if (rendered.canSendSms && rendered.smsUrl) {
      window.open(rendered.smsUrl, "_blank", "noopener,noreferrer");
      return;
    }
    toast.warning(
      isRtl
        ? "تعذر الإرسال؛ تحقق من رقم المورد وتفعيل الرسائل النصية لهذا النوع من الرسائل."
        : "Unable to send. Check the supplier phone number and SMS settings for this message type.",
    );
  };

  useEffect(() => {
    if (!purchasesError) return;
    console.error("Failed to load purchases:", purchasesError);
    toast.error(
      translateRpcError(
        purchasesError,
        isRtl ? "ar" : "en",
        isRtl
          ? "تعذر تحميل فواتير المشتريات. تحقق من الاتصال وأعد المحاولة."
          : "Could not load purchase invoices. Check connectivity and retry.",
      ),
    );
  }, [purchasesError, isRtl]);

  // Centralized Purchases Realtime subscription via RealtimeManager
  usePurchasesRealtime({ queryKey: purchaseKeys.list() });

  /*
   * تفاصيل الفاتورة المفتوحة نسخة من صف القائمة. عند وصول تحديث لحظي لنفس
   * الفاتورة (سداد، تعديل، مرتجع من جهاز آخر) نعيد فتحها بالصف الجديد حتى
   * لا تبقى اللوحة على أرقام قديمة.
   */
  useEffect(() => {
    if (!selected) return;
    const fresh = rows.find((row) => row.id === selected.id);
    if (fresh && fresh !== selected && JSON.stringify(fresh) !== JSON.stringify(selected)) {
      void openInvoice(fresh);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  /*
   * فتح فاتورة شراء بعينها من رابط خارجي (`/purchases?invoiceId=`). نجلبها
   * مباشرة بدل انتظار ظهورها ضمن آخر 200 فاتورة، ثم نزيل المعامل حتى لا تُفتح
   * مجدداً عند إغلاق النافذة أو تحديث الصفحة.
   */
  const { invoiceId: searchInvoiceId } = useSearch({ from: "/_app/purchases" });
  const handledInvoiceIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!searchInvoiceId || handledInvoiceIdRef.current === searchInvoiceId) return;
    handledInvoiceIdRef.current = searchInvoiceId;
    void (async () => {
      const { data, error } = await supabase
        .from("purchase_invoices")
        .select(PURCHASE_INVOICE_SELECT)
        .eq("id", searchInvoiceId)
        .maybeSingle();
      if (!error && data) void openInvoice(data as unknown as Invoice);
      navigate({
        to: "/purchases",
        search: (prev: Record<string, unknown>) => ({ ...prev, invoiceId: undefined }),
        replace: true,
      } as never);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInvoiceId]);

  async function openInvoice(inv: Invoice) {
    setSelected(inv);
    setLoadingLines(true);
    setSelectedReturns([]);
    setSelectedSplitLegs(null);
    setSelectedCurrency(null);
    void fetchPurchaseCurrencySettlement({
      invoiceId: inv.id,
      baseCurrency: companyBaseCurrency,
      cashboxes,
      bankAccounts,
      lang: isRtl ? "ar" : "en",
    }).then((settlement) =>
      setSelectedCurrency(settlement ? { invoiceId: inv.id, settlement } : null),
    );
    if (isSplitPaymentValue(inv.payment_method, inv.note)) {
      void fetchInvoiceSplitLegs("purchase", inv.id).then((rows) =>
        setSelectedSplitLegs({ invoiceId: inv.id, rows }),
      );
    }
    setSelectedReturnSummary(null);
    try {
      const { data, error } = await supabase
        .from("purchase_invoice_items")
        .select(
          "id,product_id,quantity,unit_cost,tax,total,entered_quantity,entered_unit_cost,uom_id,uom_conversion_factor,uom_quantity_increment,products(id,name,name_ar,sku),uom:units!purchase_invoice_items_uom_id_fkey(name,name_ar)",
        )
        .eq("invoice_id", inv.id);
      if (error) {
        console.error("Error loading purchase items:", error);
        toast.error(
          translateRpcError(
            error,
            isRtl ? "ar" : "en",
            isRtl
              ? "تعذر تحميل بنود الفاتورة. أغلق النافذة وأعد فتحها."
              : "Could not load invoice items. Close and reopen the invoice.",
          ),
        );
      }
      const loadedLines = (data ?? []) as any as Line[];
      setLines(loadedLines);
      const { returns, returnSummary } = await fetchInvoiceReturnsAndSummary(
        "purchase",
        inv.id,
        loadedLines,
      );
      setSelectedReturns(returns);
      setSelectedReturnSummary(returnSummary);
    } catch (err) {
      console.error("Failed to load invoice items:", err);
      toast.error(
        isRtl
          ? "تعذر تحميل بنود الفاتورة. أغلق النافذة وأعد فتحها."
          : "Could not load invoice items. Close and reopen the invoice.",
      );
      setLines([]);
    } finally {
      setLoadingLines(false);
    }
  }

  async function openDirectPrint(inv: Invoice) {
    setDirectPrintInvoice(inv);
    try {
      const { data } = await supabase
        .from("purchase_invoice_items")
        .select(
          "id,quantity,unit_cost,tax,total,entered_quantity,entered_unit_cost,uom_id,uom_conversion_factor,products(id,name,name_ar,sku),uom:units!purchase_invoice_items_uom_id_fkey(name,name_ar)",
        )
        .eq("invoice_id", inv.id);
      setDirectPrintLines((data ?? []) as any);
    } catch (err) {
      console.error("Failed to load print items:", err);
      setDirectPrintLines([]);
    }
  }

  const pmLabel = useCallback(
    (m: string) => paymentMethodLabel(m, lang === "ar" ? "ar" : "en"),
    [lang],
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

  const statusLabel = useCallback(
    (s: string) => {
      const map: Record<string, string> = {
        paid: isRtl ? "مدفوعة بالكامل" : "Fully Paid",
        partial: isRtl ? "دفع جزئي" : "Partial Payment",
        unpaid: isRtl ? "غير مسددة (آجل)" : "Unpaid",
        closed_by_return: isRtl ? "مغلقة بالمرتجع" : "Closed by Return",
        partial_return: isRtl ? "مرتجع جزئي" : "Partial Return",
        cancelled: t("sales.status.cancelled"),
        completed: isRtl ? "مكتملة" : "Completed",
        confirmed: isRtl ? "مؤكدة" : "Confirmed",
        received: isRtl ? "مستلمة" : "Received",
        returned: isRtl ? "مرتجعة بالكامل" : "Fully Returned",
        draft: isRtl ? "مسودة" : "Draft",
        drafted: isRtl ? "مسودة" : "Draft",
      };
      return map[s] ?? s;
    },
    [isRtl, t],
  );

  const statusBadge = (s: string) => {
    const map: Record<string, { bg: string; text: string; dot: string; label: string }> = {
      paid: {
        bg: "bg-emerald-500/10 border-emerald-500/30",
        text: "text-emerald-500",
        dot: "bg-emerald-500",
        label: isRtl ? "مدفوعة بالكامل" : "Fully Paid",
      },
      partial: {
        bg: "bg-amber-500/10 border-amber-500/30",
        text: "text-amber-500",
        dot: "bg-amber-500",
        label: isRtl ? "دفع جزئي" : "Partial",
      },
      unpaid: {
        bg: "bg-rose-500/10 border-rose-500/30",
        text: "text-rose-500",
        dot: "bg-rose-500",
        label: isRtl ? "غير مسددة (آجل)" : "Unpaid",
      },
      closed_by_return: {
        bg: "bg-slate-500/10 border-slate-500/30",
        text: "text-slate-700 dark:text-slate-300",
        dot: "bg-slate-500",
        label: isRtl ? "مغلقة بالمرتجع" : "Closed by Return",
      },
      partial_return: {
        bg: "bg-orange-500/10 border-orange-500/35",
        text: "text-orange-600 dark:text-orange-400",
        dot: "bg-orange-500",
        label: isRtl ? "مرتجع جزئي" : "Partial Return",
      },
      cancelled: {
        bg: "bg-muted/40 border-border/80",
        text: "text-muted-foreground",
        dot: "bg-muted-foreground",
        label: t("sales.status.cancelled"),
      },
      completed: {
        bg: "bg-emerald-500/10 border-emerald-500/30",
        text: "text-emerald-500",
        dot: "bg-emerald-500",
        label: isRtl ? "مكتملة" : "Completed",
      },
      received: {
        bg: "bg-cyan-500/10 border-cyan-500/30",
        text: "text-cyan-600 dark:text-cyan-400",
        dot: "bg-cyan-500",
        label: isRtl ? "مستلمة" : "Received",
      },
      returned: {
        bg: "bg-violet-500/10 border-violet-500/35",
        text: "text-violet-600 dark:text-violet-400",
        dot: "bg-violet-500",
        label: isRtl ? "مرتجعة بالكامل" : "Fully Returned",
      },
      confirmed: {
        bg: "bg-blue-500/10 border-blue-500/30",
        text: "text-blue-500",
        dot: "bg-blue-500",
        label: isRtl ? "مؤكدة" : "Confirmed",
      },
      draft: {
        bg: "bg-slate-500/10 border-slate-500/30",
        text: "text-slate-500",
        dot: "bg-slate-500",
        label: isRtl ? "مسودة" : "Draft",
      },
      drafted: {
        bg: "bg-slate-500/10 border-slate-500/30",
        text: "text-slate-500",
        dot: "bg-slate-500",
        label: isRtl ? "مسودة" : "Draft",
      },
    };
    const c = map[s] ?? {
      bg: "bg-surface-2",
      text: "text-foreground",
      dot: "bg-foreground",
      label: s,
    };
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${c.bg} ${c.text}`}
      >
        <span className={`size-1.5 rounded-full ${c.dot}`} />
        <span>{c.label}</span>
      </span>
    );
  };

  const { data: filterSuppliers = [] } = usePartyFilterOptions("supplier");
  const purchaseFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "created_at",
        label: isRtl ? "تاريخ الفاتورة" : "Invoice Date",
        type: "date-range",
      },
      {
        key: "supplier_id",
        label: isRtl ? "المورد" : "Supplier",
        type: "select",
        options: partyFilterOptions(filterSuppliers, "supplier", isRtl),
        picker: partyPicker("supplier", isRtl),
      },
      {
        key: "payment_method",
        label: isRtl ? "طريقة السداد" : "Payment Method",
        type: "select",
        options: catalogPaymentMethodFilterOptions(isRtl, { party: "supplier" }),
        picker: paymentMethodPicker(isRtl),
      },
      {
        key: "status",
        label: isRtl ? "حالة الفاتورة والسداد" : "Invoice & Payment Status",
        type: "select",
        options: invoiceStatusFilterOptions(
          ["paid", "partial", "unpaid", "partial_return", "returned", "cancelled", "draft"],
          isRtl,
          { cancelled: t("sales.status.cancelled") },
        ),
        picker: invoiceStatusPicker(isRtl),
      },
    ],
    [isRtl, t, filterSuppliers],
  );

  const purchaseSortOptions: SortOption[] = useMemo(
    () => [
      { value: "date_desc", label: isRtl ? "الأحدث أولاً" : "Newest first" },
      { value: "date_asc", label: isRtl ? "الأقدم أولاً" : "Oldest first" },
      { value: "total_desc", label: isRtl ? "الأعلى قيمة" : "Highest value" },
      { value: "total_asc", label: isRtl ? "الأقل قيمة" : "Lowest value" },
    ],
    [isRtl],
  );

  const effectiveStatus = useMemo(
    () => getEffectivePurchaseStatus(statusTab, filters.status),
    [statusTab, filters.status],
  );

  // Every derived value the list needs, resolved once per row.
  const preparedRows = useMemo(() => preparePurchaseInvoices(rows), [rows]);

  const filtered = useMemo(
    () =>
      filterAndSortPurchaseInvoices<Invoice>(preparedRows, {
        statusTab,
        filters,
        // Local filter reads the typed text: pure and synchronous, no debounce.
        search,
        sortKey,
        sort,
      }),
    [preparedRows, statusTab, filters, search, sortKey, sort],
  );

  const metrics = useMemo(() => computePurchaseSummary(rows), [rows]);

  const handleStatusTabChange = useCallback((id: string) => {
    setStatusTab(id as StatusTab);
    setFilters((prev) => nextPurchaseFiltersOnTabChange(prev));
  }, []);

  const handleToolbarFiltersChange = useCallback((nextFilters: FilterValues) => {
    setFilters(nextFilters);
    setStatusTab((prevTab) => nextPurchaseTabOnFiltersChange(prevTab, nextFilters));
  }, []);

  const columns: DataTableColumn<Invoice>[] = useMemo(() => {
    const cols: DataTableColumn<Invoice>[] = [
      {
        key: "invoice_number",
        header: isRtl ? "رقم الفاتورة" : "Invoice #",
        sortable: true,
        width: "w-[190px]",
        sortValue: (inv) => inv.invoice_number,
        cell: (inv) => (
          <div className="flex flex-col py-0.5">
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-primary">
              <span>{inv.invoice_number}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  copyInvoiceNumber(inv.invoice_number, inv.id);
                }}
                className="rounded p-1 text-muted-foreground hover:text-foreground"
                title={isRtl ? "نسخ" : "Copy"}
              >
                {copiedInvoiceId === inv.id ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
              <VoucherRevisionBadge
                revision={inv.revision_count}
                onClick={(event) => {
                  event.stopPropagation();
                  setRevisionsTarget({ id: inv.id, number: inv.invoice_number });
                }}
              />
            </div>
            <VortexDateBadge date={inv.created_at} variant="subtle" size="sm" showTime />
          </div>
        ),
      },
      {
        key: "supplier",
        header: t("common.supplier"),
        sortable: true,
        width: "w-[200px]",
        sortValue: (inv) => documentPartyName(inv.walk_in_name, inv.suppliers?.name),
        cell: (inv) => {
          const supplierName = documentPartyName(inv.walk_in_name, inv.suppliers?.name, "—");
          const walkIn = Boolean(inv.walk_in_name?.trim());
          return (
            <div className="flex items-center gap-2 py-0.5">
              {walkIn ? (
                <WalkInAvatar name={supplierName} className="size-7 text-[10px]" />
              ) : (
                <PartyAvatar name={supplierName} className="size-7 text-[10px]" />
              )}
              <div className="min-w-0">
                <span className="block truncate text-xs font-medium text-foreground">
                  {supplierName}
                </span>
                {walkIn ? (
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {isRtl ? "اسم عابر · شراء نقدي" : "Walk-in · cash purchase"}
                  </span>
                ) : (
                  inv.suppliers?.phone && (
                    <span className="dir-ltr block truncate font-mono text-[10px] text-muted-foreground">
                      {toSystemDigits(inv.suppliers.phone)}
                    </span>
                  )
                )}
              </div>
            </div>
          );
        },
      },
    ];

    if (hasMultiWarehouse) {
      cols.push({
        key: "warehouse",
        header: t("common.warehouse"),
        sortable: true,
        width: "w-[130px]",
        sortValue: (inv) => whName(inv.warehouses),
        cell: (inv) => (
          <span className="block truncate text-xs text-muted-foreground">
            {whName(inv.warehouses)}
          </span>
        ),
      });
    }

    cols.push(
      {
        key: "payment_method",
        header: t("sales.payment"),
        sortable: true,
        width: "w-[160px]",
        sortValue: (inv) => pmLabel(inv.payment_method),
        cell: (inv) => {
          const vessel = resolveInvoiceVessel(inv);
          return (
            <div className="flex flex-col items-start gap-0.5 py-0.5">
              <PaymentMethodChip
                value={
                  isSplitPaymentValue(inv.payment_method, inv.note) ? "split" : inv.payment_method
                }
                note={inv.note}
                lang={isRtl ? "ar" : "en"}
                className="whitespace-nowrap rounded-lg border border-border/80 bg-surface-2/60 px-2 py-0.5 text-[11px] text-muted-foreground"
              />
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
          const foreignTotal = formatForeignInvoiceTotal(
            inv,
            bd.financials.originalTotal,
            companyBaseCurrency,
          );
          return (
            <div className="flex flex-col py-0.5">
              <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                {toSystemDigits(money(bd.financials.originalTotal))}
              </span>
              {foreignTotal && (
                <span className="font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                  <Ltr>{foreignTotal}</Ltr>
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
        width: "w-[180px]",
        cell: (inv) => (
          <div className="inline-flex items-center gap-1 pe-2" onClick={(e) => e.stopPropagation()}>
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
            {breakdownOf(inv).canCollect && (
              <button
                type="button"
                onClick={() => void triggerQuickPay(inv)}
                className="rounded-lg p-1.5 text-amber-500 hover:bg-amber-500/10 transition"
                title={isRtl ? "سداد سريع للمورد" : "Quick pay supplier"}
                aria-label={isRtl ? "سداد سريع للمورد" : "Quick pay supplier"}
              >
                <Wallet className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              disabled={!inv.suppliers?.phone}
              onClick={() => shareInvoiceWhatsApp(inv)}
              className={cn(
                "rounded-lg p-1.5 transition",
                inv.suppliers?.phone
                  ? "text-muted-foreground hover:bg-surface-2 hover:text-emerald-500 cursor-pointer"
                  : "text-muted-foreground/30 cursor-not-allowed opacity-50",
              )}
              title={isRtl ? "واتساب للمورد" : "WhatsApp"}
            >
              <WhatsAppIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void openDirectPrint(inv)}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
              title={isRtl ? "طباعة" : "Print"}
            >
              <Printer className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void openInvoice(inv)}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
              title={isRtl ? "عرض التفاصيل" : "View Details"}
            >
              <Eye className="h-4 w-4" />
            </button>
          </div>
        ),
      },
    );

    return cols;
    /* Column identity is intentionally stable across row-level handler churn. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isRtl,
    hasMultiWarehouse,
    t,
    copiedInvoiceId,
    resolveInvoiceVessel,
    canEditInvoices,
    breakdownOf,
  ]);

  return (
    <div className="flex items-start gap-3">
      {/* شريط التنقل الجانبي لصفحات قسم المشتريات — يظهر من lg لأعلى */}
      <SectionSideNav section="procurement" />
      <div className="min-w-0 flex-1 space-y-3 pb-8">
        {/* ─── Unified Top Header & Quick Action Bar — Full width & responsive ─── */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between w-full">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
                {t("purchases.title")}
              </h1>
              <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                {toSystemDigits(rows.length.toString())}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t("purchases.subtitle") ||
                (isRtl
                  ? "إدارة وتتبع فواتير المشتريات والتوريد والموردين"
                  : "Manage and track purchase invoices, supplies, and vendors")}
            </p>
          </div>

          {/* Quick action buttons row */}
          <div className="flex w-full sm:w-auto items-center justify-end gap-2">
            {/* Main action buttons */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Link
                to="/purchase-pos"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 sm:px-3 text-xs font-semibold text-primary hover:bg-primary/20 transition shadow-xs"
                title={isRtl ? "شراء سريع (POS)" : "Fast Purchase (POS)"}
              >
                <ShoppingCart className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="hidden xs:inline sm:inline">
                  {t("purchases.fast_purchase") || (isRtl ? "شراء سريع (POS)" : "Fast Purchase")}
                </span>
                <span className="xs:hidden sm:hidden">POS</span>
              </Link>

              <button
                type="button"
                onClick={() => void navigate({ to: "/purchase-invoice" })}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 sm:px-3.5 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-95 transition"
                title={isRtl ? "فاتورة شراء جديدة" : "New Purchase"}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden xs:inline sm:inline">
                  {t("purchases.new_invoice") || (isRtl ? "فاتورة شراء جديدة" : "New Purchase")}
                </span>
                <span className="xs:hidden sm:hidden">{isRtl ? "جديدة" : "New"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* ─── Luxury Vortex KPI Metrics Cards (2 columns on mobile, 4 on desktop) ─── */}
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <VortexMetricCard
            title={isRtl ? "إجمالي المشتريات" : "Total Purchases"}
            value={toSystemDigits(money(metrics.totalValue))}
            subtitle={`${toSystemDigits(metrics.totalCount.toString())} ${isRtl ? "فاتورة مسجلة" : "invoices"}`}
            icon={<ShoppingCart className="size-5" />}
            iconClassName="bg-primary/10 text-primary border border-primary/20"
            badge={isRtl ? "المشتريات" : "Purchases"}
            onClick={() => handleStatusTabChange("all")}
            highlight={statusTab === "all" && !effectiveStatus}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title={isRtl ? "المبالغ المدفوعة" : "Paid to Vendors"}
            value={toSystemDigits(money(metrics.totalPaid))}
            subtitle={`${toSystemDigits(metrics.paidCount.toString())} ${isRtl ? "مسددة بالكامل" : "fully paid"}`}
            icon={<CheckCircle2 className="size-5" />}
            iconClassName="bg-blue-500/10 text-blue-500 border border-blue-500/20"
            badge={isRtl ? "مدفوع" : "Paid"}
            onClick={() => handleStatusTabChange("paid")}
            highlight={effectiveStatus === "paid"}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title={isRtl ? "المتبقي والآجل" : "Outstanding & Due"}
            value={toSystemDigits(money(metrics.totalPending))}
            subtitle={`${toSystemDigits((metrics.unpaidCount + metrics.partialCount).toString())} ${isRtl ? "فواتير معلقة" : "pending invoices"}`}
            icon={<Clock className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/20"
            badge={isRtl ? "التزامات" : "Liabilities"}
            onClick={() => handleStatusTabChange("unpaid")}
            highlight={effectiveStatus === "unpaid"}
            className="cursor-pointer"
          />
          <VortexMetricCard
            title={isRtl ? "متوسط قيمة الفاتورة" : "Average Ticket"}
            value={toSystemDigits(money(metrics.avgTicket))}
            subtitle={isRtl ? "لكل عملية شراء نشطة" : "per active purchase"}
            icon={<TrendingDown className="size-5" />}
            iconClassName="bg-purple-500/10 text-purple-500 border border-purple-500/20"
            badge={isRtl ? "متوسط" : "Average"}
          />
        </div>

        {/* ─── Standard VORTEX TableToolbar: Search + Filters + Sort + View Toggle + Action ─── */}
        <RecordsView<Invoice>
          rows={filtered}
          getRowId={(invoice) => invoice.id}
          viewMode={viewMode}
          loading={loading}
          toolbar={
            <TableToolbar
              sticky={false}
              search={{
                value: search,
                onValueChange: setSearch,
                // No debounce: the local filter is synchronous and instant, so
                // the list reacts under the keystroke.
                loading: isFilterPending,
                placeholder: isRtl
                  ? "ابحث برقم الفاتورة، المورد، الهاتف..."
                  : "Search PO number, supplier, phone...",
                resultCount: filtered.length,
              }}
              filters={{
                definitions: purchaseFilterDefinitions,
                values: filters,
                onValueChange: handleToolbarFiltersChange,
                settingsScope: "purchases",
              }}
              sort={{
                options: purchaseSortOptions,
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
                  label={isRtl ? "فاتورة شراء جديدة" : "New Purchase"}
                  icon={<Plus />}
                  onClick={() => void navigate({ to: "/purchase-invoice" })}
                />
              }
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
          /* الجدول يمر بمسار RecordsView الموحد: شريط الأدوات وترويسة الجدول
           * داخل لوحة واحدة، وترويسة ثابتة تحت الشريط مباشرة مثل المبيعات. */
          columns={columns}
          sort={sort}
          onSortChange={setSort}
          refreshing={isFilterPending || (isFetching && !loading)}
          minWidth={hasMultiWarehouse ? 1120 : 980}
          horizontalScroll={tableUsesHorizontalScroll}
          onRowClick={(inv) => void openInvoice(inv)}
          empty={{
            icon: <ShoppingCart />,
            title:
              search || statusTab !== "all"
                ? isRtl
                  ? "لا توجد فواتير مشتريات مطابقة"
                  : "No matching purchase invoices"
                : t("purchases.no_purchases"),
            description:
              search || statusTab !== "all"
                ? isRtl
                  ? "جرب تعديل خيارات البحث أو التصفية"
                  : "Try adjusting your search query or filters"
                : isRtl
                  ? "ابدأ بتسجيل أول أمر شراء من نقطة المشتريات."
                  : "Start by recording your first purchase order.",
          }}
          customContent={
            viewMode === "table" ? undefined : (
              <>
                {/* ─── Main Content: Cards Grid vs List ─── */}
                {loading ? (
                  <div className="card-mullak p-12 text-center">
                    <div className="mx-auto size-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    <p className="mt-3 text-sm text-muted-foreground">
                      {isRtl ? "جارِ تحميل فواتير المشتريات..." : "Loading purchases…"}
                    </p>
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="card-mullak flex flex-col items-center gap-3 p-12 text-center">
                    <div className="grid size-16 place-items-center rounded-3xl border border-primary/20 bg-primary/10 text-primary shadow-sm">
                      <ShoppingCart className="size-8" />
                    </div>
                    <h3 className="text-base font-bold text-foreground">
                      {search || statusTab !== "all"
                        ? isRtl
                          ? "لا توجد فواتير مشتريات مطابقة"
                          : "No matching purchase invoices"
                        : t("purchases.no_purchases")}
                    </h3>
                    <p className="max-w-sm text-xs text-muted-foreground">
                      {search || statusTab !== "all"
                        ? isRtl
                          ? "جرب تعديل خيارات البحث أو التصفية"
                          : "Try adjusting your search query or filters"
                        : isRtl
                          ? "ابدأ بتسجيل أول أمر شراء من نقطة المشتريات."
                          : "Start by recording your first purchase order."}
                    </p>
                    <Link
                      to="/purchase-pos"
                      className="mt-2 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-95"
                    >
                      <ShoppingCart className="size-4" />
                      <span>{isRtl ? "إنشاء أمر شراء الآن" : "Create Purchase Now"}</span>
                    </Link>
                  </div>
                ) : viewMode === "cards" ? (
                  /* ─── The shared unified grid (2-up mobile, 3 md, 4 lg, 5 2xl) ─── */
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                    {filtered.map((inv) => {
                      const bd = breakdownOf(inv);
                      const {
                        originalTotal,
                        returnsTotal,
                        netAfterReturn,
                        netSettled,
                        remainingDue,
                      } = bd.financials;
                      const supplierName = documentPartyName(
                        inv.walk_in_name,
                        inv.suppliers?.name,
                        "—",
                      );
                      const walkIn = Boolean(inv.walk_in_name?.trim());

                      return (
                        <div
                          key={inv.id}
                          data-qa="purchase-card"
                          onClick={() => void openInvoice(inv)}
                          className="card-mullak group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl p-3.5 transition-all duration-200 hover:shadow-md sm:p-4.5"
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
                                  <VortexDateBadge
                                    date={inv.created_at}
                                    variant="formal"
                                    size="sm"
                                    showTime
                                  />
                                  <VoucherRevisionBadge
                                    revision={inv.revision_count}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRevisionsTarget({
                                        id: inv.id,
                                        number: inv.invoice_number,
                                      });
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

                            {/* Supplier */}
                            <div className="mt-3 border-t border-border/60 pt-2.5 text-xs">
                              <div className="flex min-w-0 items-center gap-1.5">
                                {walkIn ? (
                                  <WalkInAvatar
                                    name={supplierName}
                                    className="size-6 text-[10px]"
                                  />
                                ) : (
                                  <PartyAvatar name={supplierName} className="size-6 text-[10px]" />
                                )}
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-foreground">
                                    {supplierName}
                                  </div>
                                  {inv.suppliers?.phone && (
                                    <div className="dir-ltr truncate font-mono text-[10px] text-muted-foreground">
                                      {toSystemDigits(inv.suppliers.phone)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="mt-2 flex min-w-0 items-center justify-between gap-1.5 rounded-lg border border-border/80 bg-surface-2/60 px-2 py-1.5 text-[11px] text-muted-foreground">
                                <PaymentMethodChip
                                  value={
                                    isSplitPaymentValue(inv.payment_method, inv.note)
                                      ? "split"
                                      : inv.payment_method
                                  }
                                  note={inv.note}
                                  lang={isRtl ? "ar" : "en"}
                                  className="min-w-0 text-[11px] text-muted-foreground"
                                />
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
                                <span className="text-muted-foreground">{t("common.total")}</span>
                                <div className="flex flex-col items-end">
                                  <span className="truncate font-mono text-sm font-bold text-foreground">
                                    <Ltr>
                                      {money(originalTotal, inv.currency_code ?? undefined)}
                                    </Ltr>
                                  </span>
                                  {formatForeignInvoiceTotal(
                                    inv,
                                    originalTotal,
                                    companyBaseCurrency,
                                  ) && (
                                    <span className="truncate font-mono text-[10px] font-medium text-muted-foreground">
                                      <Ltr>
                                        {formatForeignInvoiceTotal(
                                          inv,
                                          originalTotal,
                                          companyBaseCurrency,
                                        )}
                                      </Ltr>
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
                                      <Ltr>{signedMoney(returnsTotal, undefined, "−")}</Ltr>
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-muted-foreground">
                                      {isRtl ? "الصافي بعد المرتجع" : "Net After Return"}
                                    </span>
                                    <span className="truncate font-mono font-semibold text-foreground">
                                      <Ltr>{money(netAfterReturn)}</Ltr>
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
                                    : t("common.paid")}
                                </span>
                                <span className="truncate font-mono font-medium text-emerald-500">
                                  <Ltr>{money(netSettled)}</Ltr>
                                </span>
                              </div>
                              {bd.documentStatus !== "fully_returned" && remainingDue > 0 && (
                                <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-1.5 font-semibold text-rose-500">
                                  <span>{isRtl ? "المتبقي للمورد" : "Due to Supplier"}</span>
                                  <span className="truncate font-mono">
                                    <Ltr>{money(remainingDue)}</Ltr>
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Actions Footer */}
                          <div
                            className="mt-3.5 flex flex-wrap items-center justify-between gap-1 border-t border-border/60 pt-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={!inv.suppliers?.phone}
                              onClick={() => shareInvoiceWhatsApp(inv)}
                              aria-label={isRtl ? "مشاركة عبر واتساب" : "Share via WhatsApp"}
                              className={`grid size-8 place-items-center rounded-full border transition sm:size-9 ${
                                inv.suppliers?.phone
                                  ? "border-border/70 text-muted-foreground hover:bg-surface-2 hover:text-emerald-500 cursor-pointer"
                                  : "border-border/40 text-muted-foreground/30 cursor-not-allowed opacity-50"
                              }`}
                              title={
                                !inv.suppliers?.phone
                                  ? isRtl
                                    ? "هذا المورد لا يوجد لديه رقم هاتف مسجل"
                                    : "No phone registered"
                                  : isRtl
                                    ? "مشاركة عبر واتساب"
                                    : "Share via WhatsApp"
                              }
                            >
                              <WhatsAppIcon className="size-4" />
                            </button>
                            <button
                              type="button"
                              disabled={!inv.suppliers?.phone}
                              onClick={() => shareInvoiceSms(inv)}
                              aria-label={isRtl ? "مشاركة عبر رسالة نصية" : "Share via SMS"}
                              className={`grid size-8 place-items-center rounded-full border transition sm:size-9 ${
                                inv.suppliers?.phone
                                  ? "border-border/70 text-muted-foreground hover:bg-surface-2 hover:text-blue-500 cursor-pointer"
                                  : "border-border/40 text-muted-foreground/30 cursor-not-allowed opacity-50"
                              }`}
                              title={
                                !inv.suppliers?.phone
                                  ? isRtl
                                    ? "هذا المورد لا يوجد لديه رقم هاتف مسجل"
                                    : "No phone registered"
                                  : isRtl
                                    ? "مشاركة عبر SMS"
                                    : "Share via SMS"
                              }
                            >
                              <MessageSquare className="size-4" />
                            </button>
                            {canReturnInvoiceRow(inv) && (
                              <button
                                type="button"
                                onClick={() => openReturnForInvoice(inv)}
                                aria-label={isRtl ? "مرتجع من الفاتورة" : "Return from invoice"}
                                className="grid size-8 place-items-center rounded-full border border-rose-500/30 bg-rose-500/5 text-rose-600 dark:text-rose-400 transition hover:bg-rose-500/15 sm:size-9"
                                title={isRtl ? "مرتجع من الفاتورة" : "Return from invoice"}
                              >
                                <RotateCcw className="size-4" />
                              </button>
                            )}
                            {canEditInvoiceRow(inv) && (
                              <button
                                type="button"
                                onClick={() => openEditInvoice(inv)}
                                aria-label={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                                className="grid size-8 place-items-center rounded-full border border-amber-500/30 bg-amber-500/5 text-amber-600 dark:text-amber-400 transition hover:bg-amber-500/15 sm:size-9"
                                title={isRtl ? "تعديل الفاتورة" : "Edit invoice"}
                              >
                                <Pencil className="size-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openInvoice(inv)}
                              aria-label={isRtl ? "عرض التفاصيل" : "View Details"}
                              className="grid size-8 place-items-center rounded-full border border-border/70 text-muted-foreground transition hover:bg-surface-2 hover:text-foreground sm:size-9"
                              title={isRtl ? "عرض التفاصيل" : "View Details"}
                            >
                              <Eye className="size-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void openDirectPrint(inv)}
                              aria-label={isRtl ? "طباعة الفاتورة" : "Print invoice"}
                              title={isRtl ? "طباعة الفاتورة" : "Print invoice"}
                              className="grid size-8 place-items-center rounded-full border border-border bg-surface text-foreground transition hover:bg-surface-2 sm:size-9"
                            >
                              <Printer className="size-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : viewMode === "list" ? (
                  /* ─── Luxury Row-Cards View (List with Accent Strip) ─── */
                  <div className="space-y-2.5">
                    {filtered.map((inv) => {
                      const bd = breakdownOf(inv);
                      const { originalTotal, returnsTotal, netAfterReturn, remainingDue } =
                        bd.financials;
                      const supplierName = documentPartyName(
                        inv.walk_in_name,
                        inv.suppliers?.name,
                        "—",
                      );
                      const walkIn = Boolean(inv.walk_in_name?.trim());
                      const barColor =
                        bd.documentStatus === "fully_returned"
                          ? "bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.45)]"
                          : bd.documentStatus === "partial_return"
                            ? "bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.45)]"
                            : bd.paymentStatus === "paid"
                              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]"
                              : bd.paymentStatus === "partial"
                                ? "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]"
                                : bd.paymentStatus === "unpaid"
                                  ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]"
                                  : "bg-muted-foreground/30";

                      return (
                        <div
                          key={inv.id}
                          onClick={() => void openInvoice(inv)}
                          className="card-mullak group relative flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 hover:border-primary/50 hover:shadow-md sm:flex-row sm:items-center sm:p-4"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span
                              aria-hidden
                              className={`h-11 w-1.5 shrink-0 rounded-full sm:h-12 ${barColor}`}
                            />
                            <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary transition-all group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRevisionsTarget({
                                      id: inv.id,
                                      number: inv.invoice_number,
                                    });
                                  }}
                                />
                                <InvoiceDualStatusBadges
                                  breakdown={bd}
                                  lang={isRtl ? "ar" : "en"}
                                  size="sm"
                                  showConfirmedDocumentBadge={false}
                                />
                                <div className="inline-flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                                  <PaymentMethodChip
                                    value={
                                      isSplitPaymentValue(inv.payment_method, inv.note)
                                        ? "split"
                                        : inv.payment_method
                                    }
                                    note={inv.note}
                                    lang={isRtl ? "ar" : "en"}
                                    className="min-w-0 truncate text-[11px] text-muted-foreground"
                                  />
                                  {resolveInvoiceVessel(inv) && (
                                    <span className="truncate text-[10px] text-muted-foreground">
                                      • {resolveInvoiceVessel(inv)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                                <span className="truncate font-medium text-foreground">
                                  {supplierName}
                                </span>
                                {walkIn && <WalkInBadge lang={isRtl ? "ar" : "en"} />}
                                {inv.suppliers?.phone && (
                                  <span className="dir-ltr truncate font-mono text-muted-foreground/80">
                                    {toSystemDigits(inv.suppliers.phone)}
                                  </span>
                                )}
                                <VortexDateBadge
                                  date={inv.created_at}
                                  variant="formal"
                                  size="sm"
                                  showTime
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                            <div className="min-w-0 text-start sm:min-w-[140px] sm:text-end">
                              <div className="text-[10px] text-muted-foreground">
                                {isRtl ? "الإجمالي:" : "Total:"}
                              </div>
                              <div className="truncate font-mono text-sm font-bold text-foreground sm:text-base">
                                <Ltr>{money(originalTotal, inv.currency_code ?? undefined)}</Ltr>
                              </div>
                              {formatForeignInvoiceTotal(
                                inv,
                                originalTotal,
                                companyBaseCurrency,
                              ) && (
                                <div className="truncate font-mono text-[10px] font-medium text-muted-foreground">
                                  <Ltr>
                                    {formatForeignInvoiceTotal(
                                      inv,
                                      originalTotal,
                                      companyBaseCurrency,
                                    )}
                                  </Ltr>
                                </div>
                              )}
                              {bd.hasReturns && (
                                <div className="truncate font-mono text-[10px] font-medium text-orange-600 dark:text-orange-400">
                                  {isRtl ? "مرتجع: " : "Ret: "}
                                  {toSystemDigits(money(returnsTotal))} •{" "}
                                  {isRtl ? "صافي: " : "Net: "}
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
                                  <Ltr>{money(remainingDue)}</Ltr>
                                </div>
                              ) : (
                                <div className="text-[10px] font-medium text-emerald-500">
                                  {isRtl ? "مسددة بالكامل" : "Fully paid"}
                                </div>
                              )}
                            </div>

                            <div
                              className="flex shrink-0 items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={!inv.suppliers?.phone}
                                onClick={() => shareInvoiceWhatsApp(inv)}
                                className={`rounded-lg p-1.5 transition ${
                                  inv.suppliers?.phone
                                    ? "text-muted-foreground hover:bg-surface-2 hover:text-emerald-500 cursor-pointer"
                                    : "text-muted-foreground/30 cursor-not-allowed opacity-50"
                                }`}
                                title={isRtl ? "واتساب للمورد" : "WhatsApp"}
                              >
                                <WhatsAppIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                disabled={!inv.suppliers?.phone}
                                onClick={() => shareInvoiceSms(inv)}
                                className={`rounded-lg p-1.5 transition ${
                                  inv.suppliers?.phone
                                    ? "text-muted-foreground hover:bg-surface-2 hover:text-blue-500 cursor-pointer"
                                    : "text-muted-foreground/30 cursor-not-allowed opacity-50"
                                }`}
                                title={isRtl ? "رسالة SMS" : "SMS"}
                              >
                                <MessageSquare className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void openDirectPrint(inv)}
                                className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                                title={isRtl ? "طباعة" : "Print"}
                              >
                                <Printer className="h-4 w-4" />
                              </button>
                              {canReturnInvoiceRow(inv) && (
                                <button
                                  type="button"
                                  onClick={() => openReturnForInvoice(inv)}
                                  className="rounded-lg p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 transition"
                                  title={isRtl ? "مرتجع من الفاتورة" : "Return from invoice"}
                                >
                                  <RotateCcw className="h-4 w-4" />
                                </button>
                              )}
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
                                onClick={() => void openInvoice(inv)}
                                className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground transition"
                                title={isRtl ? "تفاصيل" : "Details"}
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </>
            )
          }
        />

        {/* ─── Luxury Invoice Details Sheet (Vortex UI) ─── */}
        <VortexInvoiceDetailsSheet
          open={Boolean(selected)}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setSelected(null);
              setSelectedReturns([]);
              setSelectedReturnSummary(null);
            }
          }}
          type="purchase"
          invoice={
            selected
              ? {
                  id: selected.id,
                  invoice_number: selected.invoice_number,
                  created_at: selected.created_at,
                  status: selected.status,
                  subtotal: selected.subtotal,
                  discount: selected.discount,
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
                    selectedReturns.length > 0
                      ? selectedReturns
                      : (selected.purchase_returns ?? []),
                }
              : null
          }
          returnSummary={selectedReturnSummary}
          currencySettlement={
            selected && selectedCurrency?.invoiceId === selected.id
              ? selectedCurrency.settlement
              : null
          }
          onNavigateToReturns={(returnId) => {
            if (!selected) return;
            const targetInvoiceId = selected.id;
            setSelected(null);
            setSelectedReturns([]);
            setSelectedReturnSummary(null);
            void navigate({
              to: "/purchase-returns",
              search: {
                invoiceId: targetInvoiceId,
                ...(returnId ? { returnId } : {}),
              } as any,
            });
          }}
          party={{
            name: selected
              ? documentPartyName(
                  selected.walk_in_name,
                  selected.suppliers?.name,
                  lang === "ar" ? "مورد عام" : "General Vendor",
                )
              : lang === "ar"
                ? "مورد عام"
                : "General Vendor",
            phone: selected?.suppliers?.phone,
            roleLabel: t("common.supplier") || (lang === "ar" ? "المورد" : "Supplier"),
          }}
          items={lines.map((l) => ({
            id: l.id,
            name: l.products?.name || "—",
            name_ar: l.products?.name_ar,
            sku: l.products?.sku,
            quantity: l.entered_quantity ?? l.quantity,
            unit: (l as any).uom?.name_ar || (l as any).uom?.name || null,
            unitPrice: l.entered_unit_cost ?? l.unit_cost,
            total: l.total,
          }))}
          loadingItems={loadingLines}
          hasMultiWarehouse={hasMultiWarehouse}
          pmLabel={pmLabel}
          statusLabel={statusLabel}
          statusBadge={statusBadge}
          onPrint={() => {
            if (selected) {
              setDirectPrintInvoice(selected);
              setDirectPrintLines(lines);
            }
          }}
          onWhatsApp={() => {
            if (selected) shareInvoiceWhatsApp(selected);
          }}
          onSms={() => {
            if (selected) shareInvoiceSms(selected);
          }}
          copyInvoiceNumber={copyInvoiceNumber}
          copiedInvoiceId={copiedInvoiceId}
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
        />

        <InvoiceRevisionsDrawer
          open={Boolean(revisionsTarget)}
          onOpenChange={(isOpen) => {
            if (!isOpen) setRevisionsTarget(null);
          }}
          type="purchase"
          invoiceId={revisionsTarget?.id ?? null}
          invoiceNumber={revisionsTarget?.number ?? null}
        />

        {/* Direct print modal when opened from card or table */}
        {directPrintInvoice && (
          <LuxuryPrintPreviewModal
            open={Boolean(directPrintInvoice)}
            onClose={() => setDirectPrintInvoice(null)}
            doc={applyInvoiceSettlement(
              {
                docType: "purchase_invoice",
                title: t("purchases.title") || "فاتورة مشتريات وتوريد",
                number: directPrintInvoice.invoice_number,
                date: directPrintInvoice.created_at,
                partyLabel: t("common.supplier") || "المورد",
                partyName: documentPartyName(
                  directPrintInvoice.walk_in_name,
                  directPrintInvoice.suppliers?.name,
                ),
                partyPhone: directPrintInvoice.suppliers?.phone ?? "",
                warehouse: hasMultiWarehouse ? whName(directPrintInvoice.warehouses) : undefined,
                payment: pmLabel(directPrintInvoice.payment_method),
                status: (() => {
                  const bd = resolvePurchaseStatusBreakdown(directPrintInvoice);
                  const langCode = isRtl ? "ar" : "en";
                  const docLabel = getDocumentStatusMeta(bd.documentStatus, langCode).label;
                  const payLabel = getPaymentStatusMeta(bd.paymentStatus, langCode).label;
                  return bd.hasReturns ? `${docLabel} — ${payLabel}` : payLabel;
                })(),
                lines: directPrintLines.map((l) => ({
                  product: l.products?.name_ar || l.products?.name || "—",
                  qty: Number(l.entered_quantity ?? l.quantity),
                  unit: l.uom?.name_ar || l.uom?.name || undefined,
                  price: Number(l.entered_unit_cost ?? l.unit_cost),
                  total: lineTotalInDocument(Number(l.total), directPrintSettlement),
                  code: l.products?.sku || undefined,
                })),
                subtotal: Number(directPrintInvoice.subtotal),
                tax: Number(directPrintInvoice.tax),
                discount: Number(directPrintInvoice.discount),
                total: Number(directPrintInvoice.total),
                paid: Number(directPrintInvoice.paid),
                balance: Math.max(
                  0,
                  Number(directPrintInvoice.total) - Number(directPrintInvoice.paid),
                ),
              },
              directPrintSettlement,
              { linesInDocumentCurrency: true },
            )}
            documentType="purchase_invoice"
            title={
              lang === "ar" ? "معاينة وطباعة فاتورة المشتريات" : "Purchase Invoice Print Preview"
            }
            defaultFormat="standard"
            customerName={
              documentPartyName(
                directPrintInvoice.walk_in_name,
                directPrintInvoice.suppliers?.name,
              ) || undefined
            }
          />
        )}

        {/* سند صرف مورد على الفاتورة مباشرة (سداد سريع) */}
        <SupplierPaymentVoucherDialog
          open={paymentOpen}
          onOpenChange={setPaymentOpen}
          supplier={paymentTarget?.supplier ?? null}
          initialInvoiceId={paymentTarget?.invoiceId}
          invoices={
            paymentTarget
              ? [
                  {
                    id: paymentTarget.invoiceId,
                    invoiceNumber: paymentTarget.invoiceNumber,
                    total: paymentTarget.total,
                    paid: paymentTarget.paid,
                  },
                ]
              : []
          }
          onSuccess={() => {
            void queryClient.invalidateQueries({ queryKey: purchaseKeys.list() });
          }}
        />

        {creating && (
          <CreateDialog
            onClose={() => setCreating(false)}
            onDone={() => {
              setCreating(false);
              void queryClient.invalidateQueries({ queryKey: purchaseKeys.list() });
            }}
            hasMultiWarehouse={hasMultiWarehouse}
          />
        )}
      </div>
    </div>
  );
}
function ViewDialog({
  invoice,
  lines,
  loadingLines,
  onClose,
  pmLabel,
  statusLabel,
  statusBadge,
  hasMultiWarehouse,
  onWhatsApp,
  onSms,
  copyInvoiceNumber,
  copiedInvoiceId,
}: {
  invoice: Invoice;
  lines: Line[];
  loadingLines: boolean;
  onClose: () => void;
  pmLabel: (m: string) => string;
  statusLabel: (s: string) => string;
  statusBadge: (s: string) => React.ReactNode;
  hasMultiWarehouse?: boolean;
  onWhatsApp: () => void;
  onSms: () => void;
  copyInvoiceNumber: (num: string, id: string) => void;
  copiedInvoiceId: string | null;
}) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewSettlement = useStoredInvoiceSettlement(
    "purchase",
    invoice?.id,
    isRtl ? "ar" : "en",
    previewOpen,
  );
  const wh = invoice.warehouses;
  const whLabel = !wh ? "—" : lang === "ar" ? wh.name_ar || wh.name : wh.name || wh.name_ar || "—";
  const supplierName = documentPartyName(
    invoice.walk_in_name,
    invoice.suppliers?.name,
    isRtl ? "مورد عام" : "General Vendor",
  );
  const remaining = Math.max(0, Number(invoice.total) - Number(invoice.paid));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/65 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-2xl border-s border-border/80 bg-background/95 backdrop-blur-md p-6 shadow-2xl overflow-y-auto animate-in slide-in-from-left duration-200 relative flex flex-col justify-between"
        onClick={(e) => e.stopPropagation()}
        dir={isRtl ? "rtl" : "ltr"}
      >
        {/* Ambient decorative glow */}
        <div className="absolute -top-12 -right-12 size-48 rounded-full bg-primary/20 blur-3xl pointer-events-none" />

        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-border/80 bg-surface-2/40 px-6 py-4 -mx-6 -mt-6 mb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-mono text-lg font-bold text-foreground">
                  {invoice.invoice_number}
                </h3>
                <button
                  type="button"
                  onClick={() => copyInvoiceNumber(invoice.invoice_number, invoice.id)}
                  className="rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  {copiedInvoiceId === invoice.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <div className="mt-0.5">
                <VortexDateBadge date={invoice.created_at} variant="formal" showTime />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto space-y-5">
          {/* Info Grid */}
          <div
            className={`grid gap-3 rounded-xl border border-border/80 bg-surface-2/30 p-4 text-xs ${
              hasMultiWarehouse ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-1 sm:grid-cols-3"
            }`}
          >
            <div>
              <span className="text-[10px] uppercase font-semibold text-muted-foreground">
                {isRtl ? "المورد" : "Supplier"}
              </span>
              <p className="mt-0.5 text-sm font-semibold text-foreground">{supplierName}</p>
              {invoice.suppliers?.phone && (
                <p className="text-[11px] text-muted-foreground dir-ltr font-mono">
                  {toSystemDigits(invoice.suppliers.phone)}
                </p>
              )}
            </div>

            {hasMultiWarehouse && (
              <div>
                <span className="text-[10px] uppercase font-semibold text-muted-foreground">
                  {isRtl ? "المستودع / الفرع" : "Warehouse"}
                </span>
                <p className="mt-0.5 text-sm font-semibold text-foreground">{whLabel}</p>
              </div>
            )}

            <div>
              <span className="text-[10px] uppercase font-semibold text-muted-foreground">
                {isRtl ? "طريقة السداد" : "Payment Method"}
              </span>
              <div className="mt-1">
                <PaymentMethodChip
                  value={
                    isSplitPaymentValue(invoice.payment_method, invoice.note)
                      ? "split"
                      : invoice.payment_method
                  }
                  note={invoice.note}
                  lang={isRtl ? "ar" : "en"}
                  className="rounded-lg border border-border/80 bg-surface-2/60 px-2 py-1 text-sm font-medium text-foreground"
                />
              </div>
            </div>

            <div>
              <span className="text-[10px] uppercase font-semibold text-muted-foreground">
                {isRtl ? "حالة الفاتورة" : "Status"}
              </span>
              <p className="mt-0.5 text-sm font-semibold text-foreground">
                {statusLabel(invoice.status)}
              </p>
            </div>
          </div>

          {/* Note / Terms if present */}
          {invoice.note && (
            <div className="rounded-xl border border-border/80 bg-surface-2/40 p-3 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground me-1">
                {isRtl ? "الملاحظات وشروط التوريد:" : "Note & Terms:"}
              </span>
              {invoice.note}
            </div>
          )}

          {/* Items Table */}
          <div>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {isRtl ? "أصناف وبنود أمر الشراء" : "Purchase Items"}
            </h4>
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead className="bg-surface-2/70 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5 text-start font-medium">
                      {isRtl ? "المنتج / الصنف" : "Item"}
                    </th>
                    <th className="px-3 py-2.5 text-center font-medium">
                      {isRtl ? "الكمية" : "Qty"}
                    </th>
                    <th className="px-3 py-2.5 text-end font-medium">
                      {isRtl ? "تكلفة الوحدة" : "Unit Cost"}
                    </th>
                    <th className="px-3 py-2.5 text-end font-medium">
                      {isRtl ? "الإجمالي" : "Total"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {loadingLines ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        <RefreshCw className="mx-auto h-4 w-4 animate-spin mb-1 text-primary" />
                        {isRtl ? "جاري جلب تفاصيل البنود..." : "Loading items..."}
                      </td>
                    </tr>
                  ) : lines.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        {isRtl ? "لا توجد بنود مسجلة لهذه الفاتورة" : "No items recorded"}
                      </td>
                    </tr>
                  ) : (
                    lines.map((l) => (
                      <tr key={l.id} className="hover:bg-surface-2/30">
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-foreground">
                            {l.products?.name_ar || l.products?.name || "—"}
                          </div>
                          {l.products?.sku && (
                            <div className="text-[10px] font-mono text-muted-foreground">
                              SKU: {l.products.sku}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="inline-block rounded-md bg-surface-2 px-2 py-0.5 font-mono font-semibold text-foreground">
                            {toSystemDigits(l.quantity.toString())}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono">
                          {toSystemDigits(money(Number(l.unit_cost)))}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono font-semibold text-foreground">
                          {toSystemDigits(money(Number(l.total)))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Financial Breakdown */}
          <div className="rounded-xl border border-border/80 bg-surface-2/30 p-4 text-xs space-y-1.5">
            <div className="flex justify-between text-muted-foreground">
              <span>{isRtl ? "المجموع الفرعي (قبل الضريبة):" : "Subtotal:"}</span>
              <span className="font-mono">{toSystemDigits(money(Number(invoice.subtotal)))}</span>
            </div>
            {Number(invoice.discount) > 0 && (
              <div className="flex justify-between text-emerald-500">
                <span>{isRtl ? "الخصم المكتسب:" : "Discount:"}</span>
                <span className="font-mono">
                  {signedMoney(Number(invoice.discount), undefined, "−")}
                </span>
              </div>
            )}
            {Number(invoice.tax) > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>{isRtl ? "ضريبة القيمة المضافة:" : "VAT / Tax:"}</span>
                <span className="font-mono">{toSystemDigits(money(Number(invoice.tax)))}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1.5 text-sm font-bold text-foreground">
              <span>{isRtl ? "الإجمالي الكلي:" : "Grand Total:"}</span>
              <span className="font-mono text-base">
                {toSystemDigits(money(Number(invoice.total)))}
              </span>
            </div>
            <div className="flex justify-between text-emerald-500 font-medium">
              <span>{isRtl ? "المسدد نقداً للمورد:" : "Paid:"}</span>
              <span className="font-mono">{toSystemDigits(money(Number(invoice.paid)))}</span>
            </div>
            {remaining > 0 && (
              <div className="flex justify-between text-rose-500 font-bold border-t border-border/60 pt-1 text-xs">
                <span>{isRtl ? "المتبقي (دين آجل للمورد):" : "Remaining Due:"}</span>
                <span className="font-mono">{toSystemDigits(money(remaining))}</span>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer / Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-surface-2/40 px-6 py-4 -mx-6 -mb-6 mt-5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!invoice.suppliers?.phone}
              onClick={onWhatsApp}
              title={
                !invoice.suppliers?.phone
                  ? isRtl
                    ? "هذا المورد لا يوجد لديه رقم هاتف مسجل في النظام"
                    : "This supplier has no phone number registered"
                  : isRtl
                    ? "مشاركة واتساب"
                    : "WhatsApp"
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                invoice.suppliers?.phone
                  ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 cursor-pointer"
                  : "border border-border/60 bg-muted/40 text-muted-foreground/40 cursor-not-allowed opacity-50"
              }`}
            >
              <WhatsAppIcon className="h-4 w-4" />
              <span>{isRtl ? "واتساب للمورد" : "WhatsApp"}</span>
            </button>

            <button
              type="button"
              disabled={!invoice.suppliers?.phone}
              onClick={onSms}
              title={
                !invoice.suppliers?.phone
                  ? isRtl
                    ? "هذا المورد لا يوجد لديه رقم هاتف مسجل في النظام"
                    : "This supplier has no phone number registered"
                  : isRtl
                    ? "مشاركة عبر SMS"
                    : "SMS"
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                invoice.suppliers?.phone
                  ? "border border-blue-500/30 bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 cursor-pointer"
                  : "border border-border/60 bg-muted/40 text-muted-foreground/40 cursor-not-allowed opacity-50"
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              <span>{isRtl ? "رسالة SMS" : "SMS"}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-95 transition"
            >
              <Printer className="h-4 w-4" />
              <span>{isRtl ? "طباعة الفاتورة" : "Print"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-4 text-xs font-medium text-foreground hover:bg-surface-2 transition"
            >
              {t("common.close")}
            </button>
          </div>
        </div>
      </div>

      {previewOpen && (
        <LuxuryPrintPreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          doc={applyInvoiceSettlement(
            {
              docType: "purchase_invoice",
              title: t("purchases.title") || "فاتورة مشتريات وتوريد",
              number: invoice.invoice_number,
              date: invoice.created_at,
              partyLabel: t("common.supplier") || "المورد",
              partyName: documentPartyName(invoice.walk_in_name, invoice.suppliers?.name),
              partyPhone: invoice.suppliers?.phone ?? "",
              warehouse: hasMultiWarehouse ? whLabel : undefined,
              payment: pmLabel(invoice.payment_method),
              status: statusLabel(invoice.status),
              lines: lines.map((l) => ({
                product: l.products?.name_ar || l.products?.name || "—",
                qty: Number(l.entered_quantity ?? l.quantity),
                unit: l.uom?.name_ar || l.uom?.name || undefined,
                price: Number(l.entered_unit_cost ?? l.unit_cost),
                total: lineTotalInDocument(Number(l.total), previewSettlement),
                code: l.products?.sku || undefined,
              })),
              subtotal: Number(invoice.subtotal),
              tax: Number(invoice.tax),
              discount: Number(invoice.discount),
              total: Number(invoice.total),
              paid: Number(invoice.paid),
              balance: Math.max(0, Number(invoice.total) - Number(invoice.paid)),
            },
            previewSettlement,
            { linesInDocumentCurrency: true },
          )}
          documentType="purchase_invoice"
          title={
            lang === "ar" ? "معاينة وطباعة فاتورة المشتريات" : "Purchase Invoice Print Preview"
          }
          defaultFormat="standard"
          customerName={
            documentPartyName(invoice.walk_in_name, invoice.suppliers?.name) || undefined
          }
        />
      )}
    </div>
  );
}

function CreateDialog({
  onClose,
  onDone,
  hasMultiWarehouse,
}: {
  onClose: () => void;
  onDone: () => void;
  hasMultiWarehouse?: boolean;
}) {
  const { t, lang } = useI18n();
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [productSort, setProductSort] = useState("name_asc");
  const [productView, setProductView] = usePersistedViewMode("purchase-product-picker", "list");
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [cart, setCart] = useState<CartLine[]>([]);
  const [purchaseUomsReady, setPurchaseUomsReady] = useState(false);
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("bank_transfer");
  const [splitPaymentLines, setSplitPaymentLines] = useState<SplitPaymentEditorLine[]>([]);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const splitConfirmedRef = useRef(false);
  const splitPreviousMethodRef = useRef(paymentMethod);
  const [paymentSelection, setPaymentSelection] = useState<PaymentSettlementSelection>({
    method: "bank_transfer",
  });
  const [invoiceDate, setInvoiceDate] = useState(todayKey);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const { methods: purchaseMethods } = usePaymentMethodsForContext("purchases", {
    includeCredit: false,
  });
  const splitPaymentMethods = purchaseMethods.filter(
    (method) =>
      !method.isCreditTerm &&
      ["cash", "bank_transfer", "mobile_money"].includes(method.legacyValue),
  );
  const chooseSplitPayment = () => {
    splitPreviousMethodRef.current = paymentMethod;
    splitConfirmedRef.current = false;
    setPaymentMethod("split");
    setSplitEditorOpen(true);
  };
  const productLabel = (p?: Pick<Product, "name" | "name_ar"> | null) =>
    !p ? "—" : lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar || "—";
  const lowStockSuggestions = useMemo(
    () => products.filter((p) => Number(stockMap[p.id] ?? 0) <= 10).slice(0, 6),
    [products, stockMap],
  );

  useEffect(() => {
    void (async () => {
      setPurchaseUomsReady(false);
      const [{ data: ps }, { data: ss }, { data: ws }] = await Promise.all([
        (supabase.from("products") as any)
          .select(
            "id,name,name_ar,sku,barcode,cost_price,tax_rate,tracking,is_custody_item,is_purchasable,category_id,unit_id,unit:units!products_unit_id_fkey(short_name,name,name_ar),category:categories(id,name,name_ar),inventory!inventory_product_id_fkey(warehouse_id,quantity)",
          )
          .eq("is_active", true)
          .eq("is_purchasable", true)
          .eq("is_custody_item", false)
          .order("name")
          .limit(500),
        supabase.from("suppliers").select("id,name,is_system").eq("is_active", true).order("name"),
        supabase.from("warehouses").select("id,name,name_ar").eq("is_active", true).order("name"),
      ]);
      const productRows = (ps ?? []) as Product[];
      let ready = true;
      const unitsByProduct = new Map<string, PurchaseUomOption[]>();
      if (productRows.length) {
        try {
          const ids = productRows.map((product) => product.id);
          const [uomResult, costResult] = await Promise.all([
            (supabase as any)
              .from("product_uoms")
              .select(
                "id, product_id, unit_id, factor_to_base, quantity_increment, is_default_purchase, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)",
              )
              .in("product_id", ids)
              .eq("is_active", true)
              .eq("can_purchase", true),
            (supabase as any)
              .from("company_items")
              .select("item_id, default_cost")
              .eq("company_id", 1)
              .eq("is_active", true)
              .in("item_id", ids),
          ]);
          const missingSchema =
            uomResult.error && ["42P01", "PGRST205"].includes(uomResult.error.code ?? "");
          if (uomResult.error && !missingSchema) throw uomResult.error;
          if (costResult.error) throw costResult.error;
          if (!missingSchema && uomResult.data?.length) {
            const uomIds = uomResult.data.map((row: any) => row.id);
            const [priceResult, barcodeResult] = await Promise.all([
              (supabase as any)
                .from("product_uom_prices")
                .select("product_uom_id, purchase_price")
                .in("product_uom_id", uomIds)
                .eq("company_id", 1),
              (supabase as any)
                .from("product_uom_barcodes")
                .select("product_uom_id, barcode")
                .in("product_uom_id", uomIds)
                .eq("company_id", 1)
                .eq("is_active", true),
            ]);
            if (priceResult.error) throw priceResult.error;
            if (barcodeResult.error) throw barcodeResult.error;
            const baseCostByProduct = new Map<string, number>();
            for (const row of costResult.data ?? []) {
              if (row.default_cost != null)
                baseCostByProduct.set(row.item_id, Number(row.default_cost));
            }
            const priceByUom = new Map<string, number>();
            for (const row of priceResult.data ?? []) {
              if (row.purchase_price != null)
                priceByUom.set(row.product_uom_id, Number(row.purchase_price));
            }
            const barcodesByUom = new Map<string, string[]>();
            for (const row of barcodeResult.data ?? []) {
              const list = barcodesByUom.get(row.product_uom_id) ?? [];
              list.push(row.barcode);
              barcodesByUom.set(row.product_uom_id, list);
            }
            for (const row of uomResult.data as any[]) {
              const product = productRows.find((entry) => entry.id === row.product_id);
              const factor = Number(row.factor_to_base);
              const baseCost =
                baseCostByProduct.get(row.product_id) ?? Number(product?.cost_price ?? 0);
              const unit = row.unit;
              const options = unitsByProduct.get(row.product_id) ?? [];
              options.push({
                unit_id: row.unit_id,
                factor_to_base: factor,
                purchase_price:
                  (priceByUom.get(row.id) ?? 0) > 0
                    ? Number(priceByUom.get(row.id))
                    : Math.round(baseCost * safeFactor(factor) * 10000) / 10000,
                label: unit
                  ? `${lang === "ar" ? unit.name_ar || unit.name : unit.name || unit.name_ar}${unit.short_name ? ` (${unit.short_name})` : ""}`
                  : lang === "ar"
                    ? "وحدة"
                    : "Unit",
                quantity_increment: Number(row.quantity_increment ?? 1),
                is_default_purchase: row.is_default_purchase === true,
                barcodes: barcodesByUom.get(row.id) ?? [],
              });
              unitsByProduct.set(row.product_id, options);
            }
          }
        } catch (unitError) {
          ready = false;
          console.warn("[purchases] Item unit settings unavailable", unitError);
        }
      }
      setProducts(
        productRows.map((product) => ({
          ...product,
          purchase_uoms: unitsByProduct.get(product.id) ?? [],
        })),
      );
      setPurchaseUomsReady(ready);
      setSuppliers(ss ?? []);
      setWarehouses(ws ?? []);
      if (ws?.[0]) setWarehouseId((current) => current || ws[0].id);
      if (ss?.[0]) setSupplierId((current) => current || ss[0].id);
    })();
  }, [lang]);

  useEffect(() => {
    if (!warehouseId) {
      setStockMap({});
      return;
    }
    void (async () => {
      const { data, error } = await supabase
        .from("inventory")
        .select("product_id,quantity")
        .eq("warehouse_id", warehouseId);
      if (error) return;
      const next: Record<string, number> = {};
      for (const row of data ?? []) {
        next[row.product_id] = Number(row.quantity ?? 0);
      }
      setStockMap(next);
    })();
  }, [warehouseId]);

  const productCategories = useMemo(() => {
    const categories = new Map<string, { id: string; name: string; name_ar: string | null }>();
    for (const product of products) {
      if (product.category_id && product.category) {
        categories.set(product.category_id, {
          id: product.category_id,
          name: product.category.name ?? "",
          name_ar: product.category.name_ar ?? null,
        });
      }
    }
    return [...categories.values()].sort((a, b) =>
      (lang === "ar" ? a.name_ar || a.name : a.name || a.name_ar || "").localeCompare(
        lang === "ar" ? b.name_ar || b.name : b.name || b.name_ar || "",
        lang,
      ),
    );
  }, [products, lang]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matching = products.filter((p) => {
      const matchesSearch =
        !q ||
        [
          p.name,
          p.name_ar,
          p.sku,
          p.barcode,
          ...(p.purchase_uoms ?? []).flatMap((uom) => uom.barcodes),
        ].some((value) => (value ?? "").toLowerCase().includes(q));
      return matchesSearch && (!selectedCategory || p.category_id === selectedCategory);
    });
    return [...matching].sort((a, b) => {
      switch (productSort) {
        case "name_desc":
          return (b.name_ar || b.name).localeCompare(a.name_ar || a.name, lang);
        case "cost_asc":
          return getDefaultPurchaseUom(a).purchase_price - getDefaultPurchaseUom(b).purchase_price;
        case "cost_desc":
          return getDefaultPurchaseUom(b).purchase_price - getDefaultPurchaseUom(a).purchase_price;
        case "stock_asc":
          return (stockMap[a.id] ?? 0) - (stockMap[b.id] ?? 0);
        case "stock_desc":
          return (stockMap[b.id] ?? 0) - (stockMap[a.id] ?? 0);
        default:
          return (a.name_ar || a.name).localeCompare(b.name_ar || b.name, lang);
      }
    });
    // `getDefaultPurchaseUom` is a module-level pure helper; its identity is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, search, selectedCategory, productSort, stockMap, lang]);

  function addToCart(p: Product) {
    if (!purchaseUomsReady) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل وحدات الشراء؛ حاول مجددًا بعد لحظة"
          : "Loading purchase units; try again shortly.",
      );
      return;
    }
    const searchCode = search.trim().toLowerCase();
    const scannedUnit = p.purchase_uoms?.find((uom) =>
      uom.barcodes.some((code) => code.toLowerCase() === searchCode),
    );
    const purchaseUom = scannedUnit ?? getDefaultPurchaseUom(p);
    const available = Number(stockMap[p.id] ?? 0);
    setCart((prev) => {
      const idx =
        p.tracking === "BATCH" || p.tracking === "SERIAL"
          ? -1
          : prev.findIndex(
              (l) => l.product_id === p.id && l.uom_id === (purchaseUom.unit_id || null),
            );
      if (idx >= 0) {
        const n = [...prev];
        const nextQty = n[idx].quantity + 1;
        n[idx] = { ...n[idx], quantity: nextQty };
        return n;
      }
      return [
        ...prev,
        {
          line_id: crypto.randomUUID(),
          product_id: p.id,
          name: productLabel(p),
          unit_cost: purchaseUom.purchase_price,
          tax_rate: Number(p.tax_rate ?? 0),
          quantity: 1,
          quantity_increment: purchaseUom.quantity_increment,
          uom_id: purchaseUom.unit_id || null,
          uom_factor: purchaseUom.factor_to_base,
          uom_label: purchaseUom.label,
          purchase_uoms: p.purchase_uoms ?? [],
          tracking: p.tracking ?? "NONE",
          batch_number: "",
          expiry_date: "",
        },
      ];
    });
    if (available === 0 && warehouseId) {
      toast.info(
        lang === "ar"
          ? "سيتم إضافة هذا المنتج كإضافة جديدة إلى المخزون في المستودع المحدد"
          : "This product will be added as a new stock entry in the selected warehouse.",
      );
    }
  }

  function getDefaultPurchaseUom(product: Product): PurchaseUomOption {
    return (
      product.purchase_uoms?.find((uom) => uom.is_default_purchase) ??
      product.purchase_uoms?.find((uom) => uom.unit_id === product.unit_id) ?? {
        unit_id: product.unit_id ?? "",
        factor_to_base: 1,
        purchase_price: Number(product.cost_price || 0),
        label: product.unit?.short_name || (lang === "ar" ? "وحدة الأساس" : "Base unit"),
        quantity_increment: 1,
        is_default_purchase: true,
        barcodes: product.barcode ? [product.barcode] : [],
      }
    );
  }

  function clearCart() {
    setCart([]);
    setPaid("");
    setDiscount("");
  }

  function update(lineId: string, patch: Partial<CartLine>) {
    setCart((c) => c.map((l) => (l.line_id === lineId ? { ...l, ...patch } : l)));
  }

  function changePurchaseUom(lineId: string, unitId: string) {
    const line = cart.find((entry) => entry.line_id === lineId);
    const unit = line?.purchase_uoms.find((option) => option.unit_id === unitId);
    if (!line || !unit) return;
    if ((line.uom_id || "") === (unit.unit_id || "")) return;
    // الكمية تعود إلى 1 من الوحدة الجديدة والتكلفة تصبح تكلفة الوحدة المختارة.
    update(lineId, {
      uom_id: unit.unit_id || null,
      uom_factor: safeFactor(unit.factor_to_base),
      uom_label: unit.label,
      quantity: defaultQuantityForUnit(unit.quantity_increment),
      quantity_increment: unit.quantity_increment,
      unit_cost: unit.purchase_price,
    });
  }

  const subtotal = cart.reduce((s, l) => s + l.unit_cost * l.quantity, 0);
  const taxTotal = cart.reduce((s, l) => s + l.unit_cost * l.quantity * (l.tax_rate / 100), 0);
  const discountN = Number(discount || 0);
  const total = Math.max(0, subtotal + taxTotal - discountN);
  const splitPaid = splitCashTenderTotal(
    splitPaymentLines.map((line) => ({
      method:
        splitPaymentMethods.find((candidate) => candidate.id === line.methodId)?.legacyValue ??
        line.methodId,
      amount: Number(line.amount) || 0,
    })),
  );
  const paidN = paymentMethod === "split" ? splitPaid : Number(paid || 0);
  // المورد النقدي لا يحمل رصيدًا: لا يظهر «آجل» معه، والفاتورة تُسدَّد بالكامل.
  const isCashSupplierSelected = Boolean(suppliers.find((s) => s.id === supplierId)?.is_system);
  const purchaseSplits = splitPaymentLines
    .map((line) => {
      const method = splitPaymentMethods.find((candidate) => candidate.id === line.methodId);
      return method
        ? {
            method: method.legacyValue,
            amount: Math.round((Number(line.amount) || 0) * 100) / 100,
            paymentMethodId: method.id,
            cashboxId: line.cashboxId ?? null,
            bankAccountId: line.bankAccountId ?? null,
            reference: line.reference?.trim() || null,
          }
        : null;
    })
    .filter((line): line is NonNullable<typeof line> => Boolean(line && line.amount > 0));

  async function submit() {
    if (loading) return;
    if (!warehouseId || !supplierId) return toast.error(t("purchases.select_ws"));
    if (cart.length === 0) return toast.error(t("purchases.add_items"));
    if (isCashSupplierSelected && Math.round((total - (Number(paidN) || 0)) * 100) / 100 > 0) {
      return toast.error(
        lang === "ar"
          ? "لا يمكن الشراء بالآجل من المورد النقدي؛ سدّد كامل قيمة الفاتورة أو اختر موردًا مسجّلًا"
          : "Cash supplier purchases cannot be on credit; pay in full or pick a registered supplier",
      );
    }

    const invalidLine = cart.find(
      (line) =>
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0 ||
        Math.abs(
          line.quantity / (line.quantity_increment || 1) -
            Math.round(line.quantity / (line.quantity_increment || 1)),
        ) > 1e-8 ||
        !Number.isFinite(line.unit_cost) ||
        line.unit_cost < 0 ||
        !Number.isFinite(line.tax_rate) ||
        line.tax_rate < 0,
    );
    if (invalidLine) {
      return toast.error(
        lang === "ar"
          ? "يجب أن تكون الكمية والسعر والضريبة أرقامًا صحيحة وموجبة"
          : "Quantity, cost, and tax must be valid positive numbers.",
      );
    }
    const missingBatch = cart.find(
      (line) => line.tracking === "BATCH" && !line.batch_number.trim(),
    );
    if (missingBatch) {
      return toast.error(
        lang === "ar"
          ? `أدخل رقم الدفعة للصنف: ${missingBatch.name}`
          : `Enter a batch number for: ${missingBatch.name}`,
      );
    }
    if (paymentMethod === "split") {
      if (
        purchaseSplits.length < 2 ||
        splitPaymentLines.some((line) => {
          const method = splitPaymentMethods.find((candidate) => candidate.id === line.methodId);
          return (
            !method ||
            !Number.isFinite(Number(line.amount)) ||
            Number(line.amount) <= 0 ||
            (method.requiresReference && !line.reference?.trim())
          );
        })
      ) {
        return toast.error(
          lang === "ar"
            ? "أدخل طريقتين على الأقل ومبلغًا صحيحًا ومرجع الطرق التي تتطلبه"
            : "Add at least two tenders with valid amounts and required references",
        );
      }
      if (paidN > total) {
        return toast.error(
          lang === "ar" ? "مجموع الدفع يتجاوز الإجمالي" : "Tender total exceeds the invoice total",
        );
      }
    }

    setLoading(true);
    try {
      // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (create_purchase سابقًا).
      const res = await createPurchaseFn({
        data: {
          warehouseId,
          supplierId,
          // B5: تاريخ الفاتورة كما اختاره المستخدم — يُكتب في created_at.
          invoiceDate,
          paymentMethod: paymentMethod === "split" ? "split" : toLegacyPaymentValue(paymentMethod),
          cashboxId: paymentMethod === "split" ? null : paymentSelection.cashboxId || null,
          bankAccountId: paymentMethod === "split" ? null : paymentSelection.bankAccountId || null,
          paymentMethodId:
            paymentMethod === "split" ? null : paymentSelection.paymentMethodId || null,
          paid: paymentMethod === "credit" ? 0 : paymentMethod === "split" ? paidN : paidN || total,
          paymentSplits: paymentMethod === "split" ? purchaseSplits : [],
          discount: discountN,
          note: (note || null) as never,
          items: cart.map((l) => ({
            productId: l.product_id,
            quantity: Number(l.quantity),
            unitCost: Number(l.unit_cost),
            taxRate: Number(l.tax_rate),
            batchNumber: l.batch_number.trim() || null,
            expiryDate: l.expiry_date || null,
            uomId: l.uom_id || null,
          })),
        },
      });
      const invId: string | null = res.invoiceId ?? null;

      toast.success(t("purchases.recorded"));
      onDone();
    } catch (e: any) {
      // P1-4: ترجمة موحدة لأخطاء RPC قبل العرض — بلغة المستخدم الحالية
      // (كانت مُشفرة "ar" مما كان يعرض العربية للمستخدم الإنجليزي والعكس).
      toast.error(
        translateRpcError(
          e,
          lang === "ar" ? "ar" : "en",
          lang === "ar"
            ? "تعذر حفظ فاتورة الشراء. لم تُحفظ أي كمية أو يتغير أي رصيد."
            : "Could not save the purchase invoice. No quantity was saved and no balance changed.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  const pmKey = (m: string) => paymentMethodLabel(m, lang === "ar" ? "ar" : "en");

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 backdrop-blur-sm p-4">
      <div className="panel-elevated flex max-h-[90vh] w-full max-w-4xl flex-col p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">{t("purchases.new_po")}</h3>
          <button onClick={onClose} className="rounded p-1 hover:bg-surface-2">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {t("common.supplier")} *
            </label>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {t("common.warehouse")} *
            </label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {lang === "ar" ? w.name_ar || w.name : w.name || w.name_ar || ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/80 px-3 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <span className="inline-flex rounded-full bg-primary/10 px-2 py-1 font-medium text-primary">
              {cart.length} {t("purchases.items")}
            </span>
            <span>{money(total)}</span>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="rounded-md border border-border px-2 py-1 text-[10px] font-medium hover:bg-surface-2"
            >
              {lang === "ar" ? "مسح السلة" : "Clear cart"}
            </button>
          )}
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-hidden md:grid-cols-2">
          <div className="flex min-h-0 flex-col overflow-hidden">
            <TableToolbar
              className="mb-2"
              lang={lang}
              search={{
                value: search,
                onValueChange: setSearch,
                placeholder: t("purchases.search_products"),
                resultCount: filtered.length,
              }}
              filters={{
                definitions: [
                  {
                    key: "category",
                    label: lang === "ar" ? "التصنيف" : "Category",
                    type: "select",
                    options: productCategories.map((category) => ({
                      value: category.id,
                      label:
                        lang === "ar"
                          ? category.name_ar || category.name
                          : category.name || category.name_ar || "",
                    })),
                  },
                ],
                values: { category: selectedCategory },
                onValueChange: (values) =>
                  setSelectedCategory(typeof values.category === "string" ? values.category : ""),
              }}
              sort={{
                value: productSort,
                onValueChange: setProductSort,
                options: [
                  { value: "name_asc", label: lang === "ar" ? "الاسم: أ إلى ي" : "Name: A to Z" },
                  { value: "name_desc", label: lang === "ar" ? "الاسم: ي إلى أ" : "Name: Z to A" },
                  {
                    value: "cost_asc",
                    label: lang === "ar" ? "التكلفة: الأقل أولاً" : "Cost: low to high",
                  },
                  {
                    value: "cost_desc",
                    label: lang === "ar" ? "التكلفة: الأعلى أولاً" : "Cost: high to low",
                  },
                  {
                    value: "stock_asc",
                    label: lang === "ar" ? "المخزون: الأقل أولاً" : "Stock: low to high",
                  },
                  {
                    value: "stock_desc",
                    label: lang === "ar" ? "المخزون: الأعلى أولاً" : "Stock: high to low",
                  },
                ],
              }}
              viewToggle={<RecordsViewToggle value={productView} onChange={setProductView} />}
            >
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("")}
                  className={`h-7 shrink-0 rounded-lg px-2.5 text-xs font-medium ${selectedCategory === "" ? "bg-primary text-primary-foreground" : "border border-border/80 bg-surface text-muted-foreground hover:border-primary/40"}`}
                >
                  {lang === "ar" ? "الكل" : "All"} ({products.length})
                </button>
                {productCategories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() =>
                      setSelectedCategory((current) => (current === category.id ? "" : category.id))
                    }
                    className={`h-7 shrink-0 rounded-lg px-2.5 text-xs font-medium ${selectedCategory === category.id ? "bg-primary text-primary-foreground" : "border border-border/80 bg-surface text-muted-foreground hover:border-primary/40"}`}
                  >
                    {lang === "ar"
                      ? category.name_ar || category.name
                      : category.name || category.name_ar}
                  </button>
                ))}
              </div>
            </TableToolbar>
            {!search && lowStockSuggestions.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {lowStockSuggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addToCart(p)}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                  >
                    {productLabel(p)}
                    <span className="font-mono">({Number(stockMap[p.id] ?? 0)})</span>
                  </button>
                ))}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {filtered.length === 0 ? (
                <div className="grid place-items-center py-10 text-sm text-muted-foreground">
                  {lang === "ar" ? "لا توجد أصناف مطابقة" : "No matching products"}
                </div>
              ) : productView === "cards" ? (
                <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
                  {filtered.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addToCart(p)}
                      className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3 text-start transition hover:border-primary/40 hover:bg-surface-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">
                          {productLabel(p)}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {p.category?.name_ar || p.category?.name || p.sku || "—"}
                        </span>
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="block text-sm font-semibold text-primary">
                          {money(getDefaultPurchaseUom(p).purchase_price)} /{" "}
                          {getDefaultPurchaseUom(p).label}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          {lang === "ar"
                            ? `المخزون: ${Number(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`
                            : `Stock: ${Number(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : productView === "table" ? (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-start text-xs">
                    <thead className="sticky top-0 bg-surface-2 text-muted-foreground">
                      <tr>
                        <th className="p-2 text-start">{lang === "ar" ? "الصنف" : "Product"}</th>
                        <th className="p-2 text-start">{lang === "ar" ? "الرمز" : "Code"}</th>
                        <th className="p-2 text-end">{lang === "ar" ? "التكلفة" : "Cost"}</th>
                        <th className="p-2 text-end">{lang === "ar" ? "المخزون" : "Stock"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {filtered.map((p) => (
                        <tr
                          key={p.id}
                          onClick={() => addToCart(p)}
                          className="cursor-pointer hover:bg-primary/5"
                        >
                          <td className="p-2 font-medium">{productLabel(p)}</td>
                          <td className="p-2 font-mono text-muted-foreground">
                            {p.sku || p.barcode || "—"}
                          </td>
                          <td className="p-2 text-end">
                            {money(getDefaultPurchaseUom(p).purchase_price)} /{" "}
                            {getDefaultPurchaseUom(p).label}
                          </td>
                          <td className="p-2 text-end">
                            {Number(stockMap[p.id] ?? 0) /
                              Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filtered.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addToCart(p)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-start transition hover:border-primary/40 hover:bg-surface-2"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{productLabel(p)}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {p.category?.name_ar || p.category?.name || p.sku || "—"}
                          {p.barcode ? ` · ${p.barcode}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="block text-xs font-semibold text-primary">
                          {money(getDefaultPurchaseUom(p).purchase_price)} /{" "}
                          {getDefaultPurchaseUom(p).label}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          {lang === "ar"
                            ? `المخزون: ${Number(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`
                            : `Stock: ${Number(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col overflow-hidden">
            <div className="mb-2 text-xs font-medium text-muted-foreground">
              {t("purchases.items")} ({cart.length})
            </div>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {cart.length === 0 ? (
                <div className="grid place-items-center py-10 text-sm text-muted-foreground">
                  {t("purchases.click_to_add")}
                </div>
              ) : (
                cart.map((l) => (
                  <div key={l.line_id} className="rounded border border-border bg-surface p-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="truncate text-sm font-medium">{l.name}</div>
                      <button
                        onClick={() => setCart((c) => c.filter((x) => x.line_id !== l.line_id))}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {l.purchase_uoms.length > 1 && (
                      <label className="mt-2 block space-y-1 text-[10px] text-muted-foreground">
                        <span>{lang === "ar" ? "وحدة الشراء" : "Purchase unit"}</span>
                        <select
                          value={l.uom_id ?? ""}
                          onChange={(event) => changePurchaseUom(l.line_id, event.target.value)}
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          {l.purchase_uoms.map((uom) => (
                            <option key={uom.unit_id} value={uom.unit_id}>
                              {uom.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <div className="mt-2 grid grid-cols-3 gap-1">
                      <NumberInput
                        label={t("common.qty")}
                        value={l.quantity}
                        onChange={(v) => update(l.line_id, { quantity: v })}
                        step={l.quantity_increment}
                      />
                      <NumberInput
                        label={t("common.cost")}
                        value={l.unit_cost}
                        onChange={(v) => update(l.line_id, { unit_cost: v })}
                        step={0.0001}
                      />
                      <NumberInput
                        label={t("purchases.tax_pct")}
                        value={l.tax_rate}
                        onChange={(v) => update(l.line_id, { tax_rate: v })}
                        step={0.01}
                      />
                    </div>
                    {l.tracking === "BATCH" && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[11px] text-muted-foreground">
                          <span>{lang === "ar" ? "رقم الدفعة *" : "Batch number *"}</span>
                          <input
                            required
                            dir="ltr"
                            value={l.batch_number}
                            onChange={(event) =>
                              update(l.line_id, { batch_number: event.target.value })
                            }
                            className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm text-foreground"
                          />
                        </label>
                        <label className="space-y-1 text-[11px] text-muted-foreground">
                          <span>{lang === "ar" ? "تاريخ الانتهاء" : "Expiry date"}</span>
                          <input
                            type="date"
                            value={l.expiry_date}
                            onChange={(event) =>
                              update(l.line_id, { expiry_date: event.target.value })
                            }
                            className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm text-foreground"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
          <div className="space-y-2">
            {/*
              طريقة دفع المشتريات — المكوّن الموحّد.

              These four hard-coded buttons were a fourth, independent copy of
              the payment-method list. The picker now offers whatever the
              business enabled for purchases, and آجل appears only because the
              catalogue allows it here.
            */}
            <DynamicPaymentSelector
              context="purchases"
              value={paymentMethod}
              onChange={(method) => {
                setPaymentMethod(method);
                if (method !== "split") {
                  setSplitPaymentLines([]);
                  setSplitEditorOpen(false);
                }
                const definition = getPaymentMethodDefinition(method);
                if (definition?.isCreditTerm) setPaid("0");
              }}
              settlement={paymentSelection}
              onSettlementChange={setPaymentSelection}
              includeCredit={!isCashSupplierSelected}
              onChooseSplit={chooseSplitPayment}
              isSplitMode={paymentMethod === "split"}
              splitSummary={
                paymentMethod === "split"
                  ? `${splitPaymentLines.length} ${lang === "ar" ? "طرق" : "methods"}`
                  : undefined
              }
            />
            {paymentMethod !== "split" && (
              <button
                type="button"
                onClick={chooseSplitPayment}
                disabled={splitPaymentMethods.length < 2}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-primary/30 bg-primary/[0.04] px-3 text-xs font-semibold text-primary transition hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Layers className="size-4" />
                {lang === "ar" ? "الدفع بأكثر من طريقة (مجزأ)" : "Split payment"}
              </button>
            )}
            {paymentMethod === "split" ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-2 text-xs font-semibold text-primary">
                <span>
                  {lang === "ar" ? "المدفوع المجزأ" : "Split paid"}: {money(splitPaid)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    splitPreviousMethodRef.current = paymentMethod;
                    splitConfirmedRef.current = false;
                    setSplitEditorOpen(true);
                  }}
                  className="underline underline-offset-2"
                >
                  {lang === "ar" ? "تعديل التوزيع" : "Edit split"}
                </button>
              </div>
            ) : !(getPaymentMethodDefinition(paymentMethod)?.isCreditTerm ?? false) ? (
              <AmountInput
                min={0}
                value={toNumberOrNull(paid)}
                onValueChange={(v) => setPaid(v == null ? "" : String(v))}
                placeholder={t(
                  "purchases.paid_default",
                  formatAmountNumber(total, { grouping: false }),
                )}
                aria-label={t("common.paid")}
              />
            ) : null}
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("purchases.note_optional")}
              className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm"
            />
            {/* B5: تاريخ الفاتورة — يُكتب في created_at لتحسب الدفاتر والتقارير occurred_at منه. */}
            <PosDatePicker
              value={invoiceDate}
              onChange={setInvoiceDate}
              lang={lang}
              label={t("common.date")}
              fiscalGuard
            />
          </div>
          <div className="space-y-1.5">
            <Row label={t("common.subtotal")} value={money(subtotal)} />
            <Row label={t("common.tax")} value={money(taxTotal)} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("common.discount")}</span>
              <AmountInput
                min={0}
                value={toNumberOrNull(discount)}
                onValueChange={(v) => setDiscount(v == null ? "" : String(v))}
                placeholder="0"
                aria-label={t("common.discount")}
                hideClear
                wordsClassName="text-[10px] leading-3"
                containerClassName="w-24 shrink-0 [&_input]:h-7 [&_input]:rounded [&_input]:text-xs"
              />
            </div>
            <Row label={t("common.total")} value={money(total)} bold />
            <button
              onClick={submit}
              disabled={loading || cart.length === 0}
              className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("purchases.save")}
            </button>
          </div>
        </div>

        <PaymentSplitCatalogDialog
          open={splitEditorOpen}
          onOpenChange={(open) => {
            setSplitEditorOpen(open);
            if (open) {
              splitConfirmedRef.current = false;
            } else {
              if (!splitConfirmedRef.current && splitPaymentLines.length === 0) {
                setPaymentMethod(splitPreviousMethodRef.current);
              }
              splitConfirmedRef.current = false;
            }
          }}
          total={total}
          context="purchases"
          initialLines={splitPaymentLines}
          accountOptions={{
            cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
            banks: companyBanks.map((account) => ({ id: account.id, label: account.name_ar })),
            wallets: companyWallets.map((account) => ({ id: account.id, label: account.name_ar })),
          }}
          defaultCashboxId={defaultCashbox?.id}
          defaultBankAccountId={defaultBank?.id}
          defaultWalletAccountId={defaultWallet?.id}
          disabled={loading}
          onConfirm={(tenders: PaymentSplitTender[]) => {
            splitConfirmedRef.current = true;
            setSplitPaymentLines(
              tenders.map((tender, index) => ({
                key: `${tender.payment_method_id}-${index}`,
                methodId: tender.payment_method_id,
                amount: String(tender.amount),
                reference: tender.reference,
                cashboxId: tender.cashboxId,
                bankAccountId: tender.bankAccountId,
                autoAmount: tender.autoAmount,
              })),
            );
            setPaymentMethod("split");
            setPaid(String(splitCashTenderTotal(tenders)));
          }}
        />
      </div>
    </div>
  );
}

function NumberInput({
  label,
  value,
  onChange,
  step = 1,
  decimals,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  decimals?: number;
}) {
  const precision = decimals ?? Math.min(8, (String(step).split(".")[1] ?? "").length);
  return (
    <div>
      <label className="block text-[10px] uppercase text-muted-foreground">{label}</label>
      <QuantityInput
        decimals={precision}
        min={0}
        value={value}
        onValueChange={(v) => onChange(v ?? 0)}
        aria-label={label}
        className="h-7 text-xs"
        groupThousands={step >= 1}
      />
    </div>
  );
}
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="capitalize">{value}</p>
    </div>
  );
}
function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div
      className={`flex items-center justify-between ${bold ? "text-base font-semibold" : "text-muted-foreground"}`}
    >
      <span>{label}</span>
      <span className={bold ? "text-foreground" : ""}>{value}</span>
    </div>
  );
}

/**
 * حالة النموذج تحتفظ بالمبالغ كسلاسل، بينما المكونان الموحّدان يعملان بقيمة
 * `number | null`. النص الفارغ أو غير الرقمي يصبح null بدل NaN.
 */
function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}
