import { ModuleGuard, useModules } from "@/lib/modules";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Plus,
  Trash2,
  ScanBarcode,
  Loader2,
  X,
  Filter,
  ChevronDown,
  UserPlus,
  Warehouse as WarehouseIcon,
  ShoppingBag,
  Sparkles,
  AlertCircle,
  RotateCcw,
  CheckCircle2,
  Layers,
  Smartphone,
  CreditCard,
  Banknote,
  Clock,
  FileText,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { executeSale } from "@/lib/api/sales-bridge";
import { useI18n } from "@/lib/i18n";
import { money, resolveCurrencySymbol } from "@/lib/format";
import type { PrintPaymentLine } from "@/lib/templates/types";
import { todayKey } from "@/lib/time/business-date";
import { decomposeStock, formatDecomposed } from "@/lib/stock-decompose";
import { usePosRealtime } from "@/domains/pos/realtime/pos-realtime";
import { type PageGuideConfig, PageGuideButton } from "@/components/page-guide";
import {
  ShoppingCart,
  Zap,
  ShieldCheck,
  Barcode,
  Scale,
  ArrowRightLeft,
  DollarSign,
  PackageX,
  Percent,
  StickyNote,
  Wallet,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import {
  availableInUnit,
  defaultQuantityForUnit,
  fitsAvailableStock,
  lineBaseQuantity,
  safeFactor,
} from "@/lib/units/unit-switch";
import { BarcodeScanner, type ScanOutcome } from "@/components/barcode-scanner";
import { InlineBarcodeScanner } from "@/components/barcode/inline-barcode-scanner";
import { normalizeScannedCode, resolveBarcode } from "@/lib/barcode/symbology";
import { playScanFeedback } from "@/lib/barcode/scan-feedback";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { useCatalogModules } from "@/lib/catalog-modules";
import { useMillingMode } from "@/lib/milling-mode";
import { useMediaQuery } from "@/hooks/use-media-query";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { formatUnitLabel } from "@/lib/unit-label";
import { CartLine as CartLineRow } from "@/components/commerce/cart-line";
import { useNegativeSalesSetting } from "@/hooks/use-negative-sales-setting";
import { useCurrencies } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { MobileProductPicker } from "@/components/commerce/mobile-product-picker";
import { RecordsSortPanel, RecordsFilterPanel } from "@/components/ui/records-panels";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import type { FilterDefinition, FilterValues } from "@/components/ui/table-toolbar";
import type { DataTableSort } from "@/components/ui/data-table";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import type { InvoiceDoc } from "@/lib/pdf";
import { getUnifiedPrintSettings, printUnifiedDocument, type PrintRequest } from "@/lib/printing";
import { OperationSuccessModal } from "@/components/communication";
import { PosBatchSelectorModal } from "@/components/batches/pos-batch-selector-modal";
import { useBatchSettings } from "@/hooks/use-batch-settings";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { PosSessionChip } from "@/components/cashier/pos-session-chip";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import type { CustomerContext, InvoiceContext, PaymentContext } from "@/lib/communication";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { usePaymentPanel } from "@/components/payments/payment-panel";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { resolvePaidAmount } from "@/lib/payments/payment-rules";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { CurrencySelect } from "@/components/currency/currency-select";
import {
  paymentMethodLabel,
  paymentUiText,
  type LegacyPaymentValue,
} from "@/lib/payments/payment-methods";
import { PaymentSplitCatalogDialog } from "@/components/ui/payment-method/payment-split-catalog-dialog";
import {
  CUSTOMER_CREDIT_SPLIT_METHOD,
  toPickerMethods,
  type SplitPaymentEditorLine,
} from "@/components/payments/split-payment-editor";
import { isSplitAllocationOnly, splitCashTenderTotal } from "@/lib/payments/split-tenders";
import {
  resolveTenderCurrency,
  tenderBaseAmount,
  tenderCurrencyBlockReason,
} from "@/lib/payments/tender-currency";
import {
  findVesselForCurrency,
  isVesselCurrencyMismatch,
  normalizeCurrencyCode,
  vesselCurrencyMismatchMessage,
  vesselCurrencyOf,
  type VesselLike,
} from "@/lib/payments/vessel-currency";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { AmountInput } from "@/components/commerce/amount-input";
import {
  PosLabeledField,
  POS_FIELD_CLASS,
  POS_FIELD_EMPHASIS_CLASS,
} from "@/components/commerce/pos-labeled-field";
import { PartyPicker } from "@/components/commerce/party-picker";
import {
  documentPartyName,
  normalizeWalkInName,
  walkInNamesQueryKey,
} from "@/lib/parties/walk-in-names";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { FiscalLockHint } from "@/components/fiscal/fiscal-lock-hint";
import { useQueryClient } from "@tanstack/react-query";
import { DueReminderControl } from "@/components/payment-reminders/due-reminder-control";
import { persistDueReminderAfterSave } from "@/lib/payment-reminders/persist";
import type { DueReminderDraft } from "@/lib/payment-reminders/schedule";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
export const Route = createFileRoute("/_app/pos")({
  head: () => ({ meta: [{ title: "نقطة البيع — فورتيكس ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { customerId?: string } => ({
    customerId:
      typeof search.customerId === "string" && search.customerId ? search.customerId : undefined,
  }),
  component: () => (
    <ModuleGuard moduleId="pos">
      <POSPage />
    </ModuleGuard>
  ),
});

interface Product {
  id: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  name_ar: string | null;
  sale_price: number;
  tax_rate: number;
  image_url: string | null;
  category_id?: string | null;
  brand_id?: string | null;
  unit_id?: string | null;
  sale_uoms?: SaleUom[];
  origin_id?: string | null;
  quality_grade_id?: string | null;
  is_service?: boolean | null;
  item_nature?: string | null;
  item_class?: string | null;
  inventory_policy?: string | null;
  tracking?: string | null;
  batch_dispatch_strategy?: "FEFO" | "FIFO" | "MANUAL" | null;
  unit?: { short_name: string; name_ar: string | null; name: string } | null;
  category?: { name: string; name_ar: string | null } | null;
  brand?: { name: string; name_ar: string | null } | null;
  origin?: { name: string; name_ar: string | null; code?: string } | null;
  quality?: { name: string; name_ar: string | null; code?: string } | null;
}
interface SaleUom {
  unit_id: string;
  factor_to_base: number;
  sale_price: number;
  label: string;
  quantity_increment: number;
  is_default_sale: boolean;
}
interface CartLine {
  line_id: string;
  product_id: string;
  name: string;
  unit_price: number;
  base_price?: number;
  tax_rate: number;
  quantity: number;
  quantity_increment?: number;
  is_service?: boolean;
  item_nature?: string;
  inventory_policy?: string;
  batch_id?: string | null;
  batch_number?: string | null;
  expiry_date?: string | null;
  uom_id?: string | null;
  uom_factor?: number;
  uom_label?: string;
  sale_uoms?: SaleUom[];
}
interface Warehouse {
  id: string;
  name: string;
  name_ar: string | null;
  is_default?: boolean | null;
}
interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number;
  credit_limit?: number;
  is_system?: boolean | null;
}
interface MetaOption {
  id: string;
  name: string;
  name_ar: string | null;
  short_name?: string;
  code?: string;
  make_id?: string;
}
interface Compatibility {
  product_id: string;
  vehicle_model_id: string;
}

const posGuideConfig: PageGuideConfig = {
  title: "دليل نقطة البيع والكاشير المتقدم (POS)",
  subtitle:
    "شرح شامل لدورة البيع السريع، الأثر المخزني والمالي، معالجة الدفع، واختصارات لوحة المفاتيح.",
  badge: "كاشير ونقاط البيع السريعة",
  icon: <ShoppingCart className="h-5 w-5 text-sky-500" />,
  summaryText:
    "صُممت نقطة البيع لتقديم تجربة كاشير فائقة السرعة مع تحديث فوري للمخزون والحسابات المالية لحظة بلحظة وبدون الحاجة لإعادة تحميل الصفحة.",
  overviewCards: [
    {
      title: "مسح باركود فوري وبحث مرن",
      description:
        "دعم كامل لقوارئ الباركود السلكية واللاسلكية وكاميرا الجوال مع البحث الذكي بالاسم أو الكود (اختصار F2).",
      icon: <Barcode className="h-4 w-4" />,
    },
    {
      title: "تعدد وتنوع طرق السداد",
      description:
        "سداد نقدي، عبر نقاط البيع (شبكة/مدى/فيزا)، تحويلات بنكية، أو مبيعات آجلة مع التحقق من سقف العميل.",
      icon: <CreditCard className="h-4 w-4" />,
    },
    {
      title: "الخصم الفوري والتحكم المالي",
      description: "يتم خصم الكميات من المستودع المحدد عند اعتماد عملية البيع.",
      icon: <Scale className="h-4 w-4" />,
    },
    {
      title: "حفظ وطباعة فوري",
      description: "إتمام الفاتورة وطباعة الإيصال الحراري من شاشة الكاشير.",
      icon: <Zap className="h-4 w-4" />,
    },
  ],
  matrixTitle: "مصفوفة الأثر المالي والمخزني لعمليات الكاشير",
  matrixDescription: "تأثير طرق الدفع وحركة نقطة البيع على الحسابات والمخزون.",
  impactMatrix: {
    columns: [
      { key: "paymentType", label: "طريقة العملية", className: "w-[20%]" },
      { key: "inventoryImpact", label: "التأثير المخزني", className: "w-[25%]" },
      { key: "accountingImpact", label: "الأثر المالي", className: "w-[30%]" },
      { key: "controls", label: "الضوابط", className: "w-[25%]" },
    ],
    rows: [
      {
        badge: { label: "نقدي", variant: "emerald" },
        fields: {
          paymentType: "بيع نقدي",
          inventoryImpact: "خصم الكمية",
          accountingImpact: "إثبات التحصيل",
          controls: "مطابقة المقبوض",
        },
      },
      {
        badge: { label: "إلكتروني", variant: "blue" },
        fields: {
          paymentType: "شبكة/بطاقة",
          inventoryImpact: "خصم الكمية",
          accountingImpact: "إثبات تحصيل البنك",
          controls: "مطابقة إشعار الدفع",
        },
      },
      {
        badge: { label: "آجل", variant: "purple" },
        fields: {
          paymentType: "ذمم العميل",
          inventoryImpact: "خصم الكمية",
          accountingImpact: "إثبات الدين",
          controls: "التحقق من الحد الائتماني",
        },
      },
      {
        badge: { label: "تحويل", variant: "amber" },
        fields: {
          paymentType: paymentMethodLabel("bank_transfer", "ar"),
          inventoryImpact: "خصم الكمية",
          accountingImpact: "إثبات التحصيل البنكي",
          controls: "حفظ مرجع الحوالة",
        },
      },
    ],
  },
  stepsTitle: "خطوات البيع",
  steps: [
    {
      number: "1",
      title: "إضافة الأصناف",
      description: "ابحث باسم الصنف أو امسح باركوده لإضافته.",
    },
    { number: "2", title: "مراجعة السلة", description: "راجع الكمية والسعر والخصم." },
    {
      number: "3",
      title: "تحديد العميل والدفع",
      description: "اختر العميل وطريقة الدفع المناسبة.",
    },
    { number: "4", title: "اعتماد الفاتورة", description: "اعتمد البيع واطبع الإيصال عند الحاجة." },
  ],
  rulesTitle: "إرشادات السلامة والرقابة التشغيلية",
  rules: [
    {
      type: "danger",
      title: "توفر المخزون",
      description: "تحقق من الكميات المتاحة قبل اعتماد البيع.",
    },
    { type: "warning", title: "الأسعار والخصومات", description: "تخضع لتفويض المستخدم." },
    {
      type: "info",
      title: "حفظ الجلسة",
      description: "السلة محفوظة في ذاكرة الشاشة خلال الجلسة الحالية.",
    },
  ],
  footerTip: "فورتيكس ERP — نظام الكاشير ونقاط البيع السريعة المعتمد",
};

function POSPage() {
  const { isModuleEnabled } = useModules();
  const { t, lang } = useI18n();
  const { mode: millingMode } = useMillingMode();
  const { settings: batchSettings } = useBatchSettings();
  const { config: catalogConfig } = useCatalogModules();
  const { methods: posPaymentMethods } = usePaymentMethodsForContext("pos", {
    includeCredit: true,
  });
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [batchPendingProduct, setBatchPendingProduct] = useState<Product | null>(null);
  const [batchPendingUom, setBatchPendingUom] = useState<SaleUom | null>(null);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>([]);
  const [unitBarcodeMap, setUnitBarcodeMap] = useState<
    Record<string, { product_id: string; uom_id: string }>
  >({});
  const [saleUomsLoaded, setSaleUomsLoaded] = useState(false);
  /*
   * قائمة المنتجات تُجلب في مسار منفصل سريع وتُعرض لحظة وصولها — قبل اكتمال
   * بقية بيانات السياق (التصنيفات، الماركات، الموديلات…) التي تُثرى لاحقاً.
   * skeleton يظهر بدل الشاشة الفارغة أثناء الجلب.
   */
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogComplete, setCatalogComplete] = useState(false);
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [stockLoadedWarehouseId, setStockLoadedWarehouseId] = useState("");
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);

  // Comprehensive Catalog Meta Options
  const [categories, setCategories] = useState<MetaOption[]>([]);
  const [brands, setBrands] = useState<MetaOption[]>([]);
  const [units, setUnits] = useState<MetaOption[]>([]);
  const [origins, setOrigins] = useState<MetaOption[]>([]);
  const [qualities, setQualities] = useState<MetaOption[]>([]);
  const [makes, setMakes] = useState<MetaOption[]>([]);
  const [models, setModels] = useState<MetaOption[]>([]);
  const [compatibilities, setCompatibilities] = useState<Compatibility[]>([]);

  const [warehouseId, setWarehouseId] = useState<string>("");
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const { customerId: preselectedCustomerId } = Route.useSearch();
  const [customerId, setCustomerId] = useState<string>(preselectedCustomerId ?? "");
  /** اسم عابر مكتوب على فاتورة العميل النقدي (بدون حساب). */
  const [walkInName, setWalkInName] = useState("");
  const [search, setSearch] = useState("");
  const [catalogSort, setCatalogSort] = useState("name_asc");
  const [catalogTableSort, setCatalogTableSort] = useState<DataTableSort>({
    key: "name",
    direction: "asc",
  });
  const [catalogVisibleLimit, setCatalogVisibleLimit] = useState(60);
  const catalogScrollSentinelRef = useRef<HTMLDivElement | null>(null);
  const catalogScrollRootRef = useRef<HTMLDivElement | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  /* Unified records vocabulary: cards (was "grid"), list (was "compact"), table. */
  const [viewMode, setViewMode] = usePersistedViewMode("pos-catalog", "cards");
  // الاسم العابر صالح فقط مع العميل النقدي.
  const activeWalkInName = useMemo(() => {
    const party = customers.find((c) => c.id === customerId);
    return party?.is_system ? normalizeWalkInName(walkInName) : "";
  }, [customers, customerId, walkInName]);
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customers, customerId],
  );

  // Filter States
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedBrand, setSelectedBrand] = useState("");
  const [selectedUnit, setSelectedUnit] = useState("");
  const [selectedOrigin, setSelectedOrigin] = useState("");
  const [selectedQuality, setSelectedQuality] = useState("");
  const [selectedMake, setSelectedMake] = useState("");
  const [selectedModel, setSelectedModel] = useState("");

  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paid, setPaid] = useState<string>("");
  const [discount, setDiscount] = useState<string>("");
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [note, setNote] = useState("");
  const [showAdditionalFields, setShowAdditionalFields] = useState(Boolean(note || discount));
  /** Transfer reference — appended to the note on submit; no DB column needed. */
  const [transferRef, setTransferRef] = useState("");
  /** تذكير موعد سداد المتبقي — يُحفظ بعد صدور الفاتورة فقط. */
  const [dueReminder, setDueReminder] = useState<DueReminderDraft | null>(null);
  const reminderQueryClient = useQueryClient();
  const [saleDate, setSaleDate] = useState(todayKey);
  const [currencyCode, setCurrencyCode] = useState("");

  // Mobile workspace: catalogue is never mounted behind the cart on phones.
  const isDesktop = useMediaQuery("(min-width: 800px)");
  // Keyboard-only operation: the checkout column is one navigation scope, so
  // arrows/Enter walk method → reference → paid → discount → note → pay without
  // ever touching the pointer. The product catalogue is deliberately outside it.
  const posFormScopeRef = useFormNavigationScope<HTMLDivElement>();
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const isTouchDevice = useMediaQuery("(pointer: coarse)");
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);

  // Quotation preview (read-only, never persists).
  const [quoteRequest, setQuoteRequest] = useState<PrintRequest | null>(null);

  const [postSaleRequest, setPostSaleRequest] = useState<PrintRequest | null>(null);
  const lastSalePrintRequestRef = useRef<PrintRequest | null>(null);

  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [splitPayments, setSplitPayments] = useState<SplitPaymentEditorLine[]>([]);
  const splitConfirmedRef = useRef(false);

  const [newCustomerOpen, setNewCustomerOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [lastInvoice, setLastInvoice] = useState<{ id: string; number: string } | null>(null);
  const [saleSuccess, setSaleSuccess] = useState<{
    id: string;
    number: string;
    total: number;
    paid: number;
    remaining: number;
    currency: string;
    customer: CustomerContext | null;
    invoice: InvoiceContext;
    payment: PaymentContext;
    paymentCurrency: { code: string; amount: number; rate: number } | null;
    paymentAccount: string | null;
    paymentReference: string | null;
    paymentSplits: Array<{ method: string; methodId: string; amount: number }> | null;
  } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  // Mobile: the camera takes the place of the payment panel (no pop-up form).
  const [inlineScanOpen, setInlineScanOpen] = useState(false);
  const [barcodeReaderEnabled, setBarcodeReaderEnabled] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("pos_barcode_reader_enabled") !== "false";
  });

  // Company settings for invoice generation
  const [companySettings, setCompanySettings] = useState<any>(null);
  const { data: allowNegativeSales = false } = useNegativeSalesSetting();
  const { activeCurrencies, baseCurrency } = useCurrencies();
  const effectiveCurrency = (currencyCode || baseCurrency || FALLBACK_BASE_CURRENCY)
    .trim()
    .toUpperCase();
  const isForeignCurrency =
    effectiveCurrency !== (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const fx = useEffectiveRate(
    effectiveCurrency,
    baseCurrency || FALLBACK_BASE_CURRENCY,
    saleDate,
    isForeignCurrency,
  );
  const fxRate = isForeignCurrency ? fx.rate : 1;
  const selectedCurrency = activeCurrencies.find((currency) => currency.code === effectiveCurrency);
  const displayMoney = (amount: number) => money(amount, baseCurrency);

  const productCompatMap = useMemo(() => {
    const modelLookup = new Map(models.map((m) => [m.id, m]));
    const makeLookup = new Map(makes.map((mk) => [mk.id, mk]));
    const map = new Map<string, { makeName: string; modelName: string }[]>();

    for (const c of compatibilities) {
      const m = modelLookup.get(c.vehicle_model_id);
      if (!m) continue;
      const mk = m.make_id ? makeLookup.get(m.make_id) : null;
      const makeName =
        lang === "ar" ? mk?.name_ar || mk?.name || "" : mk?.name || mk?.name_ar || "";
      const modelName = lang === "ar" ? m.name_ar || m.name : m.name || m.name_ar || "";
      const arr = map.get(c.product_id) || [];
      arr.push({ makeName, modelName });
      map.set(c.product_id, arr);
    }
    return map;
  }, [compatibilities, models, makes, lang]);

  const searchRef = useRef<HTMLInputElement>(null);
  const scanHandlerRef = useRef<(code: string) => void>(() => undefined);
  const lastScanRef = useRef<{ product: Product; price?: number; unit?: string } | null>(null);

  useEffect(() => {
    void loadAll();
    // Load company settings for invoice generation
    supabase
      .from("company_settings")
      .select("*")
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setCompanySettings(data);
      });
  }, [millingMode]);

  useEffect(() => {
    if (warehouseId) void loadStock(warehouseId);
  }, [warehouseId]);

  // يظهر منتقي المستودع فقط عند وجود أكثر من مستودع (سطح المكتب والجوال)،
  // فمع مستودع واحد لا يوجد ما يُختار ويُحجز المكان لبقية الأدوات.
  const showWarehousePicker = isModuleEnabled("multi_warehouse") && warehouses.length > 1;

  // Centralized Realtime sync via RealtimeManager (deduplicated channels, reconnect sync)
  usePosRealtime({
    warehouseId,
    onProductChange: () => {
      void loadAll();
    },
    onStockChange: (productId, qty) => {
      setStockMap((prev) => {
        if (qty <= 0) {
          const next = { ...prev };
          delete next[productId];
          return next;
        }
        return { ...prev, [productId]: qty };
      });
    },
    onCustomerChange: () => {
      void supabase
        .from("customers")
        .select(
          "id,name,phone,tax_number,commercial_reg,price_level,current_balance,opening_balance,payment_terms",
        )
        .then(({ data }) => {
          if (data) setCustomers(data as any);
        });
    },
    onSettingsChange: (settings) => {
      setCompanySettings(settings);
    },
  });

  async function loadAll() {
    setSaleUomsLoaded(false);
    setCatalogComplete(false);
    try {
      /*
       * مسار سريع للمنتجات: يُطلق فوراً لأول 500 صنف حتى يبدأ الكاشير مباشرة
       * دون انتظار بقية الفهرس، بينما يكتمل جلب كامل المنتجات في المسار الرئيسي أدناه.
       */
      const fastProductQuery = (supabase.from("products") as any)
        .select(
          "id,sku,barcode,name,name_ar,sale_price,tax_rate,image_url,category_id,brand_id,unit_id,origin_id,quality_grade_id,is_active,is_service,item_nature,item_class,inventory_policy,tracking,batch_dispatch_strategy,is_custody_item",
        )
        .eq("is_active", true)
        .eq("is_sellable", true)
        .eq("is_custody_item", false);
      void fastProductQuery
        .order("name")
        .order("id")
        .range(0, 499)
        .then(({ data }: { data: any[] | null }) => {
          // نتائج مؤقتة لإظهار واجهة سريعة، مع إبقاء البحث معلناً كجارٍ حتى اكتمال الفهرس.
          if (data?.length) {
            setProducts((prev) => (prev.length === 0 ? (data as Product[]) : prev));
            setCatalogLoading(false);
          }
        });

      // Begin loading the selected warehouse stock independently from the full
      // catalog/UOM enrichment. Waiting for the latter made every item briefly
      // look sold out on first entry to the POS.
      void supabase
        .from("warehouses")
        .select("id,name,name_ar,is_default")
        .eq("is_active", true)
        .order("name")
        .then(({ data, error }) => {
          if (error || !data?.length) return;
          setWarehouses(data as Warehouse[]);
          setWarehouseId((current) =>
            data.some((warehouse) => warehouse.id === current)
              ? current
              : ((data as Warehouse[]).find((w) => w.is_default) ?? data[0]).id,
          );
        });

      const [
        wsRes,
        csRes,
        psRes,
        catsRes,
        brsRes,
        unsRes,
        origsRes,
        qualsRes,
        vMakesRes,
        vModelsRes,
        compatsRes,
      ] = await Promise.allSettled([
        supabase
          .from("warehouses")
          .select("id,name,name_ar,is_default")
          .eq("is_active", true)
          .order("name"),
        // «عميل نقدي» المزروع (seeds/01_system/09_essential_partners) يظهر هنا
        // كأي عميل — النظام واحد، والبيع الفوري يُسجَّل عليه فعلاً بدل NULL.
        // (بند 5 في 05_خطة_التكامل_الشامل.md)
        supabase
          .from("customers")
          .select("id,name,phone,balance,credit_limit,is_system")
          .order("name"),
        (async () => {
          // تحميل كامل الفهرس على دفعات ثابتة، مع ترتيب ثابت لتجنب فقد الصفوف بين الصفحات.
          const allItems: any[] = [];
          const pageSize = 500;
          let from = 0;
          let selectCols =
            "id,sku,barcode,name,name_ar,sale_price,tax_rate,image_url,category_id,brand_id,unit_id,origin_id,quality_grade_id,is_active,is_service,item_nature,item_class,inventory_policy,tracking,is_custody_item";

          while (true) {
            const query = (supabase.from("products") as any)
              .select(selectCols)
              .eq("is_active", true)
              .eq("is_sellable", true)
              .eq("is_custody_item", false);
            const { data, error } = await query
              .order("name", { ascending: true })
              .order("id", { ascending: true })
              .range(from, from + pageSize - 1);

            if (error && from === 0 && selectCols.includes("origin_id")) {
              selectCols =
                "id,sku,barcode,name,name_ar,sale_price,tax_rate,image_url,category_id,brand_id,unit_id";
              continue;
            }
            if (error) return { data: null, error };
            allItems.push(...(data ?? []));
            if (!data || data.length < pageSize) break;
            from += pageSize;
          }
          return { data: allItems, error: null };
        })(),
        supabase.from("categories").select("id,name,name_ar").order("name"),
        supabase.from("brands").select("id,name,name_ar").order("name"),
        supabase.from("units").select("id,name,name_ar,short_name").order("name"),
        (supabase as any).from("countries_of_origin").select("id,name,name_ar,code").order("name"),
        (supabase as any)
          .from("quality_grades")
          .select("id,name,name_ar,code,sort_order")
          .order("sort_order"),
        (supabase as any).from("vehicle_makes").select("id,name,name_ar").order("name"),
        (supabase as any).from("vehicle_models").select("id,name,name_ar,make_id").order("name"),
        (supabase as any).from("product_compatibilities").select("product_id,vehicle_model_id"),
      ]);

      const ws = wsRes.status === "fulfilled" ? wsRes.value.data : null;
      const cs = csRes.status === "fulfilled" ? csRes.value.data : null;
      const ps = psRes.status === "fulfilled" && !psRes.value.error ? psRes.value.data : null;
      if (psRes.status === "rejected" || (psRes.status === "fulfilled" && psRes.value.error)) {
        console.error(
          "[pos] Failed to load the product catalog:",
          psRes.status === "rejected" ? psRes.reason : psRes.value.error,
        );
      }
      const cats = catsRes.status === "fulfilled" ? catsRes.value.data : null;
      const brs = brsRes.status === "fulfilled" ? brsRes.value.data : null;
      const uns = unsRes.status === "fulfilled" ? unsRes.value.data : null;
      const origs = origsRes.status === "fulfilled" ? origsRes.value.data : [];
      const quals = qualsRes.status === "fulfilled" ? qualsRes.value.data : [];
      const vMakes = vMakesRes.status === "fulfilled" ? vMakesRes.value.data : [];
      const vModels = vModelsRes.status === "fulfilled" ? vModelsRes.value.data : [];
      const compats = compatsRes.status === "fulfilled" ? compatsRes.value.data : [];

      const loadedWarehouses = ws ?? [];
      const loadedCustomers = cs ?? [];
      setWarehouses(loadedWarehouses);
      setCustomers(loadedCustomers);
      const cashCustomer = loadedCustomers.find((customer) => customer.is_system);
      if (cashCustomer) setCustomerId((current) => current || cashCustomer.id);

      // Build safe in-memory lookup maps to enrich products without brittle DB joins
      const catMap = new Map((cats ?? []).map((c: any) => [c.id, c]));
      const brandMap = new Map((brs ?? []).map((b: any) => [b.id, b]));
      const unitMap = new Map((uns ?? []).map((u: any) => [u.id, u]));
      const origMap = new Map((origs ?? []).map((o: any) => [o.id, o]));
      const qualMap = new Map((quals ?? []).map((q: any) => [q.id, q]));

      let rawProducts = (ps as any) ?? [];
      // Column-compatibility fallback, paginated as well to avoid restoring the old 1000-item cap.
      if (!rawProducts.length) {
        try {
          let from = 0;
          const pageSize = 500;
          const fallbackProducts: any[] = [];
          while (true) {
            const query = (supabase.from("products") as any)
              .select(
                "id,sku,barcode,name,name_ar,sale_price,tax_rate,image_url,category_id,brand_id,unit_id",
              )
              .eq("is_active", true)
              .eq("is_sellable", true)
              .eq("is_custody_item", false);
            const { data, error } = await query
              .order("name", { ascending: true })
              .order("id", { ascending: true })
              .range(from, from + pageSize - 1);
            if (error) throw error;
            fallbackProducts.push(...(data ?? []));
            if (!data || data.length < pageSize) break;
            from += pageSize;
          }
          rawProducts = fallbackProducts;
        } catch (error) {
          console.warn("[pos] Fallback product catalog query failed:", error);
        }
      }

      const saleUomsByProduct = new Map<string, SaleUom[]>();
      const baseSalePrices = new Map<string, number>();
      const chunked = <T,>(items: T[], size = 400): T[][] => {
        const chunks: T[][] = [];
        for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
        return chunks;
      };
      let unitSettingsReady = true;
      setUnitBarcodeMap({});
      if (rawProducts.length) {
        const productIds = rawProducts.map((product: any) => product.id);
        try {
          const idChunks = chunked(productIds, 400);
          const uomRows: any[] = [];
          const companyPriceRows: any[] = [];
          for (const ids of idChunks) {
            const [uomResult, companyPriceResult] = await Promise.all([
              (supabase as any)
                .from("product_uoms")
                .select(
                  "id, product_id, unit_id, factor_to_base, quantity_increment, is_default_sale, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)",
                )
                .in("product_id", ids)
                .eq("is_active", true)
                .eq("can_sell", true),
              (supabase as any)
                .from("company_items")
                .select("item_id, default_sale_price")
                .eq("company_id", 1)
                .eq("is_active", true)
                .in("item_id", ids),
            ]);
            if (uomResult.error) throw uomResult.error;
            if (companyPriceResult.error) throw companyPriceResult.error;
            uomRows.push(...(uomResult.data ?? []));
            companyPriceRows.push(...(companyPriceResult.data ?? []));
          }
          const uomResult = { data: uomRows, error: null };
          const companyPriceResult = { data: companyPriceRows, error: null };
          for (const priceRow of companyPriceResult.data ?? []) {
            if (priceRow.default_sale_price != null) {
              baseSalePrices.set(priceRow.item_id, Number(priceRow.default_sale_price));
            }
          }
          if (uomResult.data.length) {
            const uomIds = uomResult.data.map((row: any) => row.id);
            const priceRows: any[] = [];
            const barcodeRows: any[] = [];
            for (const ids of chunked(uomIds, 400)) {
              const [priceResult, barcodeResult] = await Promise.all([
                (supabase as any)
                  .from("product_uom_prices")
                  .select("product_uom_id, sale_price")
                  .in("product_uom_id", ids)
                  .eq("company_id", 1),
                (supabase as any)
                  .from("product_uom_barcodes")
                  .select("product_uom_id, barcode")
                  .in("product_uom_id", ids)
                  .eq("company_id", 1)
                  .eq("is_active", true),
              ]);
              if (priceResult.error) throw priceResult.error;
              if (barcodeResult.error) throw barcodeResult.error;
              priceRows.push(...(priceResult.data ?? []));
              barcodeRows.push(...(barcodeResult.data ?? []));
            }
            const priceByUom = new Map<string, number>();
            for (const priceRow of priceRows ?? []) {
              if (priceRow.sale_price != null)
                priceByUom.set(priceRow.product_uom_id, Number(priceRow.sale_price));
            }
            for (const row of uomResult.data as any[]) {
              const basePrice =
                baseSalePrices.get(row.product_id) ??
                Number(
                  rawProducts.find((product: any) => product.id === row.product_id)?.sale_price ??
                    0,
                );
              const unitPrice = priceByUom.get(row.id) ?? basePrice * Number(row.factor_to_base);
              const unit = row.unit ?? unitMap.get(row.unit_id);
              const label = unit
                ? formatUnitLabel(
                    lang === "ar" ? unit.name_ar || unit.name : unit.name || unit.name_ar,
                    unit.short_name,
                  )
                : "";
              const list = saleUomsByProduct.get(row.product_id) ?? [];
              list.push({
                unit_id: row.unit_id,
                factor_to_base: Number(row.factor_to_base),
                sale_price: unitPrice,
                label,
                quantity_increment: Number(row.quantity_increment ?? 1),
                is_default_sale: row.is_default_sale === true,
              });
              saleUomsByProduct.set(row.product_id, list);
            }
            const unitRowById = new Map<string, { product_id: string; uom_id: string }>();
            for (const barcodeRow of barcodeRows ?? []) {
              const uomRow = (uomResult.data as any[]).find(
                (row) => row.id === barcodeRow.product_uom_id,
              );
              if (uomRow)
                unitRowById.set(barcodeRow.barcode, {
                  product_id: uomRow.product_id,
                  uom_id: uomRow.unit_id,
                });
            }
            setUnitBarcodeMap(Object.fromEntries(unitRowById));
          }
        } catch (uomLoadError) {
          unitSettingsReady = false;
          console.warn("[pos] Item unit settings unavailable; using base units", uomLoadError);
        }
      }

      const enrichedProducts = rawProducts.map((p: any) => {
        const baseUnit = p.unit_id ? unitMap.get(p.unit_id) || null : null;
        const basePrice = baseSalePrices.get(p.id) ?? Number(p.sale_price ?? 0);
        const secondaryUoms = saleUomsByProduct.get(p.id) ?? [];
        const baseUomLabel = baseUnit
          ? formatUnitLabel(
              lang === "ar" ? baseUnit.name_ar || baseUnit.name : baseUnit.name || baseUnit.name_ar,
              baseUnit.short_name,
            )
          : lang === "ar"
            ? "وحدة الأساس"
            : "Base unit";

        const hasSecondaryDefault = secondaryUoms.some((u) => u.is_default_sale);
        const baseUom: SaleUom = {
          unit_id: p.unit_id || "",
          factor_to_base: 1,
          sale_price: basePrice,
          label: baseUomLabel,
          quantity_increment: 1,
          is_default_sale: !hasSecondaryDefault,
        };

        const allSaleUoms: SaleUom[] = [
          baseUom,
          ...secondaryUoms.filter((u) => u.unit_id && u.unit_id !== p.unit_id),
        ];

        return {
          ...p,
          sale_price: basePrice,
          sale_uoms: allSaleUoms,
          category: p.category_id ? catMap.get(p.category_id) || null : null,
          brand: p.brand_id ? brandMap.get(p.brand_id) || null : null,
          unit: baseUnit,
          origin: p.origin_id ? origMap.get(p.origin_id) || null : null,
          quality: p.quality_grade_id ? qualMap.get(p.quality_grade_id) || null : null,
        };
      });

      setProducts(enrichedProducts);
      setSaleUomsLoaded(unitSettingsReady);
      setCatalogComplete(true);
      setCatalogLoading(false);
      setCategories(cats ?? []);
      setBrands(brs ?? []);
      setUnits(uns ?? []);
      setOrigins(origs ?? []);
      setQualities(quals ?? []);
      setMakes(vMakes ?? []);
      setModels(vModels ?? []);
      setCompatibilities(compats ?? []);

      // Auto-select warehouse if not set or if current one not in list
      if (loadedWarehouses.length > 0) {
        setWarehouseId((current) =>
          loadedWarehouses.some((w) => w.id === current)
            ? current
            : ((loadedWarehouses as Warehouse[]).find((w) => w.is_default) ?? loadedWarehouses[0])
                .id,
        );
      }
    } catch (err: any) {
      setCatalogLoading(false);
      console.error("Error loading POS meta:", err);
    }
  }

  async function loadStock(whId: string) {
    setStockLoadedWarehouseId("");
    const { data, error } = await supabase
      .from("inventory")
      .select("product_id,quantity")
      .eq("warehouse_id", whId);
    if (error) {
      console.error("[pos] Failed to load warehouse stock:", error);
      setStockMap({});
      return;
    }
    const map: Record<string, number> = {};
    (data ?? []).forEach((r) => {
      map[r.product_id] = Number(r.quantity);
    });
    setStockMap(map);
    setStockLoadedWarehouseId(whId);
  }

  // Active Filters Count
  const activeFiltersCount = useMemo(() => {
    return [
      selectedCategory,
      catalogConfig.enableBrands ? selectedBrand : "",
      catalogConfig.enableUnits ? selectedUnit : "",
      catalogConfig.enableOrigins ? selectedOrigin : "",
      catalogConfig.enableQualityGrades ? selectedQuality : "",
      catalogConfig.enableMakesAndModels ? selectedMake : "",
      catalogConfig.enableMakesAndModels ? selectedModel : "",
    ].filter(Boolean).length;
  }, [
    selectedCategory,
    selectedBrand,
    selectedUnit,
    selectedOrigin,
    selectedQuality,
    selectedMake,
    selectedModel,
    catalogConfig,
  ]);

  function resetFilters() {
    setSelectedCategory("");
    setSelectedBrand("");
    setSelectedUnit("");
    setSelectedOrigin("");
    setSelectedQuality("");
    setSelectedMake("");
    setSelectedModel("");
  }

  /*
   * نموذج الفلترة الموحد (VortexFilterSheet) — نفس الشيت الجانبي المستخدم في
   * كل شاشات السجلات بدل لوحة مضمّنة خاصة بهذه الشاشة.
   */
  const catalogFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "category",
        label: t("products.category"),
        type: "select",
        options: categories.map((c) => ({
          value: c.id,
          label: (lang === "ar" ? c.name_ar || c.name : c.name || c.name_ar) || c.name,
        })),
      },
      ...(catalogConfig.enableBrands
        ? [
            {
              key: "brand",
              label: t("products.brand"),
              type: "select" as const,
              options: brands.map((b) => ({
                value: b.id,
                label: (lang === "ar" ? b.name_ar || b.name : b.name || b.name_ar) || b.name,
              })),
            },
          ]
        : []),
      ...(catalogConfig.enableUnits
        ? [
            {
              key: "unit",
              label: t("products.unit"),
              type: "select" as const,
              options: units.map((u) => ({
                value: u.id,
                label: (lang === "ar" ? u.name_ar || u.name : u.name || u.name_ar) || u.name,
              })),
            },
          ]
        : []),
      ...(catalogConfig.enableOrigins
        ? [
            {
              key: "origin",
              label: t("products.origin"),
              type: "select" as const,
              options: origins.map((o) => ({
                value: o.id,
                label: (lang === "ar" ? o.name_ar || o.name : o.name || o.name_ar) || o.name,
              })),
            },
          ]
        : []),
      ...(catalogConfig.enableQualityGrades
        ? [
            {
              key: "quality",
              label: t("products.quality"),
              type: "select" as const,
              options: qualities.map((q) => ({
                value: q.id,
                label: (lang === "ar" ? q.name_ar || q.name : q.name || q.name_ar) || q.name,
              })),
            },
          ]
        : []),
      ...(catalogConfig.enableMakesAndModels
        ? [
            {
              key: "make",
              label: t("products.vehicle_make"),
              type: "select" as const,
              options: makes.map((m) => ({
                value: m.id,
                label: (lang === "ar" ? m.name_ar || m.name : m.name || m.name_ar) || m.name,
              })),
            },
            {
              key: "model",
              label: t("products.vehicle_model"),
              type: "select" as const,
              options: (selectedMake
                ? models.filter((m) => m.make_id === selectedMake)
                : models
              ).map((m) => ({
                value: m.id,
                label: (lang === "ar" ? m.name_ar || m.name : m.name || m.name_ar) || m.name,
              })),
            },
          ]
        : []),
    ],
    [
      categories,
      brands,
      units,
      origins,
      qualities,
      makes,
      models,
      selectedMake,
      catalogConfig,
      lang,
      t,
    ],
  );

  const catalogFilterValues: FilterValues = useMemo(
    () => ({
      category: selectedCategory || undefined,
      brand: selectedBrand || undefined,
      unit: selectedUnit || undefined,
      origin: selectedOrigin || undefined,
      quality: selectedQuality || undefined,
      make: selectedMake || undefined,
      model: selectedModel || undefined,
    }),
    [
      selectedCategory,
      selectedBrand,
      selectedUnit,
      selectedOrigin,
      selectedQuality,
      selectedMake,
      selectedModel,
    ],
  );

  const applyCatalogFilters = (values: FilterValues) => {
    const pick = (key: string) => {
      const v = values[key];
      return typeof v === "string" ? v : "";
    };
    setFilterOpen(false);
    const nextMake = pick("make");
    setSelectedCategory(pick("category"));
    setSelectedBrand(pick("brand"));
    setSelectedUnit(pick("unit"));
    setSelectedOrigin(pick("origin"));
    setSelectedQuality(pick("quality"));
    setSelectedMake(nextMake);
    // إعادة ضبط الموديل إذا لم يعد متوافقاً مع الماركة الجديدة.
    const nextModel = pick("model");
    if (nextModel) {
      const target = models.find((m) => m.id === nextModel);
      setSelectedModel(target && (!nextMake || target.make_id === nextMake) ? nextModel : "");
    } else {
      setSelectedModel("");
    }
  };

  // Filtered models based on selected make
  const availableModels = useMemo(() => {
    if (!selectedMake) return models;
    return models.filter((m) => m.make_id === selectedMake);
  }, [models, selectedMake]);

  // Handle Make change (resets model if incompatible)
  function handleMakeChange(makeId: string) {
    setSelectedMake(makeId);
    if (selectedModel) {
      const targetModel = models.find((m) => m.id === selectedModel);
      if (targetModel && targetModel.make_id !== makeId) {
        setSelectedModel("");
      }
    }
  }

  // Filtered Products
  const filtered = useMemo(() => {
    // Model compatibility set
    const compatibleWithModel = selectedModel
      ? new Set(
          compatibilities
            .filter((c) => c.vehicle_model_id === selectedModel)
            .map((c) => c.product_id),
        )
      : null;

    // Make compatibility set
    const makeModelIds = selectedMake
      ? new Set(models.filter((m) => m.make_id === selectedMake).map((m) => m.id))
      : null;
    const compatibleWithMake = makeModelIds
      ? new Set(
          compatibilities
            .filter((c) => makeModelIds.has(c.vehicle_model_id))
            .map((c) => c.product_id),
        )
      : null;

    const matchingProducts = products.filter((p) => {
      // البحث التسامحي (تشامحي): تطبيع عربي + تسامح مع أخطاء الكتابة —
      // يقارن الاسم العربي والإنجليزي والـ SKU والباركود بلا تطابق حرفي صارم.
      const q = search.trim();
      const matchesSearch =
        !q ||
        fuzzyMatch(p.name_ar ?? p.name, q) ||
        fuzzyMatch(p.name, q) ||
        fuzzyMatch(p.sku, q) ||
        fuzzyMatch(p.barcode, q);

      const matchesCat = !selectedCategory || p.category_id === selectedCategory;
      const matchesBrand =
        !catalogConfig.enableBrands || !selectedBrand || p.brand_id === selectedBrand;
      const matchesUnit = !catalogConfig.enableUnits || !selectedUnit || p.unit_id === selectedUnit;
      const matchesOrigin =
        !catalogConfig.enableOrigins || !selectedOrigin || p.origin_id === selectedOrigin;
      const matchesQuality =
        !catalogConfig.enableQualityGrades ||
        !selectedQuality ||
        p.quality_grade_id === selectedQuality;
      const matchesMake =
        !catalogConfig.enableMakesAndModels || !compatibleWithMake || compatibleWithMake.has(p.id);
      const matchesModel =
        !catalogConfig.enableMakesAndModels ||
        !compatibleWithModel ||
        compatibleWithModel.has(p.id);

      return (
        matchesSearch &&
        matchesCat &&
        matchesBrand &&
        matchesUnit &&
        matchesOrigin &&
        matchesQuality &&
        matchesMake &&
        matchesModel
      );
    });

    return [...matchingProducts].sort((a, b) => {
      // For the default catalog order, surface saleable goods before exhausted
      // ones. Explicit stock sorting remains available to users.
      if (catalogSort === "name_asc" && warehouseId && stockLoadedWarehouseId === warehouseId) {
        const isItemService = (x: Product) =>
          x.is_service === true || x.item_nature === "SERVICE" || x.item_class === "SERVICE";
        const aAvailable = isItemService(a) || (stockMap[a.id] ?? 0) > 0;
        const bAvailable = isItemService(b) || (stockMap[b.id] ?? 0) > 0;
        if (aAvailable !== bAvailable) return aAvailable ? -1 : 1;
      }
      switch (catalogSort) {
        case "name_desc":
          return (b.name_ar || b.name).localeCompare(a.name_ar || a.name, lang);
        case "price_asc":
          return getDefaultSaleUom(a).sale_price - getDefaultSaleUom(b).sale_price;
        case "price_desc":
          return getDefaultSaleUom(b).sale_price - getDefaultSaleUom(a).sale_price;
        case "stock_asc":
          return (stockMap[a.id] ?? 0) - (stockMap[b.id] ?? 0);
        case "stock_desc":
          return (stockMap[b.id] ?? 0) - (stockMap[a.id] ?? 0);
        default:
          return (a.name_ar || a.name).localeCompare(b.name_ar || b.name, lang);
      }
    });
  }, [
    products,
    search,
    selectedCategory,
    selectedBrand,
    selectedUnit,
    selectedOrigin,
    selectedQuality,
    selectedMake,
    selectedModel,
    compatibilities,
    models,
    catalogConfig,
    catalogSort,
    warehouseId,
    stockLoadedWarehouseId,
    stockMap,
    lang,
  ]);

  // Reset visible limit on search / filter / sort change
  useEffect(() => {
    setCatalogVisibleLimit(60);
  }, [
    search,
    selectedCategory,
    selectedBrand,
    selectedUnit,
    selectedOrigin,
    selectedQuality,
    selectedMake,
    selectedModel,
    catalogSort,
    viewMode,
  ]);

  // Infinite scroll observer is rooted in the catalog's own scroll area.
  useEffect(() => {
    const sentinel = catalogScrollSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setCatalogVisibleLimit((prev) => Math.min(prev + 60, filtered.length));
        }
      },
      { root: catalogScrollRootRef.current, rootMargin: "300px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filtered.length, catalogVisibleLimit, viewMode]);

  const tableRows = useMemo(() => {
    const label = (product: Product, key: string): string | number => {
      if (key === "code") return product.barcode || product.sku || "";
      if (key === "stock") return stockMap[product.id] ?? 0;
      if (key === "price") return getDefaultSaleUom(product).sale_price || 0;
      if (key === "category") {
        const category =
          lang === "ar"
            ? product.category?.name_ar || product.category?.name
            : product.category?.name || product.category?.name_ar;
        const brand = product.brand
          ? lang === "ar"
            ? product.brand.name_ar || product.brand.name
            : product.brand.name || product.brand.name_ar
          : "";
        return `${category ?? ""} ${brand}`.trim();
      }
      return lang === "ar"
        ? product.name_ar || product.name
        : product.name || product.name_ar || "";
    };
    const direction = catalogTableSort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const left = label(a, catalogTableSort.key);
      const right = label(b, catalogTableSort.key);
      return typeof left === "number" && typeof right === "number"
        ? (left - right) * direction
        : String(left).localeCompare(String(right), lang, { numeric: true, sensitivity: "base" }) *
            direction;
    });
  }, [filtered, catalogTableSort, stockMap, lang]);

  const visibleFiltered = useMemo(
    () => filtered.slice(0, catalogVisibleLimit),
    [filtered, catalogVisibleLimit],
  );

  const visibleTableRows = useMemo(
    () => tableRows.slice(0, catalogVisibleLimit),
    [tableRows, catalogVisibleLimit],
  );

  function addToCart(
    p: Product,
    selectedBatch?: { id: string; batch_number: string; expiry_date: string | null } | null,
    requestedUom?: SaleUom | null,
  ) {
    const prodName = lang === "ar" && p.name_ar ? p.name_ar : p.name;
    const isService =
      p.is_service === true || p.item_nature === "SERVICE" || p.item_class === "SERVICE";
    if (!isService && !saleUomsLoaded) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل وحدات البيع للصنف؛ حاول مجددًا بعد لحظة"
          : "Loading this item's sales units; try again in a moment.",
      );
      return;
    }
    const baseUomLabel = p.unit?.short_name || (lang === "ar" ? "وحدة الأساس" : "Base unit");
    const defaultUom = getDefaultSaleUom(p);
    const saleUom = requestedUom ?? defaultUom;
    const uomFactor = saleUom.factor_to_base > 0 ? saleUom.factor_to_base : 1;
    if (isForeignCurrency && !fx.rateReady) {
      toast.error(
        lang === "ar"
          ? `لا يوجد سعر صرف فعّال للعملة ${effectiveCurrency}`
          : `No effective rate for ${effectiveCurrency}`,
      );
      return;
    }

    if (!isService) {
      // التحقق من سياسة المخزون وتتبع الدفعات (BATCH):
      const isBatchTracked = p.tracking === "BATCH";

      if (
        isBatchTracked &&
        selectedBatch === undefined &&
        ((p.batch_dispatch_strategy ?? batchSettings.dispatch_strategy) === "MANUAL" ||
          batchSettings.enforce_batch_selection_on_pos)
      ) {
        if (!warehouseId) {
          toast.error(
            lang === "ar"
              ? "يرجى اختيار المستودع أولاً لاختيار الدفعة"
              : "Please select a warehouse first to choose a batch",
          );
          return;
        }
        setBatchPendingProduct(p);
        setBatchPendingUom(saleUom);
        setBatchModalOpen(true);
        return;
      }

      const stock = stockMap[p.id] ?? 0;
      const reservedBase = cart
        .filter((line) => line.product_id === p.id)
        .reduce((sum, line) => sum + lineBaseQuantity(line.quantity, line.uom_factor), 0);
      if (
        !allowNegativeSales &&
        !fitsAvailableStock({
          available: stock,
          reservedByOtherLines: reservedBase,
          quantity: 1,
          factor: uomFactor,
        })
      ) {
        const left = availableInUnit({
          available: stock,
          reservedByOtherLines: reservedBase,
          factor: uomFactor,
        });
        return toast.error(
          lang === "ar"
            ? `الكمية المتاحة لا تكفي لوحدة ${saleUom.label || baseUomLabel}: ${left}`
            : `Not enough stock for ${saleUom.label || baseUomLabel}: ${left}`,
        );
      }

      const batchId = selectedBatch?.id ?? null;
      const batchNumber = selectedBatch?.batch_number ?? null;
      const expiryDate = selectedBatch?.expiry_date ?? null;

      setCart((c) => {
        const existing = c.find(
          (l) =>
            l.product_id === p.id &&
            l.uom_id === (saleUom.unit_id || null) &&
            (l.batch_id || null) === batchId,
        );
        if (existing) {
          const otherReservedBase = c
            .filter((l) => l.product_id === p.id && l.line_id !== existing.line_id)
            .reduce((sum, line) => sum + lineBaseQuantity(line.quantity, line.uom_factor), 0);
          if (
            !allowNegativeSales &&
            !fitsAvailableStock({
              available: stock,
              reservedByOtherLines: otherReservedBase,
              quantity: existing.quantity + 1,
              factor: uomFactor,
            })
          ) {
            const left = availableInUnit({
              available: stock,
              reservedByOtherLines: otherReservedBase,
              factor: uomFactor,
            });
            toast.error(
              lang === "ar"
                ? `الحد الأقصى المتاح في المخزون: ${left}`
                : `${t("pos.max_stock")}: ${left}`,
            );
            return c;
          }
          return c.map((l) =>
            l === existing
              ? {
                  ...l,
                  quantity: l.quantity + 1,
                }
              : l,
          );
        }
        return [
          ...c,
          {
            product_id: p.id,
            line_id: crypto.randomUUID(),
            name: prodName,
            unit_price: Number(saleUom.sale_price),
            base_price: Number(saleUom.sale_price),
            tax_rate: Number(p.tax_rate ?? 0),
            quantity: 1,
            quantity_increment: saleUom.quantity_increment,
            is_service: false,
            uom_id: saleUom.unit_id || null,
            uom_factor: uomFactor,
            uom_label: saleUom.label || baseUomLabel,
            sale_uoms: p.sale_uoms,
            batch_id: batchId,
            batch_number: batchNumber,
            expiry_date: expiryDate,
          },
        ];
      });
      return;
    }

    // مسار الخدمة: بلا فحص مخزون، والحمولة تحمل is_service = true.
    setCart((c) => {
      const existing = c.find(
        (l) => l.product_id === p.id && l.uom_id === (saleUom.unit_id || null),
      );
      if (existing) {
        return c.map((l) =>
          l.line_id === existing.line_id
            ? {
                ...l,
                quantity: l.quantity + 1,
              }
            : l,
        );
      }
      return [
        ...c,
        {
          product_id: p.id,
          line_id: crypto.randomUUID(),
          name: prodName,
          unit_price: Number(p.sale_price),
          base_price: Number(p.sale_price),
          tax_rate: Number(p.tax_rate ?? 0),
          quantity: 1,
          quantity_increment: saleUom.quantity_increment,
          is_service: true,
          uom_id: saleUom.unit_id || null,
          uom_factor: uomFactor,
          uom_label: saleUom.label || baseUomLabel,
          sale_uoms: p.sale_uoms,
        },
      ];
    });
  }

  function selectPosProduct(product: Product) {
    const isService =
      product.is_service === true ||
      product.item_nature === "SERVICE" ||
      product.item_class === "SERVICE";
    if (!isService && (!warehouseId || stockLoadedWarehouseId !== warehouseId)) {
      toast.info(
        lang === "ar"
          ? warehouseId
            ? "جارٍ تحميل مخزون المستودع، حاول بعد لحظة"
            : "اختر مستودعًا أولًا لعرض المخزون والبيع"
          : warehouseId
            ? "Loading warehouse stock; try again shortly."
            : "Select a warehouse first to check stock and sell.",
      );
      return;
    }
    addToCart(product);
  }

  function getDefaultSaleUom(product: Product): SaleUom {
    return (
      product.sale_uoms?.find((uom) => uom.is_default_sale) ??
      product.sale_uoms?.find((uom) => uom.unit_id === product.unit_id) ??
      product.sale_uoms?.[0] ?? {
        unit_id: product.unit_id ?? "",
        factor_to_base: 1,
        sale_price: Number(product.sale_price),
        label: product.unit?.short_name || (lang === "ar" ? "وحدة الأساس" : "Base unit"),
        quantity_increment: 1,
        is_default_sale: true,
      }
    );
  }

  /**
   * setQty — commit a quantity for a cart line.
   *
   * `null` means the operator emptied the field mid-edit: we deliberately do
   * NOT remove the line then (that surprised cashiers). Removal happens only on
   * an explicit `0`, and every business rule below is the original one:
   * services are uncapped, physical items are capped by stock, and a quantity
   * below the minimum removes the line.
   */
  function setQty(lineId: string, qty: number | null) {
    const line = cart.find((l) => l.line_id === lineId);
    if (!line) return;

    // Empty commit: leave the line untouched, the stepper restores the number.
    if (qty === null || Number.isNaN(qty)) return;

    if (qty <= 0) {
      setCart((c) => c.filter((l) => l.line_id !== lineId));
      return;
    }

    if (!line.is_service) {
      const stock = stockMap[line.product_id] ?? 0;
      const reservedByOtherLines = cart
        .filter((l) => l.product_id === line.product_id && l.line_id !== lineId)
        .reduce((sum, item) => sum + lineBaseQuantity(item.quantity, item.uom_factor), 0);
      const factor = safeFactor(line.uom_factor);
      if (
        !allowNegativeSales &&
        !fitsAvailableStock({ available: stock, reservedByOtherLines, quantity: qty, factor })
      ) {
        const left = availableInUnit({ available: stock, reservedByOtherLines, factor });
        toast.error(
          lang === "ar" ? `الحد الأقصى المتاح: ${left}` : `${t("pos.max_stock")}: ${left}`,
        );
        return;
      }
    }

    setCart((c) => c.map((l) => (l.line_id === lineId ? { ...l, quantity: qty } : l)));
  }

  /** Negotiated ad-hoc service fees are per-ticket; catalogue prices come from the unit price table. */
  function setPrice(lineId: string, price: number) {
    setCart((current) =>
      current.map((line) =>
        line.line_id === lineId
          ? {
              ...line,
              unit_price: Math.max(0, price),
              base_price: Math.max(0, price),
            }
          : line,
      ),
    );
  }

  /**
   * تبديل وحدة السطر: الكمية تعود إلى 1 من الوحدة الجديدة (لا تحويل نسبي) ويتغيّر
   * السعر إلى سعر الوحدة. يُتحقق من المخزون بالكمية × معامل الوحدة الجديدة.
   */
  function changeLineUom(lineId: string, unitId: string) {
    const line = cart.find((entry) => entry.line_id === lineId);
    const option = line?.sale_uoms?.find((uom) => (uom.unit_id || "") === (unitId || ""));
    if (!line || !option) return;
    if ((line.uom_id || "") === (option.unit_id || "")) return;

    const newFactor = safeFactor(option.factor_to_base);
    const nextQty = defaultQuantityForUnit(option.quantity_increment);

    if (!line.is_service && !allowNegativeSales) {
      const available = stockMap[line.product_id] ?? 0;
      const reservedByOtherLines = cart
        .filter((entry) => entry.product_id === line.product_id && entry.line_id !== lineId)
        .reduce((sum, entry) => sum + lineBaseQuantity(entry.quantity, entry.uom_factor), 0);
      if (
        !fitsAvailableStock({
          available,
          reservedByOtherLines,
          quantity: nextQty,
          factor: newFactor,
        })
      ) {
        const left = availableInUnit({ available, reservedByOtherLines, factor: newFactor });
        toast.error(
          lang === "ar"
            ? `الكمية المتاحة في المخزون لا تكفي لوحدة ${option.label} (المتاح ${left})`
            : `Insufficient stock for ${option.label} (available ${left})`,
        );
        return;
      }
    }

    setCart((current) =>
      current.map((entry) =>
        entry.line_id === lineId
          ? {
              ...entry,
              uom_id: option.unit_id || null,
              uom_factor: newFactor,
              uom_label: option.label,
              quantity: nextQty,
              quantity_increment: option.quantity_increment,
              unit_price: option.sale_price,
              base_price: option.sale_price,
            }
          : entry,
      ),
    );
  }

  function handleScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    const q = search.trim();
    if (!q) return;
    // Enter في حقل البحث يعمل كمسح مباشر فقط عندما يكون الباركود مفعّلاً؛
    // وإلا يُترك للبحث العادي.
    if (!catalogConfig.enableBarcode) return;
    handleCode(q);
  }

  function handleCode(code: string): boolean {
    const raw = normalizeScannedCode(code);
    if (!raw) return false;
    // UPC-A ↔ EAN-13, GTIN-14 and reader prefixes all resolve to the stored form.
    const q =
      resolveBarcode(
        raw,
        (candidate) =>
          Boolean(unitBarcodeMap[candidate]) ||
          products.some((p) => p.barcode === candidate || p.sku === candidate),
      ) ?? raw;
    if (!saleUomsLoaded) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل وحدات الأصناف؛ حاول مجددًا بعد لحظة"
          : "Loading item units; try scanning again in a moment.",
      );
      return false;
    }
    const mappedBarcode = unitBarcodeMap[q];
    if (mappedBarcode) {
      const product = products.find((p) => p.id === mappedBarcode.product_id);
      const uom = product?.sale_uoms?.find((option) => option.unit_id === mappedBarcode.uom_id);
      if (product && uom) {
        addToCart(product, undefined, uom);
        lastScanRef.current = { product, price: uom.sale_price, unit: uom.label };
        confirmScan();
        setSearch("");
        return true;
      }
    }
    const exact = products.find((p) => p.barcode === q || p.sku === q);
    if (exact) {
      const baseUom =
        exact.barcode === q
          ? exact.sale_uoms?.find((option) => option.unit_id === exact.unit_id)
          : undefined;
      addToCart(exact, undefined, baseUom);
      lastScanRef.current = { product: exact, price: baseUom?.sale_price ?? exact.sale_price };
      confirmScan();
      setSearch("");
      return true;
    }
    const partial = products.filter(
      (p) =>
        fuzzyMatch(p.name, q) ||
        fuzzyMatch(p.name_ar, q) ||
        fuzzyMatch(p.sku, q) ||
        fuzzyMatch(p.barcode, q),
    );
    if (partial.length === 1) {
      addToCart(partial[0]);
      lastScanRef.current = { product: partial[0], price: partial[0].sale_price };
      confirmScan();
      setSearch("");
      return true;
    }
    // Do not report a false miss while later catalog pages are still loading.
    if (!catalogComplete) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل بقية المنتجات؛ أعد المسح بعد لحظة"
          : "Catalog is still loading; scan again in a moment.",
      );
      return false;
    }
    // No matching product: keep the raw scanned code and offer a clear next step.
    // Nothing is created automatically; the user chooses to open the product form.
    const isAr = lang === "ar";
    toast.error(isAr ? `لا يوجد منتج مطابق للباركود: ${q}` : `No product for barcode: ${q}`, {
      duration: 8000,
      action: {
        label: isAr ? "إنشاء منتج بهذا الباركود" : "Create product with this barcode",
        onClick: () => navigate({ to: "/products", search: { barcode: q } as any }),
      },
    });
    return false;
  }

  // Wedge scans go through handleCode, then report a brief "received" feedback.
  function handleWedgeCode(code: string) {
    // عندما يكون قارئ الباركود معطلاً من الإعدادات لا نعالج التقاطات القارئ
    // الشبكي/البلوتوث إطلاقاً — الإعداد يقود السلوك الفعلي لا الزر وحده.
    if (!catalogConfig.enableBarcode) return;
    const matched = handleCode(code);
    // Hardware readers beep on every read; we add the miss cue so the cashier
    // hears an unknown barcode without looking at the screen.
    if (!matched) playScanFeedback("error");
    if (matched) {
      navigator.vibrate?.(35);
      toast.success(lang === "ar" ? "تم استقبال الباركود" : "Barcode received", {
        duration: 1500,
      });
    }
  }

  function confirmScan() {
    navigator.vibrate?.(35);
  }

  scanHandlerRef.current = handleCode;

  /** Camera scans (dialog or inline) report the product back to the viewfinder. */
  function scanFromCamera(code: string): ScanOutcome {
    lastScanRef.current = null;
    const ok = handleCode(code);
    const hit = lastScanRef.current as {
      product: Product;
      price?: number;
      unit?: string;
    } | null;
    if (!ok || !hit) {
      return {
        ok: false,
        label: lang === "ar" ? "لا يوجد منتج بهذا الباركود" : "No product for this barcode",
      };
    }
    const name =
      lang === "ar"
        ? hit.product.name_ar || hit.product.name
        : hit.product.name || hit.product.name_ar;
    const alreadyInCart = cart.some((line) => line.product_id === hit.product.id);
    return {
      ok: true,
      label: name ?? undefined,
      detail: [hit.unit, money(Number(hit.price ?? 0), baseCurrency)].filter(Boolean).join(" · "),
      tone: alreadyInCart ? "repeat" : "success",
    };
  }

  function openCameraScan() {
    if (!isDesktop) setInlineScanOpen((v) => !v);
    else setScannerOpen(true);
  }

  // Global USB/Bluetooth keyboard-wedge support: a scanner connected to a
  // desktop/laptop can type a barcode even when no field is focused. It is
  // routed through the same `handleCode` used by the search field and camera,
  // and is disabled while the camera dialog is open or the barcode reader is
  // switched off in settings.
  useKeyboardWedge({
    onScan: handleWedgeCode,
    disabled: scannerOpen || !catalogConfig.enableBarcode || !barcodeReaderEnabled,
  });

  // Financial Computations with strict 2-decimal precision
  const subtotal = Math.round(cart.reduce((s, l) => s + l.unit_price * l.quantity, 0) * 100) / 100;
  const taxTotal =
    Math.round(cart.reduce((s, l) => s + l.unit_price * l.quantity * (l.tax_rate / 100), 0) * 100) /
    100;
  const discountN = Math.round(Number(discount || 0) * 100) / 100;
  const total = Math.max(0, Math.round((subtotal + taxTotal - discountN) * 100) / 100);
  const toBaseAmount = (amount: number) => Math.round(amount * 100) / 100;

  const supportedSplitMethods = useMemo(() => {
    const options: typeof posPaymentMethods = posPaymentMethods.filter(
      (method) => method.legacyValue !== "split",
    );
    if (
      selectedCustomer &&
      !selectedCustomer.is_system &&
      Number(selectedCustomer.balance ?? 0) < 0
    ) {
      const customerCredit = toPickerMethods([
        {
          id: CUSTOMER_CREDIT_SPLIT_METHOD,
          nameAr: "من حساب العميل",
          nameEn: "From customer account",
          legacyValue: CUSTOMER_CREDIT_SPLIT_METHOD,
          ledgerKind: "CREDIT",
          iconKey: "wallet",
          requiresReference: false,
        },
      ])[0];
      return [...options, customerCredit];
    }
    return options;
  }, [posPaymentMethods, selectedCustomer]);
  const splitRows = useMemo(
    () =>
      splitPayments
        .map((line) => {
          const method = supportedSplitMethods.find((candidate) => candidate.id === line.methodId);
          // E6: مبلغ السطر بعملته؛ المعادل الأساسي لا يُحسب قبل اكتمال العملة والسعر.
          const tenderCurrency = resolveTenderCurrency(line, baseCurrency);
          return {
            ...line,
            method,
            tenderCurrency,
            originalAmount: Math.max(0, Number(line.amount) || 0),
            amount: tenderCurrency.ok ? tenderCurrency.baseAmount : 0,
          };
        })
        .filter((line) => line.method && line.originalAmount > 0),
    [splitPayments, supportedSplitMethods, baseCurrency],
  );
  const splitPaidTotal = splitCashTenderTotal(
    splitRows.map((line) => ({ method: line.method!.legacyValue, amount: line.amount })),
  );
  const splitResolutionLines = splitPayments.map((line) => ({
    methodId: line.methodId,
    legacyValue:
      supportedSplitMethods.find((method) => method.id === line.methodId)?.legacyValue ??
      line.methodId,
    amount: tenderBaseAmount(line, baseCurrency),
    currencyCode: line.currencyCode,
    exchangeRate: line.exchangeRate ?? null,
    baseAmount: tenderBaseAmount(line, baseCurrency),
  }));
  const splitMethodCount = splitRows.length;
  const hasInvalidSplitLine =
    isSplitPayment &&
    splitPayments.some((line) => !Number.isFinite(Number(line.amount)) || Number(line.amount) <= 0);
  const missingSplitReference =
    isSplitPayment &&
    splitRows.some((line) => line.method?.requiresReference && !line.reference?.trim());
  const paymentSplits = splitRows.map((line) => {
    const paymentMethod = line.method!;
    let selectedAccount:
      | (typeof activeCashboxes)[number]
      | (typeof companyBanks)[number]
      | (typeof companyWallets)[number]
      | undefined;
    if (paymentMethod.ledgerKind === "CASH") {
      selectedAccount =
        activeCashboxes.find((box) => box.id === line.cashboxId) ??
        (paymentMethod.defaultAccount
          ? activeCashboxes.find((box) => box.account_id === paymentMethod.defaultAccount?.id)
          : undefined) ??
        defaultCashbox;
    } else if (paymentMethod.ledgerKind === "WALLET") {
      selectedAccount =
        companyWallets.find((account) => account.id === line.bankAccountId) ??
        (paymentMethod.defaultAccount
          ? companyWallets.find(
              (account) => account.account_id === paymentMethod.defaultAccount?.id,
            )
          : undefined) ??
        defaultWallet;
    } else if (paymentMethod.ledgerKind === "BANK" || paymentMethod.ledgerKind === "CARD") {
      selectedAccount =
        companyBanks.find((account) => account.id === line.bankAccountId) ??
        (paymentMethod.defaultAccount
          ? companyBanks.find((account) => account.account_id === paymentMethod.defaultAccount?.id)
          : undefined) ??
        defaultBank;
    }
    const tenderCurrency = line.tenderCurrency;
    return {
      method: paymentMethod.legacyValue,
      amount: toBaseAmount(line.amount),
      // M3/E6: عملة صريحة لكل جزء، مع سعره المجمّد ومبلغه الأصلي.
      currencyCode: tenderCurrency.ok ? tenderCurrency.currencyCode : null,
      exchangeRate: tenderCurrency.ok ? tenderCurrency.exchangeRate : null,
      originalAmount: tenderCurrency.ok ? tenderCurrency.originalAmount : null,
      fixedCurrencyVessel: paymentMethod.ledgerKind === "CASH" ? null : (selectedAccount ?? null),
      paymentMethodId: paymentMethod.id,
      cashboxId: paymentMethod.ledgerKind === "CASH" ? (selectedAccount?.id ?? null) : null,
      bankAccountId:
        paymentMethod.ledgerKind === "BANK" ||
        paymentMethod.ledgerKind === "CARD" ||
        paymentMethod.ledgerKind === "WALLET"
          ? (selectedAccount?.id ?? null)
          : null,
      reference: line.reference?.trim() || null,
    };
  });
  const splitCurrencyBlockReason = isSplitPayment
    ? tenderCurrencyBlockReason(
        splitRows.map((line, index) => ({
          amount: line.originalAmount,
          currencyCode: line.currencyCode,
          exchangeRate: line.exchangeRate,
          label: line.method?.nameAr ?? null,
          isTender: !isSplitAllocationOnly(line.method?.legacyValue),
          fixedCurrencyVessel: paymentSplits[index]?.fixedCurrencyVessel ?? null,
        })),
        baseCurrency,
        lang === "ar" ? "ar" : "en",
      )
    : null;

  function startSplitPayment() {
    splitConfirmedRef.current = false;
    setIsSplitPayment(true);
    setSplitEditorOpen(true);
    setPaid("");
  }

  useEffect(() => {
    setSplitPayments((current) =>
      current.map((line) => (line.autoAmount ? { ...line, amount: String(total) } : line)),
    );
  }, [total]);

  // Auto-Paid & Smart Payment Logic
  // إذا كانت وسيلة الدفع "آجل" وترك حقل المدفوع فارغاً، فالافتراضي هو 0 (دين بالكامل)
  // أما في الوسائل الأخرى (نقدي/بطاقة/تحويل/محفظة)، فالفارغ يعني سداد كامل المبلغ تلقائياً
  const singlePaidNum = resolvePaidAmount(total, paymentMethod, paid, paidManuallyEdited);
  const cashTender = isSplitPayment ? splitPaidTotal : singlePaidNum;

  // Split allocations use the shared editor; the shared payment engine still
  // validates the single-tender path and customer debt rules.
  const singlePayment = usePaymentPanel({
    total,
    state: { method: paymentMethod, paidRaw: paid, customerId },
    customers,
  });
  const splitPayment = usePaymentPanel({
    total,
    state: { method: "split", paidRaw: String(cashTender), customerId },
    customers,
    splitLines: splitResolutionLines,
  });
  const advanceApplied = isSplitPayment
    ? splitPayment.advanceApplied
    : singlePayment.advanceApplied;
  const effectivePaid = isSplitPayment ? splitPayment.paid : singlePayment.paid;
  const isOverpaid = isSplitPayment ? splitPayment.isOverpaid : singlePayment.isOverpaid;
  const remainingDebt = isSplitPayment
    ? splitPayment.remaining
    : Math.max(0, Math.round((total - effectivePaid) * 100) / 100);
  const selectedSingleMethod = posPaymentMethods.find((method) => method.id === paymentMethod);

  // ─── الصندوق متعدد العملات؛ الحساب البنكي/المحفظة بعملة ثابتة ───
  // نحلّ الوعاء بنفس منطق executeSale (الاختيار الصريح ثم الافتراضي).
  const singleVesselKind = selectedSingleMethod?.ledgerKind ?? null;
  const singleVesselPool: ReadonlyArray<VesselLike & { is_default?: boolean | null }> =
    singleVesselKind === "CASH"
      ? activeCashboxes
      : singleVesselKind === "WALLET"
        ? companyWallets
        : singleVesselKind === "BANK" || singleVesselKind === "CARD"
          ? companyBanks
          : [];
  const singleVessel =
    singleVesselKind === "CASH"
      ? (activeCashboxes.find((box) => box.id === settlement.cashboxId) ?? defaultCashbox ?? null)
      : singleVesselKind === "WALLET"
        ? (companyWallets.find((acc) => acc.id === settlement.bankAccountId) ??
          defaultWallet ??
          null)
        : singleVesselKind === "BANK" || singleVesselKind === "CARD"
          ? (companyBanks.find((acc) => acc.id === settlement.bankAccountId) ?? defaultBank ?? null)
          : null;
  const singleVesselCurrency = singleVesselKind === "CASH" ? null : vesselCurrencyOf(singleVessel);
  const paymentVesselMismatch =
    !isSplitPayment && cashTender > 0 && isVesselCurrencyMismatch(effectiveCurrency, singleVessel);

  // عند تغيّر الوعاء (اختيار صندوق/حساب آخر أو تحميل الافتراضي) تتبع عملة الدفع
  // عملته الثابتة. لا يعمل عند تغيير العملة يدوياً، فذلك يعالجه handlePaymentCurrencyChange.
  const syncedVesselKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (isSplitPayment) return;
    const key = singleVessel ? `${singleVessel.id}:${singleVesselCurrency ?? ""}` : null;
    if (key === syncedVesselKeyRef.current) return;
    syncedVesselKeyRef.current = key;
    if (singleVesselCurrency && singleVesselCurrency !== effectiveCurrency) {
      setCurrencyCode(singleVesselCurrency);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSplitPayment, singleVessel?.id, singleVesselCurrency]);

  function handlePaymentCurrencyChange(code: string) {
    setCurrencyCode(code);
    const next =
      normalizeCurrencyCode(code) ?? normalizeCurrencyCode(baseCurrency) ?? FALLBACK_BASE_CURRENCY;
    if (isSplitPayment || !singleVesselCurrency || next === singleVesselCurrency) return;
    // الوعاء الحالي لا يستقبل هذه العملة: ننتقل لوعاء من نفس النوع بنفس العملة إن وُجد.
    const match = findVesselForCurrency(singleVesselPool, next);
    if (!match) return; // يبقى التنبيه ظاهراً ويُمنع الإصدار حتى يختار المستخدم.
    syncedVesselKeyRef.current = `${match.id}:${next}`;
    setSettlement((current) =>
      singleVesselKind === "CASH"
        ? { ...current, cashboxId: match.id, cashboxName: match.name_ar }
        : { ...current, bankAccountId: match.id, bankAccountName: match.name_ar },
    );
  }
  const checkoutHasCredit = isSplitPayment
    ? remainingDebt > 0
    : paymentMethod === "credit" || Boolean(selectedSingleMethod?.isCreditTerm);
  const splitDebtBlockReason = isSplitPayment ? splitPayment.blockingReason : null;

  function handlePaidChange(val: string) {
    const numeric = Number(val);
    setPaid(
      isForeignCurrency && fx.rateReady && Number.isFinite(numeric)
        ? String(Math.round(numeric * fxRate * 100) / 100)
        : val,
    );
    setPaidManuallyEdited(true);
  }

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        // لا يُفتح قارئ الكاميرا عندما يكون الباركود معطلاً من الإعدادات.
        if (!catalogConfig.enableBarcode) return;
        setScannerOpen((v) => !v);
      } else if (e.key === "F9" || (e.ctrlKey && e.key === "Enter")) {
        e.preventDefault();
        if (cart.length > 0 && !loading && !isOverpaid) {
          void checkout();
        }
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- checkout تعاد إنشاؤها كل render؛ الاعتماديات أعلاه تغطي كل مدخلاتها
  }, [
    cart,
    loading,
    warehouseId,
    customerId,
    paymentMethod,
    paid,
    discount,
    isOverpaid,
    total,
    catalogConfig.enableBarcode,
    isSplitPayment,
    splitPaidTotal,
    splitPayments,
    splitDebtBlockReason,
  ]);

  async function checkout() {
    if (loading) return;
    if (!warehouseId) {
      return toast.error(lang === "ar" ? "يرجى اختيار المستودع أولاً" : t("pos.select_warehouse"));
    }
    if (cart.length === 0) {
      return toast.error(
        lang === "ar" ? "السلة فارغة، يرجى إضافة منتجات أولاً" : t("pos.cart_empty"),
      );
    }
    const zeroPriced = cart.find((line) => !((Number(line.unit_price) || 0) > 0));
    if (zeroPriced) {
      return toast.error(
        lang === "ar"
          ? `لا يمكن البيع بسعر صفر — أدخل سعر بيع للبند: ${zeroPriced.name}`
          : `Cannot sell at zero price — enter a price for: ${zeroPriced.name}`,
      );
    }
    if (isOverpaid) {
      return toast.error(
        lang === "ar"
          ? "مجموع المدفوع أكبر من إجمالي الفاتورة"
          : "Total paid cannot exceed invoice total",
      );
    }
    if (effectivePaid < 0) {
      return toast.error(
        lang === "ar" ? "المبلغ المدفوع لا يمكن أن يكون سالبًا" : "Paid amount cannot be negative",
      );
    }
    if (paymentVesselMismatch && singleVessel) {
      return toast.error(vesselCurrencyMismatchMessage(lang, singleVessel, effectiveCurrency));
    }
    if (effectivePaid < total && !customerId) {
      return toast.error(
        lang === "ar"
          ? "يرجى اختيار العميل لتسجيل المبلغ المتبقي كدين آجل"
          : "Select a customer so the unpaid balance can be recorded as debt",
      );
    }
    // Same guard the invoice form and the server apply: the seeded cash
    // customer exists to settle, never to owe.
    if (!isSplitPayment && !singlePayment.isPayable) {
      const paymentError =
        singlePayment.blockingReason === "credit_method_requires_zero_paid"
          ? lang === "ar"
            ? "الآجل لا يسجل مبلغًا مدفوعًا. للسداد الجزئي اختر وسيلة التحصيل الفعلية مثل النقد أو التحويل."
            : "Credit records no payment. For a partial payment, choose the actual tender method, such as cash or bank transfer."
          : null;
      return toast.error(
        paymentError ??
          singlePayment.blockingReason ??
          (lang === "ar" ? "بيانات الدفع غير صالحة" : "Invalid payment details"),
      );
    }
    if (!isSplitPayment && selectedSingleMethod?.requiresReference && !transferRef.trim()) {
      return toast.error(
        lang === "ar"
          ? `مرجع الدفع مطلوب: ${selectedSingleMethod.nameAr}`
          : `Payment reference required: ${selectedSingleMethod.nameEn || selectedSingleMethod.nameAr}`,
      );
    }
    if (isSplitPayment && splitMethodCount < 2) {
      return toast.error(
        lang === "ar" ? "يجب إضافة طريقتين للدفع على الأقل" : "Add at least two payment methods",
      );
    }
    if (hasInvalidSplitLine) {
      return toast.error(
        lang === "ar"
          ? "أدخل مبلغاً موجباً لكل طريقة دفع مضافة"
          : "Enter a positive amount for each added payment method",
      );
    }
    if (missingSplitReference) {
      return toast.error(
        lang === "ar"
          ? "أدخل مرجع كل طريقة دفع تتطلب رقماً مرجعياً"
          : "Enter a reference for each payment method that requires one",
      );
    }
    if (isSplitPayment && Math.abs(splitPaidTotal - cashTender) > 0.009) {
      return toast.error(
        lang === "ar"
          ? "مجموع طرق الدفع لا يطابق إجمالي المبلغ المدفوع"
          : "Tender total does not match the paid amount",
      );
    }
    if (splitDebtBlockReason) return toast.error(splitDebtBlockReason);
    if (splitCurrencyBlockReason) return toast.error(splitCurrencyBlockReason);

    setLoading(true);
    try {
      // Split allocations always go through the guarded split RPC overload.
      // The individual tender methods are stored in customer_payment_splits.
      let finalMethod: string = isSplitPayment
        ? "split"
        : (selectedSingleMethod?.legacyValue ?? paymentMethod);

      // تصحيح منطقي نهائي للوسيلة قبل الإرسال لمنع التناقض:
      if (!isSplitPayment) {
        if (cashTender >= total && total > 0 && finalMethod === "credit") {
          // إذا كان المدفوع يغطي الإجمالي بالكامل، لا يمكن أن تكون الفاتورة "آجل"
          finalMethod = "cash";
        } else if (
          cashTender === 0 &&
          advanceApplied === 0 &&
          total > 0 &&
          finalMethod !== "credit"
        ) {
          // إذا لم يُدفع أي مبلغ، فالفاتورة دين آجل بالكامل
          finalMethod = "credit";
        }
      }

      // التوزيع المالي للدفع المجزأ يُرسل إلى قاعدة البيانات عبر customer_payment_splits
      // ليُسجّل كمدفوعات فعلية موثقة بدل النص الحر في الملاحظات.
      let splitNote = "";
      if (isSplitPayment) {
        const parts = splitRows.map(
          (line) => `${line.method!.nameAr}: ${displayMoney(line.amount)}`,
        );
        if (remainingDebt > 0 && !splitRows.some((line) => line.method?.legacyValue === "credit"))
          parts.push(
            `${lang === "ar" ? "آجل على الحساب" : "Deferred on account"}: ${displayMoney(remainingDebt)}`,
          );
        splitNote = `[${lang === "ar" ? "الدفع بأكثر من طريقة" : "Split"}: ${parts.join(" | ")}]`;
      }

      const finalNote = (() => {
        const parts: string[] = [];
        if (note.trim()) parts.push(note.trim());
        if (isSplitPayment) {
          for (const line of splitPayments) {
            const method = supportedSplitMethods.find((item) => item.id === line.methodId);
            if (method?.requiresReference && line.reference?.trim()) {
              parts.push(`${method.nameAr}: ${line.reference.trim()}`);
            }
          }
        }
        // Electronic references are carried in the existing note field; this
        // preserves the RPC/offline contract while keeping the cashier context.
        if (
          (finalMethod === "bank_transfer" ||
            finalMethod === "mobile_money" ||
            selectedSingleMethod?.requiresReference ||
            paymentMethod === "bank_transfer" ||
            paymentMethod === "mobile_money") &&
          transferRef.trim()
        ) {
          const electronicLabel = selectedSingleMethod?.requiresReference
            ? selectedSingleMethod.nameAr
            : finalMethod === "mobile_money" || paymentMethod === "mobile_money"
              ? lang === "ar"
                ? "مرجع المحفظة"
                : "Wallet reference"
              : lang === "ar"
                ? "رقم الحوالة"
                : "Transfer no.";
          parts.push(`${electronicLabel}: ${transferRef.trim()}`);
        }
        if (splitNote) parts.push(splitNote);
        return parts.length ? parts.join(" — ") : null;
      })();

      let invoiceId: string;
      let invoiceNumber: string;
      let recordedPaid = effectivePaid;
      let recordedRemainingDebt = remainingDebt;

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        throw new Error(
          lang === "ar"
            ? "نقطة البيع تحتاج اتصالاً لإصدار فاتورة رسمية. لم يُحفظ أي بيع محلياً."
            : "POS requires a connection to issue an official invoice. No local sale was saved.",
        );
      }

      try {
        if (isForeignCurrency && !fx.rateReady) {
          throw new Error(
            lang === "ar"
              ? `لا يوجد سعر صرف فعّال للعملة ${effectiveCurrency}`
              : `No effective rate for ${effectiveCurrency}`,
          );
        }
        const res = await executeSale({
          warehouseId: warehouseId,
          customerId: (customerId || null) as any,
          walkInName: activeWalkInName || null,
          paymentMethod: finalMethod as any,
          cashboxId:
            selectedSingleMethod?.ledgerKind === "CASH"
              ? (settlement.cashboxId ?? defaultCashbox?.id ?? null)
              : null,
          bankAccountId:
            selectedSingleMethod?.ledgerKind === "WALLET"
              ? (settlement.bankAccountId ?? defaultWallet?.id ?? null)
              : selectedSingleMethod?.ledgerKind === "BANK" ||
                  selectedSingleMethod?.ledgerKind === "CARD"
                ? (settlement.bankAccountId ?? defaultBank?.id ?? null)
                : null,
          paymentMethodId: selectedSingleMethod?.id ?? null,
          currencyCode: baseCurrency,
          exchangeRate: 1,
          paymentCurrencyCode: cashTender > 0 ? effectiveCurrency : null,
          paymentExchangeRate: cashTender > 0 ? fxRate : null,
          paymentOriginalAmount:
            cashTender > 0 ? Math.round((cashTender / fxRate) * 100) / 100 : null,
          paid: toBaseAmount(Math.min(Math.max(cashTender, 0), total)),
          discount: toBaseAmount(discountN),
          note: finalNote as any,
          saleDate: saleDate,
          paymentSplits: (isSplitPayment
            ? paymentSplits.map(({ fixedCurrencyVessel: _vessel, ...split }) => split)
            : finalMethod === "cheque" && cashTender > 0
              ? [
                  {
                    method: "cheque",
                    amount: Math.min(cashTender, total),
                    paymentMethodId: selectedSingleMethod?.id ?? "cheque",
                    cashboxId: null,
                    bankAccountId: null,
                    reference: settlement.reference?.trim() || null,
                  },
                ]
              : []) as any,
          items: cart.map((l) => ({
            productId: l.product_id,
            quantity: l.quantity,
            unitPrice: l.unit_price,
            taxRate: l.tax_rate,
            isService: !!l.is_service,
            name: l.name,
            batchId: l.batch_id ?? null,
            batchNumber: l.batch_number ?? null,
            uomId: l.uom_id ?? null,
          })),
        });
        invoiceId = res.invoiceId;
        // The API stores settlement and customer-ledger amounts in base currency.
        recordedPaid = Math.min(Math.max(Number(res.paid ?? effectivePaid), 0), total);
        recordedRemainingDebt = Math.max(0, Math.round((total - recordedPaid) * 100) / 100);
        const { data: inv } = await supabase
          .from("sales_invoices")
          .select("invoice_number")
          .eq("id", invoiceId)
          .maybeSingle();
        invoiceNumber = inv?.invoice_number ?? invoiceId.slice(0, 8);
        setLastInvoice({ id: invoiceId, number: invoiceNumber });
        toast.success(
          lang === "ar"
            ? `تمت عملية البيع بنجاح — فاتورة ${invoiceNumber}`
            : `${t("pos.sale_complete")} — ${invoiceNumber}`,
        );
      } catch (netErr: any) {
        // P1-4: كل خطأ من RPC يمر بطبقة الترجمة الموحدة قبل أن يراه الكاشير.
        throw new Error(
          translateRpcError(
            netErr,
            lang === "ar" ? "ar" : "en",
            lang === "ar"
              ? "تعذر إصدار الفاتورة. لم يُحفظ أو يُخصم أي بيع محلياً."
              : "Could not issue the invoice. No local sale was saved or deducted.",
          ),
        );
      }

      // Build invoice doc for printing
      const customer = customers.find((c) => c.id === customerId);
      const warehouse = warehouses.find((w) => w.id === warehouseId);
      // مبالغ السلة والفاتورة محفوظة بالعملة الأساسية (currencyCode: baseCurrency أعلاه)،
      // فرمز الفاتورة المطبوعة هو رمز الأساسية. كان يُطبع رمز العملة المختارة بجانب
      // مبلغ أساسي، فتظهر 1,000,000 $ لفاتورة قيمتها مليون ريال. عملة الدفع الأجنبية
      // تُطبع في بند السداد بمبلغها الأصلي وسعر الصرف.
      const baseCode = (baseCurrency || "YER").trim().toUpperCase();
      const cur = resolveCurrencySymbol(baseCode);
      // الفاتورة والمبالغ بالعملة الأساسية؛ عملة الدفع تُعرض منفصلة بمبلغها الأصلي وسعرها.
      const saleCashboxId =
        selectedSingleMethod?.ledgerKind === "CASH"
          ? (settlement.cashboxId ?? defaultCashbox?.id ?? null)
          : null;
      const saleBankAccountId =
        selectedSingleMethod?.ledgerKind === "WALLET"
          ? (settlement.bankAccountId ?? defaultWallet?.id ?? null)
          : selectedSingleMethod?.ledgerKind === "BANK" ||
              selectedSingleMethod?.ledgerKind === "CARD"
            ? (settlement.bankAccountId ?? defaultBank?.id ?? null)
            : null;
      const saleAccountName =
        !isSplitPayment && recordedPaid > 0
          ? (activeCashboxes.find((box) => box.id === saleCashboxId)?.name_ar ??
            [...companyBanks, ...companyWallets].find((acc) => acc.id === saleBankAccountId)
              ?.name_ar ??
            null)
          : null;
      const salePaymentReference = !isSplitPayment
        ? settlement.reference?.trim() || transferRef.trim() || null
        : null;
      const printPayments: PrintPaymentLine[] = isSplitPayment
        ? splitRows.map((line) => ({
            method:
              (lang === "ar"
                ? line.method!.nameAr || line.method!.nameEn
                : line.method!.nameEn || line.method!.nameAr) ||
              paymentMethodLabel(
                line.method!.legacyValue as LegacyPaymentValue,
                lang === "ar" ? "ar" : "en",
              ),
            amount: line.amount,
            reference: line.reference?.trim() || null,
          }))
        : recordedPaid > 0
          ? [
              {
                method: paymentMethodLabel(
                  finalMethod as LegacyPaymentValue,
                  lang === "ar" ? "ar" : "en",
                ),
                account: saleAccountName ?? undefined,
                amount: recordedPaid,
                currencyCode: isForeignCurrency ? effectiveCurrency : baseCode,
                originalAmount:
                  isForeignCurrency && fxRate > 0
                    ? Math.round((recordedPaid / fxRate) * 100) / 100
                    : null,
                exchangeRate: isForeignCurrency ? fxRate : 1,
                reference: salePaymentReference,
              },
            ]
          : [];
      const invoiceDoc: InvoiceDoc = {
        title: lang === "ar" ? "فاتورة بيع" : "Sales Invoice",
        number: invoiceNumber,
        date: saleDate,
        partyLabel: lang === "ar" ? "العميل" : "Bill To",
        partyName: documentPartyName(
          activeWalkInName,
          customer?.name,
          lang === "ar" ? "عميل نقدي" : "Walk-in Customer",
        ),
        partyPhone: customer?.phone || undefined,
        warehouse: lang === "ar" ? (warehouse as any)?.name_ar || warehouse?.name : warehouse?.name,
        //
        // الاسم من الكتالوج لا من خريطة محلية.
        //
        // كانت الخريطة هنا تكتب «حوالة» و«محفظة» و«نقدًا»، بينما بقية الشاشات
        // تكتب «تحويل بنكي» و«نقدي» — فالفاتورة المطبوعة من الكاشير تسمّي
        // الطريقة بشكل يخالف سجل الفواتير لنفس العملية. الكتالوج هو المصدر
        // الوحيد الذي يضمن اسماً واحداً في كل الشاشات والمستندات.
        payment: paymentMethodLabel(finalMethod as LegacyPaymentValue, lang === "ar" ? "ar" : "en"),
        status:
          recordedRemainingDebt > 0
            ? recordedPaid > 0
              ? lang === "ar"
                ? "جزئي"
                : "Partial"
              : lang === "ar"
                ? "آجل / غير مدفوع"
                : "Unpaid"
            : lang === "ar"
              ? "مكتمل"
              : "Paid",
        currency: cur,
        subtotal,
        tax: taxTotal,
        discount: discountN,
        total,
        paid: recordedPaid,
        lines: cart.map((l) => ({
          product: l.name,
          unit: l.uom_label || undefined,
          qty: l.quantity,
          price: l.unit_price,
          total: Math.round(l.unit_price * l.quantity * (1 + l.tax_rate / 100) * 100) / 100,
        })),
        company: companySettings
          ? {
              name: companySettings.name ?? "",
              address: companySettings.address ?? undefined,
              phone: companySettings.phone ?? undefined,
              vat: companySettings.tax_number ?? undefined,
            }
          : undefined,
      };

      // Unified Success Experience (shown for both named and walk-in sales)
      const saleCustomer = customerId ? customers.find((c) => c.id === customerId) : null;
      setSaleSuccess({
        id: invoiceId,
        number: invoiceNumber,
        total,
        paid: recordedPaid,
        remaining: recordedRemainingDebt,
        currency: resolveCurrencySymbol(baseCurrency || "YER"),
        paymentCurrency:
          isForeignCurrency && recordedPaid > 0 && fxRate > 0
            ? {
                code: effectiveCurrency,
                amount: Math.round((recordedPaid / fxRate) * 100) / 100,
                rate: fxRate,
              }
            : null,
        paymentAccount: saleAccountName,
        paymentReference: salePaymentReference,
        paymentSplits: isSplitPayment
          ? splitRows.map((line) => ({
              method: line.method!.legacyValue,
              methodId: line.method!.id,
              amount: line.amount,
            }))
          : null,
        payment: {
          receiptNumber: invoiceNumber,
          date: saleDate,
          amount: recordedPaid,
          method: finalMethod,
          methodId:
            !isSplitPayment && finalMethod === selectedSingleMethod?.legacyValue
              ? selectedSingleMethod.id
              : finalMethod,
          remainingBalance: recordedRemainingDebt,
        },
        customer: saleCustomer
          ? {
              id: saleCustomer.id,
              name: saleCustomer.name,
              phone: saleCustomer.phone ?? null,
              balance: recordedRemainingDebt,
              creditLimit: saleCustomer.credit_limit ?? undefined,
              hasLedgerActivity: true,
            }
          : {
              id: customerId || "walkin",
              name: documentPartyName(
                activeWalkInName,
                selectedCustomer?.name,
                lang === "ar" ? "عميل نقدي" : "Cash Customer",
              ),
              phone: null,
              balance: 0,
            },
        invoice: {
          id: invoiceId,
          invoiceNumber,
          date: saleDate,
          subtotal,
          tax: taxTotal,
          discount: discountN,
          total,
          paid: recordedPaid,
          remaining: recordedRemainingDebt,
          status:
            recordedRemainingDebt > 0
              ? recordedPaid > 0
                ? lang === "ar"
                  ? "جزئي"
                  : "Partial"
                : lang === "ar"
                  ? "آجل / غير مدفوع"
                  : "Unpaid"
              : lang === "ar"
                ? "مكتمل"
                : "Paid",
          linesCount: cart.length,
          lines: cart.map((line) => ({
            name: line.name,
            quantity: line.quantity,
            unit: line.uom_label || null,
            total:
              Math.round(line.unit_price * line.quantity * (1 + line.tax_rate / 100) * 100) / 100,
          })),
        },
      });

      // تذكير الاستحقاق بالمتبقي الفعلي الذي سجله الخادم (بعد الرصيد الدائن).
      const reminderDraft = dueReminder;
      setDueReminder(null);
      if (reminderDraft) {
        void persistDueReminderAfterSave({
          draft: reminderDraft,
          salesInvoiceId: invoiceId,
          remaining: recordedRemainingDebt,
          sourceKind: "pos",
          sourceDocumentNumber: invoiceNumber,
          isRtl: lang === "ar",
          queryClient: reminderQueryClient,
        });
      }

      const printSettings = getUnifiedPrintSettings();
      const printOverride = printSettings.overrides.customer_invoice;
      const printBehavior = printOverride?.behavior ?? printSettings.behavior;
      const printRequest: PrintRequest = {
        documentType: "customer_invoice",
        rtl: lang === "ar",
        templateId: printOverride?.templateId,
        theme: printOverride?.theme,
        paperId: printOverride?.paperId,
        orientation: printOverride?.orientation,
        method: printOverride?.method,
        showBarcode: printOverride?.showBarcode,
        showQrCode: printOverride?.showQrCode,
        showSignatures: printOverride?.showSignatures,
        doc: {
          docType: "customer_invoice",
          title: invoiceDoc.title,
          number: invoiceDoc.number,
          date: invoiceDoc.date,
          partyLabel: invoiceDoc.partyLabel,
          partyName: invoiceDoc.partyName,
          partyPhone: invoiceDoc.partyPhone,
          warehouse: invoiceDoc.warehouse,
          payment: invoiceDoc.payment,
          status: invoiceDoc.status,
          subtotal: invoiceDoc.subtotal,
          tax: invoiceDoc.tax,
          discount: invoiceDoc.discount,
          total: invoiceDoc.total,
          paid: invoiceDoc.paid,
          balance: recordedRemainingDebt,
          currency: invoiceDoc.currency,
          currencyCode: baseCode,
          baseCurrencyCode: baseCode,
          exchangeRate: 1,
          payments: printPayments,
          notes: invoiceDoc.notes,
          company: invoiceDoc.company,
          lines: invoiceDoc.lines.map((line) => ({
            product: line.product,
            qty: line.qty,
            price: line.price,
            total: line.total,
          })),
        },
      };

      lastSalePrintRequestRef.current = printRequest;

      // Automatic printing is disabled by default; the user uses the clear Print button on the modal.
      if (printBehavior === "direct") {
        void printUnifiedDocument(printRequest);
      }

      setCart([]);
      if (activeWalkInName) {
        // الفاتورة التالية لزبون آخر: يعود الحقل للعميل النقدي، والاسم يُقترح لاحقاً.
        setWalkInName("");
        void reminderQueryClient.invalidateQueries({ queryKey: walkInNamesQueryKey("customer") });
      }
      setPaid("");
      setPaidManuallyEdited(false);
      setDiscount("");
      setNote("");
      setTransferRef("");
      setIsSplitPayment(false);
      setSplitPayments([]);
      setSaleDate(todayKey());
      await loadStock(warehouseId);
      searchRef.current?.focus();
    } catch (err: any) {
      toast.error(err.message ?? (lang === "ar" ? "فشل إصدار الفاتورة" : t("pos.checkout_failed")));
    } finally {
      setLoading(false);
    }
  }

  /**
   * openQuotation — build a READ-ONLY price quote from the current cart.
   *
   * Deliberately performs no persistence whatsoever: it does not call
   * `create_sale`, does not touch stock, customer balance or payment splits. It
   * only maps the current cart into a `quotation` document and hands it to the
   * shared print engine for preview. Closing the preview leaves the cart intact.
   */
  function openQuotation() {
    if (cart.length === 0) {
      return toast.error(lang === "ar" ? "السلة فارغة" : t("pos.cart_empty"));
    }
    const customer = customers.find((c) => c.id === customerId);
    // أسعار السلة بالعملة الأساسية؛ عند اختيار عملة أجنبية يُحوَّل العرض إليها
    // بسعر اليوم، ويطبع المحرك سعر الصرف والمعادل بالأساسية.
    const quoteBaseCode = (baseCurrency || "YER").trim().toUpperCase();
    const quoteForeign = isForeignCurrency && fxRate > 0;
    const quoteRate = quoteForeign ? fxRate : 1;
    const toQuote = (value: number) => Math.round((value / quoteRate) * 100) / 100;
    const cur = quoteForeign
      ? (selectedCurrency?.symbol ?? resolveCurrencySymbol(effectiveCurrency))
      : resolveCurrencySymbol(quoteBaseCode);
    const request: PrintRequest = {
      doc: {
        docType: "quotation",
        title: lang === "ar" ? "عرض أسعار" : "Quotation",
        // A preview marker rather than a real invoice number: nothing is stored,
        // so no document sequence is consumed.
        number: lang === "ar" ? "عرض أسعار" : "QUOTE",
        date: saleDate,
        partyLabel: lang === "ar" ? "العميل" : "Bill To",
        partyName: documentPartyName(
          activeWalkInName,
          customer?.name,
          lang === "ar" ? "عميل نقدي" : "Walk-in Customer",
        ),
        partyPhone: customer?.phone || undefined,
        warehouse:
          lang === "ar"
            ? (warehouses.find((w) => w.id === warehouseId) as any)?.name_ar ||
              warehouses.find((w) => w.id === warehouseId)?.name
            : warehouses.find((w) => w.id === warehouseId)?.name,
        status: lang === "ar" ? "عرض سعر" : "Quotation",
        currency: cur,
        currencyCode: quoteForeign ? effectiveCurrency : quoteBaseCode,
        baseCurrencyCode: quoteBaseCode,
        exchangeRate: quoteRate,
        subtotal: toQuote(subtotal),
        tax: toQuote(taxTotal),
        discount: toQuote(discountN),
        total: toQuote(total),
        paid: 0,
        balance: toQuote(total),
        notes:
          lang === "ar"
            ? "هذا عرض أسعار وليس فاتورة — الأسعار صالحة حسب الاتفاق."
            : "This is a price quotation, not an invoice.",
        lines: cart.map((l) => ({
          product: l.name,
          unit: l.uom_label || undefined,
          qty: l.quantity,
          price: toQuote(l.unit_price),
          total: toQuote(l.unit_price * l.quantity * (1 + l.tax_rate / 100)),
        })),
        company: companySettings
          ? {
              name: companySettings.name ?? "",
              address: companySettings.address ?? undefined,
              phone: companySettings.phone ?? undefined,
              vat: companySettings.tax_number ?? undefined,
            }
          : undefined,
      },
      documentType: "quotation",
      rtl: lang === "ar",
    };
    setQuoteRequest(request);
  }

  const selectClassName =
    "h-10 w-full appearance-none rounded-2xl border border-border/80 bg-surface/90 px-3.5 text-xs text-foreground outline-none transition hover:border-primary/40 focus:border-primary focus:ring-2 focus:ring-primary/20";

  /*
   * Keep the catalog and cart in the same actual workspace band on desktop.
   * If the cart sits in a higher grid row than the catalog, the basket grows
   * upward and drags the product form downward; that creates the "cart up /
   * product form down" effect. We keep both panels aligned to the same row and
   * let only their internal scroll areas flex.
   */
  return (
    <>
      {/* شريط التنقل الجانبي لصفحات قسم المبيعات — يظهر من lg لأعلى */}
      <SectionSideNav section="sales" className="pos-side-nav" />
      {/* ─── Compact Executive POS Workspace Shell ─── */}
      {/* الحشو والفجوات مصغّرة — لا تسرق مساحة من الهيدر والفوتر واللوحتين */}
      <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden bg-[radial-gradient(ellipse_at_top,_color-mix(in_oklab,var(--primary)_8%,transparent),transparent_48%)] p-0 sm:gap-1 sm:p-1 min-[800px]:grid-cols-[minmax(0,1fr)_clamp(300px,28vw,400px)] min-[800px]:grid-rows-[auto_minmax(0,1fr)]">
        {/* ─── Top Executive Command Deck ─── */}
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-1 self-start overflow-visible rounded-xl border border-border/80 bg-surface px-1.5 py-1.5 shadow-xs sm:gap-2 sm:px-3 sm:py-2 min-[800px]:hidden">
          {/* Quick Command Controls: Customer, Balance, Date, Warehouse, Service */}
          <div className="flex w-full min-w-0 flex-1 items-center gap-1 sm:gap-1.5 md:gap-2">
            {/* Customer Selector with VIP Badge */}
            <div className="flex min-w-0 flex-1 items-center gap-1 2xl:flex-none">
              <PartyPicker
                options={customers}
                value={customerId}
                onChange={setCustomerId}
                walkInName={walkInName}
                onWalkInNameChange={setWalkInName}
                lang={lang}
                label={lang === "ar" ? "العميل" : "Customer"}
                emptyLabel={t("pos.walkin")}
                kind="customer"
                className="h-10 w-full min-w-0 max-w-none flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
              />
              <button
                type="button"
                onClick={() => setNewCustomerOpen(true)}
                className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-sm transition hover:border-primary/40 hover:bg-primary/15 active:scale-95"
                title={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                aria-label={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
              >
                <UserPlus className="h-4 w-4" />
              </button>
            </div>

            {/* منتقي المستودع الموحد — أيقونة على الجوال، واسم المستودع من sm */}
            {showWarehousePicker && (
              <WarehousePicker
                options={warehouses}
                value={warehouseId}
                onChange={setWarehouseId}
                lang={lang}
                compactOnSmall
                dataFormNav={false}
                onAddNew={() => setWarehouseDialogOpen(true)}
                className="h-10 shrink-0 sm:max-w-44"
              />
            )}
            <div className="flex shrink-0 items-center gap-1 2xl:contents">
              {/* Invoice Date */}
              <PosDatePicker
                value={saleDate}
                onChange={setSaleDate}
                lang={lang}
                label={lang === "ar" ? "تاريخ الفاتورة" : "Invoice date"}
                responsive
                className="pos-date-responsive w-9 min-[780px]:w-[180px]"
                controlClassName="!min-w-0"
              />
              <FiscalLockHint date={saleDate} isArabic={lang === "ar"} className="ms-0" />
              <PosSessionChip
                isAr={lang === "ar"}
                defaultCashboxId={defaultCashbox?.id ?? null}
                compact
              />

              {catalogConfig.enableBarcode &&
                (isDesktop && !isTouchDevice ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !barcodeReaderEnabled;
                      setBarcodeReaderEnabled(next);
                      localStorage.setItem("pos_barcode_reader_enabled", String(next));
                    }}
                    aria-pressed={barcodeReaderEnabled}
                    title={
                      lang === "ar"
                        ? barcodeReaderEnabled
                          ? "إيقاف قارئ الباركود"
                          : "تفعيل قارئ الباركود"
                        : barcodeReaderEnabled
                          ? "Disable barcode reader"
                          : "Enable barcode reader"
                    }
                    className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 transition xl:w-auto xl:px-3 ${barcodeReaderEnabled ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" : "border-border bg-surface text-muted-foreground"}`}
                  >
                    <Barcode className="h-4 w-4" />
                    <span className="hidden text-[11px] font-semibold lg:inline">
                      {lang === "ar" ? "قارئ" : "Reader"}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={openCameraScan}
                    aria-pressed={inlineScanOpen}
                    title={lang === "ar" ? "مسح بالكاميرا" : "Scan with camera"}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 text-primary transition hover:bg-primary/20 xl:w-auto xl:px-3"
                  >
                    <ScanBarcode className="h-4 w-4" />
                    <span className="hidden text-[11px] font-semibold lg:inline">
                      {lang === "ar" ? "مسح" : "Scan"}
                    </span>
                  </button>
                ))}

              {/* Page Guide */}
              <PageGuideButton config={posGuideConfig} className="!size-8 shrink-0 sm:!size-9" />
            </div>
          </div>
        </header>

        {/* ─── Main Content Split: Products Catalog (Desktop) & Cart (All) ─── */}
        <div className="grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)] items-stretch gap-0 sm:gap-2 min-[800px]:contents">
          {/* ─── Products Panel (Desktop & Tablet) ─── */}
          {isDesktop && (
            <div className="pos-catalog-panel flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface/95 p-1.5 shadow-sm ring-1 ring-background/40 sm:rounded-3xl sm:p-2 min-[800px]:col-start-1 min-[800px]:row-start-2">
              <div className="mb-1.5 rounded-xl border border-border/70 bg-surface/90 p-1.5 shadow-sm sm:rounded-2xl sm:p-2">
                <div className="pos-sale-context flex min-w-0 items-center gap-1.5">
                  <div className="min-w-[170px] flex-1">
                    <div className="mb-1 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground min-[1200px]:block">
                      {lang === "ar" ? "البيانات الأساسية" : "Sale context"}
                    </div>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <PartyPicker
                        options={customers}
                        value={customerId}
                        onChange={setCustomerId}
                        walkInName={walkInName}
                        onWalkInNameChange={setWalkInName}
                        lang={lang}
                        label={lang === "ar" ? "العميل" : "Customer"}
                        emptyLabel={t("pos.walkin")}
                        kind="customer"
                        className="h-10 w-full min-w-0 max-w-none flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                      />
                      <button
                        type="button"
                        onClick={() => setNewCustomerOpen(true)}
                        className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-sm transition hover:border-primary/40 hover:bg-primary/15 active:scale-95"
                        title={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                        aria-label={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                      >
                        <UserPlus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="self-end">
                    <PosSessionChip
                      isAr={lang === "ar"}
                      defaultCashboxId={defaultCashbox?.id ?? null}
                    />
                  </div>

                  {showWarehousePicker && (
                    <div className="pos-warehouse-control self-end">
                      <WarehousePicker
                        options={warehouses}
                        value={warehouseId}
                        onChange={setWarehouseId}
                        lang={lang}
                        dataFormNav={false}
                        onAddNew={() => setWarehouseDialogOpen(true)}
                        className="h-10"
                      />
                    </div>
                  )}

                  <div className="pos-sale-date min-w-0 shrink">
                    <div className="mb-1 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground min-[1200px]:block">
                      {lang === "ar" ? "تاريخ البيع" : "Invoice date"}
                    </div>
                    <PosDatePicker
                      value={saleDate}
                      onChange={setSaleDate}
                      lang={lang}
                      label={lang === "ar" ? "تاريخ الفاتورة" : "Invoice date"}
                      responsive
                      className="pos-date-responsive w-full min-w-[36px]"
                      controlClassName="!min-w-0"
                    />
                  </div>

                  <div className="pos-context-actions flex items-center gap-1.5 self-end pb-1 xl:pb-0">
                    {catalogConfig.enableBarcode &&
                      (isDesktop && !isTouchDevice ? (
                        <button
                          type="button"
                          onClick={() => {
                            const next = !barcodeReaderEnabled;
                            setBarcodeReaderEnabled(next);
                            localStorage.setItem("pos_barcode_reader_enabled", String(next));
                          }}
                          aria-pressed={barcodeReaderEnabled}
                          title={
                            lang === "ar"
                              ? barcodeReaderEnabled
                                ? "إيقاف قارئ الباركود"
                                : "تفعيل قارئ الباركود"
                              : barcodeReaderEnabled
                                ? "Disable barcode reader"
                                : "Enable barcode reader"
                          }
                          className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 transition ${barcodeReaderEnabled ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" : "border-border bg-surface text-muted-foreground"}`}
                        >
                          <Barcode className="h-4 w-4" />
                          <span className="text-[11px] font-semibold">
                            {lang === "ar" ? "باركود" : "Barcode"}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={openCameraScan}
                          title={lang === "ar" ? "مسح بالكاميرا" : "Scan with camera"}
                          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 text-primary transition hover:bg-primary/20"
                        >
                          <ScanBarcode className="h-4 w-4" />
                          <span className="text-[11px] font-semibold">
                            {lang === "ar" ? "باركود" : "Scan"}
                          </span>
                        </button>
                      ))}

                    <PageGuideButton config={posGuideConfig} className="!size-9 shrink-0" />
                  </div>
                </div>
              </div>

              <RecordsToolbar
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder={
                  lang === "ar"
                    ? "ابحث باسم المنتج أو الرمز أو امسح الباركود (F2)"
                    : "Search by product name or SKU, or scan barcode (F2)"
                }
                resultCount={filtered.length}
                resultCountText={
                  !catalogComplete
                    ? lang === "ar"
                      ? `${filtered.length} مطابقة • ${products.length} محمّل`
                      : `${filtered.length} matches • ${products.length} loaded`
                    : visibleFiltered.length < filtered.length
                      ? `${visibleFiltered.length} / ${filtered.length}`
                      : String(filtered.length)
                }
                searchLoading={!catalogComplete}
                searchRef={searchRef}
                documentFinder
                onSearchKeyDown={handleScan}
                activeFilterCount={activeFiltersCount}
                onFilterOpen={() => setFilterOpen(true)}
                onClearFilters={resetFilters}
                filterLabel={lang === "ar" ? "فلترة" : "Filter"}
                onSortOpen={() => setSortOpen(true)}
                sortActive={catalogSort !== "name_asc"}
                sortLabel={lang === "ar" ? "ترتيب" : "Sort"}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                viewModes={["cards", "list", "table"]}
                viewModeCycle
                sticky={false}
                className="mb-2.5"
              />
              <RecordsSortPanel
                open={sortOpen}
                onClose={() => setSortOpen(false)}
                options={[
                  { value: "name_asc", label: lang === "ar" ? "الاسم: أ إلى ي" : "Name: A to Z" },
                  { value: "name_desc", label: lang === "ar" ? "الاسم: ي إلى أ" : "Name: Z to A" },
                  {
                    value: "price_asc",
                    label: lang === "ar" ? "السعر: الأقل أولاً" : "Price: low to high",
                  },
                  {
                    value: "price_desc",
                    label: lang === "ar" ? "السعر: الأعلى أولاً" : "Price: high to low",
                  },
                  {
                    value: "stock_asc",
                    label: lang === "ar" ? "المخزون: الأقل أولاً" : "Stock: low to high",
                  },
                  {
                    value: "stock_desc",
                    label: lang === "ar" ? "المخزون: الأعلى أولاً" : "Stock: high to low",
                  },
                ]}
                value={catalogSort}
                onSubmit={(value) => {
                  setCatalogSort(value || "name_asc");
                  setSortOpen(false);
                }}
              />

              {/* Quick Category Chips Bar */}
              {categories.length > 0 && (
                <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("")}
                    className={`h-7 shrink-0 rounded-lg px-2.5 text-xs font-medium transition ${
                      selectedCategory === ""
                        ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                        : "bg-surface border border-border/80 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    {lang === "ar" ? "الكل" : "All"} ({products.length})
                  </button>
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCategory((prev) => (prev === c.id ? "" : c.id))}
                      className={`h-7 shrink-0 rounded-lg px-2.5 text-xs font-medium transition ${
                        selectedCategory === c.id
                          ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                          : "bg-surface border border-border/80 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                      }`}
                    >
                      {lang === "ar" ? c.name_ar || c.name : c.name || c.name_ar}
                    </button>
                  ))}
                </div>
              )}

              {/* نموذج الفلترة الموحد (VortexFilterSheet) — نفس شيت السجلات في كل الشاشات */}
              <RecordsFilterPanel
                open={filterOpen}
                onClose={() => setFilterOpen(false)}
                definitions={catalogFilterDefinitions}
                values={catalogFilterValues}
                onSubmit={applyCatalogFilters}
                title={lang === "ar" ? "فلترة الفهرس" : "Catalog filters"}
              />

              {/* ─── Product Catalog Body: Three Distinct View Modes ─── */}
              <div ref={catalogScrollRootRef} className="min-h-0 flex-1 overflow-y-auto pr-1 pb-2">
                {catalogLoading ? (
                  /* ─── أنيقة skeleton تظهر لحظة فتح الشاشة بدل الفراغ ─── */
                  <CatalogSkeleton viewMode={viewMode} />
                ) : filtered.length === 0 ? (
                  <div className="grid place-items-center py-20 text-center text-sm text-muted-foreground">
                    <div className="grid h-14 w-14 place-items-center rounded-2xl border border-border bg-surface mb-3 shadow-xs">
                      <ScanBarcode className="h-7 w-7 opacity-60 text-primary" />
                    </div>
                    <div className="font-bold text-foreground">{t("pos.no_products")}</div>
                    <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                      {lang === "ar"
                        ? "لم يتم العثور على أي منتج يطابق معايير البحث أو التصفية الحالية"
                        : "No products matched your current search or filter criteria"}
                    </p>
                    {activeFiltersCount > 0 && (
                      <button
                        onClick={resetFilters}
                        className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary underline underline-offset-4 hover:opacity-80"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {lang === "ar" ? "إلغاء التصفية وإظهار الكل" : "Clear filters and show all"}
                      </button>
                    )}
                  </div>
                ) : viewMode === "cards" ? (
                  /* ─── Mode 1: Luxury Grid Cards ─── */
                  <div className="pos-product-grid grid gap-2.5">
                    {visibleFiltered.map((p) => {
                      const stock = stockMap[p.id] ?? 0;
                      const saleUom = getDefaultSaleUom(p);
                      const stockInSaleUnit = stock / Math.max(saleUom.factor_to_base, 0.000000001);
                      const stockKnown =
                        Boolean(warehouseId) && stockLoadedWarehouseId === warehouseId;
                      const isService =
                        p.is_service === true ||
                        p.item_nature === "SERVICE" ||
                        p.item_class === "SERVICE";
                      const low = stockKnown && !isService && stock <= 0;
                      const catLabel =
                        lang === "ar"
                          ? p.category?.name_ar || p.category?.name
                          : p.category?.name || p.category?.name_ar;
                      const unitLabel =
                        lang === "ar"
                          ? p.unit?.name_ar || p.unit?.name || p.unit?.short_name || ""
                          : p.unit?.short_name || p.unit?.name || p.unit?.name_ar || "";
                      const decompSegments = decomposeStock(
                        stock,
                        p.sale_uoms || [],
                        unitLabel || (lang === "ar" ? "حبة" : "unit"),
                      );
                      const decompText = formatDecomposed(decompSegments, lang);
                      const originLabel =
                        lang === "ar"
                          ? p.origin?.name_ar || p.origin?.name
                          : p.origin?.name || p.origin?.name_ar;
                      const qualityLabel =
                        lang === "ar"
                          ? p.quality?.name_ar || p.quality?.name
                          : p.quality?.name || p.quality?.name_ar;
                      const compats = productCompatMap.get(p.id) || [];
                      const uniqueMakes = Array.from(
                        new Set(compats.map((c) => c.makeName).filter(Boolean)),
                      );

                      return (
                        <button
                          key={p.id}
                          onClick={() => selectPosProduct(p)}
                          aria-label={
                            low && !allowNegativeSales
                              ? `${lang === "ar" ? "نفد المخزون" : "Out of stock"}: ${p.name_ar || p.name}`
                              : undefined
                          }
                          className={`group relative flex flex-col items-start justify-between gap-2 rounded-2xl border p-2.5 text-start transition-all duration-150 hover:shadow-md active:scale-[0.98] ${
                            low
                              ? allowNegativeSales
                                ? "border-amber-500/50 bg-gradient-to-b from-card to-amber-500/[0.07] hover:border-amber-500"
                                : "border-destructive/55 bg-gradient-to-b from-card to-destructive/[0.07] hover:border-destructive"
                              : "border-border/80 bg-white hover:border-primary/50 dark:bg-card"
                          }`}
                        >
                          {/* شريط نفاد المخزون أنيق أعلى البطاقة — بدل تعتيم كامل يخفي المحتوى */}
                          {low && (
                            <span
                              className={`absolute end-2 top-2 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold ${allowNegativeSales ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300" : "border-destructive/35 bg-destructive/15 text-destructive"}`}
                            >
                              <PackageX className="size-2.5" aria-hidden />
                              {allowNegativeSales
                                ? lang === "ar"
                                  ? "بيع بالسالب"
                                  : "Negative sale allowed"
                                : lang === "ar"
                                  ? "نفد — اضغط للتنبيه"
                                  : "Out — click for notice"}
                            </span>
                          )}
                          <div className="w-full">
                            {/* Tags Strip */}
                            <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[10px] leading-none">
                              {/* Quality */}
                              {catalogConfig.enableQualityGrades && qualityLabel && (
                                <span
                                  className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-bold border ${
                                    qualityLabel.includes("أصلي") ||
                                    qualityLabel.toLowerCase().includes("genuine") ||
                                    qualityLabel.toLowerCase().includes("oem")
                                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                                      : "bg-surface-2 text-foreground/80 border-border/70"
                                  }`}
                                >
                                  <span>{qualityLabel}</span>
                                </span>
                              )}

                              {/* Origin */}
                              {catalogConfig.enableOrigins && originLabel && (
                                <span className="inline-flex items-center gap-0.5 rounded border border-border/60 bg-surface px-1 py-0.5 text-muted-foreground font-medium">
                                  <span>{originLabel}</span>
                                </span>
                              )}

                              {/* Brand / Category */}
                              {catalogConfig.enableBrands && p.brand ? (
                                <span className="inline-flex items-center rounded border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-primary font-semibold truncate max-w-[85px]">
                                  {lang === "ar"
                                    ? p.brand.name_ar || p.brand.name
                                    : p.brand.name || p.brand.name_ar}
                                </span>
                              ) : catLabel ? (
                                <span className="inline-flex items-center rounded bg-surface-2 px-1.5 py-0.5 text-muted-foreground truncate max-w-[85px]">
                                  {catLabel}
                                </span>
                              ) : null}

                              {/* Vehicle Fitment */}
                              {catalogConfig.enableMakesAndModels && compats.length > 0 && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-sky-700 dark:text-sky-300 font-semibold truncate max-w-[120px]"
                                  title={compats
                                    .map((c) => `${c.makeName} - ${c.modelName}`)
                                    .join(" | ")}
                                >
                                  <span>
                                    🏍️ {uniqueMakes[0] || compats[0].makeName}{" "}
                                    {compats.length > 1
                                      ? `(+${compats.length - 1})`
                                      : compats[0].modelName}
                                  </span>
                                </span>
                              )}
                            </div>

                            {/* Product Name */}
                            <div className="line-clamp-2 text-xs sm:text-sm font-bold text-foreground group-hover:text-primary transition-colors leading-snug">
                              {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                            </div>
                          </div>

                          {/* Price & Stock */}
                          <div className="mt-2 flex w-full items-center justify-between border-t border-border/40 pt-1.5">
                            <span
                              className={`text-xs sm:text-sm font-black font-mono [unicode-bidi:isolate] ${low ? "text-muted-foreground" : "text-primary"}`}
                            >
                              {displayMoney(saleUom.sale_price)}
                            </span>
                            <span
                              title={unitLabel ? `${stock} ${unitLabel}` : undefined}
                              className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-semibold ${
                                low
                                  ? allowNegativeSales
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "border border-destructive/35 bg-destructive/10 text-destructive"
                                  : !stockKnown
                                    ? "bg-muted text-muted-foreground"
                                    : stock <= 5
                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                      : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {!stockKnown && !isService
                                ? lang === "ar"
                                  ? "جارٍ التحقق…"
                                  : "Checking…"
                                : low
                                  ? "0"
                                  : decompText}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : viewMode === "list" ? (
                  /* ─── Mode 2: Compact Cashier List ─── */
                  <div className="space-y-1.5">
                    {visibleFiltered.map((p) => {
                      const stock = stockMap[p.id] ?? 0;
                      const saleUom = getDefaultSaleUom(p);
                      const stockKnown =
                        Boolean(warehouseId) && stockLoadedWarehouseId === warehouseId;
                      const isService =
                        p.is_service === true ||
                        p.item_nature === "SERVICE" ||
                        p.item_class === "SERVICE";
                      const low = stockKnown && !isService && stock <= 0;
                      const catLabel =
                        lang === "ar"
                          ? p.category?.name_ar || p.category?.name
                          : p.category?.name || p.category?.name_ar;
                      const unitLabel =
                        lang === "ar"
                          ? p.unit?.name_ar || p.unit?.name || p.unit?.short_name || ""
                          : p.unit?.short_name || p.unit?.name || p.unit?.name_ar || "";
                      const decompSegments = decomposeStock(
                        stock,
                        p.sale_uoms || [],
                        unitLabel || (lang === "ar" ? "حبة" : "unit"),
                      );
                      const decompText = formatDecomposed(decompSegments, lang);

                      return (
                        <div
                          key={p.id}
                          className={`group flex items-center justify-between gap-2.5 rounded-xl border bg-white p-2 transition-all hover:shadow-xs dark:bg-card ${low ? (allowNegativeSales ? "border-amber-500/45 hover:border-amber-500" : "border-destructive/50 hover:border-destructive") : "border-border/70 hover:border-primary/50"}`}
                        >
                          {/* Code / Barcode */}
                          {(p.barcode || p.sku) && (
                            <span className="hidden sm:inline-block rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground shrink-0">
                              {p.barcode || p.sku}
                            </span>
                          )}

                          {/* Name & Category */}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                              {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                              {catLabel && (
                                <span className="truncate max-w-[120px]">{catLabel}</span>
                              )}
                              {p.brand && (
                                <span className="text-primary font-medium truncate max-w-[100px]">
                                  {lang === "ar" ? p.brand.name_ar || p.brand.name : p.brand.name}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Stock */}
                          <div className="shrink-0 text-end">
                            <span
                              title={unitLabel ? `${stock} ${unitLabel}` : undefined}
                              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                low
                                  ? allowNegativeSales
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-destructive/15 text-destructive"
                                  : !stockKnown
                                    ? "bg-muted text-muted-foreground"
                                    : stock <= 5
                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                      : "bg-muted/70 text-muted-foreground"
                              }`}
                            >
                              {!stockKnown && !isService
                                ? lang === "ar"
                                  ? "جارٍ التحقق…"
                                  : "Checking…"
                                : low
                                  ? allowNegativeSales
                                    ? lang === "ar"
                                      ? "نفد · بيع سالب"
                                      : "Out · negative sale"
                                    : lang === "ar"
                                      ? "نفد"
                                      : "Out"
                                  : decompText}
                            </span>
                          </div>

                          {/* Price */}
                          <div className="shrink-0 text-end font-mono text-xs sm:text-sm font-extrabold text-primary min-w-[4.5rem] [unicode-bidi:isolate]">
                            {displayMoney(saleUom.sale_price)}
                          </div>

                          {/* Quick Add Button */}
                          <button
                            type="button"
                            onClick={() => selectPosProduct(p)}
                            className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg transition active:scale-90 ${low && !allowNegativeSales ? "bg-destructive/10 text-destructive hover:bg-destructive hover:text-white" : "bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground"}`}
                            title={
                              low && !allowNegativeSales
                                ? lang === "ar"
                                  ? "نفد المخزون — اضغط للتنبيه"
                                  : "Out of stock — click for notice"
                                : t("pos.add_to_cart")
                            }
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* ─── Mode 3: High Density Classic Table ─── */
                  <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs">
                    <table className="w-full text-start text-xs">
                      <thead>
                        <tr className="border-b border-border/80 bg-muted/50 text-[11px] font-bold text-muted-foreground">
                          {(
                            [
                              {
                                key: "code",
                                label: lang === "ar" ? "الباركود / الرمز" : "Barcode / SKU",
                                align: "start",
                              },
                              {
                                key: "name",
                                label: lang === "ar" ? "اسم المنتج" : "Product Name",
                                align: "start",
                              },
                              {
                                key: "category",
                                label: lang === "ar" ? "التصنيف والماركة" : "Category & Brand",
                                align: "start",
                              },
                              {
                                key: "stock",
                                label: lang === "ar" ? "المتوفر" : "Stock",
                                align: "center",
                              },
                              {
                                key: "price",
                                label: lang === "ar" ? "سعر البيع" : "Price",
                                align: "end",
                              },
                            ] as const
                          ).map((column) => {
                            const active = catalogTableSort.key === column.key;
                            const sortLabel = active
                              ? catalogTableSort.direction === "asc"
                                ? lang === "ar"
                                  ? "تصاعدي"
                                  : "ascending"
                                : lang === "ar"
                                  ? "تنازلي"
                                  : "descending"
                              : lang === "ar"
                                ? "غير مرتب"
                                : "not sorted";
                            return (
                              <th
                                key={column.key}
                                aria-sort={
                                  active
                                    ? catalogTableSort.direction === "asc"
                                      ? "ascending"
                                      : "descending"
                                    : "none"
                                }
                                className={`py-2 px-3 ${column.align === "end" ? "text-end" : column.align === "center" ? "text-center" : "text-start"}`}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCatalogTableSort((current) => ({
                                      key: column.key,
                                      direction:
                                        current.key === column.key && current.direction === "asc"
                                          ? "desc"
                                          : "asc",
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-full px-1.5 py-1 transition hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                                  title={`${column.label} · ${sortLabel}`}
                                >
                                  {column.label}
                                  {active ? (
                                    catalogTableSort.direction === "asc" ? (
                                      <ArrowUp className="size-3 text-primary" aria-hidden />
                                    ) : (
                                      <ArrowDown className="size-3 text-primary" aria-hidden />
                                    )
                                  ) : (
                                    <ArrowDownUp className="size-3 opacity-40" aria-hidden />
                                  )}
                                </button>
                              </th>
                            );
                          })}
                          <th className="py-2 px-3 text-center">
                            {lang === "ar" ? "إجراء" : "Action"}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {visibleTableRows.map((p) => {
                          const stock = stockMap[p.id] ?? 0;
                          const saleUom = getDefaultSaleUom(p);
                          const stockKnown =
                            Boolean(warehouseId) && stockLoadedWarehouseId === warehouseId;
                          const isService =
                            p.is_service === true ||
                            p.item_nature === "SERVICE" ||
                            p.item_class === "SERVICE";
                          const low = stockKnown && !isService && stock <= 0;
                          const catLabel =
                            lang === "ar"
                              ? p.category?.name_ar || p.category?.name
                              : p.category?.name || p.category?.name_ar;
                          const unitLabel =
                            lang === "ar"
                              ? p.unit?.name_ar || p.unit?.name || p.unit?.short_name || ""
                              : p.unit?.short_name || p.unit?.name || p.unit?.name_ar || "";
                          const decompSegments = decomposeStock(
                            stock,
                            p.sale_uoms || [],
                            unitLabel || (lang === "ar" ? "حبة" : "unit"),
                          );
                          const decompText = formatDecomposed(decompSegments, lang);

                          return (
                            <tr
                              key={p.id}
                              onClick={() => selectPosProduct(p)}
                              className={`cursor-pointer transition hover:bg-primary/[0.04] ${low ? (allowNegativeSales ? "bg-amber-500/[0.04]" : "bg-destructive/[0.04]") : ""}`}
                            >
                              <td className="py-2 px-3 font-mono text-[11px] text-muted-foreground">
                                {p.barcode || p.sku || "—"}
                              </td>
                              <td className="py-2 px-3 font-semibold text-foreground">
                                {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                              </td>
                              <td className="py-2 px-3 text-muted-foreground">
                                {catLabel || "—"}
                                {p.brand &&
                                  ` · ${lang === "ar" ? p.brand.name_ar || p.brand.name : p.brand.name}`}
                              </td>
                              <td className="py-2 px-3 text-center font-mono font-semibold">
                                <span
                                  title={unitLabel ? `${stock} ${unitLabel}` : undefined}
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] ${
                                    low
                                      ? allowNegativeSales
                                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                        : "bg-destructive/15 text-destructive"
                                      : !stockKnown
                                        ? "bg-muted text-muted-foreground"
                                        : stock <= 5
                                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                          : "bg-muted/70 text-foreground"
                                  }`}
                                >
                                  {!stockKnown && !isService
                                    ? lang === "ar"
                                      ? "جارٍ التحقق…"
                                      : "Checking…"
                                    : low
                                      ? allowNegativeSales
                                        ? lang === "ar"
                                          ? "نفد · بيع سالب"
                                          : "Out · negative sale"
                                        : lang === "ar"
                                          ? "نفد"
                                          : "Out"
                                      : decompText}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-end font-mono font-bold text-primary [unicode-bidi:isolate]">
                                {displayMoney(saleUom.sale_price)}
                              </td>
                              <td className="py-2 px-3 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    selectPosProduct(p);
                                  }}
                                  className={`inline-grid h-6 w-6 place-items-center rounded-md active:scale-90 transition ${low && !allowNegativeSales ? "bg-destructive/10 text-destructive hover:bg-destructive hover:text-white" : "bg-primary/10 text-primary hover:bg-primary hover:text-primary-foreground"}`}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Sentinel for infinite scroll loading next 60 items */}
                {visibleFiltered.length < filtered.length && (
                  <div
                    ref={catalogScrollSentinelRef}
                    className="py-3 text-center text-xs text-muted-foreground flex items-center justify-center gap-2"
                  >
                    <span className="inline-block h-2 w-2 rounded-full bg-primary animate-ping" />
                    <span>
                      {lang === "ar"
                        ? `عرض ${visibleFiltered.length} من أصل ${filtered.length} صنف (مرر لتحميل المزيد)`
                        : `Showing ${visibleFiltered.length} of ${filtered.length} items (scroll for more)`}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ─── Cart Panel (Primary Workspace on All Devices) ─── */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-primary/20 bg-surface p-1.5 shadow-xl ring-1 ring-border/50 sm:p-2 min-[800px]:col-start-2 min-[800px]:row-start-2">
            {/* Cart Header */}
            <div className="mb-1 flex shrink-0 items-center justify-between border-b border-border/60 px-1 pb-1.5">
              <div className="flex items-center gap-2">
                <div className="grid size-7 place-items-center rounded-full bg-primary/10 text-primary">
                  <ShoppingCart className="h-4 w-4" />
                </div>
                <h2 className="flex items-center gap-2 text-xs sm:text-sm font-bold text-foreground">
                  <span>{t("pos.cart")}</span>
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-mono font-extrabold text-primary">
                    {cart.length} {lang === "ar" ? "أصناف" : "items"}
                  </span>
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={startSplitPayment}
                  disabled={cart.length === 0 || supportedSplitMethods.length === 0}
                  aria-pressed={isSplitPayment}
                  aria-label={lang === "ar" ? "الدفع بأكثر من طريقة" : "Split payment"}
                  title={
                    lang === "ar"
                      ? "توزيع قيمة الفاتورة على أكثر من طريقة دفع"
                      : "Split the invoice across multiple payment methods"
                  }
                  className={`grid size-8 place-items-center rounded-full border transition disabled:opacity-40 ${isSplitPayment ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-primary/10 hover:text-primary"}`}
                >
                  <Layers className="size-4" />
                </button>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setIsSplitPayment(false);
                      setSplitPayments([]);
                    }}
                    className="grid size-8 shrink-0 place-items-center rounded-full border border-destructive/20 text-destructive transition hover:bg-destructive/10 active:scale-95"
                    title={lang === "ar" ? "تفريغ سلة المبيعات" : "Clear Cart"}
                    aria-label={lang === "ar" ? "تفريغ سلة المبيعات" : "Clear Cart"}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {!isDesktop && catalogConfig.enableBarcode && (
                  <button
                    type="button"
                    onClick={() => setInlineScanOpen((v) => !v)}
                    aria-pressed={inlineScanOpen}
                    className={`grid size-8 shrink-0 place-items-center rounded-full border transition active:scale-95 ${inlineScanOpen ? "border-emerald-500/40 bg-emerald-500 text-white" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"}`}
                    title={lang === "ar" ? "مسح الباركود بالكاميرا" : "Scan barcodes with camera"}
                    aria-label={
                      lang === "ar" ? "مسح الباركود بالكاميرا" : "Scan barcodes with camera"
                    }
                  >
                    <ScanBarcode className="h-3.5 w-3.5" />
                  </button>
                )}
                {!isDesktop && (
                  <button
                    type="button"
                    onClick={() => setMobilePickerOpen(true)}
                    className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm active:scale-95"
                    title={t("pos.add_product")}
                    aria-label={t("pos.add_product")}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Product rows scroll while payment controls stay anchored below. */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-0.5 pb-2">
              <div className="space-y-1">
                {cart.length === 0 ? (
                  <div className="grid place-items-center py-12 text-center text-muted-foreground">
                    <div className="grid h-12 w-12 place-items-center rounded-2xl border border-border bg-muted/40 mb-2">
                      <ShoppingCart className="h-6 w-6 opacity-40 text-primary" />
                    </div>
                    <div className="text-xs font-bold text-foreground">
                      {lang === "ar" ? "سلة المبيعات فارغة" : "Cart is empty"}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {isDesktop
                        ? lang === "ar"
                          ? "اختر من الفهرس أو امسح الباركود لإضافة الأصناف"
                          : "Click products from catalogue or scan barcode"
                        : lang === "ar"
                          ? "اضغط على زر إضافة منتج للبحث والإضافة"
                          : "Tap add product to search"}
                    </p>
                    {!isDesktop && (
                      <button
                        type="button"
                        onClick={() => setMobilePickerOpen(true)}
                        className="mt-3 grid size-10 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm active:scale-95"
                        title={t("pos.add_product")}
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ) : (
                  cart.map((l) => (
                    <CartLineRow
                      key={l.line_id}
                      line={{
                        id: l.line_id,
                        name: l.name,
                        quantity: l.quantity,
                        unitPrice: l.unit_price,
                        taxRate: l.tax_rate,
                        isService: l.is_service,
                        unboundedQuantity: allowNegativeSales,
                        priceEditable: true,
                        unitId: l.uom_id ?? l.sale_uoms?.[0]?.unit_id,
                        unit: l.uom_label,
                        unitOptions: l.sale_uoms?.map((uom) => ({
                          id: uom.unit_id,
                          label: uom.label,
                        })),
                        quantityStep: Math.max(1, Math.round(l.quantity_increment ?? 1)),
                        priceModified:
                          l.base_price != null &&
                          Math.round(l.base_price * 100) !== Math.round(l.unit_price * 100),
                        stock: l.is_service
                          ? undefined
                          : Math.max(
                              0,
                              ((stockMap[l.product_id] ?? 0) -
                                cart
                                  .filter(
                                    (other) =>
                                      other.product_id === l.product_id &&
                                      other.line_id !== l.line_id,
                                  )
                                  .reduce(
                                    (sum, other) => sum + other.quantity * (other.uom_factor ?? 1),
                                    0,
                                  )) /
                                (l.uom_factor ?? 1),
                            ),
                      }}
                      labels={{
                        price: t("pos.price"),
                        quantity: t("common.qty"),
                        remove: t("common.delete"),
                        priceModified: t("pos.price_override"),
                        stockLabel: t("pos.stock_available"),
                      }}
                      formatMoney={money}
                      onQuantityCommit={(next) => setQty(l.line_id, next)}
                      onPriceChange={(next) => setPrice(l.line_id, next)}
                      onUnitChange={(unitId) => changeLineUom(l.line_id, unitId)}
                      onRemove={() => setCart((c) => c.filter((x) => x.line_id !== l.line_id))}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Fixed payment, totals, and note footer */}
            {/* data-form-nav-scope: the counter's keyboard order. Tab and Enter
                walk method → reference → paid → discount → note → pay, so no
                mouse is needed. See src/lib/keyboard/form-navigation.ts. */}
            {inlineScanOpen && !isDesktop && (
              <InlineBarcodeScanner
                onClose={() => setInlineScanOpen(false)}
                onDetected={scanFromCamera}
                summary={`${cart.length} ${lang === "ar" ? "أصناف" : "items"} · ${displayMoney(total)}`}
              />
            )}
            <div
              ref={posFormScopeRef}
              data-form-nav-scope
              data-form-nav-before="[data-party-picker]"
              data-form-nav-submit=""
              className={`${inlineScanOpen && !isDesktop ? "hidden " : ""}max-h-[56dvh] shrink-0 space-y-1.5 overflow-y-auto overscroll-contain border-t border-border/70 bg-surface/95 pt-2 pr-0.5`}
            >
              {/* ─── Payment & Summary Section ─── */}
              <div className="grid min-w-0 grid-cols-2 items-start gap-1.5">
                <PosLabeledField
                  label={lang === "ar" ? "عملة الدفع" : "Payment currency"}
                  icon={<DollarSign className="size-3" />}
                  className="order-3 col-span-2"
                >
                  <CurrencySelect
                    value={effectiveCurrency}
                    onChange={handlePaymentCurrencyChange}
                    baseCurrency={baseCurrency}
                    rateDate={saleDate}
                    disabled={loading}
                    size="sm"
                    label={lang === "ar" ? "عملة الدفع" : "Payment currency"}
                  />
                  {paymentVesselMismatch && singleVessel ? (
                    <p
                      role="alert"
                      className="mt-1 text-[11px] font-semibold leading-snug text-destructive"
                    >
                      {vesselCurrencyMismatchMessage(lang, singleVessel, effectiveCurrency)}
                    </p>
                  ) : null}
                </PosLabeledField>
                <div className="order-first flex min-w-0 flex-col gap-1">
                  <span className="truncate text-[10px] font-semibold leading-none text-muted-foreground">
                    {lang === "ar" ? "طريقة الدفع" : "Payment method"}
                  </span>
                  {/*
                    المنتقي مرئي دائمًا، حتى في وضع التوزيع — الخيار داخل القائمة،
                    والحقل نفسه يحمل ملخص التوزيع. لا شريط حالة ولا زر مستقل.
                  */}
                  <DynamicPaymentSelector
                    context="pos"
                    value={paymentMethod}
                    settlement={settlement}
                    onSettlementChange={(next) => {
                      setSettlement(next);
                      //
                      // حقل المرجع الوحيد في الشاشة يرسمه المنتقي. وكان في
                      // نقطة البيع حقلًا ثانيًا مستقلًا يكتب `transferRef`،
                      // فيظهر رقمان مرجعيان لطريقة واحدة. الآن يقرأ `transferRef`
                      // من نفس حالة التسوية، فيبقى التحقق من الإرسال كما هو
                      // بلا حقل مكرر.
                      setTransferRef(next.reference ?? "");
                    }}
                    compact
                    onChange={(method) => {
                      setIsSplitPayment(false);
                      setSplitPayments([]);
                      setPaymentMethod(method);
                      setSettlement((current) => ({ ...current, method }));
                      setPaid(method === "credit" ? "0" : "");
                      setPaidManuallyEdited(false);
                    }}
                    disabled={loading}
                    className="col-span-1 sm:col-span-2"
                    settlementClassName="w-[calc(200%+0.375rem)]"
                    /*
                          «توزيع الدفع» خيار داخل القائمة، لا زرًّا مستقلًا أسفل الحقل.
                          في وضع التوزيع تُبقى القائمة متاحة («رجوع»)، فلا حاجة لزر
                          ثالث لإلغاء التوزيع.
                        */
                    onChooseSplit={startSplitPayment}
                    isSplitMode={isSplitPayment}
                    splitSummary={
                      isSplitPayment
                        ? `${splitPayments.filter((l) => Number(l.amount) > 0).length} ${
                            lang === "ar" ? "طرق" : "methods"
                          }`
                        : undefined
                    }
                  />
                </div>
                {isSplitPayment ? (
                  <PosLabeledField
                    label={lang === "ar" ? "المبلغ المدفوع" : "Amount paid"}
                    icon={<Wallet className="size-3" />}
                    emphasis
                  >
                    <div className="flex h-9 min-w-0 items-center truncate rounded-xl border border-primary/25 bg-primary/[0.04] px-2.5 text-xs font-semibold text-primary tabular-nums">
                      {displayMoney(splitPaidTotal)}
                    </div>
                  </PosLabeledField>
                ) : (
                  <AmountInput
                    id="pos-paid"
                    label={lang === "ar" ? "المبلغ المدفوع" : "Amount paid"}
                    icon={<Wallet className="size-3" />}
                    showLabel
                    dir={lang === "ar" ? "rtl" : "ltr"}
                    value={
                      paidManuallyEdited
                        ? isForeignCurrency && fx.rateReady
                          ? String(Math.round((Number(paid || 0) / fxRate) * 100) / 100)
                          : paid || "0"
                        : paymentMethod === "credit"
                          ? "0"
                          : isForeignCurrency && fx.rateReady
                            ? String(Math.round((total / fxRate) * 100) / 100)
                            : String(total)
                    }
                    onValueChange={handlePaidChange}
                    disabled={
                      loading ||
                      paymentMethod === "credit" ||
                      Boolean(selectedSingleMethod?.isCreditTerm)
                    }
                    invalid={
                      isOverpaid ||
                      singlePayment.blockingReason === "credit_method_requires_zero_paid"
                    }
                    data-form-nav
                    placeholder={lang === "ar" ? "المدفوع" : "Paid"}
                    className={POS_FIELD_EMPHASIS_CLASS}
                  />
                )}
              </div>

              <DueReminderControl
                value={dueReminder}
                onChange={setDueReminder}
                remaining={remainingDebt}
                eligible={
                  Boolean(selectedCustomer) &&
                  !selectedCustomer?.is_system &&
                  (isSplitPayment ? splitPayment.isPayable : singlePayment.isPayable)
                }
                customerName={selectedCustomer?.name}
                isRtl={lang === "ar"}
                disabled={loading}
              />

              <div>
                <button
                  type="button"
                  data-form-nav
                  data-form-nav-advance
                  onClick={() => setShowAdditionalFields((visible) => !visible)}
                  aria-expanded={showAdditionalFields}
                  className="flex w-full items-center justify-between rounded-xl px-2 py-1 text-[10px] font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="size-3 text-primary" />
                    {lang === "ar" ? "ملاحظة وخصم اختياري" : "Optional note & discount"}
                  </span>
                  {note.trim() || (Number(discount) || 0) > 0 ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                      {lang === "ar" ? "مُدخل" : "filled"}
                    </span>
                  ) : (
                    <span className="text-primary">
                      {showAdditionalFields
                        ? lang === "ar"
                          ? "إخفاء ▲"
                          : "Hide ▲"
                        : lang === "ar"
                          ? "إظهار ▼"
                          : "Show ▼"}
                    </span>
                  )}
                </button>
                {showAdditionalFields && (
                  <div className="mt-1 flex animate-in fade-in items-end gap-1.5 duration-200">
                    <PosLabeledField
                      label={lang === "ar" ? "الملاحظة" : "Note"}
                      icon={<StickyNote className="size-3" />}
                      htmlFor="pos-note"
                      className="flex-1"
                    >
                      <input
                        id="pos-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        data-form-nav
                        placeholder={t("pos.notes_placeholder")}
                        className={POS_FIELD_CLASS}
                      />
                    </PosLabeledField>
                    <AmountInput
                      id="pos-discount"
                      label={t("pos.discount")}
                      icon={<Percent className="size-3" />}
                      showLabel
                      dir={lang === "ar" ? "rtl" : "ltr"}
                      value={discount}
                      onValueChange={setDiscount}
                      data-form-nav
                      placeholder="0"
                      className={`w-28 shrink-0 ${POS_FIELD_CLASS}`}
                    />
                  </div>
                )}
              </div>

              <PosTotalsCard
                countLabel={lang === "ar" ? "عدد الأصناف" : "Items"}
                count={cart.length}
                rows={[
                  { label: t("pos.subtotal"), value: displayMoney(subtotal) },
                  ...(taxTotal > 0
                    ? [
                        {
                          label: lang === "ar" ? "قيمة الضريبة" : "Tax",
                          value: displayMoney(taxTotal),
                        },
                      ]
                    : []),
                  ...(discountN > 0
                    ? [{ label: t("pos.discount"), value: `−${displayMoney(discountN)}` }]
                    : []),
                ]}
                highlightRows={[
                  {
                    label: lang === "ar" ? "إجمالي المسدد" : "Total settled",
                    value: displayMoney(effectivePaid),
                  },
                  ...(advanceApplied > 0
                    ? [
                        {
                          label:
                            lang === "ar" ? "المخصوم من رصيد العميل" : "Applied customer credit",
                          value: displayMoney(advanceApplied),
                        },
                      ]
                    : []),
                  ...(remainingDebt > 0
                    ? [
                        {
                          label: lang === "ar" ? "المتبقي على العميل" : "Customer balance",
                          value: displayMoney(remainingDebt),
                        },
                      ]
                    : []),
                ]}
                totalLabel={t("pos.total")}
                total={displayMoney(total)}
              />
              {isOverpaid && (
                <p
                  role="alert"
                  className="rounded-lg bg-destructive/10 px-2 py-1 text-[10px] font-semibold text-destructive"
                >
                  {lang === "ar"
                    ? "مجموع المدفوع أكبر من إجمالي الفاتورة"
                    : "Paid amount exceeds the invoice total"}
                </p>
              )}

              {/* P1-4: the shared debt guard — visible before the cashier
                    presses F9, using the same sentence every other screen shows. */}
              {!isSplitPayment &&
                !singlePayment.isPayable &&
                !isOverpaid &&
                singlePayment.blockingReason && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{singlePayment.blockingReason}</span>
                  </div>
                )}
            </div>

            {/* ─── Sticky Action Row ─── */}
            <div className="mt-2 shrink-0 border-t border-border/70 bg-surface/95 pb-1 pt-2">
              {isOverpaid ? (
                <button
                  type="button"
                  disabled
                  className="flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl border border-destructive/60 bg-destructive text-sm font-bold text-destructive-foreground opacity-90 shadow-lg shadow-destructive/20"
                >
                  <AlertCircle className="h-4 w-4" />
                  <span>
                    {lang === "ar"
                      ? "المبلغ المدفوع أكبر من الإجمالي المطلوب!"
                      : "Paid amount exceeds total!"}
                  </span>
                </button>
              ) : (
                <div className="flex gap-2" dir={lang === "ar" ? "rtl" : "ltr"}>
                  {/* Secondary: Quotation */}
                  <button
                    type="button"
                    onClick={openQuotation}
                    disabled={cart.length === 0}
                    title={t("pos.quote_only_hint")}
                    className={`flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-border/80 bg-surface px-4 text-xs font-bold text-foreground transition hover:bg-surface-2 active:scale-95 disabled:opacity-40 ${lang === "ar" ? "order-last" : ""}`}
                  >
                    <FileText className="h-4 w-4" />
                    <span className="hidden sm:inline">{t("pos.quote")}</span>
                  </button>

                  {/* Primary: Checkout */}
                  <button
                    type="button"
                    data-form-nav
                    onClick={checkout}
                    disabled={loading || cart.length === 0}
                    className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold shadow-lg transition hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50 ${checkoutHasCredit ? "bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-amber-500/25 focus-visible:ring-amber-400" : "bg-gradient-to-r from-primary via-primary to-primary/90 text-primary-foreground shadow-primary/25 hover:shadow-primary/35 focus-visible:ring-primary"} ${lang === "ar" ? "order-first" : ""}`}
                  >
                    {loading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>{`${t("pos.checkout")} (Ctrl+↵)`}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <WarehouseFormDialog
        open={warehouseDialogOpen}
        onClose={() => setWarehouseDialogOpen(false)}
        onSaved={(created) => {
          if (!created?.id) return;
          setWarehouses((prev) => [
            {
              id: created.id,
              name: created.name,
              name_ar: created.name_ar ?? null,
              is_default: created.is_default,
            },
            ...prev.filter((w) => w.id !== created.id),
          ]);
          setWarehouseId(created.id);
        }}
      />

      <PaymentSplitCatalogDialog
        open={splitEditorOpen}
        onOpenChange={(open) => {
          setSplitEditorOpen(open);
          if (!open) {
            if (!splitConfirmedRef.current && splitPayments.length === 0) {
              setIsSplitPayment(false);
            }
            splitConfirmedRef.current = false;
          }
        }}
        total={total}
        context="pos"
        initialLines={splitPayments}
        customer={selectedCustomer ?? null}
        disabled={loading}
        accountOptions={{
          cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
          banks: companyBanks.map((account) => ({
            id: account.id,
            label: account.name_ar,
            currencyCode: vesselCurrencyOf(account),
          })),
          wallets: companyWallets.map((account) => ({
            id: account.id,
            label: account.name_ar,
            currencyCode: vesselCurrencyOf(account),
          })),
        }}
        defaultCashboxId={defaultCashbox?.id}
        defaultBankAccountId={defaultBank?.id}
        defaultWalletAccountId={defaultWallet?.id}
        onConfirm={(tenders) => {
          const lines = tenders.map((tender, index) => ({
            key: `${tender.payment_method_id}-${index}`,
            methodId: tender.payment_method_id,
            amount: String(tender.amount),
            reference: tender.reference,
            cashboxId: tender.cashboxId,
            bankAccountId: tender.bankAccountId,
            currencyCode: tender.currencyCode ?? null,
            exchangeRate: tender.exchangeRate ?? null,
            baseAmount: tender.baseAmount ?? null,
            autoAmount: tender.autoAmount,
          }));
          setSplitPayments(lines);
          setIsSplitPayment(true);
          setPaid(String(splitCashTenderTotal(tenders)));
          splitConfirmedRef.current = true;
        }}
      />

      {/* Barcode Scanner Dialog */}
      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        continuous
        onDetected={scanFromCamera}
      />

      {/* Unified Operation Success Experience (after a confirmed sale) */}
      <OperationSuccessModal
        open={Boolean(saleSuccess)}
        onClose={() => setSaleSuccess(null)}
        operationId={saleSuccess?.id}
        title={lang === "ar" ? "تمت عملية البيع بنجاح" : "Sale Completed Successfully"}
        amount={saleSuccess?.total}
        currency={saleSuccess?.currency}
        referenceNumber={saleSuccess?.number}
        customer={saleSuccess?.customer}
        invoice={saleSuccess?.invoice}
        payment={saleSuccess?.payment}
        paymentCurrency={saleSuccess?.paymentCurrency}
        paymentAccount={saleSuccess?.paymentAccount}
        paymentReference={saleSuccess?.paymentReference}
        paymentSplits={saleSuccess?.paymentSplits}
        eventType="invoice_created"
        onPrint={() => {
          if (lastSalePrintRequestRef.current) {
            void printUnifiedDocument(lastSalePrintRequestRef.current);
          }
        }}
        onViewDocument={() => {
          if (lastSalePrintRequestRef.current) {
            setSaleSuccess(null);
            setPostSaleRequest(lastSalePrintRequestRef.current);
          }
        }}
      />

      {postSaleRequest ? (
        <UniversalPrintPreview
          open
          onOpenChange={(open) => {
            if (!open) setPostSaleRequest(null);
          }}
          request={postSaleRequest}
          title={lang === "ar" ? "معاينة فاتورة المبيعات" : "Sales invoice preview"}
          rtl={lang === "ar"}
        />
      ) : null}

      {/* New Customer — the SAME form used by the Customers page. On save the
          new customer is selected for this sale and the cart is left intact. */}
      <CustomerFormDialog
        open={newCustomerOpen}
        onClose={() => setNewCustomerOpen(false)}
        onSaved={(record) => {
          setCustomers((current) =>
            [...current.filter((c) => c.id !== record.id), record].sort((a, b) =>
              a.name.localeCompare(b.name),
            ),
          );
          setCustomerId(record.id);
          toast.success(
            lang === "ar" ? "تمت إضافة العميل واختياره بنجاح" : "Customer added and selected",
          );
        }}
      />

      {/* Mobile product picker — reuses the SAME filtered products & search state with 60-items batching. */}
      <MobileProductPicker
        open={mobilePickerOpen && !isDesktop}
        onClose={() => setMobilePickerOpen(false)}
        search={search}
        onSearchChange={setSearch}
        title={t("pos.add_product_title")}
        searchPlaceholder={t("pos.search_product")}
        emptyLabel={t("pos.no_products")}
        inputRef={searchRef}
        pageSize={60}
        products={filtered.map((p) => {
          const stock = stockMap[p.id] ?? 0;
          const saleUom = getDefaultSaleUom(p);
          const unitLabel =
            lang === "ar"
              ? p.unit?.name_ar || p.unit?.name || p.unit?.short_name || ""
              : p.unit?.short_name || p.unit?.name || p.unit?.name_ar || "";
          const decompSegments = decomposeStock(
            stock,
            p.sale_uoms || [],
            unitLabel || (lang === "ar" ? "حبة" : "unit"),
          );
          const decompText = formatDecomposed(decompSegments, lang);
          const isService =
            p.is_service === true || p.item_nature === "SERVICE" || p.item_class === "SERVICE";
          return {
            id: p.id,
            name: lang === "ar" && p.name_ar ? p.name_ar : p.name,
            meta: p.barcode || p.sku || null,
            value: displayMoney(saleUom.sale_price),
            sub:
              (!warehouseId || stockLoadedWarehouseId !== warehouseId) && !isService
                ? lang === "ar"
                  ? "جارٍ التحقق من المخزون…"
                  : "Checking stock…"
                : !isService && stock <= 0
                  ? allowNegativeSales
                    ? lang === "ar"
                      ? "نفد — البيع بالسالب مسموح"
                      : "Out — negative sale allowed"
                    : lang === "ar"
                      ? "نفد — اضغط للتنبيه"
                      : "Out — tap for notice"
                  : `${t("pos.stock")}: ${decompText}`,
            disabled: false,
          };
        })}
        onSelect={(id) => {
          const product = products.find((p) => p.id === id);
          if (product) selectPosProduct(product);
          setMobilePickerOpen(false);
        }}
      />

      {/* Quotation preview — purely a document preview; nothing is persisted. */}
      {quoteRequest ? (
        <UniversalPrintPreview
          open
          onOpenChange={(open) => {
            if (!open) setQuoteRequest(null);
          }}
          request={quoteRequest}
          title={t("pos.quote_preview_title")}
          rtl={lang === "ar"}
        />
      ) : null}

      {batchPendingProduct ? (
        <PosBatchSelectorModal
          open={batchModalOpen}
          onOpenChange={(open) => {
            setBatchModalOpen(open);
            if (!open) {
              setBatchPendingProduct(null);
              setBatchPendingUom(null);
            }
          }}
          productId={batchPendingProduct.id}
          productName={
            lang === "ar" && batchPendingProduct.name_ar
              ? batchPendingProduct.name_ar
              : batchPendingProduct.name
          }
          warehouseId={warehouseId}
          dispatchStrategy={batchPendingProduct.batch_dispatch_strategy}
          onSelectBatch={(batch) => {
            addToCart(batchPendingProduct, batch, batchPendingUom);
            setBatchModalOpen(false);
            setBatchPendingProduct(null);
            setBatchPendingUom(null);
          }}
        />
      ) : null}
    </>
  );
}

/*
 * هيكل عظمي أنيق لكتالوج المنتجات — يظهر لحظة فتح الشاشة بنفس تخطيط العرض
 * المختار (بطاقات / قائمة / جدول) حتى لا تقفز الواجهة عند وصول البيانات.
 */
function CatalogSkeleton({ viewMode }: { viewMode: "cards" | "list" | "table" }) {
  if (viewMode === "cards") {
    return (
      <div className="pos-product-grid grid gap-2.5">
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/70 p-2.5"
            aria-hidden
          >
            <div className="h-3 w-1/2 animate-pulse rounded-full bg-muted/80" />
            <div className="h-3.5 w-full animate-pulse rounded-md bg-muted/80" />
            <div className="h-3.5 w-3/4 animate-pulse rounded-md bg-muted/80" />
            <div className="mt-1 flex items-center justify-between border-t border-border/40 pt-1.5">
              <div className="h-3 w-16 animate-pulse rounded-full bg-muted/80" />
              <div className="h-4 w-10 animate-pulse rounded-full bg-muted/80" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (viewMode === "list") {
    return (
      <div className="space-y-1.5" aria-hidden>
        {Array.from({ length: 10 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-2.5 rounded-xl border border-border/60 bg-card/70 p-2"
          >
            <div className="h-3 w-20 animate-pulse rounded-full bg-muted/80" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="h-3 w-2/3 animate-pulse rounded-md bg-muted/80" />
              <div className="h-2.5 w-1/3 animate-pulse rounded-md bg-muted/60" />
            </div>
            <div className="h-3 w-10 animate-pulse rounded-full bg-muted/80" />
            <div className="h-6 w-6 animate-pulse rounded-lg bg-muted/80" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-card/70" aria-hidden>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/80 bg-muted/50">
            {Array.from({ length: 5 }).map((_, i) => (
              <th key={i} className="py-2.5 px-3">
                <div className="mx-auto h-3 w-16 animate-pulse rounded-full bg-muted/90" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {Array.from({ length: 12 }).map((_, i) => (
            <tr key={i}>
              {Array.from({ length: 5 }).map((_, j) => (
                <td key={j} className="py-2.5 px-3">
                  <div className="h-3 w-full max-w-24 animate-pulse rounded-full bg-muted/70" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div
      className={`flex items-center justify-between ${
        bold
          ? "font-bold text-sm text-foreground pt-1 border-t border-border/40"
          : "text-muted-foreground"
      }`}
    >
      <span>{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}
