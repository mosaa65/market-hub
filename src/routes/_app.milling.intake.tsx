/**
 * /milling/intake — استلام وفواتير (كاونتر المطحنة ونقطة الخدمة الموحدة).
 *
 * العميل + الحبوب (أنواع متعددة) + الأكياس + الوزن (من الميزان)
 * + أجرة الطحن حسب وحدة الخدمة (كيس أو كجم) + الخصم + طريقة الدفع + المدفوع/الآجل
 * = سند استلام واحد + فاتورة مبيعات رسمية في نفس المعاملة الفورية.
 */
import { withCurrencySymbol } from "@/lib/format";
import { createFileRoute, useSearch, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef, type ReactNode } from "react";
import {
  CheckCircle2,
  ReceiptText,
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
  Wheat,
  Coins,
  BadgePercent,
  ShoppingBag,
  Layers,
  Pencil,
  History,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { PartyAvatar, PartyPicker, partyToneClasses } from "@/components/commerce/party-picker";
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
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { CustodyGrainFinder } from "@/components/milling/custody-grain-finder";
import { CustodyGrainLinesGrid } from "@/components/milling/custody-grain-lines-grid";
import { CustodyBadge, CustodyGrainAvatar } from "@/components/milling/custody-grain-visual";
import { fmtGrainQty, fmtGrainWeight } from "@/components/milling/custody-grain-format";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { DueReminderControl } from "@/components/payment-reminders/due-reminder-control";
import { persistDueReminderAfterSave } from "@/lib/payment-reminders/persist";
import type { DueReminderDraft } from "@/lib/payment-reminders/schedule";

export const Route = createFileRoute("/_app/milling/intake")({
  validateSearch: (search: Record<string, unknown>): { docId?: string; editId?: string } => ({
    docId: typeof search.docId === "string" ? search.docId : undefined,
    editId: typeof search.editId === "string" ? search.editId : undefined,
  }),
  head: () => ({ meta: [{ title: "استلام الحبوب — فورتكس ERP" }] }),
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

  // باحث أصناف الحبوب الموحّد + طلب تركيز سطر بعد الإضافة
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [focusLine, setFocusLine] = useState<{ key: string | null; request: number }>({
    key: null,
    request: 0,
  });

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

  // استعلام أصناف الحبوب الخام — يبقى في الكاش ويُحدَّث لحظياً عند تعديل الأصناف
  const grainItems = useQuery({
    queryKey: ["milling", "grain-items"],
    queryFn: fetchGrainItems,
    staleTime: 5 * 60_000,
  });
  useRealtimeInvalidate("milling:intake-grains", ["products"], [["milling", "grain-items"]]);
  // مستندات المطحنة وأرصدة الأمانات تتحدث فور أي استلام/طحن/تسليم من جهاز آخر
  useMillingRealtime();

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

  /**
   * إضافة صنف حبوب من الباحث: صنف موجود في السند يُركَّز سطره بدل تكراره
   * (يمنع ازدواج رصيد الأمانة)، والجديد يُضاف ويُركَّز حقل أكياسه مباشرة.
   */
  function handlePickGrain(grain: ProductOption) {
    setServicePrice("");
    const existingIndex = lines.findIndex((line) => line.itemId === grain.id);
    if (existingIndex < 0) {
      setLines((prev) => [...prev, { itemId: grain.id, bags: "", kg: "" }]);
    }
    const occurrence =
      existingIndex < 0 ? lines.filter((line) => line.itemId === grain.id).length : 0;
    setFocusLine((prev) => ({ key: `${grain.id}#${occurrence}`, request: prev.request + 1 }));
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

  // رصيد أمانة العميل لكل صنف في المستودع المختار (للباحث وعمود «بعد الاستلام»)
  const balanceByItem = useMemo(() => {
    const map = new Map<string, { bags: number; kg: number }>();
    for (const b of balances.data ?? []) {
      const prev = map.get(b.item_id) ?? { bags: 0, kg: 0 };
      map.set(b.item_id, {
        bags: prev.bags + (Number(b.bags_balance) || 0),
        kg: prev.kg + (Number(b.kg_balance) || 0),
      });
    }
    return map;
  }, [balances.data]);

  const custodyTotals = useMemo(() => {
    let bags = 0;
    let kg = 0;
    let items = 0;
    for (const value of balanceByItem.values()) {
      // لا نخفي الرصيد السالب؛ فهو عجز حقيقي يجب أن يظهر في فورم الاستلام
      // حتى يعرف المستخدم أن الاستلام التالي سيغطيه فورياً.
      if (Math.abs(value.bags) <= 0.0005 && Math.abs(value.kg) <= 0.0005) continue;
      bags += value.bags;
      kg += value.kg;
      items += 1;
    }
    return { bags, kg, items };
  }, [balanceByItem]);

  const addedGrainIds = useMemo(() => new Set(lines.map((l) => l.itemId)), [lines]);

  const grainById = useMemo(
    () => new Map(effectiveGrainItems.map((g: ProductOption) => [g.id, g])),
    [effectiveGrainItems],
  );

  const gridLines = useMemo(() => {
    const seen = new Map<string, number>();
    return lines.map((line, index) => {
      const occurrence = seen.get(line.itemId) ?? 0;
      seen.set(line.itemId, occurrence + 1);
      const item = grainById.get(line.itemId);
      return {
        index,
        key: `${line.itemId}#${occurrence}`,
        name: item?.name_ar || item?.name || "صنف حبوب",
        sku: item?.sku || null,
        packKg: item?.package_weight_kg != null ? Number(item.package_weight_kg) : null,
        bags: line.bags,
        kg: line.kg,
        balanceBefore: balanceByItem.get(line.itemId) ?? null,
      };
    });
  }, [lines, grainById, balanceByItem]);

  function focusIntakeLines() {
    const first = gridLines[0];
    if (!first) return;
    setFocusLine((prev) => ({ key: first.key, request: prev.request + 1 }));
  }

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

  // ما ينقص السند ليصبح جاهزاً للتسجيل — يظهر فوق زر التسجيل بدل زر معطّل صامت
  const intakeMissing = useMemo(() => {
    if (isEditBlocked) return [];
    const missing: string[] = [];
    if (!customerId) missing.push("العميل");
    if (!warehouseId) missing.push("المستودع");
    if (validLineCount === 0) missing.push(lines.length === 0 ? "صنف حبوب" : "الكمية");
    return missing;
  }, [isEditBlocked, customerId, warehouseId, validLineCount, lines.length]);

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
      void navigate({ to: "/milling/intake-records" });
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
      const handoffKg = handoffLines.reduce((sum, l) => sum + l.kg, 0);
      const handoffBags = handoffLines.reduce((sum, l) => sum + l.bags, 0);
      // بطاقتان متراكمتان بنفس تصميم إشعارات النظام: نجاح السند برقمه، ثم
      // الخطوة التالية (الطحن) بزر أيقوني صغير.
      toast.success(
        created?.document_number
          ? `تم تسجيل سند الاستلام ${created.document_number}`
          : "تم تسجيل سند الاستلام",
        {
          id: `milling-intake-saved:${created?.document_id ?? Date.now()}`,
          description: [
            handoffCustomerName || null,
            handoffLines.length > 0
              ? `${fmtGrainQty(handoffLines.length)} ${handoffLines.length === 1 ? "صنف" : "أصناف"}`
              : null,
            handoffBags > 0 ? `${fmtGrainQty(handoffBags)} كيس` : null,
            handoffKg > 0 ? `${fmtGrainQty(handoffKg)} كجم` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        },
      );
      showMillingNextStepToast({
        id: `milling-intake-next:${created?.document_id ?? Date.now()}`,
        title: "الخطوة التالية: طحن الحبوب",
        details: [
          handoffCustomerName ? `حبوب ${handoffCustomerName} جاهزة للطحن` : "الحبوب جاهزة للطحن",
          receiptOnlyMode ? "الأجور عند الطحن" : "صدرت فاتورة الأجور",
        ],
        actionLabel: "الانتقال إلى الطحن",
        kind: "milling",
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
      setNotes("");
      setPaid("");
      setSplitPayments([]);
      setPaymentMethod("cash");
      setPaidAuto(true);
      setDiscount("");

      // لا ننتظر وصول حدث websocket بعد الكتابة: حدّث شاشة السجلات والأرصدة
      // مباشرة قبل أن ينتقل المستخدم إلى الطحن أو يفتح السجلات.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["milling"] }),
        qc.invalidateQueries({ queryKey: ["milling", "balances"], refetchType: "all" }),
        qc.invalidateQueries({ queryKey: ["milling-records-list"], refetchType: "all" }),
      ]);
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
              to="/milling/intake-records"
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
                to="/milling/intake-records"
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
                    to="/milling/intake-records"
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
                {/* ترويسة بطاقة الاستلام — هوية أمانات المطحنة (سنبلة ذهبية) */}
                <div className="relative flex shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-amber-500/20 bg-gradient-to-l from-amber-500/[0.07] via-amber-400/[0.03] to-transparent px-4 py-2.5">
                  <Wheat
                    aria-hidden
                    className="pointer-events-none absolute -bottom-3 end-24 size-16 rotate-12 text-amber-500/[0.07]"
                  />
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CustodyGrainAvatar size="sm" />
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-foreground">
                        استلام حبوب العميل
                      </h3>
                      <p className="truncate text-[11px] text-muted-foreground">
                        حبوب مملوكة للعميل تُحفظ لدينا أمانة حتى الطحن أو التسليم
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!isFeeOnlyEdit && !isEditBlocked && (
                      <button
                        type="button"
                        onClick={() => setQuickGrainDialogOpen(true)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/15 active:scale-95 dark:text-amber-300"
                        title="إضافة صنف حبوب جديد"
                      >
                        <Plus className="size-3.5" />
                        <span className="hidden sm:inline">صنف حبوب</span>
                      </button>
                    )}
                    {!isEditMode && (
                      <button
                        type="button"
                        onClick={handleResetCounter}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95"
                        title="تفريغ الحقول وبدء سند جديد"
                      >
                        <RefreshCw className="size-3" />
                        <span className="hidden sm:inline">عملية جديدة</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* صاحب الأمانة ومستودع الحفظ */}
                <div className="shrink-0 space-y-2 border-b border-border/60 bg-surface/50 p-3 pb-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                        العميل صاحب الأمانة *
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
                        مستودع حفظ الأمانة *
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
                </div>

                {/* باحث أصناف الحبوب الموحّد (نفس محرك فاتورة المبيعات بهوية الأمانات) */}
                <div className="relative z-20 shrink-0 border-b border-border/60 bg-muted/20 p-3">
                  <CustodyGrainFinder
                    grains={effectiveGrainItems}
                    balances={balanceByItem}
                    addedIds={addedGrainIds}
                    hasCustomer={Boolean(customerId && warehouseId)}
                    loading={grainItems.isLoading}
                    disabled={isFeeOnlyEdit || isEditBlocked}
                    inputRef={searchInputRef}
                    onPick={handlePickGrain}
                    onTabForward={() => focusIntakeLines()}
                    onCreateNew={() => setQuickGrainDialogOpen(true)}
                  />
                </div>

                {/* بنود الحبوب المستلمة — عمود البنود الموحّد */}
                <div className="p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  <CustodyGrainLinesGrid
                    lines={gridLines}
                    locked={isFeeOnlyEdit || isEditBlocked}
                    lockedReason="مقفل بعد الطحن أو التسليم"
                    showBalanceAfter={!isEditMode && Boolean(customerId && warehouseId)}
                    focusLineKey={focusLine.key}
                    focusLineRequest={focusLine.request}
                    onBagsChange={setLineBags}
                    onKgChange={setLineKg}
                    onRemove={removeLine}
                    onRequestAdd={() => {
                      searchInputRef.current?.focus();
                      searchInputRef.current?.select();
                    }}
                    onExitForward={() => {
                      const target = receiptOnlyMode
                        ? document.getElementById("intake-submit")
                        : document.getElementById("intake-fee-per-unit");
                      (target as HTMLElement | null)?.focus();
                    }}
                    emptyExtra={
                      !isFeeOnlyEdit && !isEditBlocked && effectiveGrainItems.length > 0 ? (
                        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                          {effectiveGrainItems.slice(0, 6).map((g) => (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => handlePickGrain(g)}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-amber-500/25 bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition hover:border-amber-500/50 hover:bg-amber-500/[0.06] active:scale-95"
                            >
                              <Wheat className="size-3 text-amber-600 dark:text-amber-400" />
                              <span>{g.name_ar || g.name}</span>
                              {Number(g.package_weight_kg ?? 0) > 0 && (
                                <span className="text-[10px] text-muted-foreground">
                                  {fmtGrainQty(Number(g.package_weight_kg))} كجم
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      ) : null
                    }
                  />
                </div>
              </div>

              {/* ─── الجانب الأيسر: السلة الثابتة وأجور الخدمة والدفع (5 أعمدة) ─── */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة الملخص */}
                <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <ReceiptText className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <h3 className="truncate text-sm font-bold text-foreground">
                      {receiptOnlyMode ? "ملخص سند الاستلام" : "سلة الخدمة والأجور"}
                    </h3>
                  </div>
                  {receiptOnlyMode && (
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold",
                        isEditMode
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                      )}
                    >
                      {isEditMode
                        ? `تعديل ${editContextQuery.data?.document?.document_number ?? "السند"}`
                        : "سند جديد"}
                    </span>
                  )}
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

                {/* تاريخ السند — منتقي التاريخ الموحّد للنظام */}
                <div className="shrink-0 border-b border-border/60 px-3 py-2.5">
                  <PosDatePicker
                    value={documentDate}
                    onChange={setDocumentDate}
                    lang="ar"
                    label="تاريخ السند"
                    fiscalGuard
                    disabled={isEditBlocked}
                    className="w-full"
                    controlClassName="h-10 rounded-xl border-border/80 bg-background/80 text-xs"
                  />
                </div>

                {/* جسم السلة القابل للتمرير */}
                <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  {receiptOnlyMode ? (
                    <IntakeReceiptSummary
                      customer={selectedCustomer}
                      currencySymbol={currencySymbol}
                      custodyTotals={isEditMode ? null : custodyTotals}
                      hasWarehouse={Boolean(warehouseId)}
                      lines={gridLines}
                      totalBags={totalBags}
                      totalKg={totalKg}
                      notes={notes}
                      onNotesChange={setNotes}
                      notesDisabled={isEditBlocked}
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

                  {/* ملاحظة وخصم إضافي لسندات الأجور القديمة (قابل للطي) */}
                  {!receiptOnlyMode && (
                    <div>
                      <button
                        type="button"
                        data-form-nav
                        data-form-nav-advance
                        onClick={() => setShowAdditionalFields((visible) => !visible)}
                        aria-expanded={showAdditionalFields}
                        className="flex w-full cursor-pointer items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted/40"
                      >
                        <span className="flex items-center gap-1.5">
                          <StickyNote className="size-3 text-muted-foreground" />
                          <span>ملاحظة أو خصم</span>
                        </span>
                        {notes.trim() || (Number(discount) || 0) > 0 ? (
                          <span className="rounded-full bg-primary/10 px-2 text-[9px] font-bold text-primary">
                            مُدخل
                          </span>
                        ) : (
                          <ChevronDown
                            className={cn(
                              "size-3.5 transition-transform",
                              showAdditionalFields && "rotate-180",
                            )}
                          />
                        )}
                      </button>
                      {showAdditionalFields && (
                        <div className="mt-1.5 grid grid-cols-1 gap-2 animate-in fade-in sm:grid-cols-3">
                          <div className="sm:col-span-2">
                            <input
                              id="intake-note"
                              value={notes}
                              onChange={(e) => setNotes(e.target.value)}
                              data-form-nav
                              placeholder="ملاحظة على الفاتورة (اختياري)…"
                              className={cn(POS_FIELD_CLASS, "w-full")}
                            />
                          </div>
                          <div>
                            <AmountInput
                              id="intake-discount"
                              value={discount === "" ? null : Number(discount)}
                              onValueChange={(v) => setDiscount(v == null ? "" : String(v))}
                              min={0}
                              showInWords={false}
                              data-form-nav
                              placeholder="الخصم 0.00"
                              className={cn(
                                "h-9 rounded-xl border-border bg-background text-xs",
                                discountInvalid && "border-rose-500 text-rose-600",
                              )}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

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
                          value: `${withCurrencySymbol(fmtNum(currentSubtotal), currencySymbol)}`,
                        },
                        ...(currentDiscount > 0
                          ? [
                              {
                                label: "الخصم الممنوح",
                                value: `− ${withCurrencySymbol(fmtNum(currentDiscount), currencySymbol)}`,
                                className: "text-rose-600 dark:text-rose-400 font-semibold",
                              },
                            ]
                          : []),
                      ]}
                      highlightRows={[
                        {
                          label: "المبلغ المدفوع",
                          value: `${withCurrencySymbol(fmtNum(cashPaid), currencySymbol)}`,
                          className: "text-emerald-600 dark:text-emerald-400 font-semibold",
                        },
                        ...(advanceApplied > 0
                          ? [
                              {
                                label: "المخصوم من رصيد العميل الدائن",
                                value: `${withCurrencySymbol(fmtNum(advanceApplied), currencySymbol)}`,
                                className: "text-sky-600 dark:text-sky-400 font-semibold",
                              },
                            ]
                          : []),
                        ...(remainingDue > 0
                          ? [
                              {
                                label: "المتبقي كدين آجل",
                                value: `${withCurrencySymbol(fmtNum(remainingDue), currencySymbol)}`,
                                className: "text-amber-600 dark:text-amber-400 font-bold",
                              },
                            ]
                          : payment.change > 0
                            ? [
                                {
                                  label: "الباقي للعميل",
                                  value: `${withCurrencySymbol(fmtNum(payment.change), currencySymbol)}`,
                                  className: "text-sky-600 dark:text-sky-400 font-semibold",
                                },
                              ]
                            : []),
                      ]}
                      totalLabel="صافي الفاتورة الإجمالي"
                      total={`${withCurrencySymbol(fmtNum(grandTotal), currencySymbol)}`}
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
                          المتبقي ({withCurrencySymbol(fmtNum(remainingDue), currencySymbol)}) كدين
                          آجل على: <strong>{selectedCustomer.name}</strong>
                        </span>
                      ) : (
                        <span>⚠️ يلزم اختيار عميل مسجل لتقييد المبلغ المتبقي كدين آجل.</span>
                      )}
                    </div>
                  )}
                </div>

                {/* تذييل ثابت: جاهزية السند + زر التسجيل (يلتصق بأسفل الشاشة على الجوال) */}
                <div className="sticky bottom-0 z-10 shrink-0 space-y-2 border-t border-border/70 bg-card/95 p-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 lg:static">
                  {intakeMissing.length > 0 && !submit.isPending && !editMutation.isPending && (
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="font-semibold">لإكمال السند:</span>
                      {intakeMissing.map((item) => (
                        <span
                          key={item}
                          className="inline-flex items-center gap-1 rounded-full border border-dashed border-border bg-surface-2/60 px-2 py-0.5 font-semibold text-foreground/75"
                        >
                          <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                  <button
                    id="intake-submit"
                    type="button"
                    data-form-nav
                    disabled={!canSubmit || submit.isPending || editMutation.isPending}
                    onClick={handlePrimarySubmit}
                    className={cn(
                      "group relative flex h-12 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-3 text-start shadow-sm transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none focus-visible:outline-none focus-visible:ring-4",
                      isEditMode || (!receiptOnlyMode && remainingDue > 0)
                        ? "bg-amber-600 text-white hover:bg-amber-700 focus-visible:ring-amber-400/40"
                        : "bg-primary text-primary-foreground hover:brightness-110 focus-visible:ring-primary/30",
                    )}
                  >
                    <Wheat
                      aria-hidden
                      className="pointer-events-none absolute -bottom-3 -start-2 size-14 rotate-12 opacity-[0.12]"
                    />
                    <span className="relative grid size-8 shrink-0 place-items-center rounded-lg bg-white/15">
                      {submit.isPending || editMutation.isPending ? (
                        <RefreshCw className="size-4 animate-spin" />
                      ) : isEditMode ? (
                        <Pencil className="size-4" />
                      ) : (
                        <CheckCircle2 className="size-[18px]" />
                      )}
                    </span>
                    <span className="relative min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold leading-5">
                        {submit.isPending || editMutation.isPending
                          ? isEditMode
                            ? "جارٍ عكس القيود وإعادة الترحيل…"
                            : receiptOnlyMode
                              ? "جارٍ تسجيل سند الاستلام…"
                              : "جارٍ إصدار الفاتورة وتأكيد الاستلام…"
                          : isEditMode
                            ? "مراجعة واعتماد تعديل السند"
                            : receiptOnlyMode
                              ? "تسجيل سند الاستلام"
                              : "تسجيل الاستلام وإصدار الفاتورة"}
                      </span>
                      <span className="block truncate text-[10.5px] font-medium leading-4 opacity-80">
                        {validLineCount > 0
                          ? `${fmtGrainQty(validLineCount)} ${validLineCount === 1 ? "صنف" : "أصناف"} · ${fmtGrainQty(totalBags)} كيس · ${fmtGrainQty(totalKg)} كجم`
                          : "أضف صنفاً وكمية لتفعيل التسجيل"}
                      </span>
                    </span>
                    <kbd className="relative hidden shrink-0 rounded-md border border-current/25 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-medium opacity-85 sm:inline">
                      Ctrl+↵
                    </kbd>
                  </button>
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
            title={
              printDoc.title ? `معاينة وطباعة ${printDoc.title}` : "معاينة وطباعة سند الاستلام"
            }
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
            setLines((prev) => [...prev, { itemId: productId, bags: "", kg: "" }]);
            // التركيز ينتظر ظهور الصنف الجديد بعد إعادة جلب الكاش
            setFocusLine((prev) => ({ key: `${productId}#0`, request: prev.request + 1 }));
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
interface IntakeSummaryLine {
  key: string;
  name: string;
  packKg?: number | null;
  bags: string;
  kg: string;
}

/**
 * ملخص سند الاستلام (الأجور تُحتسب عند الطحن):
 *   ① صاحب الأمانة ورصيده   ② الحبوب المستلمة سطراً سطراً
 *   ③ بطاقة الوزن الإجمالي    ④ ملاحظة السند
 */
function IntakeReceiptSummary({
  customer,
  currencySymbol,
  custodyTotals,
  hasWarehouse,
  lines,
  totalBags,
  totalKg,
  notes,
  onNotesChange,
  notesDisabled,
}: {
  customer: CustomerOption | null | undefined;
  currencySymbol: string;
  custodyTotals: { bags: number; kg: number; items: number } | null;
  hasWarehouse: boolean;
  lines: IntakeSummaryLine[];
  totalBags: number;
  totalKg: number;
  notes: string;
  onNotesChange: (value: string) => void;
  notesDisabled?: boolean;
}) {
  const filled = lines.filter((l) => (Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0);
  const weight = fmtGrainWeight(totalKg);
  const balance = Number(customer?.balance ?? 0);

  return (
    <div className="space-y-3">
      {/* ① صاحب الأمانة */}
      <section aria-label="صاحب الأمانة">
        <SummaryHeading index={1} title="صاحب الأمانة" />
        {customer ? (
          <div className={cn("rounded-xl border p-2.5", partyToneClasses(customer.name).surface)}>
            <div className="flex items-center gap-2.5">
              <PartyAvatar name={customer.name} className="size-9 text-sm" />
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "truncate text-[13.5px] font-bold",
                    partyToneClasses(customer.name).text,
                  )}
                >
                  {customer.name}
                </p>
                {customer.phone ? (
                  <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Phone className="size-3" />
                    <span dir="ltr">{toSystemDigits(customer.phone)}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">بدون رقم هاتف</p>
                )}
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="rounded-lg bg-background/80 px-2 py-1.5">
                <dt className="text-muted-foreground">أمانته لدينا</dt>
                <dd className="mt-0.5 font-mono text-[12.5px] font-bold text-foreground">
                  {!hasWarehouse || !custodyTotals
                    ? "—"
                    : custodyTotals.kg > 0 || custodyTotals.bags > 0
                      ? `${fmtGrainQty(custodyTotals.kg)} كجم`
                      : "لا يوجد"}
                </dd>
                {hasWarehouse && custodyTotals && custodyTotals.items > 0 && (
                  <dd className="text-[10px] text-muted-foreground">
                    {fmtGrainQty(custodyTotals.bags)} كيس · {fmtGrainQty(custodyTotals.items)}{" "}
                    {custodyTotals.items === 1 ? "صنف" : "أصناف"}
                  </dd>
                )}
              </div>
              <div className="rounded-lg bg-background/80 px-2 py-1.5">
                <dt className="text-muted-foreground">الحساب المالي</dt>
                <dd
                  className={cn(
                    "mt-0.5 font-mono text-[12.5px] font-bold",
                    balance > 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {withCurrencySymbol(fmtNum(Math.abs(balance)), currencySymbol)}
                </dd>
                <dd className="text-[10px] text-muted-foreground">
                  {balance > 0 ? "مستحق عليه" : balance < 0 ? "رصيد له" : "خالص"}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border/80 px-3 py-3 text-center text-[11.5px] text-muted-foreground">
            اختر العميل صاحب الحبوب لعرض أمانته ورصيده
          </div>
        )}
      </section>

      {/* ② الحبوب المستلمة */}
      <section aria-label="الحبوب المستلمة">
        <SummaryHeading
          index={2}
          title="الحبوب المستلمة"
          trailing={
            lines.length > 0 ? (
              <span className="text-[10.5px] font-semibold text-muted-foreground">
                {fmtGrainQty(lines.length)} {lines.length === 1 ? "صنف" : "أصناف"}
              </span>
            ) : null
          }
        />
        {lines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/80 px-3 py-3 text-center text-[11.5px] text-muted-foreground">
            ستظهر هنا أصناف الحبوب بعد إضافتها
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
            {lines.map((line) => {
              const bags = Number(line.bags) || 0;
              const kg = Number(line.kg) || 0;
              const empty = bags <= 0 && kg <= 0;
              return (
                <li
                  key={line.key}
                  className={cn(
                    "flex items-center gap-2.5 bg-background/60 px-2.5 py-2",
                    empty && "opacity-60",
                  )}
                >
                  <CustodyGrainAvatar size="xs" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-foreground">
                      {line.name}
                    </p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {empty
                        ? "لم تُدخل الكمية بعد"
                        : `${fmtGrainQty(bags)} كيس${
                            Number(line.packKg ?? 0) > 0
                              ? ` × ${fmtGrainQty(Number(line.packKg))} كجم`
                              : ""
                          }`}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <span className="font-mono text-[13.5px] font-bold tabular-nums text-foreground">
                      {fmtGrainQty(kg)}
                    </span>
                    <span className="ms-0.5 text-[10px] font-semibold text-muted-foreground">
                      كجم
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ③ إجمالي الاستلام */}
      <section
        aria-label="إجمالي الاستلام"
        className="relative overflow-hidden rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-400/[0.14] via-amber-500/[0.06] to-transparent p-3"
      >
        <Wheat
          aria-hidden
          className="pointer-events-none absolute -bottom-4 -start-3 size-24 -rotate-12 text-amber-500/[0.12]"
        />
        <div className="relative flex items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-200">
              إجمالي الوزن المستلم
              <CustodyBadge />
            </p>
            <p className="mt-1 font-mono text-[26px] font-black leading-none tabular-nums text-foreground">
              {weight.value}
              <span className="ms-1 text-sm font-bold text-muted-foreground">{weight.unit}</span>
            </p>
          </div>
          <div className="space-y-1 text-end text-[11px]">
            <p className="rounded-lg bg-background/70 px-2 py-0.5 font-semibold text-foreground">
              <span className="font-mono">{fmtGrainQty(totalBags)}</span> كيس
            </p>
            <p className="rounded-lg bg-background/70 px-2 py-0.5 font-semibold text-foreground">
              <span className="font-mono">{fmtGrainQty(filled.length)}</span>{" "}
              {filled.length === 1 ? "صنف" : "أصناف"}
            </p>
          </div>
        </div>
        <div className="relative mt-2.5 flex items-center justify-between gap-2 border-t border-amber-500/20 pt-2 text-[11px]">
          <span className="text-amber-900/80 dark:text-amber-100/80">
            الأجور تُحتسب عند الطحن على الكمية المطحونة فعلياً
          </span>
          <Link
            to="/milling/milling"
            title="فتح شاشة طحن الحبوب"
            aria-label="فتح شاشة طحن الحبوب"
            className="grid size-7 shrink-0 place-items-center rounded-lg bg-background/80 text-amber-700 ring-1 ring-amber-500/25 transition hover:bg-background dark:text-amber-300"
          >
            <ChevronLeft className="size-4" />
          </Link>
        </div>
      </section>

      {/* ④ ملاحظة السند */}
      <PosLabeledField label="ملاحظة على السند" icon={<StickyNote />} htmlFor="intake-note">
        <input
          id="intake-note"
          value={notes}
          disabled={notesDisabled}
          onChange={(e) => onNotesChange(e.target.value)}
          data-form-nav
          placeholder="مثلاً: الحبوب بها رطوبة، أو اسم السائق… (اختياري)"
          className={cn(POS_FIELD_CLASS, "w-full")}
        />
      </PosLabeledField>
    </div>
  );
}

function SummaryHeading({
  index,
  title,
  trailing,
}: {
  index: number;
  title: string;
  trailing?: ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <h4 className="flex items-center gap-1.5 text-[12px] font-bold text-foreground">
        <span className="grid size-4 place-items-center rounded-full bg-amber-500/15 font-mono text-[9.5px] font-black text-amber-700 dark:text-amber-300">
          {toSystemDigits(index)}
        </span>
        {title}
      </h4>
      {trailing}
    </div>
  );
}
