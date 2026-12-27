import { ModuleGuard, useModules } from "@/lib/modules";
import { defaultQuantityForUnit, safeFactor } from "@/lib/units/unit-switch";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Barcode,
  CheckCircle2,
  Plus,
  RotateCcw,
  Trash2,
  ScanBarcode,
  Loader2,
  UserPlus,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Layers,
  FileText,
  AlertCircle,
  Percent,
  StickyNote,
  Wallet,
  CreditCard,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { money, resolveCurrencySymbol } from "@/lib/format";
import { usePurchasePosRealtime } from "@/domains/pos/realtime/pos-realtime";
import { todayKey } from "@/lib/time/business-date";
import { PageGuideButton, type PageGuideConfig } from "@/components/page-guide";
import { DollarSign, Archive, Zap, Truck } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { BarcodeScanner, type ScanOutcome } from "@/components/barcode-scanner";
import { InlineBarcodeScanner } from "@/components/barcode/inline-barcode-scanner";
import { normalizeScannedCode, resolveBarcode } from "@/lib/barcode/symbology";
import { playScanFeedback } from "@/lib/barcode/scan-feedback";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { useKeyboardWedge } from "@/hooks/use-keyboard-wedge";
import { useCatalogModules } from "@/lib/catalog-modules";
import { useMediaQuery } from "@/hooks/use-media-query";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { CartLine as CartLineRow } from "@/components/commerce/cart-line";
import { MobileProductPicker } from "@/components/commerce/mobile-product-picker";
import { RecordsToolbar } from "@/components/ui/records-toolbar";
import { RecordsSortPanel, RecordsFilterPanel } from "@/components/ui/records-panels";
import type { FilterDefinition, FilterValues } from "@/components/ui/table-toolbar";
import { PaymentMethodSelect } from "@/components/ui/payment-method";
import { AmountInput } from "@/components/commerce/amount-input";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { FiscalLockHint } from "@/components/fiscal/fiscal-lock-hint";
import { useQueryClient } from "@tanstack/react-query";
import { PartyPicker } from "@/components/commerce/party-picker";
import {
  documentPartyName,
  normalizeWalkInName,
  walkInNamesQueryKey,
} from "@/lib/parties/walk-in-names";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import {
  PosLabeledField,
  POS_FIELD_CLASS,
  POS_FIELD_EMPHASIS_CLASS,
} from "@/components/commerce/pos-labeled-field";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { usePersistedViewMode } from "@/hooks/use-persisted-view-mode";
import { SupplierFormDialog } from "@/components/contacts/supplier-form-dialog";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import { getUnifiedPrintSettings, printUnifiedDocument, type PrintRequest } from "@/lib/printing";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PaymentSplitCatalogDialog } from "@/components/ui/payment-method/payment-split-catalog-dialog";
import { CurrencySelect } from "@/components/currency/currency-select";
import type { SplitPaymentEditorLine } from "@/components/payments/split-payment-editor";
import { isSplitAllocationOnly, splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { tenderBaseAmount, tenderCurrencyBlockReason } from "@/lib/payments/tender-currency";
import { normalizeCurrencyCode, vesselCurrencyOf } from "@/lib/payments/vessel-currency";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  toLegacyPaymentValue,
  getPaymentMethodDefinition,
  paymentUiText,
} from "@/lib/payments/payment-methods";
import { executePurchase } from "@/lib/api/purchasing-bridge";
import { formatUnitLabel } from "@/lib/unit-label";
import { OperationSuccessModal } from "@/components/communication";
import type { CustomerContext, InvoiceContext, PaymentContext } from "@/lib/communication";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useCurrencies } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { fromBase, toBase } from "@/lib/currency/purchase-currency";
import { usePurchasePaymentVessel } from "@/hooks/use-purchase-payment-vessel";
import { PurchaseCurrencyBreakdown } from "@/components/purchases/purchase-currency-breakdown";
import { resolveUomUnitCost } from "@/lib/catalog/uom-unit-cost";
import { invalidateProductCaches } from "@/lib/products/invalidate-product-caches";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
export const Route = createFileRoute("/_app/purchase-pos")({
  head: () => ({ meta: [{ title: "نقطة المشتريات — فورتيكس ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { supplierId?: string } => ({
    supplierId:
      typeof search.supplierId === "string" && search.supplierId ? search.supplierId : undefined,
  }),
  component: () => (
    <ModuleGuard moduleId="purchases">
      <PurchasePOSPage />
    </ModuleGuard>
  ),
});

interface Product {
  id: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  name_ar: string | null;
  cost_price: number;
  sale_price: number;
  tax_rate: number;
  tracking?: "NONE" | "BATCH" | "SERIAL" | null;
  is_custody_item?: boolean;
  is_purchasable?: boolean;
  is_active?: boolean;
  batch_dispatch_strategy?: "FEFO" | "FIFO" | "MANUAL" | null;
  image_url: string | null;
  category_id?: string | null;
  brand_id?: string | null;
  unit_id?: string | null;
  purchase_uoms?: PurchaseUom[];
  origin_id?: string | null;
  quality_grade_id?: string | null;
  unit?: { short_name: string; name_ar: string | null; name: string } | null;
  category?: { name: string; name_ar: string | null } | null;
  brand?: { name: string; name_ar: string | null } | null;
  origin?: { name: string; name_ar: string | null; code?: string } | null;
  quality?: { name: string; name_ar: string | null; code?: string } | null;
}

interface PurchaseUom {
  unit_id: string;
  factor_to_base: number;
  purchase_price: number;
  label: string;
  quantity_increment: number;
  is_default_purchase: boolean;
}

interface CartLine {
  line_id: string;
  product_id: string;
  name: string;
  sku: string | null;
  unit_cost: number;
  base_cost?: number;
  tax_rate: number;
  quantity: number;
  quantity_increment: number;
  uom_id: string | null;
  uom_factor: number;
  uom_label: string;
  purchase_uoms: PurchaseUom[];
  tracking: "NONE" | "BATCH" | "SERIAL";
  batch_number: string;
  expiry_date: string;
}

interface Warehouse {
  id: string;
  name: string;
  name_ar: string | null;
  is_default?: boolean | null;
}

interface Supplier {
  id: string;
  name: string;
  is_system?: boolean | null;
  phone?: string | null;
  balance?: number | null;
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

const purchasePosGuideConfig: PageGuideConfig = {
  title: "دليل نقطة المشتريات السريعة والتوريد (POP)",
  subtitle:
    "شرح لدورة إدخال البضاعة اللحظية، تحديث أسعار التكلفة والمخزون، ومعالجة الموردين النقديين والآجلين.",
  badge: "توريد ومشتريات سريعة",
  icon: <ShoppingBag className="h-5 w-5 text-sky-500" />,
  summaryText:
    "تم تصميم واجهة نقطة المشتريات (Point of Purchase) لتمنح مسؤولي المشتريات وأمناء المخازن نفس سلاسة وسرعة الكاشير، لتوثيق استلام البضائع وزيادة الأرصدة وتعديل أسعار الشراء لحظة بلحظة.",
  overviewCards: [
    {
      title: "دعم كامل للمورد النقدي (Cash Vendor)",
      description:
        "إمكانية الشراء السريع والنثري دون الحاجة لفتح حساب مالي مستقل لكل بائع عابر في السوق.",
      icon: <DollarSign className="h-4 w-4" />,
    },
    {
      title: "تعديل فوري لسعر التكلفة لكل صنف",
      description:
        "إمكانية مراجعة وتحديث سعر الشراء مباشرة في السلة لكل بند ليتناسب مع فاتورة المورد الفعلية.",
      icon: <Truck className="h-4 w-4" />,
    },
    {
      title: "إضافة فورية للرصيد بالمستودع",
      description:
        "زيادة كميات المخزون وتحديث متوسط التكلفة في المستودع المختار فور الضغط على زر الحفظ.",
      icon: <Archive className="h-4 w-4" />,
    },
    {
      title: "حفظ سريع باختصار لوحة المفاتيح",
      description:
        "البحث السريع بـ (F2) وحفظ وتأكيد فاتورة الشراء بالكامل بضغطة زر أو اختصار (Ctrl+↵).",
      icon: <Zap className="h-4 w-4" />,
    },
  ],
  matrixTitle: "مصفوفة الأثر المالي والمخزني لفواتير المشتريات السريعة",
  matrixDescription:
    "جدول تحليلي يوضح قيود اليومية وتأثير حركة الشراء على الذمم وأرصدة المستودعات:",
  impactMatrix: {
    columns: [
      { key: "purchaseType", label: "نوع العملية وطريقة السداد", className: "w-[22%]" },
      { key: "inventoryImpact", label: "التأثير المخزني", className: "w-[24%]" },
      { key: "financialImpact", label: "الأثر المالي والقيد المحاسبي", className: "w-[30%]" },
      { key: "auditControls", label: "الضوابط والتدقيق", className: "w-[24%]" },
    ],
    rows: [
      {
        badge: { label: "شراء نقدي كاش", variant: "emerald" },
        fields: {
          purchaseType: "فاتورة مشتريات نقدية كاملة",
          inventoryImpact: "زيادة رصيد المستودع المختار فوراً بالكميات المستلمة.",
          accountingImpact: "من حـ/ المخزون (مدين) إلى حـ/ الصندوق أو العهدة النقدية (دائن).",
          auditControls: "تسوية فورية دون تسجيل أي ذمة أو مديونية على المنشأة.",
        },
      },
      {
        badge: { label: "شراء آجل (ذمم موردين)", variant: "purple" },
        fields: {
          purchaseType: "فاتورة مشتريات على الحساب",
          inventoryImpact: "زيادة رصيد المستودع بالكميات المستلمة.",
          accountingImpact: "من حـ/ المخزون (مدين) إلى حـ/ المورد المختار (دائن) كالتزام مالي.",
          auditControls: "اشتراط اختيار مورد معتمد ومطابقة كشف حساب المورد لاحقاً.",
        },
      },
      {
        badge: { label: "سداد بنكي / شبكة", variant: "blue" },
        fields: {
          purchaseType: "دفع بالتحويل أو البطاقة",
          inventoryImpact: "زيادة كميات المخزون وتحديث التكلفة.",
          accountingImpact: "من حـ/ المخزون (مدين) إلى حـ/ البنك أو الحساب الجاري (دائن).",
          auditControls: "توثيق رقم المرجع البنكي في حقل الملاحظات.",
        },
      },
      {
        badge: { label: "سداد جزئي", variant: "amber" },
        fields: {
          purchaseType: "دفع دفعة مقدمة والباقي آجل",
          inventoryImpact: "زيادة كامل كميات البضاعة في المستودع.",
          accountingImpact: "قيد مركب: إلى حـ/ الصندوق (بالمبلغ المدفوع) وحـ/ المورد (بالمتبقي).",
          auditControls: "تحديث رصيد المورد التراكمي بالمبلغ المتبقي غير المسدد فقط.",
        },
      },
    ],
  },
  stepsTitle: "الخطوات القياسية لتسجيل مشتريات سريعة",
  steps: [
    {
      number: "1",
      title: "اختيار المستودع والمورد",
      description:
        "حدد المستودع الذي ستدخل إليه البضاعة، واختر المورد (أو اترك المورد النقدي الافتراضي للمشتريات العاجلة).",
    },
    {
      number: "2",
      title: "مسح أو اختيار المنتجات",
      description: "ابحث بالاسم أو امسح الباركود لإضافة الأصناف المطلوبة إلى سلة الشراء.",
    },
    {
      number: "3",
      title: "مراجعة سعر الشراء والكمية",
      description: "تأكد من مطابقة سعر التكلفة للوحدة مع فاتورة المورد الورقية وعدل الكميات بدقة.",
    },
    {
      number: "4",
      title: "تحديد الدفع والحفظ (Ctrl+↵)",
      description:
        "اختر طريقة السداد (نقدي/آجل/بنكي) واضغط زر الحفظ (Ctrl+↵) لترحيل الفاتورة فوراً.",
    },
  ],
  rulesTitle: "ضوابط الرقابة وسلامة التكلفة",
  rules: [
    {
      type: "danger",
      title: "دقة تكلفة الشراء",
      description:
        "سعر الشراء المدخل هو الأساس لحساب متوسط تكلفة الصنف وأرباح المبيعات لاحقاً، احرص على مطابقته التامة مع الفاتورة الضريبية.",
    },
    {
      type: "warning",
      title: "تحديد المستودع بعناية",
      description:
        "لا يمكن تعديل المستودع بعد حفظ الفاتورة؛ تأكد من المستودع الفعلي الذي تم تفريغ البضاعة فيه لتجنب فروقات الجرد.",
    },
    {
      type: "info",
      title: "تحديث المخزون التلقائي",
      description:
        "يقوم النظام بتحديث رصيد الصنف محلياً وعبر السيرفر فوراً دون الحاجة لتحديث الصفحة.",
    },
  ],
  footerTip: "فورتيكس ERP — وحدة التوريد ونقاط المشتريات السريعة",
};

function PurchasePOSPage() {
  const { companyProfile } = useCompanyCurrency();
  const { activeCurrencies, baseCurrency } = useCurrencies();
  const { isModuleEnabled } = useModules();
  const { t, lang } = useI18n();
  const { config: catalogConfig } = useCatalogModules();
  const { methods: purchasePaymentMethods } = usePaymentMethodsForContext("purchases");
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const { roles } = useAuth();
  // Suppliers are RLS-restricted to owner/manager/accountant; cashiers must not
  // be shown an "add supplier" action they cannot complete.
  const canManageSuppliers =
    roles.includes("owner") || roles.includes("manager") || roles.includes("accountant");

  const [products, setProducts] = useState<Product[]>([]);
  const [unitBarcodeMap, setUnitBarcodeMap] = useState<
    Record<string, { product_id: string; uom_id: string }>
  >({});
  const [purchaseUomsLoaded, setPurchaseUomsLoaded] = useState(false);
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  // Catalog Filters
  const [categories, setCategories] = useState<MetaOption[]>([]);
  const [brands, setBrands] = useState<MetaOption[]>([]);
  const [units, setUnits] = useState<MetaOption[]>([]);
  const [origins, setOrigins] = useState<MetaOption[]>([]);
  const [qualities, setQualities] = useState<MetaOption[]>([]);
  const [makes, setMakes] = useState<MetaOption[]>([]);
  const [models, setModels] = useState<MetaOption[]>([]);
  const [compatibilities, setCompatibilities] = useState<Compatibility[]>([]);

  const [warehouseId, setWarehouseId] = useState<string>("");
  const { supplierId: preselectedSupplierId } = Route.useSearch();
  const [supplierId, setSupplierId] = useState<string>(preselectedSupplierId ?? "");
  /** اسم عابر مكتوب على فاتورة المورد النقدي (بدون حساب). */
  const [walkInName, setWalkInName] = useState("");
  const walkInQueryClient = useQueryClient();
  // الاسم العابر صالح فقط مع المورد النقدي.
  const activeWalkInName = useMemo(() => {
    const party = suppliers.find((s) => s.id === supplierId);
    return party?.is_system ? normalizeWalkInName(walkInName) : "";
  }, [suppliers, supplierId, walkInName]);
  const [search, setSearch] = useState("");
  const [catalogSort, setCatalogSort] = useState("name_asc");
  const [catalogTableSort, setCatalogTableSort] = useState<{
    key: string;
    direction: "asc" | "desc";
  }>({
    key: "name",
    direction: "asc",
  });
  const [viewMode, setViewMode] = usePersistedViewMode("purchase-pos-catalog", "cards");
  const [catalogVisibleLimit, setCatalogVisibleLimit] = useState(60);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogComplete, setCatalogComplete] = useState(false);
  const catalogScrollRootRef = useRef<HTMLDivElement | null>(null);
  const catalogSentinelRef = useRef<HTMLDivElement | null>(null);

  // Filter States
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedBrand, setSelectedBrand] = useState("");
  const [selectedUnit, setSelectedUnit] = useState("");
  const [selectedOrigin, setSelectedOrigin] = useState("");
  const [selectedQuality, setSelectedQuality] = useState("");
  const [selectedMake, setSelectedMake] = useState("");
  const [selectedModel, setSelectedModel] = useState("");

  const [cart, setCart] = useState<CartLine[]>([]);
  const [paid, setPaid] = useState<string>("");
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [discount, setDiscount] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<string>("cash");
  const [splitPaymentLines, setSplitPaymentLines] = useState<SplitPaymentEditorLine[]>([]);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const splitConfirmedRef = useRef(false);
  const selectedPurchasePaymentMethod = purchasePaymentMethods.find(
    (method) => method.id === paymentMethod,
  );
  const splitPaymentMethods = purchasePaymentMethods
    .filter((method) => !method.isCreditTerm && method.legacyValue !== "split")
    .map((method) => ({
      id: method.id,
      nameAr: method.nameAr,
      nameEn: method.nameEn,
      legacyValue: method.legacyValue,
      requiresReference: method.requiresReference,
      ledgerKind: method.ledgerKind,
    }));
  const [paymentSelection, setPaymentSelection] = useState<PaymentSettlementSelection>({
    method: "cash",
  });
  const [note, setNote] = useState("");
  const [showAdditionalFields, setShowAdditionalFields] = useState(Boolean(note || discount));
  const [purchaseDate, setPurchaseDate] = useState(todayKey);
  const [currencyCode, setCurrencyCode] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const effectiveCurrency = (currencyCode || baseCurrency || FALLBACK_BASE_CURRENCY)
    .trim()
    .toUpperCase();
  const isForeignCurrency =
    effectiveCurrency !== (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const fx = useEffectiveRate(
    effectiveCurrency,
    baseCurrency || FALLBACK_BASE_CURRENCY,
    purchaseDate,
    isForeignCurrency,
  );
  const fxRate = isForeignCurrency ? fx.rate : 1;
  const selectedCurrency = activeCurrencies.find((currency) => currency.code === effectiveCurrency);
  // Product costs and supplier balances remain in the company's base currency.
  // The selected foreign currency is only an additional settlement display.
  const displayMoney = (amount: number) => money(amount, baseCurrency);

  // Mobile workspace: cart-first, catalogue opened on demand.
  // نفس نقطة التحول في نقطة البيع: من 800px يظهر الفهرس بجانب السلة.
  const isDesktop = useMediaQuery("(min-width: 800px)");
  const isTouchDevice = useMediaQuery("(pointer: coarse)");
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);
  // Keyboard-only operation: the checkout column is one navigation scope, so
  // arrows/Enter walk method → reference → paid → discount → note → save.
  const purchaseFormScopeRef = useFormNavigationScope<HTMLDivElement>();
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  // Modals
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [inlineScanOpen, setInlineScanOpen] = useState(false);
  const [barcodeReaderEnabled, setBarcodeReaderEnabled] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("purchase_pos_barcode_reader_enabled") !== "false";
  });
  /*
   * Unified post-purchase flow — mirrors the Sales POS exactly:
   * 1. The invoice document is built into a `PrintRequest` (supplier_invoice).
   * 2. The user's print settings decide: direct thermal/browser print, the
   *    UniversalPrintPreview sheet, or nothing.
   * 3. The bespoke success popup is gone — the preview sheet is the
   *    confirmation, and the toast carries the summary.
   */
  const [purchaseSuccess, setPurchaseSuccess] = useState<{
    id: string;
    number: string;
    total: number;
    paid: number;
    remaining: number;
    currency: string;
    customer: CustomerContext | null;
    invoice: InvoiceContext;
    payment: PaymentContext | null;
    paymentCurrency: { code: string; amount: number; rate: number } | null;
    paymentAccount: string | null;
    paymentReference: string | null;
    paymentSplits: Array<{ method: string; methodId: string | null; amount: number }> | null;
  } | null>(null);
  const [purchasePrintRequest, setPurchasePrintRequest] = useState<PrintRequest | null>(null);
  const lastPurchasePrintRequestRef = useRef<PrintRequest | null>(null);
  const [quoteRequest, setQuoteRequest] = useState<PrintRequest | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const scanHandlerRef = useRef<(code: string) => boolean | void>(() => undefined);
  const lastScanRef = useRef<{ name: string; price?: number; unit?: string; id: string } | null>(
    null,
  );

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (warehouseId) void loadStock(warehouseId);
  }, [warehouseId]);

  // Centralized Realtime sync via RealtimeManager
  usePurchasePosRealtime({
    warehouseId,
    onProductChange: () => {
      void loadAll();
    },
    onSupplierChange: () => {
      void supabase
        .from("suppliers")
        .select(
          "id,name,phone,tax_number,commercial_reg,current_balance,opening_balance,payment_terms",
        )
        .then(({ data }) => {
          if (data) {
            setSuppliers(
              (data as unknown as Supplier[]).sort((a, b) => a.name.localeCompare(b.name)),
            );
          }
        });
    },
    onStockChange: (productId, qty) => {
      setStockMap((current) => ({
        ...current,
        [productId]: qty,
      }));
    },
  });

  async function loadAll() {
    setPurchaseUomsLoaded(false);
    setCatalogComplete(false);
    try {
      /*
       * Fast product path for purchases: loads the first 500 items immediately
       * so the operator can start right away while the full catalog is fetched.
       */
      const fastProductQuery = (supabase.from("products") as any)
        .select(
          "id,sku,barcode,name,name_ar,cost_price,sale_price,tax_rate,tracking,is_custody_item,is_purchasable,image_url,category_id,brand_id,unit_id,origin_id,quality_grade_id,unit:units!products_unit_id_fkey(short_name,name,name_ar),category:categories(name,name_ar),brand:brands!products_brand_id_fkey(name,name_ar),origin:countries_of_origin(name,name_ar,code),quality:quality_grades(name,name_ar,code)",
        )
        .eq("is_active", true)
        .eq("is_custody_item", false)
        .eq("is_purchasable", true);

      void fastProductQuery
        .order("name")
        .order("id")
        .range(0, 499)
        .then(({ data }: { data: any[] | null }) => {
          if (data?.length) {
            setProducts((prev) => (prev.length === 0 ? (data as Product[]) : prev));
            setCatalogLoading(false);
          }
        });

      const [
        wsRes,
        supsRes,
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
        supabase.from("suppliers").select("id,name,phone,balance,is_system").order("name"),
        (async () => {
          // Complete catalog pagination with deterministic ordering
          const allItems: any[] = [];
          const pageSize = 500;
          let from = 0;
          let selectCols =
            "id,sku,barcode,name,name_ar,cost_price,sale_price,tax_rate,tracking,is_custody_item,is_purchasable,image_url,category_id,brand_id,unit_id,origin_id,quality_grade_id,unit:units!products_unit_id_fkey(short_name,name,name_ar),category:categories(name,name_ar),brand:brands!products_brand_id_fkey(name,name_ar),origin:countries_of_origin(name,name_ar,code),quality:quality_grades(name,name_ar,code)";

          while (true) {
            const query = (supabase.from("products") as any)
              .select(selectCols)
              .eq("is_active", true)
              .eq("is_custody_item", false)
              .eq("is_purchasable", true);

            const { data, error } = await query
              .order("name", { ascending: true })
              .order("id", { ascending: true })
              .range(from, from + pageSize - 1);

            if (error && from === 0 && selectCols.includes("origin_id")) {
              selectCols =
                "id,sku,barcode,name,name_ar,cost_price,sale_price,tax_rate,tracking,is_custody_item,is_purchasable,image_url,category_id,brand_id,unit_id";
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
      const sups = supsRes.status === "fulfilled" ? supsRes.value.data : null;
      const ps = psRes.status === "fulfilled" && !psRes.value.error ? psRes.value.data : null;
      if (psRes.status === "rejected" || (psRes.status === "fulfilled" && psRes.value.error)) {
        console.error(
          "[purchase-pos] Failed to load the purchase product catalog:",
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
      const loadedSuppliers = sups ?? [];
      setWarehouses(loadedWarehouses);
      setSuppliers(loadedSuppliers);
      const productRows = ((ps as any) ?? []) as Product[];
      const purchaseUomsByProduct = new Map<string, PurchaseUom[]>();
      // تكلفة الوحدة الأساسية المعتمدة للشركة؛ تُستخدم للوحدة الأساسية ولاشتقاق باقي الوحدات
      // حتى لا تختلف تكلفة الحبة عن تكلفة الكرتون ÷ المعامل.
      const companyBaseCostById = new Map<string, number>();
      const barcodeLookup: Record<string, { product_id: string; uom_id: string }> = {};
      const chunked = <T,>(items: T[], size = 400): T[][] => {
        const chunks: T[][] = [];
        for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
        return chunks;
      };
      let unitSettingsReady = true;
      if (productRows.length) {
        const ids = productRows.map((product) => product.id);
        try {
          const idChunks = chunked(ids, 400);
          const uomRows: any[] = [];
          const companyCostRows: any[] = [];
          for (const chunk of idChunks) {
            const [uomResult, companyCostResult] = await Promise.all([
              (supabase as any)
                .from("product_uoms")
                .select(
                  "id, product_id, unit_id, factor_to_base, quantity_increment, is_default_purchase, unit:units!product_uoms_unit_id_fkey(name, name_ar, short_name)",
                )
                .in("product_id", chunk)
                .eq("is_active", true)
                .eq("can_purchase", true),
              (supabase as any)
                .from("company_items")
                .select("item_id, default_cost")
                .eq("company_id", 1)
                .eq("is_active", true)
                .in("item_id", chunk),
            ]);
            if (uomResult.error) throw uomResult.error;
            if (companyCostResult.error) throw companyCostResult.error;
            uomRows.push(...(uomResult.data ?? []));
            companyCostRows.push(...(companyCostResult.data ?? []));
          }

          if (uomRows.length) {
            const baseCosts = new Map<string, number>();
            for (const row of companyCostRows) {
              if (row.default_cost != null && Number(row.default_cost) > 0) {
                baseCosts.set(row.item_id, Number(row.default_cost));
                companyBaseCostById.set(row.item_id, Number(row.default_cost));
              }
            }
            const uomIds = uomRows.map((row: any) => row.id);
            const priceRows: any[] = [];
            const barcodeRows: any[] = [];
            for (const chunk of chunked(uomIds, 400)) {
              const [priceResult, barcodeResult] = await Promise.all([
                (supabase as any)
                  .from("product_uom_prices")
                  .select("product_uom_id, purchase_price")
                  .in("product_uom_id", chunk)
                  .eq("company_id", 1),
                (supabase as any)
                  .from("product_uom_barcodes")
                  .select("product_uom_id, barcode")
                  .in("product_uom_id", chunk)
                  .eq("company_id", 1)
                  .eq("is_active", true),
              ]);
              if (priceResult.error) throw priceResult.error;
              if (barcodeResult.error) throw barcodeResult.error;
              priceRows.push(...(priceResult.data ?? []));
              barcodeRows.push(...(barcodeResult.data ?? []));
            }
            const priceById = new Map<string, number>();
            for (const row of priceRows) {
              if (row.purchase_price != null)
                priceById.set(row.product_uom_id, Number(row.purchase_price));
            }
            for (const row of uomRows as any[]) {
              const product = productRows.find((item) => item.id === row.product_id);
              const factor = Number(row.factor_to_base);
              const unit = row.unit;
              const baseCost = baseCosts.get(row.product_id) ?? Number(product?.cost_price ?? 0);
              const label = unit
                ? formatUnitLabel(
                    lang === "ar" ? unit.name_ar || unit.name : unit.name || unit.name_ar,
                    unit.short_name,
                  )
                : lang === "ar"
                  ? "وحدة"
                  : "Unit";
              const list = purchaseUomsByProduct.get(row.product_id) ?? [];
              list.push({
                unit_id: row.unit_id,
                factor_to_base: factor,
                purchase_price:
                  Math.round(
                    resolveUomUnitCost(baseCost, safeFactor(factor), priceById.get(row.id)) * 10000,
                  ) / 10000,
                label,
                quantity_increment: Number(row.quantity_increment ?? 1),
                is_default_purchase: row.is_default_purchase === true,
              });
              purchaseUomsByProduct.set(row.product_id, list);
            }
            const rowById = new Map((uomRows as any[]).map((row) => [row.id, row]));
            for (const row of barcodeRows) {
              const uom = rowById.get(row.product_uom_id);
              if (uom)
                barcodeLookup[row.barcode] = { product_id: uom.product_id, uom_id: uom.unit_id };
            }
          }
        } catch (uomError) {
          unitSettingsReady = false;
          console.warn("[purchase-pos] Item unit settings unavailable", uomError);
        }
      }
      setUnitBarcodeMap(barcodeLookup);
      setProducts(
        productRows.map((product) => {
          const baseUnit = product.unit_id
            ? uns?.find((u) => u.id === product.unit_id) || null
            : null;
          const baseCost = companyBaseCostById.get(product.id) ?? Number(product.cost_price || 0);
          const secondaryUoms = purchaseUomsByProduct.get(product.id) ?? [];
          const baseUomLabel = baseUnit
            ? formatUnitLabel(
                lang === "ar"
                  ? baseUnit.name_ar || baseUnit.name
                  : baseUnit.name || baseUnit.name_ar,
                baseUnit.short_name,
              )
            : lang === "ar"
              ? "وحدة الأساس"
              : "Base unit";
          const hasSecondaryDefault = secondaryUoms.some((u) => u.is_default_purchase);
          const baseUom: PurchaseUom = {
            unit_id: product.unit_id || "",
            factor_to_base: 1,
            purchase_price: baseCost,
            label: baseUomLabel,
            quantity_increment: 1,
            is_default_purchase: !hasSecondaryDefault,
          };
          const allPurchaseUoms = [
            baseUom,
            ...secondaryUoms.filter((u) => u.unit_id && u.unit_id !== product.unit_id),
          ];
          return {
            ...product,
            purchase_uoms: allPurchaseUoms,
          };
        }),
      );
      setPurchaseUomsLoaded(unitSettingsReady);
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

      // Auto-select warehouse
      if (loadedWarehouses.length > 0) {
        setWarehouseId((current) =>
          loadedWarehouses.some((w) => w.id === current)
            ? current
            : ((loadedWarehouses as Warehouse[]).find((w) => w.is_default) ?? loadedWarehouses[0])
                .id,
        );
      }

      // Use the stable system supplier for cash purchases. Avoid name matching,
      // which breaks when labels are renamed or translated.
      if (loadedSuppliers.length > 0) {
        const cashSupplier = loadedSuppliers.find((supplier) => supplier.is_system);
        setSupplierId((current) => current || cashSupplier?.id || loadedSuppliers[0].id);
      }
    } catch (err: any) {
      setCatalogLoading(false);
      console.error("Error loading POP meta:", err);
      toast.error(
        translateRpcError(
          err,
          lang === "ar" ? "ar" : "en",
          lang === "ar"
            ? "تعذر تحميل بيانات الشاشة (الأصناف والمستودعات والموردين). أعد المحاولة."
            : "Could not load screen data (products, warehouses, suppliers). Retry.",
        ),
      );
    }
  }

  async function loadStock(whId: string) {
    const { data } = await supabase
      .from("inventory")
      .select("product_id,quantity")
      .eq("warehouse_id", whId);
    const map: Record<string, number> = {};
    (data ?? []).forEach((r) => {
      map[r.product_id] = Number(r.quantity);
    });
    setStockMap(map);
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

  function clearAllFilters() {
    resetFilters();
    setSearch("");
  }

  /*
   * نموذج الفلترة الموحد (VortexFilterSheet) — نفس الشيت الجانبي المستخدم في
   * نقطة البيع وكل شاشات السجلات بدل لوحة مضمّنة خاصة بهذه الشاشة.
   */
  const catalogFilterDefinitions: FilterDefinition[] = useMemo(
    () => [
      {
        key: "category",
        label: lang === "ar" ? "التصنيف" : "Category",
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
              label: lang === "ar" ? "الماركة" : "Brand",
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
              label: lang === "ar" ? "الوحدة" : "Unit",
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
              label: lang === "ar" ? "بلد المنشأ" : "Origin",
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
              label: lang === "ar" ? "درجة الجودة" : "Quality grade",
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
              label: lang === "ar" ? "الماركة (المركبة)" : "Vehicle make",
              type: "select" as const,
              options: makes.map((m) => ({
                value: m.id,
                label: (lang === "ar" ? m.name_ar || m.name : m.name || m.name_ar) || m.name,
              })),
            },
            {
              key: "model",
              label: lang === "ar" ? "الموديل (المركبة)" : "Vehicle model",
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

  // Vehicle compatibility lookups — same filtering the Sales POS applies.
  const productCompatMap = useMemo(() => {
    const modelLookup = new Map(models.map((m) => [m.id, m]));
    const makeLookup = new Map(makes.map((mk) => [mk.id, mk]));
    const map = new Map<string, { makeName: string; modelName: string }[]>();
    for (const c of compatibilities) {
      const model = modelLookup.get(c.vehicle_model_id);
      if (!model) continue;
      const make = model.make_id ? makeLookup.get(model.make_id) : null;
      const makeName =
        lang === "ar" ? make?.name_ar || make?.name || "" : make?.name || make?.name_ar || "";
      const modelName =
        lang === "ar" ? model.name_ar || model.name || "" : model.name || model.name_ar || "";
      const list = map.get(c.product_id) || [];
      list.push({ makeName, modelName });
      map.set(c.product_id, list);
    }
    return map;
  }, [compatibilities, models, makes, lang]);

  // Add to purchase cart
  function addToCart(p: Product, requestedUom?: PurchaseUom | null) {
    if (!purchaseUomsLoaded) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل وحدات الشراء؛ حاول مجددًا بعد لحظة"
          : "Loading purchase units; try again in a moment.",
      );
      return;
    }
    const pName = lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar || p.name;
    const defaultUom = p.purchase_uoms?.find((unit) => unit.is_default_purchase) ??
      p.purchase_uoms?.find((unit) => unit.unit_id === p.unit_id) ?? {
        unit_id: p.unit_id ?? "",
        factor_to_base: 1,
        purchase_price: Number(p.cost_price || 0),
        label: p.unit?.short_name || (lang === "ar" ? "وحدة الأساس" : "Base unit"),
        quantity_increment: 1,
        is_default_purchase: true,
      };
    const purchaseUom = requestedUom ?? defaultUom;
    if (isForeignCurrency && !fx.rateReady) {
      toast.error(
        lang === "ar"
          ? `لا يوجد سعر صرف فعّال للعملة ${effectiveCurrency}`
          : `No effective rate for ${effectiveCurrency}`,
      );
      return;
    }
    setCart((prev) => {
      const existing =
        p.tracking === "BATCH" || p.tracking === "SERIAL"
          ? undefined
          : prev.find((l) => l.product_id === p.id && l.uom_id === (purchaseUom.unit_id || null));
      if (existing) {
        return prev.map((l) =>
          l.line_id === existing.line_id ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [
        ...prev,
        {
          line_id: crypto.randomUUID(),
          product_id: p.id,
          name: pName,
          sku: p.sku,
          unit_cost: Number(purchaseUom.purchase_price),
          base_cost: Number(purchaseUom.purchase_price),
          tax_rate: Number(p.tax_rate || 0),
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
  }

  function getDefaultPurchaseUom(product: Product): PurchaseUom {
    return (
      product.purchase_uoms?.find((unit) => unit.is_default_purchase) ??
      product.purchase_uoms?.find((unit) => unit.unit_id === product.unit_id) ?? {
        unit_id: product.unit_id ?? "",
        factor_to_base: 1,
        purchase_price: Number(product.cost_price || 0),
        label: product.unit?.short_name || (lang === "ar" ? "وحدة الأساس" : "Base unit"),
        quantity_increment: 1,
        is_default_purchase: true,
      }
    );
  }

  function updateCartLine(lineId: string, patch: Partial<CartLine>) {
    setCart((prev) =>
      prev.map((line) => {
        if (line.line_id !== lineId) return line;
        return { ...line, ...patch };
      }),
    );
  }

  /** Commit a quantity. `null` (empty field mid-edit) leaves the line intact. */
  function setQty(lineId: string, qty: number | null) {
    if (qty === null || Number.isNaN(qty)) return;
    if (qty <= 0) {
      setCart((prev) => prev.filter((l) => l.line_id !== lineId));
    } else {
      setCart((prev) => prev.map((l) => (l.line_id === lineId ? { ...l, quantity: qty } : l)));
    }
  }

  function setCost(lineId: string, cost: number) {
    setCart((prev) =>
      prev.map((l) =>
        l.line_id === lineId
          ? {
              ...l,
              unit_cost: Math.max(0, cost),
              base_cost: Math.max(0, cost),
            }
          : l,
      ),
    );
  }

  /** تبديل وحدة الشراء: الكمية تعود إلى 1 من الوحدة الجديدة، والتكلفة تصبح تكلفة الوحدة. */
  function changePurchaseUom(lineId: string, unitId: string) {
    const line = cart.find((entry) => entry.line_id === lineId);
    const option = line?.purchase_uoms.find((uom) => (uom.unit_id || "") === (unitId || ""));
    if (!line || !option) return;
    if ((line.uom_id || "") === (option.unit_id || "")) return;

    setCart((current) =>
      current.map((entry) =>
        entry.line_id === lineId
          ? {
              ...entry,
              uom_id: option.unit_id || null,
              uom_factor: safeFactor(option.factor_to_base),
              uom_label: option.label,
              quantity: defaultQuantityForUnit(option.quantity_increment),
              quantity_increment: option.quantity_increment,
              unit_cost: option.purchase_price,
              base_cost: option.purchase_price,
            }
          : entry,
      ),
    );
  }

  // Barcode Handler
  const handleBarcode = (code: string): boolean => {
    const raw = normalizeScannedCode(code);
    if (!raw) return false;
    const trimmed =
      resolveBarcode(
        raw,
        (candidate) =>
          Boolean(unitBarcodeMap[candidate]) ||
          products.some(
            (p) =>
              p.barcode?.toLowerCase() === candidate.toLowerCase() ||
              p.sku?.toLowerCase() === candidate.toLowerCase(),
          ),
      ) ?? raw;
    if (!purchaseUomsLoaded) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل وحدات الشراء؛ حاول مجددًا بعد لحظة"
          : "Loading purchase units; try scanning again in a moment.",
      );
      return false;
    }
    const mapped = unitBarcodeMap[trimmed];
    if (mapped) {
      const product = products.find((item) => item.id === mapped.product_id);
      const uom = product?.purchase_uoms?.find((unit) => unit.unit_id === mapped.uom_id);
      if (product && uom) {
        addToCart(product, uom);
        lastScanRef.current = {
          id: product.id,
          name: (lang === "ar" ? product.name_ar || product.name : product.name) ?? "",
          price: uom.purchase_price,
          unit: uom.label,
        };
        toast.success(
          lang === "ar"
            ? `تمت إضافة: ${product.name_ar || product.name} (${uom.label})`
            : `Added: ${product.name} (${uom.label})`,
        );
        return true;
      }
    }
    // Do not report a false miss while later catalog pages are still loading.
    if (!catalogComplete) {
      toast.info(
        lang === "ar"
          ? "جارٍ تحميل بقية أصناف المشتريات؛ أعد المسح بعد لحظة"
          : "Purchase catalog is still loading; scan again in a moment.",
      );
      return false;
    }

    const found = products.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === trimmed.toLowerCase()) ||
        (p.sku && p.sku.toLowerCase() === trimmed.toLowerCase()),
    );
    if (found) {
      const baseUom =
        found.barcode?.toLowerCase() === trimmed.toLowerCase()
          ? found.purchase_uoms?.find((unit) => unit.unit_id === found.unit_id)
          : undefined;
      addToCart(found, baseUom);
      lastScanRef.current = {
        id: found.id,
        name: (lang === "ar" ? found.name_ar || found.name : found.name || found.name_ar) ?? "",
        price: baseUom?.purchase_price ?? found.cost_price,
        unit: baseUom?.label,
      };
      toast.success(
        lang === "ar"
          ? `تمت إضافة: ${found.name_ar || found.name}`
          : `Added: ${found.name || found.name_ar}`,
      );
      return true;
    }
    toast.error(lang === "ar" ? "لم يتم العثور على الصنف بالباركود" : "Product barcode not found");
    return false;
  };

  /** Camera scans report the product back to the viewfinder chip. */
  const scanFromCamera = (code: string): ScanOutcome => {
    lastScanRef.current = null;
    const alreadyInCartIds = new Set(cart.map((line) => line.product_id));
    const ok = handleBarcode(code);
    const hit = lastScanRef.current as {
      name: string;
      price?: number;
      unit?: string;
      id: string;
    } | null;
    if (!ok || !hit) {
      return {
        ok: false,
        label: lang === "ar" ? "لا يوجد صنف بهذا الباركود" : "No item for this barcode",
      };
    }
    return {
      ok: true,
      label: hit.name,
      detail: [hit.unit, displayMoney(Number(hit.price ?? 0))].filter(Boolean).join(" · "),
      tone: alreadyInCartIds.has(hit.id) ? "repeat" : "success",
    };
  };

  const openCameraScan = () => {
    if (!isDesktop) setInlineScanOpen((v) => !v);
    else setScannerOpen(true);
  };

  useEffect(() => {
    scanHandlerRef.current = handleBarcode;
  });

  useKeyboardWedge({
    onScan: (scanned) => {
      if (scanHandlerRef.current(scanned) === false) playScanFeedback("error");
    },
    disabled: scannerOpen || !catalogConfig.enableBarcode || !barcodeReaderEnabled,
  });

  // Hotkeys: F2 search, F4 submit, Esc clear
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4" || (e.ctrlKey && e.key === "Enter")) {
        e.preventDefault();
        void submitPurchase();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cart, warehouseId, supplierId, paymentMethod, paid, discount, note]);

  // Financial calculations
  const round2 = (v: number) =>
    (Math.round((Math.abs(v) + Number.EPSILON) * 100) / 100) * (v < 0 ? -1 : 1);
  const subtotal = round2(cart.reduce((s, l) => s + round2(l.unit_cost * l.quantity), 0));
  const taxTotal = round2(
    cart.reduce(
      (s, l) => s + round2(round2(l.unit_cost * l.quantity) * ((Number(l.tax_rate) || 0) / 100)),
      0,
    ),
  );
  const discountN = round2(Number(discount || 0));
  const total = round2(Math.max(0, subtotal + taxTotal - discountN));
  // المستند والتكلفة ورصيد المورد بالعملة الأساسية. حقل «المدفوع» يُدخَل بعملة الدفع
  // (state `paid` بعملة الدفع)، ويُحوَّل للأساسي بسعر الصرف المجمّد عند الحفظ.
  const toBaseAmount = (amount: number) => round2(amount);
  const payRate = isForeignCurrency ? fxRate : 1;
  /** قيمة «سداد كامل» بعملة الدفع. */
  const totalInPay = isForeignCurrency ? fromBase(total, payRate) : total;
  const splitPaidN = splitCashTenderTotal(
    splitPaymentLines.map((line) => ({
      method:
        splitPaymentMethods.find((candidate) => candidate.id === line.methodId)?.legacyValue ??
        line.methodId,
      // كل سطر بعملته: المبلغ بالأساسي = المبلغ × سعر سطره (E6: لا سعر 1 مفترض).
      amount: tenderBaseAmount(line, baseCurrency),
    })),
  );
  /** المدفوع بعملة الدفع كما أدخله المستخدم. */
  const paidOriginalN =
    paymentMethod === "credit" || paymentMethod === "split"
      ? 0
      : paidManuallyEdited
        ? Number(paid || 0)
        : totalInPay;
  const paidBaseRaw = isForeignCurrency ? toBase(paidOriginalN, payRate) : paidOriginalN;
  const paidTolerance = round2(Math.max(0.01, payRate * 0.005));
  /** المدفوع بالأساسي (السداد الكامل بعملة أجنبية يطابق الإجمالي حرفيًا). */
  const paidN =
    paymentMethod === "credit"
      ? 0
      : paymentMethod === "split"
        ? splitPaidN
        : isForeignCurrency && Math.abs(paidBaseRaw - total) <= paidTolerance
          ? total
          : paidBaseRaw;
  const singlePaymentVessel = usePurchasePaymentVessel({
    paymentMethod,
    settlement: paymentSelection,
    setSettlement: setPaymentSelection,
    paymentCurrency: effectiveCurrency,
    cashTender: paymentMethod === "split" ? 0 : paidN,
    disabled: paymentMethod === "split" || paymentMethod === "credit",
    lang: lang === "ar" ? "ar" : "en",
  });
  const checkoutHasCredit =
    paymentMethod === "credit" || (paymentMethod === "split" && paidN < total);
  const isOverpaid = Number.isFinite(paidN) && paidN > total;
  // المورد النقدي لا يحمل رصيدًا: لا آجل معه، فيُسدَّد كامل الفاتورة فورًا.
  const isCashSupplierSelected = Boolean(
    suppliers.find((supplier) => supplier.id === supplierId)?.is_system,
  );
  const cashSupplierHasDeferred =
    isCashSupplierSelected && Math.round((total - (Number(paidN) || 0)) * 100) / 100 > 0;
  useEffect(() => {
    if (isCashSupplierSelected && paymentMethod === "credit") {
      setPaymentMethod("cash");
      setPaid("");
      setPaidManuallyEdited(false);
      setPaymentSelection((s) => ({ ...s, method: "cash", paymentMethodId: "cash" }));
    }
  }, [isCashSupplierSelected, paymentMethod]);

  // Filter products
  const filtered = useMemo(() => {
    const q = search.trim();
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

    const matching = products.filter((p) => {
      if (q) {
        const matchesFuzzy =
          fuzzyMatch(p.name_ar ?? p.name, q) ||
          fuzzyMatch(p.name, q) ||
          fuzzyMatch(p.sku, q) ||
          fuzzyMatch(p.barcode, q);
        if (!matchesFuzzy) return false;
      }
      if (selectedCategory && p.category_id !== selectedCategory) return false;
      if (catalogConfig.enableBrands && selectedBrand && p.brand_id !== selectedBrand) return false;
      if (catalogConfig.enableUnits && selectedUnit && p.unit_id !== selectedUnit) return false;
      if (catalogConfig.enableOrigins && selectedOrigin && p.origin_id !== selectedOrigin)
        return false;
      if (
        catalogConfig.enableQualityGrades &&
        selectedQuality &&
        p.quality_grade_id !== selectedQuality
      )
        return false;
      if (catalogConfig.enableMakesAndModels && compatibleWithMake && !compatibleWithMake.has(p.id))
        return false;
      if (
        catalogConfig.enableMakesAndModels &&
        compatibleWithModel &&
        !compatibleWithModel.has(p.id)
      )
        return false;
      return true;
    });
    return [...matching].sort((a, b) => {
      switch (catalogSort) {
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
    stockMap,
    lang,
  ]);

  // Progressive rendering: 60 items per batch on desktop & mobile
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

  const visibleFiltered = useMemo(
    () => filtered.slice(0, catalogVisibleLimit),
    [filtered, catalogVisibleLimit],
  );

  useEffect(() => {
    const sentinel = catalogSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setCatalogVisibleLimit((prev) => Math.min(prev + 60, filtered.length));
        }
      },
      {
        root: catalogScrollRootRef.current,
        rootMargin: "300px",
      },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filtered.length, catalogVisibleLimit, viewMode]);

  const tableRows = useMemo(() => {
    const valueFor = (product: Product): string | number => {
      switch (catalogTableSort.key) {
        case "code":
          return product.sku || product.barcode || "";
        case "cost":
          return Number(product.cost_price) || 0;
        case "stock":
          return Number(stockMap[product.id] ?? 0);
        default:
          return lang === "ar"
            ? product.name_ar || product.name
            : product.name || product.name_ar || "";
      }
    };
    const factor = catalogTableSort.direction === "asc" ? 1 : -1;
    return [...visibleFiltered].sort((left, right) => {
      const a = valueFor(left);
      const b = valueFor(right);
      return typeof a === "number" && typeof b === "number"
        ? (a - b) * factor
        : String(a).localeCompare(String(b), lang, { numeric: true, sensitivity: "base" }) * factor;
    });
  }, [visibleFiltered, catalogTableSort, stockMap, lang]);

  // Create Supplier — the SAME form used by the Suppliers page.
  function handleSupplierSaved(record: { id: string; name: string; phone?: string | null }) {
    setSuppliers((prev) => [record as Supplier, ...prev]);
    setSupplierId(record.id);
    toast.success(lang === "ar" ? "تمت إضافة المورد بنجاح" : "Supplier added successfully");
  }

  // Submit Purchase Invoice
  async function submitPurchase() {
    if (loading) return;
    if (!warehouseId) {
      return toast.error(
        lang === "ar" ? "يرجى تحديد مستودع الاستلام" : "Please select receiving warehouse",
      );
    }
    if (!supplierId) {
      return toast.error(lang === "ar" ? "يرجى اختيار المورد" : "Please select a supplier");
    }
    if (cart.length === 0) {
      return toast.error(lang === "ar" ? "سلة المشتريات فارغة" : "Purchase cart is empty");
    }
    if (discountN > subtotal) {
      return toast.error(
        lang === "ar"
          ? "الخصم لا يمكن أن يتجاوز إجمالي البنود قبل الضريبة"
          : "Discount cannot exceed subtotal before tax",
      );
    }
    if (!Number.isFinite(paidN) || paidN < 0 || isOverpaid) {
      return toast.error(
        lang === "ar"
          ? "يجب أن يكون المبلغ المدفوع بين صفر وإجمالي الفاتورة"
          : "Paid amount must be between zero and the invoice total",
      );
    }

    if (singlePaymentVessel.mismatch && singlePaymentVessel.mismatchMessage) {
      return toast.error(singlePaymentVessel.mismatchMessage);
    }

    if (cashSupplierHasDeferred) {
      return toast.error(
        lang === "ar"
          ? "لا يمكن الشراء بالآجل من المورد النقدي؛ سدّد كامل قيمة الفاتورة أو اختر موردًا مسجّلًا"
          : "Cash supplier purchases cannot be on credit; pay the full invoice or choose a registered supplier",
      );
    }

    const invalid = cart.find((l) => l.quantity <= 0 || l.unit_cost < 0);
    if (invalid) {
      return toast.error(
        lang === "ar"
          ? "يجب أن تكون الكمية موجبة وتكلفة الوحدة صحيحة"
          : "Invalid quantity or cost price",
      );
    }
    const zeroCost = cart.find((l) => !(Number(l.unit_cost) > 0));
    if (zeroCost) {
      return toast.error(
        lang === "ar"
          ? `لا يمكن الشراء بسعر صفر — أدخل سعر شراء للبند: ${zeroCost.name}`
          : `Cannot purchase at zero price — enter a cost for: ${zeroCost.name}`,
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

    const purchaseSplits: Array<{
      method: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      amount: number;
      currencyCode: string | null;
      exchangeRate: number;
      originalAmount: number | null;
      reference: string | null;
    }> = splitPaymentLines
      .map((line) => {
        const method = splitPaymentMethods.find((candidate) => candidate.id === line.methodId);
        return method
          ? {
              method: method.legacyValue,
              paymentMethodId: method.id,
              cashboxId: line.cashboxId ?? null,
              bankAccountId: line.bankAccountId ?? null,
              // المبلغ بالأساسي، مع عملة السطر ومبلغه الأصلي وسعره المجمّد.
              // E6/M3: لا تُفترض الأساسية ولا سعر 1 — السطر الناقص يُمنع قبل الإرسال.
              amount: tenderBaseAmount(line, baseCurrency),
              currencyCode: normalizeCurrencyCode(line.currencyCode),
              exchangeRate:
                normalizeCurrencyCode(line.currencyCode) === normalizeCurrencyCode(baseCurrency)
                  ? 1
                  : Number(line.exchangeRate) || 0,
              originalAmount: round2(Number(line.amount) || 0) || null,
              reference: line.reference?.trim() || null,
            }
          : null;
      })
      .filter((line): line is NonNullable<typeof line> => Boolean(line && line.amount > 0));
    // الجزء غير المخصّص من الإجمالي يبقى آجلًا؛ نرسله سطرًا صريحًا حتى يقبل الخادم
    // توزيعًا مثل «نقد + آجل» بدل رفضه لأن الطرق أقل من اثنتين.
    const splitDeferred = round2(total - splitPaidN);
    if (
      paymentMethod === "split" &&
      splitDeferred > 0 &&
      !purchaseSplits.some((line) => line.method === "credit")
    ) {
      purchaseSplits.push({
        method: "credit",
        paymentMethodId: null,
        cashboxId: null,
        bankAccountId: null,
        amount: splitDeferred,
        currencyCode: baseCurrency || null,
        exchangeRate: 1,
        originalAmount: splitDeferred,
        reference: null,
      });
    }

    if (paymentMethod === "split") {
      const currencyBlock = tenderCurrencyBlockReason(
        splitPaymentLines.map((line) => {
          const method = splitPaymentMethods.find((candidate) => candidate.id === line.methodId);
          const fixedVessel =
            method?.ledgerKind === "WALLET"
              ? companyWallets.find((account) => account.id === line.bankAccountId)
              : method?.ledgerKind === "BANK" || method?.ledgerKind === "CARD"
                ? companyBanks.find((account) => account.id === line.bankAccountId)
                : undefined;
          return {
            amount: line.amount,
            currencyCode: line.currencyCode,
            exchangeRate: line.exchangeRate,
            label: method?.nameAr ?? null,
            isTender: Boolean(method) && !isSplitAllocationOnly(method?.legacyValue),
            fixedCurrencyVessel: fixedVessel ?? null,
          };
        }),
        baseCurrency,
        lang === "ar" ? "ar" : "en",
      );
      if (currencyBlock) return toast.error(currencyBlock);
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
      const currentSup = suppliers.find((s) => s.id === supplierId);

      // Carry an electronic payment reference in the existing note so the RPC
      // contract and offline sync format stay unchanged.
      const composedNote = (() => {
        const parts: string[] = [];
        if (note.trim()) parts.push(note.trim());
        if (
          (selectedPurchasePaymentMethod?.requiresReference ||
            paymentMethod === "bank_transfer" ||
            paymentMethod === "mobile_money") &&
          transferRef.trim()
        ) {
          parts.push(
            `${selectedPurchasePaymentMethod?.nameAr ?? (paymentMethod === "mobile_money" ? (lang === "ar" ? "مرجع المحفظة" : "Wallet reference") : lang === "ar" ? "رقم الحوالة" : "Transfer no.")}: ${transferRef.trim()}`,
          );
        }
        return parts.length ? parts.join(" — ") : null;
      })();

      let invoiceId: string | null = null;
      let error: any = null;

      // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (create_purchase سابقًا).
      // التحقق والإدراج والمحاسبة والمخزون في معاملة واحدة داخل الباك اند؛
      // ترجمة الأخطاء تبقى في الواجهة كما كانت مع RPC.
      let res: { invoiceId: string };
      try {
        if (isForeignCurrency && !fx.rateReady) {
          throw new Error(
            lang === "ar"
              ? `لا يوجد سعر صرف فعّال للعملة ${effectiveCurrency}`
              : `No effective rate for ${effectiveCurrency}`,
          );
        }
        res = await executePurchase({
          warehouseId,
          supplierId,
          walkInName: activeWalkInName || null,
          currencyCode: baseCurrency,
          exchangeRate: 1,
          // الدفع المفرد: عملته وسعره والمبلغ كما أُدخل بعملته (لا يُعاد حسابه من الأساسي).
          paymentCurrencyCode: paymentMethod !== "split" && paidN > 0 ? effectiveCurrency : null,
          paymentExchangeRate: paymentMethod !== "split" && paidN > 0 ? payRate : null,
          paymentOriginalAmount:
            paymentMethod !== "split" && paidN > 0 ? round2(paidOriginalN) : null,
          invoiceDate: purchaseDate,
          paymentMethod:
            paymentMethod === "split"
              ? "split"
              : (selectedPurchasePaymentMethod?.legacyValue ?? toLegacyPaymentValue(paymentMethod)),
          cashboxId:
            paymentMethod === "split"
              ? null
              : paymentSelection.cashboxId ||
                (paidN > 0 ? singlePaymentVessel.cashboxId : null) ||
                null,
          bankAccountId:
            paymentMethod === "split"
              ? null
              : paymentSelection.bankAccountId ||
                (paidN > 0 ? singlePaymentVessel.bankAccountId : null) ||
                null,
          paymentMethodId:
            paymentMethod === "split" ? null : paymentSelection.paymentMethodId || paymentMethod,
          paymentReference:
            paymentSelection.reference ||
            paymentSelection.paymentReference ||
            transferRef.trim() ||
            null,
          paid: toBaseAmount(paidN),
          discount: toBaseAmount(discountN),
          note: composedNote as any,
          items: cart.map((l) => ({
            productId: l.product_id,
            quantity: Number(l.quantity),
            unitCost: Number(l.unit_cost),
            taxRate: Number(l.tax_rate),
            batchNumber: l.batch_number.trim() || null,
            expiryDate: l.expiry_date || null,
            uomId: l.uom_id || null,
          })),
          paymentSplits: paymentMethod === "split" ? purchaseSplits : [],
        });
      } catch (fnErr: any) {
        throw new Error(
          translateRpcError(
            fnErr,
            lang === "ar" ? "ar" : "en",
            lang === "ar" ? "تعذر تسجيل فاتورة المشتريات" : "Failed to record purchase invoice",
          ),
        );
      }
      invoiceId = res.invoiceId;
      error = null;

      if (error) throw error;

      // جلب رقم الفاتورة الفعلي الذي أنشأه الـ RPC لعرضه في الطباعة والتلميح.
      let invoiceNumber: string | null = null;
      if (invoiceId) {
        try {
          const { data: invRow } = await (supabase as any)
            .from("purchase_invoices")
            .select("invoice_number")
            .eq("id", invoiceId)
            .maybeSingle();
          invoiceNumber = invRow?.invoice_number ?? null;
        } catch {
          invoiceNumber = null;
        }
      }

      // Update local stock map with added quantities
      setStockMap((prev) => {
        const next = { ...prev };
        cart.forEach((c) => {
          next[c.product_id] = (next[c.product_id] ?? 0) + Number(c.quantity);
        });
        return next;
      });

      toast.success(
        lang === "ar"
          ? `تم تسجيل فاتورة الشراء وتحديث المخزون بنجاح${invoiceNumber ? ` — فاتورة ${invoiceNumber}` : ""}`
          : `Purchase recorded successfully${invoiceNumber ? ` — Invoice ${invoiceNumber}` : ""}`,
      );

      const remainingDebt = Math.max(0, total - paidN);
      const effectivePaid = Math.min(Math.max(paidN, 0), total);
      const finalInvoiceNumber = invoiceNumber ?? String(invoiceId ?? "").slice(0, 8);

      // الشراء غيّر متوسط التكلفة وربما تكلفة الوحدات: نعيد تحميل الكتالوج هنا وفي
      // باقي الشاشات صراحةً، دون الاعتماد على وصول حدث Realtime.
      void loadAll();
      invalidateProductCaches(walkInQueryClient);

      // Unified Operation Success Experience (matches Sales POS & Custody Delivery)
      setPurchaseSuccess({
        id: invoiceId ?? finalInvoiceNumber,
        number: finalInvoiceNumber,
        total,
        paid: effectivePaid,
        remaining: remainingDebt,
        // المستند ورصيد المورد بالعملة الأساسية؛ عملة الدفع تُعرض منفصلة.
        currency: resolveCurrencySymbol(baseCurrency || "YER"),
        payment:
          effectivePaid > 0 || paymentMethod === "credit"
            ? {
                receiptNumber: finalInvoiceNumber,
                date: purchaseDate,
                amount: effectivePaid,
                method:
                  paymentMethod === "split"
                    ? "split"
                    : (selectedPurchasePaymentMethod?.legacyValue ??
                      toLegacyPaymentValue(paymentMethod)),
                methodId:
                  paymentMethod === "split"
                    ? null
                    : paymentSelection.paymentMethodId ||
                      selectedPurchasePaymentMethod?.id ||
                      paymentMethod,
              }
            : null,
        paymentCurrency:
          paymentMethod !== "split" && isForeignCurrency && effectivePaid > 0 && payRate > 0
            ? { code: effectiveCurrency, amount: round2(paidOriginalN), rate: payRate }
            : null,
        paymentAccount:
          paymentMethod !== "split" && effectivePaid > 0
            ? paymentSelection.cashboxName || paymentSelection.bankAccountName || null
            : null,
        paymentReference:
          paymentMethod !== "split"
            ? paymentSelection.reference ||
              paymentSelection.paymentReference ||
              transferRef.trim() ||
              null
            : null,
        paymentSplits:
          paymentMethod === "split"
            ? purchaseSplits.map((line) => ({
                method: line.method,
                methodId: line.paymentMethodId,
                amount: line.amount,
              }))
            : null,
        customer: currentSup
          ? {
              id: currentSup.id,
              name: currentSup.name,
              phone: currentSup.phone ?? null,
              balance: typeof currentSup.balance === "number" ? currentSup.balance : remainingDebt,
              hasLedgerActivity: true,
            }
          : {
              id: supplierId || "cash",
              name: documentPartyName(
                activeWalkInName,
                selectedSupplier?.name,
                lang === "ar" ? "مورد نقدي" : "Cash Supplier",
              ),
              phone: null,
              balance: 0,
            },
        invoice: {
          id: invoiceId ?? finalInvoiceNumber,
          invoiceNumber: finalInvoiceNumber,
          date: purchaseDate,
          currencyCode: baseCurrency || null,
          subtotal,
          tax: taxTotal,
          discount: discountN,
          total,
          paid: effectivePaid,
          remaining: remainingDebt,
          status:
            remainingDebt > 0
              ? effectivePaid > 0
                ? lang === "ar"
                  ? "سداد جزئي"
                  : "Partial"
                : lang === "ar"
                  ? "آجل / غير مدفوع"
                  : "Unpaid"
              : lang === "ar"
                ? "مسدد بالكامل"
                : "Paid",
          linesCount: cart.length,
        },
      });

      const printSettings = getUnifiedPrintSettings();
      const printOverride = printSettings.overrides.purchase_invoice;
      const printBehavior = printOverride?.behavior ?? printSettings.behavior;
      const printRequest: PrintRequest = {
        documentType: "purchase_invoice",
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
          docType: "purchase_invoice",
          title: lang === "ar" ? "فاتورة مشتريات" : "Purchase Invoice",
          number: finalInvoiceNumber,
          date: purchaseDate,
          partyLabel: lang === "ar" ? "المورد" : "Supplier",
          partyName: documentPartyName(
            activeWalkInName,
            currentSup?.name,
            lang === "ar" ? "مورد نقدي" : "Cash Supplier",
          ),
          partyPhone: currentSup?.phone ?? undefined,
          warehouse: warehouses.find((w) => w.id === warehouseId)?.name ?? undefined,
          payment:
            lang === "ar"
              ? (selectedPurchasePaymentMethod?.nameAr ?? paymentMethod)
              : (selectedPurchasePaymentMethod?.nameEn ?? paymentMethod),
          status:
            remainingDebt > 0
              ? effectivePaid > 0
                ? lang === "ar"
                  ? "سداد جزئي"
                  : "Partial"
                : lang === "ar"
                  ? "آجل / غير مدفوع"
                  : "Unpaid"
              : lang === "ar"
                ? "مسدد بالكامل"
                : "Paid",
          currency: selectedCurrency?.symbol ?? effectiveCurrency,
          subtotal,
          tax: taxTotal,
          discount: discountN,
          total,
          paid: effectivePaid,
          balance: remainingDebt,
          notes: composedNote ?? undefined,
          company: companyProfile
            ? {
                name: companyProfile.name ?? "",
                address: companyProfile.address ?? undefined,
                phone: companyProfile.phone ?? undefined,
                vat: companyProfile.taxNumber ?? undefined,
              }
            : undefined,
          lines: cart.map((l) => ({
            product: l.name,
            unit: l.uom_label || undefined,
            qty: l.quantity,
            price: l.unit_cost,
            total: Math.round(l.unit_cost * l.quantity * (1 + l.tax_rate / 100) * 100) / 100,
          })),
        },
      };

      lastPurchasePrintRequestRef.current = printRequest;

      // Automatic printing is disabled by default; the user uses the clear Print button on the modal.
      if (printBehavior === "direct") {
        void printUnifiedDocument(printRequest);
      }

      // Reset cart and payment
      setCart([]);
      if (activeWalkInName) {
        setWalkInName("");
        void walkInQueryClient.invalidateQueries({ queryKey: walkInNamesQueryKey("supplier") });
      }
      setPaid("");
      setPaidManuallyEdited(false);
      setDiscount("");
      setNote("");
      setTransferRef("");
    } catch (e: any) {
      // كل خطأ من RPC يمر بطبقة الترجمة الموحدة قبل أن يراه المستخدم.
      toast.error(
        translateRpcError(
          e,
          lang === "ar" ? "ar" : "en",
          lang === "ar"
            ? "حدث خطأ أثناء حفظ الفاتورة. لم تُحفظ أي كمية أو تُعدّل أي رصيد."
            : "Failed to record the purchase. No quantity was saved and no balance changed.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  const selectedSupplier = suppliers.find((s) => s.id === supplierId);

  function openPurchaseQuotation() {
    if (cart.length === 0) {
      return toast.error(lang === "ar" ? "السلة فارغة" : "Purchase cart is empty");
    }
    setQuoteRequest({
      doc: {
        docType: "quotation",
        title: lang === "ar" ? "عرض أسعار شراء" : "Purchase Price Preview",
        number: lang === "ar" ? "عرض أسعار" : "QUOTE",
        date: purchaseDate,
        partyLabel: lang === "ar" ? "المورد" : "Supplier",
        partyName: documentPartyName(
          activeWalkInName,
          selectedSupplier?.name,
          lang === "ar" ? "لم يتم اختيار مورد" : "No supplier selected",
        ),
        status: lang === "ar" ? "معاينة فقط" : "Preview only",
        currency: selectedCurrency?.symbol ?? effectiveCurrency,
        subtotal,
        tax: taxTotal,
        discount: discountN,
        total,
        paid: 0,
        balance: total,
        notes:
          lang === "ar"
            ? "هذه معاينة لأسعار الشراء فقط ولا تسجل أي عملية."
            : "Preview only. No purchase is recorded.",
        lines: cart.map((line) => ({
          product: line.name,
          unit: line.uom_label || undefined,
          qty: line.quantity,
          price: line.unit_cost,
          total: line.unit_cost * line.quantity * (1 + line.tax_rate / 100),
        })),
      },
      documentType: "quotation",
      rtl: lang === "ar",
    });
  }

  return (
    <>
      {/* شريط التنقل الجانبي لصفحات قسم المشتريات — يظهر من lg لأعلى */}
      <SectionSideNav section="procurement" className="pos-side-nav" />
      <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden bg-[radial-gradient(ellipse_at_top,_color-mix(in_oklab,var(--primary)_8%,transparent),transparent_48%)] p-0 sm:gap-1 sm:p-1 min-[800px]:grid-cols-[minmax(0,1fr)_clamp(300px,28vw,400px)] min-[800px]:grid-rows-[auto_minmax(0,1fr)]">
        {/* ─── Top Executive Command Deck (phones & tablets) — مطابق لنقطة البيع ─── */}
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-1 self-start overflow-visible rounded-xl border border-border/80 bg-surface px-1.5 py-1.5 shadow-xs sm:gap-2 sm:px-3 sm:py-2 min-[800px]:hidden">
          {/* Quick Command Controls: Supplier, Warehouse, Date, Barcode, Guide */}
          <div className="flex w-full min-w-0 flex-1 items-center gap-1 sm:gap-1.5 md:gap-2">
            {/* Supplier Selector */}
            <div className="flex min-w-0 flex-1 items-center gap-1 2xl:flex-none">
              <PartyPicker
                options={suppliers}
                value={supplierId}
                onChange={setSupplierId}
                walkInName={walkInName}
                onWalkInNameChange={setWalkInName}
                lang={lang}
                label={lang === "ar" ? "المورد" : "Supplier"}
                kind="supplier"
                className="h-10 w-full min-w-0 max-w-none flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
              />
              <button
                type="button"
                onClick={() => setNewSupplierOpen(true)}
                disabled={!canManageSuppliers}
                className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-sm transition hover:border-primary/40 hover:bg-primary/15 active:scale-95 disabled:opacity-40"
                title={lang === "ar" ? "إضافة مورد جديد" : "Add supplier"}
                aria-label={lang === "ar" ? "إضافة مورد جديد" : "Add supplier"}
              >
                <UserPlus className="h-4 w-4" />
              </button>
            </div>

            {/* منتقي المستودع الموحد — أيقونة على الجوال، واسم المستودع من sm */}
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

            <div className="flex shrink-0 items-center gap-1 2xl:contents">
              {/* Purchase Date */}
              <PosDatePicker
                value={purchaseDate}
                onChange={setPurchaseDate}
                lang={lang}
                label={lang === "ar" ? "تاريخ الفاتورة" : "Invoice date"}
                responsive
                className="pos-date-responsive w-9 min-[780px]:w-[180px]"
                controlClassName="!min-w-0"
              />
              <FiscalLockHint date={purchaseDate} isArabic={lang === "ar"} className="ms-0" />

              {catalogConfig.enableBarcode &&
                (isDesktop && !isTouchDevice ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !barcodeReaderEnabled;
                      setBarcodeReaderEnabled(next);
                      localStorage.setItem("purchase_pos_barcode_reader_enabled", String(next));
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
              <PageGuideButton
                config={purchasePosGuideConfig}
                className="!size-8 shrink-0 sm:!size-9"
              />
            </div>
          </div>
        </header>

        {/* ─── Main Content Split: Catalog (Desktop) & Cart (All) ─── */}
        <div className="grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)] items-stretch gap-0 sm:gap-2 min-[800px]:contents">
          {/* ─── Products Panel (Desktop & Tablet) ─── */}
          {isDesktop && (
            <div className="pos-catalog-panel flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface/95 p-1.5 shadow-sm ring-1 ring-background/40 sm:rounded-3xl sm:p-2 min-[800px]:col-start-1 min-[800px]:row-start-2">
              <div className="mb-1.5 rounded-xl border border-border/70 bg-surface/90 p-1.5 shadow-sm sm:rounded-2xl sm:p-2">
                <div className="pos-sale-context flex min-w-0 items-center gap-1.5">
                  <div className="min-w-[170px] flex-1">
                    <div className="mb-1 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground min-[1200px]:block">
                      {lang === "ar" ? "البيانات الأساسية" : "Purchase context"}
                    </div>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <PartyPicker
                        options={suppliers}
                        value={supplierId}
                        onChange={setSupplierId}
                        walkInName={walkInName}
                        onWalkInNameChange={setWalkInName}
                        lang={lang}
                        label={lang === "ar" ? "المورد" : "Supplier"}
                        kind="supplier"
                        className="h-10 w-full min-w-0 max-w-none flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                      />
                      <button
                        type="button"
                        onClick={() => setNewSupplierOpen(true)}
                        disabled={!canManageSuppliers}
                        className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-sm transition hover:border-primary/40 hover:bg-primary/15 active:scale-95 disabled:opacity-40"
                        title={lang === "ar" ? "إضافة مورد جديد" : "Add supplier"}
                        aria-label={lang === "ar" ? "إضافة مورد جديد" : "Add supplier"}
                      >
                        <UserPlus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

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

                  <div className="pos-sale-date min-w-0 shrink">
                    <div className="mb-1 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground min-[1200px]:block">
                      {lang === "ar" ? "تاريخ الشراء" : "Invoice date"}
                    </div>
                    <PosDatePicker
                      value={purchaseDate}
                      onChange={setPurchaseDate}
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
                            localStorage.setItem(
                              "purchase_pos_barcode_reader_enabled",
                              String(next),
                            );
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

                    <PageGuideButton config={purchasePosGuideConfig} className="!size-9 shrink-0" />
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
                onSearchKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleBarcode(search);
                  }
                }}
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
                  <CatalogSkeleton viewMode={viewMode} />
                ) : filtered.length === 0 ? (
                  <div className="grid place-items-center py-20 text-center text-sm text-muted-foreground">
                    <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl border border-border bg-surface shadow-xs">
                      <ScanBarcode className="h-7 w-7 text-primary opacity-60" />
                    </div>
                    <div className="font-bold text-foreground">
                      {lang === "ar" ? "لا توجد منتجات مطابقة" : "No matching products"}
                    </div>
                    <p className="mt-1 max-w-xs text-xs text-muted-foreground">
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
                  <div className="pos-product-grid grid gap-2.5">
                    {visibleFiltered.map((p) => {
                      const stock = stockMap[p.id] ?? 0;
                      const purchaseUom = getDefaultPurchaseUom(p);
                      const stockInPurchaseUnit =
                        stock / Math.max(purchaseUom.factor_to_base, 0.000000001);
                      const catLabel =
                        lang === "ar"
                          ? p.category?.name_ar || p.category?.name
                          : p.category?.name || p.category?.name_ar;
                      const brandLabel = p.brand
                        ? lang === "ar"
                          ? p.brand.name_ar || p.brand.name
                          : p.brand.name || p.brand.name_ar
                        : null;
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
                          onClick={() => addToCart(p)}
                          className="group relative flex flex-col items-start justify-between gap-2 rounded-2xl border border-border/80 bg-white p-2.5 text-start transition-all duration-150 hover:border-primary/50 hover:shadow-md active:scale-[0.98] dark:bg-card"
                        >
                          <div className="w-full">
                            {/* Tags strip — quality, origin, brand/category, vehicle fitment */}
                            <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[10px] leading-none">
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

                              {catalogConfig.enableOrigins && originLabel && (
                                <span className="inline-flex items-center gap-0.5 rounded border border-border/60 bg-surface px-1 py-0.5 text-muted-foreground font-medium">
                                  <span>{originLabel}</span>
                                </span>
                              )}

                              {catalogConfig.enableBrands && brandLabel ? (
                                <span className="inline-flex max-w-[85px] items-center truncate rounded border border-primary/20 bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
                                  {brandLabel}
                                </span>
                              ) : catLabel ? (
                                <span className="inline-flex max-w-[85px] items-center truncate rounded bg-surface-2 px-1.5 py-0.5 text-muted-foreground">
                                  {catLabel}
                                </span>
                              ) : null}

                              {catalogConfig.enableMakesAndModels && compats.length > 0 && (
                                <span
                                  className="inline-flex max-w-[120px] items-center gap-0.5 truncate rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300"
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

                            {/* Product name */}
                            <div className="line-clamp-2 text-xs font-bold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-sm">
                              {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                            </div>
                          </div>

                          {/* Price & stock */}
                          <div className="mt-2 flex w-full items-center justify-between border-t border-border/40 pt-1.5">
                            <span className="font-mono text-xs font-black text-primary [unicode-bidi:isolate] sm:text-sm">
                              {displayMoney(purchaseUom.purchase_price)}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                stock <= 0
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                  : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {`${stockInPurchaseUnit} · ${purchaseUom.label || ""}`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : viewMode === "list" ? (
                  <div className="space-y-1.5">
                    {visibleFiltered.map((p) => {
                      const stock = stockMap[p.id] ?? 0;
                      const purchaseUom = getDefaultPurchaseUom(p);
                      const stockInPurchaseUnit =
                        stock / Math.max(purchaseUom.factor_to_base, 0.000000001);
                      const catLabel =
                        lang === "ar"
                          ? p.category?.name_ar || p.category?.name
                          : p.category?.name || p.category?.name_ar;

                      return (
                        <div
                          key={p.id}
                          className="group flex items-center justify-between gap-2.5 rounded-xl border border-border/70 bg-white p-2 transition-all hover:border-primary/50 hover:shadow-xs dark:bg-card"
                        >
                          {(p.barcode || p.sku) && (
                            <span className="hidden shrink-0 rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block">
                              {p.barcode || p.sku}
                            </span>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-foreground transition-colors group-hover:text-primary">
                              {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                              {catLabel && (
                                <span className="max-w-[120px] truncate">{catLabel}</span>
                              )}
                              {p.brand && (
                                <span className="max-w-[100px] truncate font-medium text-primary">
                                  {lang === "ar" ? p.brand.name_ar || p.brand.name : p.brand.name}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="shrink-0 text-end">
                            <span
                              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                stock <= 0
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                  : "bg-muted/70 text-muted-foreground"
                              }`}
                            >
                              {`${stockInPurchaseUnit} ${purchaseUom.label}`}
                            </span>
                          </div>

                          <div className="min-w-[4.5rem] shrink-0 text-end font-mono text-xs font-extrabold text-primary [unicode-bidi:isolate] sm:text-sm">
                            {displayMoney(purchaseUom.purchase_price)}
                          </div>

                          <button
                            type="button"
                            onClick={() => addToCart(p)}
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary transition hover:bg-primary hover:text-primary-foreground active:scale-90"
                            title={t("pos.add_to_cart")}
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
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
                                key: "cost",
                                label: lang === "ar" ? "سعر الشراء" : "Cost",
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
                                className={`px-3 py-2 ${column.align === "end" ? "text-end" : column.align === "center" ? "text-center" : "text-start"}`}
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
                          <th className="px-3 py-2 text-center">
                            {lang === "ar" ? "إجراء" : "Action"}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {tableRows.map((p) => {
                          const stock = stockMap[p.id] ?? 0;
                          const purchaseUom = getDefaultPurchaseUom(p);
                          const stockInPurchaseUnit =
                            stock / Math.max(purchaseUom.factor_to_base, 0.000000001);
                          const catLabel =
                            lang === "ar"
                              ? p.category?.name_ar || p.category?.name
                              : p.category?.name || p.category?.name_ar;

                          return (
                            <tr
                              key={p.id}
                              onClick={() => addToCart(p)}
                              className="cursor-pointer transition hover:bg-primary/[0.04]"
                            >
                              <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                                {p.barcode || p.sku || "—"}
                              </td>
                              <td className="px-3 py-2 font-semibold text-foreground">
                                {lang === "ar" && p.name_ar ? p.name_ar : p.name}
                              </td>
                              <td className="px-3 py-2 text-muted-foreground">
                                {catLabel || "—"}
                                {p.brand &&
                                  ` · ${lang === "ar" ? p.brand.name_ar || p.brand.name : p.brand.name}`}
                              </td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] ${
                                    stock <= 0
                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                      : "bg-muted/70 text-foreground"
                                  }`}
                                >
                                  {stockInPurchaseUnit}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-end font-mono font-bold text-primary [unicode-bidi:isolate]">
                                {displayMoney(purchaseUom.purchase_price)}
                              </td>
                              <td className="px-3 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    addToCart(p);
                                  }}
                                  className="inline-grid h-6 w-6 place-items-center rounded-md bg-primary/10 text-primary transition hover:bg-primary hover:text-primary-foreground active:scale-90"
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

                {/* Sentinel for infinite scroll loading the next batch */}
                {visibleFiltered.length < filtered.length && (
                  <div
                    ref={catalogSentinelRef}
                    className="flex items-center justify-center gap-2 py-3 text-center text-xs text-muted-foreground"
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
                <h2 className="flex items-center gap-2 text-xs font-bold text-foreground sm:text-sm">
                  <span>{lang === "ar" ? "سلة المشتريات" : "Purchase cart"}</span>
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-primary">
                    {cart.length} {lang === "ar" ? "أصناف" : "items"}
                  </span>
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {paymentMethod !== "split" && splitPaymentLines.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      splitConfirmedRef.current = false;
                      setPaymentMethod("split");
                      setPaid("");
                      setSplitEditorOpen(true);
                    }}
                    disabled={cart.length === 0 || splitPaymentMethods.length < 2}
                    aria-pressed={paymentMethod === "split"}
                    aria-label={lang === "ar" ? "الدفع بأكثر من طريقة" : "Split payment"}
                    title={
                      lang === "ar"
                        ? "توزيع قيمة الفاتورة على أكثر من طريقة دفع"
                        : "Split the invoice across multiple payment methods"
                    }
                    className={`grid size-8 place-items-center rounded-full border transition disabled:opacity-40 ${
                      paymentMethod === "split"
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:bg-primary/10 hover:text-primary"
                    }`}
                  >
                    <Layers className="size-4" />
                  </button>
                )}
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setPaymentMethod("cash");
                      setSplitPaymentLines([]);
                    }}
                    className="grid size-8 shrink-0 place-items-center rounded-full border border-destructive/20 text-destructive transition hover:bg-destructive/10 active:scale-95"
                    title={lang === "ar" ? "تفريغ السلة" : "Clear cart"}
                    aria-label={lang === "ar" ? "تفريغ السلة" : "Clear cart"}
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
                    <div className="mb-2 grid h-12 w-12 place-items-center rounded-2xl border border-border bg-muted/40">
                      <ShoppingCart className="h-6 w-6 text-primary opacity-40" />
                    </div>
                    <div className="text-xs font-bold text-foreground">
                      {lang === "ar" ? "سلة المشتريات فارغة" : "Purchase cart is empty"}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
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
                  cart.map((line) => (
                    <div key={line.line_id} className="space-y-1">
                      <CartLineRow
                        line={{
                          id: line.line_id,
                          name: line.name,
                          quantity: line.quantity,
                          unitPrice: line.unit_cost,
                          taxRate: line.tax_rate,
                          priceEditable: true,
                          unitId: line.uom_id ?? line.purchase_uoms?.[0]?.unit_id,
                          unit: line.uom_label,
                          unitOptions: line.purchase_uoms.map((uom) => ({
                            id: uom.unit_id,
                            label: uom.label,
                          })),
                          quantityStep: Math.max(1, Math.round(line.quantity_increment ?? 1)),
                          unboundedQuantity: true,
                        }}
                        labels={{
                          price: lang === "ar" ? "سعر الشراء" : "Cost",
                          quantity: t("common.qty"),
                          remove: t("common.delete"),
                          stockLabel: t("pos.stock_available"),
                        }}
                        formatMoney={money}
                        onQuantityCommit={(next) => setQty(line.line_id, next)}
                        onPriceChange={(next) => setCost(line.line_id, next)}
                        onUnitChange={(unitId) => changePurchaseUom(line.line_id, unitId)}
                        onRemove={() => setCart((c) => c.filter((x) => x.line_id !== line.line_id))}
                      />
                      {line.tracking === "BATCH" && (
                        <div className="grid grid-cols-2 gap-2 ps-2">
                          <label className="space-y-1 text-[11px] text-muted-foreground">
                            <span>{lang === "ar" ? "رقم الدفعة *" : "Batch number *"}</span>
                            <input
                              required
                              dir="ltr"
                              value={line.batch_number}
                              onChange={(event) =>
                                updateCartLine(line.line_id, { batch_number: event.target.value })
                              }
                              className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                            />
                          </label>
                          <label className="space-y-1 text-[11px] text-muted-foreground">
                            <span>{lang === "ar" ? "تاريخ الانتهاء" : "Expiry date"}</span>
                            <input
                              type="date"
                              value={line.expiry_date}
                              onChange={(event) =>
                                updateCartLine(line.line_id, { expiry_date: event.target.value })
                              }
                              className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Fixed payment, totals and note footer */}
            {/* data-form-nav-scope: the counter's keyboard order. Tab and Enter
              walk method → reference → paid → discount → note → save. */}
            {inlineScanOpen && !isDesktop && (
              <InlineBarcodeScanner
                onClose={() => setInlineScanOpen(false)}
                onDetected={scanFromCamera}
                summary={`${cart.length} ${lang === "ar" ? "أصناف" : "items"} · ${displayMoney(total)}`}
              />
            )}
            <div
              ref={purchaseFormScopeRef}
              data-form-nav-scope
              data-form-nav-before="[data-party-picker]"
              className={`${inlineScanOpen && !isDesktop ? "hidden " : ""}max-h-[56dvh] shrink-0 space-y-1.5 overflow-y-auto overscroll-contain border-t border-border/70 bg-surface/95 pt-2 pr-0.5`}
            >
              <div className="grid min-w-0 grid-cols-2 items-start gap-1.5">
                <PosLabeledField
                  label={lang === "ar" ? "عملة الدفع" : "Payment currency"}
                  icon={<DollarSign className="size-3" />}
                  className="order-3 col-span-2"
                >
                  <CurrencySelect
                    value={effectiveCurrency}
                    onChange={(code) => {
                      // مبلغ مكتوب بعملة سابقة لا يصح تفسيره بالعملة الجديدة: نعود للسداد الكامل.
                      setCurrencyCode(code);
                      if (paymentMethod !== "credit") {
                        setPaid("");
                        setPaidManuallyEdited(false);
                      }
                    }}
                    baseCurrency={baseCurrency}
                    rateDate={purchaseDate}
                    disabled={loading}
                    size="sm"
                    label={lang === "ar" ? "عملة الدفع" : "Payment currency"}
                  />
                </PosLabeledField>
                <PosLabeledField
                  label={lang === "ar" ? "طريقة الدفع" : "Payment method"}
                  icon={<CreditCard className="size-3" />}
                  className="order-first"
                >
                  <PaymentMethodSelect
                    context="purchases"
                    value={paymentMethod}
                    methods={purchasePaymentMethods}
                    onChange={(method) => {
                      const stored = method.legacyValue;
                      setPaymentMethod(stored);
                      if (stored !== "split") {
                        setSplitPaymentLines([]);
                        setSplitEditorOpen(false);
                      }
                      setPaid(stored === "credit" ? "0" : "");
                      setPaidManuallyEdited(false);
                      setPaymentSelection((s) => ({
                        ...s,
                        method: stored,
                        // معرّف الطريقة المختارة فعلاً (الكريمي، جيب…) لا أول معرّف
                        // حُفظ: كان `s.paymentMethodId || method.id` يُبقي المعرّف القديم
                        // فتظهر أيقونة/اسم طريقة سابقة وتُحفظ بها الفاتورة.
                        paymentMethodId: method.id,
                      }));
                    }}
                    includeCredit={!isCashSupplierSelected}
                    showSettlement={paymentMethod !== "split"}
                    ensureIds={[paymentMethod]}
                    className="min-w-0"
                    settlementClassName="w-[calc(200%+0.375rem)]"
                    settlement={{
                      ...paymentSelection,
                      method: paymentMethod,
                      paymentMethodId: paymentSelection.paymentMethodId ?? null,
                      reference: transferRef,
                    }}
                    onSettlementChange={(next) => {
                      setTransferRef(next.reference ?? "");
                      // نفس سلوك فاتورة المبيعات: نحفظ الطريقة والوعاء (صندوق/بنك/محفظة)
                      // الذي اختاره المنتقي، لا المرجع وحده.
                      setPaymentSelection((s) => ({
                        ...s,
                        ...next,
                        reference: next.reference ?? "",
                      }));
                    }}
                    onChooseSplit={() => {
                      splitConfirmedRef.current = false;
                      setPaymentSelection((s) => ({
                        ...s,
                        method: "split",
                        paymentMethodId: "split",
                      }));
                      setPaymentMethod("split");
                      setPaid("");
                      setSplitEditorOpen(true);
                    }}
                    isSplitMode={paymentMethod === "split"}
                  />
                </PosLabeledField>

                {paymentMethod === "split" ? (
                  <PosLabeledField
                    label={lang === "ar" ? "المبلغ المدفوع" : "Amount paid"}
                    icon={<Wallet className="size-3" />}
                    emphasis
                  >
                    <div className="flex h-9 min-w-0 items-center truncate rounded-xl border border-primary/25 bg-primary/[0.04] px-2.5 text-xs font-semibold tabular-nums text-primary">
                      {displayMoney(splitPaidN)}
                    </div>
                  </PosLabeledField>
                ) : (
                  <AmountInput
                    id="purchase-paid"
                    label={
                      lang === "ar"
                        ? `المبلغ المدفوع (${effectiveCurrency})`
                        : `Amount paid (${effectiveCurrency})`
                    }
                    icon={<Wallet className="size-3" />}
                    showLabel
                    dir={lang === "ar" ? "rtl" : "ltr"}
                    value={
                      paymentMethod === "credit"
                        ? "0"
                        : paidManuallyEdited
                          ? paid || "0"
                          : String(totalInPay)
                    }
                    onValueChange={(value) => {
                      // يُحفظ بعملة الدفع كما كُتب؛ التحويل للأساسي يتم مرة واحدة في paidN.
                      setPaid(value);
                      setPaidManuallyEdited(true);
                    }}
                    disabled={loading || paymentMethod === "credit"}
                    invalid={isOverpaid}
                    data-form-nav
                    placeholder={lang === "ar" ? "المدفوع" : "Paid"}
                    className={POS_FIELD_EMPHASIS_CLASS}
                  />
                )}
                {paymentMethod !== "split" && paymentMethod !== "credit" && isForeignCurrency ? (
                  <PurchaseCurrencyBreakdown
                    className="order-last col-span-2"
                    isRtl={lang === "ar"}
                    baseCurrency={baseCurrency || FALLBACK_BASE_CURRENCY}
                    documentCurrency={baseCurrency || FALLBACK_BASE_CURRENCY}
                    documentRate={1}
                    paymentCurrency={effectiveCurrency}
                    paymentRate={payRate}
                    totalBase={total}
                    paidOriginal={paidOriginalN}
                    paidBase={paidN}
                    remainingBase={Math.max(0, round2(total - paidN))}
                  />
                ) : null}
                {singlePaymentVessel.mismatchMessage ? (
                  <p
                    role="alert"
                    className="order-last col-span-2 rounded-lg bg-destructive/10 px-2 py-1 text-[10px] font-semibold text-destructive"
                  >
                    {singlePaymentVessel.mismatchMessage}
                  </p>
                ) : null}
              </div>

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
                      htmlFor="purchase-note"
                      className="flex-1"
                    >
                      <input
                        id="purchase-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        data-form-nav
                        placeholder={
                          lang === "ar"
                            ? "ملاحظة على الفاتورة (اختياري)"
                            : "Invoice note (optional)"
                        }
                        className={POS_FIELD_CLASS}
                      />
                    </PosLabeledField>
                    <AmountInput
                      id="purchase-discount"
                      label={lang === "ar" ? "الخصم" : "Discount"}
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
                  {
                    label: lang === "ar" ? "الإجمالي بدون ضريبة" : "Subtotal",
                    value: displayMoney(subtotal),
                  },
                  ...(taxTotal > 0
                    ? [
                        {
                          label: lang === "ar" ? "قيمة الضريبة" : "Tax",
                          value: displayMoney(taxTotal),
                        },
                      ]
                    : []),
                  ...(discountN > 0
                    ? [
                        {
                          label: lang === "ar" ? "الخصم" : "Discount",
                          value: `−${displayMoney(discountN)}`,
                        },
                      ]
                    : []),
                ]}
                highlightRows={[
                  {
                    label: lang === "ar" ? "المبلغ المدفوع" : "Amount paid",
                    value: displayMoney(paidN),
                  },
                  ...(total - paidN > 0
                    ? [
                        {
                          label: lang === "ar" ? "المتبقي للمورد" : "Supplier balance",
                          value: displayMoney(total - paidN),
                        },
                      ]
                    : []),
                ]}
                totalLabel={lang === "ar" ? "الإجمالي" : "Total"}
                total={displayMoney(total)}
              />

              {isOverpaid && (
                <p
                  role="alert"
                  className="rounded-lg bg-destructive/10 px-2 py-1 text-[10px] font-semibold text-destructive"
                >
                  {lang === "ar"
                    ? "المبلغ المدفوع أكبر من إجمالي الفاتورة"
                    : "Paid amount exceeds the invoice total"}
                </p>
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
                  {/* Secondary: price preview */}
                  <button
                    type="button"
                    onClick={openPurchaseQuotation}
                    disabled={cart.length === 0}
                    className={`flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-border/80 bg-surface px-4 text-xs font-bold text-foreground transition hover:bg-surface-2 active:scale-95 disabled:opacity-40 ${lang === "ar" ? "order-last" : ""}`}
                  >
                    <FileText className="h-4 w-4" />
                    <span className="hidden sm:inline">
                      {lang === "ar" ? "عرض الأسعار" : "Price preview"}
                    </span>
                  </button>

                  {/* Primary: save purchase */}
                  <button
                    type="button"
                    data-form-nav
                    onClick={submitPurchase}
                    disabled={loading || cart.length === 0}
                    className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold shadow-lg transition hover:brightness-105 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-50 ${checkoutHasCredit ? "bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-amber-500/25 focus-visible:ring-amber-400" : "bg-gradient-to-r from-primary via-primary to-primary/90 text-primary-foreground shadow-primary/25 hover:shadow-primary/35 focus-visible:ring-primary"} ${lang === "ar" ? "order-first" : ""}`}
                  >
                    {loading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>
                      {loading
                        ? lang === "ar"
                          ? "جاري تسجيل الشراء..."
                          : "Recording purchase..."
                        : `${lang === "ar" ? "تسجيل فاتورة الشراء" : "Save purchase"} (Ctrl+↵)`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div ref={purchaseFormScopeRef} data-form-nav-scope>
          <PaymentSplitCatalogDialog
            open={splitEditorOpen}
            onOpenChange={(open) => {
              setSplitEditorOpen(open);
              if (open) {
                splitConfirmedRef.current = false;
              } else {
                if (!splitConfirmedRef.current && splitPaymentLines.length === 0) {
                  setPaymentMethod("cash");
                  setPaid("");
                  setPaidManuallyEdited(false);
                }
                splitConfirmedRef.current = false;
              }
            }}
            total={total}
            context="purchases"
            initialLines={splitPaymentLines}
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
            disabled={loading}
            onConfirm={(tenders) => {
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
                  // نحتفظ بعملة كل سطر وسعره — كان حذفهما يجعل 100$ تُسجَّل 100 ريال.
                  currencyCode: tender.currencyCode ?? null,
                  exchangeRate: tender.exchangeRate ?? null,
                  baseAmount: tender.baseAmount ?? null,
                })),
              );
              setPaymentMethod("split");
              setPaid(String(splitCashTenderTotal(tenders)));
              setPaidManuallyEdited(true);
            }}
          />
        </div>

        {/* Unified purchase-invoice print preview — same sheet as the Sales POS. */}
        {purchasePrintRequest ? (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setPurchasePrintRequest(null);
            }}
            request={purchasePrintRequest}
            title={lang === "ar" ? "معاينة فاتورة المشتريات" : "Purchase invoice preview"}
            rtl={lang === "ar"}
          />
        ) : null}

        {/* Barcode Camera Scanner */}
        {scannerOpen && (
          <BarcodeScanner
            open={scannerOpen}
            onDetected={scanFromCamera}
            onClose={() => setScannerOpen(false)}
          />
        )}

        {/* Mobile product picker — reuses the SAME search state and filtering. */}
        <MobileProductPicker
          open={mobilePickerOpen && !isDesktop}
          onClose={() => setMobilePickerOpen(false)}
          search={search}
          onSearchChange={setSearch}
          title={t("pos.add_product_title")}
          searchPlaceholder={t("pos.search_product")}
          emptyLabel={lang === "ar" ? "لا توجد منتجات مطابقة" : "No matching products"}
          inputRef={searchRef}
          pageSize={60}
          products={filtered.map((p) => ({
            id: p.id,
            name: (lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar) || "—",
            meta: p.sku || p.barcode || null,
            value: displayMoney(getDefaultPurchaseUom(p).purchase_price),
            sub: `${t("pos.stock")}: ${(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`,
          }))}
          onSelect={(id) => {
            const product = products.find((p) => p.id === id);
            if (product) addToCart(product);
            setMobilePickerOpen(false);
          }}
        />
        {quoteRequest ? (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setQuoteRequest(null);
            }}
            request={quoteRequest}
            title={lang === "ar" ? "معاينة عرض أسعار الشراء" : "Purchase price preview"}
            rtl={lang === "ar"}
          />
        ) : null}
      </div>

      {/* مستودع جديد — نفس نموذج صفحة المستودعات ونقطة البيع. */}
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

      {/* New Supplier — the SAME form used by the Suppliers page. */}
      <SupplierFormDialog
        open={newSupplierOpen}
        onClose={() => setNewSupplierOpen(false)}
        onSaved={(record) => handleSupplierSaved(record)}
      />

      {/* Unified Operation Success Experience (after a confirmed purchase) */}
      <OperationSuccessModal
        open={Boolean(purchaseSuccess)}
        onClose={() => setPurchaseSuccess(null)}
        operationId={purchaseSuccess?.id}
        title={lang === "ar" ? "تم تسجيل فاتورة المشتريات بنجاح" : "Purchase Recorded Successfully"}
        amount={purchaseSuccess?.total}
        currency={purchaseSuccess?.currency}
        referenceNumber={purchaseSuccess?.number}
        customer={purchaseSuccess?.customer}
        invoice={purchaseSuccess?.invoice}
        payment={purchaseSuccess?.payment}
        paymentCurrency={purchaseSuccess?.paymentCurrency}
        paymentAccount={purchaseSuccess?.paymentAccount}
        paymentReference={purchaseSuccess?.paymentReference}
        paymentSplits={purchaseSuccess?.paymentSplits}
        eventType="purchase_invoice_share"
        onPrint={() => {
          if (lastPurchasePrintRequestRef.current) {
            void printUnifiedDocument(lastPurchasePrintRequestRef.current);
          }
        }}
        onViewDocument={() => {
          if (lastPurchasePrintRequestRef.current) {
            setPurchaseSuccess(null);
            setPurchasePrintRequest(lastPurchasePrintRequestRef.current);
          }
        }}
      />

      {/* Unified purchase-invoice print preview — same sheet as the Sales POS. */}
      {purchasePrintRequest ? (
        <UniversalPrintPreview
          open
          onOpenChange={(open) => {
            if (!open) setPurchasePrintRequest(null);
          }}
          request={purchasePrintRequest}
          title={lang === "ar" ? "معاينة فاتورة المشتريات" : "Purchase invoice preview"}
          rtl={lang === "ar"}
        />
      ) : null}

      {/* Barcode Camera Scanner */}
      {scannerOpen && (
        <BarcodeScanner
          open={scannerOpen}
          onDetected={scanFromCamera}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {/* Mobile product picker — reuses the SAME search state and filtering. */}
      <MobileProductPicker
        open={mobilePickerOpen && !isDesktop}
        onClose={() => setMobilePickerOpen(false)}
        search={search}
        onSearchChange={setSearch}
        title={t("pos.add_product_title")}
        searchPlaceholder={t("pos.search_product")}
        emptyLabel={lang === "ar" ? "لا توجد منتجات مطابقة" : "No matching products"}
        inputRef={searchRef}
        pageSize={60}
        products={filtered.map((p) => ({
          id: p.id,
          name: (lang === "ar" ? p.name_ar || p.name : p.name || p.name_ar) || "—",
          meta: p.sku || p.barcode || null,
          value: displayMoney(getDefaultPurchaseUom(p).purchase_price),
          sub: `${t("pos.stock")}: ${(stockMap[p.id] ?? 0) / Math.max(getDefaultPurchaseUom(p).factor_to_base, 0.000000001)} ${getDefaultPurchaseUom(p).label}`,
        }))}
        onSelect={(id) => {
          const product = products.find((p) => p.id === id);
          if (product) addToCart(product);
          setMobilePickerOpen(false);
        }}
      />
      {quoteRequest ? (
        <UniversalPrintPreview
          open
          onOpenChange={(open) => {
            if (!open) setQuoteRequest(null);
          }}
          request={quoteRequest}
          title={lang === "ar" ? "معاينة عرض أسعار الشراء" : "Purchase price preview"}
          rtl={lang === "ar"}
        />
      ) : null}
    </>
  );
}

/**
 * هيكل عظمي أنيق لكتالوج المنتجات — يظهر لحظة فتح الشاشة بنفس تخطيط العرض
 * المختار (بطاقات / قائمة / جدول) حتى لا تقفز الواجهة عند وصول البيانات.
 * نسخة مطابقة لما يعرضه في نقطة البيع.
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
              <th key={i} className="px-3 py-2.5">
                <div className="mx-auto h-3 w-16 animate-pulse rounded-full bg-muted/90" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {Array.from({ length: 12 }).map((_, i) => (
            <tr key={i}>
              {Array.from({ length: 5 }).map((_, j) => (
                <td key={j} className="px-3 py-2.5">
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

/** جسر التحويل بين سلسلة النموذج وقيمة `AmountInput` (`number | null`). */
function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}
