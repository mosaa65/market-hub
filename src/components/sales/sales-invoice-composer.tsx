/**
 * Market-Hub ERP — Sales invoice, two selling modes on one screen.
 *
 * WHY THIS SCREEN EXISTS SEPARATELY FROM THE POS
 * ----------------------------------------------
 * The POS is a cashier till: it is built around a barcode scanner, a product
 * grid, keyboard shortcuts and a thermal receipt, and every one of those
 * assumptions is about a KNOWN product moving off a shelf. A milling counter is
 * a different act — the customer arrives with grain and negotiates a fee — and
 * trying to serve it from the till means either creating a throwaway "service
 * product" for every ticket (which pollutes the catalogue and destroys margin
 * reporting) or asking the operator to pretend a negotiation is a scan.
 *
 * So the two modes here are deliberately not two skins on one form:
 *
 *   POS mode     sells a known product; the operator supplies only a quantity,
 *                and price, tax and stock effect come from the catalogue.
 *   Ticket mode  sells a negotiated service; the operator supplies the terms —
 *                grain, grade, sacks, fee basis, extraction — and the line is
 *                posted with no product id, which the engine already records as
 *                AD_HOC_SERVICE with stock effect NONE.
 *
 * WHAT A TICKET IS NOT
 * --------------------
 * A ticket here is a SERVICE SALE: the mill earns a grinding fee and transfers
 * no ownership of any stock. A customer who deposits grain and later collects
 * flour is custody, not a sale, and is handled by the milling desk with its own
 * documents. Posting custody through a sale would push customer grain into the
 * mill's revenue — the one outcome the custody design exists to prevent.
 */
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { formatExchangeLabel } from "@/components/commerce/invoice-settlement-card";
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { isDocumentFinderSlash } from "@/lib/keyboard/document-shortcuts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import {
  documentPartyName,
  normalizeWalkInName,
  walkInNamesQueryKey,
} from "@/lib/parties/walk-in-names";
import { DueReminderControl } from "@/components/payment-reminders/due-reminder-control";
import { persistDueReminderAfterSave } from "@/lib/payment-reminders/persist";
import type { DueReminderDraft } from "@/lib/payment-reminders/schedule";
import {
  ShoppingBag,
  Wrench,
  Plus,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Search,
  Receipt,
  FileText,
  ArrowUpDown,
  Warehouse as WarehouseIcon,
  User,
  SlidersHorizontal,
  History,
  Pencil,
  ShieldAlert,
  ArrowRight,
  ArrowLeft,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  availableInUnit,
  defaultQuantityForUnit,
  fitsAvailableStock,
  lineBaseQuantity,
  safeFactor,
} from "@/lib/units/unit-switch";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { useModules } from "@/lib/modules";
import { money } from "@/lib/format";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
import { printInvoice, type InvoiceTemplate } from "@/lib/invoice-print";
import type { InvoiceDoc } from "@/lib/pdf";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { legsFromPrintPayments } from "@/components/communication/operation-success-payment";
import { OperationSuccessModal } from "@/components/communication";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { UniversalPrintPreview } from "@/components/universal-print-preview";
import type { PrintRequest } from "@/lib/printing";
import {
  createSalesInvoice,
  lineTotal,
  type InvoiceLine,
  type PaymentMethod,
  type SellableProduct,
  type ServiceLineInput,
} from "@/lib/sales-invoice";
import { MILLING_BAG_SIZES } from "@/components/milling/milling-terms-fields";
import { usePaymentPanel } from "@/components/payments/payment-panel";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { productCatalogKeys, useSellableProducts } from "@/hooks/use-product-catalog";
import { InvoiceLinesGrid, type UnitOption } from "@/components/sales/invoice-lines-grid";
import { useCanViewProfit } from "@/hooks/use-can-view-profit";
import { computeProfit } from "@/lib/pricing/profit";
import { InvoiceSummaryPanel } from "@/components/sales/invoice-summary-panel";
import { SectionSideNav } from "@/components/navigation/section-side-nav";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import {
  hasTrackedStock,
  isServiceProduct,
  lineUnitCost,
  newLineKey,
  type PosCartLine,
} from "@/components/sales/invoice-pos-types";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
import { CurrencySelect } from "@/components/currency/currency-select";
import { useAuth } from "@/lib/auth";
import { useNegativeSalesSetting } from "@/hooks/use-negative-sales-setting";
import { useInvoiceCurrencySetting } from "@/hooks/use-invoice-currency-setting";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { PaymentSplitCatalogDialog } from "@/components/ui/payment-method/payment-split-catalog-dialog";
import {
  CUSTOMER_CREDIT_SPLIT_METHOD,
  type SplitPaymentEditorLine,
} from "@/components/payments/split-payment-editor";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { PosBatchSelectorModal } from "@/components/batches/pos-batch-selector-modal";
import { useBatchSettings } from "@/hooks/use-batch-settings";
import {
  getPaymentMethodDefinition,
  paymentMethodLabel,
  toLegacyPaymentValue,
} from "@/lib/payments/payment-methods";
import {
  getSaleEditContext,
  executeUpdateSale,
  type SaleEditContext,
} from "@/lib/api/sales-bridge";
import {
  InvoiceEditConfirmDialog,
  type EditSnapshotSummary,
} from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { QUERY_KEYS, salesKeys } from "@/lib/query-keys";
import { Button } from "@/components/ui/button";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
interface Warehouse {
  id: string;
  name: string;
  name_ar: string | null;
}

interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number;
  credit_limit?: number;
  /** P1-6: the seeded cash customer, which must never carry debt. */
  is_system?: boolean | null;
}

const round2Money = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

/**
 * The options a mill product can be sold in.
 *
 * A mill sells the same flour in a 10 kg bag and a 50 kg sack, and grinds to
 * different grades. The alternative to modelling that is creating a separate
 * product for every combination — "دقيق نمرة 1 شوال 50 كجم", "دقيق نمرة 1 كيس
 * 25 كجم" — which is exactly the catalogue pollution that makes margin reports
 * useless, and it means a new product for every future sack size.
 *
 * So the product stays one row and the SPECIFICATION travels with the sale
 * line. It is descriptive: it says what was sold, is printed on the invoice, and
 * does not fork stock or pricing into a phantom product.
 */
export interface ProductSpec {
  grainOrGrade: string;
  millingType: string;
  bagType: string;
  bagSizeKg: string;
}

/** أنماط الطحن التي قد يحملها بند بيع (وصفية فقط، لا تفصل مخزونًا). */
const MILLING_TYPES = [
  { value: "FLOUR_GRADE_1", ar: "دقيق نمرة 1 (فاخر)", en: "Flour grade 1" },
  { value: "FLOUR_GRADE_2", ar: "دقيق نمرة 2 (بر)", en: "Flour grade 2" },
  { value: "SEMOLINA", ar: "سمولينا", en: "Semolina" },
  { value: "BRAN", ar: "نخالة (ردة)", en: "Bran" },
] as const;

const SPEC_MILLING_TYPES = [
  { value: "", ar: "بدون طحن (صنف جاهز)", en: "No milling (ready item)" },
  ...MILLING_TYPES.map((m) => ({ value: m.value, ar: m.ar, en: m.en })),
];

const SPEC_BAG_TYPES = [
  { value: "شوال", ar: "شوال", en: "Sack" },
  { value: "كيس", ar: "كيس", en: "Bag" },
  { value: "صندوق", ar: "صندوق", en: "Box" },
  { value: "بالك", ar: "بالك (جرّة)", en: "Bulk" },
];

/** Renders a chosen specification as one readable line for the invoice. */
function specLabel(spec: ProductSpec, isRtl: boolean): string {
  const milling = SPEC_MILLING_TYPES.find((m) => m.value === spec.millingType);
  return [
    spec.grainOrGrade.trim(),
    milling && milling.value ? (isRtl ? milling.ar : milling.en) : "",
    `${spec.bagType} ${spec.bagSizeKg} ${isRtl ? "كجم" : "kg"}`,
  ]
    .filter(Boolean)
    .join(" • ");
}

export interface SalesInvoiceComposerProps {
  editInvoiceId?: string;
  /** عميل يُحدَّد مسبقاً عند القدوم من بطاقة العميل أو ملفه. */
  initialCustomerId?: string;
  /** صنف يُضاف تلقائيًا كبند أول عند القدوم من تفاصيل الصنف. */
  initialProductId?: string;
}

export function SalesInvoiceComposer({
  editInvoiceId,
  initialCustomerId,
  initialProductId,
}: SalesInvoiceComposerProps = {}) {
  const { lang, t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  const { isModuleEnabled } = useModules();
  const isRtl = lang === "ar";
  const isEditMode = Boolean(editInvoiceId);
  const canViewCost =
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant");
  const hasMultiWarehouse = isModuleEnabled("multi_warehouse");
  const { data: allowNegativeSales = false } = useNegativeSalesSetting();
  const { settings: batchSettings } = useBatchSettings();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [editContext, setEditContext] = useState<SaleEditContext | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  const [editHydrated, setEditHydrated] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const skipNextAutoPaidRef = useRef(false);
  /**
   * The seeded system cash customer (عميل نقدي, `customers.is_system`) — the one
   * party a walk-in sale is actually booked to.
   *
   * This screen used to leave the invoice with `customer_id = null` until the
   * operator picked someone, and the register then printed a made-up "عميل نقدي"
   * for it. That made a second, phantom cash customer that only existed in the
   * UI: the sale was invisible on the real cash account's statement, and any
   * remaining amount was refused because there was no customer to carry it.
   * The screen now uses the system row itself, selected by default, exactly as
   * the POS does.
   */
  const [cashCustomerId, setCashCustomerId] = useState("");
  const [customerId, setCustomerId] = useState(initialCustomerId ?? "");
  /** اسم عابر مكتوب على فاتورة العميل النقدي (بدون حساب). */
  const [walkInName, setWalkInName] = useState("");

  //
  // Holds a CATALOGUE id (e.g. 'kuraimi_bank'), because that is what the picker
  // produces. It is converted to the stored ENUM value with toLegacyPaymentValue
  // at the point of submission, so the RPC contract never changes.
  const [paymentMethod, setPaymentMethod] = useState<string>("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [paid, setPaid] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentSplits, setPaymentSplits] = useState<
    {
      method: string;
      amount: number;
      payment_method_id: string;
      reference?: string;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      baseAmount?: number | null;
      originalAmount?: number | null;
    }[]
  >([]);
  const splitNavScopeRef = useRef<HTMLDivElement | null>(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const splitWasConfirmedRef = useRef(false);
  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();
  const { methods: salePaymentMethods } = usePaymentMethodsForContext("sales", {
    includeCredit: true,
  });
  const splitMethodOptions = useMemo(() => {
    const options = salePaymentMethods
      .filter((method) => method.legacyValue !== "split")
      .map((method) => ({
        id: method.id,
        nameAr: method.nameAr,
        nameEn: method.nameEn,
        legacyValue: method.legacyValue as string,
        requiresReference: method.requiresReference,
        ledgerKind: method.ledgerKind,
      }));
    const customer = customers.find((candidate) => candidate.id === customerId);
    if (customer && !customer.is_system && Number(customer.balance ?? 0) < 0) {
      options.push({
        id: CUSTOMER_CREDIT_SPLIT_METHOD,
        nameAr: "من حساب العميل",
        nameEn: "From customer account",
        legacyValue: CUSTOMER_CREDIT_SPLIT_METHOD,
        requiresReference: false,
        ledgerKind: "CREDIT",
      });
    }
    return options;
  }, [salePaymentMethods, customers, customerId]);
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

  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");
  /** تاريخ المستند — الافتراضي اليوم، ويمكن تعديله للفاتورة المؤجلة. */
  const [invoiceDate, setInvoiceDate] = useState(todayKey);
  /**
   * عملة الفاتورة (المرحلة 7/10): فارغة = العملة الأساسية للمنشأة.
   * إن اختيرت عملة أجنبية تُدخل الأسعار بعملتها، والخادم يحوّلها للأساسي
   * بسعر الصرف الفعّال في تاريخ الفاتورة (المبالغ المرسلة للسداد/الخصم تُحوّل هنا).
   */
  const [currencyCode, setCurrencyCode] = useState<string>("");
  /**
   * عملة الفاتورة (مستند) — لا تظهر ولا تُستخدم إلا عند تفعيل المفتاح الاختياري
   * في إعدادات العملات (company_settings.invoice_currency_enabled). عند تعطيله تبقى
   * عملة المستند الأساسية كما هو السلوك الافتراضي.
   */
  const [newDocCurrency, setNewDocCurrency] = useState<string>("");
  const invoiceCurrencySetting = useInvoiceCurrencySetting();
  const invoiceCurrencyEnabled = invoiceCurrencySetting.data === true;

  // Document lines
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const initialProductAppliedRef = useRef(false);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState(0);
  const [pendingBatch, setPendingBatch] = useState<{
    product: SellableProduct;
    uomId?: string;
  } | null>(null);
  const finderRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { currencySymbol, currencyCode: baseCurrency } = useCompanyCurrency();
  const baseCode = (baseCurrency || FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  /**
   * عملة المستند (أسعار البنود والخصم): الأساسية دائمًا للفاتورة الجديدة — أسعار الأصناف
   * مخزنة بالأساسية، فلا يجوز أن يعيد اختيار عملة الدفع تفسيرها بعملة أخرى. عند تعديل
   * فاتورة قديمة أُصدرت بعملة أجنبية تبقى عملتها وسعرها مجمّدين من رأس الفاتورة.
   */
  const [editDocCurrency, setEditDocCurrency] = useState<{ code: string; rate: number } | null>(
    null,
  );
  const docCurrency = (
    editDocCurrency?.code || (invoiceCurrencyEnabled && newDocCurrency ? newDocCurrency : baseCode)
  )
    .trim()
    .toUpperCase();
  const isForeignDoc = docCurrency !== baseCode;
  const docFx = useEffectiveRate(
    docCurrency,
    baseCode,
    invoiceDate,
    invoiceCurrencyEnabled && isForeignDoc,
  );
  const docRate = editDocCurrency?.rate ?? (isForeignDoc ? docFx.rate : 1);
  /** عملة الدفع (المبلغ المدفوع والصندوق) — مستقلة عن عملة المستند. */
  const effectiveCurrency = (currencyCode || docCurrency).trim().toUpperCase();
  const isForeignCurrency = effectiveCurrency !== baseCode;
  const fx = useEffectiveRate(
    effectiveCurrency,
    baseCode,
    invoiceDate,
    isForeignCurrency && effectiveCurrency !== docCurrency,
  );
  /** سعر عملة الدفع بالأساسية (1 وحدة دفع = fxRate أساسي). */
  const fxRate = !isForeignCurrency ? 1 : effectiveCurrency === docCurrency ? docRate : fx.rate;
  const payRateReady = !isForeignCurrency || effectiveCurrency === docCurrency || fx.rateReady;
  /** وحدة الدفع الواحدة بعملة المستند. */
  const payToDocFactor = docRate > 0 ? fxRate / docRate : 1;
  const displayMoney = (amount: number) => money(amount, docCurrency);
  /** الخادم يعيد مبالغ الرأس بالأساسية؛ المستند المطبوع بعملة الفاتورة. */
  const baseToDoc = (baseAmount: number) =>
    isForeignDoc && docRate > 0 ? Math.round((baseAmount / docRate) * 100) / 100 : baseAmount;

  /** آخر نسخة من `submit`، حتى يصل إليها اختصار Ctrl+Enter دون إعادة تسجيل. */
  const submitRef = useRef<(() => Promise<void> | Promise<unknown>) | null>(null);

  const [lastInvoice, setLastInvoice] = useState<{
    id: string;
    number: string;
    total: number;
    paid: number;
    paymentMethod: string;
    doc: InvoiceDoc;
    /**
     * The customer as the server left them AFTER this operation. The WhatsApp /
     * SMS message reads its balance from here — the row loaded with the screen
     * still holds the balance from before the save (or before the edit).
     */
    customer?: { id: string; name: string; phone?: string | null; balance: number } | null;
  } | null>(null);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [luxuryPreviewOpen, setLuxuryPreviewOpen] = useState(false);
  const [quotationRequest, setQuotationRequest] = useState<PrintRequest | null>(null);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);

  /* ------------------------------------------------------------ loading */

  async function load(options?: { silent?: boolean }) {
    const silent = options?.silent === true;
    if (!silent) setLoading(true);
    try {
      const [wsRes, csRes] = await Promise.allSettled([
        supabase.from("warehouses").select("id,name,name_ar").eq("is_active", true).order("name"),
        supabase
          .from("customers")
          .select("id,name,phone,balance,credit_limit,is_system")
          .eq("is_active", true)
          .order("name"),
      ]);

      const ws = (wsRes.status === "fulfilled" ? wsRes.value.data : null) ?? [];
      const cs = ((csRes.status === "fulfilled" ? csRes.value.data : null) ?? []) as Customer[];
      setWarehouses(ws as Warehouse[]);
      setCustomers(cs);
      const cash = cs.find((customer) => customer.is_system);
      if (cash) {
        setCashCustomerId(cash.id);
        // Default the party to the system cash customer without ever
        // overriding a customer the operator already chose.
        setCustomerId((current) => current || cash.id);
      }
      setWarehouseId((current) =>
        ws.some((w: any) => w.id === current) ? current : ((ws[0] as any)?.id ?? ""),
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }

  /**
   * Re-reads the customer's balance after a save so the success message
   * (WhatsApp / SMS) and the customer list show the balance the server just
   * posted, not the one loaded with the screen. Also patches the cached row.
   */
  async function refreshCustomerAfterSave(
    id: string | null | undefined,
    { forMessage = true }: { forMessage?: boolean } = {},
  ) {
    if (!id) return;
    const { data, error } = await supabase
      .from("customers")
      .select("id,name,phone,balance,credit_limit,is_system")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return;
    const fresh = data as Customer;
    setCustomers((rows) => rows.map((row) => (row.id === fresh.id ? { ...row, ...fresh } : row)));
    if (!forMessage) return;
    setLastInvoice((current) =>
      current && current.customer?.id === fresh.id
        ? {
            ...current,
            customer: {
              id: fresh.id,
              name: fresh.name,
              phone: fresh.phone,
              balance: Number(fresh.balance ?? 0),
            },
          }
        : current,
    );
  }

  useEffect(() => {
    void load();
  }, []);

  // تحديث لحظي لقوائم الفورم: عميل جديد أو رصيده/حد ائتمانه تغيّر من جهاز
  // آخر، أو مستودع جديد — دون مسح اختيار المستخدم أو بنود الفاتورة.
  useRealtimeRefresh("sales-form", ["customers", "customer_ledger", "warehouses"], () => {
    void load({ silent: true });
  });

  /**
   * الأصناف من كاش الكتالوج المشترك مع تحديث لحظي (Realtime): أي بيع من نقطة
   * بيع أخرى أو تعديل سعر/وحدة يظهر هنا دون إعادة فتح الشاشة.
   */
  const {
    products,
    productsWarehouseId,
    isLoading: productsLoading,
    error: productsError,
  } = useSellableProducts(warehouseId, isRtl ? "ar" : "en", canViewCost);

  useEffect(() => {
    if (!productsError) return;
    toast.error(
      productsError.message || (isRtl ? "تعذّر تحميل الأصناف" : "Failed to load products"),
    );
  }, [productsError, isRtl]);

  // تحميل سياق تعديل الفاتورة عند فتح المسار بمعرف الفاتورة editId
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

    getSaleEditContext(editInvoiceId)
      .then((ctx) => {
        if (cancelled) return;
        if (ctx.linkedMillingDocument?.id) {
          toast.info(
            isRtl
              ? "يتم التوجيه إلى شاشة الاستلام والأجور لتعديل فاتورة المطحنة"
              : "Redirecting to Milling Intake & Fees editor",
          );
          void navigate({
            to: "/milling/intake",
            search: { editId: ctx.linkedMillingDocument.id } as any,
            replace: true,
          });
          return;
        }
        setEditContext(ctx);
        if (ctx.invoice.warehouse_id) {
          setWarehouseId(ctx.invoice.warehouse_id);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setEditLoadError(
            err?.message ||
              (isRtl
                ? "تعذر تحميل بيانات الفاتورة للتعديل"
                : "Failed to load invoice edit context"),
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

  // تعبئة بيانات الفاتورة وبنودها بعد جاهزية المستودع والأصناف
  useEffect(() => {
    if (!editInvoiceId || !editContext || editHydrated || loading) return;
    if (productsWarehouseId !== editContext.invoice.warehouse_id) return;

    const inv = editContext.invoice;
    skipNextAutoPaidRef.current = true;
    prevSalesTotalRef.current = Number(inv.total || 0);

    setCustomerId(inv.customer_id || cashCustomerId || "");
    setWalkInName(inv.walk_in_name ?? "");
    const rawDate = inv.sale_date || inv.created_at || todayKey();
    setInvoiceDate(String(rawDate).slice(0, 10));

    // عملة الفاتورة الأصلية (إن كانت أجنبية نُعيدّها في المحرر ونحوّل المبالغ
    // المخزنة بالأساسي إلى عملتها عند الملء ليطابق العرض ما أدخله المستخدم).
    const invCurrency = ((inv as any).currency_code || "").trim().toUpperCase();
    const invRate = Number((inv as any).exchange_rate) > 0 ? Number((inv as any).exchange_rate) : 1;
    const invIsForeign = Boolean(invCurrency) && invCurrency !== baseCurrency.toUpperCase();
    setCurrencyCode(invIsForeign ? invCurrency : "");
    setEditDocCurrency(invIsForeign ? { code: invCurrency, rate: invRate } : null);
    const toInv = (baseAmount: number) =>
      invIsForeign ? Math.round((baseAmount / invRate) * 100) / 100 : baseAmount;

    const invDiscount = Number(inv.discount || 0);
    setDiscount(invDiscount > 0 ? String(toInv(invDiscount)) : "");

    const cleanedNote = (inv.note || "").replace(/\s*—?\s*\[تسوية تلقائية[^\]]+\]/g, "").trim();
    setNote(cleanedNote);

    const uiMethod =
      inv.payment_method === "split" && editContext.paymentSplits.length > 0
        ? "split"
        : inv.payment_method_id || inv.payment_method || "cash";

    if (uiMethod === "split") {
      setPaymentMethod("split");
      setPaymentSplits(
        editContext.paymentSplits.map((s) => ({
          method: s.method,
          amount: Number(s.amount || 0),
          payment_method_id: s.payment_method_id || s.method,
          reference: s.reference_no || undefined,
          cashboxId: s.cashbox_id || null,
          bankAccountId: s.bank_account_id || null,
          // عملة القسط وسعره ومبلغه الأصلي (إن كانت مخزنة).
          currencyCode: s.currency_code ?? null,
          exchangeRate: s.exchange_rate != null ? Number(s.exchange_rate) : null,
          originalAmount: s.original_amount != null ? Number(s.original_amount) : null,
        })),
      );
      splitWasConfirmedRef.current = false;
      setSplitEditorOpen(true);
      setSettlement({ method: "split", paymentMethodId: "split" });
      setPaymentReference("");
    } else {
      setPaymentSplits([]);
      setPaymentMethod(uiMethod);
      setSettlement({
        method: inv.payment_method || uiMethod,
        paymentMethodId: inv.payment_method_id || uiMethod,
        cashboxId: inv.cashbox_id || undefined,
        bankAccountId: inv.bank_account_id || undefined,
        reference: inv.payment_reference || undefined,
      });
      setPaymentReference(inv.payment_reference || "");
    }

    const cashPaidOnInv = Math.max(0, Number(inv.paid || 0) - Number(inv.advance_applied || 0));
    const isCreditMethod =
      inv.payment_method === "credit" || getPaymentMethodDefinition(uiMethod)?.isCreditTerm;
    if (isCreditMethod && cashPaidOnInv <= 0) {
      setPaid("0");
    } else {
      setPaid(String(toInv(cashPaidOnInv)));
    }

    const hydratedLines: PosCartLine[] = editContext.items.map((item) => {
      const matched = item.product_id ? products.find((p) => p.id === item.product_id) : undefined;
      const enteredQty =
        item.entered_quantity != null ? Number(item.entered_quantity) : Number(item.quantity || 0);
      const enteredPrice =
        item.entered_unit_price != null
          ? Number(item.entered_unit_price)
          : toInv(Number(item.unit_price || 0));

      if (matched) {
        const uom =
          matched.sale_uoms?.find((u) => u.unit_id === (item.uom_id || matched.unit_id)) ??
          matched.sale_uoms?.find((u) => u.unit_id === matched.unit_id);
        const derivedFactor =
          uom?.factor_to_base ??
          (enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1);
        return {
          key: newLineKey(),
          product: matched,
          quantity: String(enteredQty),
          unitPrice: String(enteredPrice),
          uomId: item.uom_id ?? matched.unit_id,
          uomFactor: derivedFactor,
          uomLabel: uom?.label ?? item.uom_label ?? matched.base_unit_label,
          quantityStep: uom?.quantity_increment ?? 0.001,
          batchId: item.batch_id ?? null,
          batchNumber: item.batch_number ?? null,
        };
      }

      const fallbackName =
        item.description ||
        (isRtl
          ? item.product_name_ar || item.product_name
          : item.product_name || item.product_name_ar) ||
        (isRtl ? "خدمة" : "Service");

      const fallbackProduct: SellableProduct = {
        id: item.product_id || "",
        sku: item.sku || null,
        barcode: null,
        name: fallbackName,
        sale_price: enteredPrice,
        tax_rate: Number(item.tax_rate || 0),
        unit_id: item.uom_id || null,
        item_class: item.product_id ? null : "SERVICE",
        item_nature: item.product_id ? null : "SERVICE",
        inventory_policy: item.stock_effect === "NONE" ? "UNTRACKED" : "TRACKED",
        is_service:
          item.line_type === "AD_HOC_SERVICE" || item.stock_effect === "NONE" || !item.product_id,
        tracking: "NONE",
        batch_dispatch_strategy: null,
        on_hand: 0,
        base_unit_label: item.uom_label || null,
        sale_uoms: [],
        default_sales_uom_id: item.uom_id || null,
        default_sales_factor: 1,
        default_unit_label: item.uom_label || null,
      };

      return {
        key: newLineKey(),
        product: fallbackProduct,
        quantity: String(enteredQty),
        unitPrice: String(enteredPrice),
        uomId: item.uom_id ?? null,
        uomFactor:
          enteredQty > 0 && Number(item.quantity) > 0 ? Number(item.quantity) / enteredQty : 1,
        uomLabel: item.uom_label || null,
        quantityStep: 0.001,
        batchId: item.batch_id ?? null,
        batchNumber: item.batch_number ?? null,
      };
    });

    setCart(hydratedLines);
    setEditHydrated(true);
  }, [
    editInvoiceId,
    editContext,
    editHydrated,
    loading,
    productsWarehouseId,
    products,
    cashCustomerId,
    isRtl,
    baseCurrency,
  ]);

  // المخزون المحجوز لصالح النسخة الأصلية من الفاتورة عند تعديلها في نفس المستودع
  const originalBaseQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    if (!editContext || warehouseId !== editContext.invoice.warehouse_id) return map;
    for (const item of editContext.items) {
      if (item.product_id && item.stock_effect !== "NONE") {
        map.set(item.product_id, (map.get(item.product_id) ?? 0) + Number(item.quantity || 0));
      }
    }
    return map;
  }, [editContext, warehouseId]);

  const effectiveProducts = useMemo(() => {
    if (!isEditMode || originalBaseQtyByProduct.size === 0) return products;
    return products.map((product) => {
      const extra = originalBaseQtyByProduct.get(product.id) ?? 0;
      return extra > 0 ? { ...product, on_hand: product.on_hand + extra } : product;
    });
  }, [isEditMode, originalBaseQtyByProduct, products]);

  /**
   * المتاح بالوحدة الأساسية لصنف. يُقرأ الرصيد الخام من قائمة الأصناف المحمّلة
   * (لا من نسخة السطر) ثم يُضاف ما تحجزه النسخة الأصلية من الفاتورة عند التعديل
   * مرة واحدة فقط — قائمة البحث `effectiveProducts` تحمل الإضافة مسبقًا، فقراءة
   * `product.on_hand` من صنف أُضيف منها كانت تضاعف الإضافة.
   */
  const rawOnHandById = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of products) map.set(product.id, Number(product.on_hand) || 0);
    return map;
  }, [products]);

  const availableOnHand = useCallback(
    (product: SellableProduct) =>
      (rawOnHandById.get(product.id) ?? (Number(product.on_hand) || 0)) +
      (originalBaseQtyByProduct.get(product.id) ?? 0),
    [originalBaseQtyByProduct, rawOnHandById],
  );

  const availableQuantityForLine = useCallback(
    (line: PosCartLine, index: number) => {
      if (!hasTrackedStock(line.product)) return null;
      const reservedByOtherLines = cart.reduce(
        (sum, other, otherIndex) =>
          otherIndex === index || other.product.id !== line.product.id
            ? sum
            : sum + lineBaseQuantity(other.quantity, other.uomFactor),
        0,
      );
      return availableInUnit({
        available: availableOnHand(line.product),
        reservedByOtherLines,
        factor: line.uomFactor,
      });
    },
    [availableOnHand, cart],
  );

  /* --------------------------------------------------------------- POS */

  /**
   * Picking an item appends a document line — it never bumps a quantity.
   *
   * A formal invoice is a list of what was delivered; a repeat item is a repeat
   * line the operator can price or describe separately. Silently merging would
   * hide a line from the printed document and make the two entries impossible
   * to tell apart. The same product sold twice stays two lines.
   */
  const addProduct = useCallback(
    (
      product: SellableProduct,
      requestedUomId?: string,
      selectedBatch?: { id: string; batch_number: string; expiry_date: string | null } | null,
      batchChoiceConfirmed = false,
    ) => {
      const selectedUom =
        product.sale_uoms?.find((uom) => uom.unit_id === requestedUomId) ??
        product.sale_uoms?.find((uom) => uom.unit_id === product.default_sales_uom_id) ??
        product.sale_uoms?.find((uom) => uom.is_default_sale);
      const selectedFactor = selectedUom?.factor_to_base ?? 1;
      const manualBatchRequired =
        product.tracking === "BATCH" &&
        (product.batch_dispatch_strategy === "MANUAL" ||
          batchSettings.dispatch_strategy === "MANUAL" ||
          batchSettings.enforce_batch_selection_on_pos);
      if (manualBatchRequired && !batchChoiceConfirmed) {
        if (!warehouseId) {
          toast.error(isRtl ? "اختر المستودع قبل اختيار دفعة الصرف" : "Select a warehouse first");
          return;
        }
        setPendingBatch({ product, uomId: requestedUomId });
        return;
      }
      if (hasTrackedStock(product) && !allowNegativeSales) {
        const reservedBase = cart
          .filter((line) => line.product.id === product.id)
          .reduce((sum, line) => sum + lineBaseQuantity(line.quantity, line.uomFactor), 0);
        if (
          !fitsAvailableStock({
            available: availableOnHand(product),
            reservedByOtherLines: reservedBase,
            quantity: 1,
            factor: selectedFactor,
          })
        ) {
          toast.error(
            isRtl
              ? `المخزون المتاح لا يكفي لإضافة ${product.name}`
              : `Not enough stock to add ${product.name}`,
          );
          return;
        }
      }
      const lineKey = newLineKey();
      setFocusLineKey(lineKey);
      setFocusLineRequest((request) => request + 1);
      setCart((current) => [
        ...current,
        {
          key: lineKey,
          product,
          quantity: "1",
          unitPrice: String(selectedUom?.sale_price ?? product.sale_price ?? 0),
          uomId: selectedUom?.unit_id ?? product.unit_id,
          uomFactor: selectedFactor,
          uomLabel: selectedUom?.label ?? product.base_unit_label,
          quantityStep: selectedUom?.quantity_increment ?? 0.001,
          batchId: selectedBatch?.id ?? null,
          batchNumber: selectedBatch?.batch_number ?? null,
        },
      ]);
    },
    [allowNegativeSales, availableOnHand, batchSettings, cart, isRtl, warehouseId],
  );

  // صنف قادم من تفاصيل المخزون/المنتجات: أضفه بعد جاهزية المستودع ورصيده.
  useEffect(() => {
    if (!initialProductId || isEditMode || initialProductAppliedRef.current) return;
    if (loading || productsLoading) return;
    if (warehouseId && productsWarehouseId !== warehouseId) return;

    initialProductAppliedRef.current = true;
    const product = products.find((candidate) => candidate.id === initialProductId);
    if (!product) {
      toast.error(
        isRtl
          ? "الصنف غير متاح للبيع أو تعذّر تحميله"
          : "This item is not available for sale or could not be loaded",
      );
      return;
    }
    addProduct(product);
  }, [
    addProduct,
    initialProductId,
    isEditMode,
    isRtl,
    loading,
    products,
    productsLoading,
    productsWarehouseId,
    warehouseId,
  ]);

  /**
   * تبديل وحدة السطر: الكمية تعود إلى 1 من الوحدة الجديدة ويتغيّر السعر إلى سعرها.
   * الأثر المخزني = الكمية × معامل الوحدة، ويُتحقق منه بمعامل الوحدة الجديدة لا القديمة
   * (التحقق عبر updateLine كان يستخدم المعامل القديم فيُظهر «نفدت الكمية» خطأً).
   */
  function changeLineUom(index: number, unitId: string | null) {
    const line = cart[index];
    if (!line) return;
    const options = line.product.sale_uoms ?? [];
    const baseUnitId = line.product.unit_id || "";
    const isBase = !unitId || unitId === baseUnitId;
    const unit = isBase
      ? (options.find((option) => (option.unit_id || "") === baseUnitId) ??
        options.find((option) => Number(option.factor_to_base) === 1))
      : options.find((option) => option.unit_id === unitId);
    if (!unit && !isBase) return;
    if ((line.uomId || "") === (isBase ? baseUnitId : unit!.unit_id)) return;

    const newFactor = isBase ? 1 : safeFactor(unit!.factor_to_base);
    const nextQty = defaultQuantityForUnit(unit?.quantity_increment);
    const label = unit?.label ?? line.product.base_unit_label;

    if (hasTrackedStock(line.product) && !allowNegativeSales) {
      const reservedByOtherLines = cart.reduce(
        (sum, other, otherIndex) =>
          otherIndex === index || other.product.id !== line.product.id
            ? sum
            : sum + lineBaseQuantity(other.quantity, other.uomFactor),
        0,
      );
      const available = availableOnHand(line.product);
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
          isRtl
            ? `المخزون المتاح لا يكفي لوحدة ${label} (المتاح ${left})`
            : `Not enough stock for ${label} (available ${left})`,
        );
        return;
      }
    }

    setCart((current) =>
      current.map((l, i) =>
        i === index
          ? {
              ...l,
              uomId: isBase ? line.product.unit_id : unit!.unit_id,
              uomFactor: newFactor,
              uomLabel: label,
              quantity: String(nextQty),
              quantityStep: unit?.quantity_increment ?? 1,
              unitPrice: String(unit?.sale_price ?? line.product.sale_price ?? 0),
            }
          : l,
      ),
    );
  }

  /** وحدات السطر: وحدات البيع المسجّلة + الأساسية، مع إبراز الحالية. */
  const unitOptionsFor = useCallback(
    (line: PosCartLine): UnitOption[] => {
      const base: UnitOption = {
        id: line.product.unit_id,
        label: line.product.base_unit_label || (isRtl ? "الوحدة الأساسية" : "Base unit"),
        factor: 1,
        price: Number(
          (line.product.sale_uoms ?? []).find(
            (uom) => (uom.unit_id || "") === (line.product.unit_id || ""),
          )?.sale_price ??
            line.product.sale_price ??
            0,
        ),
      };
      const sale = (line.product.sale_uoms ?? []).map((uom) => ({
        id: uom.unit_id,
        label: uom.label || uom.unit_id,
        factor: uom.factor_to_base,
        price: Number(uom.sale_price ?? 0),
      }));
      const all = [base, ...sale.filter((uom) => uom.id !== base.id)];
      const currentId = line.uomId ?? base.id;
      // الوحدة الحالية أولاً، فيظهر اسم الوحدة المختارة في أول القائمة دائمًا.
      return [
        ...all.filter((uom) => uom.id === currentId),
        ...all.filter((uom) => uom.id !== currentId),
      ];
    },
    [isRtl],
  );

  /**
   * Lines are identified by position, not by product id. Once a product can
   * appear twice with different specifications, removing "the flour line" by id
   * would remove every flour line at once.
   */
  function removeLine(index: number) {
    setCart((current) => current.filter((_, i) => i !== index));
  }

  function updateLine(index: number, patch: Partial<PosCartLine>) {
    const line = cart[index];
    if (
      line &&
      Object.prototype.hasOwnProperty.call(patch, "quantity") &&
      patch.quantity !== "" &&
      patch.quantity != null &&
      hasTrackedStock(line.product) &&
      !allowNegativeSales
    ) {
      const quantity = Number(patch.quantity);
      // المعامل المعتمد هو معامل الوحدة بعد التعديل إن كان الـpatch يغيّرها.
      const factor = safeFactor(patch.uomFactor ?? line.uomFactor);
      const reservedByOtherLines = cart.reduce(
        (sum, other, otherIndex) =>
          otherIndex === index || other.product.id !== line.product.id
            ? sum
            : sum + lineBaseQuantity(other.quantity, other.uomFactor),
        0,
      );
      const available = availableOnHand(line.product);
      if (
        quantity > 0 &&
        !fitsAvailableStock({ available, reservedByOtherLines, quantity, factor })
      ) {
        const left = availableInUnit({ available, reservedByOtherLines, factor });
        toast.error(
          isRtl
            ? `الكمية تتجاوز المتاح في المخزون (${left})`
            : `Quantity exceeds available stock (${left})`,
        );
        return;
      }
    }
    setCart((current) => current.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  /** Alt+↑/↓ — the order of lines is the order printed on the document. */
  function moveLine(index: number, direction: -1 | 1) {
    setCart((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function updateSpec(index: number, spec: ProductSpec) {
    setCart((current) => current.map((l, i) => (i === index ? { ...l, spec } : l)));
  }

  /** يضع المؤشر في حقل البحث — أول ما يفعله المستخدم، وبعد كل بند. */
  const focusFinder = useCallback(() => {
    const input = finderRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  /**
   * اختصارات المستند — تُسجّل على الشاشة فقط، فلا تتعارض مع الكاشير.
   *   F2          حقل البحث عن صنف
   *   Ctrl+Enter  إصدار الفاتورة
   */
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
        void submitRef.current?.();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [focusFinder]);

  /* ------------------------------------------------------------- totals */

  const lines: InvoiceLine[] = useMemo(
    () =>
      cart.map((l) =>
        !l.product.id
          ? {
              kind: "service" as const,
              name: l.product.name,
              quantity: Number(l.quantity) || 0,
              unit_price: Number(l.unitPrice) || 0,
              tax_rate: Number(l.product.tax_rate) || 0,
            }
          : {
              kind: "catalog" as const,
              product_id: l.product.id,
              // The specification rides on the line name so it is visible on the
              // printed invoice and in the register, rather than being lost the
              // moment the cashier closes the screen.
              name: l.spec ? `${l.product.name} — ${specLabel(l.spec, isRtl)}` : l.product.name,
              sku: l.product.sku,
              quantity: Number(l.quantity) || 0,
              unit_price: Number(l.unitPrice) || 0,
              tax_rate: Number(l.product.tax_rate) || 0,
              is_service: isServiceProduct(l.product),
              uom_id: l.uomId ?? null,
              unit_label: l.uomLabel ?? null,
              batch_id: l.batchId ?? null,
              batch_number: l.batchNumber ?? null,
            },
      ),
    [cart, isRtl],
  );

  const subtotal = useMemo(
    () => Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100,
    [lines],
  );
  const discountN = Math.max(0, Number(discount) || 0);
  const total = Math.max(0, Math.round((subtotal - discountN) * 100) / 100);
  const canViewProfit = useCanViewProfit();
  /**
   * الربح المتوقع: إيراد البنود معروفة التكلفة ناقص تكلفتها، بعد توزيع خصم
   * الفاتورة عليها نسبيًا. لا يُحسب ولا يُعرض لغير المالك والمدير.
   */
  const profitSummary = useMemo(() => {
    if (!canViewProfit || !canViewCost) return null;
    let revenue = 0;
    let cost = 0;
    let gross = 0;
    for (const line of cart) {
      const qty = Number(line.quantity) || 0;
      const amount = qty * (Number(line.unitPrice) || 0);
      gross += amount;
      const unitCost = lineUnitCost(line);
      if (unitCost == null) continue;
      revenue += amount;
      cost += qty * unitCost;
    }
    if (!(revenue > 0)) return null;
    const discountShare = gross > 0 ? Math.min(discountN, gross) * (revenue / gross) : 0;
    return computeProfit(revenue - discountShare, cost);
  }, [canViewProfit, canViewCost, cart, discountN]);

  /**
   * The party the invoice is booked to — the selected party, defaulting to the
   * seeded system cash customer. It is what the submit path sends as
   * `customer_id` and what the shared payment rules evaluate (so the cash
   * customer is blocked from carrying debt).
   */
  const partyId = customerId;
  const selectedCustomer = customers.find((c) => c.id === partyId) || null;
  // الاسم العابر صالح فقط مع العميل النقدي.
  const activeWalkInName = selectedCustomer?.is_system ? normalizeWalkInName(walkInName) : "";
  const isCashParty = Boolean(selectedCustomer?.is_system);
  const [dueReminder, setDueReminder] = useState<DueReminderDraft | null>(null);

  /** الإجمالي معبّرًا عنه بعملة الدفع — قيمة «سداد كامل» وتعبئة الحقل التلقائية. */
  const totalInPay =
    Math.abs(payToDocFactor - 1) < 1e-12 ? total : round2Money(total / payToDocFactor);
  /**
   * المدفوع يُكتب بعملة الدفع ويُحوَّل هنا إلى عملة المستند لقواعد السداد المشتركة.
   * فرق أقل من وحدة تقريب واحدة عن الإجمالي يعني سدادًا كاملًا (لا متبقٍ وهمي 0.01).
   */
  const paidInDocRaw = useMemo(() => {
    if (paymentMethod === "split" || Math.abs(payToDocFactor - 1) < 1e-12) return paid;
    const trimmed = paid.trim();
    if (trimmed === "") return paid;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return paid;
    const inDoc = round2Money(n * payToDocFactor);
    const tolerance = round2Money(Math.max(0.01, payToDocFactor * 0.005));
    return String(total > 0 && Math.abs(inDoc - total) <= tolerance ? total : inDoc);
  }, [paid, paymentMethod, payToDocFactor, total]);

  // مزامنة حقل المبلغ المدفوع تلقائياً مع إجمالي الفاتورة (بعملة الدفع) في السداد الفوري.
  // تغيير عملة الدفع يمسح القيمة المعبأة بالعملة السابقة ويكتب الإجمالي بالعملة الجديدة.
  const prevSalesTotalRef = useRef(totalInPay);
  const prevSalesPayCurrencyRef = useRef(effectiveCurrency);
  useEffect(() => {
    if (isEditMode && !editHydrated) {
      prevSalesPayCurrencyRef.current = effectiveCurrency;
      prevSalesTotalRef.current = totalInPay;
      return;
    }
    const isCredit = getPaymentMethodDefinition(paymentMethod)?.isCreditTerm;
    const currencyChanged = prevSalesPayCurrencyRef.current !== effectiveCurrency;
    prevSalesPayCurrencyRef.current = effectiveCurrency;
    if (currencyChanged && paymentMethod !== "split") {
      if (isCredit) {
        if (paid !== "0") setPaid("0");
      } else {
        setPaid(totalInPay > 0 ? String(totalInPay) : "");
      }
      prevSalesTotalRef.current = totalInPay;
      return;
    }
    if (skipNextAutoPaidRef.current) {
      skipNextAutoPaidRef.current = false;
      prevSalesTotalRef.current = totalInPay;
      return;
    }
    if (isCredit) {
      if (paid !== "0") setPaid("0");
    } else if (paymentMethod !== "split") {
      // إذا كان الحقل فارغاً أو مساوياً للإجمالي السابق، يُعبأ تلقائياً بالقيمة الجديدة
      if (paid === "" || paid === String(prevSalesTotalRef.current)) {
        setPaid(totalInPay > 0 ? String(totalInPay) : "");
      }
    }
    prevSalesTotalRef.current = totalInPay;
  }, [totalInPay, effectiveCurrency, paymentMethod, isEditMode, editHydrated, paid]);

  // P1-4: the payment arithmetic is the shared panel's, not this screen's.
  // While editing, the original version's debt is still inside the customer's
  // balance — the panel subtracts it so the credit limit (and any held credit)
  // is evaluated exactly like the server does after reversing the old version.
  const editBaseline = useMemo(
    () =>
      isEditMode && editContext
        ? {
            customerId: editContext.invoice.customer_id,
            ledgerDebit: Number(editContext.invoiceNetLedgerDebit ?? 0),
          }
        : null,
    [isEditMode, editContext],
  );

  const payment = usePaymentPanel({
    total,
    state: { method: paymentMethod, paidRaw: paidInDocRaw, customerId: partyId },
    customers,
    editBaseline,
  });
  const splitPaidRaw = splitCashTenderTotal(paymentSplits);
  const splitPayment = usePaymentPanel({
    total,
    state: { method: "split", paidRaw: String(splitPaidRaw), customerId: partyId },
    customers,
    splitLines: paymentSplits.map((split) => ({
      methodId: split.payment_method_id,
      legacyValue: split.method,
      amount: split.amount,
    })),
    editBaseline,
  });
  const activePayment = paymentMethod === "split" ? splitPayment : payment;
  const effectivePaid = activePayment.paid;
  const cashPaid = Math.max(0, activePayment.paid - activePayment.advanceApplied);
  const remaining = activePayment.remaining;

  /**
   * حقول العملة والسداد لمستند الطباعة بعد الحفظ: عملة الفاتورة، سعر الصرف،
   * المسوّى من رصيد العميل، وأرجل الدفع (مجزأ/بنك/صندوق) بعملاتها.
   */
  const buildPrintSettlementFields = (): Pick<
    InvoiceDoc,
    "currencyCode" | "exchangeRate" | "baseCurrencyCode" | "payments" | "advanceApplied"
  > => {
    const lang = isRtl ? "ar" : "en";
    const payments: NonNullable<InvoiceDoc["payments"]> =
      paymentMethod === "split"
        ? paymentSplits
            .filter((split) => Number(split.amount) > 0)
            .map((split) => {
              const splitCode = (split.currencyCode || "").trim().toUpperCase();
              const differs = Boolean(splitCode) && splitCode !== docCurrency;
              return {
                method: paymentMethodLabel(split.method, lang),
                // `amount` بعملة القسط؛ `baseAmount` بالأساسية إن حُسب — المطبوع بعملة الفاتورة.
                amount:
                  split.baseAmount != null
                    ? baseToDoc(Number(split.baseAmount))
                    : Number(split.amount) || 0,
                currencyCode: differs ? splitCode : null,
                originalAmount: differs ? (split.originalAmount ?? Number(split.amount)) : null,
                exchangeRate: differs ? (split.exchangeRate ?? null) : null,
                reference: split.reference ?? null,
              };
            })
        : cashPaid > 0
          ? [
              {
                method: pmLabel(paymentMethod, isRtl),
                account: settlement.bankAccountName || settlement.cashboxName || undefined,
                amount: cashPaid,
                currencyCode: effectiveCurrency !== docCurrency ? effectiveCurrency : null,
                originalAmount:
                  effectiveCurrency !== docCurrency
                    ? round2Money((cashPaid * docRate) / (fxRate > 0 ? fxRate : 1))
                    : null,
                exchangeRate: effectiveCurrency !== docCurrency ? fxRate : null,
                reference: settlement.reference || paymentReference.trim() || null,
              },
            ]
          : [];
    return {
      currencyCode: docCurrency,
      exchangeRate: isForeignDoc ? docRate : undefined,
      baseCurrencyCode: baseCode,
      payments,
      advanceApplied: activePayment.advanceApplied > 0 ? activePayment.advanceApplied : undefined,
    };
  };

  const beforeSnapshotSummary = useMemo<EditSnapshotSummary | null>(() => {
    if (!editContext) return null;
    const inv = editContext.invoice;
    const origCustomer = customers.find((c) => c.id === inv.customer_id);
    const origTotal = Number(inv.total || 0);
    const origPaid = Number(inv.paid || 0);
    const origRemaining = Math.max(0, Math.round((origTotal - origPaid) * 100) / 100);
    return {
      partyName: documentPartyName(
        inv.walk_in_name,
        origCustomer?.name,
        isRtl ? "عميل نقدي" : "Walk-in",
      ),
      date: (inv.sale_date || inv.created_at || "").slice(0, 10),
      paymentLabel: pmLabel(inv.payment_method_id || inv.payment_method || "cash", isRtl),
      lineCount: editContext.items.length,
      subtotal: Number(inv.subtotal || 0),
      discount: Number(inv.discount || 0),
      total: origTotal,
      paid: origPaid,
      remaining: origRemaining,
    };
  }, [editContext, customers, isRtl]);

  const afterSnapshotSummary = useMemo<EditSnapshotSummary>(() => {
    const resolvedMethodLabel =
      paymentMethod === "split" && paymentSplits.length > 1
        ? isRtl
          ? "دفع بأكثر من طريقة"
          : "Split payment"
        : settlement.bankAccountName
          ? `${pmLabel(paymentMethod, isRtl)} (${settlement.bankAccountName})`
          : settlement.cashboxName
            ? `${pmLabel(paymentMethod, isRtl)} (${settlement.cashboxName})`
            : pmLabel(paymentMethod, isRtl);

    return {
      partyName: documentPartyName(
        activeWalkInName,
        selectedCustomer?.name,
        isRtl ? "عميل نقدي" : "Walk-in",
      ),
      date: invoiceDate,
      paymentLabel: resolvedMethodLabel,
      lineCount: lines.length,
      subtotal,
      discount: discountN,
      total,
      paid: effectivePaid,
      remaining,
    };
  }, [
    selectedCustomer,
    invoiceDate,
    paymentMethod,
    paymentSplits.length,
    settlement.bankAccountName,
    settlement.cashboxName,
    isRtl,
    lines.length,
    subtotal,
    discountN,
    total,
    effectivePaid,
    remaining,
  ]);

  /* ------------------------------------------------------------ submit */

  async function submit() {
    if (submitting) return;
    if (!warehouseId) {
      return toast.error(isRtl ? "يرجى اختيار المستودع أولاً" : "Select a warehouse first");
    }
    if (lines.length === 0) {
      return toast.error(isRtl ? "أضف بندًا واحدًا على الأقل" : "Add at least one line item");
    }
    const zeroPriced = cart.find((line) => !((Number(line.unitPrice) || 0) > 0));
    if (zeroPriced) {
      return toast.error(
        isRtl
          ? `لا يمكن البيع بسعر صفر — أدخل سعر بيع للبند: ${zeroPriced.product.name}`
          : `Cannot sell at zero price — enter a price for: ${zeroPriced.product.name}`,
      );
    }
    // التكلفة تُحمَّل فقط لمن يملك صلاحية رؤيتها؛ الخادم يفرض القاعدة للجميع.
    // الخدمة بلا تكلفة مخزنية، فلا يُمنع بيعها عندما تكون تكلفتها صفرًا.
    const zeroCost = cart.find(
      (line) =>
        !isServiceProduct(line.product) &&
        line.product.cost_price !== undefined &&
        !(Number(line.product.cost_price) > 0),
    );
    if (zeroCost) {
      return toast.error(
        isRtl
          ? `لا يمكن البيع وسعر التكلفة صفر — سجّل سعر تكلفة للصنف: ${zeroCost.product.name}`
          : `Cannot sell an item with zero cost — record a cost for: ${zeroCost.product.name}`,
      );
    }
    if (discountN > subtotal) {
      return toast.error(
        isRtl
          ? "الخصم لا يمكن أن يتجاوز إجمالي البنود قبل الضريبة"
          : "Discount cannot exceed subtotal before tax",
      );
    }
    if (total <= 0) {
      return toast.error(
        isRtl
          ? "إجمالي الفاتورة يجب أن يكون أكبر من صفر"
          : "Invoice total must be greater than zero",
      );
    }
    if (
      cart.some((line) => {
        const quantity = Number(line.quantity) || 0;
        const increment = line.quantityStep || 0.001;
        return (
          quantity <= 0 || Math.abs(quantity / increment - Math.round(quantity / increment)) > 1e-7
        );
      })
    ) {
      return toast.error(
        isRtl
          ? "تحقق من الكمية؛ يجب أن تطابق خطوة الوحدة المحددة"
          : "Check the quantity; it must follow the selected unit increment",
      );
    }
    if (remaining > 0 && !partyId) {
      return toast.error(
        isRtl
          ? "يرجى اختيار العميل لتسجيل المبلغ المتبقي كدين آجل"
          : "Select a customer so the unpaid balance can be recorded as debt",
      );
    }
    // The seeded cash customer is the walk-in party: it may settle any method
    // in full, but it can never carry a balance. On the cash party we simply
    // collect the whole amount in cash, so no debt is ever posted to it.
    if (remaining > 0 && isCashParty) {
      return toast.error(
        isRtl
          ? "العميل النقدي لا يحمل ديناً — حصّل كامل المبلغ أو اختر عميلاً مسجلاً"
          : "The cash customer cannot carry a balance — collect it in full or pick a registered customer",
      );
    }
    // The panel's rules (overpaid, debt on the cash customer, credit limit) are
    // the same ones the server enforces — fail here with the same sentence.
    const activePayment = paymentMethod === "split" ? splitPayment : payment;
    if (paymentMethod === "split" && paymentSplits.length < 2) {
      return toast.error(
        isRtl
          ? "يجب توزيع الدفع على طريقتين على الأقل"
          : "Split payment needs at least two methods",
      );
    }
    if (!activePayment.isPayable) {
      return toast.error(
        activePayment.blockingReason ?? (isRtl ? "بيانات دفع غير صالحة" : "Invalid payment"),
      );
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
      // العملة الأجنبية: الأسعار والخصم مُدخلان بعملة الفاتورة، والخادم يحوّل الاثنين
      // إلى الأساسي بسعر الصرف. المدفوع والمبالغ النقدية الأخرى تبقى بالأساسية.
      if (!isEditMode && isForeignDoc && !docFx.rateReady) {
        toast.error(
          isRtl
            ? `لا يوجد سعر صرف فعّال لعملة الفاتورة ${docCurrency} بتاريخ ${invoiceDate}؛ حدّث سعر اليوم من إعدادات العملات أو غيّر عملة الفاتورة.`
            : `No effective rate for invoice currency ${docCurrency} on ${invoiceDate}; update today's rate or change invoice currency.`,
        );
        setSubmitting(false);
        return;
      }
      if (cashPaid > 0 && !payRateReady) {
        toast.error(
          isRtl
            ? `لا يوجد سعر صرف فعّال للعملة ${effectiveCurrency}؛ حدّث سعر اليوم من زر التحديث في قائمة العملات أو من شاشة أسعار الصرف`
            : `No effective rate for ${effectiveCurrency}; add one in exchange rates`,
        );
        return;
      }
      // الخصم يُرسل بعملة الفاتورة (عملة المستند) والخادم يحوّله للأساسي بسعر الفاتورة.
      // `paid` يُرسل بالأساسية (تعاقد الخادم: total بالأساسية).
      const toBase = (value: number) => Math.round(value * 100) / 100;
      const cashBase = isForeignDoc ? toBase(cashPaid * docRate) : cashPaid;
      // المبلغ الأصلي بعملة الدفع: ما كتبه المستخدم عند السداد الكامل/المطابق، وإلا التحويل.
      const typedPaid = paid.trim() === "" ? totalInPay : Number(paid) || 0;
      const convertedOriginal = round2Money(cashBase / (fxRate > 0 ? fxRate : 1));
      const paymentOriginal =
        Math.abs(convertedOriginal - typedPaid) <= 0.01
          ? round2Money(typedPaid)
          : convertedOriginal;
      const result = await createSalesInvoice({
        warehouseId,
        customerId: partyId || null,
        walkInName: activeWalkInName || null,
        // تاريخ المستند كما اختاره المستخدم — وليس "الآن" دائمًا.
        saleDate: invoiceDate,
        paymentMethod: toLegacyPaymentValue(
          paymentMethod === "split" ? "split" : paymentMethod,
        ) as PaymentMethod,
        paid: cashBase,
        discount: discountN,
        // عملة الفاتورة الحقيقية التي أُدخلت بها الأسعار في الواجهة (لا يُفرض الأساسية).
        // الخادم يحلّ العقد: الأسعار والخصم بعملة الفاتورة → الأساسي بسعرها.
        currencyCode: docCurrency,
        exchangeRate: docRate,
        // الدفع مستقل عن عملة الفاتورة: عملة الدفع وسعرها ومبلغه الأصلي المنفصل.
        paymentCurrencyCode: cashPaid > 0 ? effectiveCurrency : null,
        paymentExchangeRate: cashPaid > 0 ? fxRate : null,
        paymentOriginalAmount: cashPaid > 0 ? paymentOriginal : null,
        paymentSplits:
          paymentMethod === "split"
            ? paymentSplits.map((split) => ({
                method: split.method,
                amount:
                  split.baseAmount ??
                  (isForeignDoc ? toBase(split.amount * docRate) : split.amount),
                currencyCode: split.currencyCode ?? null,
                exchangeRate: split.exchangeRate ?? 1,
                originalAmount: split.amount,
                payment_method_id: split.payment_method_id,
                cashboxId: split.cashboxId ?? null,
                bankAccountId: split.bankAccountId ?? null,
                reference: split.reference ?? null,
              }))
            : null,
        // The settlement trail (split allocation, transfer reference) belongs on
        // the document, not only in a screen state, so the receipt the customer
        // keeps can be re-read later.
        note:
          [
            paymentMethod === "split"
              ? `[${isRtl ? "الدفع بأكثر من طريقة" : "Split"}: ${paymentSplits
                  .map(
                    (line) =>
                      `${paymentMethodLabel(line.method, isRtl ? "ar" : "en")}: ${displayMoney(line.amount)}`,
                  )
                  .join(" | ")}]`
              : "",
            paymentReference.trim()
              ? `${isRtl ? "مرجع الحوالة" : "Transfer ref"}: ${paymentReference.trim()}`
              : "",
            note,
          ]
            .filter(Boolean)
            .join(" — ") || undefined,
        lines,
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentMethodId: paymentMethod === "split" ? null : settlement.paymentMethodId || null,
        paymentReference: settlement.reference || null,
        chequeNumber: settlement.chequeNumber || null,
        chequeBank: settlement.chequeBank || null,
        chequeDueDate: settlement.chequeDueDate || null,
        chequeDrawer: settlement.chequeDrawer || null,
      });

      if (!result.ok) {
        toast.error(result.message ?? (isRtl ? "تعذّر إصدار الفاتورة" : "Failed to post invoice"));
        return;
      }

      // The name on the document is the party actually booked on the invoice —
      // never a second, made-up "عميل نقدي" when the real cash row exists.
      const customerName = documentPartyName(
        activeWalkInName,
        selectedCustomer?.name,
        isRtl ? "عميل نقدي" : "Walk-in",
      );
      const warehouse = warehouses.find((w) => w.id === warehouseId);
      // الخادم يعيد الإجمالي بالأساسي؛ نعيده لعملة الفاتورة لعرض مستند النجاح.
      const actualTotal = result.total !== undefined ? baseToDoc(result.total) : total;
      const actualPaid = result.paid !== undefined ? baseToDoc(result.paid) : effectivePaid;
      const actualRemaining = Math.max(0, actualTotal - actualPaid);

      const resolvedPaymentLabel =
        paymentMethod === "split"
          ? isRtl
            ? "دفع بأكثر من طريقة"
            : "Split payment"
          : settlement.bankAccountName
            ? `${pmLabel(paymentMethod, isRtl)} (${settlement.bankAccountName})`
            : settlement.cashboxName
              ? `${pmLabel(paymentMethod, isRtl)} (${settlement.cashboxName})`
              : pmLabel(paymentMethod, isRtl);

      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مبيعات" : "Sales Invoice",
        number: result.invoiceNumber ?? "",
        date: new Date().toISOString(),
        partyLabel: isRtl ? "العميل" : "Bill To",
        partyName: customerName,
        warehouse: hasMultiWarehouse
          ? isRtl
            ? warehouse?.name_ar || warehouse?.name
            : warehouse?.name
          : undefined,
        payment: resolvedPaymentLabel,
        status:
          actualRemaining > 0
            ? actualPaid > 0
              ? isRtl
                ? "جزئي"
                : "Partial"
              : isRtl
                ? "آجل"
                : "Unpaid"
            : isRtl
              ? "مدفوع"
              : "Paid",
        subtotal,
        tax: 0,
        discount: discountN,
        total: actualTotal,
        paid: actualPaid,
        ...buildPrintSettlementFields(),
        lines: lines.map((l) => ({
          product: l.name,
          unit: l.kind === "catalog" ? l.unit_label || undefined : undefined,
          qty: Number(l.quantity),
          price: Number(l.unit_price),
          total: Math.round(lineTotal(l) * 100) / 100,
        })),
        company: undefined,
      };

      setLastInvoice({
        id: result.invoiceId ?? "",
        number: result.invoiceNumber ?? "",
        total: actualTotal,
        paid: actualPaid,
        paymentMethod: paymentMethod === "split" ? "split" : paymentMethod,
        doc,
        customer: selectedCustomer
          ? {
              id: selectedCustomer.id,
              name: selectedCustomer.name,
              phone: selectedCustomer.phone,
              balance: Number(selectedCustomer.balance ?? 0),
            }
          : null,
      });
      setSuccessModalOpen(true);
      void refreshCustomerAfterSave(selectedCustomer?.id);

      // تذكير الاستحقاق يُربط بالفاتورة بعد صدورها فقط، وبالمتبقي الفعلي من الخادم
      // (قد يكون الرصيد الدائن للعميل قد غطّى جزءاً منه).
      const reminderDraft = dueReminder;
      setDueReminder(null);
      if (reminderDraft) {
        void persistDueReminderAfterSave({
          draft: reminderDraft,
          salesInvoiceId: result.invoiceId,
          remaining: actualRemaining,
          sourceKind: "sales_invoice",
          sourceDocumentNumber: result.invoiceNumber ?? null,
          isRtl,
          queryClient,
        });
      }

      // Reset the form but keep the warehouse and the mode, so a counter that
      // serves several customers in a row does not re-select them each time.
      // رصيد المستودع يتغير فوراً بعد البيع؛ لا ننتظر حدث Realtime لتحديث الباحث.
      void queryClient.invalidateQueries({ queryKey: productCatalogKeys.stock(warehouseId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.inventory(warehouseId) });
      setCart([]);
      if (activeWalkInName) {
        setWalkInName("");
        void queryClient.invalidateQueries({ queryKey: walkInNamesQueryKey("customer") });
      }
      setPaid("");
      setPaymentSplits([]);
      if (paymentMethod === "split") {
        setPaymentMethod("cash");
        setSettlement({ method: "cash", paymentMethodId: "cash" });
      }
      setDiscount("");
      setNote("");
      setPaymentReference("");
      // The party stays selected so a counter can serve the next sale at once,
      // and the cursor returns to the item search for the next document.
      focusFinder();
    } catch (err: any) {
      toast.error(
        translateRpcError(
          err,
          isRtl ? "ar" : "en",
          isRtl ? "تعذّر إصدار الفاتورة" : "Failed to post invoice",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }
  submitRef.current = submit;

  async function confirmEditSubmit() {
    if (!editInvoiceId || !editContext || submitting) return;
    if (editReason.trim().length < 3) {
      toast.error(isRtl ? "يرجى كتابة سبب التعديل (3 أحرف على الأقل)" : "Enter an edit reason");
      return;
    }

    setSubmitting(true);
    try {
      const effectiveSplits = paymentMethod === "split" ? paymentSplits : null;
      const resolvedLegacyMethod = toLegacyPaymentValue(effectiveSplits ? "split" : paymentMethod);

      const composedNote =
        [
          effectiveSplits
            ? `[${isRtl ? "الدفع بأكثر من طريقة" : "Split"}: ${effectiveSplits
                .map(
                  (line) =>
                    `${paymentMethodLabel(line.method, isRtl ? "ar" : "en")}: ${displayMoney(line.amount)}`,
                )
                .join(" | ")}]`
            : "",
          paymentReference.trim() && !note.includes(paymentReference.trim())
            ? `${isRtl ? "مرجع الحوالة" : "Transfer ref"}: ${paymentReference.trim()}`
            : "",
          note,
        ]
          .filter(Boolean)
          .join(" — ") || null;

      const updated = await executeUpdateSale(editInvoiceId, {
        warehouseId,
        customerId: partyId || null,
        // null يمسح الاسم القديم صراحةً عند تحويل الفاتورة لعميل مسجّل.
        walkInName: activeWalkInName || null,
        saleDate: invoiceDate,
        paymentMethod: resolvedLegacyMethod,
        // المدفوع يُرسل بالأساسية (في وضع التعديل يُملأ الحقل بعملة الفاتورة، فنحوّله).
        paid: isForeignDoc ? Math.round(cashPaid * docRate * 100) / 100 : cashPaid,
        discount: discountN,
        note: composedNote,
        cashboxId: settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentMethodId: effectiveSplits ? "split" : settlement.paymentMethodId || paymentMethod,
        paymentReference: settlement.reference || paymentReference || null,
        paymentSplits: effectiveSplits
          ? effectiveSplits.map((s) => ({
              method: s.method,
              amount: s.baseAmount ?? s.amount,
              currencyCode: s.currencyCode ?? null,
              exchangeRate: s.exchangeRate ?? 1,
              originalAmount: s.originalAmount ?? s.amount,
              paymentMethodId: s.payment_method_id,
              cashboxId: s.cashboxId ?? null,
              bankAccountId: s.bankAccountId ?? null,
              reference: s.reference ?? null,
            }))
          : null,
        items: cart.map((l) => ({
          productId: l.product.id || null,
          quantity: Number(l.quantity) || 0,
          unitPrice: Number(l.unitPrice) || 0,
          taxRate: Number(l.product.tax_rate) || 0,
          isService: l.product.id ? isServiceProduct(l.product) : true,
          name: l.spec ? `${l.product.name} — ${specLabel(l.spec, isRtl)}` : l.product.name,
          batchId: l.batchId ?? null,
          batchNumber: l.batchNumber ?? null,
          uomId: l.uomId || null,
        })),
        editReason: editReason.trim(),
        expectedRevision: editContext.invoice.revision_count,
      });

      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.invoices });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.customers });
      void queryClient.invalidateQueries({ queryKey: salesKeys.all });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.inventory(warehouseId) });
      void queryClient.invalidateQueries({ queryKey: productCatalogKeys.stock(warehouseId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.costLayers });

      const customerName = documentPartyName(
        activeWalkInName,
        selectedCustomer?.name,
        isRtl ? "عميل نقدي" : "Walk-in",
      );
      const warehouse = warehouses.find((w) => w.id === warehouseId);
      const doc: InvoiceDoc = {
        title: isRtl ? "فاتورة مبيعات (معدّلة)" : "Sales Invoice (Revised)",
        number: updated.invoiceNumber,
        date: invoiceDate,
        partyLabel: isRtl ? "العميل" : "Bill To",
        partyName: customerName,
        warehouse: hasMultiWarehouse
          ? isRtl
            ? warehouse?.name_ar || warehouse?.name
            : warehouse?.name
          : undefined,
        payment: afterSnapshotSummary.paymentLabel,
        status:
          updated.remaining > 0.005
            ? updated.paid > 0
              ? isRtl
                ? "جزئي"
                : "Partial"
              : isRtl
                ? "آجل"
                : "Unpaid"
            : isRtl
              ? "مدفوع"
              : "Paid",
        subtotal,
        tax: 0,
        discount: discountN,
        total: baseToDoc(updated.total),
        paid: baseToDoc(updated.paid),
        ...buildPrintSettlementFields(),
        lines: lines.map((l) => ({
          product: l.name,
          unit: l.kind === "catalog" ? l.unit_label || undefined : undefined,
          qty: Number(l.quantity),
          price: Number(l.unit_price),
          total: Math.round(lineTotal(l) * 100) / 100,
        })),
        company: undefined,
      };

      setLastInvoice({
        id: updated.invoiceId,
        number: updated.invoiceNumber,
        total: updated.total,
        paid: updated.paid,
        paymentMethod: effectiveSplits ? "split" : paymentMethod,
        doc,
        customer: selectedCustomer
          ? {
              id: selectedCustomer.id,
              name: selectedCustomer.name,
              phone: selectedCustomer.phone,
              balance: Number(selectedCustomer.balance ?? 0),
            }
          : null,
      });
      setEditConfirmOpen(false);
      setEditReason("");
      setSuccessModalOpen(true);
      // The edit reversed the old ledger rows and posted new ones: re-read the
      // balance so the message reflects the edited invoice, not the old one.
      void refreshCustomerAfterSave(selectedCustomer?.id);
      // The customer may have been changed in the edit: refresh the old one too.
      if (
        editContext?.invoice?.customer_id &&
        editContext.invoice.customer_id !== selectedCustomer?.id
      ) {
        void refreshCustomerAfterSave(editContext.invoice.customer_id, { forMessage: false });
      }

      toast.success(
        isRtl
          ? `تم حفظ تعديل الفاتورة ${updated.invoiceNumber} (v${toSystemDigits(updated.revisionNumber)})`
          : `Saved invoice ${updated.invoiceNumber} edit (v${updated.revisionNumber})`,
      );

      // تحديث سياق التعديل بالنسخة الجديدة دون إعادة تعبئة النماذج قسراً
      getSaleEditContext(editInvoiceId)
        .then((fresh) => setEditContext(fresh))
        .catch(() => {});
    } catch (err: any) {
      toast.error(
        err?.message ||
          translateRpcError(
            err,
            isRtl ? "ar" : "en",
            isRtl ? "تعذّر حفظ تعديل الفاتورة" : "Failed to save invoice edit",
          ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function printLast(template: InvoiceTemplate) {
    if (!lastInvoice) return;
    printInvoice(
      lastInvoice.doc,
      template,
      {
        invoice: isRtl ? "فاتورة" : "Invoice",
        date: t("common.date"),
        billTo: isRtl ? "العميل" : "Bill To",
        warehouse: t("common.warehouse"),
        payment: isRtl ? "طريقة السداد" : "Payment",
        status: t("common.status"),
        product: isRtl ? "الصنف / البيان" : "Item",
        qty: t("common.qty"),
        price: t("common.price"),
        total: t("common.total"),
        subtotal: t("common.subtotal"),
        tax: t("common.tax"),
        discount: t("common.discount"),
        grandTotal: isRtl ? "الإجمالي الكلي" : "Grand Total",
        paid: isRtl ? "المسدد" : "Paid",
        balance: isRtl ? "المتبقي" : "Balance",
        thanks: isRtl ? "شكراً لتعاملكم معنا" : "Thank you for your business",
        poweredBy: "Vortex ERP",
      },
      isRtl,
    );
  }

  function openSalesQuotation() {
    if (cart.length === 0) {
      toast.error(isRtl ? "السلة فارغة" : "Sales cart is empty");
      return;
    }
    setQuotationRequest({
      doc: {
        docType: "quotation",
        title: isRtl ? "عرض سعر مبيعات" : "Sales Price Preview",
        number: isRtl ? "عرض سعر" : "QUOTE",
        date: invoiceDate,
        partyLabel: isRtl ? "العميل" : "Customer",
        partyName: documentPartyName(
          activeWalkInName,
          selectedCustomer?.name,
          isRtl ? "عميل نقدي" : "Cash customer",
        ),
        status: isRtl ? "معاينة فقط" : "Preview only",
        currency: currencySymbol,
        subtotal,
        tax: 0,
        discount: discountN,
        total,
        paid: 0,
        balance: total,
        notes:
          note ||
          (isRtl ? "معاينة فقط — لا تسجل عملية بيع." : "Preview only; no sale is recorded."),
        lines: lines.map((line) => ({
          product: line.name,
          unit: line.kind === "catalog" ? line.unit_label || undefined : undefined,
          qty: Number(line.quantity) || 0,
          price: Number(line.unit_price) || 0,
          total: Math.round(lineTotal(line) * 100) / 100,
        })),
      },
      documentType: "quotation",
      rtl: isRtl,
    });
  }

  /* -------------------------------------------------------- render bits */

  const inputClass =
    "h-10 w-full rounded-xl border border-border/80 bg-surface px-3 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

  return (
    <div className="flex min-h-0 flex-1">
      {/* شريط التنقل الجانبي لصفحات قسم المبيعات */}
      <SectionSideNav section="sales" className="composer-side-nav" />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/*
{/*
       * ════════════════════════════════════════════════════════════════════
       *  مساحة المستند — ارتفاع الشاشة، بلا تمرير للصفحة
       * ════════════════════════════════════════════════════════════════════
       *  من lg وأعلى: عمودان يملاّن بقية الشاشة (`100dvh − الترويسة`)، ويتمرّر
       *  داخلهما فقط: البنود في عمودها، ولوحة القرار في عمودها. فيبقى حقل
       *  البحث وزر الإصدار والإجمالي في العين دائمًا — لا يخرج شيء عن الشاشة.
       *
       *  شريط الحالة فوق البنود يحمل (البنود • المجموع • المدفوع • المتبقي)
       *  في صف واحد رقيق بدل أربع بطاقات تأكل رأس الصفحة.
       */}
        {/*
         * حاوية الأدوات: تلتقط الارتفاع الحقيقي المتبقي (الشاشة − الترويسة −
         * حشوة المحتوى) بدل تخمينه برقم ثابت. المحتوى بداخلها `flex-1` ويُمرَّر
         * داخليًا فقط، فالنموذج بأكمله يسع الشاشة مهما كان طول الجدول.
         */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          {isEditMode && (
            <div className="shrink-0 space-y-2 border-b border-border/70 bg-amber-500/[0.06] px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-700 dark:text-amber-300">
                    <Pencil className="size-3.5" />
                    {isRtl ? "تعديل فاتورة مبيعات معتمدة" : "Editing Approved Sales Invoice"}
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
                    onClick={() => void navigate({ to: "/sales" })}
                    className="h-8 rounded-xl gap-1.5 text-xs"
                  >
                    {isRtl ? (
                      <ArrowRight className="size-3.5" />
                    ) : (
                      <ArrowLeft className="size-3.5" />
                    )}
                    <span>{isRtl ? "العودة للمبيعات" : "Back to Sales"}</span>
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* آخر فاتورة على الجوال — نفس موضعها في فاتورة المشتريات */}
          {lastInvoice?.number && (
            <div className="flex shrink-0 items-center justify-end gap-2 px-2 pt-2 lg:hidden">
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

          <div
            ref={rootRef}
            data-form-nav-scope
            dir={isRtl ? "rtl" : "ltr"}
            className="flex flex-col flex-1 min-h-0 overflow-visible lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:overflow-hidden gap-3 lg:gap-0"
          >
            {/* ───────────────────────────── عمود المستند */}
            <div className="flex min-w-0 flex-col gap-2 overflow-visible px-1 pb-app-safe lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-0">
              <div className="flex min-h-0 flex-1 flex-col overflow-visible lg:overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm">
                {/* ترويسة المستند */}
                {/* على الجوال تختفي هذه الترويسة، ويحل محلها صف البحث + المستودع (مطابق للمشتريات). */}
                <div className="hidden shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2 lg:flex">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg border border-border/70 bg-surface text-primary">
                      <FileText className="size-3.5" />
                    </span>
                    <h2 className="text-xs font-bold text-foreground">
                      {isRtl ? "بنود المستند" : "Document lines"}
                    </h2>
                    <span className="rounded-full border border-border/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                      {toSystemDigits(cart.length)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {lastInvoice?.number && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => setLuxuryPreviewOpen(true)}
                        className="inline-flex items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary transition hover:bg-primary/20"
                        title={isRtl ? "معاينة آخر فاتورة صدرت" : "Preview last invoice"}
                      >
                        <Receipt className="size-3" />
                        <span>
                          {isRtl ? "آخر فاتورة:" : "Last:"} {toSystemDigits(lastInvoice.number)}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* البحث + البنود — الجسم الوحيد الذي يتمرّر */}
                <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-2.5 sm:p-3">
                  <div className="-mx-2.5 -mt-2.5 flex shrink-0 items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent p-2.5 sm:-mx-3 sm:-mt-3 sm:p-3 lg:mx-0 lg:mt-0 lg:border-0 lg:bg-none lg:p-0">
                    <div ref={finderRef} className="min-w-0 flex-1">
                      <InvoiceProductFinder
                        products={effectiveProducts}
                        isRtl={isRtl}
                        allowNegativeSales={allowNegativeSales}
                        disabled={loading || (isEditMode && !editHydrated)}
                        loading={productsLoading}
                        onPick={addProduct}
                        onTabForward={() =>
                          // Tab من البحث يقفز إلى أول خلية كمية في الجدول مباشرة.
                          rootRef.current
                            ?.querySelector<HTMLInputElement>("[data-line-grid] input")
                            ?.focus()
                        }
                      />
                    </div>
                  </div>

                  <div
                    className="min-h-0 flex-1 overflow-visible custom-scrollbar lg:overflow-y-auto lg:overscroll-contain"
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
                      <InvoiceLinesGrid
                        lines={cart}
                        focusLineKey={focusLineKey}
                        focusLineRequest={focusLineRequest}
                        isRtl={isRtl}
                        currencyCode={docCurrency}
                        onUpdate={updateLine}
                        availableQuantityForLine={availableQuantityForLine}
                        unitOptionsFor={unitOptionsFor}
                        onUnitChange={changeLineUom}
                        onRemove={removeLine}
                        onMove={moveLine}
                        onAppend={focusFinder}
                        onRequestAdd={focusFinder}
                        showProfit={canViewProfit && canViewCost}
                        onExitForward={() =>
                          // Enter بعد آخر بند: إلى عمود القرار (المدفوع) بلا فأرة.
                          rootRef.current
                            ?.querySelector<HTMLElement>("[data-party-picker='customer']")
                            ?.focus()
                        }
                      />
                    )}
                  </div>

                  <p className="hidden shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[9px] text-muted-foreground md:flex">
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↑↓</kbd>
                      {isRtl ? "بين البنود" : "lines"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">↵</kbd>
                      {isRtl ? "الخلية التالية" : "next cell"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Alt</kbd>
                      <ArrowUpDown className="size-2.5" />
                      {isRtl ? "ترتيب" : "reorder"}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <kbd className="rounded border border-border/70 bg-surface px-1">Tab</kbd>
                      {isRtl ? "إلى السداد" : "to payment"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* ───────────────────────────── لوحة القرار */}
            <div className="w-full shrink-0 overflow-visible pb-24 lg:pb-0 lg:h-full lg:min-h-0 lg:overflow-hidden lg:sticky lg:top-0 bg-background/95">
              <div data-summary-panel className="h-full min-h-0 flex flex-col">
                <InvoiceSummaryPanel
                  isRtl={isRtl}
                  customers={customers}
                  cashCustomerId={cashCustomerId}
                  customerId={customerId}
                  onCustomerChange={setCustomerId}
                  walkInName={walkInName}
                  onWalkInNameChange={setWalkInName}
                  paymentMethod={paymentMethod}
                  paymentSplits={splitInitialLines}
                  onPaymentSplitsChange={(splits) => {
                    const normalized = splits.map((line) => ({
                      method:
                        splitMethodOptions.find((method) => method.id === line.methodId)
                          ?.legacyValue ?? "",
                      amount: Number(line.amount) || 0,
                      payment_method_id: line.methodId,
                      reference: line.reference,
                      cashboxId: line.cashboxId ?? null,
                      bankAccountId: line.bankAccountId ?? null,
                      currencyCode: line.currencyCode ?? null,
                      exchangeRate: line.exchangeRate ?? 1,
                      baseAmount: line.baseAmount ?? null,
                    }));
                    setPaymentSplits(normalized);
                    setPaid(String(splitCashTenderTotal(normalized)));
                  }}
                  splitNavScopeRef={splitNavScopeRef}
                  onPaymentMethodChange={(method) => {
                    if (method !== "split") setPaymentSplits([]);
                    setPaymentMethod(method);
                    if (getPaymentMethodDefinition(method)?.isCreditTerm) {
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
                  effectivePaid={effectivePaid}
                  advanceApplied={activePayment.advanceApplied}
                  remaining={remaining}
                  change={activePayment.change}
                  date={invoiceDate}
                  onDateChange={setInvoiceDate}
                  warehouseLabel={
                    (warehouses.find((w) => w.id === warehouseId)?.name_ar ||
                      warehouses.find((w) => w.id === warehouseId)?.name ||
                      (isRtl ? "المستودع الرئيسي" : "Main warehouse")) as string
                  }
                  warehouseSlot={
                    warehouses.length > 0 ? (
                      <WarehousePicker
                        options={warehouses}
                        value={warehouseId}
                        onChange={setWarehouseId}
                        lang={isRtl ? "ar" : "en"}
                        disabled={loading || (isEditMode && !editHydrated)}
                        variant="pill"
                      />
                    ) : undefined
                  }
                  documentCurrency={docCurrency}
                  paymentCurrency={effectiveCurrency}
                  fullPaidAmount={totalInPay}
                  paidInPayment={paid.trim() === "" ? totalInPay : Number(paid) || 0}
                  exchangeRateLabel={
                    payRateReady
                      ? formatExchangeLabel(effectiveCurrency, docCurrency, payToDocFactor)
                      : null
                  }
                  currencySlot={
                    invoiceCurrencyEnabled && !isEditMode ? (
                      <div className="space-y-2">
                        <div className="space-y-1">
                          <span className="block text-[10px] font-semibold text-muted-foreground">
                            {isRtl ? "عملة الفاتورة" : "Invoice currency"}
                          </span>
                          <CurrencySelect
                            value={newDocCurrency || baseCode}
                            onChange={setNewDocCurrency}
                            baseCurrency={baseCurrency}
                            rateDate={invoiceDate}
                            disabled={submitting}
                            label={isRtl ? "عملة الفاتورة" : "Invoice currency"}
                          />
                        </div>
                        <div className="space-y-1">
                          <span className="block text-[10px] font-semibold text-muted-foreground">
                            {isRtl ? "عملة الدفع" : "Payment currency"}
                          </span>
                          <CurrencySelect
                            value={currencyCode}
                            onChange={setCurrencyCode}
                            baseCurrency={baseCurrency}
                            rateDate={invoiceDate}
                            disabled={submitting}
                            label={isRtl ? "عملة الدفع" : "Payment currency"}
                          />
                        </div>
                      </div>
                    ) : (
                      <CurrencySelect
                        value={currencyCode}
                        onChange={setCurrencyCode}
                        baseCurrency={baseCurrency}
                        rateDate={invoiceDate}
                        disabled={submitting}
                        label={isRtl ? "عملة الدفع" : "Payment currency"}
                      />
                    )
                  }
                  profitSummary={profitSummary}
                  baseEquivalentHint={
                    isForeignDoc
                      ? `${isRtl ? "≈ بالأساسي" : "≈ in base"} ${money(
                          round2Money(total * docRate),
                          baseCode,
                        )}`
                      : null
                  }
                  remainingError={
                    paymentMethod === "split" && paymentSplits.length < 2
                      ? isRtl
                        ? "يجب توزيع الدفع على طريقتين على الأقل."
                        : "Split payment needs at least two methods."
                      : remaining > 0
                        ? activePayment.isPayable
                          ? isCashParty
                            ? isRtl
                              ? "العميل النقدي لا يحمل ديناً — حصّل كامل المبلغ أو اختر عميلاً مسجلاً."
                              : "The cash customer cannot carry a balance — collect in full or pick a registered customer."
                            : isRtl
                              ? "سيُسجَّل المتبقي ديناً على العميل المختار."
                              : "The remainder will be recorded as customer debt."
                          : (activePayment.blockingReason ?? null)
                        : null
                  }
                  dueReminderSlot={
                    isEditMode ? null : (
                      <DueReminderControl
                        value={dueReminder}
                        onChange={setDueReminder}
                        remaining={remaining}
                        eligible={
                          Boolean(selectedCustomer) &&
                          !isCashParty &&
                          activePayment.isPayable &&
                          (paymentMethod !== "split" || paymentSplits.length >= 2)
                        }
                        customerName={selectedCustomer?.name}
                        isRtl={isRtl}
                        disabled={submitting}
                      />
                    )
                  }
                  lineCount={lines.length}
                  totalQuantity={cart.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)}
                  onNewCustomer={() => setCustomerDialogOpen(true)}
                  submitting={submitting}
                  canSubmit={
                    lines.length > 0 &&
                    total > 0 &&
                    activePayment.isPayable &&
                    (paymentMethod !== "split" || paymentSplits.length >= 2) &&
                    (!isEditMode || Boolean(editContext?.canEdit && editHydrated))
                  }
                  onSubmit={() => void submit()}
                  onPreviewQuotation={openSalesQuotation}
                  note={note}
                  onNoteChange={setNote}
                  isEditMode={isEditMode}
                />
              </div>
            </div>
          </div>
        </div>

        <PaymentSplitCatalogDialog
          open={splitEditorOpen}
          onOpenChange={(open) => {
            setSplitEditorOpen(open);
            if (open) {
              splitWasConfirmedRef.current = false;
            } else {
              if (!splitWasConfirmedRef.current && paymentSplits.length === 0) {
                setPaymentMethod("cash");
              }
              splitWasConfirmedRef.current = false;
            }
          }}
          total={total}
          context="sales"
          initialLines={splitInitialLines}
          customer={selectedCustomer}
          editBaseline={editBaseline}
          navScopeRef={splitNavScopeRef}
          onEnterComplete={() => {
            if (paymentSplits.length === 0) setPaymentMethod("cash");
            setSplitEditorOpen(false);
          }}
          disabled={submitting}
          accountOptions={{
            cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
            banks: companyBanks.map((account) => ({ id: account.id, label: account.name_ar })),
            wallets: companyWallets.map((account) => ({ id: account.id, label: account.name_ar })),
          }}
          defaultCashboxId={defaultCashbox?.id}
          defaultBankAccountId={defaultBank?.id}
          defaultWalletAccountId={defaultWallet?.id}
          onConfirm={(splits) => {
            splitWasConfirmedRef.current = true;
            const normalized = splits.map((split) => ({
              method: split.method,
              amount: split.amount,
              payment_method_id: split.payment_method_id,
              reference: split.reference,
              cashboxId: split.cashboxId,
              bankAccountId: split.bankAccountId,
              currencyCode: split.currencyCode,
              exchangeRate: split.exchangeRate,
              baseAmount: split.baseAmount,
            }));
            setPaymentSplits(normalized);
            setPaymentMethod("split");
            setPaid(String(splitCashTenderTotal(normalized)));
          }}
        />

        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">
              {isRtl ? "إجمالي الفاتورة" : "Invoice total"}
            </span>
            <AutoFitText className="font-mono text-base font-black tabular-nums text-foreground">
              {toSystemDigits(displayMoney(total))}
            </AutoFitText>
          </div>
          <button
            type="button"
            data-mobile-summary-submit
            data-form-nav
            onClick={() => void submit()}
            disabled={
              lines.length === 0 ||
              total <= 0 ||
              !activePayment.isPayable ||
              (paymentMethod === "split" && paymentSplits.length < 2) ||
              submitting ||
              (isEditMode && (!editContext?.canEdit || !editHydrated))
            }
            className={cn(
              "inline-flex h-11 min-w-44 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold shadow-md transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
              paymentMethod === "credit" ||
                Boolean(getPaymentMethodDefinition(paymentMethod)?.isCreditTerm) ||
                remaining > 0
                ? "bg-amber-600 text-white shadow-amber-600/20 focus-visible:ring-amber-400"
                : "bg-primary text-primary-foreground shadow-primary/20 focus-visible:ring-primary",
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
                  ? "إصدار الفاتورة"
                  : "Post invoice"}
            </span>
          </button>
        </div>

        {pendingBatch && (
          <PosBatchSelectorModal
            open
            onOpenChange={(open) => {
              if (!open) setPendingBatch(null);
            }}
            productId={pendingBatch.product.id}
            productName={pendingBatch.product.name}
            warehouseId={warehouseId}
            dispatchStrategy={pendingBatch.product.batch_dispatch_strategy}
            onSelectBatch={(batch) => {
              const pending = pendingBatch;
              if (!pending) return;
              addProduct(pending.product, pending.uomId, batch, true);
              setPendingBatch(null);
            }}
          />
        )}

        <CustomerFormDialog
          open={customerDialogOpen}
          onClose={() => setCustomerDialogOpen(false)}
          onSaved={(newCust) => {
            setCustomers((prev) => [...prev, newCust]);
            setCustomerId(newCust.id);
            setCustomerDialogOpen(false);
            toast.success(`تمت إضافة واختيار العميل: ${newCust.name}`);
          }}
        />

        {quotationRequest && (
          <UniversalPrintPreview
            open
            onOpenChange={(open) => {
              if (!open) setQuotationRequest(null);
            }}
            request={quotationRequest}
            title={isRtl ? "معاينة عرض سعر المبيعات" : "Sales price preview"}
            rtl={isRtl}
          />
        )}

        <OperationSuccessModal
          open={successModalOpen}
          onClose={() => {
            setSuccessModalOpen(false);
            if (isEditMode) {
              void navigate({ to: "/sales" });
            }
          }}
          title={
            isEditMode
              ? isRtl
                ? "تم حفظ تعديل الفاتورة بنجاح"
                : "Invoice Edit Saved Successfully"
              : isRtl
                ? "تم إصدار الفاتورة بنجاح"
                : "Invoice Issued Successfully"
          }
          amount={lastInvoice?.total}
          referenceNumber={lastInvoice?.number}
          customer={
            lastInvoice?.customer ??
            (selectedCustomer
              ? {
                  id: selectedCustomer.id,
                  name: selectedCustomer.name,
                  phone: selectedCustomer.phone,
                  balance: Number(selectedCustomer.balance ?? 0),
                }
              : null)
          }
          invoice={
            lastInvoice
              ? {
                  id: lastInvoice.id,
                  invoiceNumber: lastInvoice.number,
                  date: isEditMode ? invoiceDate : todayKey(),
                  subtotal: lastInvoice.total,
                  total: lastInvoice.total,
                  paid: lastInvoice.paid,
                  remaining: Math.max(0, lastInvoice.total - lastInvoice.paid),
                  discount: Number(lastInvoice.doc.discount ?? 0),
                  currencyCode: lastInvoice.doc.currencyCode ?? null,
                  exchangeRate: lastInvoice.doc.exchangeRate ?? null,
                  baseCurrencyCode: lastInvoice.doc.baseCurrencyCode ?? null,
                  linesCount: lastInvoice.doc.lines.length,
                  lines: lastInvoice.doc.lines.map((line) => ({
                    name: line.product,
                    quantity: line.qty,
                    unit: line.unit ?? null,
                    total: line.total,
                  })),
                }
              : null
          }
          payment={
            lastInvoice?.doc.payment
              ? {
                  receiptNumber: lastInvoice.number,
                  date: lastInvoice.doc.date,
                  amount: lastInvoice.paid,
                  method: lastInvoice.paymentMethod,
                  methodId: lastInvoice.paymentMethod,
                  remainingBalance: Math.max(0, lastInvoice.total - lastInvoice.paid),
                }
              : null
          }
          paymentLegs={legsFromPrintPayments(lastInvoice?.doc.payments)}
          eventType="invoice_created"
          onPrint={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
          onViewDocument={() => {
            setSuccessModalOpen(false);
            setLuxuryPreviewOpen(true);
          }}
        />

        {editContext && beforeSnapshotSummary && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContext.invoice.invoice_number}
            currentRevision={editContext.invoice.revision_count}
            type="sale"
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
            type="sale"
            invoiceId={editInvoiceId}
            invoiceNumber={editContext.invoice.invoice_number}
            initialRevisions={editContext.revisions}
          />
        )}

        {lastInvoice && (
          <LuxuryPrintPreviewModal
            open={luxuryPreviewOpen}
            onClose={() => setLuxuryPreviewOpen(false)}
            doc={lastInvoice.doc}
            documentType="customer_invoice"
            title={isRtl ? "معاينة وطباعة الفاتورة" : "Invoice Print Preview"}
            customerPhone={selectedCustomer?.phone || undefined}
            customerName={selectedCustomer?.name || undefined}
          />
        )}
      </div>
    </div>
  );
}
function pmLabel(method: string, isRtl: boolean): string {
  // Reads the catalogue instead of a local map, so a method added to the
  // catalogue is labelled correctly here without touching this file.
  return paymentMethodLabel(method, isRtl ? "ar" : "en");
}
