/**
 * /milling/milling — شاشة الطحن والتشغيل (كاونتر الطحن ونقطة المعالجة الموحدة).
 *
 * اختيار العميل والمستودع → بحث وصرف الحبوب المستهلكة من رصيد حبوب العميل
 * → تسجيل النواتج المستخرجة (دقيق، نخالة، سميد) بالبحث السريع واختصارات الكيبورد
 * → مطابقة فيزيائية وميزان أوزان حي في لوحة السلة اليسرى مع الفاقد التشغيلي.
 */
import { withCurrencySymbol } from "@/lib/format";
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef } from "react";
import {
  EMPTY_PACKAGING,
  MillingPackagingSection,
  packagingBlockingReason,
  packagingPayload,
  packagingTotals,
  usePackagingItems,
  type MillingPackagingState,
} from "@/components/milling/milling-packaging-section";
import {
  Cog,
  UserPlus,
  Plus,
  Trash2,
  Wheat,
  Scale,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  RefreshCw,
  Package,
  Package2,
  Layers,
  StickyNote,
  PencilLine,
  ArrowRight,
  Percent,
  Wand2,
  ReceiptText,
  Undo2,
} from "lucide-react";
import type { ReactNode } from "react";
import { CustodyDeliveryFinder } from "@/components/milling/custody-delivery-finder";
import {
  CustodyDeliveryLinesGrid,
  type CustodyDeliveryGridLine,
} from "@/components/milling/custody-delivery-lines-grid";
import { CustodyGrainFinder } from "@/components/milling/custody-grain-finder";
import {
  CustodyGrainLinesGrid,
  type CustodyGrainGridLine,
} from "@/components/milling/custody-grain-lines-grid";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { AmountInput as PosAmountInput } from "@/components/commerce/amount-input";
import { toSystemDigits } from "@/lib/format-preferences";
import { toast } from "@/components/ui/sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModuleGuard } from "@/lib/modules";
import { supabase } from "@/integrations/supabase/client";
import {
  custodyMillingMulti,
  fetchCustodyBalances,
  fetchOutputItems,
  capacityKgOf,
  type ProductOption,
} from "@/lib/milling";
import {
  executeUpdateMillingOperation,
  getMillingOperationEditContext,
  reverseMillingOperation,
} from "@/lib/milling/custody";
import { fmtNum } from "@/components/milling/milling-ui";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { PartyPicker } from "@/components/commerce/party-picker";
import { fetchMillingCustomers, MILLING_CUSTOMERS_QUERY_KEY } from "@/lib/milling/customers";
import {
  clearMillingHandoff,
  readMillingHandoff,
  saveMillingHandoff,
  showMillingNextStepToast,
} from "@/lib/milling/handoff";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { useI18n } from "@/lib/i18n";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { deriveGrainKgFromBags } from "@/lib/milling/grain-weight";
import { referenceLaborUnits } from "@/lib/milling/labor-cost";
import { InvoiceSettlementCard } from "@/components/commerce/invoice-settlement-card";
import { todayKey } from "@/lib/time/business-date";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { cn } from "@/lib/utils";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { useFuelProducts, useMillingCostsSettings } from "@/hooks/use-milling-costs-settings";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { MillingChargesTable, MillingChargesFooter } from "@/components/milling/milling-charge-row";
import {
  MillingOperationCosts,
  type MillingOperationCostInput,
} from "@/components/milling/milling-operation-costs";
import {
  MillingFeeLine,
  MillingFeePaymentRow,
  MillingFeeSplitDialog,
  MillingTotalsCard,
  millingSettlementRows,
  useMillingFeeCheckout,
} from "@/components/milling/milling-fee-checkout";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { persistDueReminderAfterSave } from "@/lib/payment-reminders/persist";
import { QUERY_KEYS } from "@/lib/query-keys";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";

export const Route = createFileRoute("/_app/milling/milling")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    customerId?: string;
    warehouseId?: string;
    itemId?: string;
    editId?: string;
    handoff?: string;
  } => ({
    editId: typeof search.editId === "string" && search.editId ? search.editId : undefined,
    handoff: typeof search.handoff === "string" && search.handoff ? search.handoff : undefined,
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
    warehouseId: typeof search.warehouseId === "string" ? search.warehouseId : undefined,
    itemId: typeof search.itemId === "string" ? search.itemId : undefined,
  }),
  head: () => ({ meta: [{ title: "طحن الحبوب ونواتج الطحن — فورتكس ERP" }] }),
  component: MillingMillPage,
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

function MillingMillPage() {
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const qc = useQueryClient();
  const { lang } = useI18n();
  const currencySymbol = useMemo(() => getCompanyCurrencySymbol(), []);
  const costsSettings = useMillingCostsSettings();

  const {
    customerId: initialCustomerId,
    warehouseId: initialWarehouseId,
    itemId: initialItemId,
    editId,
    handoff: handoffId,
  } = useSearch({ from: "/_app/milling/milling" });
  const navigate = useNavigate();
  const isEditMode = Boolean(editId);
  const [editReason, setEditReason] = useState("");
  const [hydratedEditId, setHydratedEditId] = useState("");
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState("");

  // الحقول الأساسية
  const [customerId, setCustomerId] = useState(initialCustomerId || "");
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState(initialWarehouseId || "");
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [hydratedSearchKey, setHydratedSearchKey] = useState("");
  const [hydratedPartyKey, setHydratedPartyKey] = useState("");

  // أسطر الحبوب المستهلكة من رصيد العميل
  const [grains, setGrains] = useState<Array<{ itemId: string; bags: string; kg: string }>>([]);

  // شريط البحث عن أمانات حبوب العميل
  const [grainSearchQuery, setGrainSearchQuery] = useState("");
  const [grainSearchOpen, setGrainSearchOpen] = useState(false);
  const [grainSearchHighlightIndex, setGrainSearchHighlightIndex] = useState(0);

  // أسطر النواتج المستخرجة المعبأة
  const [outputs, setOutputs] = useState<Array<{ itemId: string; bags: string; kg: string }>>([]);
  const [quickOutputOpen, setQuickOutputOpen] = useState(false);

  // شريط البحث عن النواتج
  const [outputSearchQuery, setOutputSearchQuery] = useState("");
  const [outputSearchOpen, setOutputSearchOpen] = useState(false);
  const [outputSearchHighlightIndex, setOutputSearchHighlightIndex] = useState(0);

  // طلبات تركيز سطر في شبكتي البنود (نفس آلية شاشتي الاستلام والتسليم)
  const [grainFocus, setGrainFocus] = useState({ key: "", req: 0 });
  const [outputFocus, setOutputFocus] = useState({ key: "", req: 0 });
  const requestGrainFocus = (itemId?: string) => {
    if (itemId) setGrainFocus((f) => ({ key: itemId, req: f.req + 1 }));
  };
  const requestOutputFocus = (itemId?: string) => {
    if (itemId) setOutputFocus((f) => ({ key: itemId, req: f.req + 1 }));
  };

  // مراجع عناصر الإدخال للتحكم التام بالكيبورد
  const grainSearchInputRef = useRef<HTMLInputElement | null>(null);
  const grainSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const outputSearchInputRef = useRef<HTMLInputElement | null>(null);
  const outputSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const packagingFinderRef = useRef<HTMLInputElement | null>(null);

  const grainBagsInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const grainKgInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const outputBagsInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const outputKgInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  // حقل الفاقد التشغيلي الفعلي أثناء الطحن
  const [lossKg, setLossKg] = useState("");
  const [lossBags, setLossBags] = useState("");
  const [operationCosts, setOperationCosts] = useState<MillingOperationCostInput>({
    dieselProductId: "",
    dieselQuantity: "",
    directLaborCost: "",
  });
  const [operationTotals, setOperationTotals] = useState({ diesel: 0, labor: 0 });
  // مواد التعبئة ومقايضة أكياس العميل (القسم الثالث تحت النواتج).
  const [packaging, setPackaging] = useState<MillingPackagingState>(EMPTY_PACKAGING);
  // مفتاح منع التكرار: يتولّد عند كل إرسال فعلي ويُعاد مع أي إعادة إرسال للطلب نفسه.
  const submitRequestIdRef = useRef<string>("");
  const [notes, setNotes] = useState("");
  /** تاريخ عملية الطحن — يُرحَّل به المخزون والقيود والفاتورة (منتقي التاريخ الموحّد). */
  const [operationDate, setOperationDate] = useState(todayKey);
  /** الفاقد والملاحظة مطويان افتراضياً تحت زر «معلومات إضافية» كما في سلة نقطة البيع. */
  const [showExtra, setShowExtra] = useState(false);
  /** سند النجاح بعد اعتماد عملية الطحن: بطاقة «تم تسجيل عملية الطحن» مع أزرار الطباعة والواتساب. */
  const [millingSuccess, setMillingSuccess] = useState<{
    number: string;
    invoiceId: string | null;
    invoiceNumber: string | null;
    feeQuantity: number;
    subtotal: number;
    discount: number;
    total: number;
    paid: number;
    remaining: number;
    paymentMethod: string | null;
    date: string;
    customerId: string;
    customerName: string;
    customerPhone: string | null;
    warehouseName: string;
    grains: Array<{ name: string; bags: number; kg: number }>;
    outputs: Array<{ name: string; bags: number; kg: number }>;
  } | null>(null);
  /** سند طباعة معاينة عملية الطحن المعتمدة (يشبه سند سجل عمليات الطحن). */
  const [successPrintDoc, setSuccessPrintDoc] = useState<UnifiedDocumentData | null>(null);
  // تكاليف التشغيل (الديزل) مطلوبة فقط متى كانت مفعّلة في الإعدادات.
  const operatingCostsEnabled = Boolean(costsSettings.data?.enabled);
  const canPostMilling =
    !operatingCostsEnabled ||
    Boolean(operationCosts.dieselProductId && Number(operationCosts.dieselQuantity) > 0);

  // استعلام العملاء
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

  // تحديد المستودع الافتراضي تلقائياً
  useEffect(() => {
    if (warehouseId) return;
    const list = warehouses.data ?? [];
    const preferred = list.find((w) => w.is_default) ?? list[0];
    if (preferred) setWarehouseId(preferred.id);
  }, [warehouses.data, warehouseId]);

  // كتالوج أصناف النواتج (دقيق، نخالة، سميد…)
  const outputItems = useQuery({
    queryKey: ["milling", "output-items"],
    queryFn: fetchOutputItems,
  });

  // تحديث لحظي: أي استلام أو طحن أو تسليم (من هذا الجهاز أو غيره) يُبطل أرصدة الحبوب فوراً.
  useMillingRealtime();

  // أرصدة حبوب العميل في المستودع المحدد.
  // تُجلب دائماً من القاعدة عند اختيار العميل (بلا كاش قديم ولا بيانات العميل السابق)
  // حتى تظهر الحبوب المستلمة للتو في شاشة الاستلام مباشرة.
  const balances = useQuery({
    queryKey: ["milling", "balances", customerId, warehouseId],
    queryFn: () => fetchCustodyBalances(customerId || undefined, warehouseId || undefined),
    enabled: Boolean(customerId && warehouseId),
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: () => undefined,
  });

  // أرصدة حبوب العميل في كل المستودعات — لاكتشاف استلام تم في مستودع غير المحدد هنا.
  const customerAllBalances = useQuery({
    queryKey: ["milling", "balances", customerId, "all-warehouses"],
    queryFn: () => fetchCustodyBalances(customerId),
    enabled: Boolean(customerId) && !isEditMode,
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: () => undefined,
  });

  /** المستودعات التي يملك فيها العميل حبوباً خاماً قابلة للطحن (غير المستودع الحالي). */
  const otherGrainWarehouses = useMemo(() => {
    const rows = (customerAllBalances.data ?? []).filter(
      (b) =>
        b.item_class === "RAW_MATERIAL" &&
        (Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0) &&
        b.warehouse_id !== warehouseId,
    );
    const ids = Array.from(new Set(rows.map((b) => b.warehouse_id)));
    return ids.map((id) => {
      const wh = (warehouses.data ?? []).find((w) => w.id === id);
      return { id, name: wh?.name_ar || wh?.name || "مستودع آخر" };
    });
  }, [customerAllBalances.data, warehouseId, warehouses.data]);
  const grainBalanceLookupError = balances.isError || (!isEditMode && customerAllBalances.isError);
  const grainBalanceLookupPending =
    balances.isFetching || (!isEditMode && customerAllBalances.isFetching);

  // إذا كان المستودع الافتراضي لا يحوي حبوب العميل بينما استُلمت حبوبه في مستودع آخر،
  // يُنقل الاختيار تلقائياً لذلك المستودع (مرة واحدة لكل عميل) بدل إظهار «لا توجد حبوب».
  const [autoWarehouseCustomer, setAutoWarehouseCustomer] = useState("");
  useEffect(() => {
    if (isEditMode || !customerId || autoWarehouseCustomer === customerId) return;
    if (!customerAllBalances.isSuccess || !balances.isSuccess) return;
    if (customerAllBalances.isFetching || balances.isFetching) return;
    setAutoWarehouseCustomer(customerId);
    const hasHere = (balances.data ?? []).some(
      (b) =>
        b.item_class === "RAW_MATERIAL" && (Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0),
    );
    if (hasHere || otherGrainWarehouses.length === 0) return;
    const target = otherGrainWarehouses[0];
    setWarehouseId(target.id);
    setGrains([]);
    toast.info(`حبوب هذا العميل مودعة في «${target.name}» — تم اختيار المستودع تلقائياً.`);
  }, [
    isEditMode,
    customerId,
    autoWarehouseCustomer,
    customerAllBalances.isSuccess,
    customerAllBalances.isFetching,
    balances.isSuccess,
    balances.isFetching,
    balances.data,
    otherGrainWarehouses,
  ]);

  // سياق تعديل عملية طحن سابقة (عند الوصول من سجل الطحن بـ ?editId=)
  const editContext = useQuery({
    queryKey: ["milling", "operation-edit-context", editId],
    queryFn: () => getMillingOperationEditContext(editId!),
    enabled: isEditMode,
    staleTime: 0,
  });

  useEffect(() => {
    const ctx = editContext.data;
    if (!ctx || !editId || hydratedEditId === editId) return;
    setCustomerId(ctx.customerId ?? "");
    setWarehouseId(ctx.warehouseId);
    setGrains(
      ctx.grains.map((g) => ({
        itemId: g.itemId,
        bags: String(g.bags || ""),
        kg: String(g.kg || ""),
      })),
    );
    setOutputs(
      ctx.outputs.map((o) => ({
        itemId: o.itemId,
        bags: String(o.bags || ""),
        kg: String(o.kg || ""),
      })),
    );
    setOperationCosts({
      dieselProductId: ctx.dieselProductId ?? "",
      dieselQuantity: ctx.dieselQuantity ? String(ctx.dieselQuantity) : "",
      directLaborCost: ctx.directLaborCost ? String(ctx.directLaborCost) : "",
    });
    setPackaging({
      ...EMPTY_PACKAGING,
      // «ضمن الخدمة» فقط — المفوترة وأكياس العميل تُعكس بتعديل العملية ثم يعاد صرفها،
      // ونعرضها هنا للاطلاع بلا سعر وبلا إعادة إرسال (لا يتغير أثرها).
      lines: (ctx.packaging ?? [])
        .filter((p) => p.direction === "ISSUED")
        .map((p) => ({
          productId: p.productId,
          quantity: String(p.quantity),
          billing: (p.billing === "BILLED" ? "BILLED" : "INCLUDED") as "BILLED" | "INCLUDED",
          unitPrice: p.billing === "BILLED" ? String(p.unitPrice) : "",
        })),
    });
    setNotes(ctx.notes ?? "");
    setEditReason("");
    setHydratedEditId(editId);
  }, [editContext.data, editId, hydratedEditId]);

  // أرصدة الحبوب الخام المودعة للعميل في هذا المستودع
  // في وضع التعديل تُضاف كميات العملية الأصلية لأنها ستُعاد للرصيد قبل الترحيل الجديد.
  const grainBalances = useMemo(() => {
    const list = (balances.data ?? []).map((b) => ({ ...b }));
    const ctx = isEditMode ? editContext.data : undefined;
    if (ctx && ctx.warehouseId === warehouseId && (ctx.customerId ?? "") === customerId) {
      for (const g of ctx.grains) {
        const found = list.find((b) => b.item_id === g.itemId);
        if (found) {
          found.bags_balance = Number(found.bags_balance) + Number(g.bags || 0);
          found.kg_balance = Number(found.kg_balance) + Number(g.kg || 0);
        } else {
          list.push({
            customer_id: customerId,
            warehouse_id: warehouseId,
            item_id: g.itemId,
            sku: "",
            name_ar: g.itemName,
            item_class: "RAW_MATERIAL",
            bags_balance: Number(g.bags || 0),
            kg_balance: Number(g.kg || 0),
          } as (typeof list)[number]);
        }
      }
    }
    return list.filter(
      (b) =>
        b.item_class === "RAW_MATERIAL" && (Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0),
    );
  }, [balances.data, isEditMode, editContext.data, warehouseId, customerId]);

  // تعبئة تلقائية للعميل والمستودع والصنف عند التحويل من شاشة الأرصدة أو الكشوفات
  useEffect(() => {
    const key = `${initialCustomerId || ""}|${initialWarehouseId || ""}|${initialItemId || ""}`;
    if (!initialCustomerId && !initialWarehouseId && !initialItemId) return;
    // تُطبَّق قيم الرابط مرة واحدة لكل رابط — ولا تُعيد فرض العميل/المستودع
    // إذا غيّرهما المستخدم يدوياً بعد الوصول (كان ذلك يُرجع العميل القديم ويخفي حبوب الجديد).
    if (hydratedPartyKey !== key) {
      if (initialCustomerId) setCustomerId(initialCustomerId);
      if (initialWarehouseId) setWarehouseId(initialWarehouseId);
      setHydratedPartyKey(key);
    }
    if (initialItemId && grainBalances.length > 0 && hydratedSearchKey !== key) {
      const matched = grainBalances.find((b) => b.item_id === initialItemId);
      if (matched) {
        setGrains((prev) =>
          prev.some((g) => g.itemId === initialItemId)
            ? prev
            : [...prev, { itemId: initialItemId, bags: "", kg: "" }],
        );
        setHydratedSearchKey(key);
        requestGrainFocus(initialItemId);
      }
    }
  }, [
    initialCustomerId,
    initialWarehouseId,
    initialItemId,
    customerId,
    warehouseId,
    grainBalances,
    hydratedSearchKey,
    hydratedPartyKey,
  ]);

  const selectedCustomer = useMemo(
    () => (customers.data ?? []).find((c) => c.id === customerId),
    [customers.data, customerId],
  );

  // تصفية أمانات الحبوب للبحث التسامحي
  const filteredGrainBalances = useMemo(() => {
    const q = grainSearchQuery.trim();
    if (!q) return grainBalances;
    return grainBalances.filter((b) => fuzzyMatch(`${b.name_ar || ""} ${b.sku || ""}`, q));
  }, [grainBalances, grainSearchQuery]);

  // تصفية أصناف النواتج للبحث التسامحي
  const filteredOutputs = useMemo(() => {
    const items = outputItems.data ?? [];
    const q = outputSearchQuery.trim();
    if (!q) return items;
    return items.filter((item) =>
      fuzzyMatch(`${item.name_ar || ""} ${item.name || ""} ${item.sku || ""}`, q),
    );
  }, [outputItems.data, outputSearchQuery]);

  // إغلاق قوائم البحث عند النقر خارجها
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        grainSearchDropdownRef.current &&
        !grainSearchDropdownRef.current.contains(target) &&
        grainSearchInputRef.current &&
        !grainSearchInputRef.current.contains(target)
      ) {
        setGrainSearchOpen(false);
      }
      if (
        outputSearchDropdownRef.current &&
        !outputSearchDropdownRef.current.contains(target) &&
        outputSearchInputRef.current &&
        !outputSearchInputRef.current.contains(target)
      ) {
        setOutputSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // اختصار المفتاح / للانتقال السريع لشريط البحث
  useEffect(() => {
    function handleSlashKey(e: KeyboardEvent) {
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const isInput =
          target &&
          (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
        if (!isInput) {
          e.preventDefault();
          if (grains.length === 0 && customerId && warehouseId) {
            grainSearchInputRef.current?.focus();
            grainSearchInputRef.current?.select();
          } else {
            outputSearchInputRef.current?.focus();
            outputSearchInputRef.current?.select();
          }
        }
      }
    }
    window.addEventListener("keydown", handleSlashKey);
    return () => window.removeEventListener("keydown", handleSlashKey);
  }, [grains.length, customerId, warehouseId]);

  // ── تجهيز الطحن القادم من إشعار الاستلام ──
  // يُعبّأ العميل والمستودع من الرابط، ثم تُضاف الأصناف المستلمة بكمياتها
  // (بحد أقصى رصيد العميل الفعلي) بمجرد تحميل أرصدة الحبوب.
  const [appliedHandoffId, setAppliedHandoffId] = useState("");
  useEffect(() => {
    if (isEditMode || !handoffId || appliedHandoffId === handoffId) return;
    const handoff = readMillingHandoff(handoffId, "milling");
    if (!handoff) {
      setAppliedHandoffId(handoffId);
      return;
    }
    if (customerId !== handoff.customerId || warehouseId !== handoff.warehouseId) return;
    if (!balances.isSuccess || balances.isFetching) return;
    const prepared = handoff.lines
      .map((line) => {
        const bal = grainBalances.find((b) => b.item_id === line.itemId);
        if (!bal) return null;
        const bags = Math.min(line.bags, Math.max(0, Number(bal.bags_balance) || 0));
        const kg = Math.min(line.kg, Math.max(0, Number(bal.kg_balance) || 0));
        if (bags <= 0 && kg <= 0) return null;
        return {
          itemId: line.itemId,
          bags: bags > 0 ? String(bags) : "",
          kg: kg > 0 ? String(Math.round(kg * 100) / 100) : "",
        };
      })
      .filter((g): g is { itemId: string; bags: string; kg: string } => g !== null);
    setAppliedHandoffId(handoffId);
    clearMillingHandoff(handoffId);
    if (prepared.length > 0) {
      setGrains(prepared);
      // ينتقل المؤشر مباشرة إلى حقل الكمية لأول صنف مستلم ليحدد المشغّل عدد ما سيطحنه.
      requestGrainFocus(prepared[0]?.itemId);
    }
  }, [
    isEditMode,
    handoffId,
    appliedHandoffId,
    customerId,
    warehouseId,
    balances.isSuccess,
    balances.isFetching,
    grainBalances,
  ]);

  // ── دوال الحبوب المستهلكة ──
  function handleAddGrain(itemId: string) {
    if (!grains.some((g) => g.itemId === itemId)) {
      setGrains((prev) => [...prev, { itemId, bags: "", kg: "" }]);
    }
    requestGrainFocus(itemId);
  }

  function handleRemoveGrain(idx: number) {
    setGrains((prev) => prev.filter((_, i) => i !== idx));
  }

  function setGrainBags(idx: number, v: string) {
    const b = Number(v) || 0;
    setGrains((current) =>
      current.map((line, i) => {
        if (i !== idx) return line;
        const bal = grainBalances.find((x) => x.item_id === line.itemId);
        const autoKg = deriveGrainKgFromBags({
          bags: b,
          previousBags: Number(line.bags) || 0,
          previousKg: line.kg,
          balanceBags: Number(bal?.bags_balance) || 0,
          balanceKg: Number(bal?.kg_balance) || 0,
          capacityKg: capacityKgOf(bal as any) || 0,
        });
        return { ...line, bags: v, kg: autoKg };
      }),
    );
  }

  function setGrainKg(idx: number, v: string) {
    setGrains((current) => current.map((line, i) => (i === idx ? { ...line, kg: v } : line)));
  }

  function handleMillAllForLine(idx: number) {
    const line = grains[idx];
    if (!line?.itemId) return;
    const b = grainBalances.find((x) => x.item_id === line.itemId);
    if (!b) return;
    setGrains((current) =>
      current.map((l, i) =>
        i !== idx ? l : { ...l, bags: String(b.bags_balance), kg: String(b.kg_balance) },
      ),
    );
  }

  // ── دوال النواتج المستخرجة ──
  function handlePickOutput(output: ProductOption) {
    if (!outputs.some((o) => o.itemId === output.id)) {
      setOutputs((prev) => [...prev, { itemId: output.id, bags: "", kg: "" }]);
    }
    requestOutputFocus(output.id);
  }

  function handleRemoveOutput(idx: number) {
    setOutputs((prev) => prev.filter((_, i) => i !== idx));
  }

  function setOutputBags(idx: number, v: string) {
    const b = Number(v) || 0;
    setOutputs((current) =>
      current.map((line, i) => {
        if (i !== idx) return line;
        const item = (outputItems.data ?? []).find((p: ProductOption) => p.id === line.itemId);
        const cap = capacityKgOf(item) || Number(item?.package_weight_kg) || 0;
        // مسح العدد (b <= 0) مسح الوزن المحسوب معه — وإلا بقي وزن الدفعة القديمة
        // مُحتسبًا في المطابقة/الفاقد بعد إدخال عدد جديد فيُضاف الجديد فوقه.
        const autoKg =
          b > 0 && cap > 0 ? String(Math.round(b * cap * 100) / 100) : b <= 0 ? "" : line.kg;
        return { ...line, bags: v, kg: autoKg };
      }),
    );
  }

  function setOutputKg(idx: number, v: string) {
    setOutputs((current) => current.map((line, i) => (i === idx ? { ...line, kg: v } : line)));
  }

  // ── الفاقد والمطابقة ──
  function handleLossBagsChange(v: string) {
    setLossBags(v);
    const b = Number(v) || 0;
    if (b > 0 && (!lossKg || Number(lossKg) === 0)) {
      const avgBag = currentMilledBags > 0 ? currentMilledKg / currentMilledBags : 50;
      setLossKg(String(Math.round(b * avgBag * 100) / 100));
    }
  }

  function handleAutoFillLossFromDiscrepancy() {
    const unallocated = Math.max(0, currentMilledKg - totalProducedKg);
    setLossKg(String(Math.round(unallocated * 100) / 100));
    setShowExtra(true);
  }

  // الحسابات الرياضية للمطابقة
  const currentMilledKg = useMemo(
    () => grains.reduce((s, g) => s + (Number(g.kg) || 0), 0),
    [grains],
  );
  const currentMilledBags = useMemo(
    () => grains.reduce((s, g) => s + (Number(g.bags) || 0), 0),
    [grains],
  );

  const totalProducedKg = useMemo(
    () => outputs.reduce((sum, o) => sum + (Number(o.kg) || 0), 0),
    [outputs],
  );
  const totalProducedBags = useMemo(
    () => outputs.reduce((sum, o) => sum + (Number(o.bags) || 0), 0),
    [outputs],
  );

  const actualLossKg = Number(lossKg) || 0;
  const totalOutputsWithLossKg = totalProducedKg + actualLossKg;
  const discrepancyKg = Math.round((currentMilledKg - totalOutputsWithLossKg) * 1000) / 1000;
  const FILL_TOLERANCE_KG = 0.25;
  const isExactMatch = currentMilledKg > 0 && discrepancyKg === 0;
  const isRoundedMatch =
    !isExactMatch && currentMilledKg > 0 && Math.abs(discrepancyKg) <= FILL_TOLERANCE_KG;

  const extractionRate =
    currentMilledKg > 0 ? Math.round((totalProducedKg / currentMilledKg) * 1000) / 10 : 0;

  // ── ملخص التكاليف للسلة (يقرأ صنف الديزل من نفس كاش بطاقة التكاليف) ──
  const fuelProducts = useFuelProducts(warehouseId);
  const selectedFuel = fuelProducts.items.find(
    (item) => item.id === operationCosts.dieselProductId,
  );
  const dieselQty = Number(operationCosts.dieselQuantity) || 0;
  const dieselCost = selectedFuel ? Math.round(selectedFuel.price * dieselQty * 100) / 100 : 0;
  const laborCost = Number(operationCosts.directLaborCost) || 0;
  const totalOperationCost = Math.round((dieselCost + laborCost) * 100) / 100;
  const grainLineCount = grains.filter((g) => g.itemId).length;

  // ── أساس الديزل بالوزن (مثل الإنتاج): المعدل لكل كيس مرجعي (50 كجم افتراضياً)،
  // فكيس 25 كجم يأخذ نصف ديزل كيس 50 وكيس 10 كجم خُمسه. السطر بلا وزن يُحسب بأكياسه.
  const fuelReferenceKg = costsSettings.data?.productionFuelReferenceKg ?? 50;
  const dieselBasis = useMemo(() => {
    const rows: { key: string; label: string; detail?: string; units: number }[] = [];
    let units = 0;
    grains.forEach((g, index) => {
      if (!g.itemId) return;
      const bags = Number(g.bags) || 0;
      const kg = Number(g.kg) || 0;
      const lineUnits = kg > 0 && fuelReferenceKg > 0 ? kg / fuelReferenceKg : bags;
      if (!(lineUnits > 0)) return;
      units += lineUnits;
      const name = grainBalances.find((b) => b.item_id === g.itemId)?.name_ar || "حبوب";
      const perBag = bags > 0 && kg > 0 ? Math.round((kg / bags) * 100) / 100 : null;
      rows.push({
        key: `${g.itemId}:${index}`,
        label: name,
        detail: [
          bags > 0 ? `${fmtNum(bags)} كيس` : null,
          perBag ? `${fmtNum(perBag)} كجم/كيس` : kg > 0 ? `${fmtNum(kg)} كجم` : null,
          `≡ ${fmtNum(Math.round(lineUnits * 1000) / 1000)} كيس ${fmtNum(fuelReferenceKg)} كجم`,
        ]
          .filter(Boolean)
          .join(" · "),
        units: lineUnits,
      });
    });
    return { units: Math.round(units * 1000) / 1000, rows };
  }, [grains, grainBalances, fuelReferenceKg]);
  const outputLineCount = outputs.filter((o) => o.itemId).length;

  // التحقق من عدم تجاوز رصيد العميل المتاح
  const overGrainLine = grains.find((g, idx) => {
    if (!g.itemId) return false;
    const b = grainBalances.find((x) => x.item_id === g.itemId);
    if (!b) return false;
    const sameItem = grains.filter((candidate) => candidate.itemId === g.itemId);
    const totalBags = sameItem.reduce((sum, line) => sum + (Number(line.bags) || 0), 0);
    const totalKg = sameItem.reduce((sum, line) => sum + (Number(line.kg) || 0), 0);
    return (
      idx === grains.findIndex((candidate) => candidate.itemId === g.itemId) &&
      (totalBags > Number(b.bags_balance) || totalKg > Number(b.kg_balance))
    );
  });

  const selectedFeeCustomer = (customers.data ?? []).find((c) => c.id === customerId) ?? null;
  const feeEnabled = !isEditMode && (costsSettings.data?.feeStage ?? "milling") === "milling";
  const packagingItems = usePackagingItems(warehouseId);
  const pkgTotals = packagingTotals(packaging, packagingItems.items);
  const packagingBlock = packagingBlockingReason(
    packaging,
    packagingItems.items,
    feeEnabled,
    isEditMode,
  );
  // أجور الطحن والتجهيز والدفع — نُقلت من شاشة الاستلام إلى عملية الطحن نفسها.
  const feeCheckout = useMillingFeeCheckout({
    enabled: feeEnabled,
    customerId,
    warehouseId,
    grains,
    customers: customers.data ?? [],
    packagingTotal: pkgTotals.billedTotal,
    inKindCredit: pkgTotals.exchangeValue,
  });

  // ── بيانات شبكتي البنود والسلة ──
  const grainAddedIds = useMemo(() => new Set(grains.map((g) => g.itemId)), [grains]);
  const outputAddedIds = useMemo(() => new Set(outputs.map((o) => o.itemId)), [outputs]);
  const grainGridLines = useMemo<CustodyDeliveryGridLine[]>(
    () =>
      grains.map((g, index) => {
        const b = grainBalances.find((x) => x.item_id === g.itemId);
        const avBags = Number(b?.bags_balance ?? 0);
        const avKg = Number(b?.kg_balance ?? 0);
        return {
          index,
          key: g.itemId,
          name: b?.name_ar || "حبوب",
          sku: b?.sku || null,
          itemClass: b?.item_class ?? "RAW_MATERIAL",
          bags: g.bags,
          kg: g.kg,
          available: b ? { bags: avBags, kg: avKg } : null,
          overBags: Boolean(b) && (Number(g.bags) || 0) > avBags,
          overKg: Boolean(b) && (Number(g.kg) || 0) > avKg + 0.0005,
        };
      }),
    [grains, grainBalances],
  );
  const outputBalanceMap = useMemo(() => {
    const map = new Map<string, { bags: number; kg: number }>();
    for (const b of balances.data ?? []) {
      if (b.item_class === "RAW_MATERIAL") continue;
      map.set(b.item_id, { bags: Number(b.bags_balance) || 0, kg: Number(b.kg_balance) || 0 });
    }
    return map;
  }, [balances.data]);
  const outputGridLines = useMemo<CustodyGrainGridLine[]>(
    () =>
      outputs.map((o, index) => {
        const item = (outputItems.data ?? []).find((p: ProductOption) => p.id === o.itemId);
        return {
          index,
          key: o.itemId,
          name: item?.name_ar || item?.name || "ناتج",
          sku: item?.sku || null,
          packKg: capacityKgOf(item) || Number(item?.package_weight_kg) || null,
          itemClass: item?.item_class ?? "FINISHED_GOOD",
          bags: o.bags,
          kg: o.kg,
          balanceBefore: outputBalanceMap.get(o.itemId) ?? null,
        };
      }),
    [outputs, outputItems.data, outputBalanceMap],
  );
  const billedPackagingLines = packaging.lines
    .filter((l) => l.billing === "BILLED" && Number(l.quantity) > 0)
    .map((l) => {
      const it = packagingItems.items.find((i) => i.id === l.productId);
      const qty = Number(l.quantity) || 0;
      const price = Number(l.unitPrice) || 0;
      return {
        productId: l.productId,
        name: it?.nameAr ?? "مادة تعبئة",
        qty,
        price,
        total: Math.round(qty * price * 100) / 100,
      };
    });

  // بنود الفاتورة: أجور الطحن + مواد التعبئة المفوترة (المقايضة تسوية تُخصم وليست بنداً).
  const invoiceLineCount = (feeCheckout.billableQty > 0 ? 1 : 0) + billedPackagingLines.length;
  const invoiceTotalQty =
    feeCheckout.billableQty + billedPackagingLines.reduce((sum, l) => sum + l.qty, 0);

  const canSubmit = Boolean(
    customerId &&
    warehouseId &&
    !costsSettings.isLoading &&
    feeCheckout.isValid &&
    !packagingBlock &&
    !overGrainLine &&
    grains.some((g) => g.itemId && ((Number(g.bags) || 0) > 0 || (Number(g.kg) || 0) > 0)) &&
    outputs.some((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0)) &&
    canPostMilling &&
    (!isEditMode || (editReason.trim().length >= 3 && Boolean(editContext.data))),
  );

  const submit = useMutation({
    mutationFn: async () => {
      if (isEditMode && editId) {
        const res = await executeUpdateMillingOperation(editId, {
          grains: grains.map((g) => ({
            itemId: g.itemId,
            bags: Number(g.bags) || 0,
            kg: Number(g.kg) || 0,
          })),
          outputs: outputs.map((o) => ({
            itemId: o.itemId,
            bags: Number(o.bags) || 0,
            kg: Number(o.kg) || 0,
          })),
          dieselProductId: operationCosts.dieselProductId || "",
          dieselQuantity: Number(operationCosts.dieselQuantity) || 0,
          directLaborCost: Number(operationCosts.directLaborCost) || 0,
          requireOperatingCosts: operatingCostsEnabled,
          packaging: packagingPayload(packaging).packaging.filter((l) => l.billing === "INCLUDED"),
          notes: notes.trim() || null,
          editReason,
          expectedRevision: editContext.data?.revisionCount,
        });
        if (!res.ok) return { ok: false as const, message: res.message };
        return {
          ok: true as const,
          data: res.data?.operationNumber ?? editId,
          revision: res.data?.revisionNumber,
          edited: true,
        };
      }
      const lossNote = actualLossKg > 0 ? `[فاقد تشغيلي مقيّد: ${actualLossKg} كجم]` : "";
      const combinedNotes = [notes.trim(), lossNote].filter(Boolean).join(" — ");
      submitRequestIdRef.current =
        submitRequestIdRef.current ||
        `mill-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      return custodyMillingMulti({
        customerId,
        warehouseId,
        grains: grains
          .filter((g) => g.itemId && ((Number(g.bags) || 0) > 0 || (Number(g.kg) || 0) > 0))
          .map((g) => ({ itemId: g.itemId, bags: Number(g.bags) || 0, kg: Number(g.kg) || 0 })),
        outputs: outputs
          .filter((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0))
          .map((o) => ({ itemId: o.itemId, bags: Number(o.bags) || 0, kg: Number(o.kg) || 0 })),
        dieselProductId: operationCosts.dieselProductId || "",
        dieselQuantity: Number(operationCosts.dieselQuantity) || 0.001,
        directLaborCost: Number(operationCosts.directLaborCost) || 0,
        requireOperatingCosts: operatingCostsEnabled,
        fee: feeCheckout.buildFeeInput(),
        ...packagingPayload(packaging),
        idempotencyKey: submitRequestIdRef.current,
        notes: combinedNotes || undefined,
        documentDate: operationDate || null,
      });
    },
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر تسجيل الطحن.");
        return;
      }

      const docNumber = (res as any).data ?? "";
      if ((res as any).edited) {
        toast.success(`تم تعديل سند الطحن ${docNumber} — النسخة v${(res as any).revision ?? ""}`);
        setHydratedEditId("");
        setEditReason("");
        void qc.invalidateQueries({ queryKey: ["milling"] });
        void navigate({ to: "/milling/operations", search: { highlight: docNumber } as any });
        return;
      }
      const fee = (res as any).fee as
        | {
            invoiceId: string | null;
            invoiceNumber: string | null;
            feeQuantity?: number;
            total?: number;
            paid?: number;
            remaining?: number;
          }
        | undefined;
      // إشعار الانتقال إلى التسليم (دقيقتان): يجهّز شاشة التسليم بنفس العميل
      // والمستودع والنواتج المطحونة وكمياتها. تُلتقط القيم قبل تفريغ النموذج.
      const handoffCustomerId = customerId;
      const handoffWarehouseId = warehouseId;
      const handoffLines = outputs
        .filter((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0))
        .map((o) => ({ itemId: o.itemId, bags: Number(o.bags) || 0, kg: Number(o.kg) || 0 }));
      const handoffCustomerName =
        (customers.data ?? []).find((c) => c.id === handoffCustomerId)?.name ?? "";
      const handoffCustomerPhone =
        (customers.data ?? []).find((c) => c.id === handoffCustomerId)?.phone ?? null;
      const handoffKg = handoffLines.reduce((sum, l) => sum + l.kg, 0);
      const handoffBags = handoffLines.reduce((sum, l) => sum + l.bags, 0);
      // سند النجاح (بطاقة «تم تسجيل عملية الطحن» مع أزرار الطباعة والواتساب):
      // يُبنى من لقطة القيم قبل تفريغ النموذج، وبنفس نمط سند الاستلام والتسليم.
      const grainSnapshot = grains
        .filter((g) => g.itemId && ((Number(g.bags) || 0) > 0 || (Number(g.kg) || 0) > 0))
        .map((g) => {
          const item = (balances.data ?? []).find((b) => b.item_id === g.itemId);
          return {
            name: item?.name_ar || "حبوب",
            bags: Number(g.bags) || 0,
            kg: Number(g.kg) || 0,
          };
        });
      const outputSnapshot = outputs
        .filter((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0))
        .map((o) => {
          const item = (outputItems.data ?? []).find((p) => p.id === o.itemId);
          return {
            name: item?.name_ar || item?.name || "ناتج",
            bags: Number(o.bags) || 0,
            kg: Number(o.kg) || 0,
          };
        });
      setMillingSuccess({
        number: docNumber,
        invoiceId: fee?.invoiceId ?? null,
        invoiceNumber: fee?.invoiceNumber ?? null,
        feeQuantity: Number(fee?.feeQuantity ?? 0),
        // الإجمالي المرجَّع صافٍ بعد مقايضة الأكياس؛ المجموع قبلها = الصافي + قيمة الأكياس.
        subtotal:
          Math.round((Number(fee?.total ?? 0) + (fee ? feeCheckout.inKindCredit : 0)) * 100) / 100,
        discount: feeCheckout.currentDiscount || 0,
        total: Number(fee?.total ?? 0),
        paid: Number(fee?.paid ?? 0),
        remaining: Number(fee?.remaining ?? 0),
        paymentMethod: feeCheckout.paymentMethod || null,
        date:
          operationDate && operationDate !== todayKey()
            ? `${operationDate}T12:00:00`
            : new Date().toISOString(),
        customerId: handoffCustomerId,
        customerName: handoffCustomerName,
        customerPhone: handoffCustomerPhone,
        warehouseName:
          (warehouses.data ?? []).find((w) => w.id === handoffWarehouseId)?.name_ar ||
          (warehouses.data ?? []).find((w) => w.id === handoffWarehouseId)?.name ||
          "—",
        grains: grainSnapshot,
        outputs: outputSnapshot,
      });
      // بطاقتان متراكمتان بنفس تصميم إشعارات الاستلام: نجاح العملية برقمها، ثم
      // الخطوة التالية (التسليم) بزر أيقوني صغير.
      toast.success(docNumber ? `تم تسجيل عملية الطحن ${docNumber}` : "تم تسجيل عملية الطحن", {
        id: `milling-mill-saved:${docNumber || Date.now()}`,
        description: [
          handoffCustomerName || null,
          handoffBags > 0 ? `${fmtNum(handoffBags)} كيس` : null,
          handoffKg > 0 ? `${fmtNum(handoffKg)} كجم نواتج` : null,
          fee?.invoiceNumber ? `فاتورة ${fee.invoiceNumber}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      });
      showMillingNextStepToast({
        id: `milling-mill-next:${docNumber || Date.now()}`,
        title: "الخطوة التالية: تسليم النواتج",
        details: [
          handoffCustomerName
            ? `نواتج ${handoffCustomerName} جاهزة للتسليم`
            : "النواتج جاهزة للتسليم",
        ],
        actionLabel: "الانتقال إلى التسليم",
        kind: "delivery",
        onAction: () => {
          const handoff = saveMillingHandoff({
            target: "delivery",
            customerId: handoffCustomerId,
            warehouseId: handoffWarehouseId,
            lines: handoffLines,
          });
          void navigate({
            to: "/milling/delivery",
            search: {
              customerId: handoffCustomerId,
              warehouseId: handoffWarehouseId,
              handoff,
            } as any,
          });
        },
      });

      // تذكير استحقاق متبقي الأجور: يُربط بفاتورة أجور عملية الطحن.
      const reminderDraft = feeCheckout.dueReminder;
      if (reminderDraft && fee?.invoiceId && Number(fee.remaining) > 0) {
        void persistDueReminderAfterSave({
          draft: reminderDraft,
          salesInvoiceId: fee.invoiceId,
          remaining: Number(fee.remaining),
          sourceKind: "milling",
          sourceDocumentId: null,
          sourceDocumentNumber: docNumber || null,
          isRtl: true,
          queryClient: qc,
        });
      }

      handleResetCounter();
      void qc.invalidateQueries({ queryKey: ["milling"] });
      if (fee?.invoiceId) {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.invoices });
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.customers });
        void qc.invalidateQueries({ queryKey: ["customers"] });
        void qc.invalidateQueries({ queryKey: ["sales"] });
      }
      void qc.invalidateQueries({ queryKey: ["milling", "perf-operation-costs"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  function handleResetCounter() {
    setGrains([]);
    setOutputs([]);
    setLossKg("");
    setLossBags("");
    setShowExtra(false);
    setOperationCosts({ dieselProductId: "", dieselQuantity: "", directLaborCost: "" });
    setPackaging(EMPTY_PACKAGING);
    submitRequestIdRef.current = "";
    setNotes("");
    setOperationDate(todayKey());
    feeCheckout.reset();
    grainSearchInputRef.current?.focus();
  }

  /** يبني سند طباعة عملية الطحن المعتمدة من لقطة السند ويفتح المعاينة. */
  function openSuccessPrint() {
    if (!millingSuccess) return;
    const doc: UnifiedDocumentData = {
      docType: "mill_document",
      id: millingSuccess.number,
      title: "سند تشغيل وطحن الحبوب",
      number: millingSuccess.number,
      relatedRef: millingSuccess.invoiceNumber
        ? `فاتورة أجور ${millingSuccess.invoiceNumber}`
        : undefined,
      date: millingSuccess.date,
      partyLabel: "العميل:",
      partyName: millingSuccess.customerName,
      partyPhone: millingSuccess.customerPhone || undefined,
      warehouse: millingSuccess.warehouseName,
      movementType: "طحن حبوب أمانات",
      status: "تم الطحن",
      subtotal: millingSuccess.subtotal,
      discount: millingSuccess.discount,
      total: millingSuccess.total,
      paid: millingSuccess.paid,
      balance: millingSuccess.remaining,
      currency: currencySymbol,
      lines: [
        ...millingSuccess.grains.map((g) => ({
          product: `حبوب مصروفة: ${g.name}`,
          qty: g.bags || g.kg,
          unit: g.bags ? "" : "كجم",
          note: g.bags && g.kg ? `${fmtNum(g.kg)} كجم` : undefined,
        })),
        ...millingSuccess.outputs.map((o) => ({
          product: `ناتج: ${o.name}`,
          qty: o.bags || o.kg,
          unit: o.bags ? "" : "كجم",
          note: o.bags && o.kg ? `${fmtNum(o.kg)} كجم` : undefined,
        })),
      ],
      options: { showFinancialDetails: false, showBarcode: true, showSignatures: true },
    } as UnifiedDocumentData;
    setMillingSuccess(null);
    setSuccessPrintDoc(doc);
  }

  // عكس الطحنة من شاشة التعديل (عندما تحجب فاتورة الأجور تعديل الكميات):
  // يعكس كل الآثار ويلغي الفاتورة ثم يعود لسجل العمليات لإعادة التسجيل.
  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!editId) return { ok: false as const, message: "لا توجد عملية محددة" };
      const res = await reverseMillingOperation(editId, reverseReason.trim());
      if (!res.ok) return { ok: false as const, message: res.message };
      return { ok: true as const, data: res.data };
    },
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر عكس الطحنة");
        return;
      }
      toast.success(
        `تم عكس الطحنة ${editId} — أُعيد ${fmtNum(res.data?.grainsReturnedKg ?? 0)} كجم حبوب للأمانة، أعد تسجيل العملية بالكميات الصحيحة`,
      );
      setReverseOpen(false);
      setReverseReason("");
      setHydratedEditId("");
      void qc.invalidateQueries({ queryKey: ["milling"] });
      void navigate({ to: "/milling/operations" });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  // اختصار Ctrl+Enter للحفظ السريع
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        if (canSubmit && !submit.isPending) {
          submit.mutate();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canSubmit, submit.isPending]);

  return (
    <ModuleGuard moduleId="milling_operations">
      <div
        ref={formScopeRef}
        data-form-nav-scope
        dir="rtl"
        className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain lg:overflow-hidden p-2 pb-app-safe sm:p-2.5 lg:pb-2.5 max-w-[1650px] w-full mx-auto"
      >
        {/* ─── الكاونتر الرئيسي: شبكة التشغيل (يمين) + سلة الميزان والاعتماد (يسار) ─── */}
        <div className="grid grid-cols-1 gap-2.5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_330px] xl:grid-cols-[minmax(0,1fr)_350px] lg:overflow-hidden">
          {/* الجانب الأيمن: العميل والمستودع + الحبوب المستهلكة + النواتج المعبأة (7 أعمدة) */}
          <div className="min-w-0 flex flex-col lg:h-full lg:min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs lg:overflow-hidden">
            {/* ترويسة بطاقة الطحن — هوية المطحنة (ترس ذهبي) بنفس أسلوب الاستلام والتسليم */}
            <div className="relative flex shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-amber-500/20 bg-gradient-to-l from-amber-500/[0.07] via-amber-400/[0.03] to-transparent px-4 py-2.5">
              <Cog
                aria-hidden
                className="pointer-events-none absolute -bottom-4 end-28 size-16 text-amber-500/[0.08]"
              />
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-400/30 to-amber-500/5 text-amber-600 ring-1 ring-amber-500/25 dark:text-amber-300">
                  <Cog className="size-[18px] animate-spin-slow" />
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-foreground">طحن حبوب العميل</h3>
                  <p className="truncate text-[11px] text-muted-foreground">
                    حبوب من أمانة العميل ← نواتج معبأة تُضاف لأمانته
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setQuickOutputOpen(true)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/15 active:scale-95 dark:text-emerald-300"
                  title="إضافة صنف ناتج جديد"
                >
                  <Plus className="size-3.5" />
                  <span className="hidden sm:inline">صنف ناتج</span>
                </button>
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/milling/operations" })}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2.5 text-xs font-semibold text-primary transition hover:bg-primary/15 active:scale-95"
                  title="سجل عمليات الطحن"
                >
                  <Layers className="size-3" />
                  <span className="hidden sm:inline">سجل الطحن</span>
                </button>
                {!isEditMode && (
                  <button
                    type="button"
                    onClick={handleResetCounter}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95"
                    title="تفريغ الحقول وبدء عملية جديدة"
                  >
                    <RefreshCw className="size-3" />
                    <span className="hidden sm:inline">عملية جديدة</span>
                  </button>
                )}
              </div>
            </div>
            {isEditMode && (
              <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/[0.06] px-4 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="grid size-7 place-items-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <PencilLine className="size-3.5" />
                    </span>
                    <span className="font-bold text-foreground">تعديل سند الطحن</span>
                    <span className="font-mono font-bold text-primary bg-primary/10 border border-primary/25 px-2 py-0.5 rounded-lg">
                      {editId}
                    </span>
                    {editContext.data && (
                      <span className="text-[11px] text-muted-foreground">
                        النسخة الحالية v{editContext.data.revisionCount} ← ستُحفظ v
                        {editContext.data.revisionCount + 1}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void navigate({ to: "/milling/operations" })}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-[11px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <ArrowRight className="size-3" />
                    إلغاء والعودة للسجل
                  </button>
                </div>
                {editContext.isLoading ? (
                  <p className="text-[11px] text-muted-foreground">جاري تحميل بيانات العملية…</p>
                ) : editContext.error ? (
                  <p className="text-[11px] text-rose-500">
                    {(editContext.error as Error).message || "تعذر تحميل العملية"}
                  </p>
                ) : editContext.data?.reversedAt ? (
                  <p className="text-[11px] text-rose-500">هذه العملية معكوسة ولا يمكن تعديلها.</p>
                ) : (editContext.data?.blockers?.length ?? 0) > 0 ? (
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <ul className="text-[11px] text-rose-500 list-disc ps-4">
                      {editContext.data!.blockers.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                    {editContext.data!.blockers.some((b) => b.includes("فاتورة الأجور")) && (
                      <button
                        type="button"
                        onClick={() => setReverseOpen(true)}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-[11px] font-bold text-white shadow-xs transition hover:bg-rose-700 active:scale-95 cursor-pointer"
                      >
                        <Undo2 className="size-3.5" />
                        عكس الطحنة ثم إعادة التسجيل
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {editContext.data?.feeInvoice?.invoiceNumber && (
                      <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                        <ReceiptText className="mt-0.5 size-3.5 shrink-0" />
                        <span>
                          فاتورة الأجور{" "}
                          <b className="font-mono tabular-nums">
                            {editContext.data.feeInvoice.invoiceNumber}
                          </b>{" "}
                          تُعدَّل تلقائياً بالكمية الجديدة بنفس أجر الوحدة (
                          {fmtNum(editContext.data.feeInvoice.feePerUnit)}{" "}
                          {editContext.data.feeInvoice.billingBasis === "PER_BAG" ? "/كيس" : "/كجم"}
                          ) والخصم وطريقة الدفع، مع تصحيح القيد وكشف العميل.
                        </span>
                      </p>
                    )}
                    <input
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="سبب التعديل (إلزامي) — مثال: تصحيح وزن الدقيق"
                      className="h-9 w-full rounded-xl border border-amber-500/30 bg-background px-3 text-xs outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
                    />
                  </div>
                )}
              </div>
            )}

            {/* العميل والمستودع بالأعلى بتصميمهما الأصلي الأنيق */}
            <div className="shrink-0 p-3 pb-2.5 space-y-2 border-b border-border/60 bg-surface/50">
              <div
                className={cn(
                  "grid grid-cols-1 gap-2.5 sm:grid-cols-2",
                  isEditMode && "pointer-events-none opacity-70",
                )}
                title={isEditMode ? "لا يمكن تغيير العميل أو المستودع أثناء التعديل" : undefined}
              >
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                    العميل *
                  </label>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <PartyPicker
                      options={customers.data ?? []}
                      value={customerId}
                      onChange={(nextId) => {
                        setCustomerId(nextId);
                        setGrains([]);
                      }}
                      autoFocus={!isEditMode}
                      onSelectForward={() => {
                        grainSearchInputRef.current?.focus();
                        grainSearchInputRef.current?.select();
                      }}
                      lang={lang}
                      label={lang === "ar" ? "العميل" : "Customer"}
                      emptyLabel={lang === "ar" ? "اختر العميل…" : "Select customer…"}
                      kind="customer"
                      className="h-10 min-w-0 flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                    />
                    <button
                      type="button"
                      onClick={() => setNewCustomerOpen(true)}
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
                      dataFormNav={false}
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
            </div>

            {/* منطقة العمل: ① الحبوب المأخوذة للطحن ② النواتج المعبأة ③ مواد التعبئة */}
            <div className="space-y-4 p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {/* ─── ① الحبوب المأخوذة من أمانة العميل ─── */}
              <section aria-label="الحبوب المأخوذة للطحن" className="space-y-2">
                <WorkspaceHeading
                  index={1}
                  tone="amber"
                  icon={<Wheat className="size-3.5" />}
                  title="الحبوب المأخوذة للطحن"
                  hint="من أمانة العميل في هذا المستودع"
                  trailing={
                    currentMilledKg > 0 || currentMilledBags > 0 ? (
                      <QtyChip tone="amber" kg={currentMilledKg} bags={currentMilledBags} />
                    ) : null
                  }
                />
                {!customerId || !warehouseId ? (
                  <div className="rounded-2xl border border-dashed border-border/80 px-4 py-5 text-center text-xs text-muted-foreground">
                    اختر العميل والمستودع أولاً لعرض حبوبه المتاحة للطحن.
                  </div>
                ) : grainBalanceLookupError && grainBalances.length === 0 ? (
                  <div
                    role="alert"
                    className="space-y-2 rounded-2xl border border-destructive/30 bg-destructive/[0.04] p-4 text-center text-xs text-destructive"
                  >
                    <p>
                      {lang === "ar"
                        ? "تعذر تحميل أرصدة حبوب العميل؛ لم نتمكن من التحقق من وجود حبوب في هذا المستودع."
                        : "Could not load this customer's grain balances, so availability in this warehouse could not be verified."}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void balances.refetch();
                        if (!isEditMode) void customerAllBalances.refetch();
                      }}
                      className="cursor-pointer rounded-full border border-destructive/30 px-3 py-1 font-bold hover:bg-destructive/10"
                    >
                      {lang === "ar" ? "إعادة المحاولة" : "Retry"}
                    </button>
                  </div>
                ) : !grainBalanceLookupPending && grainBalances.length === 0 ? (
                  <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4 text-center text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <p>لا توجد حبوب خام مودعة باسم هذا العميل في هذا المستودع.</p>
                    {otherGrainWarehouses.length > 0 && (
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <span className="font-medium">للعميل حبوب في:</span>
                        {otherGrainWarehouses.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              setWarehouseId(w.id);
                              setGrains([]);
                            }}
                            className="cursor-pointer rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-bold text-primary hover:bg-primary/15"
                          >
                            {w.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <CustodyDeliveryFinder
                      mode="milling"
                      balances={grainBalances}
                      addedIds={grainAddedIds}
                      hasCustomer={Boolean(customerId && warehouseId)}
                      loading={grainBalanceLookupPending && grainBalances.length === 0}
                      disabled={submit.isPending}
                      inputRef={grainSearchInputRef}
                      onPick={(b) => handleAddGrain(b.item_id)}
                      onTabForward={() => requestGrainFocus(grains[0]?.itemId)}
                    />
                    <CustodyDeliveryLinesGrid
                      mode="milling"
                      lines={grainGridLines}
                      locked={submit.isPending}
                      focusLineKey={grainFocus.key}
                      focusLineRequest={grainFocus.req}
                      onBagsChange={setGrainBags}
                      onKgChange={setGrainKg}
                      onDeliverAll={handleMillAllForLine}
                      onRemove={handleRemoveGrain}
                      onRequestAdd={() => grainSearchInputRef.current?.focus()}
                      onExitForward={() => outputSearchInputRef.current?.focus()}
                    />
                  </>
                )}
              </section>

              {/* ─── ② نواتج الطحن المعبأة ─── */}
              <section aria-label="نواتج الطحن المعبأة" className="space-y-2">
                <WorkspaceHeading
                  index={2}
                  tone="emerald"
                  icon={<Package className="size-3.5" />}
                  title="نواتج الطحن المعبأة"
                  hint="تُضاف إلى أمانة العميل جاهزة للتسليم"
                  trailing={
                    totalProducedKg > 0 || totalProducedBags > 0 ? (
                      <QtyChip tone="emerald" kg={totalProducedKg} bags={totalProducedBags} />
                    ) : null
                  }
                />
                <CustodyGrainFinder
                  variant="output"
                  grains={(outputItems.data ?? []) as ProductOption[]}
                  balances={outputBalanceMap}
                  addedIds={outputAddedIds}
                  hasCustomer={Boolean(customerId && warehouseId)}
                  loading={outputItems.isLoading}
                  disabled={submit.isPending}
                  inputRef={outputSearchInputRef}
                  listId="milling-output-results"
                  onPick={(o) => handlePickOutput(o)}
                  onTabForward={() => requestOutputFocus(outputs[0]?.itemId)}
                  onCreateNew={() => setQuickOutputOpen(true)}
                />
                <CustodyGrainLinesGrid
                  variant="output"
                  lines={outputGridLines}
                  locked={submit.isPending}
                  showBalanceAfter={!isEditMode && Boolean(customerId)}
                  focusLineKey={outputFocus.key}
                  focusLineRequest={outputFocus.req}
                  onBagsChange={setOutputBags}
                  onKgChange={setOutputKg}
                  onRemove={handleRemoveOutput}
                  onRequestAdd={() => outputSearchInputRef.current?.focus()}
                  onExitForward={() =>
                    (packagingFinderRef.current ?? submitButtonRef.current)?.focus()
                  }
                />
              </section>

              {/* ─── ③ مواد التعبئة ومقايضة أكياس العميل ─── */}
              <section aria-label="مواد التعبئة" className="space-y-2">
                <WorkspaceHeading
                  index={3}
                  tone="violet"
                  icon={<Package2 className="size-3.5" />}
                  title="مواد التعبئة"
                  hint="أكياس وخيوط من مخزون المنشأة · اختياري"
                  trailing={
                    pkgTotals.issuedQty > 0 ? (
                      <span className="rounded-full bg-violet-500/10 px-2.5 py-0.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
                        {fmtNum(pkgTotals.issuedQty)}
                      </span>
                    ) : null
                  }
                />
                <MillingPackagingSection
                  warehouseId={warehouseId}
                  outputBags={totalProducedBags}
                  value={packaging}
                  onChange={setPackaging}
                  billingAllowed={feeEnabled}
                  billingLocked={isEditMode}
                  currency={currencySymbol}
                  disabled={submit.isPending}
                  finderInputRef={packagingFinderRef}
                />
              </section>

              {/* ─── ④ الأجور وتكاليف التشغيل: بنود بنفس تصميم بقية البنود ─── */}
              {(feeCheckout.enabled || costsSettings.data?.enabled) && (
                <section aria-label="الأجور وتكاليف التشغيل" className="space-y-2">
                  <WorkspaceHeading
                    index={4}
                    tone="primary"
                    icon={<ReceiptText className="size-3.5" />}
                    title={feeCheckout.enabled ? "الأجور وتكاليف التشغيل" : "تكاليف التشغيل"}
                    hint={
                      feeCheckout.enabled
                        ? "الأجور على العميل · الديزل والعمالة تكلفة داخلية"
                        : "الديزل والعمالة تكلفة داخلية"
                    }
                    trailing={
                      feeCheckout.enabled && feeCheckout.subtotal > 0 ? (
                        <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-mono text-[11px] font-bold text-primary">
                          {withCurrencySymbol(fmtNum(feeCheckout.subtotal), currencySymbol)}
                        </span>
                      ) : null
                    }
                  />
                  <MillingChargesTable
                    footer={
                      <MillingChargesFooter
                        count={
                          (feeCheckout.enabled ? 1 : 0) + (costsSettings.data?.enabled ? 2 : 0)
                        }
                        items={[
                          ...(costsSettings.data?.enabled
                            ? [
                                {
                                  label: "تكلفة داخلية",
                                  value: `${withCurrencySymbol(fmtNum(operationTotals.diesel + operationTotals.labor), currencySymbol)}`,
                                  tone: "amber" as const,
                                },
                              ]
                            : []),
                          ...(feeCheckout.enabled
                            ? [
                                {
                                  label: "على العميل",
                                  value: `${withCurrencySymbol(fmtNum(feeCheckout.subtotal), currencySymbol)}`,
                                  tone: "primary" as const,
                                  strong: true,
                                },
                              ]
                            : []),
                        ]}
                      />
                    }
                  >
                    {feeCheckout.enabled && (
                      <MillingFeeLine
                        index={1}
                        checkout={feeCheckout}
                        disabled={submit.isPending}
                        currency={currencySymbol}
                      />
                    )}
                    {costsSettings.data?.enabled ? (
                      <MillingOperationCosts
                        key={warehouseId}
                        variant="rows"
                        warehouseId={warehouseId}
                        milledBags={currentMilledBags}
                        fuelUnits={dieselBasis.units}
                        fuelUnitWord={`كيس ${fmtNum(fuelReferenceKg)} كجم`}
                        laborUnits={referenceLaborUnits(currentMilledKg, currentMilledBags)}
                        laborUnitWord="كيس 50 كجم"

                        breakdown={dieselBasis.rows}
                        value={operationCosts}
                        onChange={setOperationCosts}
                        followBags={!isEditMode}
                        startIndex={feeCheckout.enabled ? 2 : 1}
                        onTotalsChange={setOperationTotals}
                      />
                    ) : null}
                  </MillingChargesTable>
                </section>
              )}
            </div>

            {/* شريط المطابقة السفلي */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3.5 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Wheat className="size-3 text-amber-500" />
                  <strong className="font-mono text-foreground">
                    {fmtNum(currentMilledKg)}
                  </strong>{" "}
                  كجم
                </span>
                <span aria-hidden>←</span>
                <span className="inline-flex items-center gap-1">
                  <Package className="size-3 text-emerald-500" />
                  <strong className="font-mono text-foreground">
                    {fmtNum(totalProducedKg)}
                  </strong>{" "}
                  كجم
                </span>
                {actualLossKg > 0 && (
                  <span>
                    فاقد{" "}
                    <strong className="font-mono text-foreground">{fmtNum(actualLossKg)}</strong>
                  </span>
                )}
                {currentMilledKg > 0 && (
                  <span>
                    الاستخراج{" "}
                    <strong className="font-mono text-foreground">{fmtNum(extractionRate)}%</strong>
                  </span>
                )}
              </div>
              <span
                className={cn(
                  "rounded-md px-2 py-0.5 font-bold tabular-nums",
                  isExactMatch
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : isRoundedMatch
                      ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                فرق الميزان {fmtNum(discrepancyKg)} كجم
              </span>
            </div>
          </div>

          {/* ─── الجانب الأيسر: سلة الطحن — عرض ثابت مضغوط حتى تتسع بيانات التشغيل ─── */}
          <div className="flex flex-col lg:h-full lg:min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs lg:overflow-hidden">
            {/* ترويسة السلة — مثل سلة فاتورة المبيعات: التاريخ في البداية والعنوان في الطرف الآخر */}
            <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
              {!isEditMode && (
                <div className="shrink-0">
                  <PosDatePicker
                    value={operationDate}
                    onChange={setOperationDate}
                    lang="ar"
                    label="تاريخ العملية"
                    fiscalGuard
                    disabled={submit.isPending}
                  />
                </div>
              )}
              <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 border-s border-border/60 ps-2">
                {currentMilledKg > 0 && (
                  <span
                    title={
                      isExactMatch || isRoundedMatch
                        ? "الحبوب المطحونة تطابق النواتج"
                        : `فارق الميزان ${fmtNum(Math.abs(discrepancyKg))} كجم`
                    }
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      isExactMatch
                        ? "bg-emerald-500"
                        : isRoundedMatch
                          ? "bg-sky-500"
                          : "animate-pulse bg-amber-500",
                    )}
                  />
                )}
                <h3 className="truncate text-xs font-bold text-foreground">
                  {feeCheckout.enabled ? "سلة الطحن والأجور" : "ملخص عملية الطحن"}
                </h3>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-primary ring-1 ring-primary/20">
                  <Scale className="size-3.5" />
                </span>
              </div>
            </div>

            {/* جسم السلة: الدفع والإضافات — البنود نفسها في حاوية البنود فلا تُكرَّر هنا */}
            <div className="space-y-2 p-2.5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
              <MillingFeePaymentRow
                checkout={feeCheckout}
                disabled={submit.isPending}
                customerName={selectedFeeCustomer?.name}
                customerEligibleForCredit={
                  Boolean(selectedFeeCustomer) && !selectedFeeCustomer?.is_system
                }
              />

              {/* معلومات إضافية: الملاحظة والفاقد والخصم — نفس زر الإظهار/الإخفاء في نقطة البيع */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowExtra((visible) => !visible)}
                  aria-expanded={showExtra}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2 py-1 text-[10px] font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="size-3 text-primary" />
                    {feeCheckout.needsFee ? "ملاحظة وفاقد وخصم اختياري" : "ملاحظة وفاقد اختياري"}
                  </span>
                  {notes.trim() || actualLossKg > 0 || (Number(feeCheckout.discount) || 0) > 0 ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                      مُدخل
                    </span>
                  ) : (
                    <span className="text-primary">{showExtra ? "إخفاء ▲" : "إظهار ▼"}</span>
                  )}
                </button>
                {showExtra && (
                  <div className="mt-1 space-y-1.5 animate-in fade-in duration-200">
                    <PosLabeledField
                      label="ملاحظة على العملية"
                      icon={<StickyNote />}
                      htmlFor="milling-note"
                    >
                      <input
                        id="milling-note"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        data-form-nav
                        placeholder="مثلاً: طحن ناعم درجة أولى — آلة رقم 2"
                        className={cn(POS_FIELD_CLASS, "w-full")}
                      />
                    </PosLabeledField>
                    <div className="flex items-end gap-1.5">
                      <PosLabeledField
                        label="أكياس الفاقد"
                        htmlFor="milling-loss-bags"
                        className="w-20 shrink-0"
                      >
                        <input
                          id="milling-loss-bags"
                          type="text"
                          inputMode="numeric"
                          value={lossBags}
                          onChange={(e) =>
                            handleLossBagsChange(e.target.value.replace(/[^0-9]/g, ""))
                          }
                          data-form-nav
                          placeholder="0"
                          className={cn(POS_FIELD_CLASS, "w-full text-center")}
                        />
                      </PosLabeledField>
                      <PosLabeledField
                        label="وزن الفاقد (كجم)"
                        icon={<Scale />}
                        htmlFor="milling-loss-kg"
                        className="flex-1"
                      >
                        <div className="relative">
                          <input
                            id="milling-loss-kg"
                            type="text"
                            inputMode="decimal"
                            value={lossKg}
                            onChange={(e) => setLossKg(e.target.value.replace(/[^0-9.]/g, ""))}
                            data-form-nav
                            placeholder="0"
                            className={cn(POS_FIELD_CLASS, "w-full pe-8 text-center")}
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={handleAutoFillLossFromDiscrepancy}
                            disabled={currentMilledKg <= 0 || currentMilledKg <= totalProducedKg}
                            title="احتساب الفاقد من فرق الميزان"
                            aria-label="احتساب الفاقد تلقائياً"
                            className="absolute inset-y-0 end-1 my-auto grid size-7 cursor-pointer place-items-center rounded-lg text-amber-600 hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Wand2 className="size-3.5" />
                          </button>
                        </div>
                      </PosLabeledField>
                      {feeCheckout.needsFee && (
                        <PosAmountInput
                          id="milling-fee-discount"
                          label="الخصم"
                          icon={<Percent className="size-3" />}
                          showLabel
                          dir="rtl"
                          value={feeCheckout.discount}
                          onValueChange={feeCheckout.setDiscount}
                          data-form-nav
                          placeholder="0"
                          className={cn(
                            "w-24 shrink-0",
                            POS_FIELD_CLASS,
                            feeCheckout.discountInvalid && "border-rose-500 text-rose-600",
                          )}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {!feeCheckout.enabled && !costsSettings.data?.enabled && (
                <div className="rounded-xl border border-dashed border-border/80 px-3 py-4 text-center text-[11px] text-muted-foreground">
                  لا توجد بنود مالية على هذه العملية.
                </div>
              )}

              {/* فارق الميزان: تنبيه مختصر مع احتسابه فاقداً بضغطة */}
              {currentMilledKg > 0 && !isExactMatch && !isRoundedMatch && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <span className="flex items-center gap-1">
                    <AlertCircle className="size-3.5 shrink-0" />
                    فارق {fmtNum(Math.abs(discrepancyKg))} كجم {discrepancyKg > 0 ? "نقص" : "زيادة"}
                  </span>
                  {discrepancyKg > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoFillLossFromDiscrepancy}
                      className="shrink-0 cursor-pointer rounded-md bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-amber-700"
                    >
                      احتسابه فاقداً
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* الجزء السفلي المثبت — مثل سلة نقطة البيع: الدفع، الإضافات، الإجماليات ثم زر الاعتماد */}
            <div className="sticky bottom-0 z-20 shrink-0 space-y-1.5 rounded-b-2xl border-t border-border/80 bg-card/95 p-2.5 shadow-[0_-6px_16px_-10px_oklch(0_0_0/0.25)] backdrop-blur lg:static lg:rounded-none lg:bg-card lg:shadow-none">
              <div>
                {/* بطاقة الإجماليات الموحّدة (نفس سلة فاتورة المبيعات): كل تفصيل موجود ظاهر */}
                {feeCheckout.enabled ? (
                  (() => {
                    const parts = millingSettlementRows(feeCheckout, currencySymbol);
                    const net = feeCheckout.cashDue;
                    const settled = feeCheckout.cashPaid + feeCheckout.advanceApplied;
                    return (
                      <InvoiceSettlementCard
                        isRtl
                        lineCount={invoiceLineCount}
                        totalQuantity={invoiceTotalQty}
                        rows={parts.rows}
                        paidLabel="المبلغ المدفوع"
                        paidValue={parts.paidValue}
                        afterPaidRows={parts.afterPaidRows}
                        totalLabel={
                          pkgTotals.exchangeValue > 0 ? "الصافي المستحق" : "صافي الفاتورة"
                        }
                        total={`${withCurrencySymbol(fmtNum(net), currencySymbol)}`}
                        totalHints={[
                          costsSettings.data?.enabled && totalOperationCost > 0
                            ? `تكاليف تشغيل داخلية ${withCurrencySymbol(fmtNum(totalOperationCost), currencySymbol)} — لا تُفوتر`
                            : null,
                        ]}
                        paidRatio={net > 0 ? settled / net : 0}
                        showProgress={net > 0}
                      />
                    );
                  })()
                ) : costsSettings.data?.enabled ? (
                  <MillingTotalsCard
                    basics={[]}
                    details={[
                      {
                        label: "الديزل",
                        value: `${fmtNum(dieselQty)} ${selectedFuel?.baseUnit || "لتر"} · ${fmtNum(dieselCost)}`,
                      },
                      ...(laborCost > 0
                        ? [{ label: "أجور العمالة", value: fmtNum(laborCost) }]
                        : []),
                    ]}
                    totalLabel="تكاليف التشغيل"
                    total={`${withCurrencySymbol(fmtNum(totalOperationCost), currencySymbol)}`}
                    autoExpandUpTo={99}
                  />
                ) : null}
              </div>

              {feeCheckout.needsFee && feeCheckout.blockingReason && (
                <p className="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 size-3 shrink-0" />
                  {feeCheckout.blockingReason}
                </p>
              )}
              {packagingBlock && (
                <div className="flex items-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/10 p-2 text-xs font-semibold text-violet-700 dark:text-violet-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{packagingBlock}</span>
                </div>
              )}

              {/* تنبيه تجاوز الرصيد المتاح */}
              {overGrainLine && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>الكمية المحددة لبعض الحبوب تتجاوز الرصيد المتاح للعميل!</span>
                </div>
              )}

              {/* زر اعتماد وحفظ عملية الطحن */}
              <div className="pt-0.5">
                <button
                  ref={submitButtonRef}
                  type="button"
                  data-form-nav
                  disabled={!canSubmit || submit.isPending}
                  onClick={() => submit.mutate()}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-primary-foreground text-sm font-bold shadow-xs transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer focus:outline-none focus:ring-4 focus:ring-emerald-400/50 focus:bg-emerald-600 focus:text-white focus:shadow-lg focus:scale-[1.01]"
                >
                  {submit.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>
                        {isEditMode
                          ? "جارٍ حفظ التعديل وإعادة الترحيل…"
                          : "جارٍ حفظ عملية الطحن وترحيل الأرصدة…"}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-5 w-5" />
                      <span>
                        {isEditMode
                          ? "حفظ تعديل سند الطحن"
                          : feeCheckout.needsFee
                            ? "حفظ الطحن وإصدار فاتورة الأجور"
                            : "حفظ واعتماد عملية الطحن"}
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

        <MillingFeeSplitDialog
          checkout={feeCheckout}
          customer={selectedFeeCustomer}
          disabled={submit.isPending}
        />

        {/* سند النجاح بعد اعتماد عملية الطحن: بطاقة «تم تسجيل عملية الطحن» مع رقم
            الفاتورة والمبلغ وأزرار الطباعة وواتساب — بنفس نمط شاشتي الاستلام والتسليم. */}
        {millingSuccess && (
          <OperationSuccessModal
            open={Boolean(millingSuccess)}
            onClose={() => setMillingSuccess(null)}
            operationId={`milling-op-${millingSuccess.number}`}
            title="تم اعتماد عملية الطحن بنجاح"
            subtitle="سند تشغيل وطحن الحبوب — يمكنك طباعته أو إرساله للعميل عبر واتساب."
            amount={millingSuccess.total > 0 ? millingSuccess.total : undefined}
            currency={currencySymbol}
            referenceNumber={millingSuccess.number}
            customer={
              millingSuccess.customerId
                ? {
                    id: millingSuccess.customerId,
                    name: millingSuccess.customerName,
                    phone: millingSuccess.customerPhone || undefined,
                    balance: null,
                  }
                : null
            }
            invoice={
              millingSuccess.invoiceNumber
                ? {
                    id: millingSuccess.invoiceId || millingSuccess.number,
                    invoiceNumber: millingSuccess.invoiceNumber,
                    date: millingSuccess.date,
                    subtotal: millingSuccess.subtotal,
                    discount: millingSuccess.discount,
                    total: millingSuccess.total,
                    paid: millingSuccess.paid,
                    remaining: millingSuccess.remaining,
                    status: millingSuccess.remaining === 0 ? "paid" : "partial",
                  }
                : null
            }
            eventType="milling_processing"
            onPrint={openSuccessPrint}
            millingContext={{
              stage: "milled",
              ticketNumber: millingSuccess.number,
              invoiceNumber: millingSuccess.invoiceNumber,
              date: millingSuccess.date,
              status: "تم الطحن",
              grainLines: millingSuccess.grains.map((g) => ({
                name: g.name,
                bags: g.bags,
                weightKg: g.kg,
              })),
              bagCount: millingSuccess.grains.reduce((s, g) => s + g.bags, 0),
              totalWeightKg: millingSuccess.grains.reduce((s, g) => s + g.kg, 0),
              items: millingSuccess.outputs.map((o) => ({
                name: o.name,
                bags: o.bags,
                weightKg: o.kg,
              })),
              serviceLines:
                millingSuccess.total > 0
                  ? [
                      {
                        name: feeCheckout.serviceItem?.name_ar || "أجور الطحن والتجهيز",
                        quantity: millingSuccess.feeQuantity || null,
                        unit: feeCheckout.unitLabel,
                        unitPrice: Number(feeCheckout.feePerUnit) || null,
                        total: millingSuccess.subtotal,
                      },
                    ]
                  : undefined,
              subtotal: millingSuccess.subtotal,
              discount: millingSuccess.discount,
              grandTotal: millingSuccess.total,
              paidAmount: millingSuccess.paid,
              remainingAmount: millingSuccess.remaining,
              paymentMethod: millingSuccess.paymentMethod,
            }}
          />
        )}

        {/* نافذة إضافة ناتج جديد من داخل الشاشة */}
        <QuickProductDialog
          open={quickOutputOpen}
          onOpenChange={setQuickOutputOpen}
          mode="custody"
          defaultClass="FINISHED_GOOD"
          classes={["FINISHED_GOOD", "BY_PRODUCT"]}
          onSaved={(productId) => {
            void qc.invalidateQueries({ queryKey: ["milling", "output-items"] });
            setOutputs((prev) =>
              prev.some((o) => o.itemId === productId)
                ? prev
                : [...prev, { itemId: productId, bags: "", kg: "" }],
            );
            requestOutputFocus(productId);
          }}
        />

        {/* نافذة إضافة مستودع جديد */}
        <WarehouseFormDialog
          open={quickWarehouseOpen}
          onClose={() => setQuickWarehouseOpen(false)}
          hint="سيتم اختيار المستودع الجديد تلقائياً لتشغيل الطحن."
          onSaved={(newWh) => {
            void qc.invalidateQueries({ queryKey: ["milling", "warehouses"] });
            setWarehouseId(newWh.id);
            setQuickWarehouseOpen(false);
            toast.success(`تمت إضافة واختيار المستودع: ${newWh.name_ar || newWh.name}`);
          }}
        />

        {/* نافذة إضافة عميل جديد */}
        <CustomerFormDialog
          open={newCustomerOpen}
          onClose={() => setNewCustomerOpen(false)}
          hint={
            lang === "ar"
              ? "سيتم اختيار العميل تلقائياً فور حفظه لتنفيذ الطحن."
              : "Customer will be selected automatically."
          }
          onSaved={(newCust) => {
            void qc.invalidateQueries({ queryKey: ["milling", "customers"] });
            setCustomerId(newCust.id);
            setGrains([]);
            setNewCustomerOpen(false);
            toast.success(
              lang === "ar"
                ? `تمت إضافة واختيار العميل: ${newCust.name}`
                : `Customer selected: ${newCust.name}`,
            );
            setTimeout(() => {
              grainSearchInputRef.current?.focus();
            }, 100);
          }}
        />

        {/* معاينة وطباعة سند تشغيل وطحن الحبوب بعد الاعتماد */}
        {successPrintDoc && (
          <LuxuryPrintPreviewModal
            open={Boolean(successPrintDoc)}
            onClose={() => setSuccessPrintDoc(null)}
            doc={successPrintDoc}
            documentType="mill_document"
            title="معاينة وطباعة سند تشغيل وطحن الحبوب"
          />
        )}

        {/* تأكيد عكس الطحنة من شاشة التعديل (عندما تحجب فاتورة الأجور التعديل) */}
        <Dialog
          open={reverseOpen}
          onOpenChange={(open) => {
            if (!reverseMutation.isPending) {
              setReverseOpen(open);
              if (!open) setReverseReason("");
            }
          }}
        >
          <DialogContent dir="rtl" className="sm:max-w-md">
            <DialogHeader className="text-start">
              <DialogTitle className="flex items-center gap-2">
                <Undo2 className="size-5 text-rose-500" />
                عكس الطحنة {editId}
              </DialogTitle>
              <DialogDescription>
                ستُعكس كل آثار العملية (إعادة الحبوب للأمانة وسحب النواتج وإعادة الوقود ومواد
                التعبئة وعكس القيود) وتُلغى فاتورة الأجور المرتبطة بها، ثم يمكنك إعادة تسجيلها
                بالكميات الصحيحة. لا يمكن التراجع عن العكس.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="سبب العكس (إلزامي) — مثال: تصحيح كمية الدقيق"
              rows={3}
            />
            <DialogFooter className="gap-2 sm:justify-start">
              <Button
                onClick={() => reverseMutation.mutate()}
                disabled={reverseReason.trim().length < 3 || reverseMutation.isPending}
                className="gap-2 bg-rose-600 text-white hover:bg-rose-700"
              >
                {reverseMutation.isPending ? (
                  <RefreshCw className="size-4 animate-spin" />
                ) : (
                  <Undo2 className="size-4" />
                )}
                تأكيد العكس
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setReverseOpen(false);
                  setReverseReason("");
                }}
                disabled={reverseMutation.isPending}
              >
                إلغاء
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </ModuleGuard>
  );
}

const HEADING_TONES = {
  amber: {
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    icon: "bg-amber-500/12 text-amber-600 ring-amber-500/20 dark:text-amber-400",
  },
  emerald: {
    chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    icon: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/20 dark:text-emerald-400",
  },
  violet: {
    chip: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    icon: "bg-violet-500/12 text-violet-600 ring-violet-500/20 dark:text-violet-400",
  },
  primary: {
    chip: "bg-primary/15 text-primary",
    icon: "bg-primary/12 text-primary ring-primary/20",
  },
} as const;

/** ترويسة قسم في منطقة العمل: رقم المرحلة، أيقونة ملونة، عنوان وتلميح قصير. */
function WorkspaceHeading({
  index,
  tone,
  icon,
  title,
  hint,
  trailing,
}: {
  index: number;
  tone: keyof typeof HEADING_TONES;
  icon: ReactNode;
  title: string;
  hint?: string;
  trailing?: ReactNode;
}) {
  const t = HEADING_TONES[tone];
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg ring-1", t.icon)}>
          {icon}
        </span>
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 text-[12.5px] font-bold text-foreground">
            <span
              className={cn(
                "grid size-4 place-items-center rounded-full font-mono text-[9.5px] font-black",
                t.chip,
              )}
            >
              {toSystemDigits(index)}
            </span>
            {title}
          </h4>
          {hint && <p className="truncate text-[10.5px] text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {trailing}
    </div>
  );
}

function QtyChip({ tone, kg, bags }: { tone: "amber" | "emerald"; kg: number; bags: number }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
        HEADING_TONES[tone].chip,
      )}
    >
      <span className="font-mono">{fmtNum(kg)}</span> كجم ·{" "}
      <span className="font-mono">{fmtNum(bags)}</span> كيس
    </span>
  );
}
