/**
 * /milling/delivery — واجهة تسليم منتجات وحبوب الطحن بتصميم نقاط البيع السريع (POS).
 *
 * بدون تمرير للصفحة (Zero-Scroll)، سلة تسليم موحدة في اليسار، شريط بحث ذكي للأصناف
 * المتاحة برصيد العميل، دعم كامل للكيبورد واختصارات سريعة، واحتساب آلي للمتبقي.
 */
import { withCurrencySymbol } from "@/lib/format";
import { useCompanyCurrency as useBaseCurrencyLabel } from "@/hooks/use-company-currency";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Truck,
  UserPlus,
  Plus,
  PackageCheck,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Phone,
  Pencil,
  History,
  ArrowRight,
  ReceiptText,
  StickyNote,
  Wheat,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { todayKey } from "@/lib/time/business-date";
import { toSystemDigits } from "@/lib/format-preferences";
import { supabase } from "@/integrations/supabase/client";
import {
  custodyDelivery,
  executeUpdateMillingDelivery,
  fetchCustodyBalances,
  fetchOutputItems,
  getMillingDeliveryEditContext,
  buildCustodyDeliveryDoc,
  capacityKgOf,
  type CustodyBalance,
} from "@/lib/milling";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { getUnifiedPrintSettings, printUnifiedDocument, type PrintRequest } from "@/lib/printing";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { InvoiceEditConfirmDialog } from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import type { UnifiedDocumentData } from "@/lib/templates/types";
import { fmtNum } from "@/components/milling/milling-ui";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { PartyAvatar, PartyPicker, partyToneClasses } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { CustodyDeliveryFinder } from "@/components/milling/custody-delivery-finder";
import {
  CustodyDeliveryLinesGrid,
  type CustodyDeliveryGridLine,
} from "@/components/milling/custody-delivery-lines-grid";
import { CustodyBadge, CustodyGrainAvatar } from "@/components/milling/custody-grain-visual";
import {
  fmtGrainQty,
  fmtGrainWeight,
  isRawGrainClass,
} from "@/components/milling/custody-grain-format";
import { useMillingRealtime } from "@/domains/milling/realtime/milling-realtime";
import { fetchMillingCustomers, MILLING_CUSTOMERS_QUERY_KEY } from "@/lib/milling/customers";
import { clearMillingHandoff, readMillingHandoff } from "@/lib/milling/handoff";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { useI18n } from "@/lib/i18n";
import { useNegativeCustodySetting } from "@/hooks/use-negative-custody-setting";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/milling/delivery")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    editId?: string;
    customerId?: string;
    warehouseId?: string;
    itemId?: string;
    handoff?: string;
  } => ({
    editId: typeof search.editId === "string" ? search.editId : undefined,
    handoff: typeof search.handoff === "string" && search.handoff ? search.handoff : undefined,
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
    warehouseId: typeof search.warehouseId === "string" ? search.warehouseId : undefined,
    itemId: typeof search.itemId === "string" ? search.itemId : undefined,
  }),
  head: () => ({ meta: [{ title: "تسليم الحبوب والنواتج — فورتكس ERP" }] }),
  component: MillingDeliveryPage,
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

function MillingDeliveryPage() {
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const canEditMilling = hasRole("accountant");
  const {
    editId,
    customerId: initialCustomerId,
    warehouseId: initialWarehouseId,
    itemId: initialItemId,
    handoff: handoffId,
  } = useSearch({ from: "/_app/milling/delivery" });
  const isEditMode = Boolean(editId);

  const { lang } = useI18n();
  const { currencySymbol: companySymbol, currencyCode: companyCurrencyCode } =
    useBaseCurrencyLabel();
  const currencySymbol = lang === "ar" ? companySymbol : companyCurrencyCode;
  const negativeCustody = useNegativeCustodySetting();
  const allowNegativeCustodyDelivery = negativeCustody.data === true;

  // يختار المستخدم صراحةً إظهار الحبوب الخام عند تفعيل التسليم بالسالب؛
  // تبقى النواتج هي العرض الافتراضي حتى لا تختلط أصناف التسليم المعتادة.
  const [showRawNegativeDelivery, setShowRawNegativeDelivery] = useState(false);

  const [customerId, setCustomerId] = useState(isEditMode ? "" : initialCustomerId || "");
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState(isEditMode ? "" : initialWarehouseId || "");
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [documentDate, setDocumentDate] = useState(todayKey);
  const [hydratedPrefillKey, setHydratedPrefillKey] = useState("");
  const [hydratedPartyKey, setHydratedPartyKey] = useState("");

  // أسطر التسليم (قيم نصية لتفادي مشكلة الصفر وتسهيل الإدخال المباشر)
  const [lines, setLines] = useState<Array<{ itemId: string; bags: string; kg: string }>>([]);
  const [quickItemOpen, setQuickItemOpen] = useState(false);
  const [notes, setNotes] = useState("");

  // حالة تعديل السند وسجل المراجعات
  const [editReason, setEditReason] = useState("");
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [revisionsDrawerOpen, setRevisionsDrawerOpen] = useState(false);
  const [hydratedEditId, setHydratedEditId] = useState<string | null>(null);

  // مراجع عناصر الإدخال وطلب التركيز على بند (عمود البنود الموحّد)
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const [focusLine, setFocusLine] = useState<{ key: string | null; request: number }>({
    key: null,
    request: 0,
  });
  const requestLineFocus = (itemId: string) =>
    setFocusLine((prev) => ({ key: itemId, request: prev.request + 1 }));

  // حالة معاينة وطباعة الفاتورة الفاخرة
  const [deliveryPrintDoc, setDeliveryPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [deliverySuccess, setDeliverySuccess] = useState<{
    number: string;
    date: string;
    customer: CustomerOption | undefined;
    items: Array<{
      name: string;
      itemClass?: string;
      bags: number;
      weightKg: number;
    }>;
    fullRemainingBalances?: Array<{
      name: string;
      remainingBags: number;
      remainingWeightKg: number;
      itemClass?: string;
    }>;
  } | null>(null);

  // تحديث فوري: أي سند استلام/طحن/تسليم من جهاز آخر يُحدّث أرصدة العميل هنا.
  useMillingRealtime();

  // جلب العملاء
  const customers = useQuery({
    // العميل النقدي مستبعد من المطحنة — الأمانات تُسجَّل دائماً باسم عميل محدد.
    queryKey: MILLING_CUSTOMERS_QUERY_KEY,
    queryFn: async () => (await fetchMillingCustomers()) as CustomerOption[],
  });

  // جلب المخازن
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

  // تعيين المستودع الافتراضي (عند الإنشاء فقط)
  useEffect(() => {
    if (warehouseId || isEditMode) return;
    const list = warehouses.data ?? [];
    const preferred = list.find((w) => w.is_default) ?? list[0];
    if (preferred) setWarehouseId(preferred.id);
  }, [warehouses.data, warehouseId, isEditMode]);

  // جلب سياق تعديل سند التسليم
  const editContextQuery = useQuery({
    queryKey: ["milling", "delivery-edit-context", editId],
    queryFn: () => getMillingDeliveryEditContext(editId!),
    enabled: Boolean(editId && canEditMilling),
  });

  useEffect(() => {
    if (!editId) {
      setHydratedEditId(null);
      setEditReason("");
      setEditConfirmOpen(false);
    }
  }, [editId]);

  useEffect(() => {
    const ctx = editContextQuery.data;
    if (!editId || !ctx || hydratedEditId === editId) return;
    const v = ctx.voucher;
    setCustomerId(v.customer_id || "");
    setWarehouseId(v.warehouse_id || "");
    setDocumentDate((v.created_at || todayKey()).slice(0, 10));
    setNotes(v.notes || "");
    setLines(
      (ctx.lines ?? []).map((l) => ({
        itemId: l.item_id,
        bags: Number(l.bags || 0) > 0 ? String(Number(l.bags)) : "",
        kg: Number(l.kg || 0) > 0 ? String(Number(l.kg)) : "",
      })),
    );
    setHydratedEditId(editId);
  }, [editId, editContextQuery.data, hydratedEditId]);

  const editBlockers = editContextQuery.data?.blockers ?? [];
  const isEditBlocked = isEditMode && editBlockers.length > 0;
  const isCustomerLocked = Boolean(
    isEditMode && editContextQuery.data?.voucher?.milling_document_id,
  );
  const isEditLoadingOrWaiting =
    isEditMode &&
    (editContextQuery.isLoading || (editContextQuery.isSuccess && hydratedEditId !== editId));

  // أرصدة منتجات العميل المتاحة
  const balances = useQuery({
    queryKey: ["milling", "balances", customerId, warehouseId],
    queryFn: () => fetchCustodyBalances(customerId || undefined, warehouseId || undefined),
    enabled: Boolean(customerId && warehouseId),
    // رصيد العميل يُجلب دائماً طازجاً حتى تظهر نواتج الطحن الأخير فوراً.
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: () => undefined,
  });

  // نواتج الطحن المؤهلة للأمانات (نشطة + is_custody_item) — تظهر للتسليم حتى بلا حركة سابقة.
  const outputItems = useQuery({
    queryKey: ["milling", "output-items"],
    queryFn: fetchOutputItems,
    enabled: Boolean(customerId && warehouseId),
  });
  const eligibleOutputIds = useMemo(
    () => (outputItems.isSuccess ? new Set(outputItems.data.map((p) => p.id)) : null),
    [outputItems.isSuccess, outputItems.data],
  );

  // الأرصدة الفعلية مع استرداد كميات السند قيد التعديل للعميل/المستودع الأصلي
  const effectiveBalances = useMemo(() => {
    const base = (balances.data ?? []).map((b) => ({ ...b }));
    const ctx = editContextQuery.data;
    if (
      !isEditMode ||
      !ctx ||
      customerId !== ctx.voucher.customer_id ||
      warehouseId !== ctx.voucher.warehouse_id
    ) {
      return base;
    }

    const byItem = new Map<string, CustodyBalance>();
    for (const row of base) {
      byItem.set(row.item_id, { ...row });
    }
    for (const line of ctx.lines ?? []) {
      const existing = byItem.get(line.item_id);
      if (existing) {
        existing.bags_balance = Number(existing.bags_balance || 0) + Number(line.bags || 0);
        existing.kg_balance = Number(existing.kg_balance || 0) + Number(line.kg || 0);
      } else {
        byItem.set(line.item_id, {
          customer_id: customerId,
          warehouse_id: warehouseId,
          item_id: line.item_id,
          sku: line.item_sku || "",
          name_ar: line.item_name || "صنف حبوب/ناتج",
          item_class: line.item_class || "FINISHED_GOOD",
          bags_balance: Number(line.bags || 0),
          kg_balance: Number(line.kg || 0),
        });
      }
    }
    return Array.from(byItem.values());
  }, [balances.data, isEditMode, editContextQuery.data, customerId, warehouseId]);

  // دمج نواتج الطحن المؤهلة التي لا رصيد لها بعد: تمثيل برصيد صفر دون تكرار ما له حركات.
  const balancesWithOutputs = useMemo(() => {
    if (!customerId || !warehouseId || !balances.isSuccess || !outputItems.data) {
      return effectiveBalances;
    }
    const present = new Set(effectiveBalances.map((b) => b.item_id));
    const zeroRows = outputItems.data
      .filter((p) => !present.has(p.id))
      .map(
        (p) =>
          ({
            customer_id: customerId,
            warehouse_id: warehouseId,
            item_id: p.id,
            sku: p.sku || "",
            name_ar: p.name_ar || p.name || "صنف ناتج",
            item_class: p.item_class,
            bags_balance: 0,
            kg_balance: 0,
            // سعة العبوة لاحتساب الوزن تلقائياً من الأكياس عند غياب رصيد سابق.
            package_weight_kg: p.package_weight_kg ?? null,
          }) as CustodyBalance,
      );
    return zeroRows.length > 0 ? [...effectiveBalances, ...zeroRows] : effectiveBalances;
  }, [effectiveBalances, outputItems.data, balances.isSuccess, customerId, warehouseId]);

  // النواتج والحبوب المتاحة للتسليم: الحبوب الخام بالسالب لا تظهر إلا بعد
  // اختيار ظرفها، بينما النواتج المؤهلة تظهر حتى برصيد صفر عند تفعيل السياسة.
  const available = useMemo(() => {
    const editItemIds = new Set(
      isEditMode ? (editContextQuery.data?.lines ?? []).map((l) => l.item_id) : [],
    );
    return balancesWithOutputs.filter((b) => {
      const positive = Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0;
      if (isRawGrainClass(b.item_class)) {
        return positive || (allowNegativeCustodyDelivery && showRawNegativeDelivery);
      }
      if (eligibleOutputIds) return eligibleOutputIds.has(b.item_id) || editItemIds.has(b.item_id);
      // قبل تحميل قائمة النواتج المؤهلة: نفس السلوك السابق للنواتج.
      return positive || allowNegativeCustodyDelivery;
    });
  }, [
    balancesWithOutputs,
    eligibleOutputIds,
    isEditMode,
    editContextQuery.data,
    allowNegativeCustodyDelivery,
    showRawNegativeDelivery,
  ]);

  // السالب مسموح للصنف الذي اختاره المستخدم عند تفعيل سياسة التسليم بالسالب.
  const allowsNegativeFor = useCallback(
    (itemClass?: string | null): boolean =>
      allowNegativeCustodyDelivery && (!isRawGrainClass(itemClass) || showRawNegativeDelivery),
    [allowNegativeCustodyDelivery, showRawNegativeDelivery],
  );

  // تعبئة تلقائية للعميل والمستودع والصنف عند التحويل من شاشة الأرصدة أو الكشوفات
  useEffect(() => {
    if (isEditMode) return;
    const key = `${initialCustomerId || ""}|${initialWarehouseId || ""}|${initialItemId || ""}`;
    if (!initialCustomerId && !initialWarehouseId && !initialItemId) return;
    // قيم الرابط تُطبَّق مرة واحدة لكل رابط ولا تُعيد فرض العميل بعد تغييره يدوياً.
    if (hydratedPartyKey !== key) {
      if (initialCustomerId) setCustomerId(initialCustomerId);
      if (initialWarehouseId) setWarehouseId(initialWarehouseId);
      setHydratedPartyKey(key);
    }
    if (initialItemId && available.length > 0 && hydratedPrefillKey !== key) {
      const matched = available.find((b) => b.item_id === initialItemId);
      if (matched) {
        setLines((prev) =>
          prev.some((l) => l.itemId === initialItemId)
            ? prev
            : [...prev, { itemId: initialItemId, bags: "", kg: "" }],
        );
        setHydratedPrefillKey(key);
        requestLineFocus(initialItemId);
      }
    }
  }, [
    isEditMode,
    initialCustomerId,
    initialWarehouseId,
    initialItemId,
    customerId,
    warehouseId,
    available,
    hydratedPrefillKey,
    hydratedPartyKey,
  ]);

  // ── تجهيز التسليم القادم من إشعار الطحن ──
  // تُضاف النواتج المطحونة بكمياتها (بحد أقصى الرصيد المتاح) بعد تحميل أرصدة العميل.
  const [appliedHandoffId, setAppliedHandoffId] = useState("");
  useEffect(() => {
    if (isEditMode || !handoffId || appliedHandoffId === handoffId) return;
    const handoff = readMillingHandoff(handoffId, "delivery");
    if (!handoff) {
      setAppliedHandoffId(handoffId);
      return;
    }
    if (customerId !== handoff.customerId || warehouseId !== handoff.warehouseId) return;
    if (!balances.isSuccess || balances.isFetching) return;
    const coveredNegative: string[] = [];
    const prepared = handoff.lines
      .map((line) => {
        const bal = available.find((b) => b.item_id === line.itemId);
        if (!bal) return null;
        // رصيد العميل بعد الطحن صافٍ من أي نواتج سُلّمت له بالسالب قبل الطحن،
        // فالمتاح للتسليم هو الرصيد الموجب فقط — حتى مع تفعيل التسليم بالسالب.
        // (كان التسليم يُجهَّز بكامل الكمية المطحونة فيُعيد الرصيد سالباً من جديد.)
        const cap = (value: number, balance: number) => Math.min(value, Math.max(0, balance || 0));
        if (
          Number(bal.kg_balance) + 0.0005 < line.kg ||
          (line.bags > 0 && Number(bal.bags_balance) + 0.0005 < line.bags)
        ) {
          coveredNegative.push(bal.name_ar || "ناتج");
        }
        const bags = cap(line.bags, Number(bal.bags_balance));
        const kg = cap(line.kg, Number(bal.kg_balance));
        if (bags <= 0 && kg <= 0) return null;
        return {
          itemId: line.itemId,
          bags: bags > 0 ? String(bags) : "",
          kg: kg > 0 ? String(Math.round(kg * 100) / 100) : "",
        };
      })
      .filter((l): l is { itemId: string; bags: string; kg: string } => l !== null);
    setAppliedHandoffId(handoffId);
    clearMillingHandoff(handoffId);
    if (coveredNegative.length > 0) {
      toast.info("خُصم ما سُلّم بالسالب سابقاً من نواتج هذه الطحنة", {
        description:
          prepared.length > 0
            ? `جُهّز المتبقي فقط للتسليم: ${coveredNegative.join("، ")}`
            : `نواتج الطحنة غطّت السالب المسلَّم ولا يتبقى للتسليم: ${coveredNegative.join("، ")}`,
      });
    }
    if (prepared.length > 0) {
      setLines(prepared);
      // الكمية المطحونة جاهزة للتسليم؛ يُحدَّد حقل الكمية الأول للمراجعة أو التعديل السريع.
      requestLineFocus(prepared[0].itemId);
    }
  }, [
    isEditMode,
    handoffId,
    appliedHandoffId,
    customerId,
    warehouseId,
    balances.isSuccess,
    balances.isFetching,
    available,
    allowsNegativeFor,
  ]);

  const effectiveCustomers = useMemo(() => {
    const base = customers.data ?? [];
    const v = editContextQuery.data?.voucher;
    if (!isEditMode || !v?.customer_id || base.some((c) => c.id === v.customer_id)) {
      return base;
    }
    return [
      ...base,
      {
        id: v.customer_id,
        name: v.customer_name || "عميل غير نشط",
        phone: null,
        balance: 0,
        is_system: false,
      },
    ];
  }, [customers.data, isEditMode, editContextQuery.data]);

  const effectiveWarehouses = useMemo(() => {
    const base = warehouses.data ?? [];
    const v = editContextQuery.data?.voucher;
    if (!isEditMode || !v?.warehouse_id || base.some((w) => w.id === v.warehouse_id)) {
      return base;
    }
    return [
      ...base,
      {
        id: v.warehouse_id,
        name: v.warehouse_name || "مستودع غير نشط",
        name_ar: v.warehouse_name || "مستودع غير نشط",
        is_default: false,
      },
    ];
  }, [warehouses.data, isEditMode, editContextQuery.data]);

  const selectedCustomer = useMemo(
    () => effectiveCustomers.find((c) => c.id === customerId),
    [effectiveCustomers, customerId],
  );
  const selectedWarehouse = useMemo(
    () => effectiveWarehouses.find((w) => w.id === warehouseId),
    [effectiveWarehouses, warehouseId],
  );
  const warehouseName = selectedWarehouse?.name_ar || selectedWarehouse?.name || "المستودع الرئيسي";

  function balanceFor(itemId: string): CustodyBalance | undefined {
    return available.find((b) => b.item_id === itemId);
  }

  // اختيار صنف من الباحث أو الشرائح السريعة: صنف موجود ← التركيز عليه، جديد ← سطر جديد
  function handlePickItem(item: CustodyBalance) {
    if (!lines.some((l) => l.itemId === item.item_id)) {
      setLines((prev) => [...prev, { itemId: item.item_id, bags: "", kg: "" }]);
    }
    requestLineFocus(item.item_id);
  }

  function handleRemoveLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function setLineBags(idx: number, v: string) {
    const b = Number(v) || 0;
    setLines((current) =>
      current.map((line, i) => {
        if (i !== idx) return line;
        const bal = balanceFor(line.itemId);
        const unitWeight =
          bal && Number(bal.bags_balance) > 0
            ? Number(bal.kg_balance) / Number(bal.bags_balance)
            : capacityKgOf(bal as any) || 0;
        const autoKg =
          b > 0 && unitWeight > 0
            ? String(Math.round(b * unitWeight * 100) / 100)
            : b === 0
              ? ""
              : line.kg;
        return { ...line, bags: v, kg: autoKg };
      }),
    );
  }

  function setLineKg(idx: number, v: string) {
    setLines((current) => current.map((line, i) => (i === idx ? { ...line, kg: v } : line)));
  }

  // تسليم كامل رصيد سطر محدد
  function handleDeliverAllForLine(idx: number) {
    const line = lines[idx];
    if (!line?.itemId) return;
    const b = balanceFor(line.itemId);
    if (!b) return;
    setLines((current) =>
      current.map((l, i) =>
        i === idx ? { ...l, bags: String(b.bags_balance), kg: String(b.kg_balance) } : l,
      ),
    );
  }

  // تسليم كل الأرصدة المتاحة للعميل بنقرة واحدة
  function handleDeliverAllAvailable() {
    const positiveBalances = available.filter(
      (b) => Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0,
    );
    if (positiveBalances.length === 0) {
      toast.info("لا توجد أرصدة موجبة متاحة للتسليم.");
      return;
    }
    const newLines = positiveBalances.map((b) => ({
      itemId: b.item_id,
      bags: String(b.bags_balance),
      kg: String(b.kg_balance),
    }));
    setLines(newLines);
    toast.success(`تم إدراج ${newLines.length} صنف بكامل الكميات المتاحة.`);
  }

  function handleResetCounter() {
    setLines([]);
    setNotes("");
  }

  // الأسطر الصالحة للتسليم
  const parsedLines = useMemo(
    () =>
      lines
        .map((l) => ({
          itemId: l.itemId,
          bags: Number(l.bags) || 0,
          kg: Number(l.kg) || 0,
        }))
        .filter((l) => l.itemId && (l.bags > 0 || l.kg > 0)),
    [lines],
  );

  // إجماليات التسليم الحالية
  const totalBags = useMemo(
    () => lines.reduce((sum, l) => sum + (Number(l.bags) || 0), 0),
    [lines],
  );
  const totalKg = useMemo(() => lines.reduce((sum, l) => sum + (Number(l.kg) || 0), 0), [lines]);
  const balanceSummary = useMemo(
    () =>
      available.reduce(
        (summary, balance) => {
          const deliveryLine = lines.find((line) => line.itemId === balance.item_id);
          const beforeBags = Number(balance.bags_balance) || 0;
          const beforeKg = Number(balance.kg_balance) || 0;
          summary.beforeBags += beforeBags;
          summary.beforeKg += beforeKg;
          const afterBags = beforeBags - (Number(deliveryLine?.bags) || 0);
          const afterKg = beforeKg - (Number(deliveryLine?.kg) || 0);
          // نعرض الرصيد الفعلي بعد التسليم، بما فيه الإشارة السالبة، حتى يعرف
          // المستخدم مقدار العجز الذي سيُغطّى من الحركة القادمة.
          summary.afterBags += afterBags;
          summary.afterKg += afterKg;
          // ما يُسلَّم بالسالب يبقى ديناً على أمانة العميل ويُسدّ تلقائياً من الطحنة القادمة.
          summary.negativeKg += Math.max(0, -afterKg);
          summary.negativeBags += Math.max(0, -afterBags);
          return summary;
        },
        { beforeBags: 0, beforeKg: 0, afterBags: 0, afterKg: 0, negativeBags: 0, negativeKg: 0 },
      ),
    [available, lines],
  );

  // التحقق من تجاوز الكمية المتاحة
  const hasOverdeliver = useMemo(() => {
    return lines.some((l) => {
      if (!l.itemId) return false;
      const bBags = Number(l.bags) || 0;
      const bKg = Number(l.kg) || 0;
      if (bBags <= 0 && bKg <= 0) return false;
      const b = balanceFor(l.itemId);
      if (!b) return true;
      if (allowsNegativeFor(b.item_class)) return false;
      return bBags > Number(b.bags_balance) + 0.0005 || bKg > Number(b.kg_balance) + 0.0005;
    });
  }, [lines, available, allowsNegativeFor]);

  // بنود عمود التسليم الموحّد: الاسم والنوع والرصيد المتاح وتجاوزه لكل صنف
  const gridLines = useMemo<CustodyDeliveryGridLine[]>(
    () =>
      lines.map((line, index) => {
        const b = available.find((row) => row.item_id === line.itemId);
        const ctxLine = isEditMode
          ? editContextQuery.data?.lines?.find((cl) => cl.item_id === line.itemId)
          : undefined;
        const bags = Number(line.bags) || 0;
        const kg = Number(line.kg) || 0;
        const balBags = Number(b?.bags_balance ?? 0);
        const balKg = Number(b?.kg_balance ?? 0);
        const lineAllowsNegative = Boolean(b) && allowsNegativeFor(b?.item_class);
        return {
          index,
          key: line.itemId,
          name: b?.name_ar || ctxLine?.item_name || "صنف ناتج",
          sku: b?.sku || ctxLine?.item_sku || null,
          itemClass: b?.item_class || ctxLine?.item_class || "FINISHED_GOOD",
          bags: line.bags,
          kg: line.kg,
          available: b ? { bags: balBags, kg: balKg } : null,
          overBags: !lineAllowsNegative && bags > 0 && (!b || bags > balBags + 0.0005),
          overKg: !lineAllowsNegative && kg > 0 && (!b || kg > balKg + 0.0005),
        };
      }),
    [lines, available, isEditMode, editContextQuery.data, allowsNegativeFor],
  );

  const addedItemIds = useMemo(() => new Set(lines.map((l) => l.itemId)), [lines]);

  // إجمالي أمانة العميل الموجبة في المستودع المختار (لبطاقة العميل)
  const custodyTotals = useMemo(() => {
    let bags = 0;
    let kg = 0;
    let items = 0;
    for (const b of available) {
      const bb = Number(b.bags_balance) || 0;
      const kk = Number(b.kg_balance) || 0;
      if (Math.abs(bb) <= 0.0005 && Math.abs(kk) <= 0.0005) continue;
      bags += bb;
      kg += kk;
      items += 1;
    }
    return { bags, kg, items };
  }, [available]);

  function focusDeliveryLines() {
    const first = gridLines[0];
    if (first) requestLineFocus(first.key);
  }

  // ما ينقص السند ليصبح جاهزاً للتسجيل — يظهر فوق زر التسجيل بدل زر معطّل صامت
  const deliveryMissing = useMemo(() => {
    if (isEditBlocked) return [];
    const missing: string[] = [];
    if (!customerId) missing.push("العميل");
    if (!warehouseId) missing.push("المستودع");
    if (parsedLines.length === 0) missing.push(lines.length === 0 ? "صنف للتسليم" : "الكمية");
    return missing;
  }, [isEditBlocked, customerId, warehouseId, parsedLines.length, lines.length]);

  const canSubmit = Boolean(
    customerId &&
    warehouseId &&
    !negativeCustody.isLoading &&
    !hasOverdeliver &&
    parsedLines.length > 0 &&
    (!isEditMode ||
      (canEditMilling &&
        hydratedEditId === editId &&
        !isEditBlocked &&
        !editContextQuery.isLoading &&
        !editContextQuery.isError)),
  );

  const editMutation = useMutation({
    mutationFn: () => {
      if (!editId) throw new Error("معرف السند مفقود.");
      return executeUpdateMillingDelivery(editId, {
        customerId,
        warehouseId,
        lines: parsedLines,
        notes: notes.trim() || undefined,
        documentDate,
        editReason: editReason.trim(),
        expectedRevision: Number(editContextQuery.data?.voucher?.revision_count ?? 1),
      });
    },
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر حفظ تعديل سند التسليم.");
        return;
      }
      setEditConfirmOpen(false);
      setEditReason("");
      toast.success(
        `تم حفظ تعديل سند التسليم ${res.data?.deliveryNumber ?? ""} (v${res.data?.revisionNumber ?? ""}) بنجاح.`,
      );
      void qc.invalidateQueries({ queryKey: ["milling"] });
      void qc.invalidateQueries({ queryKey: ["milling-records-list"] });
      void navigate({ to: "/milling/delivery-records" });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  // إرسال عملية التسليم
  const submit = useMutation({
    mutationFn: () => {
      return custodyDelivery({
        customerId,
        warehouseId,
        lines: parsedLines,
        notes: notes.trim() || undefined,
        documentDate,
      });
    },
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر تسجيل التسليم.");
        return;
      }

      const docNumber = (res.data as string) || `DEL-${Date.now().toString().slice(-6)}`;
      const savedBags = parsedLines.reduce((sum, l) => sum + l.bags, 0);
      const savedKg = parsedLines.reduce((sum, l) => sum + l.kg, 0);
      // بطاقة نجاح بنفس تصميم إشعارات النظام: رقم السند ثم ملخص التسليم.
      toast.success(`تم تسجيل سند التسليم ${docNumber}`, {
        id: `milling-delivery-saved:${docNumber}`,
        description: [
          selectedCustomer?.name || null,
          `${fmtGrainQty(parsedLines.length)} ${parsedLines.length === 1 ? "صنف" : "أصناف"}`,
          savedBags > 0 ? `${fmtGrainQty(savedBags)} كيس` : null,
          savedKg > 0 ? `${fmtGrainQty(savedKg)} كجم` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      });

      const refreshedBalances = await balances.refetch();
      if (refreshedBalances.error) {
        toast.warning("تم التسليم، لكن تعذر تحديث كشف رصيد العميل.");
      }

      const refreshedData = refreshedBalances.isSuccess ? (refreshedBalances.data ?? []) : [];
      const deliveryLinesPayload = parsedLines.map((l) => {
        const b = balanceFor(l.itemId);
        const delBags = Number(l.bags ?? 0);
        const delKg = Number(l.kg ?? 0);
        const refreshed = refreshedData.find((row) => row.item_id === l.itemId);
        const remainingBags = Number(
          refreshed?.bags_balance ?? Number(b?.bags_balance ?? 0) - delBags,
        );
        const remainingKg = Number(refreshed?.kg_balance ?? Number(b?.kg_balance ?? 0) - delKg);

        return {
          itemName: b?.name_ar || "صنف ناتج",
          itemClass: b?.item_class,
          previousBags: remainingBags + delBags,
          previousKg: remainingKg + delKg,
          deliveredBags: delBags,
          deliveredKg: delKg,
          remainingBags,
          remainingKg,
          unit: "",
        };
      });

      const itemsSnapshot = deliveryLinesPayload.map((l) => ({
        name: l.itemName,
        itemClass: l.itemClass,
        bags: l.deliveredBags,
        weightKg: l.deliveredKg,
      }));

      const fullCustodyRemaining = refreshedBalances.isSuccess
        ? (refreshedBalances.data ?? [])
            .map((balance) => ({
              name: balance.name_ar,
              remainingBags: Number(balance.bags_balance) || 0,
              remainingWeightKg: Number(balance.kg_balance) || 0,
              itemClass: balance.item_class,
            }))
            .filter(
              (balance) =>
                Math.abs(balance.remainingBags) > 0.000001 ||
                Math.abs(balance.remainingWeightKg) > 0.000001,
            )
        : undefined;

      setDeliverySuccess({
        number: docNumber,
        date: documentDate,
        customer: selectedCustomer,
        items: itemsSnapshot,
        fullRemainingBalances: fullCustodyRemaining,
      });

      const uDoc = buildCustodyDeliveryDoc({
        docNumber,
        customerName: selectedCustomer?.name || "العميل",
        customerPhone: selectedCustomer?.phone,
        warehouseName,
        lines: deliveryLinesPayload,
        notes: notes.trim() || undefined,
      });

      setDeliveryPrintDoc(uDoc);

      const printSettings = getUnifiedPrintSettings();
      const printOverride = printSettings.overrides.delivery_note;
      const printBehavior = printOverride?.behavior ?? printSettings.behavior;

      const printRequest: PrintRequest = {
        documentType: "delivery_note",
        rtl: true,
        templateId: printOverride?.templateId || "milling-thermal",
        paperId: printOverride?.paperId || "thermal-80",
        method: printOverride?.method || "thermal",
        doc: uDoc,
      };

      if (printBehavior === "direct" || (printBehavior === "default" && !printSettings.preview)) {
        void printUnifiedDocument(printRequest);
      } else if (printBehavior !== "off") {
        setIsPrintModalOpen(true);
      }

      // تفريغ النموذج
      setLines([]);
      setNotes("");

      void qc.invalidateQueries({ queryKey: ["milling"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  const handlePrimarySubmit = () => {
    if (!canSubmit) return;
    if (isEditMode) {
      setEditConfirmOpen(true);
    } else if (!submit.isPending) {
      submit.mutate();
    }
  };

  // اختصارات الكيبورد العامة (Ctrl+Enter للاعتماد و / للبحث)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handlePrimarySubmit();
        return;
      }
      if (
        e.key === "/" &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canSubmit, submit.isPending, editMutation.isPending, isEditMode]);

  const editBeforeSummary = useMemo(() => {
    const ctx = editContextQuery.data;
    const v = ctx?.voucher;
    const beforeBags = (ctx?.lines ?? []).reduce((s, l) => s + Number(l.bags || 0), 0);
    const beforeKg = (ctx?.lines ?? []).reduce((s, l) => s + Number(l.kg || 0), 0);
    return {
      partyName: v?.customer_name || "—",
      date: (v?.created_at || "").slice(0, 10),
      paymentLabel: "—",
      lineCount: ctx?.lines?.length ?? 0,
      bags: beforeBags,
      kg: beforeKg,
      subtotal: 0,
      discount: 0,
      total: 0,
      paid: 0,
      remaining: 0,
    };
  }, [editContextQuery.data]);

  const editAfterSummary = useMemo(
    () => ({
      partyName: selectedCustomer?.name || "—",
      date: documentDate,
      paymentLabel: "—",
      lineCount: parsedLines.length,
      bags: totalBags,
      kg: totalKg,
      subtotal: 0,
      discount: 0,
      total: 0,
      paid: 0,
      remaining: 0,
    }),
    [selectedCustomer, documentDate, parsedLines.length, totalBags, totalKg],
  );

  return (
    <ModuleGuard moduleId="milling_operations">
      <div
        ref={formScopeRef}
        data-form-nav-scope
        dir="rtl"
        className="flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain lg:overflow-hidden p-2 pb-app-safe sm:p-2.5 lg:pb-2.5 max-w-[1650px] w-full mx-auto"
      >
        {isEditMode && !canEditMilling ? (
          <div className="m-auto max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-3">
            <AlertCircle className="mx-auto size-8 text-rose-500" />
            <h3 className="text-base font-black text-foreground">صلاحية غير كافية للتعديل</h3>
            <p className="text-xs text-muted-foreground">
              تعديل سندات التسليم متاح فقط للمالك والمدير والمحاسب.
            </p>
            <Link
              to="/milling/delivery-records"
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
              تعذر تحميل بيانات سند التسليم للتعديل
            </h3>
            <p className="text-xs text-muted-foreground">
              {editContextQuery.error instanceof Error
                ? editContextQuery.error.message
                : "حدث خطأ أثناء جلب سياق سند التسليم من الخادم."}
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
                to="/milling/delivery-records"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-4 py-2 text-xs font-bold text-foreground"
              >
                <ArrowRight className="size-3.5" />
                <span>العودة لسجلات المطحنة</span>
              </Link>
            </div>
          </div>
        ) : isEditLoadingOrWaiting ? (
          <div className="m-auto max-w-md rounded-2xl border border-border/80 bg-card p-8 text-center space-y-3 shadow-xs">
            <RefreshCw className="mx-auto size-8 animate-spin text-emerald-600" />
            <h3 className="text-sm font-black text-foreground">
              جارٍ تحميل بيانات سند التسليم وأرصدة العميل...
            </h3>
            <p className="text-xs text-muted-foreground">
              يتم استرجاع بيانات العميل والمستودع والأصناف وسجل المراجعات.
            </p>
          </div>
        ) : (
          <>
            {/* شريط وضع تعديل سند التسليم */}
            {isEditMode && (
              <div className="mb-2 shrink-0 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Pencil className="size-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-black text-foreground">تعديل سند التسليم:</span>
                  <span className="font-mono font-bold text-primary bg-background/80 border border-primary/25 px-2 py-0.5 rounded-lg">
                    {editContextQuery.data?.voucher?.document_number || editId}
                  </span>
                  <span className="font-mono font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-lg">
                    v{toSystemDigits(editContextQuery.data?.voucher?.revision_count ?? 1)}
                  </span>
                  {editContextQuery.data?.voucher?.last_edit_reason && (
                    <span className="text-[11px] text-amber-700 dark:text-amber-300">
                      آخر تعديل: {editContextQuery.data.voucher.last_edit_reason}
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
                    to="/milling/delivery-records"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                  >
                    <span>إلغاء</span>
                  </Link>
                </div>
                {isCustomerLocked && (
                  <div className="w-full text-[11px] text-muted-foreground">
                    العميل مقفل لارتباط هذا التسليم بمستند خدمة مطحنة معتمد؛ يمكنك تعديل المخزن أو
                    التاريخ أو الكميات والملاحظات.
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

            {/* ─── الكاونتر الرئيسي: بنود التسليم (يمين) + ملخص السند الثابت (يسار) ─── */}
            <div className="grid grid-cols-1 gap-2.5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_330px] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_350px]">
              {/* الجانب الأيمن: العميل والمستودع + الباحث + بنود التسليم */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة بطاقة التسليم — هوية «خروج الأمانة إلى صاحبها» */}
                <div className="relative flex shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-emerald-500/20 bg-gradient-to-l from-emerald-500/[0.07] via-emerald-400/[0.03] to-transparent px-4 py-2.5">
                  <Truck
                    aria-hidden
                    className="pointer-events-none absolute -bottom-3 end-24 size-16 -rotate-6 text-emerald-500/[0.07]"
                  />
                  <Wheat
                    aria-hidden
                    className="pointer-events-none absolute -top-3 end-44 size-10 rotate-12 text-amber-500/[0.08]"
                  />
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden
                      className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-300/30 via-emerald-400/15 to-teal-500/5 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-300"
                    >
                      <Truck className="size-[18px]" strokeWidth={2.1} />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-foreground">
                        تسليم حبوب ونواتج العميل
                      </h3>
                      <p className="truncate text-[11px] text-muted-foreground">
                        إعادة أمانة العميل إليه من رصيده المحفوظ لدينا
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {custodyTotals.items > 0 && !isEditBlocked && (
                      <button
                        type="button"
                        onClick={handleDeliverAllAvailable}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/15 active:scale-95 dark:text-emerald-300"
                        title="تسليم كامل الرصيد المتاح لكل الأصناف"
                        aria-label="تسليم كامل الرصيد المتاح"
                      >
                        <PackageCheck className="size-3.5" />
                        <span className="hidden sm:inline">كامل الرصيد</span>
                      </button>
                    )}
                    {!isEditBlocked && (
                      <button
                        type="button"
                        onClick={() => setQuickItemOpen(true)}
                        className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95"
                        title="إضافة صنف جديد"
                        aria-label="إضافة صنف جديد"
                      >
                        <Plus className="size-3.5" />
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

                {/* العميل المستلم ومستودع الصرف */}
                <div className="shrink-0 space-y-2 border-b border-border/60 bg-surface/50 p-3 pb-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                        العميل المستلم *
                      </label>
                      <div
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5",
                          isCustomerLocked && "pointer-events-none opacity-65",
                        )}
                      >
                        <PartyPicker
                          options={effectiveCustomers}
                          value={customerId}
                          onChange={(nextId) => {
                            setCustomerId(nextId);
                            setLines([]);
                          }}
                          autoFocus={!isCustomerLocked}
                          onSelectForward={() => {
                            searchInputRef.current?.focus();
                            searchInputRef.current?.select();
                          }}
                          lang={lang}
                          label={lang === "ar" ? "العميل" : "Customer"}
                          emptyLabel={lang === "ar" ? "اختر العميل المستلم…" : "Select customer…"}
                          kind="customer"
                          className="h-10 min-w-0 flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                        />
                        <button
                          type="button"
                          disabled={isCustomerLocked}
                          onClick={() => setNewCustomerOpen(true)}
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
                        مستودع الصرف *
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
                          disabled={isEditBlocked}
                          dataFormNav={false}
                          onAddNew={() => setQuickWarehouseOpen(true)}
                          className="h-10 min-w-0 flex-1 rounded-2xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
                        />
                        <button
                          type="button"
                          tabIndex={-1}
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

                {/* باحث أرصدة العميل الموحّد (نفس محرك الفاتورة والاستلام بهوية التسليم) */}
                <div className="relative z-20 shrink-0 border-b border-border/60 bg-muted/20 p-3">
                  {allowNegativeCustodyDelivery && (
                    <label className="mb-2 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                      <input
                        type="checkbox"
                        checked={showRawNegativeDelivery}
                        onChange={(event) => setShowRawNegativeDelivery(event.target.checked)}
                        disabled={isEditBlocked}
                        className="mt-0.5 size-3.5 accent-amber-600"
                      />
                      <span>
                        <strong className="font-bold">إظهار خيار تسليم الحبوب الخام بالسالب</strong>
                        <span className="block opacity-80">
                          عند تفعيله تظهر الحبوب الخام ذات الرصيد الصفري أو السالب ويمكن تسجيل
                          العجز.
                        </span>
                      </span>
                    </label>
                  )}
                  <CustodyDeliveryFinder
                    balances={available}
                    addedIds={addedItemIds}
                    hasCustomer={Boolean(customerId && warehouseId)}
                    loading={balances.isLoading}
                    disabled={isEditBlocked}
                    inputRef={searchInputRef}
                    onPick={handlePickItem}
                    onTabForward={focusDeliveryLines}
                    onCreateNew={() => setQuickItemOpen(true)}
                  />
                </div>

                {/* بنود التسليم — عمود البنود الموحّد */}
                <div className="p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  <CustodyDeliveryLinesGrid
                    lines={gridLines}
                    locked={isEditBlocked}
                    lockedReason="التعديل مقفل لهذا السند"
                    focusLineKey={focusLine.key}
                    focusLineRequest={focusLine.request}
                    onBagsChange={setLineBags}
                    onKgChange={setLineKg}
                    onDeliverAll={handleDeliverAllForLine}
                    onRemove={handleRemoveLine}
                    onRequestAdd={() => {
                      searchInputRef.current?.focus();
                      searchInputRef.current?.select();
                    }}
                    onExitForward={() => submitButtonRef.current?.focus()}
                    emptyTitle={
                      !customerId
                        ? "اختر العميل المستلم أولاً"
                        : available.length === 0 && !balances.isLoading
                          ? "لا توجد أرصدة لهذا العميل في المستودع"
                          : undefined
                    }
                    emptyHint={
                      !customerId
                        ? "حدد العميل والمستودع لعرض حبوبه ونواتج طحنه المتاحة للتسليم."
                        : available.length === 0 && !balances.isLoading
                          ? "استلم حبوب العميل أو اطحنها أولاً، أو اختر مستودعاً آخر."
                          : undefined
                    }
                    emptyExtra={
                      !isEditBlocked && available.length > 0 ? (
                        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                          {available.slice(0, 8).map((b) => {
                            const raw = isRawGrainClass(b.item_class);
                            return (
                              <button
                                key={b.item_id}
                                type="button"
                                onClick={() => handlePickItem(b)}
                                className={cn(
                                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition active:scale-95",
                                  raw
                                    ? "border-amber-500/25 hover:border-amber-500/50 hover:bg-amber-500/[0.06]"
                                    : "border-emerald-500/25 hover:border-emerald-500/50 hover:bg-emerald-500/[0.06]",
                                )}
                              >
                                {raw ? (
                                  <Wheat className="size-3 text-amber-600 dark:text-amber-400" />
                                ) : (
                                  <PackageCheck className="size-3 text-emerald-600 dark:text-emerald-400" />
                                )}
                                <span>{b.name_ar}</span>
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {fmtGrainQty(Number(b.kg_balance))} كجم
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null
                    }
                  />
                </div>
              </div>

              {/* ─── الجانب الأيسر: ملخص سند التسليم الثابت ─── */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <ReceiptText className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="truncate text-sm font-bold text-foreground">ملخص سند التسليم</h3>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold",
                      isEditMode
                        ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                        : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                    )}
                  >
                    {isEditMode
                      ? `تعديل ${editContextQuery.data?.voucher?.document_number ?? "السند"}`
                      : "سند جديد"}
                  </span>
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

                <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  <DeliveryReceiptSummary
                    customer={selectedCustomer}
                    currencySymbol={currencySymbol}
                    custodyTotals={customerId && warehouseId ? custodyTotals : null}
                    balanceSummary={balanceSummary}
                    lines={gridLines}
                    totalBags={totalBags}
                    totalKg={totalKg}
                    validLineCount={parsedLines.length}
                    notes={notes}
                    onNotesChange={setNotes}
                    notesDisabled={isEditBlocked}
                  />

                  {allowNegativeCustodyDelivery && (
                    <div className="flex items-start gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        التسليم بالسالب مفعّل: ما يتجاوز الرصيد يُسجَّل عجزاً على حساب أمانة العميل،
                        والحبوب الخام لا تدخل في القائمة إلا عند تفعيل خيارها أعلاه.
                      </span>
                    </div>
                  )}
                </div>

                {/* تذييل ثابت: جاهزية السند + زر التسجيل (يلتصق بأسفل الشاشة على الجوال) */}
                <div className="sticky bottom-0 z-10 shrink-0 space-y-2 border-t border-border/70 bg-card/95 p-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 lg:static">
                  {(deliveryMissing.length > 0 || hasOverdeliver) &&
                    !submit.isPending &&
                    !editMutation.isPending && (
                      <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        {deliveryMissing.length > 0 && (
                          <span className="font-semibold">لإكمال السند:</span>
                        )}
                        {deliveryMissing.map((item) => (
                          <span
                            key={item}
                            className="inline-flex items-center gap-1 rounded-full border border-dashed border-border bg-surface-2/60 px-2 py-0.5 font-semibold text-foreground/75"
                          >
                            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
                            {item}
                          </span>
                        ))}
                        {hasOverdeliver && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
                            <AlertCircle className="size-3" aria-hidden />
                            كمية تتجاوز رصيد العميل
                          </span>
                        )}
                      </div>
                    )}
                  <button
                    ref={submitButtonRef}
                    id="delivery-submit"
                    type="button"
                    data-form-nav
                    disabled={!canSubmit || submit.isPending || editMutation.isPending}
                    onClick={handlePrimarySubmit}
                    className={cn(
                      "group relative flex h-12 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-3 text-start shadow-sm transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none focus-visible:outline-none focus-visible:ring-4",
                      isEditMode
                        ? "bg-amber-600 text-white hover:bg-amber-700 focus-visible:ring-amber-400/40"
                        : "bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-400/40",
                    )}
                  >
                    <Truck
                      aria-hidden
                      className="pointer-events-none absolute -bottom-3 -start-2 size-14 -rotate-6 opacity-[0.12]"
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
                            ? "جارٍ حفظ التعديل وتحديث الأرصدة…"
                            : "جارٍ تسجيل سند التسليم…"
                          : isEditMode
                            ? "مراجعة واعتماد تعديل السند"
                            : "تسجيل سند التسليم"}
                      </span>
                      <span className="block truncate text-[10.5px] font-medium leading-4 opacity-80">
                        {parsedLines.length > 0
                          ? `${fmtGrainQty(parsedLines.length)} ${parsedLines.length === 1 ? "صنف" : "أصناف"} · ${fmtGrainQty(totalBags)} كيس · ${fmtGrainQty(totalKg)} كجم`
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

        {/* النوافذ المنبثقة والإشعارات والطباعة */}
        {deliverySuccess && (
          <OperationSuccessModal
            open={Boolean(deliverySuccess)}
            onClose={() => setDeliverySuccess(null)}
            title="تم تسجيل التسليم بنجاح"
            subtitle="يمكنك إرسال تفاصيل السند للعميل عبر واتساب أو الرسائل النصية."
            referenceNumber={deliverySuccess.number}
            customer={
              deliverySuccess.customer
                ? {
                    id: deliverySuccess.customer.id,
                    name: deliverySuccess.customer.name,
                    phone: deliverySuccess.customer.phone,
                    balance:
                      deliverySuccess.customer.balance == null
                        ? null
                        : Number(deliverySuccess.customer.balance),
                  }
                : null
            }
            eventType="milling_document_share"
            millingContext={{
              stage: "delivery",
              ticketNumber: deliverySuccess.number,
              date: deliverySuccess.date,
              status: "مسلّم",
              items: deliverySuccess.items,
              fullRemainingBalances: deliverySuccess.fullRemainingBalances,
              includeCustodyStatement: true,
            }}
          />
        )}

        {/* نافذة المعاينة والطباعة الفاخرة المعتمدة لسند التسليم الموحد */}
        {deliveryPrintDoc && (
          <LuxuryPrintPreviewModal
            open={isPrintModalOpen}
            onClose={() => {
              setIsPrintModalOpen(false);
              setDeliveryPrintDoc(null);
            }}
            doc={deliveryPrintDoc}
            documentType="delivery_note"
            title="معاينة وطباعة سند تسليم الحبوب والنواتج"
            customerName={selectedCustomer?.name || undefined}
            customerPhone={selectedCustomer?.phone || undefined}
          />
        )}

        {/* إضافة صنف جديد */}
        <QuickProductDialog
          open={quickItemOpen}
          onOpenChange={setQuickItemOpen}
          mode="custody"
          defaultClass="FINISHED_GOOD"
          classes={["FINISHED_GOOD", "BY_PRODUCT", "RAW_MATERIAL"]}
          onSaved={(productId) => {
            void qc.invalidateQueries({ queryKey: ["milling", "output-items"] });
            handlePickItem({
              item_id: productId,
              name_ar: "صنف جديد",
              bags_balance: 0,
              kg_balance: 0,
              item_class: "FINISHED_GOOD",
            } as any);
          }}
        />

        {/* نافذة إضافة مستودع جديد */}
        <WarehouseFormDialog
          open={quickWarehouseOpen}
          onClose={() => setQuickWarehouseOpen(false)}
          hint="سيتم اختيار المستودع الجديد تلقائياً لتسليم الحبوب فوراً."
          onSaved={(newWh) => {
            void qc.invalidateQueries({ queryKey: ["milling", "warehouses"] });
            setWarehouseId(newWh.id);
            setQuickWarehouseOpen(false);
            toast.success(`تمت إضافة واختيار المستودع: ${newWh.name_ar || newWh.name}`);
          }}
        />

        {/* نافذة إضافة عميل جديد سريعاً */}
        <CustomerFormDialog
          open={newCustomerOpen}
          onClose={() => setNewCustomerOpen(false)}
          hint={
            lang === "ar"
              ? "سيتم اختيار العميل تلقائياً فور حفظه لتسليم حبوبه فوراً."
              : "Customer will be selected automatically."
          }
          onSaved={(newCust) => {
            void qc.invalidateQueries({ queryKey: ["milling", "customers"] });
            setCustomerId(newCust.id);
            setLines([]);
            setNewCustomerOpen(false);
            toast.success(
              lang === "ar"
                ? `تمت إضافة واختيار العميل: ${newCust.name}`
                : `Customer selected: ${newCust.name}`,
            );
          }}
        />

        {isEditMode && editContextQuery.data && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContextQuery.data.voucher.document_number}
            currentRevision={Number(editContextQuery.data.voucher.revision_count ?? 1)}
            type="milling_delivery"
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
            type="milling_delivery"
            invoiceId={editId}
            invoiceNumber={editContextQuery.data?.voucher?.document_number || editId}
          />
        )}
      </div>
    </ModuleGuard>
  );
}

/**
 * ملخص سند التسليم: ① العميل المستلم ② الأصناف المسلّمة ③ إجمالي التسليم
 * مع الرصيد قبل وبعد ④ ملاحظة السند — بنفس ترتيب ملخص سند الاستلام وهويته.
 */
function DeliveryReceiptSummary({
  customer,
  currencySymbol,
  custodyTotals,
  balanceSummary,
  lines,
  totalBags,
  totalKg,
  validLineCount,
  notes,
  onNotesChange,
  notesDisabled,
}: {
  customer: CustomerOption | null | undefined;
  currencySymbol: string;
  custodyTotals: { bags: number; kg: number; items: number } | null;
  balanceSummary: {
    beforeBags: number;
    beforeKg: number;
    afterBags: number;
    afterKg: number;
    negativeBags: number;
    negativeKg: number;
  };
  lines: CustodyDeliveryGridLine[];
  totalBags: number;
  totalKg: number;
  validLineCount: number;
  notes: string;
  onNotesChange: (value: string) => void;
  notesDisabled?: boolean;
}) {
  const weight = fmtGrainWeight(totalKg);
  const balance = Number(customer?.balance ?? 0);
  const tone = customer ? partyToneClasses(customer.name) : null;

  return (
    <div className="space-y-3">
      {/* ① العميل المستلم */}
      <section aria-label="العميل المستلم">
        <SummaryHeading index={1} title="العميل المستلم" />
        {customer && tone ? (
          <div className={cn("rounded-xl border p-2.5", tone.surface)}>
            <div className="flex items-center gap-2.5">
              <PartyAvatar name={customer.name} className="size-9 text-sm" />
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-[13.5px] font-bold", tone.text)}>{customer.name}</p>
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
                  {!custodyTotals
                    ? "—"
                    : custodyTotals.items > 0
                      ? `${fmtGrainQty(custodyTotals.kg)} كجم`
                      : "لا يوجد"}
                </dd>
                {custodyTotals && custodyTotals.items > 0 && (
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
            اختر العميل المستلم لعرض أمانته ورصيده
          </div>
        )}
      </section>

      {/* ② الأصناف المسلّمة */}
      <section aria-label="الأصناف المسلّمة">
        <SummaryHeading
          index={2}
          title="الأصناف المسلّمة"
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
            ستظهر هنا الأصناف بعد إضافتها للتسليم
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
            {lines.map((line) => {
              const bags = Number(line.bags) || 0;
              const kg = Number(line.kg) || 0;
              const empty = bags <= 0 && kg <= 0;
              const over = line.overBags || line.overKg;
              const remKg = (line.available?.kg ?? 0) - kg;
              const remBags = (line.available?.bags ?? 0) - bags;
              const settled = !empty && Math.abs(remKg) < 0.0005 && Math.abs(remBags) < 0.0005;
              return (
                <li
                  key={line.key}
                  className={cn(
                    "flex items-center gap-2.5 px-2.5 py-2",
                    over ? "bg-rose-500/[0.05]" : "bg-background/60",
                    empty && "opacity-60",
                  )}
                >
                  <CustodyGrainAvatar
                    size="xs"
                    variant={isRawGrainClass(line.itemClass) ? "grain" : "product"}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-foreground">
                      {line.name}
                    </p>
                    <p
                      className={cn(
                        "text-[10.5px]",
                        over ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
                      )}
                    >
                      {empty
                        ? "لم تُدخل الكمية بعد"
                        : over
                          ? "تتجاوز رصيد العميل"
                          : `${fmtGrainQty(bags)} كيس · ${
                              settled ? "خالص" : `يتبقى ${fmtGrainQty(remKg)} كجم`
                            }`}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <span
                      className={cn(
                        "font-mono text-[13.5px] font-bold tabular-nums",
                        over ? "text-rose-600 dark:text-rose-400" : "text-foreground",
                      )}
                    >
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

      {/* ③ إجمالي التسليم والرصيد قبل/بعد */}
      <section
        aria-label="إجمالي التسليم"
        className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-400/[0.13] via-emerald-500/[0.05] to-transparent p-3"
      >
        <Truck
          aria-hidden
          className="pointer-events-none absolute -bottom-4 -start-3 size-24 -rotate-6 text-emerald-500/[0.11]"
        />
        <div className="relative flex items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
              إجمالي الوزن المسلّم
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
              <span className="font-mono">{fmtGrainQty(validLineCount)}</span>{" "}
              {validLineCount === 1 ? "صنف" : "أصناف"}
            </p>
          </div>
        </div>
        {custodyTotals && (
          <div className="relative mt-2.5 grid grid-cols-2 gap-1.5 border-t border-emerald-500/20 pt-2 text-[11px]">
            <div className="rounded-lg bg-background/70 px-2 py-1">
              <p className="text-muted-foreground">الرصيد قبل التسليم</p>
              <p className="font-mono font-bold text-foreground">
                {fmtGrainQty(balanceSummary.beforeKg)}{" "}
                <span className="text-[10px] font-semibold text-muted-foreground">كجم</span>
              </p>
            </div>
            <div className="rounded-lg bg-background/70 px-2 py-1">
              <p className="text-muted-foreground">المتبقي بعد التسليم</p>
              <p
                className={cn(
                  "font-mono font-bold",
                  balanceSummary.afterKg < -0.0005
                    ? "text-rose-600 dark:text-rose-400"
                    : balanceSummary.afterKg <= 0.0005 && validLineCount > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground",
                )}
              >
                {fmtGrainQty(balanceSummary.afterKg)}{" "}
                <span className="text-[10px] font-semibold text-muted-foreground">كجم</span>
              </p>
            </div>
            {balanceSummary.negativeKg > 0.0005 && (
              <div className="col-span-2 rounded-lg bg-rose-500/10 px-2 py-1 text-rose-700 dark:text-rose-300">
                <p className="font-semibold">
                  تسليم بالسالب: {fmtGrainQty(balanceSummary.negativeKg)} كجم
                  {balanceSummary.negativeBags > 0.0005
                    ? ` / ${fmtGrainQty(balanceSummary.negativeBags)} كيس`
                    : ""}
                </p>
                <p className="text-[10px] opacity-80">
                  يُخصم تلقائياً من نواتج الطحنة القادمة لنفس الصنف
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ④ ملاحظة السند */}
      <PosLabeledField label="ملاحظة على السند" icon={<StickyNote />} htmlFor="delivery-note">
        <input
          id="delivery-note"
          value={notes}
          disabled={notesDisabled}
          onChange={(e) => onNotesChange(e.target.value)}
          data-form-nav
          placeholder="مثلاً: اسم المستلم، أو دفعة أولى… (اختياري)"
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
        <span className="grid size-4 place-items-center rounded-full bg-emerald-500/15 font-mono text-[9.5px] font-black text-emerald-700 dark:text-emerald-300">
          {toSystemDigits(index)}
        </span>
        {title}
      </h4>
      {trailing}
    </div>
  );
}
