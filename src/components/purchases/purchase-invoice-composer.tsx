import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  documentPartyName,
  normalizeWalkInName,
  walkInNamesQueryKey,
} from "@/lib/parties/walk-in-names";
import { defaultQuantityForUnit, safeFactor } from "@/lib/units/unit-switch";
import { isDocumentFinderSlash } from "@/lib/keyboard/document-shortcuts";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  History,
  Loader2,
  Pencil,
  Printer,
  Receipt,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import {
  documentTotalInBase,
  fromBase,
  paidInBase,
  round2,
} from "@/lib/currency/purchase-currency";
import { usePurchasePaymentVessel } from "@/hooks/use-purchase-payment-vessel";
import { formatExchangeLabel } from "@/components/commerce/invoice-settlement-card";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
import { printInvoice, type InvoiceTemplate } from "@/lib/invoice-print";
import type { InvoiceDoc } from "@/lib/pdf";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import { playSuccessChime } from "@/lib/communication/audio";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { WarehousePicker, type WarehouseOption } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { SupplierFormDialog } from "@/components/contacts/supplier-form-dialog";
import { toLegacyPaymentValue, paymentMethodLabel } from "@/lib/payments/payment-methods";
import {
  executePurchase,
  executeUpdatePurchase,
  getPurchaseEditContext,
  type PurchaseEditContext,
} from "@/lib/api/purchasing-bridge";
import type { PrintRequest } from "@/lib/printing";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  PaymentSplitCatalogDialog,
  type PaymentSplitTender,
} from "@/components/ui/payment-method/payment-split-catalog-dialog";
import type { SplitPaymentEditorLine } from "@/components/payments/split-payment-editor";
import { isSplitAllocationOnly, splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import {
  InvoiceEditConfirmDialog,
  type EditSnapshotSummary,
} from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { Button } from "@/components/ui/button";
import { purchaseKeys, QUERY_KEYS } from "@/lib/query-keys";
import { PurchaseProductFinder, type PurchasableProduct } from "./purchase-product-finder";
import { PurchaseLinesGrid, type PurchaseCartLine, type UnitOption } from "./purchase-lines-grid";
import { PurchaseSummaryPanel, type SummarySupplier } from "./purchase-summary-panel";
import {
  PurchaseCostRows,
  PurchaseCostSettlement,
  PurchaseCostTypePicker,
  type LandedCostDraftItem,
  type LandedCostTypeItem,
} from "./purchase-cost-lines";
import { landedCostTypeLabel, normalizeLandedCostTypes } from "@/lib/purchases/landed-cost-types";
import {
  previewLandedCostAllocation,
  splitSharedCostsByShares,
} from "@/lib/purchases/landed-cost-allocation";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useInvoiceCurrencySetting } from "@/hooks/use-invoice-currency-setting";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { CurrencySelect } from "@/components/currency/currency-select";
import { usePurchasableProducts } from "@/hooks/use-product-catalog";
import { invalidateProductCaches } from "@/lib/products/invalidate-product-caches";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
interface SavedPurchaseInvoice {
  id: string;
  number: string;
  date: string;
  total: number;
  paid: number;
  remaining: number;
  currencyCode: string;
  exchangeRate: number;
  baseCurrencyCode: string;
  payment?: {
    receiptNumber: string;
    date: string;
    amount: number;
    method: string;
    methodId?: string | null;
    currencyCode: string;
    exchangeRate: number;
    baseCurrencyCode: string;
  } | null;
  doc: InvoiceDoc;
  /** Supplier as the server left them after the save — the message reads this balance. */
  supplier?: { id: string; name: string; phone: string | null; balance: number } | null;
}

export interface PurchaseInvoiceComposerProps {
  editInvoiceId?: string;
  /** مورد يُحدَّد مسبقاً عند القدوم من بطاقة المورد أو ملفه. */
  initialSupplierId?: string;
  /** صنف يُضاف تلقائيًا كبند أول عند القدوم من تنبيه نفاد المخزون. */
  initialProductId?: string;
  /** عدة أصناف تُضاف تلقائيًا عند إنشاء مسودة شراء مجمّعة من شاشة الإشعارات. */
  initialProductIds?: string[];
}

/**
 * تكلفة شراء وحدة: سعر الشراء المسجّل للوحدة إن وُجد، وإلا تكلفة الوحدة الأساسية × المعامل.
 * `product.cost_price` هو تكلفة الوحدة الافتراضية للشراء (قد تكون كرتونًا)، فضربه بالمعامل
 * كان يضاعف التكلفة (كرتون × 12 مرة أخرى). الأساس الصحيح هو `base_cost_price`.
 */
function unitPurchaseCost(
  product: Pick<PurchasableProduct, "base_cost_price" | "cost_price" | "default_purchase_factor">,
  uom: { cost_price?: number | null; factor_to_base?: number | null } | undefined,
): number {
  if (uom?.cost_price && uom.cost_price > 0) return Number(uom.cost_price);
  const factor = safeFactor(uom?.factor_to_base);
  const baseCost =
    Number(product.base_cost_price) > 0
      ? Number(product.base_cost_price)
      : Number(product.cost_price || 0) / safeFactor(product.default_purchase_factor);
  return baseCost > 0 ? Math.round(baseCost * factor * 10000) / 10000 : 0;
}

export function PurchaseInvoiceComposer({
  editInvoiceId,
  initialSupplierId,
  initialProductId,
  initialProductIds,
}: PurchaseInvoiceComposerProps = {}) {
  const { lang, t } = useI18n();
  const isRtl = lang === "ar";
  const isEditMode = Boolean(editInvoiceId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();
  const finderRef = useRef<HTMLDivElement>(null);

  // States
  const [suppliers, setSuppliers] = useState<SummarySupplier[]>([]);
  const [supplierId, setSupplierId] = useState(initialSupplierId ?? "");
  /** اسم عابر مكتوب على فاتورة المورد النقدي (بدون حساب). */
  const [walkInName, setWalkInName] = useState("");
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [cart, setCart] = useState<PurchaseCartLine[]>([]);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState(0);

  // Payment & Details
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({ method: "cash" });
  // الدفع المجزأ (بأكثر من طريقة) — نفس منطق فاتورة المبيعات والشراء السريع.
  const [paymentSplits, setPaymentSplits] = useState<PaymentSplitTender[]>([]);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const splitConfirmedRef = useRef(false);
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const [paid, setPaid] = useState("");
  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(todayKey);
  /** عملة أسعار البنود والخصم في المستند؛ فارغة تعني العملة الأساسية. */
  const [documentCurrencyCode, setDocumentCurrencyCode] = useState<string>("");
  /** عملة المبلغ المدفوع والصندوق؛ مستقلة عن عملة الفاتورة. */
  const [paymentCurrencyCode, setPaymentCurrencyCode] = useState<string>("");
  const { currencyCode: baseCurrency } = useCompanyCurrency();
  /**
   * عند التعديل تبقى عملة المستند وسعرها مجمّدين من رأس الفاتورة (الخادم لا يغيّرهما)،
   * ويظل اختيار عملة الدفع مستقلًا عنها.
   */
  const [editDocCurrency, setEditDocCurrency] = useState<{ code: string; rate: number } | null>(
    null,
  );
  const [prevPaymentLeg, setPrevPaymentLeg] = useState<{ code: string; rate: number } | null>(null);
  const baseCode = (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  /** مفتاح «عملة الفاتورة» الاختياري من إعدادات العملات. */
  const invoiceCurrencySetting = useInvoiceCurrencySetting();
  const invoiceCurrencyEnabled = invoiceCurrencySetting.data === true;
  const docCurrency = (
    editDocCurrency?.code ?? (invoiceCurrencyEnabled ? documentCurrencyCode || baseCode : baseCode)
  )
    .trim()
    .toUpperCase();
  const isForeignDoc = docCurrency !== baseCode;
  const docFx = useEffectiveRate(docCurrency, baseCode, invoiceDate, isForeignDoc);
  const docRate = editDocCurrency?.rate ?? (isForeignDoc ? docFx.rate : 1);
  // المبالغ في الشاشة بعملة المستند (لا برمز العملة الأساسية دائمًا).
  const displayMoney = useCallback((amount: number) => money(amount, docCurrency), [docCurrency]);
  const payCurrency = (paymentCurrencyCode || baseCode).trim().toUpperCase();
  const isForeignPaymentCurrency = payCurrency !== baseCode;
  const paymentFx = useEffectiveRate(payCurrency, baseCode, invoiceDate, isForeignPaymentCurrency);
  const payRate =
    prevPaymentLeg && payCurrency === prevPaymentLeg.code
      ? prevPaymentLeg.rate
      : editDocCurrency && payCurrency === editDocCurrency.code
        ? editDocCurrency.rate
        : payCurrency === docCurrency
          ? docRate
          : isForeignPaymentCurrency
            ? paymentFx.rate
            : 1;
  const payRateReady =
    !isForeignPaymentCurrency ||
    (prevPaymentLeg != null && payCurrency === prevPaymentLeg.code) ||
    (editDocCurrency != null && payCurrency === editDocCurrency.code) ||
    (payCurrency === docCurrency && docFx.rateReady) ||
    paymentFx.rateReady;

  // Inline Landed Costs
  const [landedCosts, setLandedCosts] = useState<LandedCostDraftItem[]>([]);
  const [landedSplitMethod, setLandedSplitMethod] = useState<"BY_VALUE" | "BY_QUANTITY">(
    "BY_VALUE",
  );
  const [costTypes, setCostTypes] = useState<
    Array<{
      id: string;
      code: string;
      name: string;
      name_ar: string;
      default_split_method?: string;
    }>
  >([]);

  /** حصص يدوية من التكاليف لبعض الأصناف (المبلغ الكلي للسطر)؛ الباقي يتوزع تلقائياً. */
  const [manualShares, setManualShares] = useState<Record<string, number>>({});
  const [costPickerOpen, setCostPickerOpen] = useState(false);
  const [focusCostId, setFocusCostId] = useState<string | null>(null);
  // على الجوال لا نفتح حقل الكمية بعد اختيار الصنف حتى تختفي لوحة المفاتيح.
  const isTouchDevice = useMediaQuery("(pointer: coarse)");

  // Dialogs & Modals
  const [supplierDialogOpen, setSupplierDialogOpen] = useState(false);
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [luxuryPreviewOpen, setLuxuryPreviewOpen] = useState(false);
  const [lastInvoice, setLastInvoice] = useState<SavedPurchaseInvoice | null>(null);
  const [quoteRequest, setQuoteRequest] = useState<PrintRequest | null>(null);

  /**
   * Re-reads a supplier's balance after a save so the WhatsApp / SMS message
   * and the supplier list show what the server just posted, not the balance
   * loaded with the screen (stale after a create, and after an edit).
   */
  async function refreshSupplierAfterSave(
    id: string | null | undefined,
    { forMessage = true }: { forMessage?: boolean } = {},
  ) {
    if (!id) return;
    const { data, error } = await supabase
      .from("suppliers")
      .select("id, name, phone, balance, is_system")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return;
    const fresh = data as SummarySupplier;
    setSuppliers((rows) => rows.map((row) => (row.id === fresh.id ? { ...row, ...fresh } : row)));
    if (!forMessage) return;
    setLastInvoice((current) =>
      current && current.supplier?.id === fresh.id
        ? {
            ...current,
            supplier: {
              id: fresh.id,
              name: fresh.name,
              phone: fresh.phone ?? null,
              balance: Number(fresh.balance ?? 0),
            },
          }
        : current,
    );
  }

  // Loading & Edit state
  const [lookupsLoading, setLoading] = useState(true);
  /**
   * الأصناف من كاش الكتالوج المشترك مع تحديث لحظي (Realtime) للأسعار والوحدات
   * والباركود — تُجلب بالتوازي مع الموردين والمستودعات لا بعدها.
   */
  const {
    products,
    isLoading: productsLoading,
    error: productsError,
    refetch: refetchProducts,
  } = usePurchasableProducts(isRtl ? "ar" : "en");
  const loading = lookupsLoading || productsLoading;
  useEffect(() => {
    if (!productsError) return;
    toast.error(isRtl ? "تعذر تحميل الأصناف" : "Failed to load products");
  }, [productsError, isRtl]);
  const [submitting, setSubmitting] = useState(false);
  const [editContext, setEditContext] = useState<PurchaseEditContext | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  const [editHydrated, setEditHydrated] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const skipNextAutoPaidRef = useRef(false);

  // Load Data
  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent === true;
      try {
        if (!silent) setLoading(true);
        const [suppliersRes, whRes, costTypesRes] = await Promise.all([
          supabase
            .from("suppliers")
            .select("id, name, phone, balance, is_system")
            .eq("is_active", true)
            .order("name")
            .limit(1000),
          supabase
            .from("warehouses")
            .select("id, name, name_ar")
            .eq("is_active", true)
            .order("name")
            .limit(200),
          (supabase as any)
            .from("landed_cost_types")
            .select("id, code, name, name_ar, default_split_method")
            .eq("is_active", true)
            .order("code"),
        ]);

        if (costTypesRes.data && costTypesRes.data.length > 0) {
          setCostTypes(normalizeLandedCostTypes(costTypesRes.data));
        } else {
          setCostTypes(
            normalizeLandedCostTypes([
              {
                id: "freight",
                code: "FREIGHT",
                name: "Freight & Transport",
                name_ar: "شحن ونقل بري/بحري",
                default_split_method: "BY_VALUE",
              },
              {
                id: "customs",
                code: "CUSTOMS",
                name: "Customs & Duties",
                name_ar: "رسوم وضرائب جمركية",
                default_split_method: "BY_VALUE",
              },
              {
                id: "clearance",
                code: "CLEARANCE",
                name: "Customs Clearance",
                name_ar: "أتعاب تخليص جمركي",
                default_split_method: "BY_VALUE",
              },
              {
                id: "insurance",
                code: "INSURANCE",
                name: "Insurance",
                name_ar: "تأمين شحنات وبضائع",
                default_split_method: "BY_VALUE",
              },
              {
                id: "handling",
                code: "HANDLING",
                name: "Handling & Labor",
                name_ar: "مصاريف تحميل وتنزيل وعمالة",
                default_split_method: "BY_QUANTITY",
              },
              {
                id: "other",
                code: "OTHER",
                name: "Other Costs",
                name_ar: "تكاليف ومصاريف شراء أخرى",
                default_split_method: "BY_VALUE",
              },
            ]),
          );
        }
        if (suppliersRes.error) throw suppliersRes.error;
        if (whRes.error) throw whRes.error;

        const supplierRows = (suppliersRes.data ?? []) as SummarySupplier[];
        setSuppliers(supplierRows);
        if (supplierRows.length) {
          const cashSupplier = supplierRows.find((s) => s.is_system) || supplierRows[0];
          setSupplierId((current) => current || cashSupplier.id);
        }

        const whRows = (whRes.data ?? []) as WarehouseOption[];
        setWarehouses(whRows);
        if (whRows.length) {
          setWarehouseId((current) => current || whRows[0].id);
        }
      } catch (err: any) {
        console.error(err);
        // التحديث اللحظي يعمل بالخلفية؛ لا نزعج المستخدم برسالة إن فشل مرة.
        if (!silent) {
          toast.error(isRtl ? "تعذر تحميل بيانات الفاتورة" : "Failed to load purchase data");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isRtl],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // تحديث لحظي لقوائم الفورم: مورد جديد أو معدّل أو رصيده تغيّر (سداد/فاتورة
  // من جهاز آخر)، مستودع جديد، أو نوع تكلفة شحن جديد — دون مسح ما اختاره
  // المستخدم أو ما أدخله في الفاتورة. الأصناف لها تحديث لحظي مسبقاً.
  useRealtimeRefresh(
    "purchase-form",
    ["suppliers", "supplier_ledger", "warehouses", "landed_cost_types"],
    () => {
      void loadData({ silent: true });
    },
  );

  // تحميل سياق تعديل فاتورة المشتريات عند تمرير editId
  useEffect(() => {
    if (!editInvoiceId) {
      setEditContext(null);
      setEditLoadError(null);
      setEditHydrated(false);
      return;
    }

    let cancelled = false;
    setEditLoading(true);
    setEditLoadError(null);
    setEditHydrated(false);

    getPurchaseEditContext(editInvoiceId)
      .then((ctx) => {
        if (cancelled) return;
        setEditContext(ctx);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setEditLoadError(
            err?.message ||
              (isRtl
                ? "تعذر تحميل بيانات فاتورة المشتريات للتعديل"
                : "Failed to load purchase invoice edit context"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setEditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [editInvoiceId, isRtl]);

  /*
   * رسائل وضع التعديل (فشل التحميل، أسباب منع التعديل) تمر عبر محرك الإشعارات
   * الموحد بدل لافتات ملونة داخل الصفحة؛ ويبقى في الترويسة شارة صغيرة تعيد
   * عرض الرسالة عند الضغط عليها.
   */
  const showEditLoadError = useCallback(() => {
    if (!editLoadError) return;
    toast.error(editLoadError, { id: `edit-load-error:${editInvoiceId ?? ""}` });
  }, [editLoadError, editInvoiceId]);

  const showEditBlockers = useCallback(() => {
    if (!editContext || editContext.canEdit) return;
    const number = editContext.invoice.invoice_number;
    toast.warning(
      isRtl
        ? `لا يمكن تعديل الفاتورة${number ? ` ${toSystemDigits(number)}` : ""}`
        : `Invoice${number ? ` ${number}` : ""} cannot be edited`,
      {
        id: `edit-blockers:${editContext.invoice.id}`,
        description: editContext.blockers.map((b) => `• ${b}`).join("\n"),
        duration: 9000,
      },
    );
  }, [editContext, isRtl]);

  useEffect(() => {
    showEditLoadError();
  }, [showEditLoadError]);

  useEffect(() => {
    showEditBlockers();
  }, [showEditBlockers]);

  // تعبئة النموذج بالكامل من سياق التعديل بعد جاهزية البيانات الأساسية
  useEffect(() => {
    if (!editInvoiceId || !editContext || editHydrated || loading) return;

    const inv = editContext.invoice;
    skipNextAutoPaidRef.current = true;
    prevPurchaseTotalRef.current = Number(inv.total || 0);

    if (inv.warehouse_id) setWarehouseId(inv.warehouse_id);
    if (inv.supplier_id) setSupplierId(inv.supplier_id);
    setWalkInName(inv.walk_in_name ?? "");

    const rawDate = inv.invoice_date || inv.created_at || todayKey();
    setInvoiceDate(String(rawDate).slice(0, 10));

    // عملة الفاتورة الأصلية (إن كانت أجنبية نُعيدّها في المحرر ونحوّل المبالغ
    // المخزنة بالأساسي إلى عملتها عند الملء ليطابق العرض ما أدخله المستخدم).
    const invCurrency = ((inv as any).currency_code || "").trim().toUpperCase();
    const invRate = Number((inv as any).exchange_rate) > 0 ? Number((inv as any).exchange_rate) : 1;
    const invIsForeign = Boolean(invCurrency) && invCurrency !== baseCurrency.toUpperCase();
    setEditDocCurrency({
      code: invIsForeign ? invCurrency : baseCurrency.toUpperCase(),
      rate: invIsForeign ? invRate : 1,
    });
    setDocumentCurrencyCode(invIsForeign ? invCurrency : "");
    // عملة الدفع السابقة من صف الدفع الوحيد (قد تختلف عن عملة المستند).
    const splits = ((editContext as any).paymentSplits ?? []) as Array<{
      currency_code?: string | null;
      exchange_rate?: string | number | null;
      original_amount?: string | number | null;
      amount?: string | number | null;
    }>;
    const singleLeg = splits.length === 1 ? splits[0] : null;
    const legCurrency = (singleLeg?.currency_code || "").trim().toUpperCase();
    const legRate = Number(singleLeg?.exchange_rate) > 0 ? Number(singleLeg?.exchange_rate) : 1;
    const legIsForeign = Boolean(legCurrency) && legCurrency !== baseCurrency.toUpperCase();
    if (singleLeg && legCurrency) {
      setPrevPaymentLeg({ code: legCurrency, rate: legIsForeign ? legRate : 1 });
      setPaymentCurrencyCode(legIsForeign ? legCurrency : "");
    } else {
      setPrevPaymentLeg(null);
      setPaymentCurrencyCode(invIsForeign ? invCurrency : "");
    }
    const toInv = (baseAmount: number) =>
      invIsForeign ? Math.round((baseAmount / invRate) * 100) / 100 : baseAmount;

    const invDiscount = Number(inv.discount || 0);
    setDiscount(invDiscount > 0 ? String(toInv(invDiscount)) : "");

    const cleanedNote = (inv.note || "").replace(/\s*—?\s*\[تسوية تلقائية[^\]]+\]/g, "").trim();
    setNote(cleanedNote);

    const uiMethod = inv.payment_method_id || inv.payment_method || "cash";
    if (inv.payment_method === "split" && splits.length > 0) {
      // فاتورة مجزأة: نعيد بناء أسطر التوزيع من صفوف الدفع المحفوظة.
      const fullSplits = splits as Array<{
        method?: string | null;
        payment_method_id?: string | null;
        cashbox_id?: string | null;
        bank_account_id?: string | null;
        amount?: string | number | null;
        reference?: string | null;
        currency_code?: string | null;
        exchange_rate?: string | number | null;
        original_amount?: string | number | null;
      }>;
      setPaymentMethod("split");
      setSettlement({ method: "split", paymentMethodId: "split" });
      setPaymentSplits(
        fullSplits.map((row) => {
          const base = Number(row.amount) || 0;
          const rate = Number(row.exchange_rate) > 0 ? Number(row.exchange_rate) : 1;
          const original = Number(row.original_amount) > 0 ? Number(row.original_amount) : 0;
          return {
            method: row.method || "cash",
            amount: round2(original > 0 ? original : base / rate),
            payment_method_id: row.payment_method_id || row.method || "cash",
            reference: row.reference || undefined,
            cashboxId: row.cashbox_id ?? null,
            bankAccountId: row.bank_account_id ?? null,
            currencyCode: row.currency_code ?? null,
            exchangeRate: rate,
            baseAmount: base,
          };
        }),
      );
      setPaid(String(round2(splits.reduce((sum, row) => sum + (Number(row.amount) || 0), 0))));
    } else {
      setPaymentMethod(uiMethod);
      setSettlement({
        method: inv.payment_method || uiMethod,
        paymentMethodId: inv.payment_method_id || uiMethod,
        cashboxId: inv.cashbox_id || undefined,
        bankAccountId: inv.bank_account_id || undefined,
        reference: inv.payment_reference || undefined,
      });
    }

    const cashPaidOnInv = Math.max(0, Number(inv.paid || 0) - Number(inv.advance_applied || 0));
    if (inv.payment_method === "split" && splits.length > 0) {
      // المدفوع محسوب من أسطر التوزيع أعلاه.
    } else if (uiMethod === "credit" && cashPaidOnInv <= 0) {
      setPaid("0");
    } else if (singleLeg && legCurrency) {
      // المدفوع يُعرض بعملة الدفع الأصلية كما أُدخل (مثلاً 500 ر.س لا ما يقابلها بالريال).
      const original = Number(singleLeg.original_amount);
      setPaid(
        String(
          original > 0
            ? Math.round(original * 100) / 100
            : Math.round((cashPaidOnInv / (legIsForeign ? legRate : 1)) * 100) / 100,
        ),
      );
    } else {
      setPaid(String(toInv(cashPaidOnInv)));
    }

    const hydratedCart: PurchaseCartLine[] = editContext.items.map((item, idx) => {
      const matched = item.product_id ? products.find((p) => p.id === item.product_id) : undefined;
      const enteredQty =
        item.entered_quantity != null ? Number(item.entered_quantity) : Number(item.quantity || 0);
      // التكلفة بعملة المستند: للفواتير الأجنبية نعتمد original_unit_cost (لكل وحدة مُدخلة)،
      // فـ entered_unit_cost بالأساسي ولا يصح عرضه كأنه بعملة الفاتورة.
      const originalCost = (item as { original_unit_cost?: string | null }).original_unit_cost;
      const enteredCost =
        invIsForeign && originalCost != null && Number(originalCost) > 0
          ? Number(originalCost)
          : item.entered_unit_cost != null
            ? toInv(Number(item.entered_unit_cost))
            : toInv(Number(item.unit_cost || 0));

      if (matched) {
        const uom =
          matched.purchase_uoms.find((u) => u.unit_id === (item.uom_id || matched.unit_id)) ??
          matched.purchase_uoms.find((u) => u.unit_id === matched.unit_id);
        const derivedFactor =
          uom?.factor_to_base ??
          (enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1);
        return {
          lineKey: `edit-${item.id}-${idx}`,
          product: matched,
          quantity: enteredQty,
          unitPrice: enteredCost,
          uomId: item.uom_id ?? matched.unit_id,
          uomFactor: derivedFactor,
          uomLabel: uom?.label ?? item.uom_label ?? matched.base_unit_label ?? "",
          quantityIncrement: uom?.quantity_increment ?? 1,
          batchNumber: item.batch_number ?? undefined,
          expiryDate: item.expiry_date ?? undefined,
        };
      }

      const fallbackName =
        (isRtl
          ? item.product_name_ar || item.product_name
          : item.product_name || item.product_name_ar) || (isRtl ? "صنف" : "Item");

      const fallbackProduct: PurchasableProduct = {
        id: item.product_id || "",
        sku: item.sku || null,
        barcode: null,
        name: fallbackName,
        cost_price: enteredCost,
        base_cost_price: enteredCost,
        tax_rate: Number(item.tax_rate || 0),
        unit_id: item.uom_id || null,
        item_class: null,
        on_hand: 0,
        base_unit_label: item.uom_label || null,
        purchase_uoms: [],
        default_purchase_uom_id: item.uom_id || null,
        default_purchase_factor: 1,
        default_unit_label: item.uom_label || null,
        tracking: (item.tracking as "NONE" | "BATCH" | "SERIAL" | null) ?? "NONE",
      };

      return {
        lineKey: `edit-${item.id}-${idx}`,
        product: fallbackProduct,
        quantity: enteredQty,
        unitPrice: enteredCost,
        uomId: item.uom_id ?? null,
        uomFactor:
          enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1,
        uomLabel: item.uom_label || "",
        quantityIncrement: 1,
        batchNumber: item.batch_number ?? undefined,
        expiryDate: item.expiry_date ?? undefined,
      };
    });

    setCart(hydratedCart);

    if (editContext.inlineLandedCosts && editContext.inlineLandedCosts.costItems.length > 0) {
      const sm = editContext.inlineLandedCosts.splitMethod;
      setLandedSplitMethod(sm === "BY_QUANTITY" ? sm : "BY_VALUE");
      // البند المرتبط بسطر يعود إلى صف صنفه في جدول التكاليف.
      const lineKeyByItemId = new Map(
        editContext.items.map((item, idx) => [String(item.id), `edit-${item.id}-${idx}`]),
      );
      const drafts: LandedCostDraftItem[] = editContext.inlineLandedCosts.costItems.map(
        (cost, idx) => {
          const matchedType = costTypes.find((ct) => ct.id === cost.costTypeId);
          const pm: "credit" | "cash" | "bank" =
            cost.paymentMethod === "cash" || cost.paymentMethod === "bank"
              ? cost.paymentMethod
              : "credit";
          return {
            id:
              typeof crypto !== "undefined" && crypto.randomUUID
                ? crypto.randomUUID()
                : `lc-${Date.now()}-${idx}`,
            lineKey: cost.targetPurchaseInvoiceItemId
              ? (lineKeyByItemId.get(cost.targetPurchaseInvoiceItemId) ?? null)
              : null,
            costTypeId: cost.costTypeId || matchedType?.id || "",
            costTypeCode: matchedType?.code || "OTHER",
            description: cost.description || "",
            supplierId: cost.supplierId ?? "",
            amount: String(cost.originalAmount ?? cost.amount),
            taxRate: Number(cost.taxRate || 0),
            paymentMethod: pm,
            paymentMethodId: null,
            cashboxId: cost.cashboxId,
            bankAccountId: cost.bankAccountId,
            paymentReference: cost.paymentReference,
            currencyCode: cost.currencyCode ?? null,
            exchangeRate: cost.exchangeRate ?? null,
            originalAmount: cost.originalAmount ?? null,
          };
        },
      );

      // البنود المرتبطة بأصناف (قديمة أو مقسّمة يدوياً) تعود بنداً واحداً لكل نوع
      // وطريقة دفع، وتصبح حصة الصنف يدوية بنفس المبلغ المحمّل فعلاً عليه.
      const splitMethod = sm === "BY_QUANTITY" ? "BY_QUANTITY" : "BY_VALUE";
      const hydratedLines = hydratedCart.map((line) => ({
        lineKey: line.lineKey,
        quantity: Math.max(0, Number(line.quantity) || 0),
        unitPrice: Math.max(0, Number(line.unitPrice) || 0),
        baseQuantity:
          Math.max(0, Number(line.quantity) || 0) * Math.max(0, Number(line.uomFactor) || 1),
      }));
      const hasTargeted = drafts.some((d) => d.lineKey);
      const merged: LandedCostDraftItem[] = [];
      const mergeKey = (d: LandedCostDraftItem) =>
        [
          d.costTypeId,
          d.paymentMethod,
          d.cashboxId ?? "",
          d.bankAccountId ?? "",
          d.paymentReference ?? "",
          d.supplierId ?? "",
          d.taxRate,
        ].join("|");
      for (const d of drafts) {
        const key = mergeKey(d);
        const existing = d.lineKey ? merged.find((m) => mergeKey(m) === key) : undefined;
        if (existing) {
          existing.amount = String(
            Math.round(((Number(existing.amount) || 0) + (Number(d.amount) || 0)) * 100) / 100,
          );
        } else {
          merged.push({ ...d, lineKey: null });
        }
      }
      let shares: Record<string, number> = {};
      if (hasTargeted) {
        const original = previewLandedCostAllocation(hydratedLines, drafts, splitMethod);
        const targetedKeys = new Set(drafts.filter((d) => d.lineKey).map((d) => d.lineKey!));
        for (const key of targetedKeys) {
          shares[key] = Math.round((original.get(key)?.totalAllocated ?? 0) * 100) / 100;
        }
        // إن طابق التوزيع التلقائي التوزيع المحفوظ فلا حاجة لحصص يدوية.
        const auto = previewLandedCostAllocation(hydratedLines, merged, splitMethod);
        const sameAsAuto = hydratedLines.every(
          (l) =>
            Math.abs(
              (auto.get(l.lineKey)?.totalAllocated ?? 0) -
                (original.get(l.lineKey)?.totalAllocated ?? 0),
            ) < 0.02,
        );
        if (sameAsAuto) shares = {};
      }
      setManualShares(shares);
      setLandedCosts(merged);
    } else {
      setLandedCosts([]);
      setManualShares({});
    }

    setEditHydrated(true);
  }, [editInvoiceId, editContext, editHydrated, loading, products, costTypes, isRtl, baseCurrency]);

  // Focus finder
  const focusFinder = useCallback(() => {
    const input = finderRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  // Slash focuses product search; F2 remains available as a secondary shortcut.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (isDocumentFinderSlash(event, finderRef.current)) {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        focusFinder();
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  // Calculate Totals
  const subtotal = useMemo(() => {
    return (
      Math.round(
        cart.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0) *
          100,
      ) / 100
    );
  }, [cart]);

  const discountNum = Math.max(0, Number(discount) || 0);
  const total = Math.max(0, Math.round((subtotal - discountNum) * 100) / 100);

  const isCredit = paymentMethod === "credit";
  const isSplit = paymentMethod === "split";
  /** مجموع قنوات الدفع الفعلية بالأساسي (الآجل ضمن التوزيع لا يُحتسب مدفوعًا). */
  const splitPaidBase = splitCashTenderTotal(paymentSplits);
  // الإجمالي بالأساسي بنفس تقريب الخادم، ثم المدفوع بعملة الدفع ومقابله بالأساسي.
  const totalBase = useMemo(
    () =>
      documentTotalInBase(
        cart.map((l) => ({
          quantity: Number(l.quantity) || 0,
          unitPrice: Number(l.unitPrice) || 0,
        })),
        discountNum,
        isForeignDoc ? docRate : 1,
      ),
    [cart, discountNum, isForeignDoc, docRate],
  );
  /** الإجمالي معبّرًا عنه بعملة الدفع — قيمة «سداد كامل». */
  const totalInPay = isForeignPaymentCurrency ? fromBase(totalBase, payRate) : totalBase;
  // في الدفع المجزأ كل سطر بعملته؛ المدفوع يُعرض ويُرسل بالعملة الأساسية.
  const effPayCurrency = isSplit ? baseCode : payCurrency;
  const effIsForeignPay = !isSplit && isForeignPaymentCurrency;
  const paidNum = isCredit
    ? 0
    : isSplit
      ? splitPaidBase
      : paid === ""
        ? totalInPay
        : Math.max(0, Number(paid) || 0);
  const paidBaseNum = isCredit
    ? 0
    : isSplit
      ? splitPaidBase
      : paidInBase(paidNum, isForeignPaymentCurrency ? payRate : 1, totalBase);
  const remainingBase = Math.max(0, round2(totalBase - paidBaseNum));
  /** المتبقي بعملة المستند (للعرض مع الإجمالي) وبعملة الدفع. */
  const remaining = isForeignDoc ? fromBase(remainingBase, docRate) : remainingBase;
  const remainingInPay = effIsForeignPay ? fromBase(remainingBase, payRate) : remainingBase;
  /** المدفوع معبّرًا عنه بعملة المستند (لملخص الإجمالي). */
  const paidInDoc = isForeignDoc ? fromBase(paidBaseNum, docRate) : paidBaseNum;

  /**
   * حقول العملة والسداد لطباعة فاتورة الشراء: عملة الفاتورة وسعر الصرف وأرجل
   * الدفع (مجزأ/صندوق/بنك) — المبالغ المطبوعة بعملة الفاتورة، والأصل بعملة القسط.
   */
  const buildPurchasePrintFields = (): Pick<
    InvoiceDoc,
    "currencyCode" | "exchangeRate" | "baseCurrencyCode" | "payments"
  > => {
    const lang = isRtl ? "ar" : "en";
    const toDoc = (base: number) => (isForeignDoc ? fromBase(base, docRate) : base);
    const payments: NonNullable<InvoiceDoc["payments"]> = isSplit
      ? paymentSplits
          .filter((split) => Number(split.amount) > 0 && !isSplitAllocationOnly(split.method))
          .map((split) => {
            const code = (split.currencyCode || baseCode).trim().toUpperCase();
            const differs = code !== docCurrency;
            const base =
              split.baseAmount != null
                ? Number(split.baseAmount)
                : code === baseCode
                  ? Number(split.amount) || 0
                  : (Number(split.amount) || 0) * (Number(split.exchangeRate) || 1);
            return {
              method: paymentMethodLabel(split.method, lang),
              amount: round2(toDoc(base)),
              currencyCode: differs ? code : null,
              originalAmount: differs ? Number(split.amount) || 0 : null,
              exchangeRate: differs ? (split.exchangeRate ?? null) : null,
              reference: split.reference ?? null,
            };
          })
      : paidBaseNum > 0
        ? [
            {
              method: paymentMethodLabel(paymentMethod, lang),
              amount: round2(toDoc(paidBaseNum)),
              currencyCode: payCurrency !== docCurrency ? payCurrency : null,
              originalAmount: payCurrency !== docCurrency ? round2(paidNum) : null,
              exchangeRate: payCurrency !== docCurrency && effIsForeignPay ? payRate : null,
              reference: settlement.reference || settlement.paymentReference || null,
            },
          ]
        : [];
    return {
      currencyCode: docCurrency,
      exchangeRate: isForeignDoc ? docRate : undefined,
      baseCurrencyCode: baseCode,
      payments,
    };
  };
  // الدفع يخرج من الصندوق المحدد/الافتراضي؛ الصندوق النقدي يقبل عملات متعددة.
  const paymentVessel = usePurchasePaymentVessel({
    paymentMethod,
    settlement,
    setSettlement,
    paymentCurrency: payCurrency,
    cashTender: isSplit ? 0 : paidNum,
    disabled: isCredit || isSplit,
    lang: isRtl ? "ar" : "en",
  });
  const resolvedCashboxId = isSplit
    ? null
    : settlement.cashboxId || (paidNum > 0 ? paymentVessel.cashboxId : null) || null;
  const resolvedBankAccountId = isSplit
    ? null
    : settlement.bankAccountId || (paidNum > 0 ? paymentVessel.bankAccountId : null) || null;
  /** أسطر التوزيع كما يتوقعها الخادم: المبلغ بالأساسي مع عملة السطر ومبلغه الأصلي. */
  const buildPurchaseSplits = () => {
    const lines = paymentSplits
      .filter((split) => Number(split.amount) > 0)
      .map((split) => {
        const rate = Number(split.exchangeRate) > 0 ? Number(split.exchangeRate) : 1;
        return {
          method: split.method,
          amount: round2(split.baseAmount ?? Number(split.amount) * rate),
          paymentMethodId: split.payment_method_id || null,
          cashboxId: split.cashboxId ?? null,
          bankAccountId: split.bankAccountId ?? null,
          currencyCode: split.currencyCode || baseCode,
          exchangeRate: rate,
          originalAmount: round2(Number(split.amount)) || null,
          reference: split.reference?.trim() || null,
        };
      });
    // صفوف الدفع المحفوظة لا تشمل الجزء الآجل؛ نعيده صراحةً حتى يبقى التوزيع
    // (مثل: نقد + آجل) صالحًا عند التعديل أو عند ترك جزء دون تخصيص.
    const deferred = round2(totalBase - splitPaidBase);
    if (deferred > 0 && !lines.some((line) => line.method === "credit")) {
      lines.push({
        method: "credit",
        amount: deferred,
        paymentMethodId: null,
        cashboxId: null,
        bankAccountId: null,
        currencyCode: baseCode,
        exchangeRate: 1,
        originalAmount: deferred,
        reference: null,
      });
    }
    return lines;
  };
  const splitInitialLines: SplitPaymentEditorLine[] = paymentSplits.map((split, index) => ({
    key: `${split.payment_method_id}-${index}`,
    methodId: split.payment_method_id,
    amount: String(split.amount),
    reference: split.reference,
    cashboxId: split.cashboxId,
    bankAccountId: split.bankAccountId,
    currencyCode: split.currencyCode,
    exchangeRate: split.exchangeRate,
    baseAmount: split.baseAmount,
  }));
  const splitMethodsCount = new Set(paymentSplits.map((split) => split.payment_method_id)).size;
  const totalQuantity = useMemo(() => {
    return cart.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  }, [cart]);

  // مزامنة حقل المبلغ المدفوع تلقائياً مع إجمالي الفاتورة
  const prevPurchaseTotalRef = useRef(totalInPay);
  const prevPurchasePaymentCurrencyRef = useRef(payCurrency);
  useEffect(() => {
    if ((isEditMode && !editHydrated) || paymentMethod === "split") {
      prevPurchasePaymentCurrencyRef.current = payCurrency;
      prevPurchaseTotalRef.current = totalInPay;
      return;
    }
    const paymentCurrencyChanged = prevPurchasePaymentCurrencyRef.current !== payCurrency;
    prevPurchasePaymentCurrencyRef.current = payCurrency;
    if (paymentCurrencyChanged) {
      if (paymentMethod === "credit") {
        if (paid !== "0") setPaid("0");
      } else {
        setPaid(totalInPay > 0 ? String(totalInPay) : "");
      }
      prevPurchaseTotalRef.current = totalInPay;
      return;
    }
    if (skipNextAutoPaidRef.current) {
      skipNextAutoPaidRef.current = false;
      prevPurchaseTotalRef.current = totalInPay;
      return;
    }
    if (paymentMethod === "credit") {
      if (paid !== "0") setPaid("0");
    } else {
      if (paid === "" || paid === String(prevPurchaseTotalRef.current)) {
        setPaid(totalInPay > 0 ? String(totalInPay) : "");
      }
    }
    prevPurchaseTotalRef.current = totalInPay;
  }, [totalInPay, payCurrency, paymentMethod, paid, isEditMode, editHydrated]);

  // Adding product to cart
  const handlePickProduct = useCallback(
    (product: PurchasableProduct, uomId?: string) => {
      const uom = uomId
        ? product.purchase_uoms.find((u) => u.unit_id === uomId)
        : (product.purchase_uoms.find((u) => u.is_default_purchase) ??
          product.purchase_uoms.find((u) => u.unit_id === product.default_purchase_uom_id) ??
          product.purchase_uoms.find((u) => u.unit_id === product.unit_id) ??
          product.purchase_uoms[0]);
      const factor = uom
        ? safeFactor(uom.factor_to_base)
        : safeFactor(product.default_purchase_factor);
      const uomLabel = uom?.label ?? product.default_unit_label ?? product.base_unit_label ?? "";
      const price = uom
        ? unitPurchaseCost(product, uom)
        : unitPurchaseCost(product, { factor_to_base: factor });
      const targetUomId = uom?.unit_id ?? product.default_purchase_uom_id ?? product.unit_id;
      const existingLine = cart.find(
        (line) => line.product.id === product.id && line.uomId === targetUomId,
      );
      const lineKey =
        existingLine?.lineKey ?? `${product.id}-${targetUomId ?? "base"}-${Date.now()}`;
      setFocusLineKey(lineKey);
      // على الجوال يبقى التركيز خارج الجدول حتى تُغلق لوحة المفاتيح بعد الاختيار.
      if (!isTouchDevice) setFocusLineRequest((request) => request + 1);

      setCart((prev) => {
        const existingIndex = prev.findIndex(
          (line) => line.product.id === product.id && line.uomId === targetUomId,
        );
        if (existingIndex >= 0) {
          const next = [...prev];
          const curr = next[existingIndex];
          next[existingIndex] = { ...curr, quantity: (Number(curr.quantity) || 0) + 1 };
          return next;
        }

        const newLine: PurchaseCartLine = {
          lineKey,
          product,
          quantity: 1,
          unitPrice: price,
          uomId: targetUomId,
          uomFactor: factor,
          uomLabel,
          quantityIncrement: uom?.quantity_increment ?? 1,
        };
        return [...prev, newLine];
      });
    },
    [cart, isTouchDevice],
  );

  // صنف أو عدة أصناف قادمة من تنبيهات المخزون: تُضاف مرة واحدة بعد تحميل الأصناف.
  const initialProductAppliedRef = useRef(false);
  useEffect(() => {
    if (isEditMode || initialProductAppliedRef.current) return;
    const ids = Array.from(
      new Set([...(initialProductIds ?? []), ...(initialProductId ? [initialProductId] : [])]),
    ).filter(Boolean);
    if (ids.length === 0) return;
    if (productsLoading || products.length === 0) return;
    initialProductAppliedRef.current = true;
    let added = 0;
    for (const id of ids) {
      const product = products.find((p) => p.id === id);
      if (product) {
        handlePickProduct(product);
        added += 1;
      }
    }
    if (added > 1) {
      toast.success(
        isRtl
          ? `تمت إضافة ${added} أصناف إلى مسودة فاتورة الشراء`
          : `Added ${added} items to the purchase draft`,
      );
    }
  }, [
    initialProductId,
    initialProductIds,
    isEditMode,
    productsLoading,
    products,
    handlePickProduct,
    isRtl,
  ]);

  // Update line
  const handleUpdateLine = useCallback((index: number, patch: Partial<PurchaseCartLine>) => {
    setCart((prev) => {
      const next = [...prev];
      if (next[index]) {
        next[index] = { ...next[index], ...patch };
      }
      return next;
    });
  }, []);

  // Remove line
  const handleRemoveLine = useCallback((index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // Move line
  const handleMoveLine = useCallback((index: number, direction: -1 | 1) => {
    setCart((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }, []);

  // Unit change — الكمية تعود إلى 1 من الوحدة الجديدة، والتكلفة تصبح تكلفة الوحدة المختارة.
  const handleUnitChange = useCallback((index: number, uomId: string | null) => {
    setCart((prev) => {
      const line = prev[index];
      if (!line) return prev;
      if ((line.uomId || "") === (uomId || "")) return prev;
      const isBase = !uomId || uomId === line.product.unit_id;
      const uom =
        line.product.purchase_uoms.find((u) => u.unit_id === uomId) ??
        (isBase
          ? line.product.purchase_uoms.find((u) => safeFactor(u.factor_to_base) === 1)
          : undefined);
      if (!uom && !isBase) return prev;
      const factor = isBase ? 1 : safeFactor(uom?.factor_to_base);
      const price = unitPurchaseCost(line.product, uom ?? { factor_to_base: 1 });
      const uomLabel = isBase
        ? (uom?.label ?? line.product.base_unit_label ?? "")
        : (uom?.label ?? line.product.default_unit_label ?? "");

      const next = [...prev];
      next[index] = {
        ...line,
        uomId: isBase ? line.product.unit_id : uomId,
        uomFactor: factor,
        uomLabel,
        unitPrice: price,
        quantity: defaultQuantityForUnit(uom?.quantity_increment),
        quantityIncrement: uom?.quantity_increment ?? 1,
      };
      return next;
    });
  }, []);

  // Unit options for line
  const unitOptionsForLine = useCallback(
    (line: PurchaseCartLine): UnitOption[] => {
      const baseLabel = line.product.base_unit_label || (isRtl ? "وحدة الأساس" : "Base unit");
      const list: UnitOption[] = [
        {
          id: line.product.unit_id,
          label: baseLabel,
          factor: 1,
          price: unitPurchaseCost(
            line.product,
            line.product.purchase_uoms.find((u) => u.unit_id === line.product.unit_id) ?? {
              factor_to_base: 1,
            },
          ),
          quantityIncrement: 1,
        },
      ];
      for (const uom of line.product.purchase_uoms) {
        if (uom.unit_id && uom.unit_id !== line.product.unit_id) {
          list.push({
            id: uom.unit_id,
            label: uom.label,
            factor: uom.factor_to_base,
            price: uom.cost_price,
            quantityIncrement: uom.quantity_increment,
          });
        }
      }
      return list;
    },
    [isRtl],
  );

  // تكلفة صنف حُذف من السلة لا تُحتسب ولا تُرسل.
  const activeLandedCosts = useMemo(() => {
    const keys = new Set(cart.map((l) => l.lineKey));
    return landedCosts.filter((c) => !c.lineKey || keys.has(c.lineKey));
  }, [landedCosts, cart]);

  /**
   * التكاليف معبّرًا عنها بعملة المستند للعرض والمعاينة فقط (الإجمالي وحصص الأصناف).
   * بند مدفوع بعملة أخرى يُحوَّل بسعره؛ الخادم يعيد التحويل نفسه عند الترحيل.
   */
  const activeLandedCostsInDoc = useMemo(() => {
    const docR = isForeignDoc ? docRate : 1;
    return activeLandedCosts.map((c) => {
      const ccy = (c.currencyCode || docCurrency).trim().toUpperCase();
      if (ccy === docCurrency) return c;
      const rowRate =
        ccy === baseCode ? 1 : Number(c.exchangeRate) > 0 ? Number(c.exchangeRate) : null;
      if (rowRate == null) return c;
      const amount = Number(c.amount) || 0;
      return { ...c, amount: Math.round(((amount * rowRate) / docR) * 100) / 100 };
    });
  }, [activeLandedCosts, docCurrency, baseCode, isForeignDoc, docRate]);

  // Total Landed Costs (بعملة المستند)
  const totalLandedCosts = useMemo(() => {
    return activeLandedCostsInDoc.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  }, [activeLandedCostsInDoc]);
  const landedCostsCount = useMemo(
    () => activeLandedCosts.filter((c) => Number(c.amount) > 0).length,
    [activeLandedCosts],
  );

  const newLandedCostDraft = useCallback(
    (lineKey: string | null, patch: Partial<LandedCostDraftItem> = {}): LandedCostDraftItem => {
      const defaultType = costTypes[0];
      return {
        id:
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `lc-${Date.now()}-${lineKey ?? "all"}-${Math.random().toString(36).slice(2, 8)}`,
        lineKey,
        costTypeId: defaultType?.id || "",
        costTypeCode: defaultType?.code || "FREIGHT",
        description: landedCostTypeLabel(defaultType, isRtl),
        amount: "",
        taxRate: 0,
        paymentMethod: "cash",
        ...patch,
      };
    },
    [costTypes, isRtl],
  );

  const handleRemoveSharedCost = useCallback((id: string) => {
    setLandedCosts((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const allocationLines = useMemo(
    () =>
      cart.map((line) => ({
        lineKey: line.lineKey,
        quantity: Math.max(0, Number(line.quantity) || 0),
        unitPrice: Math.max(0, Number(line.unitPrice) || 0),
        baseQuantity:
          Math.max(0, Number(line.quantity) || 0) * Math.max(0, Number(line.uomFactor) || 1),
      })),
    [cart],
  );

  // بند واحد على كل الأصناف (بلا سطر): يُحفظ بنداً واحداً ويوزعه الخادم حسب القيمة أو الكمية،
  // بدل إنشاء بند منفصل لكل صنف.
  const handleAddCostOfType = useCallback(
    (type: LandedCostTypeItem) => {
      const draft = newLandedCostDraft(null, {
        costTypeId: type.id,
        costTypeCode: type.code,
        description: landedCostTypeLabel(type, isRtl),
      });
      setFocusCostId(draft.id);
      // البند الجديد يرث سداد البنود الحالية (نفس الصندوق والعملة) لأن السداد موحّد في اللوحة.
      setLandedCosts((prev) => {
        const ref = prev[0];
        const inherited: LandedCostDraftItem = ref
          ? {
              ...draft,
              paymentMethod: ref.paymentMethod === "credit" ? "cash" : ref.paymentMethod,
              paymentMethodId:
                ref.paymentMethod === "credit" ? null : (ref.paymentMethodId ?? null),
              cashboxId: ref.cashboxId ?? null,
              bankAccountId: ref.bankAccountId ?? null,
              currencyCode: ref.currencyCode ?? null,
              exchangeRate: ref.exchangeRate ?? null,
            }
          : draft;
        return [...prev, inherited];
      });
    },
    [newLandedCostDraft, isRtl],
  );

  const openCostPicker = useCallback(() => {
    if (cart.length === 0) {
      toast.error(isRtl ? "أضف أصناف الفاتورة أولاً" : "Add invoice items first");
      focusFinder();
      return;
    }
    setCostPickerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.length, isRtl]);

  const handleManualShareChange = useCallback((lineKey: string, value: number | null) => {
    setManualShares((prev) => {
      const next = { ...prev };
      if (value === null) delete next[lineKey];
      else next[lineKey] = Math.max(0, Math.round(value * 100) / 100);
      return next;
    });
  }, []);

  const handleSharedCostChange = useCallback((id: string, patch: Partial<LandedCostDraftItem>) => {
    setLandedCosts((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  /** سداد التكاليف موحّد من لوحة الملخص: طريقة الدفع والصندوق والعملة تُطبَّق على كل البنود. */
  const handleAllCostsChange = useCallback((patch: Partial<LandedCostDraftItem>) => {
    setLandedCosts((prev) => prev.map((c) => ({ ...c, ...patch })));
  }, []);

  // Allocated costs map for lines grid and the costs table
  // الحصص اليدوية لأصناف ما زالت في الفاتورة فقط.
  const activeManualShares = useMemo(() => {
    const keys = new Set(cart.map((l) => l.lineKey));
    const map = new Map<string, number>();
    for (const [key, value] of Object.entries(manualShares)) {
      if (keys.has(key)) map.set(key, value);
    }
    return map;
  }, [manualShares, cart]);

  const allocatedCostsMap = useMemo(
    () =>
      previewLandedCostAllocation(
        allocationLines,
        activeLandedCostsInDoc,
        landedSplitMethod,
        activeManualShares,
      ),
    [allocationLines, activeLandedCostsInDoc, landedSplitMethod, activeManualShares],
  );

  /**
   * بنود التكاليف المرسلة للخادم. بلا حصص يدوية: كل تكلفة بند واحد يوزعه الخادم.
   * مع حصص يدوية: تُقسم كل تكلفة (بنوعها وطريقة دفعها) على الأصناف بحسب الحصص
   * النهائية، ويرتبط كل جزء بصنفه حتى يطابق التحميل ما يظهر في الشاشة.
   */
  const buildInlineCostItems = useCallback(():
    { ok: true; items: Array<Record<string, unknown>> } | { ok: false; message: string } => {
    const valid = activeLandedCosts.filter((c) => Number(c.amount) > 0);
    const base = (cost: LandedCostDraftItem) => ({
      costTypeId: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        cost.costTypeId,
      )
        ? cost.costTypeId
        : null,
      // لا يوجد حقل بيان في الشاشة: البيان هو اسم نوع التكلفة.
      description: landedCostTypeLabel(
        costTypes.find((t) => t.id === cost.costTypeId),
        isRtl,
      ),
      supplierId: cost.supplierId?.trim() ? cost.supplierId : null,
      amount: Math.round(Number(cost.amount) * 100) / 100,
      taxRate: Number(cost.taxRate) || 0,
      paymentMethod: cost.paymentMethod,
      paymentMethodId: cost.paymentMethodId || null,
      cashboxId: cost.cashboxId || null,
      bankAccountId: cost.bankAccountId || null,
      paymentReference: cost.paymentReference || null,
      currencyCode: cost.currencyCode || null,
      exchangeRate: cost.exchangeRate ?? null,
      originalAmount: Math.round(Number(cost.amount) * 100) / 100,
    });
    const shared = valid.filter((c) => !c.lineKey);
    const targeted = valid.filter((c) => c.lineKey);
    const targetedItems = targeted.map((cost) => ({
      ...base(cost),
      targetLineIndex: cart.findIndex((l) => l.lineKey === cost.lineKey),
    }));
    if (activeManualShares.size === 0 || shared.length === 0) {
      return {
        ok: true,
        items: [
          ...shared.map((cost) => ({ ...base(cost), targetLineIndex: null })),
          ...targetedItems,
        ],
      };
    }
    const sharedTotal =
      Math.round(shared.reduce((s, c) => s + (Number(c.amount) || 0), 0) * 100) / 100;
    const manualTotal =
      Math.round([...activeManualShares.values()].reduce((s, v) => s + v, 0) * 100) / 100;
    if (manualTotal > sharedTotal + 0.005) {
      return {
        ok: false,
        message: isRtl
          ? `مجموع الحصص اليدوية (${toSystemDigits(displayMoney(manualTotal))}) أكبر من إجمالي التكاليف (${toSystemDigits(displayMoney(sharedTotal))})`
          : `Manual shares (${displayMoney(manualTotal)}) exceed total costs (${displayMoney(sharedTotal)})`,
      };
    }
    if (activeManualShares.size >= cart.length && Math.abs(manualTotal - sharedTotal) > 0.005) {
      return {
        ok: false,
        message: isRtl
          ? `كل الأصناف بحصص يدوية ومجموعها (${toSystemDigits(displayMoney(manualTotal))}) لا يساوي إجمالي التكاليف (${toSystemDigits(displayMoney(sharedTotal))})`
          : `All items have manual shares totalling ${displayMoney(manualTotal)}, not ${displayMoney(sharedTotal)}`,
      };
    }
    const sharedOnly = previewLandedCostAllocation(
      allocationLines,
      shared,
      landedSplitMethod,
      activeManualShares,
    );
    const portions = splitSharedCostsByShares(
      shared.map((c) => Number(c.amount) || 0),
      cart.map((l) => ({
        lineKey: l.lineKey,
        share: sharedOnly.get(l.lineKey)?.totalAllocated ?? 0,
      })),
    );
    return {
      ok: true,
      items: [
        ...portions.map((p) => ({
          ...base(shared[p.costIndex]),
          amount: p.amount,
          targetLineIndex: cart.findIndex((l) => l.lineKey === p.lineKey),
        })),
        ...targetedItems,
      ],
    };
  }, [
    activeLandedCosts,
    activeManualShares,
    allocationLines,
    cart,
    costTypes,
    isRtl,
    landedSplitMethod,
  ]);

  // Selected supplier & warehouse objects
  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
  // الاسم العابر صالح فقط مع المورد النقدي.
  const activeWalkInName = selectedSupplier?.is_system ? normalizeWalkInName(walkInName) : "";
  const selectedWarehouse = warehouses.find((w) => w.id === warehouseId);
  const cashSupplier = suppliers.find((s) => s.is_system);
  const isCashSupplierSelected = Boolean(selectedSupplier?.is_system);

  // المورد النقدي لا يحمل رصيدًا: عند اختياره تُلغى «آجل» ويُسدَّد كامل المبلغ.
  useEffect(() => {
    if (!isCashSupplierSelected || paymentMethod !== "credit") return;
    setPaymentMethod("cash");
    setPaid(totalInPay > 0 ? String(totalInPay) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCashSupplierSelected, paymentMethod]);

  const beforeSnapshotSummary = useMemo<EditSnapshotSummary | null>(() => {
    if (!editContext) return null;
    const inv = editContext.invoice;
    const origSupplier = suppliers.find((s) => s.id === inv.supplier_id);
    // قيم الرأس بالأساسي؛ نعرض اللقطتين بعملة المستند حتى تكون المقارنة صحيحة.
    const hdrRate = Number((inv as any).exchange_rate) > 0 ? Number((inv as any).exchange_rate) : 1;
    const toDoc = (v: number) => Math.round((v / hdrRate) * 100) / 100;
    const origTotal = toDoc(Number(inv.total || 0));
    const origPaid = toDoc(Number(inv.paid || 0));
    const origRemaining = Math.max(0, Math.round((origTotal - origPaid) * 100) / 100);
    return {
      partyName: documentPartyName(
        inv.walk_in_name,
        origSupplier?.name,
        isRtl ? "مورد غير محدد" : "Supplier",
      ),
      date: (inv.invoice_date || inv.created_at || "").slice(0, 10),
      paymentLabel: paymentMethodLabel(
        inv.payment_method_id || inv.payment_method || "cash",
        isRtl ? "ar" : "en",
      ),
      lineCount: editContext.items.length,
      subtotal: toDoc(Number(inv.subtotal || 0)),
      discount: toDoc(Number(inv.discount || 0)),
      total: origTotal,
      paid: origPaid,
      remaining: origRemaining,
    };
  }, [editContext, suppliers, isRtl]);

  const afterSnapshotSummary = useMemo<EditSnapshotSummary>(() => {
    return {
      partyName: documentPartyName(
        activeWalkInName,
        selectedSupplier?.name,
        isRtl ? "مورد غير محدد" : "Supplier",
      ),
      date: invoiceDate,
      paymentLabel: paymentMethodLabel(paymentMethod, isRtl ? "ar" : "en"),
      lineCount: cart.length,
      subtotal,
      discount: discountNum,
      total,
      paid: paidInDoc,
      remaining,
    };
  }, [
    selectedSupplier,
    invoiceDate,
    paymentMethod,
    isRtl,
    cart.length,
    subtotal,
    discountNum,
    total,
    paidInDoc,
    remaining,
  ]);

  // Submit purchase
  const handleSubmit = async () => {
    if (submitting) return;
    if (!warehouseId) {
      return toast.error(isRtl ? "يرجى اختيار المستودع أولاً" : "Select a warehouse first");
    }
    if (!supplierId) {
      return toast.error(isRtl ? "يرجى اختيار المورد أولاً" : "Select a supplier first");
    }
    if (cart.length === 0) {
      return toast.error(isRtl ? "أضف بندًا واحدًا على الأقل للفاتورة" : "Add at least one item");
    }

    // Validation
    for (let i = 0; i < cart.length; i++) {
      const l = cart[i];
      const q = Number(l.quantity) || 0;
      const p = Number(l.unitPrice) || 0;
      if (q <= 0) {
        return toast.error(
          isRtl
            ? `الكمية غير صحيحة للبند: ${l.product.name}`
            : `Invalid quantity for: ${l.product.name}`,
        );
      }
      if (!(p > 0)) {
        return toast.error(
          isRtl
            ? `لا يمكن الشراء بسعر صفر — أدخل سعر شراء للبند: ${l.product.name}`
            : `Cannot purchase at zero price — enter a cost for: ${l.product.name}`,
        );
      }
      if (l.product.tracking === "BATCH" && !l.batchNumber?.trim()) {
        return toast.error(
          isRtl
            ? `يرجى إدخال رقم الدفعة للصنف: ${l.product.name}`
            : `Enter batch number for: ${l.product.name}`,
        );
      }
    }

    if (discountNum > subtotal) {
      return toast.error(
        isRtl ? "مبلغ الخصم أكبر من إجمالي الفاتورة" : "Discount cannot exceed subtotal",
      );
    }

    if (remainingBase > 0 && isCashSupplierSelected) {
      return toast.error(
        isRtl
          ? "لا يمكن الشراء بالآجل من المورد النقدي؛ سدّد كامل قيمة الفاتورة أو اختر موردًا مسجّلًا"
          : "Cash supplier purchases cannot be on credit; pay in full or pick a registered supplier",
      );
    }

    if (isSplit) {
      const purchaseSplits = buildPurchaseSplits();
      if (purchaseSplits.length < 2) {
        toast.error(
          isRtl
            ? "الدفع المجزأ يتطلب طريقتين على الأقل؛ عدّل التوزيع"
            : "Split payment needs at least two methods; edit the split",
        );
        return;
      }
      if (splitPaidBase > totalBase + 0.01) {
        toast.error(
          isRtl ? "مجموع الدفع يتجاوز الإجمالي" : "Tender total exceeds the invoice total",
        );
        return;
      }
    }
    if (isEditMode) {
      if (!editContext || !editHydrated) {
        return toast.error(
          isRtl ? "انتظر اكتمال تحميل بيانات الفاتورة" : "Invoice data is still loading",
        );
      }
      if (!editContext.canEdit) {
        return toast.error(
          editContext.blockers?.[0] ??
            (isRtl ? "لا يمكن تعديل هذه الفاتورة حالياً" : "This invoice cannot be edited"),
        );
      }
      setEditConfirmOpen(true);
      return;
    }

    setSubmitting(true);
    try {
      if (paymentVessel.mismatch && paymentVessel.mismatchMessage) {
        toast.error(paymentVessel.mismatchMessage);
        return;
      }
      const missingPaymentRate = effIsForeignPay && !payRateReady;
      const missingDocumentRate = !isEditMode && isForeignDoc && !docFx.rateReady;
      if (missingPaymentRate || missingDocumentRate) {
        const missingCurrency = missingPaymentRate ? payCurrency : docCurrency;
        toast.error(
          isRtl
            ? `لا يوجد سعر صرف فعّال للعملة ${missingCurrency}؛ حدّث سعر اليوم من زر التحديث في قائمة العملات أو من شاشة أسعار الصرف`
            : `No effective rate for ${missingCurrency}; add one in exchange rates`,
        );
        return;
      }
      // الخصم وتكاليف الوصول تُرسل بعملة الفاتورة (عملة المستند) والخادم يحوّلهما للأساسي
      // بسعر الفاتورة. المدفوع يبقى بالأساسية (عقد قائم).
      const toBase = (value: number) => Math.round(value * 100) / 100;
      const validLandedCosts = activeLandedCosts.filter((c) => Number(c.amount) > 0);
      const costBuild = buildInlineCostItems();
      if (!costBuild.ok) {
        toast.error(costBuild.message);
        return;
      }
      const inlineCostItems = costBuild.items;
      // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (create_purchase سابقًا).
      let purchaseId: string;
      try {
        purchaseId = (
          await executePurchase({
            warehouseId,
            supplierId,
            walkInName: activeWalkInName || null,
            invoiceDate,
            paymentMethod: isSplit ? "split" : toLegacyPaymentValue(paymentMethod),
            cashboxId: resolvedCashboxId,
            bankAccountId: resolvedBankAccountId,
            paymentReference: isSplit
              ? null
              : settlement.reference || settlement.paymentReference || null,
            paymentMethodId: isSplit ? null : settlement.paymentMethodId || paymentMethod,
            paymentSplits: isSplit ? buildPurchaseSplits() : null,
            // المدفوع بالأساسي = مبلغ عملة الدفع × سعرها (السداد الكامل يطابق الإجمالي حرفيًا).
            paid: toBase(paidBaseNum),
            // الخصم يُرسل بعملة الفاتورة (عقد 1.1) — الخادم يحوّله للأساسي.
            discount: discountNum,
            // عملة الفاتورة الحقيقية التي أُدخلت بها التكاليف في الواجهة (لا تُفرض الأساسية).
            currencyCode: docCurrency,
            exchangeRate: isForeignDoc ? docRate : 1,
            // الدفع مستقل عن عملة الفاتورة.
            paymentCurrencyCode: !isSplit && paidNum > 0 ? payCurrency : null,
            paymentExchangeRate:
              !isSplit && paidNum > 0 ? (isForeignPaymentCurrency ? payRate : 1) : null,
            paymentOriginalAmount: !isSplit && paidNum > 0 ? round2(paidNum) : null,
            note: note || null,
            inlineLandedCosts:
              validLandedCosts.length > 0
                ? {
                    splitMethod: landedSplitMethod,
                    costItems: inlineCostItems as never,
                  }
                : null,
            items: cart.map((l) => ({
              productId: l.product.id,
              quantity: Number(l.quantity) || 0,
              unitCost: Number(l.unitPrice) || 0,
              uomId: l.uomId,
              taxRate: Number(l.product.tax_rate) || 0,
              batchNumber: l.batchNumber?.trim() || null,
              expiryDate: l.expiryDate || null,
            })),
          })
        ).invoiceId;
      } catch (fnErr: any) {
        throw new Error(
          translateRpcError(
            fnErr,
            isRtl ? "ar" : "en",
            isRtl ? "تعذر تسجيل فاتورة المشتريات" : "Failed to record purchase invoice",
          ),
        );
      }

      // Fetch created invoice number
      const { data: invoiceRow } = await (supabase.from("purchase_invoices") as any)
        .select("invoice_number")
        .eq("id", purchaseId)
        .maybeSingle();

      const invoiceNumber = invoiceRow?.invoice_number ?? String(purchaseId).slice(0, 8);
      // الشراء غيّر متوسط التكلفة؛ تُحدَّث الأصناف والكتالوجات دون انتظار Realtime.
      invalidateProductCaches(queryClient);

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مشتريات" : "Purchase Invoice",
        number: invoiceNumber,
        date: new Date().toISOString(),
        partyLabel: isRtl ? "المورد" : "Supplier",
        partyName: documentPartyName(activeWalkInName, selectedSupplier?.name),
        partyPhone: selectedSupplier?.phone || undefined,
        warehouse: isRtl
          ? selectedWarehouse?.name_ar || selectedWarehouse?.name
          : selectedWarehouse?.name,
        payment: paymentMethodLabel(paymentMethod, isRtl ? "ar" : "en"),
        status: isCredit
          ? isRtl
            ? "آجل"
            : "Credit"
          : remaining > 0
            ? isRtl
              ? "جزئي"
              : "Partial"
            : isRtl
              ? "مدفوع"
              : "Paid",
        lines: cart.map((line) => ({
          product: line.product.name,
          unit: line.uomLabel || undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unitPrice) || 0,
          total:
            Math.round((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) * 100) / 100,
        })),
        subtotal,
        tax: 0,
        discount: discountNum,
        total,
        paid: paidInDoc,
        balance: remaining,
        notes: note || undefined,
        ...buildPurchasePrintFields(),
      };

      setLastInvoice({
        id: String(purchaseId),
        number: invoiceNumber,
        date: invoiceDate,
        total,
        paid: paidInDoc,
        remaining,
        currencyCode: docCurrency,
        exchangeRate: docRate,
        baseCurrencyCode: baseCode,
        payment:
          paidNum > 0
            ? {
                receiptNumber: invoiceNumber,
                date: invoiceDate,
                amount: round2(paidNum),
                method: paymentMethod,
                methodId: isSplit ? null : (settlement.paymentMethodId ?? null),
                currencyCode: effPayCurrency,
                exchangeRate: effIsForeignPay ? payRate : 1,
                baseCurrencyCode: baseCode,
              }
            : null,
        doc,
        supplier: selectedSupplier
          ? {
              id: selectedSupplier.id,
              name: selectedSupplier.name,
              phone: selectedSupplier.phone || null,
              balance: Number(selectedSupplier.balance ?? 0),
            }
          : null,
      });
      void refreshSupplierAfterSave(selectedSupplier?.id);

      playSuccessChime();
      toast.success(
        isRtl
          ? `تم إنشاء فاتورة المشتريات ${invoiceNumber}`
          : `Purchase invoice ${invoiceNumber} created`,
      );

      // Open Success Modal
      setSuccessModalOpen(true);

      // Reset cart, costs and inputs
      setCart([]);
      if (activeWalkInName) {
        setWalkInName("");
        void queryClient.invalidateQueries({ queryKey: walkInNamesQueryKey("supplier") });
      }
      setLandedCosts([]);
      setManualShares({});
      setDiscount("");
      setPaid("");
      setNote("");
    } catch (err: any) {
      console.error(err);
      toast.error(
        err.message || (isRtl ? "تعذر إصدار فاتورة المشتريات" : "Failed to record invoice"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const confirmEditSubmit = async () => {
    if (!editInvoiceId || !editContext || submitting) return;
    if (editReason.trim().length < 3) {
      toast.error(isRtl ? "يرجى كتابة سبب التعديل (3 أحرف على الأقل)" : "Enter an edit reason");
      return;
    }

    setSubmitting(true);
    try {
      const validLandedCosts = activeLandedCosts.filter((c) => Number(c.amount) > 0);
      const costBuild = buildInlineCostItems();
      if (!costBuild.ok) {
        toast.error(costBuild.message);
        return;
      }
      const inlineCostItems = costBuild.items;
      const updated = await executeUpdatePurchase(editInvoiceId, {
        warehouseId,
        supplierId,
        // null يمسح الاسم القديم صراحةً عند تحويل الفاتورة لمورد مسجّل.
        walkInName: activeWalkInName || null,
        invoiceDate,
        paymentMethod: isSplit ? "split" : toLegacyPaymentValue(paymentMethod),
        paid: round2(paidBaseNum),
        // مثل الإنشاء: عملة الدفع وسعره ليعيد الخادم صف الدفع بنفس العملة.
        paymentCurrencyCode: !isSplit && paidNum > 0 ? payCurrency : null,
        paymentExchangeRate:
          !isSplit && paidNum > 0 ? (isForeignPaymentCurrency ? payRate : 1) : null,
        paymentOriginalAmount: !isSplit && paidNum > 0 ? round2(paidNum) : null,
        paymentSplits: isSplit ? buildPurchaseSplits() : null,
        discount: discountNum,
        note: note || null,
        cashboxId: resolvedCashboxId,
        bankAccountId: resolvedBankAccountId,
        paymentReference: isSplit
          ? null
          : settlement.reference || settlement.paymentReference || null,
        paymentMethodId: isSplit ? null : settlement.paymentMethodId || paymentMethod,
        taxRecoverable: editContext.invoice.tax_recoverable,
        inlineLandedCosts:
          validLandedCosts.length > 0
            ? {
                splitMethod: landedSplitMethod,
                costItems: inlineCostItems as never,
              }
            : null,
        items: cart.map((l) => ({
          productId: l.product.id,
          quantity: Number(l.quantity) || 0,
          unitCost: Number(l.unitPrice) || 0,
          uomId: l.uomId,
          taxRate: Number(l.product.tax_rate) || 0,
          batchNumber: l.batchNumber?.trim() || null,
          expiryDate: l.expiryDate || null,
        })),
        editReason: editReason.trim(),
        expectedRevision: editContext.invoice.revision_count,
      });

      void queryClient.invalidateQueries({ queryKey: purchaseKeys.list() });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.suppliers });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.inventory(warehouseId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.costLayers });
      // الشراء يغيّر متوسط التكلفة؛ تُحدَّث الأصناف والكتالوجات دون انتظار Realtime.
      invalidateProductCaches(queryClient);

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مشتريات (معدّلة)" : "Purchase Invoice (Revised)",
        number: updated.invoiceNumber,
        date: invoiceDate,
        partyLabel: isRtl ? "المورد" : "Supplier",
        partyName: documentPartyName(activeWalkInName, selectedSupplier?.name),
        partyPhone: selectedSupplier?.phone || undefined,
        warehouse: isRtl
          ? selectedWarehouse?.name_ar || selectedWarehouse?.name
          : selectedWarehouse?.name,
        payment: paymentMethodLabel(paymentMethod, isRtl ? "ar" : "en"),
        status: isCredit
          ? isRtl
            ? "آجل"
            : "Credit"
          : updated.remaining > 0
            ? isRtl
              ? "جزئي"
              : "Partial"
            : isRtl
              ? "مدفوع"
              : "Paid",
        lines: cart.map((line) => ({
          product: line.product.name,
          unit: line.uomLabel || undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unitPrice) || 0,
          total:
            Math.round((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) * 100) / 100,
        })),
        subtotal,
        tax: 0,
        discount: discountNum,
        total: updated.total,
        paid: updated.paid,
        balance: updated.remaining,
        notes: note || undefined,
        ...buildPurchasePrintFields(),
      };

      setLastInvoice({
        id: updated.invoiceId,
        number: updated.invoiceNumber,
        date: invoiceDate,
        total: updated.total,
        paid: paidInDoc,
        remaining,
        currencyCode: docCurrency,
        exchangeRate: docRate,
        baseCurrencyCode: baseCode,
        payment:
          paidNum > 0
            ? {
                receiptNumber: updated.invoiceNumber,
                date: invoiceDate,
                amount: round2(paidNum),
                method: paymentMethod,
                methodId: isSplit ? null : (settlement.paymentMethodId ?? null),
                currencyCode: effPayCurrency,
                exchangeRate: effIsForeignPay ? payRate : 1,
                baseCurrencyCode: baseCode,
              }
            : null,
        doc,
        supplier: selectedSupplier
          ? {
              id: selectedSupplier.id,
              name: selectedSupplier.name,
              phone: selectedSupplier.phone || null,
              balance: Number(selectedSupplier.balance ?? 0),
            }
          : null,
      });
      void refreshSupplierAfterSave(selectedSupplier?.id);
      if (
        editContext.invoice.supplier_id &&
        editContext.invoice.supplier_id !== selectedSupplier?.id
      ) {
        void refreshSupplierAfterSave(editContext.invoice.supplier_id, { forMessage: false });
      }

      setEditConfirmOpen(false);
      setEditReason("");
      playSuccessChime();
      toast.success(
        isRtl
          ? `تم حفظ تعديل فاتورة المشتريات ${updated.invoiceNumber} (v${toSystemDigits(updated.revisionNumber)})`
          : `Saved purchase invoice ${updated.invoiceNumber} edit (v${updated.revisionNumber})`,
      );
      setSuccessModalOpen(true);

      getPurchaseEditContext(editInvoiceId)
        .then((fresh) => setEditContext(fresh))
        .catch(() => {});
    } catch (err: any) {
      console.error(err);
      toast.error(
        err?.message ||
          translateRpcError(
            err,
            isRtl ? "ar" : "en",
            isRtl ? "تعذر حفظ تعديل فاتورة المشتريات" : "Failed to update purchase invoice",
          ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const printLast = (template: InvoiceTemplate) => {
    if (!lastInvoice) return;
    printInvoice(
      lastInvoice.doc,
      template,
      {
        invoice: isRtl ? "فاتورة مشتريات" : "Purchase Invoice",
        date: t("common.date"),
        billTo: isRtl ? "المورد" : "Supplier",
        warehouse: isRtl ? "المستودع" : "Warehouse",
        payment: isRtl ? "طريقة الدفع" : "Payment Method",
        status: isRtl ? "الحالة" : "Status",
        product: isRtl ? "الصنف" : "Item",
        qty: isRtl ? "الكمية" : "Qty",
        price: isRtl ? "سعر الشراء" : "Unit Cost",
        total: isRtl ? "الإجمالي" : "Total",
        subtotal: isRtl ? "المجموع" : "Subtotal",
        tax: isRtl ? "الضريبة" : "Tax",
        discount: isRtl ? "الخصم" : "Discount",
        grandTotal: isRtl ? "الصافي" : "Net Total",
        paid: isRtl ? "المدفوع" : "Paid",
        balance: isRtl ? "المتبقي" : "Remaining",
        thanks: isRtl ? "شكرًا لتعاملكم معنا" : "Thank you for your business",
        poweredBy: isRtl ? "مدعوم بـ" : "Powered by",
        notes: isRtl ? "ملاحظات" : "Notes",
      },
      isRtl,
    );
  };

  const openPurchaseQuotation = () => {
    if (cart.length === 0) {
      toast.error(isRtl ? "السلة فارغة" : "Purchase cart is empty");
      return;
    }
    setQuoteRequest({
      doc: {
        docType: "quotation",
        title: isRtl ? "عرض أسعار شراء" : "Purchase Price Preview",
        number: isRtl ? "عرض أسعار" : "QUOTE",
        date: invoiceDate,
        partyLabel: isRtl ? "المورد" : "Supplier",
        partyName: documentPartyName(
          activeWalkInName,
          selectedSupplier?.name,
          isRtl ? "لم يتم اختيار مورد" : "No supplier selected",
        ),
        status: isRtl ? "معاينة فقط" : "Preview only",
        currency: "",
        subtotal,
        tax: 0,
        discount: discountNum,
        total,
        paid: 0,
        balance: total,
        notes: isRtl
          ? "هذه معاينة لأسعار الشراء فقط ولا تسجل أي عملية."
          : "Preview only. No purchase is recorded.",
        lines: cart.map((line) => ({
          product: line.product.name,
          unit: line.uomLabel || undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unitPrice) || 0,
          total: (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0),
        })),
      },
      documentType: "quotation",
      rtl: isRtl,
    });
  };

  const warehouseLabel =
    (isRtl ? selectedWarehouse?.name_ar || selectedWarehouse?.name : selectedWarehouse?.name) ||
    "—";

  return (
    <div className="flex min-h-0 flex-1">
      {/* شريط التنقل الجانبي لصفحات قسم المشتريات */}
      <SectionSideNav section="procurement" className="composer-side-nav" />
      <div
        ref={scopeRef}
        data-form-nav-scope
        className="flex min-h-0 flex-1 flex-col overflow-hidden p-0"
      >
        {/* حاوية التمرير: على الجوال تتمرّر الصفحة هنا، ويبقى شريط الإجمالي ثابتًا أسفلها (مطابق للمبيعات). */}
        <div className="flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto lg:overflow-hidden">
          {isEditMode && (
            <div className="shrink-0 space-y-2 border-b border-border/70 bg-amber-500/[0.06] px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-700 dark:text-amber-300">
                    <Pencil className="size-3.5" />
                    {isRtl ? "تعديل فاتورة مشتريات معتمدة" : "Editing Approved Purchase Invoice"}
                  </span>
                  {editContext?.invoice.invoice_number && (
                    <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                      {toSystemDigits(editContext.invoice.invoice_number)} · v
                      {toSystemDigits(editContext.invoice.revision_count)}
                    </span>
                  )}
                  {(editLoading || !editHydrated) && !editLoadError && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin text-primary" />
                      {isRtl ? "جاري تحميل بيانات الفاتورة..." : "Loading invoice data..."}
                    </span>
                  )}
                  {editLoadError && (
                    <button
                      type="button"
                      onClick={showEditLoadError}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                    >
                      <AlertCircle className="size-3.5 shrink-0" />
                      {isRtl ? "تعذر تحميل الفاتورة" : "Failed to load"}
                    </button>
                  )}
                  {editContext && !editContext.canEdit && (
                    <button
                      type="button"
                      onClick={showEditBlockers}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300"
                      title={isRtl ? "عرض أسباب منع التعديل" : "Show why editing is blocked"}
                    >
                      <ShieldAlert className="size-3.5 shrink-0" />
                      {isRtl ? "غير قابلة للتعديل" : "Not editable"}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {editContext && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setRevisionsOpen(true)}
                      className="h-8 rounded-xl gap-1.5 text-xs"
                    >
                      <History className="size-3.5" />
                      <span>{isRtl ? "سجل التعديلات" : "Revisions"}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void navigate({ to: "/purchases" })}
                    className="h-8 rounded-xl gap-1.5 text-xs"
                  >
                    {isRtl ? (
                      <ArrowRight className="size-3.5" />
                    ) : (
                      <ArrowLeft className="size-3.5" />
                    )}
                    <span>{isRtl ? "العودة للمشتريات" : "Back to Purchases"}</span>
                  </Button>
                </div>
              </div>
            </div>
          )}

          {lastInvoice && (
            <div className="flex shrink-0 items-center justify-end gap-2 px-2 pt-2">
              <button
                type="button"
                onClick={() => setLuxuryPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary/20 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
              >
                <Receipt className="size-3.5" />
                <span>
                  {isRtl ? "آخر فاتورة:" : "Last:"} {toSystemDigits(lastInvoice.number)}
                </span>
              </button>
            </div>
          )}

          {/* Main Grid: Document Lines + Sticky Decision Column */}
          <div
            dir={isRtl ? "rtl" : "ltr"}
            className="flex flex-col flex-1 min-h-0 overflow-visible gap-3 p-1 sm:p-2 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-3 lg:overflow-hidden"
          >
            {/* عمود المستند: ترويسة (بحث الصنف + المستودع) ثم البنود ثم التكاليف — واجهة واحدة */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0 lg:pb-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible rounded-2xl border border-border/80 bg-card shadow-sm lg:overflow-hidden">
                {/* ترويسة المستند: بحث الصنف (المستودع انتقل بجانب التاريخ في لوحة الملخص) */}
                <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent p-2.5 sm:p-3">
                  <div ref={finderRef} className="min-w-0 flex-1">
                    <PurchaseProductFinder
                      products={products}
                      isRtl={isRtl}
                      disabled={lookupsLoading || (isEditMode && !editHydrated)}
                      loading={productsLoading}
                      onPick={handlePickProduct}
                      onTabForward={() => {
                        const firstInput = scopeRef.current?.querySelector(
                          "[data-line-grid] input",
                        ) as HTMLInputElement | null;
                        firstInput?.focus();
                        firstInput?.select();
                      }}
                    />
                  </div>
                </div>

                {/* البنود + التكاليف — الجسم الوحيد الذي يتمرّر */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-2.5 sm:p-3">
                  <div
                    className="min-h-0 flex-1 overflow-visible lg:overflow-y-auto lg:overscroll-contain custom-scrollbar"
                    data-line-grid
                  >
                    {loading || (isEditMode && !editHydrated && !editLoadError) ? (
                      <div className="flex min-h-[220px] items-center justify-center gap-3 rounded-xl border border-border/70 bg-surface/50 text-muted-foreground">
                        <Loader2 className="size-5 animate-spin text-primary" />
                        <span className="text-sm">
                          {isRtl ? "جارٍ تحميل الأصناف…" : "Loading items…"}
                        </span>
                      </div>
                    ) : (
                      <PurchaseLinesGrid
                        lines={cart}
                        focusLineKey={focusLineKey}
                        focusLineRequest={focusLineRequest}
                        isRtl={isRtl}
                        currencyCode={docCurrency}
                        onUpdate={handleUpdateLine}
                        unitOptionsFor={unitOptionsForLine}
                        onUnitChange={handleUnitChange}
                        onRemove={handleRemoveLine}
                        onMove={handleMoveLine}
                        onRequestAdd={focusFinder}
                        deleteShortcutHint={isRtl ? "Alt+Delete للحذف" : "Alt+Delete to remove"}
                        allocatedCostsMap={allocatedCostsMap}
                        showLandedColumn={activeLandedCosts.length > 0}
                        manualShares={activeManualShares}
                        onManualShareChange={handleManualShareChange}
                        renderTrailingRows={(columnCount) => (
                          <PurchaseCostRows
                            isRtl={isRtl}
                            costs={activeLandedCosts}
                            costTypes={costTypes}
                            columnCount={columnCount}
                            showLandedColumn={activeLandedCosts.length > 0}
                            splitMethod={landedSplitMethod}
                            onSplitMethodChange={setLandedSplitMethod}
                            onChange={handleSharedCostChange}
                            onRemove={handleRemoveSharedCost}
                            focusCostId={focusCostId}
                            invoiceCurrency={docCurrency}
                            invoiceExchangeRate={isForeignDoc ? docRate : 1}
                            baseCurrency={baseCurrency}
                          />
                        )}
                        onExitForward={() =>
                          scopeRef.current
                            ?.querySelector<HTMLElement>("[data-party-picker='supplier']")
                            ?.focus()
                        }
                      />
                    )}
                  </div>

                  {/* تذييل المستند: زر إضافة تكلفة + اختصارات لوحة المفاتيح */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={openCostPicker}
                      disabled={loading || (isEditMode && !editHydrated)}
                      className="inline-flex h-9 items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3.5 text-xs font-bold text-amber-800 shadow-xs transition hover:bg-amber-500/20 active:scale-95 disabled:pointer-events-none disabled:opacity-50 dark:text-amber-200"
                    >
                      <span className="grid size-5 place-items-center rounded-full bg-amber-500/20">
                        <Truck className="size-3" />
                      </span>
                      <span>{isRtl ? "إضافة تكلفة شراء" : "Add purchase cost"}</span>
                      {totalLandedCosts > 0 && (
                        <span className="rounded-full bg-amber-600 px-2 py-0.5 font-mono text-[10px] text-white">
                          {toSystemDigits(displayMoney(totalLandedCosts))}
                        </span>
                      )}
                    </button>
                    <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                      <span className="inline-flex items-center gap-0.5">
                        <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                        {isRtl ? "بين البنود" : "lines"}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                        {isRtl ? "الخلية التالية" : "next cell"}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <kbd className="rounded border border-border/70 bg-surface px-1">Tab</kbd>
                        {isRtl ? "إلى السداد" : "to payment"}
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <PurchaseCostTypePicker
              open={costPickerOpen}
              onClose={() => setCostPickerOpen(false)}
              isRtl={isRtl}
              costTypes={costTypes}
              usedTypeIds={new Set(activeLandedCosts.map((c) => c.costTypeId))}
              itemsCount={cart.length}
              onPick={handleAddCostOfType}
            />

            {/* Right Column: POS-Style Purchase Summary Panel */}
            <div className="w-full shrink-0 overflow-visible pb-24 lg:pb-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:sticky lg:top-0 bg-background/95">
              <div data-summary-panel className="h-full min-h-0 flex flex-col">
                <PurchaseSummaryPanel
                  isRtl={isRtl}
                  suppliers={suppliers}
                  supplierId={supplierId}
                  onSupplierChange={setSupplierId}
                  walkInName={walkInName}
                  onWalkInNameChange={setWalkInName}
                  onNewSupplier={() => setSupplierDialogOpen(true)}
                  paymentMethod={paymentMethod}
                  onPaymentMethodChange={(method) => {
                    setPaymentMethod(method);
                    if (method !== "split") {
                      setPaymentSplits([]);
                      setSplitEditorOpen(false);
                    }
                    if (method === "credit") {
                      setPaid("0");
                    } else {
                      setPaid(totalInPay > 0 ? String(totalInPay) : "");
                    }
                  }}
                  settlement={settlement}
                  onSettlementChange={setSettlement}
                  paid={paid}
                  onPaidChange={setPaid}
                  subtotal={subtotal}
                  discount={discount}
                  onDiscountChange={setDiscount}
                  total={total}
                  effectivePaid={paidInDoc}
                  remaining={remaining}
                  documentCurrency={docCurrency}
                  paymentCurrency={effPayCurrency}
                  fullPaidAmount={isSplit ? totalBase : totalInPay}
                  onChooseSplit={() => {
                    splitConfirmedRef.current = false;
                    setPaymentMethod("split");
                    setSettlement({ method: "split", paymentMethodId: "split" });
                    setSplitEditorOpen(true);
                  }}
                  onEditSplit={() => {
                    splitConfirmedRef.current = false;
                    setSplitEditorOpen(true);
                  }}
                  splitMethodsCount={splitMethodsCount}
                  splitPaidBase={splitPaidBase}
                  splitRemainingBase={Math.max(0, round2(totalBase - splitPaidBase))}
                  baseCurrency={baseCode}
                  remainingError={paymentVessel.mismatchMessage}
                  paidInPayment={paidNum}
                  exchangeRateLabel={
                    // في الدفع المجزأ كل سطر بعملته، فلا سعر صرف واحد للعرض.
                    !isSplit && payRateReady
                      ? formatExchangeLabel(
                          payCurrency,
                          docCurrency,
                          (isForeignPaymentCurrency ? payRate : 1) / (isForeignDoc ? docRate : 1),
                        )
                      : null
                  }
                  lineCount={cart.length}
                  totalQuantity={totalQuantity}
                  submitting={submitting}
                  canSubmit={
                    cart.length > 0 &&
                    !submitting &&
                    !(isCashSupplierSelected && remainingBase > 0) &&
                    !paymentVessel.mismatch &&
                    (!isEditMode || Boolean(editContext?.canEdit && editHydrated))
                  }
                  onSubmit={handleSubmit}
                  onPreviewQuotation={openPurchaseQuotation}
                  note={note}
                  onNoteChange={setNote}
                  date={invoiceDate}
                  onDateChange={setInvoiceDate}
                  warehouseLabel={warehouseLabel}
                  warehouseSlot={
                    <WarehousePicker
                      options={warehouses}
                      value={warehouseId}
                      onChange={setWarehouseId}
                      lang={isRtl ? "ar" : "en"}
                      disabled={loading || (isEditMode && !editHydrated)}
                      variant="pill"
                    />
                  }
                  costsSlot={
                    activeLandedCosts.length > 0 ? (
                      <PurchaseCostSettlement
                        isRtl={isRtl}
                        costs={activeLandedCosts}
                        onChangeAll={handleAllCostsChange}
                        invoiceCurrency={docCurrency}
                        invoiceExchangeRate={isForeignDoc ? docRate : 1}
                        baseCurrency={baseCode}
                        rateDate={invoiceDate}
                        disabled={submitting}
                      />
                    ) : null
                  }
                  currencySlot={
                    <div className="space-y-2">
                      {invoiceCurrencyEnabled ? (
                        <div className="space-y-1">
                          <span className="block text-[10px] font-semibold text-muted-foreground">
                            {isRtl ? "عملة الفاتورة" : "Invoice currency"}
                          </span>
                          <CurrencySelect
                            value={docCurrency}
                            onChange={setDocumentCurrencyCode}
                            baseCurrency={baseCurrency}
                            rateDate={invoiceDate}
                            disabled={submitting || isEditMode}
                            label={isRtl ? "عملة الفاتورة" : "Invoice currency"}
                          />
                        </div>
                      ) : null}
                      <div className="space-y-1">
                        <span className="block text-[10px] font-semibold text-muted-foreground">
                          {isRtl ? "عملة الدفع" : "Payment currency"}
                        </span>
                        <CurrencySelect
                          value={paymentCurrencyCode}
                          onChange={setPaymentCurrencyCode}
                          baseCurrency={baseCurrency}
                          rateDate={invoiceDate}
                          disabled={submitting}
                          label={isRtl ? "عملة الدفع" : "Payment currency"}
                        />
                      </div>
                    </div>
                  }
                  baseEquivalentHint={
                    isForeignDoc
                      ? `${isRtl ? "≈ بالأساسي" : "≈ in base"}: ${toSystemDigits(
                          money(totalBase, baseCode),
                        )}`
                      : null
                  }
                  landedCostsTotal={totalLandedCosts}
                  landedCostsCount={landedCostsCount}
                  onOpenLandedCosts={openCostPicker}
                  isEditMode={isEditMode}
                />
              </div>
            </div>
          </div>
        </div>

        {/* شريط الإجمالي والتسجيل على الجوال — نفس نمط فاتورة المبيعات */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "إجمالي الفاتورة" : "Invoice total"}
            </span>
            <AutoFitText className="font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(displayMoney(total))}
            </AutoFitText>
            {totalLandedCosts > 0 && (
              <span className="block truncate text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                {isRtl ? "+ تكاليف" : "+ costs"} {toSystemDigits(displayMoney(totalLandedCosts))}
              </span>
            )}
          </div>
          <button
            type="button"
            data-mobile-summary-submit
            data-form-nav
            onClick={() => void handleSubmit()}
            disabled={
              cart.length === 0 ||
              submitting ||
              (isCashSupplierSelected && remainingBase > 0) ||
              paymentVessel.mismatch ||
              (isEditMode && !(editContext?.canEdit && editHydrated))
            }
            className={cn(
              "inline-flex h-11 min-w-44 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold shadow-md transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
              paymentMethod === "credit" || remaining > 0
                ? "bg-amber-600 text-white shadow-amber-600/20 focus-visible:ring-amber-400"
                : "bg-amber-500 text-white shadow-amber-500/20 focus-visible:ring-amber-400",
            )}
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            <span>
              {isEditMode
                ? isRtl
                  ? "مراجعة وحفظ التعديل"
                  : "Review & Save Edit"
                : isRtl
                  ? "تسجيل الفاتورة"
                  : "Post invoice"}
            </span>
          </button>
        </div>

        {/* Supplier Creation Dialog */}
        <SupplierFormDialog
          open={supplierDialogOpen}
          onClose={() => setSupplierDialogOpen(false)}
          onSaved={(created) => {
            if (created?.id) {
              setSuppliers((prev) => [
                {
                  id: created.id,
                  name: created.name,
                  phone: created.phone,
                  balance: 0,
                },
                ...prev,
              ]);
              setSupplierId(created.id);
            }
            void loadData();
            void refetchProducts();
          }}
        />

        {/* Warehouse Creation Dialog */}
        <WarehouseFormDialog
          open={warehouseDialogOpen}
          onClose={() => setWarehouseDialogOpen(false)}
          onSaved={(created) => {
            if (created?.id) {
              setWarehouses((prev) => [
                {
                  id: created.id,
                  name: created.name,
                  name_ar: created.name_ar,
                },
                ...prev,
              ]);
              setWarehouseId(created.id);
            }
            void loadData();
            void refetchProducts();
          }}
        />

        {/* Operation Success Modal */}
        <OperationSuccessModal
          open={successModalOpen}
          onClose={() => {
            setSuccessModalOpen(false);
            if (isEditMode) {
              void navigate({ to: "/purchases" });
            }
          }}
          title={
            isEditMode
              ? isRtl
                ? "تم حفظ تعديل فاتورة المشتريات بنجاح"
                : "Purchase Invoice Edit Saved"
              : isRtl
                ? "تم تسجيل فاتورة المشتريات بنجاح"
                : "Purchase Invoice Recorded"
          }
          amount={lastInvoice?.total}
          currency={lastInvoice?.currencyCode}
          referenceNumber={lastInvoice?.number}
          customer={
            lastInvoice?.supplier ??
            (selectedSupplier
              ? {
                  id: selectedSupplier.id,
                  name: selectedSupplier.name,
                  phone: selectedSupplier.phone || null,
                  balance: selectedSupplier.balance || 0,
                }
              : undefined)
          }
          invoice={
            lastInvoice
              ? {
                  id: lastInvoice.id,
                  invoiceNumber: lastInvoice.number,
                  date: lastInvoice.date,
                  subtotal: lastInvoice.total,
                  total: lastInvoice.total,
                  paid: lastInvoice.paid,
                  remaining: lastInvoice.remaining,
                  currencyCode: lastInvoice.currencyCode,
                  exchangeRate: lastInvoice.exchangeRate,
                  baseCurrencyCode: lastInvoice.baseCurrencyCode,
                }
              : null
          }
          payment={lastInvoice?.payment ?? null}
          eventType="purchase_invoice_share"
          onPrint={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
        />

        <PaymentSplitCatalogDialog
          open={splitEditorOpen}
          onOpenChange={(open) => {
            setSplitEditorOpen(open);
            if (open) {
              splitConfirmedRef.current = false;
            } else {
              // إغلاق دون تأكيد ودون توزيع سابق يعيد الطريقة إلى النقد.
              if (!splitConfirmedRef.current && paymentSplits.length === 0) {
                setPaymentMethod("cash");
                setSettlement({ method: "cash" });
                setPaid(totalInPay > 0 ? String(totalInPay) : "");
              }
              splitConfirmedRef.current = false;
            }
          }}
          total={totalBase}
          context="purchases"
          initialLines={splitInitialLines}
          allowDeferred={!isCashSupplierSelected}
          disabled={submitting}
          accountOptions={{
            cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
            banks: companyBanks.map((account) => ({ id: account.id, label: account.name_ar })),
            wallets: companyWallets.map((account) => ({ id: account.id, label: account.name_ar })),
          }}
          defaultCashboxId={defaultCashbox?.id}
          defaultBankAccountId={defaultBank?.id}
          defaultWalletAccountId={defaultWallet?.id}
          onConfirm={(tenders) => {
            splitConfirmedRef.current = true;
            setPaymentSplits(tenders);
            setPaymentMethod("split");
            setSettlement({ method: "split", paymentMethodId: "split" });
            setPaid(String(splitCashTenderTotal(tenders)));
          }}
        />

        {editContext && beforeSnapshotSummary && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContext.invoice.invoice_number}
            currentRevision={editContext.invoice.revision_count}
            type="purchase"
            before={beforeSnapshotSummary}
            after={afterSnapshotSummary}
            editReason={editReason}
            onEditReasonChange={setEditReason}
            submitting={submitting}
            onConfirm={() => void confirmEditSubmit()}
          />
        )}

        {editInvoiceId && editContext && (
          <InvoiceRevisionsDrawer
            open={revisionsOpen}
            onOpenChange={setRevisionsOpen}
            type="purchase"
            invoiceId={editInvoiceId}
            invoiceNumber={editContext.invoice.invoice_number}
            initialRevisions={editContext.revisions}
          />
        )}

        {/* Luxury Print Preview Modal */}
        {lastInvoice && (
          <LuxuryPrintPreviewModal
            open={luxuryPreviewOpen}
            onClose={() => setLuxuryPreviewOpen(false)}
            doc={lastInvoice.doc}
            documentType="purchase_invoice"
            title={isRtl ? "معاينة وطباعة فاتورة المشتريات" : "Purchase Invoice Preview"}
            customerPhone={selectedSupplier?.phone || undefined}
            customerName={selectedSupplier?.name || undefined}
          />
        )}
        {quoteRequest && (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setQuoteRequest(null);
            }}
            request={quoteRequest}
            title={isRtl ? "معاينة عرض أسعار الشراء" : "Purchase price preview"}
            rtl={isRtl}
          />
        )}
      </div>
    </div>
  );
}
