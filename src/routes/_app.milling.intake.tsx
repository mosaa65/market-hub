/**
 * /milling/intake — استلام وفواتير (كاونتر المطحنة ونقطة الخدمة الموحدة).
 *
 * العميل + الحبوب (أنواع متعددة) + الأكياس + الوزن (من الميزان)
 * + أجرة الطحن حسب وحدة الخدمة (كيس أو كجم) + الخصم + طريقة الدفع + المدفوع/الآجل
 * = سند استلام واحد + فاتورة مبيعات رسمية في نفس المعاملة الفورية.
 */
import { createFileRoute, useSearch, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo } from "react";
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
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { PartyPicker } from "@/components/commerce/party-picker";
import { useI18n } from "@/lib/i18n";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { getUnifiedPrintSettings, printUnifiedDocument, type PrintRequest } from "@/lib/printing";
import { DocumentShareDialog } from "@/components/communication/document-share-dialog";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  createMillingServiceDocument,
  createMillingServiceDocumentMulti,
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
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import { PaymentSplitCatalogDialog, type PaymentSplitTender } from "@/components/ui/payment-method";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { ProductPicker } from "@/components/products/product-picker";
import { ProductLinesEditor } from "@/components/products/product-lines-editor";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  getPaymentMethodDefinition,
  toLegacyPaymentValue,
  paymentMethodLabel,
} from "@/lib/payments/payment-methods";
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

export const Route = createFileRoute("/_app/milling/intake")({
  validateSearch: (search: Record<string, unknown>): { docId?: string } => ({
    docId: typeof search.docId === "string" ? search.docId : undefined,
  }),
  head: () => ({ meta: [{ title: "استلام وفواتير — فورتكس ERP" }] }),
  component: MillingIntakePage,
});

interface CustomerOption {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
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
  const { docId: initialDocId } = useSearch({ from: "/_app/milling/intake" });

  const currencySymbol = useMemo(() => getCompanyCurrencySymbol(), []);
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const { lang } = useI18n();

  // الحقول الأساسية — تبدأ فارغة لتفادي إزعاج الـ 0
  const [customerId, setCustomerId] = useState("");
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [notes, setNotes] = useState("");
  const [showAdditionalFields, setShowAdditionalFields] = useState(false);

  /**
   * أسطر الاستلام: نوع حبوب مستقل لكل سطر (بر 50كجم ×10 + بر 25كجم ×10 + ...)
   * كل سطر: صنف + عدد الأكياس + الوزن (من الميزان مباشرة).
   */
  const [lines, setLines] = useState<{ itemId: string; bags: string; kg: string }[]>([
    { itemId: "", bags: "", kg: "" },
  ]);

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
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [quickGrainDialogOpen, setQuickGrainDialogOpen] = useState(false);

  // استعلام العملاء مع الهاتف والرصيد
  const customers = useQuery({
    queryKey: ["milling", "customers"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name, phone, balance, is_system")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as CustomerOption[];
    },
  });

  const selectedCustomer = useMemo(
    () => (customers.data ?? []).find((c) => c.id === customerId),
    [customers.data, customerId],
  );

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

  // تحديد المستودع الافتراضي تلقائياً
  useEffect(() => {
    if (warehouseId) return;
    const list = warehouses.data ?? [];
    const preferred = list.find((w) => w.is_default) ?? list[0];
    if (preferred) setWarehouseId(preferred.id);
  }, [warehouses.data, warehouseId]);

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
  const billingBasis = serviceUnit.basis;
  const billingUnitLabel = billingBasis === "PER_BAG" ? "كيس" : "كجم";

  // ضبط السعر الافتراضي من سعر البيع في صنف الخدمة لكل وحدة فوترة.
  useEffect(() => {
    if (!feePerUnit && serviceItem.data) {
      const defaultRate = Number(serviceItem.data.sale_price || 0);
      if (defaultRate > 0) setFeePerUnit(String(defaultRate));
    }
  }, [serviceItem.data, feePerUnit]);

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

  // احتساب الإجمالي التلقائي للأكياس والوزن وسعر الخدمة
  // ─ أدوات أسطر الاستلام (تعدد أنواع الحبوب في عملية واحدة) ─
  function addLine() {
    setServicePrice("");
    setLines((ls) => [...ls, { itemId: "", bags: "", kg: "" }]);
  }

  function removeLine(idx: number) {
    setServicePrice("");
    setLines((ls) => (ls.length > 1 ? ls.filter((_, i) => i !== idx) : ls));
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
        const item = (grainItems.data ?? []).find((g: ProductOption) => g.id === line.itemId);
        const unit = Number(item?.package_weight_kg ?? 0);
        const autoKg = b > 0 && unit > 0 ? String(b * unit) : line.kg;
        return { ...line, bags: v, kg: autoKg };
      }),
    );
  }

  /** تغيير الصنف لسطر — يعيد تعبئة الوزن تلقائياً إذا كان هناك عدد أكياس */
  function setLineItem(idx: number, itemId: string) {
    setServicePrice("");
    setLines((current) =>
      current.map((line, index) => {
        if (index !== idx) return line;
        const item = (grainItems.data ?? []).find((g: ProductOption) => g.id === itemId);
        const unit = Number(item?.package_weight_kg ?? 0);
        const bags = Number(line.bags) || 0;
        const autoKg = bags > 0 && unit > 0 ? String(bags * unit) : line.kg;
        return { ...line, itemId, kg: autoKg };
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

  const payment = usePaymentPanel({
    total: grandTotal,
    state: { method: paymentMethod, paidRaw: paid, customerId },
    customers: customers.data ?? [],
  });
  const isCredit = payment.isCredit;
  const currentPaid = payment.paid;
  const remainingDue = payment.remaining;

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

  const canSubmit = Boolean(
    customerId &&
    warehouseId &&
    Boolean(serviceItem.data?.id) &&
    lines.some((l) => l.itemId && ((Number(l.bags) || 0) > 0 || (Number(l.kg) || 0) > 0)) &&
    billedQuantity > 0 &&
    currentSubtotal > 0 &&
    !discountInvalid &&
    payment.isPayable,
  );

  const submit = useMutation({
    mutationFn: async () => {
      if (!payment.isPayable) throw new Error(payment.blockingReason ?? "بيانات الدفع غير صالحة.");
      return createMillingServiceDocumentMulti({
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
        paid: currentPaid,
        paymentSplits: paymentSplits.length > 1 ? paymentSplits : null,
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر تسجيل الاستلام.");
        return;
      }
      const created = res.data ?? null;
      setCreatedDocument(created);
      toast.success("تم تسجيل الاستلام وإصدار الفاتورة الرسمية بنجاح.");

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
      setLines([{ itemId: "", bags: "", kg: "" }]);
      setNotes("");
      setPaid("");
      setSplitPayments([]);
      setPaymentMethod("cash");
      setPaidAuto(true);
      setDiscount("");

      void qc.invalidateQueries({ queryKey: ["milling"] });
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
      grandTotal: Number(activeDetails?.sales_invoices?.total ?? grandTotal),
      paidAmount: Number(activeDetails?.sales_invoices?.paid ?? currentPaid),
      remainingAmount: remainingDue,
    };
  }, [
    createdDocument,
    effectiveGrainTypeName,
    effectiveIntakeGrainLines,
    activeDetails,
    grandTotal,
    currentPaid,
    remainingDue,
  ]);

  // إعادة ضبط الكاونتر لاستلام جديد
  function handleResetCounter() {
    setSavedIntakeGrains([]);
    setCreatedDocument(null);
    setActiveDetails(null);
    setPrintDoc(null);
    setQuickReceiptOpen(false);
    setShowWorkflow(false);
    setLines([{ itemId: "", bags: "", kg: "" }]);
    setNotes("");
    setPaid("");
    setPaidAuto(true);
    setDiscount("");
  }

  return (
    <ModuleGuard moduleId="milling_operations">
      <div ref={formScopeRef} data-form-nav-scope className="mx-auto max-w-7xl space-y-4 p-4">
        {/* شريط العنوان الرسمي */}
        <PageHeader
          title="استلام الحبوب وخدمات الطحن"
          subtitle="استلام عدة أنواع حبوب في سند واحد مع فاتورة أجور رسمية على العملية كلها."
          actions={
            <Link
              to="/milling/records"
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted"
            >
              <FileText className="size-4 text-primary" />
              <span>سجلات الاستلام والتسليم</span>
            </Link>
          }
        />

        {/* الكاونتر الرئيسي: شبكة استلام وحبوب (يمين) + سلة فواتير ودفع كاشير (يسار) */}
        <div className="grid gap-4 lg:grid-cols-12 lg:items-start">
          {/* الجانب الأيمن: بيانات الاستلام وحبوب العميل (7 أعمدة) */}
          <MillingPanel className="lg:col-span-7">
            <MillingSectionTitle
              icon={<Scale className="h-4 w-4" />}
              title="بيانات استلام حبوب العميل"
              subtitle="تسجيل أنواع الحبوب والأكياس والوزن الفعلي بدقة."
            />

            <div className="space-y-4 p-4">
              {/* العميل والمستودع جنباً إلى جنب بتصميم متناسق وأنيق */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <MillingField label="العميل صاحب الحبوب *">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <PartyPicker
                      options={customers.data ?? []}
                      value={customerId}
                      onChange={setCustomerId}
                      lang={lang}
                      label={lang === "ar" ? "العميل" : "Customer"}
                      emptyLabel={lang === "ar" ? "اختر العميل…" : "Select customer…"}
                      kind="customer"
                      className="h-10 min-w-0 flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickCustomerOpen(true)}
                      className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-xs transition hover:border-primary/40 hover:bg-primary/15 active:scale-95 cursor-pointer"
                      title={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                      aria-label={lang === "ar" ? "إضافة عميل جديد" : "Add customer"}
                    >
                      <UserPlus className="h-4 w-4" />
                    </button>
                  </div>
                </MillingField>

                <MillingField label="المستودع / المخزن *">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <WarehousePicker
                      options={(warehouses.data ?? []).map((w) => ({
                        id: w.id,
                        name: w.name,
                        name_ar: w.name_ar,
                        is_default: Boolean(w.is_default),
                      }))}
                      value={warehouseId}
                      onChange={setWarehouseId}
                      lang={lang}
                      onAddNew={() => setQuickWarehouseOpen(true)}
                      className="h-10 min-w-0 flex-1 rounded-2xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickWarehouseOpen(true)}
                      className="grid size-9 shrink-0 place-items-center rounded-full border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/15 active:scale-95 cursor-pointer"
                      title={lang === "ar" ? "إضافة مستودع جديد" : "Add warehouse"}
                      aria-label={lang === "ar" ? "إضافة مستودع جديد" : "Add warehouse"}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </MillingField>
              </div>

              {/* بطاقة معلومات العميل المختار (هاتف ورصيد حالي) */}
              {selectedCustomer && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-surface-2/60 px-3.5 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-foreground">{selectedCustomer.name}</span>
                    {selectedCustomer.phone && (
                      <span className="flex items-center gap-1 text-muted-foreground">
                        <Phone className="h-3 w-3 text-muted-foreground" />
                        <Mono className="[direction:ltr]">{selectedCustomer.phone}</Mono>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">رصيد الحساب المالي:</span>
                    <span
                      className={`font-bold tabular-nums ${
                        Number(selectedCustomer.balance ?? 0) > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      {fmtNum(Math.abs(Number(selectedCustomer.balance ?? 0)))} {currencySymbol}
                      {Number(selectedCustomer.balance ?? 0) > 0 ? " (عليه)" : " (له/خالص)"}
                    </span>
                  </div>
                </div>
              )}

              {/* أسطر الحبوب المستلمة — المحرّر الموحّد المشترك مع الطحن والتسليم */}
              <div className="space-y-2.5 rounded-2xl border border-border/80 bg-surface-2/30 p-3">
                {/*
                  لا زر «إضافة نوع حبوب» هنا: زر الإضافة موجود فوق عند اختيار
                  المستودع، وتكراره في ترويسة القسم كان يعطي نفس الإجراء
                  باسمين مختلفين في شاشة واحدة. يبقى زر واحد فقط، ويظهر
                  زر «أضف أول نوع» أدناه حين لا توجد أصناف إطلاقًا.
                */}
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-foreground">أنواع الحبوب المستلمة</h4>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    سطر لكل نوع حبوب: اختر الصنف، ثم عدد الأكياس، والوزن الفعلي من الميزان.
                  </p>
                </div>

                {grainItems.data && grainItems.data.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[11px]">
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      لا توجد أصناف حبوب مهيأة بعد — أضف واحدًا لتستطيع الاستلام.
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickGrainDialogOpen(true)}
                      className="rounded-lg bg-amber-500 px-2 py-1 font-bold text-white hover:bg-amber-600"
                    >
                      أضف أول نوع
                    </button>
                  </div>
                ) : null}

                <ProductLinesEditor
                  lines={lines.map((l) => ({
                    itemId: l.itemId,
                    bags: Number(l.bags) || 0,
                    kg: Number(l.kg) || 0,
                  }))}
                  onChange={(index, patch) => {
                    // الشاشة تعمل بنصوص لأن الحقول تُفرَّغ بيضاء؛ التصحيح هنا
                    // إلى `ProductLineValue` ثم تُعاد إلى نصوص الحقل.
                    if (patch.bags !== undefined) setLineBags(index, String(patch.bags));
                    if (patch.kg !== undefined) setLineKg(index, String(patch.kg));
                    if (patch.itemId !== undefined) setLineItem(index, patch.itemId);
                  }}
                  onAdd={addLine}
                  onRemove={removeLine}
                  items={(grainItems.data ?? []).map((g: ProductOption) => ({
                    id: g.id,
                    nameAr: g.name_ar || g.name,
                    sku: g.sku,
                    item_class: g.item_class,
                    package_weight_kg: g.package_weight_kg,
                  }))}
                  classes={["RAW_MATERIAL"]}
                  pickerLoading={grainItems.isLoading}
                  placeholder="اختر نوع الحبوب المستلمة…"
                  bagsLabel="عدد الأكياس"
                  kgLabel="الوزن الفعلي (كجم)"
                  addLabel="إضافة نوع حبوب آخر"
                  ariaLabel="الحبوب المستلمة"
                />

                {/* شريط إجماليات الاستلام */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 p-3 text-xs">
                  <div className="flex items-center gap-3">
                    <span>
                      أنواع الحبوب:{" "}
                      <strong className="text-foreground">
                        {lines.filter((l) => l.itemId).length}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      إجمالي الأكياس:{" "}
                      <strong className="text-foreground">{fmtNum(totalBags)}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      إجمالي الوزن: <strong className="text-foreground">{fmtNum(totalKg)}</strong>{" "}
                      كجم
                    </span>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    أجور الطحن تُحتسب على إجمالي الأكياس للعملية كلها
                  </span>
                </div>
              </div>

              {/* ملاحظات الاستلام */}
              <MillingField
                label="ملاحظات الاستلام"
                hint="اختيارية — أي تفاصيل أو ملاحظات خاصة بالدفعة المستلمة."
              >
                <MillingInput
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: دفعة حبوب خام — تفريغ مستعجل"
                />
              </MillingField>

              {/* رصيد حبوب العميل المتبقي في هذا المخزن */}
              {customerId && warehouseId && (
                <div className="rounded-xl border border-border/80 bg-muted/30 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-foreground">
                      رصيد الحبوب الحالي للعميل في هذا المستودع:
                    </span>
                    <span className="text-[11px] text-muted-foreground">مشتق من حركات السجل</span>
                  </div>
                  {(balances.data ?? []).filter((b) => b.bags_balance > 0 || b.kg_balance > 0)
                    .length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">
                      لا يوجد رصيد سابق للعميل حالياً (أول استلام).
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {(balances.data ?? [])
                        .filter((b) => b.bags_balance > 0 || b.kg_balance > 0)
                        .map((b) => (
                          <div
                            key={b.item_id}
                            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1 text-xs"
                          >
                            <span className="font-semibold text-foreground">{b.name_ar}:</span>
                            <span className="font-bold text-primary">
                              {fmtNum(b.bags_balance)} كيس
                            </span>
                            <span className="text-muted-foreground">
                              ({fmtNum(b.kg_balance)} كجم)
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </MillingPanel>

          {/* الجانب الأيسر: سلة الفاتورة والدفع بنمط الكاشير ونقطة البيع (POS) */}
          <MillingPanel className="lg:col-span-5 flex flex-col justify-between lg:sticky lg:top-4 lg:h-[calc(100dvh-6rem)] lg:self-start">
            <div className="flex min-h-0 flex-1 flex-col">
              <MillingSectionTitle
                icon={<ReceiptText className="h-4 w-4" />}
                title="سلة الخدمة والحساب المالي"
                subtitle="فاتورة مبيعات وأجور رسمية بنمط نقطة البيع (POS)."
                action={
                  <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                    كاونتر فوري
                  </span>
                }
              />

              {/* جسم السلة: بطاقة بند الخدمة المعتمد (بدل أصناف المنتجات) */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
                <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-3.5 space-y-3 dark:border-primary/30 dark:bg-primary/[0.08]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="grid h-8 w-8 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                        <Sparkles className="h-4 w-4" />
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold text-muted-foreground block">
                          بند الخدمة المعتمد:
                        </span>
                        <span className="text-sm font-bold text-foreground">
                          {serviceItem.data?.name_ar || serviceItem.data?.name || "أجور طحن وتجهيز"}
                        </span>
                      </div>
                    </div>
                    <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      أجور تشغيل
                    </span>
                  </div>

                  {/*
                    حقلان فقط: أجرة الوحدة، والإجمالي.

                    كان فيهما تكرار مرّتين: `hint` الحقل الأول يقول «سعر الخدمة
                    لكل …» بينما العنوان نفسه يقولها، و`hint` الثاني يعيد كتابة
                    ضرب «الكمية × السعر» كاملة تحت المبلغ؛ ثم يظهر نفس الضرب
                    ثالث مرة في شريط «حسبة الخدمة». أرقام الحقل وقيمه المكررة
                    لا تضيف معلومة، بل تدفع المحتوى للأسفل.
                  */}
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <MillingField label={`أجر الطحن لكل ${billingUnitLabel}`}>
                      <AmountInput
                        min={0}
                        showInWords={false}
                        placeholder="1000"
                        aria-label={`أجر الطحن لكل ${billingUnitLabel}`}
                        value={feePerUnit === "" ? null : Number(feePerUnit)}
                        onValueChange={(v) => {
                          setFeePerUnit(v == null ? "" : String(v));
                          setServicePrice("");
                        }}
                        className="font-bold"
                      />
                    </MillingField>

                    <MillingField label="إجمالي أجور الخدمة">
                      <AmountInput
                        min={0}
                        showInWords={false}
                        placeholder="0.00"
                        aria-label="إجمالي أجور الخدمة"
                        value={currentSubtotal === 0 ? null : currentSubtotal}
                        onValueChange={(v) => setServicePrice(v == null ? "" : String(v))}
                        className="font-black text-amber-600 dark:text-amber-400"
                      />
                    </MillingField>
                  </div>
                  {Number(serviceItem.data?.sale_price) <= 0 && !feePerUnit ? (
                    <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      لم يُحدد سعر بيع للخدمة؛ أدخل الأجرة لكل {billingUnitLabel} قبل إصدار
                      الفاتورة.
                    </p>
                  ) : null}

                  <p className="text-[11px] leading-5 text-muted-foreground">
                    التكلفة المرجعية للصنف:{" "}
                    {Number(serviceItem.data?.cost_price) > 0
                      ? `${fmtNum(Number(serviceItem.data?.cost_price))} ${currencySymbol} / ${billingUnitLabel}`
                      : "غير محددة"}
                    . التكلفة الفعلية تُحسب من المصروفات المرحلة على مركز خدمة الطحن.
                    {!serviceUnit.recognized
                      ? " تحقق من أن وحدة صنف الخدمة الأساسية هي كيس أو كجم حتى تتطابق التكلفة المرجعية مع وحدة الفوترة."
                      : ""}
                  </p>
                </div>
              </div>
            </div>

            {/* أسفل السلة: طريقة الدفع، المدفوع، الملاحظة، والإجماليات بنمط سلة نقطة البيع (POS) المعتمدة */}
            <div className="shrink-0 space-y-2.5 border-t border-border/70 bg-surface/95 p-3.5 pt-2.5">
              {/* ─── صف طريقة الدفع والمبلغ المدفوع ─── */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:items-start">
                <div className="col-span-1 sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-muted-foreground">
                      طريقة الدفع
                    </span>
                    <div className="flex items-center gap-1 text-[10px]">
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={handlePayFull}
                        className="font-bold text-emerald-600 hover:underline"
                        title="سداد كامل نقداً — Alt+1"
                      >
                        سداد كامل
                      </button>
                      <span>·</span>
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={handleSetFullCredit}
                        className="font-bold text-purple-600 hover:underline"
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
                      setSplitPayments([]);
                      if (getPaymentMethodDefinition(method)?.isCreditTerm) {
                        setPaid("");
                      }
                    }}
                    disabled={submit.isPending}
                    className="min-w-0"
                    settlementClassName="w-full sm:w-[calc(150%+0.25rem)]"
                    onChooseSplit={() => setSplitEditorOpen(true)}
                    isSplitMode={paymentMethod === "split"}
                    splitSummary={
                      paymentMethod === "split"
                        ? `${splitPayments.length} ${splitPayments.length === 1 ? "طريقة" : "طرق"}`
                        : undefined
                    }
                  />
                </div>

                <div className="col-span-1">
                  <PosLabeledField
                    label="المبلغ المدفوع"
                    icon={<Wallet className="size-3" />}
                    emphasis
                  >
                    <AmountInput
                      id="intake-paid"
                      value={isCredit ? null : paid === "" ? null : Number(paid)}
                      onValueChange={(v) => {
                        setPaidAuto(false);
                        setPaid(v == null ? "" : String(v));
                      }}
                      min={0}
                      showInWords={false}
                      disabled={isCredit}
                      data-form-nav
                      placeholder={isCredit ? "0.00 (آجل)" : "المدفوع"}
                      className={cn(
                        POS_FIELD_EMPHASIS_CLASS,
                        isCredit && "cursor-not-allowed opacity-60",
                        isOverpaid && "border-destructive text-destructive",
                      )}
                    />
                  </PosLabeledField>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdditionalFields((visible) => !visible)}
                  aria-expanded={showAdditionalFields}
                  className="flex w-full items-center justify-between rounded-xl px-2 py-1 text-[10px] font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="size-3 text-primary" />
                    ملاحظة وخصم اختياري
                  </span>
                  {notes.trim() || (Number(discount) || 0) > 0 ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                      مُدخل
                    </span>
                  ) : (
                    <span className="text-primary">
                      {showAdditionalFields ? "إخفاء ▲" : "إظهار ▼"}
                    </span>
                  )}
                </button>
                {showAdditionalFields && (
                  <div className="mt-1 flex animate-in fade-in items-end gap-1.5 duration-200">
                    <PosLabeledField
                      label="الملاحظة على الفاتورة"
                      icon={<StickyNote className="size-3" />}
                      htmlFor="intake-note"
                      className="flex-1"
                    >
                      <input
                        id="intake-note"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        data-form-nav
                        placeholder="ملاحظة على الفاتورة (اختياري)…"
                        className={POS_FIELD_CLASS}
                      />
                    </PosLabeledField>

                    <PosLabeledField
                      label="الخصم الممنوح"
                      icon={<Percent className="size-3" />}
                      htmlFor="intake-discount"
                      className="w-28 shrink-0"
                    >
                      <AmountInput
                        id="intake-discount"
                        value={discount === "" ? null : Number(discount)}
                        onValueChange={(v) => setDiscount(v == null ? "" : String(v))}
                        min={0}
                        showInWords={false}
                        data-form-nav
                        placeholder="0.00"
                        className={cn(
                          POS_FIELD_CLASS,
                          discountInvalid && "border-rose-500 text-rose-600",
                        )}
                      />
                    </PosLabeledField>
                  </div>
                )}
              </div>

              {discountInvalid && (
                <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium leading-relaxed text-rose-700 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 size-3 shrink-0" />
                  يجب أن يبقى صافي أجرة الخدمة أكبر من صفر بعد الخصم.
                </p>
              )}

              {/* ─── بطاقة الإجماليات بنمط POS Totals Card ─── */}
              <PosTotalsCard
                countLabel="الأكياس المستلمة"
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
                    value: `${fmtNum(currentPaid)} ${currencySymbol}`,
                    className: "text-emerald-600 dark:text-emerald-400 font-semibold",
                  },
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

              {/* تنبيهات السداد أو خطأ الزيادة */}
              {isOverpaid && (
                <div className="flex items-center gap-1.5 rounded-xl border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    المبلغ المدفوع ({fmtNum(currentPaid)}) أكبر من صافي الفاتورة (
                    {fmtNum(grandTotal)})!
                  </span>
                </div>
              )}

              {remainingDue > 0 && (
                <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {selectedCustomer ? (
                    <span className="truncate">
                      سيُسجل المتبقي ({fmtNum(remainingDue)} {currencySymbol}) كدين آجل على:{" "}
                      <strong>{selectedCustomer.name}</strong>
                    </span>
                  ) : (
                    <span>⚠️ يلزم اختيار عميل مسجل لتقييد المبلغ المتبقي كدين آجل.</span>
                  )}
                </div>
              )}
              <div className="pt-2">
                <button
                  type="button"
                  data-form-nav
                  disabled={!canSubmit || submit.isPending}
                  onClick={() => submit.mutate()}
                  className={cn(
                    "flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-md transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                    remainingDue === 0
                      ? "bg-primary text-primary-foreground shadow-primary/20 hover:opacity-95"
                      : "bg-amber-600 hover:bg-amber-700 text-white",
                  )}
                >
                  {submit.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>جارٍ إصدار الفاتورة وتأكيد الاستلام…</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-5 w-5" />
                      <span>تسجيل الاستلام وإصدار الفاتورة الرسمية</span>
                      <kbd className="ms-1 hidden rounded border border-current/25 px-1 text-[9px] font-medium opacity-80 sm:inline">
                        Ctrl+↵
                      </kbd>
                    </>
                  )}
                </button>
                <p className="mt-1.5 flex items-center justify-center gap-2 text-[9px] text-muted-foreground">
                  <span className="inline-flex items-center gap-0.5">
                    <kbd className="rounded border border-border/70 bg-surface px-1">Alt+1</kbd>
                    سداد كامل
                  </span>
                  <span className="inline-flex items-center gap-0.5">
                    <kbd className="rounded border border-border/70 bg-surface px-1">Alt+2</kbd>
                    آجل
                  </span>
                  <span className="inline-flex items-center gap-0.5">
                    <kbd className="rounded border border-border/70 bg-surface px-1">Ctrl+↵</kbd>
                    إصدار
                  </span>
                </p>
              </div>
            </div>
          </MillingPanel>
        </div>

        {/* سند سريع بعد الحفظ — مناسب للعملاء الذين لا يستخدمون الفواتير */}
        <OperationSuccessModal
          open={quickReceiptOpen}
          onClose={() => setQuickReceiptOpen(false)}
          operationId={createdDocument?.document_id}
          title="تم تسجيل استلام الحبوب بنجاح"
          subtitle="سند سريع يتضمن تفاصيل العميل والاستلام، ويمكنك طباعته أو إرساله مباشرة."
          amount={Number(activeDetails?.sales_invoices?.total ?? grandTotal)}
          currency={currencySymbol}
          referenceNumber={createdDocument?.document_number}
          customer={
            selectedCustomer || activeDetails?.customers
              ? {
                  id: selectedCustomer?.id || activeDetails?.customer_id || "",
                  name: selectedCustomer?.name || activeDetails?.customers?.name || "",
                  phone: selectedCustomer?.phone || activeDetails?.customers?.phone || undefined,
                  balance: Number(selectedCustomer?.balance ?? 0),
                }
              : null
          }
          invoice={
            createdDocument?.invoice_number
              ? {
                  id: createdDocument.invoice_id,
                  invoiceNumber: createdDocument.invoice_number,
                  date: new Date().toISOString(),
                  subtotal: Number(activeDetails?.sales_invoices?.subtotal ?? currentSubtotal),
                  total: Number(activeDetails?.sales_invoices?.total ?? grandTotal),
                  paid: Number(activeDetails?.sales_invoices?.paid ?? currentPaid),
                  remaining: remainingDue,
                  status: remainingDue === 0 ? "paid" : "partial",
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
            title="معاينة وطباعة سند استلام حبوب وفاتورة أجور"
            customerName={activeDetails?.customers?.name || undefined}
            customerPhone={activeDetails?.customers?.phone || undefined}
          />
        )}

        {/* نافذة المشاركة الفورية عبر واتساب */}
        <DocumentShareDialog
          open={shareDialogOpen}
          onClose={() => setShareDialogOpen(false)}
          title="مشاركة سند الاستلام وفاتورة الأجور"
          documentType="milling_document"
          millingDocumentNumber={createdDocument?.document_number || ""}
          millingContext={intakeMillingContext}
          customer={
            selectedCustomer
              ? {
                  id: selectedCustomer.id,
                  name: selectedCustomer.name,
                  phone: selectedCustomer.phone || undefined,
                  balance: Number(selectedCustomer.balance ?? 0),
                }
              : activeDetails?.customers
                ? {
                    id: activeDetails.customer_id,
                    name: activeDetails.customers.name,
                    phone: activeDetails.customers.phone || undefined,
                    balance: 0,
                  }
                : undefined
          }
          invoice={
            createdDocument?.invoice_number
              ? {
                  id: createdDocument.invoice_id,
                  invoiceNumber: createdDocument.invoice_number,
                  date: new Date().toISOString(),
                  subtotal:
                    currentSubtotal ||
                    Number(activeDetails?.sales_invoices?.subtotal ?? grandTotal),
                  total: grandTotal || Number(activeDetails?.sales_invoices?.total ?? 0),
                  paid: currentPaid || Number(activeDetails?.sales_invoices?.paid ?? 0),
                  remaining: remainingDue,
                  status: remainingDue === 0 ? "paid" : "partial",
                }
              : undefined
          }
        />

        <PaymentSplitCatalogDialog
          open={splitEditorOpen}
          onOpenChange={setSplitEditorOpen}
          total={grandTotal}
          context="sales"
          onConfirm={(splits) => {
            setSplitPayments(splits);
            setPaymentMethod(splits.length > 1 ? "split" : (splits[0]?.method ?? "credit"));
            setPaid(String(splits.reduce((sum, line) => sum + line.amount, 0)));
            setPaidAuto(false);
          }}
        />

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
            // اختر الصنف الجديد تلقائيًا في آخر سطر فارغ
            const emptyIdx = lines.findIndex((l) => !l.itemId);
            if (emptyIdx >= 0) {
              setLineItem(emptyIdx, productId);
            }
          }}
        />
      </div>
    </ModuleGuard>
  );
}
