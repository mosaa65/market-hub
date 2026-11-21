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

  // اختصارات لوحة المفاتيح: Ctrl+Enter للحفظ، Alt+1 لسداد كامل، Alt+2 لتقييد آجل
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        if (canSubmit && !submit.isPending) {
          submit.mutate();
        }
      } else if (e.altKey && (e.key === "1" || e.code === "Digit1")) {
        e.preventDefault();
        handlePayFull();
      } else if (e.altKey && (e.key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        handleSetFullCredit();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canSubmit, submit.isPending, grandTotal]);

  return (
    <ModuleGuard moduleId="milling_operations">
      <div ref={formScopeRef} data-form-nav-scope className="mx-auto max-w-7xl p-2 sm:p-3">
        {/* ─── الكاونتر الرئيسي: شبكة الاستلام (يمين) + السلة الثابتة (يسار) ─── */}
        <div className="grid gap-3 lg:grid-cols-12 lg:items-start">
          {/* الجانب الأيمن: استلام الحبوب وبيانات العميل والمستودع (7 أعمدة) */}
          <div className="lg:col-span-7 flex flex-col rounded-xl border border-border/80 bg-card shadow-xs overflow-hidden">
            {/* ترويسة بطاقة استلام الحبوب */}
            <div className="flex items-center justify-between border-b border-border/70 px-4 py-3 bg-muted/20 shrink-0">
              <div className="flex items-center gap-2">
                <Scale className="size-4 text-primary" />
                <h3 className="text-sm font-bold text-foreground">بيانات استلام حبوب العميل</h3>
              </div>
              <div className="flex items-center gap-2">
                {grainItems.data && grainItems.data.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuickGrainDialogOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <Plus className="size-3.5" />
                    <span>صنف حبوب جديد</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetCounter}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                  title="تفريغ الحقول وبدء سند جديد"
                >
                  <RefreshCw className="size-3" />
                  <span className="hidden sm:inline">عملية جديدة</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 space-y-4">
              {/* العميل والمستودع جنباً إلى جنب بتصميمهما الأصلي الأنيق */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                    العميل صاحب الحبوب *
                  </label>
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
                </div>

                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                    المستودع / المخزن *
                  </label>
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
                </div>
              </div>

              {/* بطاقة معلومات العميل المختار (هاتف ورصيد حالي) */}
              {selectedCustomer && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-surface-2/60 px-3.5 py-2 text-xs">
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

              {/* جدول / أسطر الحبوب المستلمة بتصميم بسيط وواضح */}
              <div className="space-y-2">
                {/* ترويسة الأعمدة للشاشات المتوسطة والكبيرة */}
                <div className="hidden md:grid grid-cols-12 gap-2 px-2 text-[11px] font-bold text-muted-foreground">
                  <div className="col-span-5">نوع الحبوب المستلمة</div>
                  <div className="col-span-3 text-center">عدد الأكياس</div>
                  <div className="col-span-3 text-center">الوزن الفعلي (كجم)</div>
                  <div className="col-span-1 text-center">حذف</div>
                </div>

                {grainItems.data && grainItems.data.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      لا توجد أصناف حبوب مهيأة بعد في النظام.
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickGrainDialogOpen(true)}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-bold text-white hover:bg-amber-600 cursor-pointer"
                    >
                      أضف أول نوع
                    </button>
                  </div>
                ) : null}

                {/* قائمة أسطر الحبوب */}
                <div className="space-y-2">
                  {lines.map((line, idx) => {
                    const selectedItem = (grainItems.data ?? []).find(
                      (g: ProductOption) => g.id === line.itemId,
                    );
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-lg border border-border/80 bg-background p-2 transition hover:border-primary/40 focus-within:border-primary/50"
                      >
                        {/* عمود الصنف */}
                        <div className="md:col-span-5 min-w-0">
                          <label className="block md:hidden text-[10px] font-bold text-muted-foreground mb-1">
                            الصنف
                          </label>
                          <ProductPicker
                            value={line.itemId}
                            items={(grainItems.data ?? []).map((g: ProductOption) => ({
                              id: g.id,
                              nameAr: g.name_ar || g.name,
                              sku: g.sku,
                              item_class: g.item_class,
                              package_weight_kg: g.package_weight_kg
                                ? Number(g.package_weight_kg)
                                : null,
                            }))}
                            classes={["RAW_MATERIAL"]}
                            loading={grainItems.isLoading}
                            onChange={(item) => setLineItem(idx, item.id)}
                            placeholder="اختر نوع الحبوب…"
                            className="h-9 w-full rounded-lg border border-border bg-background text-xs"
                          />
                          {selectedItem?.package_weight_kg ? (
                            <span className="block mt-0.5 text-[10px] text-muted-foreground">
                              سعة العبوة: {selectedItem.package_weight_kg} كجم
                            </span>
                          ) : null}
                        </div>

                        {/* عمود الأكياس */}
                        <div className="md:col-span-3">
                          <label className="block md:hidden text-[10px] font-bold text-muted-foreground mb-1">
                            عدد الأكياس
                          </label>
                          <div className="relative">
                            <input
                              type="text"
                              inputMode="numeric"
                              data-form-nav
                              value={line.bags}
                              onChange={(e) => {
                                const val = e.target.value.replace(/[^0-9]/g, "");
                                setLineBags(idx, val);
                              }}
                              placeholder="0"
                              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-center text-sm font-bold text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/20"
                            />
                            <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground">
                              كيس
                            </span>
                          </div>
                        </div>

                        {/* عمود الوزن بالكجم */}
                        <div className="md:col-span-3">
                          <label className="block md:hidden text-[10px] font-bold text-muted-foreground mb-1">
                            الوزن الفعلي (كجم)
                          </label>
                          <div className="relative">
                            <input
                              type="text"
                              inputMode="decimal"
                              data-form-nav
                              value={line.kg}
                              onChange={(e) => {
                                const val = e.target.value.replace(/[^0-9.]/g, "");
                                setLineKg(idx, val);
                              }}
                              placeholder="0.00"
                              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-center text-sm font-bold text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/20"
                            />
                            <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground">
                              كجم
                            </span>
                          </div>
                        </div>

                        {/* زر حذف السطر */}
                        <div className="md:col-span-1 flex justify-end md:justify-center">
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            disabled={lines.length === 1 && !line.itemId && !line.bags && !line.kg}
                            title="حذف هذا السطر"
                            className="grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:pointer-events-none disabled:opacity-25 cursor-pointer"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* زر إضافة سطر جديد */}
                <button
                  type="button"
                  data-form-nav
                  onClick={addLine}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/80 bg-muted/20 py-2 text-xs font-bold text-foreground transition hover:border-primary/40 hover:bg-muted/40 active:scale-[0.995] cursor-pointer"
                >
                  <Plus className="size-3.5 text-primary" />
                  <span>إضافة نوع حبوب آخر</span>
                </button>

                {/* شريط الإجماليات المصغر للاستلام */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/30 px-3 py-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="text-muted-foreground">
                      الأصناف:{" "}
                      <strong className="text-foreground">
                        {lines.filter((l) => l.itemId).length}
                      </strong>
                    </span>
                    <span>•</span>
                    <span className="text-muted-foreground">
                      الأكياس:{" "}
                      <strong className="text-foreground">{fmtNum(totalBags)}</strong> كيس
                    </span>
                    <span>•</span>
                    <span className="text-muted-foreground">
                      الوزن الإجمالي:{" "}
                      <strong className="text-foreground">{fmtNum(totalKg)}</strong> كجم
                    </span>
                  </div>
                </div>
              </div>

              {/* ملاحظات الاستلام */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-muted-foreground">
                  ملاحظات الاستلام (اختياري)
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="أي تفاصيل أو ملاحظات خاصة بالدفعة المستلمة…"
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/20"
                />
              </div>

              {/* رصيد حبوب العميل في هذا المستودع إن وجد */}
              {customerId &&
                warehouseId &&
                (balances.data ?? []).some((b) => b.bags_balance > 0 || b.kg_balance > 0) && (
                  <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-1.5">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      رصيد حبوب العميل الحالي في هذا المستودع:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(balances.data ?? [])
                        .filter((b) => b.bags_balance > 0 || b.kg_balance > 0)
                        .map((b) => (
                          <div
                            key={b.item_id}
                            className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-background px-2 py-0.5 text-xs"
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
                  </div>
                )}
            </div>
          </div>

          {/* ─── الجانب الأيسر: السلة الثابتة وأجور الخدمة والدفع (5 أعمدة) ─── */}
          <div className="lg:col-span-5 lg:sticky lg:top-2 lg:h-[calc(100dvh-5.5rem)] flex flex-col justify-between rounded-xl border border-border/80 bg-card shadow-xs overflow-hidden">
            {/* ترويسة السلة */}
            <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-2.5 bg-muted/20 shrink-0">
              <div className="flex items-center gap-2">
                <ReceiptText className="size-4 text-primary" />
                <h3 className="text-xs font-bold text-foreground">سلة الخدمة والأجور</h3>
              </div>
              <span className="rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                الفوترة: لكل {billingUnitLabel}
              </span>
            </div>

            {/* جسم السلة القابل للتمرير إن زاد المحتوى */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
              {/* بطاقة بند أجور الخدمة */}
              <div className="rounded-lg border border-border/80 bg-muted/20 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-primary" />
                    <span className="text-xs font-bold text-foreground">
                      {serviceItem.data?.name_ar || serviceItem.data?.name || "أجور طحن وتجهيز"}
                    </span>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    الكمية: <strong className="text-foreground">{fmtNum(billedQuantity)}</strong>{" "}
                    {billingUnitLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                      الأجر لكل {billingUnitLabel}
                    </label>
                    <AmountInput
                      min={0}
                      showInWords={false}
                      placeholder="0"
                      aria-label={`أجر الطحن لكل ${billingUnitLabel}`}
                      value={feePerUnit === "" ? null : Number(feePerUnit)}
                      onValueChange={(v) => {
                        setFeePerUnit(v == null ? "" : String(v));
                        setServicePrice("");
                      }}
                      className="h-9 font-bold rounded-lg border-border bg-background text-sm"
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
                      className="h-9 font-bold text-primary rounded-lg border-border bg-background text-sm"
                    />
                  </div>
                </div>

                {Number(serviceItem.data?.sale_price) <= 0 && !feePerUnit ? (
                  <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    لم يُحدد سعر بيع مسبق للخدمة؛ أدخل الأجرة لكل {billingUnitLabel}.
                  </p>
                ) : null}
              </div>
            </div>

            {/* الجزء السفلي المثبت في السلة: الدفع والإجماليات وزر الاعتماد */}
            <div className="shrink-0 space-y-2 border-t border-border/80 bg-card p-3">
              {/* صف طريقة الدفع والمبلغ المدفوع */}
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
                    disabled={isCredit}
                    data-form-nav
                    placeholder={isCredit ? "0.00 (آجل)" : "المدفوع"}
                    className={cn(
                      "h-9 rounded-lg border-border bg-background text-sm font-bold",
                      isCredit && "cursor-not-allowed opacity-60",
                      isOverpaid && "border-destructive text-destructive",
                    )}
                  />
                </div>
              </div>

              {/* ملاحظات وخصم إضافي (قابل للطي لتوفير المساحة) */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdditionalFields((visible) => !visible)}
                  aria-expanded={showAdditionalFields}
                  className="flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <StickyNote className="size-3 text-muted-foreground" />
                    <span>ملاحظة على الفاتورة أو خصم</span>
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
                </button>
                {showAdditionalFields && (
                  <div className="mt-1.5 grid grid-cols-3 gap-2 animate-in fade-in">
                    <div className="col-span-2">
                      <input
                        id="intake-note"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        data-form-nav
                        placeholder="ملاحظة على الفاتورة (اختياري)…"
                        className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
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
                          "h-8 rounded-lg border-border bg-background text-xs",
                          discountInvalid && "border-rose-500 text-rose-600",
                        )}
                      />
                    </div>
                  </div>
                )}
              </div>

              {discountInvalid && (
                <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 size-3 shrink-0" />
                  يجب أن يبقى صافي أجرة الخدمة أكبر من صفر بعد الخصم.
                </p>
              )}

              {/* بطاقة الإجماليات بنمط POS Totals Card */}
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

              {/* تنبيه زيادة المبلغ المدفوع */}
              {isOverpaid && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    المبلغ المدفوع ({fmtNum(currentPaid)}) أكبر من صافي الفاتورة (
                    {fmtNum(grandTotal)})!
                  </span>
                </div>
              )}

              {remainingDue > 0 && (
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

              {/* زر اعتماد الاستلام وإصدار الفاتورة */}
              <div className="pt-1">
                <button
                  type="button"
                  data-form-nav
                  disabled={!canSubmit || submit.isPending}
                  onClick={() => submit.mutate()}
                  className={cn(
                    "flex h-11 w-full items-center justify-center gap-2 rounded-lg text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
                    remainingDue === 0
                      ? "bg-primary text-primary-foreground hover:opacity-95"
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
                      <span>تسجيل الاستلام وإصدار الفاتورة</span>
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
