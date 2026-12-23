/**
 * /milling/milling — شاشة الطحن والتشغيل (كاونتر الطحن ونقطة المعالجة الموحدة).
 *
 * اختيار العميل والمستودع → بحث وصرف الحبوب المستهلكة من رصيد حبوب العميل
 * → تسجيل النواتج المستخرجة (دقيق، نخالة، سميد) بالبحث السريع واختصارات الكيبورد
 * → مطابقة فيزيائية وميزان أوزان حي في لوحة السلة اليسرى مع الفاقد التشغيلي.
 */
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
  Layers,
  Search,
  X,
  Phone,
  StickyNote,
  PencilLine,
  ArrowRight,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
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
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { cn } from "@/lib/utils";
import { getCompanyCurrencySymbol } from "@/lib/format";
import { useFuelProducts, useMillingCostsSettings } from "@/hooks/use-milling-costs-settings";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import {
  MillingOperationCosts,
  type MillingOperationCostInput,
} from "@/components/milling/milling-operation-costs";
import {
  MillingFeeCard,
  MillingFeeSplitDialog,
  millingFeeTotalsRows,
  useMillingFeeCheckout,
} from "@/components/milling/milling-fee-checkout";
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

  // مراجع عناصر الإدخال للتحكم التام بالكيبورد
  const grainSearchInputRef = useRef<HTMLInputElement | null>(null);
  const grainSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const outputSearchInputRef = useRef<HTMLInputElement | null>(null);
  const outputSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);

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
  // مواد التعبئة ومقايضة أكياس العميل (القسم الثالث تحت النواتج).
  const [packaging, setPackaging] = useState<MillingPackagingState>(EMPTY_PACKAGING);
  // مفتاح منع التكرار: يتولّد عند كل إرسال فعلي ويُعاد مع أي إعادة إرسال للطلب نفسه.
  const submitRequestIdRef = useRef<string>("");
  const [notes, setNotes] = useState("");
  /** الفاقد والملاحظة مطويان افتراضياً تحت زر «معلومات إضافية» كما في سلة نقطة البيع. */
  const [showExtra, setShowExtra] = useState(false);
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
      lines: (ctx.packaging ?? [])
        .filter((p) => p.billing === "INCLUDED")
        .map((p) => ({
          productId: p.productId,
          quantity: String(p.quantity),
          billing: "INCLUDED" as const,
          unitPrice: "",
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
        setTimeout(() => {
          const el = grainBagsInputRefs.current.get(0);
          if (el) {
            el.focus();
            el.select();
          }
        }, 80);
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
      setTimeout(() => {
        const el = grainBagsInputRefs.current.get(0) ?? grainKgInputRefs.current.get(0);
        el?.focus();
        el?.select();
      }, 120);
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
    const existingIdx = grains.findIndex((g) => g.itemId === itemId);
    if (existingIdx >= 0) {
      setGrainSearchQuery("");
      setGrainSearchOpen(false);
      grainBagsInputRefs.current.get(existingIdx)?.focus();
      return;
    }
    const newIdx = grains.length;
    setGrains((prev) => [...prev, { itemId, bags: "", kg: "" }]);
    setGrainSearchQuery("");
    setGrainSearchOpen(false);
    setTimeout(() => {
      const el = grainBagsInputRefs.current.get(newIdx);
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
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
        const unitWeight =
          bal && Number(bal.bags_balance) > 0
            ? Number(bal.kg_balance) / Number(bal.bags_balance)
            : capacityKgOf(bal as any) || 0;
        const autoKg =
          b > 0 && unitWeight > 0 ? String(Math.round(b * unitWeight * 100) / 100) : line.kg;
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
    const newIdx = outputs.length;
    setOutputs((prev) => [...prev, { itemId: output.id, bags: "", kg: "" }]);
    setOutputSearchQuery("");
    setOutputSearchOpen(false);
    setTimeout(() => {
      const el = outputBagsInputRefs.current.get(newIdx);
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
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
        const autoKg = b > 0 && cap > 0 ? String(Math.round(b * cap * 100) / 100) : line.kg;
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
  const packagingBlock = packagingBlockingReason(packaging, packagingItems.items, feeEnabled);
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
          packaging: packagingPayload(packaging).packaging,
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
        { invoiceId: string | null; invoiceNumber: string | null; remaining: number } | undefined;
      // إشعار الانتقال إلى التسليم (دقيقتان): يجهّز شاشة التسليم بنفس العميل
      // والمستودع والنواتج المطحونة وكمياتها. تُلتقط القيم قبل تفريغ النموذج.
      const handoffCustomerId = customerId;
      const handoffWarehouseId = warehouseId;
      const handoffLines = outputs
        .filter((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0))
        .map((o) => ({ itemId: o.itemId, bags: Number(o.bags) || 0, kg: Number(o.kg) || 0 }));
      const handoffCustomerName =
        (customers.data ?? []).find((c) => c.id === handoffCustomerId)?.name ?? "";
      showMillingNextStepToast({
        id: `milling-mill-next:${docNumber || Date.now()}`,
        title: "تم طحن الأصناف المطلوبة",
        details: [
          handoffCustomerName ? `العميل: ${handoffCustomerName}` : null,
          docNumber ? `مرجع تشغيل ${docNumber}` : null,
          fee?.invoiceNumber ? `فاتورة أجور الطحن ${fee.invoiceNumber}` : null,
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
    setGrainSearchQuery("");
    setOutputSearchQuery("");
    feeCheckout.reset();
    grainSearchInputRef.current?.focus();
  }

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
            {/* ترويسة بطاقة الطحن */}
            <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
              <div className="flex items-center gap-2">
                <Cog className="size-4 text-primary animate-spin-slow" />
                <h3 className="text-sm font-bold text-foreground">بيانات تشغيل ومعالجة الحبوب</h3>
              </div>
              <div className="flex items-center gap-2">
                {outputItems.data && outputItems.data.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuickOutputOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <Plus className="size-3.5" />
                    <span>صنف ناتج جديد</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/milling/operations" })}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2.5 text-xs font-semibold text-primary transition hover:bg-primary/15 active:scale-95 cursor-pointer"
                  title="سجل عمليات الطحن"
                >
                  <Layers className="size-3" />
                  <span className="hidden sm:inline">سجل الطحن</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetCounter}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                  title="تفريغ الحقول وبدء عملية جديدة"
                >
                  <RefreshCw className="size-3" />
                  <span className="hidden sm:inline">عملية جديدة</span>
                </button>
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
                  <ul className="text-[11px] text-rose-500 list-disc ps-4">
                    {editContext.data!.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                ) : (
                  <input
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="سبب التعديل (إلزامي) — مثال: تصحيح وزن الدقيق"
                    className="h-9 w-full rounded-xl border border-amber-500/30 bg-background px-3 text-xs outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
                  />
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

              {/* بطاقة معلومات العميل المختار */}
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
            </div>

            {/* منطقة العمل القابلة للتمرير الداخلي: الحبوب المستهلكة + النواتج */}
            <div className="p-3 space-y-3.5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {/* ─── 1. الحبوب المستهلكة من رصيد العميل ─── */}
              <div className="rounded-2xl border border-border/80 bg-surface-2/30 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wheat className="size-4 text-amber-500" />
                    <h4 className="text-xs font-bold text-foreground">
                      الحبوب المأخوذة من رصيد العميل للطحن
                    </h4>
                  </div>
                  <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                    {fmtNum(currentMilledKg)} كجم · {fmtNum(currentMilledBags)}
                  </span>
                </div>

                {!customerId || !warehouseId ? (
                  <div className="rounded-xl border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
                    اختر العميل والمستودع أولاً لعرض الحبوب المتاحة للطحن.
                  </div>
                ) : grainBalances.length === 0 ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-center text-xs text-amber-700 dark:text-amber-300 font-semibold space-y-2">
                    <p>
                      {balances.isFetching
                        ? "جارٍ تحميل حبوب العميل…"
                        : "لا توجد حبوب خام مودعة باسم هذا العميل في هذا المستودع."}
                    </p>
                    {!balances.isFetching && otherGrainWarehouses.length > 0 && (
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
                            className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-bold text-primary hover:bg-primary/15 cursor-pointer"
                          >
                            {w.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {/* شريط البحث في حبوب العميل */}
                    <div className="relative">
                      <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3 text-muted-foreground">
                        <Search className="size-4" />
                      </div>
                      <input
                        ref={grainSearchInputRef}
                        type="text"
                        value={grainSearchQuery}
                        onFocus={() => setGrainSearchOpen(true)}
                        onChange={(e) => {
                          setGrainSearchQuery(e.target.value);
                          setGrainSearchOpen(true);
                          setGrainSearchHighlightIndex(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            if (!grainSearchOpen) setGrainSearchOpen(true);
                            setGrainSearchHighlightIndex((prev) =>
                              Math.min(prev + 1, Math.max(0, filteredGrainBalances.length - 1)),
                            );
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setGrainSearchHighlightIndex((prev) => Math.max(prev - 1, 0));
                          } else if (e.key === "Enter") {
                            e.preventDefault();
                            if (filteredGrainBalances[grainSearchHighlightIndex]) {
                              handleAddGrain(
                                filteredGrainBalances[grainSearchHighlightIndex].item_id,
                              );
                            }
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setGrainSearchOpen(false);
                          }
                        }}
                        placeholder="ابحث في حبوب العميل المتاحة (اسم، كود، رصيد) أو اضغط Enter للإضافة…"
                        className="h-10 w-full rounded-xl border border-border/80 bg-background ps-9 pe-9 text-xs font-medium text-foreground outline-none transition placeholder:text-muted-foreground hover:border-amber-500/50 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                      />
                      {grainSearchQuery ? (
                        <button
                          type="button"
                          onClick={() => {
                            setGrainSearchQuery("");
                            grainSearchInputRef.current?.focus();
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

                    {/* قائمة نتائج البحث التسامحي لحبوب العميل */}
                    {grainSearchOpen && (
                      <div
                        ref={grainSearchDropdownRef}
                        className="relative z-50 max-h-56 overflow-y-auto rounded-xl border border-border/80 bg-popover p-1 shadow-xl animate-in fade-in-50"
                      >
                        {filteredGrainBalances.length === 0 ? (
                          <div className="p-3 text-center text-xs font-semibold text-muted-foreground">
                            لا توجد حبوب مطابقة للبحث
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            {filteredGrainBalances.map((b, idx) => {
                              const isHighlighted = idx === grainSearchHighlightIndex;
                              const isAdded = grains.some((g) => g.itemId === b.item_id);
                              return (
                                <button
                                  key={b.item_id}
                                  type="button"
                                  onMouseEnter={() => setGrainSearchHighlightIndex(idx)}
                                  onClick={() => handleAddGrain(b.item_id)}
                                  className={cn(
                                    "flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-xs transition cursor-pointer",
                                    isHighlighted
                                      ? "bg-amber-500 text-white font-semibold"
                                      : "hover:bg-muted text-foreground",
                                  )}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Wheat
                                      className={cn(
                                        "size-3.5 shrink-0",
                                        isHighlighted ? "text-white" : "text-amber-500",
                                      )}
                                    />
                                    <span className="truncate font-bold">{b.name_ar}</span>
                                    {b.sku && (
                                      <span
                                        className={cn(
                                          "font-mono text-[10px] px-1.5 py-0.5 rounded",
                                          isHighlighted
                                            ? "bg-white/20 text-white"
                                            : "bg-muted text-muted-foreground",
                                        )}
                                      >
                                        {b.sku}
                                      </span>
                                    )}
                                    {isAdded && (
                                      <span
                                        className={cn(
                                          "text-[9px] px-1.5 py-0.2 rounded font-bold",
                                          isHighlighted
                                            ? "bg-white/30 text-white"
                                            : "bg-primary/10 text-primary",
                                        )}
                                      >
                                        مضاف
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span
                                      className={cn(
                                        "text-[10px] font-bold px-2 py-0.5 rounded-full",
                                        isHighlighted
                                          ? "bg-white/20 text-white"
                                          : "border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                                      )}
                                    >
                                      المتاح: {fmtNum(b.bags_balance)} ({fmtNum(b.kg_balance)} كجم)
                                    </span>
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

                    {/* شريط الأصناف المتاحة للعميل كأزرار سريعة */}
                    {grains.length === 0 && !grainSearchQuery && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          أصناف الحبوب المتاحة:
                        </span>
                        {grainBalances.slice(0, 5).map((b) => (
                          <button
                            key={b.item_id}
                            type="button"
                            onClick={() => handleAddGrain(b.item_id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition hover:border-amber-500/50 hover:bg-amber-500/10 active:scale-95 cursor-pointer"
                          >
                            <Plus className="size-2.5 text-amber-600" />
                            <span>{b.name_ar}</span>
                            <span className="text-[10px] text-muted-foreground">
                              ({fmtNum(b.bags_balance)})
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* قائمة بنود الحبوب المستهلكة */}
                    {grains.length > 0 ? (
                      <div className="space-y-2 pt-1">
                        {grains.map((line, idx) => {
                          const bal = grainBalances.find((x) => x.item_id === line.itemId);
                          const itemName = bal?.name_ar || "صنف حبوب";
                          const maxBags = Number(bal?.bags_balance) || 0;
                          const maxKg = Number(bal?.kg_balance) || 0;
                          const lineBagsNum = Number(line.bags) || 0;
                          const lineKgNum = Number(line.kg) || 0;
                          const isOver = lineBagsNum > maxBags || lineKgNum > maxKg;

                          return (
                            <div
                              key={idx}
                              className={cn(
                                "group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border p-2.5 transition-all shadow-2xs",
                                isOver
                                  ? "border-rose-500/60 bg-rose-500/[0.04]"
                                  : "border-border/80 bg-card hover:border-amber-500/40 focus-within:border-amber-500/60",
                              )}
                            >
                              {/* اسم الصنف والرصيد المتاح */}
                              <div className="flex items-center gap-2.5 min-w-0 sm:w-5/12">
                                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-amber-500/15 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-xs text-foreground truncate">
                                      {itemName}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] text-muted-foreground mt-0.5">
                                    <span>
                                      المتاح:{" "}
                                      <strong className="text-foreground">{fmtNum(maxBags)}</strong>{" "}
                                      ({fmtNum(maxKg)} كجم)
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* حقول الإدخال: العدد والوزن وزر طحن الكل */}
                              <div className="flex items-center gap-2 sm:w-7/12 sm:justify-end">
                                {/* حقل العدد */}
                                <div className="flex-1 sm:max-w-[110px]">
                                  <div className="relative">
                                    <input
                                      ref={(el) => {
                                        if (el) grainBagsInputRefs.current.set(idx, el);
                                        else grainBagsInputRefs.current.delete(idx);
                                      }}
                                      type="text"
                                      inputMode="numeric"
                                      data-form-nav
                                      value={line.bags}
                                      onChange={(e) => {
                                        const val = e.target.value.replace(/[^0-9]/g, "");
                                        setGrainBags(idx, val);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          grainKgInputRefs.current.get(idx)?.focus();
                                        }
                                      }}
                                      placeholder="0"
                                      className={cn(
                                        "h-9 w-full rounded-lg border bg-background ps-2 pe-7 text-center text-sm font-bold text-foreground outline-none transition focus:ring-1",
                                        isOver
                                          ? "border-rose-500 text-rose-600 focus:ring-rose-500/20"
                                          : "border-border focus:border-amber-500 focus:ring-amber-500/20",
                                      )}
                                    />
                                    <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground"></span>
                                  </div>
                                </div>

                                {/* حقل الوزن بالكجم — Enter ينقل مباشرة إلى بحث النواتج */}
                                <div className="flex-1 sm:max-w-[125px]">
                                  <div className="relative">
                                    <input
                                      ref={(el) => {
                                        if (el) grainKgInputRefs.current.set(idx, el);
                                        else grainKgInputRefs.current.delete(idx);
                                      }}
                                      type="text"
                                      inputMode="decimal"
                                      data-form-nav
                                      value={line.kg}
                                      onChange={(e) => {
                                        const val = e.target.value.replace(/[^0-9.]/g, "");
                                        setGrainKg(idx, val);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          outputSearchInputRef.current?.focus();
                                          outputSearchInputRef.current?.select();
                                        }
                                      }}
                                      placeholder="0.00"
                                      className={cn(
                                        "h-9 w-full rounded-lg border bg-background ps-2 pe-8 text-center text-sm font-bold text-foreground outline-none transition focus:ring-1",
                                        isOver
                                          ? "border-rose-500 text-rose-600 focus:ring-rose-500/20"
                                          : "border-border focus:border-amber-500 focus:ring-amber-500/20",
                                      )}
                                    />
                                    <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground">
                                      كجم
                                    </span>
                                  </div>
                                </div>

                                {/* زر طحن كامل الرصيد */}
                                <button
                                  type="button"
                                  onClick={() => handleMillAllForLine(idx)}
                                  className="h-9 px-2 text-[11px] font-bold rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 active:scale-95 transition cursor-pointer shrink-0"
                                  title="طحن كامل الكمية المتاحة من هذا الصنف"
                                >
                                  طحن الكل
                                </button>

                                {/* زر حذف السطر */}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveGrain(idx)}
                                  title="إلغاء هذا الصنف"
                                  className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive active:scale-95 cursor-pointer"
                                >
                                  <Trash2 className="size-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-border/70 p-3 text-center text-xs text-muted-foreground">
                        ابحث أعلاه أو انقر على أحد أصناف الحبوب المتاحة لإضافته لدفعة الطحن الحالية.
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* ─── 2. النواتج المستخرجة المعبأة (دقيق، نخالة، سميد…) ─── */}
              <div className="rounded-2xl border border-border/80 bg-surface-2/30 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <h4 className="text-xs font-bold text-foreground">
                      النواتج المستخرجة المعبأة (دقيق، نخالة، سميد…)
                    </h4>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {fmtNum(totalProducedKg)} كجم · {fmtNum(totalProducedBags)}
                  </span>
                </div>

                {/* شريط البحث عن أصناف النواتج كفاتورة المشتريات */}
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3 text-muted-foreground">
                    <Search className="size-4" />
                  </div>
                  <input
                    ref={outputSearchInputRef}
                    type="text"
                    value={outputSearchQuery}
                    onFocus={() => setOutputSearchOpen(true)}
                    onChange={(e) => {
                      setOutputSearchQuery(e.target.value);
                      setOutputSearchOpen(true);
                      setOutputSearchHighlightIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (!outputSearchOpen) setOutputSearchOpen(true);
                        setOutputSearchHighlightIndex((prev) =>
                          Math.min(prev + 1, Math.max(0, filteredOutputs.length - 1)),
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setOutputSearchHighlightIndex((prev) => Math.max(prev - 1, 0));
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        if (filteredOutputs[outputSearchHighlightIndex]) {
                          handlePickOutput(filteredOutputs[outputSearchHighlightIndex]);
                        }
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setOutputSearchOpen(false);
                      }
                    }}
                    placeholder="ابحث عن صنف الناتج (دقيق، نخالة، سميد) أو اضغط Enter للإضافة…"
                    className="h-10 w-full rounded-xl border border-border/80 bg-background ps-9 pe-9 text-xs font-medium text-foreground outline-none transition placeholder:text-muted-foreground hover:border-emerald-500/50 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                  {outputSearchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOutputSearchQuery("");
                        outputSearchInputRef.current?.focus();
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

                {/* القائمة المنسدلة لنتائج بحث النواتج */}
                {outputSearchOpen && (
                  <div
                    ref={outputSearchDropdownRef}
                    className="relative z-50 max-h-56 overflow-y-auto rounded-xl border border-border/80 bg-popover p-1 shadow-xl animate-in fade-in-50"
                  >
                    {filteredOutputs.length === 0 ? (
                      <div className="flex flex-col items-center justify-center p-4 text-center">
                        <Package className="size-6 text-muted-foreground/60 mb-1" />
                        <p className="text-xs font-semibold text-muted-foreground">
                          لا توجد أصناف نواتج مطابقة للبحث
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setOutputSearchOpen(false);
                            setQuickOutputOpen(true);
                          }}
                          className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-600 hover:bg-emerald-500/20 cursor-pointer"
                        >
                          <Plus className="size-3.5" />
                          <span>إضافة صنف ناتج جديد الآن</span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredOutputs.map((item, idx) => {
                          const isHighlighted = idx === outputSearchHighlightIndex;
                          const cap = capacityKgOf(item) || item.package_weight_kg;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onMouseEnter={() => setOutputSearchHighlightIndex(idx)}
                              onClick={() => handlePickOutput(item)}
                              className={cn(
                                "flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-xs transition cursor-pointer",
                                isHighlighted
                                  ? "bg-emerald-600 text-white font-semibold"
                                  : "hover:bg-muted text-foreground",
                              )}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Package
                                  className={cn(
                                    "size-3.5 shrink-0",
                                    isHighlighted ? "text-white" : "text-emerald-600",
                                  )}
                                />
                                <span className="truncate font-bold">
                                  {item.name_ar || item.name}
                                </span>
                                {item.sku && (
                                  <span
                                    className={cn(
                                      "font-mono text-[10px] px-1.5 py-0.5 rounded",
                                      isHighlighted
                                        ? "bg-white/20 text-white"
                                        : "bg-muted text-muted-foreground",
                                    )}
                                  >
                                    {item.sku}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {cap ? (
                                  <span
                                    className={cn(
                                      "text-[10px] font-semibold px-2 py-0.5 rounded-full",
                                      isHighlighted
                                        ? "bg-white/20 text-white"
                                        : "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                                    )}
                                  >
                                    {cap} كجم
                                  </span>
                                ) : null}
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

                {/* أزرار سريعة للأصناف الشائعة */}
                {outputs.length === 0 &&
                  !outputSearchQuery &&
                  (outputItems.data ?? []).length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        أصناف شائعة:
                      </span>
                      {(outputItems.data ?? []).slice(0, 5).map((p) => {
                        const cap = capacityKgOf(p) || p.package_weight_kg;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handlePickOutput(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition hover:border-emerald-500/50 hover:bg-emerald-500/[0.04] active:scale-95 cursor-pointer"
                          >
                            <Plus className="size-2.5 text-emerald-600" />
                            <span>{p.name_ar || p.name}</span>
                            {cap ? (
                              <span className="text-[9px] text-muted-foreground">({cap} كجم)</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}

                {/* قائمة بنود النواتج المستخرجة */}
                {outputs.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {/* ترويسة للشاشات الكبيرة */}
                    <div className="hidden sm:flex items-center justify-between px-3 text-[11px] font-bold text-muted-foreground">
                      <div className="w-5/12">صنف الناتج المعبأ</div>
                      <div className="w-7/12 flex items-center justify-end gap-2">
                        <div className="flex-1 max-w-[120px] text-center">العدد</div>
                        <div className="flex-1 max-w-[135px] text-center">الوزن الفعلي (كجم)</div>
                        <div className="w-8 text-center">حذف</div>
                      </div>
                    </div>

                    {outputs.map((line, idx) => {
                      const selectedItem = (outputItems.data ?? []).find(
                        (p: ProductOption) => p.id === line.itemId,
                      );
                      const itemName = selectedItem?.name_ar || selectedItem?.name || "صنف ناتج";
                      const pkgCap = capacityKgOf(selectedItem) || selectedItem?.package_weight_kg;

                      return (
                        <div
                          key={idx}
                          className="group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-card p-2.5 transition-all hover:border-emerald-500/40 focus-within:border-emerald-500/60 focus-within:ring-1 focus-within:ring-emerald-500/20 shadow-2xs"
                        >
                          {/* اسم صنف الناتج */}
                          <div className="flex items-center gap-2.5 min-w-0 sm:w-5/12">
                            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-500/10 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-xs text-foreground truncate">
                                  {itemName}
                                </span>
                                {pkgCap ? (
                                  <span className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                    {pkgCap} كجم
                                  </span>
                                ) : null}
                              </div>
                              {selectedItem?.sku && (
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  كود: {selectedItem.sku}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* حقول العدد والوزن */}
                          <div className="flex items-center gap-2 sm:w-7/12 sm:justify-end">
                            {/* حقل عدد الناتج */}
                            <div className="flex-1 sm:max-w-[120px]">
                              <div className="relative">
                                <input
                                  ref={(el) => {
                                    if (el) outputBagsInputRefs.current.set(idx, el);
                                    else outputBagsInputRefs.current.delete(idx);
                                  }}
                                  type="text"
                                  inputMode="numeric"
                                  data-form-nav
                                  value={line.bags}
                                  onChange={(e) => {
                                    const val = e.target.value.replace(/[^0-9]/g, "");
                                    setOutputBags(idx, val);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      outputKgInputRefs.current.get(idx)?.focus();
                                    }
                                  }}
                                  placeholder="0"
                                  className="h-9 w-full rounded-lg border border-border bg-background ps-2 pe-7 text-center text-sm font-bold text-foreground outline-none transition focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/20"
                                />
                                <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground"></span>
                              </div>
                            </div>

                            {/* حقل وزن الناتج بالكجم — Enter ينقل مباشرة إلى زر الطحن النهائي */}
                            <div className="flex-1 sm:max-w-[135px]">
                              <div className="relative">
                                <input
                                  ref={(el) => {
                                    if (el) outputKgInputRefs.current.set(idx, el);
                                    else outputKgInputRefs.current.delete(idx);
                                  }}
                                  type="text"
                                  inputMode="decimal"
                                  data-form-nav
                                  value={line.kg}
                                  onChange={(e) => {
                                    const val = e.target.value.replace(/[^0-9.]/g, "");
                                    setOutputKg(idx, val);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      submitButtonRef.current?.focus();
                                    }
                                  }}
                                  placeholder="0.00"
                                  className="h-9 w-full rounded-lg border border-border bg-background ps-2 pe-8 text-center text-sm font-bold text-foreground outline-none transition focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/20"
                                />
                                <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-muted-foreground">
                                  كجم
                                </span>
                              </div>
                            </div>

                            {/* زر حذف السطر */}
                            <button
                              type="button"
                              onClick={() => handleRemoveOutput(idx)}
                              title="حذف هذا البند"
                              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive active:scale-95 cursor-pointer"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex h-32 flex-col items-center justify-center rounded-xl border border-dashed border-border/70 p-4 text-center">
                    <Package className="size-6 text-muted-foreground/60 mb-1" />
                    <span className="text-xs font-semibold text-foreground">
                      لم يتم إضافة نواتج معبأة بعد
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      ابحث أعلاه لإضافة الدقيق والنخالة المستخرجة للدفعة.
                    </span>
                  </div>
                )}
              </div>

              {/* ─── 3. مواد التعبئة + مقايضة أكياس العميل (مطوي افتراضياً) ─── */}
              <MillingPackagingSection
                warehouseId={warehouseId}
                outputBags={totalProducedBags}
                value={packaging}
                onChange={setPackaging}
                billingAllowed={feeEnabled}
                currency={currencySymbol}
                disabled={submit.isPending}
              />
            </div>

            {/* شريط الإجماليات المصغر السفلي */}
            <div className="shrink-0 px-3.5 py-2 border-t border-border/60 bg-muted/30 flex items-center justify-between text-xs">
              <div className="flex items-center gap-3">
                <span className="text-muted-foreground">
                  حبوب مطحونة:{" "}
                  <strong className="text-foreground">{fmtNum(currentMilledKg)}</strong> كجم (
                  {fmtNum(currentMilledBags)})
                </span>
                <span>•</span>
                <span className="text-muted-foreground">
                  نواتج معبأة:{" "}
                  <strong className="text-foreground">{fmtNum(totalProducedKg)}</strong> كجم (
                  {fmtNum(totalProducedBags)})
                </span>
              </div>
              <span
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums",
                  isExactMatch
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : isRoundedMatch
                      ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                فرق الميزان: {discrepancyKg} كجم
              </span>
            </div>
          </div>

          {/* ─── الجانب الأيسر: سلة الطحن — عرض ثابت مضغوط حتى تتسع بيانات التشغيل ─── */}
          <div className="flex flex-col lg:h-full lg:min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs lg:overflow-hidden">
            {/* ترويسة السلة */}
            <div className="flex items-center justify-between border-b border-border/70 px-3 py-2.5 bg-muted/20 shrink-0">
              <div className="flex items-center gap-2">
                <Scale className="size-4 text-primary" />
                <h3 className="text-xs font-bold text-foreground">
                  {feeCheckout.enabled ? "سلة الطحن والأجور" : "ملخص عملية الطحن"}
                </h3>
              </div>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[10px] font-bold",
                  isExactMatch
                    ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : isRoundedMatch
                      ? "border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                {isExactMatch
                  ? "متطابق 100% ✓"
                  : isRoundedMatch
                    ? "مطابقة بتقريب ✓"
                    : currentMilledKg > 0
                      ? `فارق ${fmtNum(Math.abs(discrepancyKg))} كجم`
                      : "بانتظار الإدخال"}
              </span>
            </div>

            {/* جسم السلة القابل للتمرير */}
            <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              <MillingFeeCard
                checkout={feeCheckout}
                currency={currencySymbol}
                disabled={submit.isPending}
                customerName={selectedFeeCustomer?.name}
                customerEligibleForCredit={
                  Boolean(selectedFeeCustomer) && !selectedFeeCustomer?.is_system
                }
              />

              {costsSettings.data?.enabled ? (
                <MillingOperationCosts
                  key={warehouseId}
                  warehouseId={warehouseId}
                  milledBags={currentMilledBags}
                  value={operationCosts}
                  onChange={setOperationCosts}
                />
              ) : null}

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

              {/* معلومات إضافية (الفاقد والملاحظة) — بنفس زر الإظهار/الإخفاء الممتد في سلة نقطة البيع */}
              <div className="rounded-xl border border-border/60">
                <button
                  type="button"
                  onClick={() => setShowExtra((visible) => !visible)}
                  aria-expanded={showExtra}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="size-3 text-primary" />
                    معلومات إضافية (الفاقد والملاحظة)
                  </span>
                  {actualLossKg > 0 || notes.trim() ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                      مُدخل
                    </span>
                  ) : (
                    <span className="text-[11px] text-primary">
                      {showExtra ? "إخفاء ▲" : "إظهار ▼"}
                    </span>
                  )}
                </button>
                {showExtra && (
                  <div className="animate-in fade-in space-y-2 border-t border-border/60 p-2.5 duration-200">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-foreground">
                        الفاقد التشغيلي المتطاير (اختياري)
                      </span>
                      <button
                        type="button"
                        onClick={handleAutoFillLossFromDiscrepancy}
                        disabled={currentMilledKg <= 0 || currentMilledKg <= totalProducedKg}
                        className="cursor-pointer text-[10px] font-bold text-amber-600 hover:underline disabled:opacity-40"
                      >
                        احتساب تلقائي
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                          عدد الفاقد
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={lossBags}
                          onChange={(e) =>
                            handleLossBagsChange(e.target.value.replace(/[^0-9]/g, ""))
                          }
                          placeholder="0"
                          className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-center text-xs font-bold outline-none focus:border-amber-500"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                          وزن الفاقد (كجم)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={lossKg}
                          onChange={(e) => setLossKg(e.target.value.replace(/[^0-9.]/g, ""))}
                          placeholder="0.00"
                          className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-center text-xs font-bold text-amber-700 outline-none focus:border-amber-500 dark:text-amber-300"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                        <StickyNote className="size-3" /> الملاحظة
                      </label>
                      <input
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="مثال: طحن ناعم درجة أولى — آلة الطحن رقم 2"
                        className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* الجزء السفلي المثبت: بطاقة الإجماليات الموحدة (مثل سلة المبيعات) + زر الاعتماد */}
            <div className="sticky bottom-0 z-20 shrink-0 space-y-2 rounded-b-2xl border-t border-border/80 bg-card/95 p-3 shadow-[0_-6px_16px_-10px_oklch(0_0_0/0.25)] backdrop-blur lg:static lg:rounded-none lg:bg-card lg:shadow-none">
              <PosTotalsCard
                countLabel="عدد البنود (حبوب + نواتج)"
                count={grainLineCount + outputLineCount}
                rows={[
                  {
                    label: `الحبوب المطحونة — مواد أولية (${grainLineCount} صنف)`,
                    value: `${fmtNum(currentMilledKg)} كجم · ${fmtNum(currentMilledBags)} كيس`,
                    className: "text-amber-700 dark:text-amber-300",
                  },
                  {
                    label: `النواتج المعبأة — منتجات تامة (${outputLineCount} صنف)`,
                    value: `${fmtNum(totalProducedKg)} كجم · ${fmtNum(totalProducedBags)} كيس`,
                    className: "text-emerald-700 dark:text-emerald-300",
                  },
                  ...(pkgTotals.issuedQty > 0
                    ? [
                        {
                          label: "مواد تعبئة مصروفة من مخزوننا",
                          value: `${fmtNum(pkgTotals.issuedQty)}`,
                          className: "text-violet-700 dark:text-violet-300",
                        },
                      ]
                    : []),
                  ...(pkgTotals.exchangeValue > 0
                    ? [
                        {
                          label: "أكياس مستلمة من العميل",
                          value: `${fmtNum(Number(packaging.exchange.quantity) || 0)}`,
                          className: "text-sky-700 dark:text-sky-300",
                        },
                      ]
                    : []),
                  ...(actualLossKg > 0
                    ? [{ label: "الفاقد التشغيلي", value: `${fmtNum(actualLossKg)} كجم` }]
                    : []),
                  ...(currentMilledKg > 0
                    ? [
                        {
                          label: "فرق الميزان",
                          value: `${fmtNum(discrepancyKg)} كجم`,
                          className:
                            isExactMatch || isRoundedMatch
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-amber-700 dark:text-amber-300",
                        },
                      ]
                    : []),
                  { label: "نسبة الاستخراج", value: `${extractionRate}%` },
                ]}
                highlightRows={
                  feeCheckout.enabled
                    ? millingFeeTotalsRows(feeCheckout, currencySymbol)
                    : costsSettings.data?.enabled
                      ? [
                          {
                            label: `الديزل المستهلك${selectedFuel ? ` (${selectedFuel.nameAr})` : ""}`,
                            value: `${fmtNum(dieselQty)} ${selectedFuel?.baseUnit || "لتر"} · ${fmtNum(dieselCost)} ${currencySymbol}`,
                          },
                          {
                            label: "أجور العمالة المباشرة",
                            value: `${fmtNum(laborCost)} ${currencySymbol}`,
                          },
                        ]
                      : []
                }
                totalLabel={
                  feeCheckout.enabled ? "صافي الفاتورة الإجمالي" : "إجمالي تكاليف التشغيل"
                }
                total={
                  feeCheckout.enabled
                    ? `${fmtNum(feeCheckout.grandTotal)} ${currencySymbol}`
                    : `${fmtNum(totalOperationCost)} ${currencySymbol}`
                }
                showTotal={feeCheckout.enabled || Boolean(costsSettings.data?.enabled)}
              />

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

        {/* نافذة إضافة ناتج جديد من داخل الشاشة */}
        <QuickProductDialog
          open={quickOutputOpen}
          onOpenChange={setQuickOutputOpen}
          mode="custody"
          defaultClass="FINISHED_GOOD"
          classes={["FINISHED_GOOD", "BY_PRODUCT"]}
          onSaved={(productId) => {
            void qc.invalidateQueries({ queryKey: ["milling", "output-items"] });
            const newIdx = outputs.length;
            setOutputs((prev) => [...prev, { itemId: productId, bags: "", kg: "" }]);
            setOutputSearchQuery("");
            setOutputSearchOpen(false);
            setTimeout(() => {
              outputBagsInputRefs.current.get(newIdx)?.focus();
            }, 60);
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
      </div>
    </ModuleGuard>
  );
}
