/**
 * /milling/intake — استلام وفواتير (كاونتر المطحنة ونقطة الخدمة الموحدة).
 *
 * العميل + الحبوب (أنواع متعددة) + الأكياس + الوزن (من الميزان)
 * + أجرة الطحن حسب وحدة الخدمة (كيس أو كجم) + الخصم + طريقة الدفع + المدفوع/الآجل
 * = سند استلام واحد + فاتورة مبيعات رسمية في نفس المعاملة الفورية.
 */
import { createFileRoute, useSearch, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef } from "react";
import {
  Scale,
  CheckCircle2,
  ReceiptText,
  Search,
  FileText,
  Clock,
  Sparkles,
  ChevronLeft,
  ChevronDown,
  X,
  UserPlus,
  Printer,
  Share2,
  Check,
  CreditCard,
  Banknote,
  AlertCircle,
  Phone,
  Wallet,
  Percent,
  StickyNote,
  RefreshCw,
  ArrowRight,
  Plus,
  Trash2,
  Wheat,
  Coins,
  BadgePercent,
  ShoppingBag,
  Layers,
  Pencil,
  History,
  Calendar,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { PartyPicker } from "@/components/commerce/party-picker";
import { fetchMillingCustomers, MILLING_CUSTOMERS_QUERY_KEY } from "@/lib/milling/customers";
import { saveMillingHandoff, showMillingNextStepToast } from "@/lib/milling/handoff";
import { useI18n } from "@/lib/i18n";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { getUnifiedPrintSettings, printUnifiedDocument, type PrintRequest } from "@/lib/printing";
import { DocumentShareDialog } from "@/components/communication/document-share-dialog";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { InvoiceEditConfirmDialog } from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { supabase } from "@/integrations/supabase/client";
import {
  createMillingServiceDocument,
  createMillingServiceDocumentMulti,
  executeUpdateMillingIntake,
  getMillingIntakeEditContext,
  fetchGrainItems,
  fetchServiceItem,
  fetchCustodyBalances,
  fetchMillingServiceDocument,
  fetchMillingDocumentDetails,
  buildMillingDocumentUnifiedDoc,
  type MillingServiceDocumentCreated,
  type ProductOption,
  type MillingServiceDocument,
  type MillingDocumentDetails,
} from "@/lib/milling";
import { PaymentPanel, usePaymentPanel } from "@/components/payments/payment-panel";
import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PaymentSplitCatalogDialog, type PaymentSplitTender } from "@/components/ui/payment-method";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  getPaymentMethodDefinition,
  toLegacyPaymentValue,
  paymentMethodLabel,
} from "@/lib/payments/payment-methods";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useCompanyBankAccounts } from "@/hooks/use-company-bank-accounts";
import { QUERY_KEYS } from "@/lib/query-keys";
import { MillingDocumentWorkflow } from "@/components/milling/milling-document-workflow";
import {
  MillingPanel,
  MillingSectionTitle,
  MillingField,
  MillingInput,
  MillingSelect,
  MillingTextarea,
  Pill,
  Mono,
  MillingEmpty,
  fmtNum,
} from "@/components/milling/milling-ui";
import { getCompanyCurrencySymbol } from "@/lib/format";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import {
  PosLabeledField,
  POS_FIELD_CLASS,
  POS_FIELD_EMPHASIS_CLASS,
} from "@/components/commerce/pos-labeled-field";
import { cn } from "@/lib/utils";
import { useMillingCostsSettings } from "@/hooks/use-milling-costs-settings";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { DueReminderControl } from "@/components/payment-reminders/due-reminder-control";
import { persistDueReminderAfterSave } from "@/lib/payment-reminders/persist";
import type { DueReminderDraft } from "@/lib/payment-reminders/schedule";

export const Route = createFileRoute("/_app/milling/intake")({
  validateSearch: (search: Record<string, unknown>): { docId?: string; editId?: string } => ({
    docId: typeof search.docId === "string" ? search.docId : undefined,
    editId: typeof search.editId === "string" ? search.editId : undefined,
  }),
  head: () => ({ meta: [{ title: "استلام وفواتير — فورتكس ERP" }] }),
  component: MillingIntakePage,
});

interface CustomerOption {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  credit_limit?: number | null;
  is_system?: boolean | null;
}

interface WarehouseOption {
  id: string;
  name_ar: string | null;
  name: string;
  is_default?: boolean;
}

function MillingIntakePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const canEditMilling = hasRole("accountant");
  const { docId: initialDocId, editId } = useSearch({ from: "/_app/milling/intake" });
  const isEditMode = Boolean(editId);

  const currencySymbol = useMemo(() => getCompanyCurrencySymbol(), []);
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const { lang } = useI18n();

  // الحقول الأساسية — تبدأ فارغة لتفادي إزعاج الـ 0
  const [customerId, setCustomerId] = useState("");
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [documentDate, setDocumentDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [showAdditionalFields, setShowAdditionalFields] = useState(false);
  /** تذكير موعد سداد متبقي الأجور — يُحفظ بعد إصدار فاتورة الأجور فقط. */
  const [dueReminder, setDueReminder] = useState<DueReminderDraft | null>(null);

  // حالة التعديل وسجل المراجعات
  const [editReason, setEditReason] = useState("");
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [revisionsDrawerOpen, setRevisionsDrawerOpen] = useState(false);
  const [hydratedEditId, setHydratedEditId] = useState<string | null>(null);

  /**
   * أسطر الاستلام: نوع حبوب مستقل لكل سطر (بر 50كجم ×10 + بر 25كجم ×10 + ...)
   * تبدأ فارغة وتضاف عبر شريط البحث السريع والبنود كفاتورة المشتريات.
   */
  const [lines, setLines] = useState<{ itemId: string; bags: string; kg: string }[]>([]);

  // شريط البحث السريع عن صنف الحبوب
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlightIndex, setSearchHighlightIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchDropdownRef = useRef<HTMLDivElement | null>(null);
  const bagsInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const kgInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  // الفاتورة والمالية
  const [feePerUnit, setFeePerUnit] = useState<string>("");
  const [servicePrice, setServicePrice] = useState("");
  const [discount, setDiscount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [paid, setPaid] = useState("");
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [splitPayments, setSplitPayments] = useState<PaymentSplitTender[]>([]);
  const splitConfirmedRef = useRef(false);
  const millingSplitNavRef = useRef<HTMLDivElement | null>(null);
  /**
   * تعبئة تلقائية للمبلغ المستلم: يتبع صافي الفاتورة لحظياً حتى يعدّله المستخدم يدوياً،
   * ويعود للتبعية التلقائية عند بدء عملية جديدة أو التحول للطريقة الآجلة.
   */
  const [paidAuto, setPaidAuto] = useState(true);

  // المستند والطباعة
  const [createdDocument, setCreatedDocument] = useState<MillingServiceDocumentCreated | null>(
    null,
  );
  const [activeDetails, setActiveDetails] = useState<MillingDocumentDetails | null>(null);
  const [printDoc, setPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [quickReceiptOpen, setQuickReceiptOpen] = useState(false);
  const [savedIntakeGrains, setSavedIntakeGrains] = useState<
    Array<{ name: string; bags: number; bagSizeKg: number | null; weightKg: number }>
  >([]);
  const [savedTotals, setSavedTotals] = useState<{
    subtotal: number;
    discount: number;
    total: number;
    paid: number;
    advanceApplied?: number;
    remaining: number;
    /** لقطة بند الأجور وطريقة الدفع ورصيد العميل بعد العملية — لرسائل المشاركة. */
    serviceName?: string;
    feeQuantity?: number;
    feeUnit?: string;
    feeUnitPrice?: number;
    paymentMethod?: string;
    customerBalanceAfter?: number;
  } | null>(null);
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [quickGrainDialogOpen, setQuickGrainDialogOpen] = useState(false);

  const { activeCashboxes, defaultCashbox } = useCashboxes();
  const {
    banks: companyBanks,
    wallets: companyWallets,
    defaultBank,
    defaultWallet,
  } = useCompanyBankAccounts();

  // استعلام العملاء مع الهاتف والرصيد
  const customers = useQuery({
    // العميل النقدي مستبعد من المطحنة — الأمانات تُسجَّل دائماً باسم عميل محدد.
    queryKey: MILLING_CUSTOMERS_QUERY_KEY,
    queryFn: async () => (await fetchMillingCustomers()) as CustomerOption[],
  });

  // استعلام المستودعات
  const warehouses = useQuery({
    queryKey: ["milling", "warehouses"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouses")
        .select("id, name, name_ar, is_default")
        .eq("is_active", true)
        .order("is_default", { ascending: false });
      if (error) throw error;
      return (data ?? []) as WarehouseOption[];
    },
  });

  // تحديد المستودع الافتراضي تلقائياً (عند الإنشاء فقط)
  useEffect(() => {
    if (warehouseId || isEditMode) return;
    const list = warehouses.data ?? [];
    const preferred = list.find((w) => w.is_default) ?? list[0];
    if (preferred) setWarehouseId(preferred.id);
  }, [warehouses.data, warehouseId, isEditMode]);

  // استعلام أصناف الحبوب الخام
  const grainItems = useQuery({
    queryKey: ["milling", "grain-items"],
    queryFn: fetchGrainItems,
  });

  // استعلام صنف خدمة أجور الطحن
  const serviceItem = useQuery({
    queryKey: ["milling", "service-item"],
    queryFn: fetchServiceItem,
  });

  const serviceUnit = useMemo(() => {
    const shortName = serviceItem.data?.base_unit?.short_name ?? "";
    const unitName = `${serviceItem.data?.base_unit?.name_ar ?? ""} ${serviceItem.data?.base_unit?.name ?? ""}`;
    const bagUnit = /bag|sack|كيس|جوال/i.test(`${shortName} ${unitName}`);
    const kgUnit = /\bkg\b|كجم|كغ|كيلو|kilogram/i.test(`${shortName} ${unitName}`);
    return {
      basis: bagUnit || !kgUnit ? ("PER_BAG" as const) : ("PER_KG" as const),
      recognized: bagUnit || kgUnit,
    };
  }, [serviceItem.data]);

  const [billingBasisOverride, setBillingBasisOverride] = useState<"PER_BAG" | "PER_KG" | null>(
    null,
  );
  const billingBasis = billingBasisOverride ?? serviceUnit.basis;
  const billingUnitLabel = billingBasis === "PER_BAG" ? "كيس" : "كجم";

  // ضبط السعر الافتراضي من سعر البيع في صنف الخدمة لكل وحدة فوترة (عند الإنشاء فقط).
  useEffect(() => {
    if (isEditMode) return;
    if (!feePerUnit && serviceItem.data) {
      const defaultRate = Number(serviceItem.data.sale_price || 0);
      if (defaultRate > 0) setFeePerUnit(String(defaultRate));
    }
  }, [serviceItem.data, feePerUnit, isEditMode]);

  // سياق التعديل لسند الاستلام وأجور الطحن
  const editContextQuery = useQuery({
    queryKey: ["milling", "intake-edit-context", editId],
    queryFn: () => getMillingIntakeEditContext(editId!),
    enabled: Boolean(editId && canEditMilling),
  });

  useEffect(() => {
    if (!editId) {
      setHydratedEditId(null);
      setBillingBasisOverride(null);
      setEditReason("");
      setEditConfirmOpen(false);
    }
  }, [editId]);

  useEffect(() => {
    const ctx = editContextQuery.data;
    if (!editId || !ctx || hydratedEditId === editId) return;
    const doc = ctx.document;
    const inv = ctx.invoice;

    setCustomerId(doc.customer_id || "");
    setWarehouseId(doc.warehouse_id || "");
    const rawDate = (inv?.sale_date || doc.received_at || todayKey()).slice(0, 10);
    setDocumentDate(rawDate);

    const nextLines = (ctx.grains ?? []).map((g) => ({
      itemId: g.item_id,
      bags: Number(g.bags_in || 0) > 0 ? String(Number(g.bags_in)) : "",
      kg: Number(g.kg_in || 0) > 0 ? String(Number(g.kg_in)) : "",
    }));
    setLines(nextLines);

    const basis =
      doc.billing_basis === "PER_BAG"
        ? ("PER_BAG" as const)
        : doc.billing_basis === "PER_KG"
          ? ("PER_KG" as const)
          : null;
    setBillingBasisOverride(basis);

    const resolvedBasis = basis ?? serviceUnit.basis;
    const bagsSum = nextLines.reduce((s, l) => s + (Number(l.bags) || 0), 0);
    const kgSum = nextLines.reduce((s, l) => s + (Number(l.kg) || 0), 0);
    const billedQty = resolvedBasis === "PER_BAG" ? bagsSum : kgSum;
    const rate = Number(doc.fee_per_unit ?? 0);
    const invSubtotal = Number(inv?.subtotal ?? 0);
    if (rate > 0) {
      setFeePerUnit(String(rate));
    } else if (invSubtotal > 0 && billedQty > 0) {
      setFeePerUnit(String(Math.round((invSubtotal / billedQty) * 10000) / 10000));
    } else {
      setFeePerUnit("");
    }
    const expectedSubtotal = billedQty * rate;
    if (invSubtotal > 0 && (rate <= 0 || Math.abs(invSubtotal - expectedSubtotal) > 0.01)) {
      setServicePrice(String(invSubtotal));
    } else {
      setServicePrice("");
    }

    const disc = Number(inv?.discount ?? 0);
    setDiscount(disc > 0 ? String(disc) : "");

    const cleanNote = String(inv?.note || "")
      .replace(/\s*—?\s*\[تسوية تلقائية من الرصيد الدائن:[^\]]+\]/g, "")
      .trim();
    setNotes(cleanNote);

    const pm = String(inv?.payment_method || "cash");
    setPaymentMethod(pm);
    setSettlement({
      method: pm,
      paymentMethodId: inv?.payment_method_id || pm,
      cashboxId: inv?.cashbox_id || null,
      bankAccountId: inv?.bank_account_id || null,
      reference: inv?.payment_reference || null,
    });

    if (pm === "split" && Array.isArray(ctx.paymentSplits) && ctx.paymentSplits.length > 0) {
      setSplitPayments(
        ctx.paymentSplits.map((s: any) => ({
          method: s.method || s.payment_method || "cash",
          amount: Number(s.amount || 0),
          payment_method_id: s.payment_method_id || s.method || s.payment_method || "cash",
          cashboxId: s.cashbox_id || null,
          bankAccountId: s.bank_account_id || null,
          reference: s.reference_no || s.reference || undefined,
        })),
      );
    } else {
      setSplitPayments([]);
    }

    const cashPaidVal = Math.max(0, Number(inv?.paid ?? 0) - Number(inv?.advance_applied ?? 0));
    setPaidAuto(false);
    setPaid(pm === "credit" ? "" : String(cashPaidVal));
    if (cleanNote || disc > 0) setShowAdditionalFields(true);
    setHydratedEditId(editId);
  }, [editId, editContextQuery.data, hydratedEditId, serviceUnit.basis]);

  const effectiveCustomers = useMemo(() => {
    const base = customers.data ?? [];
    const doc = editContextQuery.data?.document;
    if (!isEditMode || !doc?.customer_id || base.some((c) => c.id === doc.customer_id)) {
      return base;
    }
    return [
      ...base,
      {
        id: doc.customer_id,
        name: doc.customer_name || "عميل غير نشط",
        phone: doc.customer_phone ?? null,
        balance: 0,
        credit_limit: null,
        is_system: false,
      },
    ];
  }, [customers.data, isEditMode, editContextQuery.data]);

  // While editing, the intake's original debt is still inside the customer's
  // balance; the payment rules subtract it (and allow edits that do not raise
  // the debt even when the customer is already above the credit limit).
  const editBaseline = useMemo(() => {
    const doc = editContextQuery.data?.document;
    if (!isEditMode || !doc?.customer_id) return null;
    return {
      customerId: doc.customer_id as string,
      ledgerDebit: Number(editContextQuery.data?.invoiceNetLedgerDebit ?? 0),
    };
  }, [isEditMode, editContextQuery.data]);

  const selectedCustomer = useMemo(
    () => effectiveCustomers.find((c) => c.id === customerId),
    [effectiveCustomers, customerId],
  );

  const effectiveWarehouses = useMemo(() => {
    const base = warehouses.data ?? [];
    const doc = editContextQuery.data?.document;
    if (!isEditMode || !doc?.warehouse_id || base.some((w) => w.id === doc.warehouse_id)) {
      return base;
    }
    return [
      ...base,
      {
        id: doc.warehouse_id,
        name: doc.warehouse_name || "مستودع غير نشط",
        name_ar: doc.warehouse_name || "مستودع غير نشط",
        is_default: false,
      },
    ];
  }, [warehouses.data, isEditMode, editContextQuery.data]);

  const effectiveGrainItems = useMemo(() => {
    const base = grainItems.data ?? [];
    const ctxGrains = editContextQuery.data?.grains ?? [];
    if (!isEditMode || ctxGrains.length === 0) return base;
    const existingIds = new Set(base.map((g) => g.id));
    const missing: ProductOption[] = [];
    for (const g of ctxGrains) {
      if (!existingIds.has(g.item_id)) {
        existingIds.add(g.item_id);
        missing.push({
          id: g.item_id,
          sku: g.sku || "",
          name: g.item_name || "صنف حبوب",
          name_ar: g.item_name || "صنف حبوب",
          item_class: "RAW_MATERIAL",
          sale_price: 0,
          package_weight_kg: g.package_weight_kg ? Number(g.package_weight_kg) : null,
        });
      }
    }
    return missing.length > 0 ? [...base, ...missing] : base;
  }, [grainItems.data, isEditMode, editContextQuery.data]);

  /**
   * سند استلام عيني: بعد نقل الأجور والدفع إلى شاشة طحن الحبوب يسجّل هذا السند العميل
   * والكميات فقط. في التعديل يتبع السند نوعه المحفوظ (سند قديم بفاتورة يبقى بفاتورته).
   */
  const millingCostsSettings = useMillingCostsSettings();
  const feeStage = millingCostsSettings.data?.feeStage ?? "milling";
  const receiptOnlyMode = isEditMode
    ? Boolean(editContextQuery.data && !editContextQuery.data.invoice)
    : feeStage === "milling";

  const editMode = editContextQuery.data?.editMode ?? (isEditMode ? "full" : undefined);
  const isFeeOnlyEdit = isEditMode && editMode === "fee_only";
  const custodyLockedReasons = editContextQuery.data?.custodyLockedReasons ?? [];
  const editBlockers = editContextQuery.data?.blockers ?? [];
  const isEditBlocked = isEditMode && editBlockers.length > 0;
  const isEditLoadingOrWaiting =
    isEditMode &&
    (editContextQuery.isLoading || (editContextQuery.isSuccess && hydratedEditId !== editId));

  // رصيد حبوب العميل
  const balances = useQuery({
    queryKey: ["milling", "balances", customerId, warehouseId],
    queryFn: () => fetchCustodyBalances(customerId || undefined, warehouseId || undefined),
    enabled: Boolean(customerId && warehouseId),
  });

  // فتح مستند تلقائياً إذا كان ممرراً عبر الرابط ?docId=
  const loadedDocQuery = useQuery({
    queryKey: ["milling", "single-doc", initialDocId],
    queryFn: () => (initialDocId ? fetchMillingDocumentDetails(initialDocId) : null),
    enabled: Boolean(initialDocId),
  });

  useEffect(() => {
    if (loadedDocQuery.data) {
      const d = loadedDocQuery.data;
      setCreatedDocument({
        document_id: d.id,
        document_number: d.document_number,
        invoice_id: d.sales_invoice_id,
        invoice_number: d.sales_invoices?.invoice_number || "—",
      });
      setActiveDetails(d);
      setPrintDoc(buildMillingDocumentUnifiedDoc(d, "intake"));
    }
  }, [loadedDocQuery.data]);

  // إغلاق قائمة البحث عند النقر خارجها
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        searchDropdownRef.current &&
        !searchDropdownRef.current.contains(e.target as Node) &&
        searchInputRef.current &&
        !searchInputRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // تصفية أصناف الحبوب للبحث التسامحي
  const filteredGrains = useMemo(() => {
    const items = grainItems.data ?? [];
    const q = searchQuery.trim();
    if (!q) return items;
    return items.filter((item) =>
      fuzzyMatch(`${item.name_ar || ""} ${item.name || ""} ${item.sku || ""}`, q),
    );
  }, [grainItems.data, searchQuery]);

  function handlePickGrain(grain: ProductOption) {
    setServicePrice("");
    const newIdx = lines.length;
    setLines((prev) => [...prev, { itemId: grain.id, bags: "", kg: "" }]);
    setSearchQuery("");
    setSearchOpen(false);
    setTimeout(() => {
      const el = bagsInputRefs.current.get(newIdx);
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
  }

  function removeLine(idx: number) {
    setServicePrice("");
    setLines((ls) => ls.filter((_, i) => i !== idx));
  }

  /**
   * تغيير الأكياس لسطر — أي تعديل على الكميات يلغي أي تجاوز يدوي سابق
   * لإجمالي الأجور، ويعبّئ الوزن الصافي تلقائياً من سعة العبوة المسجلة
   * على المنتج (كيس 50 كجم × 10 كيس = 500 كجم) — وقابل للتعديل.
   */
  function setLineBags(idx: number, v: string) {
    setServicePrice("");
    const b = Number(v) || 0;
    setLines((current) =>
      current.map((line, index) => {
        if (index !== idx) return line;
        const item = effectiveGrainItems.find((g: ProductOption) => g.id === line.itemId);
        const unit = Number(item?.package_weight_kg ?? 0);
        const autoKg = b > 0 && unit > 0 ? String(b * unit) : line.kg;
        return { ...line, bags: v, kg: autoKg };
      }),
    );
  }

  /** تعديل الوزن يدوياً لسطر (من الميزان) — يبقى كما أدخله دون الكتابة فوقه */
  function setLineKg(idx: number, v: string) {
    setServicePrice("");
    setLines((current) =>
      current.map((line, index) => (index === idx ? { ...line, kg: v } : line)),
    );
  }

  // إجماليات العملية (كل الأسطر) — الأكياس والوزن
  const totalBags = useMemo(() => lines.reduce((s, l) => s + (Number(l.bags) || 0), 0), [lines]);
  const totalKg = useMemo(() => lines.reduce((s, l) => s + (Number(l.kg) || 0), 0), [lines]);
  const billedQuantity = billingBasis === "PER_BAG" ? totalBags : totalKg;

  // الحسابات المالية اللحظية (نمط الكاشير POS) — الإجمالي على مستوى العملية
  const currentSubtotal = useMemo(() => {
    if (servicePrice !== "") return Number(servicePrice) || 0;
    const rate = Number(feePerUnit) || 0;
    return billedQuantity > 0 ? billedQuantity * rate : 0;
  }, [servicePrice, feePerUnit, billedQuantity]);

  const currentDiscount = Number(discount) || 0;
  const discountInvalid = currentDiscount > 0 && currentDiscount >= currentSubtotal;
  const grandTotal = Math.max(0, currentSubtotal - currentDiscount);
  const paymentSplits = splitPayments;
  const splitInitialLines = useMemo(
    () =>
      splitPayments.map((split, index) => ({
        key: `${split.payment_method_id}-${index}`,
        methodId: split.payment_method_id,
        amount: String(split.amount),
        reference: split.reference,
        cashboxId: split.cashboxId ?? undefined,
        bankAccountId: split.bankAccountId ?? undefined,
        autoAmount: split.autoAmount,
      })),
    [splitPayments],
  );

  const payment = usePaymentPanel({
    total: grandTotal,
    state: { method: paymentMethod, paidRaw: paid, customerId },
    customers: effectiveCustomers,
    editBaseline,
  });
  const isCredit = payment.isCredit;
  // المدفوع الفعلي = النقد المحصَّل + ما يُسوّى تلقائياً من الرصيد الدائن للعميل.
  // الخادم يستقبل النقد فقط ويطبّق الرصيد الدائن بنفسه (نفس عقد فاتورة المبيعات)،
  // وإلا قُيِّد الرصيد الدائن كأنه نقد دخل الصندوق.
  const splitCashPaid = splitCashTenderTotal(paymentSplits);
  const splitPayment = usePaymentPanel({
    total: grandTotal,
    state: { method: "split", paidRaw: String(splitCashPaid), customerId },
    customers: effectiveCustomers,
    splitLines: paymentSplits.map((line) => ({
      methodId: line.payment_method_id,
      legacyValue: line.method,
      amount: line.amount,
    })),
    editBaseline,
  });
  const activePayment = paymentMethod === "split" ? splitPayment : payment;
  const currentPaid = activePayment.paid;
  const advanceApplied = activePayment.advanceApplied;
  const cashPaid = Math.max(0, Math.round((currentPaid - advanceApplied) * 100) / 100);
  const remainingDue = activePayment.remaining;

  // مساعدة سريعة لتسديد كامل المبلغ أو جعله آجلاً
  function handlePayFull() {
    setPaid(String(grandTotal));
    if (paymentMethod === "credit") setPaymentMethod("cash");
  }

  function handleSetFullCredit() {
    setPaymentMethod("credit");
    setPaid("");
    setPaidAuto(true);
  }

  const isOverpaid = !isCredit && currentPaid > grandTotal;

  // التعبئة التلقائية: حقل المدفوع يملأ فوراً بصافي الفاتورة عند تغيّره (غير آجل)
  useEffect(() => {
    if (isCredit) return;
    if (paidAuto) setPaid(grandTotal > 0 ? String(grandTotal) : "");
  }, [grandTotal, isCredit, paidAuto]);

  const validLineCount = useMemo(
    () =>
      lines.filter((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0))
        .length,
    [lines],
  );

  const canSubmit = Boolean(
    customerId &&
    warehouseId &&
    validLineCount > 0 &&
    (isEditMode || !millingCostsSettings.isLoading) &&
    (receiptOnlyMode ||
      (Boolean(serviceItem.data?.id) &&
        billedQuantity > 0 &&
        currentSubtotal > 0 &&
        !discountInvalid &&
        activePayment.isPayable)) &&
    (!isEditMode ||
      (canEditMilling &&
        hydratedEditId === editId &&
        !isEditBlocked &&
        !editContextQuery.isLoading &&
        !editContextQuery.isError)),
  );

  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editId) throw new Error("معرف السند مفقود.");
      if (!receiptOnlyMode && !activePayment.isPayable)
        throw new Error(activePayment.blockingReason ?? "بيانات الدفع غير صالحة.");
      return executeUpdateMillingIntake(editId, {
        receiptOnly: receiptOnlyMode,
        customerId,
        warehouseId,
        grains: lines
          .filter((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0))
          .map((l) => ({
            itemId: l.itemId,
            bags: Number(l.bags) || 0,
            kg: Number(l.kg) || 0,
          })),
        serviceItemId: serviceItem.data?.id ?? "",
        serviceTotal: currentSubtotal,
        billingBasis,
        feeQuantity: billedQuantity,
        discount: currentDiscount,
        paymentMethod: toLegacyPaymentValue(paymentMethod),
        cashboxId: settlement.cashboxId ?? null,
        bankAccountId: settlement.bankAccountId ?? null,
        paymentMethodId: paymentMethod === "split" ? null : (settlement.paymentMethodId ?? null),
        paymentReference: settlement.reference ?? null,
        paid: cashPaid,
        paymentSplits: paymentMethod === "split" ? paymentSplits : null,
        notes: notes.trim() || undefined,
        documentDate,
        editReason: editReason.trim(),
        expectedRevision: Number(editContextQuery.data?.document?.revision_count ?? 1),
      });
    },
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر حفظ تعديل سند الاستلام.");
        return;
      }
      setEditConfirmOpen(false);
      setEditReason("");
      toast.success(
        `تم تعديل سند الاستلام ${res.data?.documentNumber ?? ""} (v${res.data?.revisionNumber ?? ""}) بنجاح.`,
      );
      void qc.invalidateQueries({ queryKey: ["milling"] });
      void qc.invalidateQueries({ queryKey: ["milling-records-list"] });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.invoices });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.customers });
      void qc.invalidateQueries({ queryKey: ["sales"] });
      void qc.invalidateQueries({ queryKey: ["customers"] });
      void navigate({ to: "/milling/records" });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  const submit = useMutation({
    mutationFn: async () => {
      if (!receiptOnlyMode && !activePayment.isPayable)
        throw new Error(activePayment.blockingReason ?? "بيانات الدفع غير صالحة.");
      return createMillingServiceDocumentMulti({
        receiptOnly: receiptOnlyMode,
        customerId,
        warehouseId,
        grains: lines
          .filter((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0))
          .map((l) => ({
            itemId: l.itemId,
            bags: Number(l.bags) || 0,
            kg: Number(l.kg) || 0,
          })),
        serviceItemId: serviceItem.data?.id ?? "",
        serviceTotal: currentSubtotal,
        billingBasis,
        feeQuantity: billedQuantity,
        discount: currentDiscount,
        paymentMethod: toLegacyPaymentValue(paymentMethod),
        cashboxId: settlement.cashboxId ?? null,
        bankAccountId: settlement.bankAccountId ?? null,
        paymentMethodId: paymentMethod === "split" ? null : (settlement.paymentMethodId ?? null),
        paymentReference: settlement.reference ?? null,
        paid: cashPaid,
        paymentSplits: paymentMethod === "split" ? paymentSplits : null,
        notes: notes.trim() || undefined,
        documentDate,
      });
    },
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر تسجيل الاستلام.");
        return;
      }
      const created = res.data ?? null;
      setCreatedDocument(created);

      // إشعار الانتقال إلى الطحن (دقيقتان): يجهّز شاشة الطحن بنفس العميل والمستودع
      // والأصناف المستلمة وكمياتها. تُلتقط القيم الآن قبل تفريغ حقول الاستلام.
      const handoffCustomerId = customerId;
      const handoffWarehouseId = warehouseId;
      const handoffLines = lines
        .filter((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0))
        .map((l) => ({ itemId: l.itemId, bags: Number(l.bags) || 0, kg: Number(l.kg) || 0 }));
      const handoffCustomerName = selectedCustomer?.name ?? "";
      showMillingNextStepToast({
        id: `milling-intake-next:${created?.document_id ?? Date.now()}`,
        title: "تم استلام الحبوب بنجاح",
        details: [
          handoffCustomerName ? `العميل: ${handoffCustomerName}` : null,
          created?.document_number ? `سند ${created.document_number}` : null,
          handoffLines.length > 0
            ? `${handoffLines.length} ${handoffLines.length === 1 ? "صنف" : "أصناف"}`
            : null,
          receiptOnlyMode ? "الأجور عند الطحن" : "صدرت فاتورة الأجور",
        ],
        actionLabel: "الانتقال إلى الطحن",
        onAction: () => {
          const handoff = saveMillingHandoff({
            target: "milling",
            customerId: handoffCustomerId,
            warehouseId: handoffWarehouseId,
            lines: handoffLines,
          });
          void navigate({
            to: "/milling/milling",
            search: {
              customerId: handoffCustomerId,
              warehouseId: handoffWarehouseId,
              handoff,
            } as any,
          });
        },
      });

      // التقاط تفاصيل وأسماء الحبوب المستلمة قبل تفريغ الحقول لضمان ظهورها في رسائل الواتساب
      const grainLinesSnapshot = lines
        .filter((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0))
        .map((l) => {
          const item = (grainItems.data ?? []).find((g: ProductOption) => g.id === l.itemId);
          return {
            name: item?.name_ar || item?.name || "حبوب",
            bags: Number(l.bags) || 0,
            bagSizeKg: item?.package_weight_kg ? Number(item.package_weight_kg) : null,
            weightKg: Number(l.kg) || 0,
          };
        });
      setSavedIntakeGrains(grainLinesSnapshot);
      setSavedTotals(
        receiptOnlyMode
          ? { subtotal: 0, discount: 0, total: 0, paid: 0, advanceApplied: 0, remaining: 0 }
          : {
              subtotal: currentSubtotal,
              discount: currentDiscount,
              total: grandTotal,
              paid: res.data?.paid ?? currentPaid,
              advanceApplied: res.data?.advance_applied ?? advanceApplied,
              remaining: res.data?.remaining ?? remainingDue,
              serviceName: serviceItem.data?.name_ar || serviceItem.data?.name || "أجور الطحن",
              feeQuantity: billedQuantity,
              feeUnit: billingBasis === "PER_KG" ? "كجم" : undefined,
              feeUnitPrice:
                billedQuantity > 0 ? Math.round((currentSubtotal / billedQuantity) * 100) / 100 : 0,
              paymentMethod: paymentSplits.length > 1 ? "split" : paymentMethod,
              // رصيد العميل بعد الفاتورة (يشمل الآجل الجديد وما سُوّي من رصيده الدائن).
              customerBalanceAfter: selectedCustomer ? payment.projectedBalance : undefined,
            },
      );

      // تذكير استحقاق متبقي الأجور: يُربط بفاتورة الأجور ومرجعه سند الاستلام.
      const reminderDraft = dueReminder;
      setDueReminder(null);
      if (reminderDraft && !receiptOnlyMode) {
        void persistDueReminderAfterSave({
          draft: reminderDraft,
          salesInvoiceId: created?.invoice_id,
          remaining: Number(res.data?.remaining ?? remainingDue),
          sourceKind: "milling",
          sourceDocumentId: created?.document_id ?? null,
          sourceDocumentNumber: created?.document_number ?? null,
          isRtl: true,
          queryClient: qc,
        });
      }

      // تحميل التفاصيل فوراً لتجهيز الفاتورة الفاخرة للطباعة والمشاركة
      if (created?.document_id) {
        try {
          const details = await fetchMillingDocumentDetails(created.document_id);
          if (details) {
            setActiveDetails(details);
            const uDoc = buildMillingDocumentUnifiedDoc(details, "intake");
            setPrintDoc(uDoc);

            const printSettings = getUnifiedPrintSettings();
            const printOverride = printSettings.overrides.mill_document;
            const printBehavior = printOverride?.behavior ?? printSettings.behavior;

            const printRequest: PrintRequest = {
              documentType: "mill_document",
              rtl: true,
              templateId: printOverride?.templateId || "milling-thermal",
              paperId: printOverride?.paperId || "thermal-80",
              method: printOverride?.method || "thermal",
              doc: uDoc,
            };

            // إيصال الاستلام السريع هو تجربة التسليم الأساسية. لا نفتح الفاتورة
            // الرسمية تلقائياً إلا عند تفعيل المعاينة أو الطباعة صراحةً.
            if (!printSettings.showQuickReceipt) {
              if (
                printBehavior === "direct" ||
                (printBehavior === "default" && !printSettings.preview)
              ) {
                void printUnifiedDocument(printRequest);
              } else if (printBehavior !== "off" && printSettings.preview) {
                setPrintModalOpen(true);
              }
            }
          }
        } catch (e) {
          console.error("Failed to load details for printing:", e);
        }
      }

      // إظهار سند سريع بعد الحفظ: تفاصيل العميل + أزرار الطباعة والإرسال.
      // إعدادات الطباعة لا تلغي هذا السند؛ فهي تتحكم بالطباعة التلقائية فقط.
      if (getUnifiedPrintSettings().showQuickReceipt) setQuickReceiptOpen(true);

      // تفريغ حقول العملية لتجهيز الاستلام التالي
      setLines([]);
      setSearchQuery("");
      setNotes("");
      setPaid("");
      setSplitPayments([]);
      setPaymentMethod("cash");
      setPaidAuto(true);
      setDiscount("");

      void qc.invalidateQueries({ queryKey: ["milling"] });
      // أرصدة الحبوب تُعاد جلبها فوراً حتى للاستعلامات غير النشطة (شاشة الطحن)
      // لتظهر الحبوب المستلمة مباشرة عند اختيار العميل هناك.
      void qc.invalidateQueries({ queryKey: ["milling", "balances"], refetchType: "all" });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  const effectiveIntakeGrainLines = useMemo(() => {
    if (activeDetails?.intakeGrains?.length) {
      return activeDetails.intakeGrains.map((g) => ({
        name: g.nameAr || "حبوب",
        bags: Number(g.bagsReceived) || 0,
        bagSizeKg: g.packageWeightKg ?? null,
        weightKg: Number(g.kgReceived) || 0,
      }));
    }
    return savedIntakeGrains;
  }, [activeDetails, savedIntakeGrains]);

  const effectiveGrainTypeName = useMemo(() => {
    if (effectiveIntakeGrainLines.length === 1) {
      return effectiveIntakeGrainLines[0].name;
    }
    if (effectiveIntakeGrainLines.length > 1) {
      return effectiveIntakeGrainLines
        .map((g) => g.name)
        .filter(Boolean)
        .join("، ");
    }
    return "";
  }, [effectiveIntakeGrainLines]);

  const effectiveFinancials = useMemo(() => {
    const inv = activeDetails?.sales_invoices;
    if (inv) {
      const subtotal = Number(inv.subtotal ?? inv.total ?? savedTotals?.subtotal ?? 0);
      const total = Number(inv.total ?? savedTotals?.total ?? 0);
      const paid = Number(inv.paid ?? savedTotals?.paid ?? 0);
      const remaining = Math.max(0, total - paid);
      return { subtotal, total, paid, remaining };
    }
    if (savedTotals) {
      return savedTotals;
    }
    return {
      subtotal: currentSubtotal,
      total: grandTotal,
      paid: currentPaid,
      remaining: remainingDue,
    };
  }, [activeDetails, savedTotals, currentSubtotal, grandTotal, currentPaid, remainingDue]);

  const intakeMillingContext = useMemo(() => {
    return {
      stage: "intake" as const,
      ticketNumber: createdDocument?.document_number,
      invoiceNumber: createdDocument?.invoice_number,
      date: new Date().toISOString(),
      status: "تم الاستلام",
      grainType: effectiveGrainTypeName || undefined,
      grainLines: effectiveIntakeGrainLines,
      bagCount: effectiveIntakeGrainLines.reduce((sum, g) => sum + g.bags, 0),
      totalWeightKg: effectiveIntakeGrainLines.reduce((sum, g) => sum + g.weightKg, 0),
      serviceLines:
        savedTotals && savedTotals.subtotal > 0
          ? [
              {
                name: savedTotals.serviceName || "أجور الطحن",
                quantity: savedTotals.feeQuantity ?? null,
                unit: savedTotals.feeUnit ?? null,
                unitPrice: savedTotals.feeUnitPrice ?? null,
                total: savedTotals.subtotal,
              },
            ]
          : undefined,
      subtotal: effectiveFinancials.subtotal,
      discount: savedTotals?.discount ?? 0,
      grandTotal: effectiveFinancials.total,
      paidAmount: effectiveFinancials.paid,
      advanceApplied: savedTotals?.advanceApplied ?? 0,
      remainingAmount: effectiveFinancials.remaining,
      paymentMethod: savedTotals?.paymentMethod ?? null,
    };
  }, [
    createdDocument,
    effectiveGrainTypeName,
    effectiveIntakeGrainLines,
    effectiveFinancials,
    savedTotals,
  ]);

  // رصيد العميل في الرسالة = رصيده بعد هذه الفاتورة، لا الرصيد المخزَّن قبلها.
  const shareCustomerBalance =
    savedTotals?.customerBalanceAfter ?? Number(selectedCustomer?.balance ?? 0);

  // إعادة ضبط الكاونتر لاستلام جديد
  function handleResetCounter() {
    setSavedIntakeGrains([]);
    setSavedTotals(null);
    setCreatedDocument(null);
    setActiveDetails(null);
    setPrintDoc(null);
    setQuickReceiptOpen(false);
    setShowWorkflow(false);
    setLines([]);
    setSearchQuery("");
    setNotes("");
    setPaid("");
    setPaidAuto(true);
    setDiscount("");
    setBillingBasisOverride(null);
    searchInputRef.current?.focus();
  }

  const handlePrimarySubmit = () => {
    if (!canSubmit) return;
    if (isEditMode) {
      setEditConfirmOpen(true);
    } else if (!submit.isPending) {
      submit.mutate();
    }
  };

  // اختصارات لوحة المفاتيح: Ctrl+Enter للحفظ، Alt+1 لسداد كامل، Alt+2 لتقييد آجل
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        handlePrimarySubmit();
      } else if (!receiptOnlyMode && e.altKey && (e.key === "1" || e.code === "Digit1")) {
        e.preventDefault();
        handlePayFull();
      } else if (!receiptOnlyMode && e.altKey && (e.key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        handleSetFullCredit();
      } else if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const isInput =
          target &&
          (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
        if (!isInput) {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    canSubmit,
    submit.isPending,
    editMutation.isPending,
    isEditMode,
    grandTotal,
    receiptOnlyMode,
  ]);

  const editBeforeSummary = useMemo(() => {
    const ctx = editContextQuery.data;
    const doc = ctx?.document;
    const inv = ctx?.invoice;
    const beforeBags = (ctx?.grains ?? []).reduce((s, g) => s + Number(g.bags_in || 0), 0);
    const beforeKg = (ctx?.grains ?? []).reduce((s, g) => s + Number(g.kg_in || 0), 0);
    const total = Number(inv?.total ?? 0);
    const paidVal = Number(inv?.paid ?? 0);
    return {
      partyName: doc?.customer_name || "—",
      date: (inv?.sale_date || doc?.received_at || "").slice(0, 10),
      paymentLabel: paymentMethodLabel(inv?.payment_method || "cash"),
      lineCount: ctx?.grains?.length ?? 0,
      bags: beforeBags,
      kg: beforeKg,
      subtotal: Number(inv?.subtotal ?? 0),
      discount: Number(inv?.discount ?? 0),
      total,
      paid: paidVal,
      remaining: Math.max(0, total - paidVal),
    };
  }, [editContextQuery.data]);

  const editAfterSummary = useMemo(
    () => ({
      partyName: selectedCustomer?.name || "—",
      date: documentDate,
      paymentLabel: paymentMethodLabel(paymentSplits.length > 1 ? "split" : paymentMethod),
      lineCount: validLineCount,
      bags: totalBags,
      kg: totalKg,
      subtotal: currentSubtotal,
      discount: currentDiscount,
      total: grandTotal,
      paid: currentPaid,
      remaining: remainingDue,
    }),
    [
      selectedCustomer,
      documentDate,
      paymentSplits.length,
      paymentMethod,
      validLineCount,
      totalBags,
      totalKg,
      currentSubtotal,
      currentDiscount,
      grandTotal,
      currentPaid,
      remainingDue,
    ],
  );

  return (
    <ModuleGuard moduleId="milling_operations">
      <div
        ref={formScopeRef}
        data-form-nav-scope
        className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain lg:overflow-hidden p-2 pb-app-safe sm:p-2.5 lg:pb-2.5 max-w-[1600px] w-full mx-auto"
      >
        {isEditMode && !canEditMilling ? (
          <div className="m-auto max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-3">
            <AlertCircle className="mx-auto size-8 text-rose-500" />
            <h3 className="text-base font-black text-foreground">صلاحية غير كافية للتعديل</h3>
            <p className="text-xs text-muted-foreground">
              تعديل سندات الاستلام وفواتير الأجور متاح فقط للمالك والمدير والمحاسب.
            </p>
            <Link
              to="/milling/records"
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground"
            >
              <ArrowRight className="size-3.5" />
              <span>العودة لسجلات المطحنة</span>
            </Link>
          </div>
        ) : isEditMode && editContextQuery.isError ? (
          <div className="m-auto max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-3">
            <AlertCircle className="mx-auto size-8 text-rose-500" />
            <h3 className="text-base font-black text-foreground">
              تعذر تحميل بيانات سند الاستلام للتعديل
            </h3>
            <p className="text-xs text-muted-foreground">
              {editContextQuery.error instanceof Error
                ? editContextQuery.error.message
                : "حدث خطأ أثناء جلب سياق السند من الخادم."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void editContextQuery.refetch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground cursor-pointer"
              >
                <RefreshCw className="size-3.5" />
                <span>إعادة المحاولة</span>
              </button>
              <Link
                to="/milling/records"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-4 py-2 text-xs font-bold text-foreground"
              >
                <ArrowRight className="size-3.5" />
                <span>العودة لسجلات المطحنة</span>
              </Link>
            </div>
          </div>
        ) : isEditLoadingOrWaiting ? (
          <div className="m-auto max-w-md rounded-2xl border border-border/80 bg-card p-8 text-center space-y-3 shadow-xs">
            <RefreshCw className="mx-auto size-8 animate-spin text-primary" />
            <h3 className="text-sm font-black text-foreground">
              جارٍ تحميل بيانات سند الاستلام والأجور...
            </h3>
            <p className="text-xs text-muted-foreground">
              يتم استرجاع بيانات العميل والحبوب والفاتورة وسجل المراجعات.
            </p>
          </div>
        ) : (
          <>
            {/* شريط وضع التعديل والحماية */}
            {isEditMode && (
              <div className="mb-2 shrink-0 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Pencil className="size-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-black text-foreground">
                    {isFeeOnlyEdit
                      ? "تعديل فاتورة أجور سند مطحنة:"
                      : receiptOnlyMode
                        ? "تعديل سند استلام:"
                        : "تعديل سند استلام وأجور:"}
                  </span>
                  <span className="font-mono font-bold text-primary bg-background/80 border border-primary/25 px-2 py-0.5 rounded-lg">
                    {editContextQuery.data?.document?.document_number || "..."}
                  </span>
                  <span className="font-mono font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-lg">
                    v{toSystemDigits(editContextQuery.data?.document?.revision_count ?? 1)}
                  </span>
                  {editContextQuery.data?.document?.last_edit_reason && (
                    <span className="text-[11px] text-amber-700 dark:text-amber-300">
                      آخر تعديل: {editContextQuery.data.document.last_edit_reason}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRevisionsDrawerOpen(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-bold text-foreground hover:bg-muted cursor-pointer"
                  >
                    <History className="size-3.5 text-primary" />
                    <span>سجل التعديلات</span>
                  </button>
                  <Link
                    to="/milling/records"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                  >
                    <span>إلغاء</span>
                  </Link>
                </div>
                {isFeeOnlyEdit && !isEditBlocked && (
                  <div className="w-full mt-1 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-sky-800 dark:text-sky-200 flex items-start gap-2">
                    <AlertCircle className="size-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                    <div className="space-y-0.5">
                      <span className="font-bold block">
                        تم طحن أو تسليم الحبوب — تعديل الأجور والدفع فقط (العميل والمستودع وأصناف
                        الحبوب مقفلة):
                      </span>
                      {custodyLockedReasons.map((reason, i) => (
                        <div key={i}>• {reason}</div>
                      ))}
                    </div>
                  </div>
                )}
                {editBlockers.length > 0 && (
                  <div className="w-full mt-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-rose-700 dark:text-rose-300 flex items-start gap-2">
                    <AlertCircle className="size-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <span className="font-bold block">التعديل مقفل لهذا السند:</span>
                      {editBlockers.map((b, i) => (
                        <div key={i}>• {b}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ─── الكاونتر الرئيسي: شبكة الاستلام (يمين) + السلة الثابتة (يسار) ─── */}
            <div className="grid grid-cols-1 gap-2.5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_330px] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_350px]">
              {/* الجانب الأيمن: استلام الحبوب وبيانات العميل والمستودع (7 أعمدة) */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة بطاقة استلام الحبوب */}
                <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex items-center gap-2">
                    <Scale className="size-4 text-primary" />
                    <h3 className="text-sm font-bold text-foreground">بيانات استلام حبوب العميل</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    {grainItems.data &&
                      grainItems.data.length > 0 &&
                      !isFeeOnlyEdit &&
                      !isEditBlocked && (
                        <button
                          type="button"
                          onClick={() => setQuickGrainDialogOpen(true)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                        >
                          <Plus className="size-3.5" />
                          <span>صنف حبوب جديد</span>
                        </button>
                      )}
                    {!isEditMode && (
                      <button
                        type="button"
                        onClick={handleResetCounter}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                        title="تفريغ الحقول وبدء سند جديد"
                      >
                        <RefreshCw className="size-3" />
                        <span className="hidden sm:inline">عملية جديدة</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* العميل والمستودع بالأعلى بتصميمهما الأصلي الأنيق */}
                <div className="shrink-0 p-3 pb-2.5 space-y-2 border-b border-border/60 bg-surface/50">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                        العميل صاحب الحبوب *
                      </label>
                      <div
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5",
                          (isFeeOnlyEdit || isEditBlocked) && "pointer-events-none opacity-65",
                        )}
                      >
                        <PartyPicker
                          options={effectiveCustomers}
                          value={customerId}
                          onChange={setCustomerId}
                          lang={lang}
                          label={lang === "ar" ? "العميل" : "Customer"}
                          emptyLabel={lang === "ar" ? "اختر العميل…" : "Select customer…"}
                          kind="customer"
                          autoFocus={!isFeeOnlyEdit && !isEditBlocked}
                          onSelectForward={() => {
                            searchInputRef.current?.focus();
                            searchInputRef.current?.select();
                          }}
                          className="h-10 min-w-0 flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                        />
                        <button
                          type="button"
                          disabled={isFeeOnlyEdit || isEditBlocked}
                          onClick={() => setQuickCustomerOpen(true)}
                          className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-xs transition hover:border-primary/40 hover:bg-primary/15 active:scale-95 cursor-pointer disabled:opacity-50"
                          title={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                          aria-label={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                        >
                          <UserPlus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                        المستودع / المخزن *
                      </label>
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <WarehousePicker
                          options={effectiveWarehouses.map((w) => ({
                            id: w.id,
                            name: w.name,
                            name_ar: w.name_ar,
                            is_default: Boolean(w.is_default),
                          }))}
                          value={warehouseId}
                          onChange={setWarehouseId}
                          lang={lang}
                          disabled={isFeeOnlyEdit || isEditBlocked}
                          dataFormNav={false}
                          onAddNew={() => setQuickWarehouseOpen(true)}
                          className="h-10 min-w-0 flex-1 rounded-2xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
                        />
                        <button
                          type="button"
                          disabled={isFeeOnlyEdit || isEditBlocked}
                          onClick={() => setQuickWarehouseOpen(true)}
                          className="grid size-9 shrink-0 place-items-center rounded-full border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/15 active:scale-95 cursor-pointer disabled:opacity-50"
                          title={lang === "ar" ? "إضافة مستودع جديد" : "Add warehouse"}
                          aria-label={lang === "ar" ? "إضافة مستودع جديد" : "Add warehouse"}
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* بطاقة معلومات العميل المختار (هاتف ورصيد حالي) */}
                  {selectedCustomer && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-surface-2/60 px-3 py-1.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-foreground">{selectedCustomer.name}</span>
                        {selectedCustomer.phone && (
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <Phone className="h-3 w-3 text-muted-foreground" />
                            <span dir="ltr">{selectedCustomer.phone}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">رصيد الحساب المالي:</span>
                        <span
                          className={cn(
                            "font-bold tabular-nums",
                            Number(selectedCustomer.balance ?? 0) > 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-emerald-600 dark:text-emerald-400",
                          )}
                        >
                          {fmtNum(Math.abs(Number(selectedCustomer.balance ?? 0)))} {currencySymbol}
                          {Number(selectedCustomer.balance ?? 0) > 0 ? " (عليه)" : " (له/خالص)"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* رصيد حبوب العميل في هذا المستودع إن وجد */}
                  {customerId &&
                    warehouseId &&
                    (balances.data ?? []).some((b) => b.bags_balance > 0 || b.kg_balance > 0) && (
                      <div className="rounded-xl border border-border/70 bg-muted/20 p-2 space-y-1">
                        <span className="text-[10px] font-bold text-muted-foreground block">
                          رصيد الحبوب الحالي للعميل في هذا المستودع:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(balances.data ?? [])
                            .filter((b) => b.bags_balance > 0 || b.kg_balance > 0)
                            .map((b) => (
                              <div
                                key={b.item_id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-xs"
                              >
                                <span className="font-semibold text-foreground">{b.name_ar}:</span>
                                <span className="font-bold text-primary">
                                  {fmtNum(b.bags_balance)}
                                </span>
                                <span className="text-muted-foreground">
                                  ({fmtNum(b.kg_balance)} كجم)
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                </div>

                {/* شريط البحث عن صنف الحبوب والبنود كفاتورة المشتريات */}
                <div className="shrink-0 p-3 bg-muted/20 border-b border-border/60 relative">
                  <div className="relative">
                    <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3 text-muted-foreground">
                      <Search className="size-4" />
                    </div>
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      disabled={isFeeOnlyEdit || isEditBlocked}
                      onFocus={() => setSearchOpen(true)}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSearchOpen(true);
                        setSearchHighlightIndex(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          if (!searchOpen) setSearchOpen(true);
                          setSearchHighlightIndex((prev) =>
                            Math.min(prev + 1, Math.max(0, filteredGrains.length - 1)),
                          );
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setSearchHighlightIndex((prev) => Math.max(prev - 1, 0));
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          if (filteredGrains[searchHighlightIndex]) {
                            handlePickGrain(filteredGrains[searchHighlightIndex]);
                          }
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setSearchOpen(false);
                        }
                      }}
                      placeholder={
                        isFeeOnlyEdit
                          ? "تم طحن أو تسليم الحبوب — أسطر الحبوب مقفلة للتعديل المالي فقط"
                          : "ابحث عن نوع الحبوب (اسم، كود، سعة عبوة) أو اضغط Enter للإضافة…"
                      }
                      className="h-10 w-full rounded-xl border border-border/80 bg-background ps-9 pe-9 text-xs font-medium text-foreground outline-none transition placeholder:text-muted-foreground hover:border-primary/50 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery("");
                          searchInputRef.current?.focus();
                        }}
                        className="absolute inset-y-0 end-0 flex items-center pe-3 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : (
                      <kbd className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shadow-2xs">
                        /
                      </kbd>
                    )}
                  </div>

                  {/* القائمة المنسدلة لنتائج البحث التسامحي */}
                  {searchOpen && (
                    <div
                      ref={searchDropdownRef}
                      className="absolute start-3 end-3 top-[calc(100%-0.25rem)] z-50 max-h-60 overflow-y-auto rounded-xl border border-border/80 bg-popover p-1 shadow-xl animate-in fade-in-50"
                    >
                      {filteredGrains.length === 0 ? (
                        <div className="flex flex-col items-center justify-center p-4 text-center">
                          <Wheat className="size-6 text-muted-foreground/60 mb-1" />
                          <p className="text-xs font-semibold text-muted-foreground">
                            لا توجد أصناف حبوب مطابقة للبحث
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              setQuickGrainDialogOpen(true);
                            }}
                            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/20 cursor-pointer"
                          >
                            <Plus className="size-3.5" />
                            <span>إضافة صنف حبوب جديد الآن</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          {filteredGrains.map((grain, idx) => {
                            const isHighlighted = idx === searchHighlightIndex;
                            return (
                              <button
                                key={grain.id}
                                type="button"
                                onMouseEnter={() => setSearchHighlightIndex(idx)}
                                onClick={() => handlePickGrain(grain)}
                                className={cn(
                                  "flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-xs transition cursor-pointer",
                                  isHighlighted
                                    ? "bg-primary text-primary-foreground font-semibold"
                                    : "hover:bg-muted text-foreground",
                                )}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Wheat
                                    className={cn(
                                      "size-3.5 shrink-0",
                                      isHighlighted
                                        ? "text-primary-foreground"
                                        : "text-amber-600 dark:text-amber-400",
                                    )}
                                  />
                                  <span className="truncate font-bold">
                                    {grain.name_ar || grain.name}
                                  </span>
                                  {grain.sku && (
                                    <span
                                      className={cn(
                                        "font-mono text-[10px] px-1.5 py-0.5 rounded",
                                        isHighlighted
                                          ? "bg-white/20 text-white"
                                          : "bg-muted text-muted-foreground",
                                      )}
                                    >
                                      {grain.sku}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={cn(
                                      "text-[10px]",
                                      isHighlighted ? "text-white/80" : "text-muted-foreground",
                                    )}
                                  >
                                    Enter للإضافة ↵
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* أزرار سريعة للأصناف المتوفرة تظهر عند عدم وجود أسطر */}
                  {lines.length === 0 && !searchQuery && (grainItems.data ?? []).length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        أصناف شائعة:
                      </span>
                      {(grainItems.data ?? []).slice(0, 5).map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => handlePickGrain(g)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition hover:border-primary/50 hover:bg-primary/[0.04] active:scale-95 cursor-pointer"
                        >
                          <Plus className="size-2.5 text-primary" />
                          <span>{g.name_ar || g.name}</span>
                          {g.package_weight_kg ? (
                            <span className="text-[9px] text-muted-foreground">
                              ({g.package_weight_kg} كجم)
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* قائمة بنود الحبوب المستلمة */}
                <div className="p-3 space-y-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  {lines.length === 0 ? (
                    <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-border/70 p-6 text-center">
                      <div className="grid size-12 place-items-center rounded-2xl border border-primary/20 bg-primary/[0.05] text-primary mb-3">
                        <Wheat className="size-6" />
                      </div>
                      <h4 className="text-sm font-bold text-foreground">لم يتم إضافة حبوب بعد</h4>
                      <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                        ابحث عن نوع الحبوب أعلاه لإضافته لسند الاستلام، أو انقر على الأصناف الشائعة
                        للبدء فوراً.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* ترويسة الأعمدة للشاشات المتوسطة والكبيرة */}
                      <div className="hidden sm:flex items-center justify-between px-3 text-[11px] font-bold text-muted-foreground">
                        <div className="w-5/12">نوع الحبوب المستلمة</div>
                        <div className="w-7/12 flex items-center justify-end gap-2">
                          <div className="flex-1 max-w-[130px] text-center">العدد</div>
                          <div className="flex-1 max-w-[140px] text-center">الوزن الفعلي (كجم)</div>
                          <div className="w-8 text-center">حذف</div>
                        </div>
                      </div>

                      {lines.map((line, idx) => {
                        const selectedItem = effectiveGrainItems.find(
                          (g: ProductOption) => g.id === line.itemId,
                        );
                        const ctxGrain = isEditMode
                          ? editContextQuery.data?.grains?.find((g) => g.item_id === line.itemId)
                          : undefined;
                        const itemName =
                          selectedItem?.name_ar ||
                          selectedItem?.name ||
                          ctxGrain?.item_name ||
                          "صنف حبوب";
                        const itemSku = selectedItem?.sku || ctxGrain?.sku || "";
                        return (
                          <div
                            key={idx}
                            className="group relative flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-card p-2.5 sm:px-3 sm:py-2.5 transition-all hover:border-primary/40 focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/20 shadow-2xs"
                          >
                            {/* معلومات الصنف والرقم التسلسلي */}
                            <div className="flex items-center gap-2.5 min-w-0 sm:w-5/12">
                              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                                {idx + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-xs text-foreground truncate">
                                    {itemName}
                                  </span>
                                </div>
                                {itemSku && (
                                  <span className="font-mono text-[10px] text-muted-foreground">
                                    كود: {itemSku}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* حقول الإدخال: الأكياس والوزن مع زر الحذف */}
                            <div className="flex items-center gap-2 sm:w-7/12 sm:justify-end">
                              {/* حقل الأكياس */}
                              <div className="flex-1 sm:max-w-[130px]">
                                <div className="relative">
                                  <input
                                    ref={(el) => {
                                      if (el) bagsInputRefs.current.set(idx, el);
                                      else bagsInputRefs.current.delete(idx);
                                    }}
                                    type="text"
                                    inputMode="numeric"
                                    data-form-nav
                                    disabled={isFeeOnlyEdit || isEditBlocked}
                                    value={line.bags}
                                    onChange={(e) => {
                                      const val = e.target.value.replace(/[^0-9]/g, "");
                                      setLineBags(idx, val);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        kgInputRefs.current.get(idx)?.focus();
                                      }
                                    }}
                                    placeholder="0"
                                    className="h-9 w-full rounded-lg border border-border bg-background px-2 text-center text-sm font-bold text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-65"
                                  />
                                </div>
                              </div>

                              {/* حقل الوزن بالكجم */}
                              <div className="flex-1 sm:max-w-[140px]">
                                <div className="relative">
                                  <input
                                    ref={(el) => {
                                      if (el) kgInputRefs.current.set(idx, el);
                                      else kgInputRefs.current.delete(idx);
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    data-form-nav
                                    disabled={isFeeOnlyEdit || isEditBlocked}
                                    value={line.kg}
                                    onChange={(e) => {
                                      const val = e.target.value.replace(/[^0-9.]/g, "");
                                      setLineKg(idx, val);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        const feeEl =
                                          document.getElementById("intake-fee-per-unit");
                                        if (feeEl) {
                                          feeEl.focus();
                                          (feeEl as HTMLInputElement).select?.();
                                        }
                                      }
                                    }}
                                    placeholder="0.00"
                                    className="h-9 w-full rounded-lg border border-border bg-background ps-2 pe-8 text-center text-sm font-bold text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-65"
                                  />
                                  <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground">
                                    كجم
                                  </span>
                                </div>
                              </div>

                              {/* زر حذف السطر */}
                              <button
                                type="button"
                                disabled={isFeeOnlyEdit || isEditBlocked}
                                onClick={() => removeLine(idx)}
                                title={
                                  isFeeOnlyEdit ? "مقفل بعد الطحن أو التسليم" : "حذف هذا البند"
                                }
                                className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive active:scale-95 cursor-pointer disabled:pointer-events-none disabled:opacity-35"
                              >
                                <Trash2 className="size-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* شريط الإجماليات المصغر للاستلام */}
                <div className="shrink-0 px-3.5 py-2 border-t border-border/60 bg-muted/30 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3">
                    <span className="text-muted-foreground">
                      الأصناف: <strong className="text-foreground">{lines.length}</strong>
                    </span>
                    <span>•</span>
                    <span className="text-muted-foreground">
                      العدد: <strong className="text-foreground">{fmtNum(totalBags)}</strong>
                    </span>
                    <span>•</span>
                    <span className="text-muted-foreground">
                      الوزن الإجمالي: <strong className="text-foreground">{fmtNum(totalKg)}</strong>{" "}
                      كجم
                    </span>
                  </div>
                  {lines.length > 0 && !isFeeOnlyEdit && !isEditBlocked && (
                    <button
                      type="button"
                      onClick={() => {
                        searchInputRef.current?.focus();
                        setSearchOpen(true);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                    >
                      <Plus className="size-3" />
                      <span>إضافة صنف آخر</span>
                    </button>
                  )}
                </div>
              </div>

              {/* ─── الجانب الأيسر: السلة الثابتة وأجور الخدمة والدفع (5 أعمدة) ─── */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة السلة */}
                <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex items-center gap-2">
                    <ReceiptText className="size-4 text-primary" />
                    <h3 className="text-xs font-bold text-foreground">
                      {receiptOnlyMode ? "ملخص سند الاستلام" : "سلة الخدمة والأجور"}
                    </h3>
                  </div>
                  <div
                    hidden={receiptOnlyMode}
                    className="inline-flex items-center rounded-full border border-border/80 bg-background p-0.5 text-[10px] font-semibold"
                  >
                    <button
                      type="button"
                      disabled={isEditBlocked}
                      onClick={() => {
                        setBillingBasisOverride("PER_BAG");
                        setServicePrice("");
                      }}
                      className={cn(
                        "rounded-full px-2 py-0.5 transition cursor-pointer",
                        billingBasis === "PER_BAG"
                          ? "bg-primary text-primary-foreground font-bold"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      لكل كيس
                    </button>
                    <button
                      type="button"
                      disabled={isEditBlocked}
                      onClick={() => {
                        setBillingBasisOverride("PER_KG");
                        setServicePrice("");
                      }}
                      className={cn(
                        "rounded-full px-2 py-0.5 transition cursor-pointer",
                        billingBasis === "PER_KG"
                          ? "bg-primary text-primary-foreground font-bold"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      لكل كجم
                    </button>
                  </div>
                </div>

                {/* جسم السلة القابل للتمرير */}
                <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  {receiptOnlyMode ? (
                    <IntakeReceiptSummary
                      lineCount={validLineCount}
                      totalBags={totalBags}
                      totalKg={totalKg}
                    />
                  ) : (
                    /* بطاقة بند أجور الخدمة بتصميم راقٍ وثيم خفيف */
                    <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-3.5 space-y-3 shadow-2xs dark:border-primary/30 dark:bg-primary/[0.08]">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="inline-flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-xs">
                            <Sparkles className="size-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-foreground block truncate">
                              {serviceItem.data?.name_ar ||
                                serviceItem.data?.name ||
                                "أجور طحن وتجهيز"}
                            </span>
                            <span className="text-[10px] font-semibold text-primary">
                              أجور تشغيل
                            </span>
                          </div>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-background/80 px-2.5 py-1 text-xs font-semibold text-muted-foreground shrink-0">
                          الكمية:{" "}
                          <strong className="text-foreground">{fmtNum(billedQuantity)}</strong>{" "}
                          {billingUnitLabel}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                            الأجر لكل {billingUnitLabel}
                          </label>
                          <AmountInput
                            id="intake-fee-per-unit"
                            min={0}
                            showInWords={false}
                            data-form-nav
                            placeholder="0"
                            aria-label={`أجر الطحن لكل ${billingUnitLabel}`}
                            value={feePerUnit === "" ? null : Number(feePerUnit)}
                            onValueChange={(v) => {
                              setFeePerUnit(v == null ? "" : String(v));
                              setServicePrice("");
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                e.stopPropagation();
                                formScopeRef.current
                                  ?.querySelector<HTMLElement>("[data-pm-trigger]")
                                  ?.focus();
                              }
                            }}
                            className="h-9 font-bold rounded-xl border-border/80 bg-background text-sm"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                            إجمالي أجور الخدمة
                          </label>
                          <AmountInput
                            min={0}
                            showInWords={false}
                            placeholder="0.00"
                            aria-label="إجمالي أجور الخدمة"
                            value={currentSubtotal === 0 ? null : currentSubtotal}
                            onValueChange={(v) => setServicePrice(v == null ? "" : String(v))}
                            className="h-9 font-bold text-primary rounded-xl border-border/80 bg-background text-sm"
                          />
                        </div>
                      </div>

                      {Number(serviceItem.data?.sale_price) <= 0 && !feePerUnit ? (
                        <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                          لم يُحدد سعر بيع مسبق للخدمة؛ أدخل الأجرة لكل {billingUnitLabel}.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>

                {/* الجزء السفلي المثبت في السلة: الدفع والإجماليات وزر الاعتماد */}
                <div className="sticky bottom-0 z-20 shrink-0 space-y-2 rounded-b-2xl border-t border-border/80 bg-card/95 p-3 shadow-[0_-6px_16px_-10px_oklch(0_0_0/0.25)] backdrop-blur lg:static lg:rounded-none lg:bg-card lg:shadow-none">
                  {/* بطاقة طريقة الدفع والمبلغ المدفوع بثيم خفيف أنيق */}
                  <div
                    hidden={receiptOnlyMode}
                    className="rounded-2xl border border-border/70 bg-surface-2/40 p-2.5 space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-2">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-muted-foreground">
                            طريقة الدفع
                          </span>
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={handlePayFull}
                              className="font-bold text-emerald-600 hover:underline cursor-pointer"
                              title="سداد كامل نقداً — Alt+1"
                            >
                              سداد كامل
                            </button>
                            <span>·</span>
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={handleSetFullCredit}
                              className="font-bold text-purple-600 hover:underline cursor-pointer"
                              title="تقييد آجل بالكامل — Alt+2"
                            >
                              آجل
                            </button>
                          </div>
                        </div>
                        <DynamicPaymentSelector
                          context="sales"
                          value={paymentMethod}
                          settlement={settlement}
                          onSettlementChange={setSettlement}
                          compact
                          includeCredit
                          onChange={(method) => {
                            setPaymentMethod(method);
                            if (method !== "split") {
                              setSplitPayments([]);
                              setSplitEditorOpen(false);
                            }
                            if (getPaymentMethodDefinition(method)?.isCreditTerm) {
                              setPaid("");
                            }
                          }}
                          disabled={submit.isPending || editMutation.isPending || isEditBlocked}
                          className="min-w-0"
                          settlementClassName="w-full sm:w-[calc(150%+0.25rem)]"
                          onChooseSplit={() => {
                            splitConfirmedRef.current = false;
                            setPaymentMethod("split");
                            setSplitEditorOpen(true);
                          }}
                          isSplitMode={paymentMethod === "split"}
                          splitSummary={
                            paymentMethod === "split"
                              ? `${splitPayments.length} ${splitPayments.length === 1 ? "طريقة" : "طرق"}`
                              : undefined
                          }
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                          المدفوع
                        </label>
                        <AmountInput
                          id="intake-paid"
                          value={isCredit ? null : paid === "" ? null : Number(paid)}
                          onValueChange={(v) => {
                            setPaidAuto(false);
                            setPaid(v == null ? "" : String(v));
                          }}
                          min={0}
                          showInWords={false}
                          disabled={isCredit || isEditBlocked}
                          data-form-nav
                          placeholder={isCredit ? "0.00 (آجل)" : "المدفوع"}
                          className={cn(
                            "h-9 rounded-xl border-border bg-background text-sm font-bold",
                            isCredit && "cursor-not-allowed opacity-60",
                            isOverpaid && "border-destructive text-destructive",
                          )}
                        />
                      </div>
                    </div>
                  </div>

                  {!isEditMode && !receiptOnlyMode ? (
                    <DueReminderControl
                      value={dueReminder}
                      onChange={setDueReminder}
                      remaining={remainingDue}
                      eligible={
                        Boolean(selectedCustomer) &&
                        !selectedCustomer?.is_system &&
                        activePayment.isPayable
                      }
                      customerName={selectedCustomer?.name}
                      documentLabel="أجور الطحن"
                      disabled={submit.isPending}
                    />
                  ) : null}

                  {/* ملاحظات وتاريخ وخصم إضافي (قابل للطي لتوفير المساحة) */}
                  <div>
                    <button
                      type="button"
                      data-form-nav
                      data-form-nav-advance
                      onClick={() => setShowAdditionalFields((visible) => !visible)}
                      aria-expanded={showAdditionalFields}
                      className="flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted/40 cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <StickyNote className="size-3 text-muted-foreground" />
                        <span>
                          {receiptOnlyMode ? "تاريخ السند أو ملاحظة" : "تاريخ السند، ملاحظة أو خصم"}
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {toSystemDigits(documentDate)}
                        </span>
                        {notes.trim() || (Number(discount) || 0) > 0 ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.2 text-[9px] font-bold text-primary">
                            مُدخل
                          </span>
                        ) : (
                          <span className="text-primary text-[10px]">
                            {showAdditionalFields ? "إخفاء ▲" : "إظهار ▼"}
                          </span>
                        )}
                      </span>
                    </button>
                    {showAdditionalFields && (
                      <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-4 gap-2 animate-in fade-in">
                        <div>
                          <div className="relative">
                            <Calendar className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2 size-3 text-muted-foreground" />
                            <input
                              type="date"
                              value={documentDate}
                              onChange={(e) => setDocumentDate(e.target.value)}
                              aria-label="تاريخ السند"
                              className="h-8 w-full rounded-xl border border-border bg-background ps-7 pe-2 text-[11px] font-mono text-foreground outline-none focus:border-primary"
                            />
                          </div>
                        </div>
                        <div className="sm:col-span-2">
                          <input
                            id="intake-note"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            data-form-nav
                            placeholder="ملاحظة على الفاتورة (اختياري)…"
                            className="h-8 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
                          />
                        </div>
                        <div hidden={receiptOnlyMode}>
                          <AmountInput
                            id="intake-discount"
                            value={discount === "" ? null : Number(discount)}
                            onValueChange={(v) => setDiscount(v == null ? "" : String(v))}
                            min={0}
                            showInWords={false}
                            data-form-nav
                            placeholder="الخصم 0.00"
                            className={cn(
                              "h-8 rounded-xl border-border bg-background text-xs",
                              discountInvalid && "border-rose-500 text-rose-600",
                            )}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {!receiptOnlyMode && discountInvalid && (
                    <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                      <AlertCircle className="mt-0.5 size-3 shrink-0" />
                      يجب أن يبقى صافي أجرة الخدمة أكبر من صفر بعد الخصم.
                    </p>
                  )}

                  {/* بطاقة الإجماليات بنمط POS Totals Card */}
                  {!receiptOnlyMode && (
                    <PosTotalsCard
                      countLabel="العدد المستلم"
                      count={totalBags}
                      rows={[
                        {
                          label: "المجموع قبل الخصم",
                          value: `${fmtNum(currentSubtotal)} ${currencySymbol}`,
                        },
                        ...(currentDiscount > 0
                          ? [
                              {
                                label: "الخصم الممنوح",
                                value: `− ${fmtNum(currentDiscount)} ${currencySymbol}`,
                                className: "text-rose-600 dark:text-rose-400 font-semibold",
                              },
                            ]
                          : []),
                      ]}
                      highlightRows={[
                        {
                          label: "المبلغ المدفوع",
                          value: `${fmtNum(cashPaid)} ${currencySymbol}`,
                          className: "text-emerald-600 dark:text-emerald-400 font-semibold",
                        },
                        ...(advanceApplied > 0
                          ? [
                              {
                                label: "المخصوم من رصيد العميل الدائن",
                                value: `${fmtNum(advanceApplied)} ${currencySymbol}`,
                                className: "text-sky-600 dark:text-sky-400 font-semibold",
                              },
                            ]
                          : []),
                        ...(remainingDue > 0
                          ? [
                              {
                                label: "المتبقي كدين آجل",
                                value: `${fmtNum(remainingDue)} ${currencySymbol}`,
                                className: "text-amber-600 dark:text-amber-400 font-bold",
                              },
                            ]
                          : payment.change > 0
                            ? [
                                {
                                  label: "الباقي للعميل",
                                  value: `${fmtNum(payment.change)} ${currencySymbol}`,
                                  className: "text-sky-600 dark:text-sky-400 font-semibold",
                                },
                              ]
                            : []),
                      ]}
                      totalLabel="صافي الفاتورة الإجمالي"
                      total={`${fmtNum(grandTotal)} ${currencySymbol}`}
                    />
                  )}

                  {/* تنبيه زيادة المبلغ المدفوع */}
                  {!receiptOnlyMode && isOverpaid && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        المبلغ المدفوع ({fmtNum(currentPaid)}) أكبر من صافي الفاتورة (
                        {fmtNum(grandTotal)})!
                      </span>
                    </div>
                  )}

                  {!receiptOnlyMode && remainingDue > 0 && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {selectedCustomer ? (
                        <span className="truncate">
                          المتبقي ({fmtNum(remainingDue)} {currencySymbol}) كدين آجل على:{" "}
                          <strong>{selectedCustomer.name}</strong>
                        </span>
                      ) : (
                        <span>⚠️ يلزم اختيار عميل مسجل لتقييد المبلغ المتبقي كدين آجل.</span>
                      )}
                    </div>
                  )}

                  {/* زر اعتماد الاستلام وإصدار الفاتورة أو تأكيد التعديل */}
                  <div className="pt-0.5">
                    <button
                      type="button"
                      data-form-nav
                      disabled={!canSubmit || submit.isPending || editMutation.isPending}
                      onClick={handlePrimarySubmit}
                      className={cn(
                        "flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer focus:outline-none focus:ring-4 focus:ring-emerald-400/50 focus:bg-emerald-600 focus:text-white focus:shadow-lg focus:scale-[1.01]",
                        isEditMode
                          ? "bg-amber-600 hover:bg-amber-700 text-white"
                          : receiptOnlyMode || remainingDue === 0
                            ? "bg-primary text-primary-foreground hover:opacity-95"
                            : "bg-amber-600 hover:bg-amber-700 text-white",
                      )}
                    >
                      {submit.isPending || editMutation.isPending ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          <span>
                            {isEditMode
                              ? "جارٍ مراجعة وعكس القيود وإعادة الترحيل…"
                              : receiptOnlyMode
                                ? "جارٍ تسجيل سند الاستلام…"
                                : "جارٍ إصدار الفاتورة وتأكيد الاستلام…"}
                          </span>
                        </>
                      ) : isEditMode ? (
                        <>
                          <Pencil className="h-4 w-4" />
                          <span>مراجعة واعتماد تعديل سند الاستلام</span>
                          <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
                            Ctrl+↵
                          </kbd>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-5 w-5" />
                          <span>
                            {receiptOnlyMode
                              ? "تسجيل سند الاستلام"
                              : "تسجيل الاستلام وإصدار الفاتورة"}
                          </span>
                          <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
                            Ctrl+↵
                          </kbd>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* سند سريع بعد الحفظ — مناسب للعملاء الذين لا يستخدمون الفواتير */}
        <OperationSuccessModal
          open={quickReceiptOpen}
          onClose={() => setQuickReceiptOpen(false)}
          operationId={createdDocument?.document_id}
          title="تم تسجيل استلام الحبوب بنجاح"
          subtitle="سند سريع يتضمن تفاصيل العميل والاستلام، ويمكنك طباعته أو إرساله مباشرة."
          amount={receiptOnlyMode ? undefined : effectiveFinancials.total}
          currency={currencySymbol}
          referenceNumber={createdDocument?.document_number}
          customer={
            selectedCustomer || activeDetails?.customers
              ? {
                  id: selectedCustomer?.id || activeDetails?.customer_id || "",
                  name: selectedCustomer?.name || activeDetails?.customers?.name || "",
                  phone: selectedCustomer?.phone || activeDetails?.customers?.phone || undefined,
                  balance: shareCustomerBalance,
                }
              : null
          }
          invoice={
            createdDocument?.invoice_number
              ? {
                  id: createdDocument.invoice_id || createdDocument.document_id,
                  invoiceNumber: createdDocument.invoice_number,
                  date: new Date().toISOString(),
                  subtotal: effectiveFinancials.subtotal,
                  total: effectiveFinancials.total,
                  paid: effectiveFinancials.paid,
                  remaining: effectiveFinancials.remaining,
                  status: effectiveFinancials.remaining === 0 ? "paid" : "partial",
                }
              : null
          }
          eventType="milling_document_share"
          millingContext={intakeMillingContext}
          onPrint={() => {
            setQuickReceiptOpen(false);
            setPrintModalOpen(true);
          }}
        />

        {/* سند الاستلام وفاتورة الأجور — القالب الموحد المعتمد */}
        {printDoc && (
          <LuxuryPrintPreviewModal
            open={printModalOpen}
            onClose={() => setPrintModalOpen(false)}
            doc={printDoc}
            documentType="mill_document"
            title="معاينة وطباعة فاتورة الاستلام"
            customerName={activeDetails?.customers?.name || undefined}
            customerPhone={activeDetails?.customers?.phone || undefined}
          />
        )}

        {/* نافذة المشاركة الفورية عبر واتساب */}
        <DocumentShareDialog
          open={shareDialogOpen}
          onClose={() => setShareDialogOpen(false)}
          title="مشاركة فاتورة الاستلام"
          documentType="milling_document"
          millingDocumentNumber={createdDocument?.document_number || ""}
          millingContext={intakeMillingContext}
          customer={
            selectedCustomer
              ? {
                  id: selectedCustomer.id,
                  name: selectedCustomer.name,
                  phone: selectedCustomer.phone || undefined,
                  balance: shareCustomerBalance,
                }
              : activeDetails?.customers
                ? {
                    id: activeDetails.customer_id,
                    name: activeDetails.customers.name,
                    phone: activeDetails.customers.phone || undefined,
                    balance: shareCustomerBalance,
                  }
                : undefined
          }
          invoice={
            createdDocument?.invoice_number
              ? {
                  id: createdDocument.invoice_id || createdDocument.document_id,
                  invoiceNumber: createdDocument.invoice_number,
                  date: new Date().toISOString(),
                  subtotal: effectiveFinancials.subtotal,
                  total: effectiveFinancials.total,
                  paid: effectiveFinancials.paid,
                  remaining: effectiveFinancials.remaining,
                  status: effectiveFinancials.remaining === 0 ? "paid" : "partial",
                }
              : undefined
          }
        />

        <div ref={millingSplitNavRef} data-form-nav-scope>
          <PaymentSplitCatalogDialog
            open={splitEditorOpen}
            onOpenChange={(open) => {
              setSplitEditorOpen(open);
              if (open) {
                splitConfirmedRef.current = false;
              } else {
                if (!splitConfirmedRef.current && splitPayments.length === 0) {
                  setPaymentMethod("cash");
                }
                splitConfirmedRef.current = false;
              }
            }}
            total={grandTotal}
            context="sales"
            initialLines={splitInitialLines}
            customer={selectedCustomer ?? null}
            editBaseline={editBaseline}
            navScopeRef={millingSplitNavRef}
            onEnterComplete={() => {
              if (splitPayments.length === 0) setPaymentMethod("cash");
              setSplitEditorOpen(false);
            }}
            disabled={submit.isPending || editMutation.isPending || isEditBlocked}
            accountOptions={{
              cashboxes: activeCashboxes.map((box) => ({ id: box.id, label: box.name_ar })),
              banks: companyBanks.map((account) => ({ id: account.id, label: account.name_ar })),
              wallets: companyWallets.map((account) => ({
                id: account.id,
                label: account.name_ar,
              })),
            }}
            defaultCashboxId={defaultCashbox?.id}
            defaultBankAccountId={defaultBank?.id}
            defaultWalletAccountId={defaultWallet?.id}
            onConfirm={(splits) => {
              splitConfirmedRef.current = true;
              setSplitPayments(splits);
              setPaymentMethod(splits.length > 0 ? "split" : "credit");
              setPaid(String(splitCashTenderTotal(splits)));
              setPaidAuto(false);
            }}
          />
        </div>

        {/* نافذة إضافة مستودع جديد سريعاً */}
        <WarehouseFormDialog
          open={quickWarehouseOpen}
          onClose={() => setQuickWarehouseOpen(false)}
          hint="سيتم اختيار المستودع الجديد تلقائياً فور حفظه للاستلام."
          onSaved={(newWh) => {
            void qc.invalidateQueries({ queryKey: ["milling", "warehouses"] });
            setWarehouseId(newWh.id);
            setQuickWarehouseOpen(false);
            toast.success(`تمت إضافة واختيار المستودع: ${newWh.name_ar || newWh.name}`);
          }}
        />

        {/* نافذة إضافة عميل جديد سريعاً دون مغادرة الكاونتر */}
        <CustomerFormDialog
          open={quickCustomerOpen}
          onClose={() => setQuickCustomerOpen(false)}
          hint="سيتم اختيار العميل تلقائياً فور حفظه لتكملة الاستلام فوراً."
          onSaved={(newCust) => {
            void qc.invalidateQueries({ queryKey: ["milling", "customers"] });
            setCustomerId(newCust.id);
            setQuickCustomerOpen(false);
            toast.success(`تمت إضافة واختيار العميل: ${newCust.name}`);
          }}
        />

        {/*
          نافذة إضافة صنف حبوب سريعة.

          تُركَّب بـ`createPortal` على `document.body` داخل `QuickProductDialog`،
          فلا تُقصّ عند حدود `MillingPanel` ذي `overflow-hidden` وتعلو الشاشة كما
          يُتوقع من نافذة منبثقة.
        */}
        <QuickProductDialog
          open={quickGrainDialogOpen}
          onOpenChange={setQuickGrainDialogOpen}
          mode="custody"
          defaultClass="RAW_MATERIAL"
          classes={["RAW_MATERIAL"]}
          onSaved={(productId) => {
            void qc.invalidateQueries({ queryKey: ["milling", "grain-items"] });
            const newIdx = lines.length;
            setLines((prev) => [...prev, { itemId: productId, bags: "", kg: "" }]);
            setSearchQuery("");
            setSearchOpen(false);
            setTimeout(() => {
              bagsInputRefs.current.get(newIdx)?.focus();
            }, 60);
          }}
        />

        {isEditMode && editContextQuery.data && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContextQuery.data.document.document_number}
            currentRevision={Number(editContextQuery.data.document.revision_count ?? 1)}
            type="milling_intake"
            before={editBeforeSummary}
            after={editAfterSummary}
            editReason={editReason}
            onEditReasonChange={setEditReason}
            submitting={editMutation.isPending}
            onConfirm={() => editMutation.mutate()}
          />
        )}

        {isEditMode && editId && (
          <InvoiceRevisionsDrawer
            open={revisionsDrawerOpen}
            onOpenChange={setRevisionsDrawerOpen}
            type="milling_intake"
            invoiceId={editId}
            invoiceNumber={editContextQuery.data?.document?.document_number}
          />
        )}
      </div>
    </ModuleGuard>
  );
}

/** ملخص سند الاستلام العيني: الكميات فقط — الأجور والدفع تُسجَّل في شاشة طحن الحبوب. */
function IntakeReceiptSummary({
  lineCount,
  totalBags,
  totalKg,
}: {
  lineCount: number;
  totalBags: number;
  totalKg: number;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "الأصناف", value: fmtNum(lineCount) },
          { label: "الأكياس", value: fmtNum(totalBags) },
          { label: "الوزن (كجم)", value: fmtNum(totalKg) },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-border/70 bg-surface-2/40 px-2.5 py-2 text-center"
          >
            <span className="block text-[10px] font-semibold text-muted-foreground">
              {stat.label}
            </span>
            <strong className="mt-0.5 block font-mono text-base text-foreground">
              {stat.value}
            </strong>
          </div>
        ))}
      </div>
      <div className="flex items-start gap-2 rounded-2xl border border-sky-500/30 bg-sky-500/[0.07] p-3 text-[11px] leading-5 text-sky-900 dark:text-sky-100">
        <Wheat className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <div className="space-y-1">
          <p className="font-bold">سند استلام فقط — بدون أجور أو دفع</p>
          <p className="text-sky-800/90 dark:text-sky-200/90">
            تُحتسب أجور الطحن والتجهيز وطريقة الدفع والخصم في شاشة طحن الحبوب على الكمية المطحونة
            فعلياً.
          </p>
          <Link
            to="/milling/milling"
            className="inline-flex items-center gap-1 font-bold text-primary hover:underline"
          >
            <span>الانتقال إلى شاشة طحن الحبوب</span>
            <ChevronLeft className="size-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}
