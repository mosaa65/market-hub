/**
 * /milling/milling — شاشة الطحن والتشغيل (كاونتر الطحن ونقطة المعالجة الموحدة).
 *
 * اختيار العميل والمستودع → بحث وصرف الحبوب المستهلكة من رصيد حبوب العميل
 * → تسجيل النواتج المستخرجة (دقيق، نخالة، سميد) بالبحث السريع واختصارات الكيبورد
 * → مطابقة فيزيائية وميزان أوزان حي في لوحة السلة اليسرى مع الفاقد التشغيلي.
 */
import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useRef } from "react";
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
  Fuel,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { supabase } from "@/integrations/supabase/client";
import {
  custodyMillingMulti,
  fetchCustodyBalances,
  fetchMillingConsumablesLookups,
  fetchOutputItems,
  capacityKgOf,
  type ProductOption,
} from "@/lib/milling";
import {
  computeSuggestedConsumableQty,
  evaluateConsumableLine,
  hasFuelDirectCostConflict,
  round2,
  type ConsumableDraft,
  type DirectCostDraft,
} from "@/lib/milling/consumables-helpers";
import { MillingOperationalCostsSection } from "@/components/milling/milling-operational-costs-section";
import { fmtNum } from "@/components/milling/milling-ui";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { PartyPicker } from "@/components/commerce/party-picker";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { useI18n } from "@/lib/i18n";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { cn } from "@/lib/utils";
import { getCompanyCurrencySymbol } from "@/lib/format";

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `milling-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const Route = createFileRoute("/_app/milling/milling")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { customerId?: string; warehouseId?: string; itemId?: string } => ({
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

  const {
    customerId: initialCustomerId,
    warehouseId: initialWarehouseId,
    itemId: initialItemId,
  } = useSearch({ from: "/_app/milling/milling" });

  // الحقول الأساسية
  const [customerId, setCustomerId] = useState(initialCustomerId || "");
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState(initialWarehouseId || "");
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [hydratedSearchKey, setHydratedSearchKey] = useState("");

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
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);

  // المواد التشغيلية المصروفة وتكاليف العمالة المباشرة + مفتاح منع التكرار
  const [idempotencyKey, setIdempotencyKey] = useState<string>(createIdempotencyKey);
  const [consumables, setConsumables] = useState<ConsumableDraft[]>([]);
  const [autoSuggestionDismissed, setAutoSuggestionDismissed] = useState(false);
  const [directCosts, setDirectCosts] = useState<DirectCostDraft[]>([]);

  // استعلام العملاء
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

  // أرصدة حبوب العميل
  const balances = useQuery({
    queryKey: ["milling", "balances", customerId, warehouseId],
    queryFn: () => fetchCustodyBalances(customerId || undefined, warehouseId || undefined),
    enabled: Boolean(customerId && warehouseId),
  });

  // إعدادات وبيانات المواد التشغيلية وتكاليف الطحن المباشرة
  const consumablesLookups = useQuery({
    queryKey: ["milling", "consumables-lookups"],
    queryFn: fetchMillingConsumablesLookups,
    staleTime: 30_000,
  });
  const trackConsumables = Boolean(consumablesLookups.data?.settings.millingTrackConsumables);

  // أرصدة الحبوب الخام المودعة للعميل في هذا المستودع
  const grainBalances = useMemo(
    () =>
      (balances.data ?? []).filter(
        (b) => b.item_class === "RAW_MATERIAL" && (b.bags_balance > 0 || b.kg_balance > 0),
      ),
    [balances.data],
  );

  // تعبئة تلقائية للعميل والمستودع والصنف عند التحويل من شاشة الأرصدة أو الكشوفات
  useEffect(() => {
    const key = `${initialCustomerId || ""}|${initialWarehouseId || ""}|${initialItemId || ""}`;
    if (!initialCustomerId && !initialWarehouseId && !initialItemId) return;
    if (initialCustomerId && customerId !== initialCustomerId) setCustomerId(initialCustomerId);
    if (initialWarehouseId && warehouseId !== initialWarehouseId)
      setWarehouseId(initialWarehouseId);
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

  // اقتراح كمية المادة التشغيلية تلقائياً عند تفعيل الميزة وضبط معدل الاستهلاك في الإعدادات
  useEffect(() => {
    const lookups = consumablesLookups.data;
    if (!lookups || !lookups.settings.millingTrackConsumables || autoSuggestionDismissed) return;
    const defaultItemId = lookups.settings.defaultConsumableItemId;
    if (!defaultItemId) return;
    const defaultItem = lookups.items.find((i) => i.id === defaultItemId);
    if (!defaultItem) return;

    const suggestedQty = computeSuggestedConsumableQty({
      basis: lookups.settings.defaultConsumableBasis,
      rate: lookups.settings.defaultConsumableRate,
      grainsBags: currentMilledBags,
      grainsKg: currentMilledKg,
    });

    setConsumables((prev) => {
      if (suggestedQty === null) {
        if (prev.length === 1 && prev[0]?.isAutoSuggested) return [];
        return prev;
      }
      const qtyStr = String(suggestedQty);
      const uomId =
        lookups.settings.defaultConsumableUomId ||
        defaultItem.baseUnitId ||
        defaultItem.uoms[0]?.unitId ||
        "";

      if (prev.length === 0) {
        return [
          {
            productId: defaultItem.id,
            warehouseId: warehouseId || "",
            uomId,
            quantity: qtyStr,
            expenseAccountCode: "5352",
            note: "",
            isAutoSuggested: true,
          },
        ];
      }

      const autoIdx = prev.findIndex((c) => c.isAutoSuggested && c.productId === defaultItem.id);
      if (autoIdx === -1) return prev;
      const existing = prev[autoIdx];
      const nextWh = existing.warehouseId || warehouseId || "";
      if (existing.quantity === qtyStr && existing.warehouseId === nextWh) return prev;
      return prev.map((line, i) =>
        i === autoIdx ? { ...line, quantity: qtyStr, warehouseId: nextWh } : line,
      );
    });
  }, [
    consumablesLookups.data,
    autoSuggestionDismissed,
    currentMilledBags,
    currentMilledKg,
    warehouseId,
  ]);

  // دوال إدارة المواد التشغيلية وتكاليف الطحن المباشرة
  function handleAddConsumable() {
    const firstItem = consumablesLookups.data?.items[0];
    setConsumables((prev) => [
      ...prev,
      {
        productId: firstItem?.id ?? "",
        warehouseId: warehouseId || "",
        uomId: firstItem?.baseUnitId ?? firstItem?.uoms[0]?.unitId ?? "",
        quantity: "",
        expenseAccountCode: "5352",
        note: "",
        isAutoSuggested: false,
      },
    ]);
  }

  function handleUpdateConsumable(idx: number, patch: Partial<ConsumableDraft>) {
    setConsumables((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  }

  function handleRemoveConsumable(idx: number) {
    setConsumables((prev) => {
      const target = prev[idx];
      if (target?.isAutoSuggested) setAutoSuggestionDismissed(true);
      return prev.filter((_, i) => i !== idx);
    });
  }

  function handleAddDirectCost() {
    const cats = consumablesLookups.data?.directCostCategories ?? [];
    const usedFuel = consumables.some(
      (c) => c.productId && (Number(c.quantity) || 0) > 0 && c.expenseAccountCode === "5352",
    );
    const defaultCat =
      cats.find((c) => !(usedFuel && c.account_code === "5352") && c.account_code === "5351") ??
      cats.find((c) => !(usedFuel && c.account_code === "5352")) ??
      cats[0];
    setDirectCosts((prev) => [
      ...prev,
      {
        categoryId: defaultCat?.id ?? "",
        amount: "",
        paymentMethod: "cash",
        settlement: { method: "cash" },
        note: "",
      },
    ]);
  }

  function handleUpdateDirectCost(idx: number, patch: Partial<DirectCostDraft>) {
    setDirectCosts((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  }

  function handleRemoveDirectCost(idx: number) {
    setDirectCosts((prev) => prev.filter((_, i) => i !== idx));
  }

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

  // تقييم المواد التشغيلية والتكاليف المباشرة (فقط عند تفعيل الميزة)
  const consumablesSummary = useMemo(() => {
    if (!trackConsumables || !consumablesLookups.data) {
      return {
        totalEstimatedCost: 0,
        blockedLine: false,
        incompleteLine: false,
      };
    }
    const allowNeg = consumablesLookups.data.settings.allowNegativeSales;
    let totalEstimatedCost = 0;
    let blockedLine = false;
    let incompleteLine = false;

    for (const line of consumables) {
      const qty = Number(line.quantity) || 0;
      if (qty > 0 && !line.productId) {
        incompleteLine = true;
        continue;
      }
      if (!line.productId || qty <= 0) continue;
      const item = consumablesLookups.data.items.find((i) => i.id === line.productId);
      const ev = evaluateConsumableLine({
        line,
        defaultWarehouseId: warehouseId,
        item,
        allowNegativeSales: allowNeg,
      });
      totalEstimatedCost = round2(totalEstimatedCost + ev.estimatedTotalCost);
      if (ev.blockedByStock) blockedLine = true;
    }

    return { totalEstimatedCost, blockedLine, incompleteLine };
  }, [trackConsumables, consumablesLookups.data, consumables, warehouseId]);

  const directCostsSummary = useMemo(() => {
    if (!trackConsumables) {
      return { total: 0, incompleteLine: false };
    }
    let total = 0;
    let incompleteLine = false;
    for (const dc of directCosts) {
      const amt = Number(dc.amount) || 0;
      if (amt > 0 && !dc.categoryId) {
        incompleteLine = true;
        continue;
      }
      if (amt > 0 && dc.categoryId) {
        total = round2(total + amt);
      }
    }
    return { total, incompleteLine };
  }, [trackConsumables, directCosts]);

  const hasFuelConflict = useMemo(() => {
    if (!trackConsumables || !consumablesLookups.data) return false;
    return hasFuelDirectCostConflict(
      consumables,
      directCosts,
      consumablesLookups.data.directCostCategories,
    );
  }, [trackConsumables, consumablesLookups.data, consumables, directCosts]);

  const canSubmit = Boolean(
    customerId &&
    warehouseId &&
    !overGrainLine &&
    !consumablesSummary.blockedLine &&
    !consumablesSummary.incompleteLine &&
    !directCostsSummary.incompleteLine &&
    !hasFuelConflict &&
    grains.some((g) => g.itemId && ((Number(g.bags) || 0) > 0 || (Number(g.kg) || 0) > 0)) &&
    outputs.some((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0)),
  );

  const submit = useMutation({
    mutationFn: () => {
      const lossNote = actualLossKg > 0 ? `[فاقد تشغيلي مقيّد: ${actualLossKg} كجم]` : "";
      const combinedNotes = [notes.trim(), lossNote].filter(Boolean).join(" — ");

      const validConsumables = trackConsumables
        ? consumables
            .filter((c) => c.productId && (Number(c.quantity) || 0) > 0)
            .map((c) => ({
              productId: c.productId,
              warehouseId: c.warehouseId || warehouseId,
              uomId: c.uomId || null,
              quantity: Number(c.quantity),
              expenseAccountCode: c.expenseAccountCode,
              note: c.note.trim() || null,
            }))
        : [];

      const validDirectCosts = trackConsumables
        ? directCosts
            .filter((d) => d.categoryId && (Number(d.amount) || 0) > 0)
            .map((d) => ({
              categoryId: d.categoryId,
              amount: Number(d.amount),
              paymentMethod: d.settlement.method || d.paymentMethod || "cash",
              paymentMethodId: d.settlement.paymentMethodId ?? null,
              cashboxId: d.settlement.cashboxId ?? null,
              bankAccountId: d.settlement.bankAccountId ?? null,
              description: null,
              note: d.note.trim() || null,
            }))
        : [];

      return custodyMillingMulti({
        customerId,
        warehouseId,
        grains: grains
          .filter((g) => g.itemId && ((Number(g.bags) || 0) > 0 || (Number(g.kg) || 0) > 0))
          .map((g) => ({ itemId: g.itemId, bags: Number(g.bags) || 0, kg: Number(g.kg) || 0 })),
        outputs: outputs
          .filter((o) => o.itemId && ((Number(o.bags) || 0) > 0 || (Number(o.kg) || 0) > 0))
          .map((o) => ({ itemId: o.itemId, bags: Number(o.bags) || 0, kg: Number(o.kg) || 0 })),
        notes: combinedNotes || undefined,
        lossKg: actualLossKg,
        idempotencyKey,
        consumables: validConsumables,
        directCosts: validDirectCosts,
      });
    },
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.error(res.message || "تعذر تسجيل الطحن.");
        return;
      }

      const docNumber = res.data ?? "";
      toast.success(
        res.idempotentReplay
          ? `العملية مسجلة مسبقاً — مرجع تشغيل ${docNumber}`
          : docNumber
            ? `تم تسجيل عملية الطحن بنجاح — مرجع تشغيل ${docNumber}`
            : "تم تسجيل عملية الطحن بنجاح.",
      );

      handleResetCounter();
      void qc.invalidateQueries({ queryKey: ["milling"] });
      void qc.invalidateQueries({ queryKey: ["inventory"] });
      void qc.invalidateQueries({ queryKey: ["daily-journal"] });
      void qc.invalidateQueries({ queryKey: ["company-production"] });
      void qc.invalidateQueries({ queryKey: ["expenses"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "خطأ غير متوقع"),
  });

  function handleResetCounter() {
    setGrains([]);
    setOutputs([]);
    setLossKg("");
    setLossBags("");
    setNotes("");
    setConsumables([]);
    setDirectCosts([]);
    setAutoSuggestionDismissed(false);
    setIdempotencyKey(createIdempotencyKey());
    setGrainSearchQuery("");
    setOutputSearchQuery("");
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
        <div className="grid grid-cols-1 gap-2.5 lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:overflow-hidden">
          {/* الجانب الأيمن: العميل والمستودع + الحبوب المستهلكة + النواتج المعبأة (7 أعمدة) */}
          <div className="lg:col-span-7 flex flex-col lg:h-full lg:min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs lg:overflow-hidden">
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
                  onClick={handleResetCounter}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                  title="تفريغ الحقول وبدء عملية جديدة"
                >
                  <RefreshCw className="size-3" />
                  <span className="hidden sm:inline">عملية جديدة</span>
                </button>
              </div>
            </div>

            {/* العميل والمستودع بالأعلى بتصميمهما الأصلي الأنيق */}
            <div className="shrink-0 p-3 pb-2.5 space-y-2 border-b border-border/60 bg-surface/50">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                      autoFocus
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
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-center text-xs text-amber-700 dark:text-amber-300 font-semibold">
                    لا توجد حبوب خام مودعة باسم هذا العميل في هذا المستودع.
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

              {/* ─── 3. المواد التشغيلية المصروفة وعمالة الطحن المباشرة (تظهر فقط عند التفعيل في الإعدادات) ─── */}
              {trackConsumables && consumablesLookups.data && (
                <MillingOperationalCostsSection
                  lookups={consumablesLookups.data}
                  warehouses={warehouses.data ?? []}
                  defaultWarehouseId={warehouseId}
                  currencySymbol={currencySymbol}
                  lang={lang}
                  consumables={consumables}
                  onAddConsumable={handleAddConsumable}
                  onUpdateConsumable={handleUpdateConsumable}
                  onRemoveConsumable={handleRemoveConsumable}
                  directCosts={directCosts}
                  onAddDirectCost={handleAddDirectCost}
                  onUpdateDirectCost={handleUpdateDirectCost}
                  onRemoveDirectCost={handleRemoveDirectCost}
                />
              )}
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

          {/* ─── الجانب الأيسر: سلة ميزان الطحن والتوازن والفاقد وزر الحفظ (5 أعمدة) ─── */}
          <div className="lg:col-span-5 flex flex-col lg:h-full lg:min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs lg:overflow-hidden">
            {/* ترويسة السلة */}
            <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
              <div className="flex items-center gap-2">
                <Scale className="size-4 text-primary" />
                <h3 className="text-xs font-bold text-foreground">
                  ميزان الطحن والتوازن الفيزيائي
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
              {/* بطاقة المعادلة الفيزيائية والمطابقة بتصميم راقٍ وثيم خفيف */}
              <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-3.5 space-y-3 shadow-2xs dark:border-primary/30 dark:bg-primary/[0.08]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="inline-flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-xs">
                      <Sparkles className="size-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-foreground block">
                        معادلة وزن الطحن والتشغيل
                      </span>
                      <span className="text-[10px] font-semibold text-primary">
                        المطابقة: مدخلات = مخرجات + فاقد
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background/80 px-2 py-0.5 text-xs font-bold text-foreground">
                    نسبة الاستخراج: {extractionRate}%
                  </div>
                </div>

                {/* شبكة الأوزان الثلاثية: مدخلات، مخرجات، فاقد */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-amber-500/25 bg-background/90 p-2">
                    <span className="block text-[10px] font-semibold text-muted-foreground mb-0.5">
                      الحبوب المطحونة
                    </span>
                    <strong className="block text-xs font-bold text-amber-700 dark:text-amber-300">
                      {fmtNum(currentMilledKg)}
                    </strong>
                    <span className="text-[9px] text-muted-foreground">
                      كجم ({fmtNum(currentMilledBags)})
                    </span>
                  </div>

                  <div className="rounded-xl border border-emerald-500/25 bg-background/90 p-2">
                    <span className="block text-[10px] font-semibold text-muted-foreground mb-0.5">
                      النواتج المعبأة
                    </span>
                    <strong className="block text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      {fmtNum(totalProducedKg)}
                    </strong>
                    <span className="text-[9px] text-muted-foreground">
                      كجم ({fmtNum(totalProducedBags)})
                    </span>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-background/90 p-2">
                    <span className="block text-[10px] font-semibold text-muted-foreground mb-0.5">
                      الفاقد المقيّد
                    </span>
                    <strong className="block text-xs font-bold text-foreground">
                      {fmtNum(actualLossKg)}
                    </strong>
                    <span className="text-[9px] text-muted-foreground">كجم</span>
                  </div>
                </div>

                {/* شريط حالة المطابقة مع زر الاحتساب السريع */}
                {currentMilledKg > 0 && (
                  <div className="pt-1">
                    {isExactMatch ? (
                      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="size-4 shrink-0" />
                        <span>
                          ✓ ميزان متعادل تماماً: النواتج والفاقد تعادل الحبوب المطحونة بدقة.
                        </span>
                      </div>
                    ) : isRoundedMatch ? (
                      <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2 text-xs font-semibold text-sky-700 dark:text-sky-300">
                        <CheckCircle2 className="size-4 shrink-0" />
                        <span>
                          ✓ مطابقة بتقريب التعبئة: فرق {fmtNum(Math.abs(discrepancyKg))} كجم.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                        <div className="flex items-center justify-between">
                          <span className="font-bold flex items-center gap-1.5">
                            <AlertCircle className="size-3.5 text-amber-600 shrink-0" />
                            فارق غير محتسب: {fmtNum(Math.abs(discrepancyKg))} كجم{" "}
                            {discrepancyKg > 0 ? "(نقص في النواتج)" : "(زيادة نواتج)"}
                          </span>
                        </div>
                        {discrepancyKg > 0 && (
                          <button
                            type="button"
                            onClick={handleAutoFillLossFromDiscrepancy}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700 active:scale-95 transition cursor-pointer shadow-xs"
                          >
                            <Sparkles className="size-3.5" />
                            <span>
                              احتساب الفارق ({fmtNum(discrepancyKg)} كجم) كفاقد تشغيلي تلقائياً
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* بطاقة الفاقد التشغيلي المتطاير بثيم هادئ */}
              <div className="rounded-2xl border border-border/70 bg-surface-2/40 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                    <Scale className="size-3.5 text-amber-600" />
                    <span>الفاقد التشغيلي المتطاير (اختياري)</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoFillLossFromDiscrepancy}
                    disabled={currentMilledKg <= 0 || currentMilledKg <= totalProducedKg}
                    className="text-[10px] font-bold text-amber-600 hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    احتساب تلقائي
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                      عدد الفاقد
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={lossBags}
                      onChange={(e) => handleLossBagsChange(e.target.value.replace(/[^0-9]/g, ""))}
                      placeholder="0"
                      className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-center text-xs font-bold outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                      وزن الفاقد (كجم)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={lossKg}
                      onChange={(e) => setLossKg(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="0.00"
                      className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-center text-xs font-bold text-amber-700 dark:text-amber-300 outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              </div>

              {/* ملاحظات التشغيل الداخلية (قابلة للطي) */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowNotes((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <StickyNote className="size-3 text-muted-foreground" />
                    <span>ملاحظات تشغيل داخلية (اختياري)</span>
                  </span>
                  {notes.trim() ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.2 text-[9px] font-bold text-primary">
                      مُدخل
                    </span>
                  ) : (
                    <span className="text-primary text-[10px]">
                      {showNotes ? "إخفاء ▲" : "إظهار ▼"}
                    </span>
                  )}
                </button>
                {showNotes && (
                  <div className="mt-1.5 animate-in fade-in">
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="مثال: طحن ناعم درجة أولى — آلة الطحن رقم 2"
                      className="h-8 w-full rounded-xl border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-primary"
                    />
                  </div>
                )}
              </div>

              {/* معاينة أرصدة الحبوب المتبقية للعميل بعد الطحن */}
              {customerId && warehouseId && grainBalances.length > 0 && (
                <div className="rounded-2xl border border-border/70 bg-muted/20 p-2.5 space-y-1.5">
                  <span className="text-[10px] font-bold text-muted-foreground block">
                    المتبقي من رصيد العميل بعد هذه العملية:
                  </span>
                  <div className="space-y-1">
                    {grainBalances.map((b) => {
                      const milledLine = grains.find((g) => g.itemId === b.item_id);
                      const milledBags = Number(milledLine?.bags) || 0;
                      const milledKg = Number(milledLine?.kg) || 0;
                      const remBags = Math.max(0, Number(b.bags_balance) - milledBags);
                      const remKg = Math.max(0, Number(b.kg_balance) - milledKg);

                      return (
                        <div
                          key={b.item_id}
                          className="flex items-center justify-between text-[11px] rounded-lg border border-border/60 bg-background px-2 py-1"
                        >
                          <span className="font-semibold text-foreground">{b.name_ar}</span>
                          <span
                            className={cn(
                              "font-bold tabular-nums",
                              remBags > 0
                                ? "text-primary"
                                : "text-muted-foreground line-through opacity-70",
                            )}
                          >
                            {fmtNum(remBags)} ({fmtNum(remKg)} كجم)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* الجزء السفلي المثبت في السلة: ملخص الأوزان وزر الاعتماد */}
            <div className="sticky bottom-0 z-20 shrink-0 space-y-2 rounded-b-2xl border-t border-border/80 bg-card/95 p-3 shadow-[0_-6px_16px_-10px_oklch(0_0_0/0.25)] backdrop-blur lg:static lg:rounded-none lg:bg-card lg:shadow-none">
              {/* بطاقة ملخص الإجماليات */}
              <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">الحبوب المصروفة:</span>
                  <span className="font-bold text-foreground">
                    {fmtNum(currentMilledKg)} كجم ({fmtNum(currentMilledBags)})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">النواتج الجاهزة للتسليم:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {fmtNum(totalProducedKg)} كجم ({fmtNum(totalProducedBags)})
                  </span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-border/50">
                  <span className="font-bold text-foreground">نسبة الاستخراج:</span>
                  <span className="font-black text-primary text-sm">{extractionRate}%</span>
                </div>

                {trackConsumables &&
                  (consumablesSummary.totalEstimatedCost > 0 || directCostsSummary.total > 0) && (
                    <div className="mt-1.5 space-y-1 rounded-lg border border-sky-500/20 bg-sky-500/[0.05] p-2">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                        <Fuel className="size-3 shrink-0" />
                        <span>التكاليف التشغيلية الداخلية (لا تُحمَّل على العميل)</span>
                      </div>
                      {consumablesSummary.totalEstimatedCost > 0 && (
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground">المواد التشغيلية (مخزون):</span>
                          <span className="font-bold text-foreground tabular-nums">
                            {fmtNum(consumablesSummary.totalEstimatedCost)} {currencySymbol}
                          </span>
                        </div>
                      )}
                      {directCostsSummary.total > 0 && (
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground">عمالة وتكاليف مباشرة:</span>
                          <span className="font-bold text-foreground tabular-nums">
                            {fmtNum(directCostsSummary.total)} {currencySymbol}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
              </div>

              {/* تنبيهات التحقق قبل الاعتماد */}
              {overGrainLine && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>الكمية المحددة لبعض الحبوب تتجاوز الرصيد المتاح للعميل!</span>
                </div>
              )}
              {consumablesSummary.blockedLine && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>رصيد المادة التشغيلية غير كافٍ في المستودع والبيع/الصرف بالسالب مغلق!</span>
                </div>
              )}
              {hasFuelConflict && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>
                    لا يمكن تسجيل مصروف وقود يدوي (5352) مع صرف وقود من المخزون في نفس العملية!
                  </span>
                </div>
              )}
              {(consumablesSummary.incompleteLine || directCostsSummary.incompleteLine) && (
                <div className="flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 p-2 text-xs font-semibold text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>يرجى استكمال اختيار الصنف أو التصنيف لكل سطر تكلفة مضاف.</span>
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
                      <span>جارٍ حفظ عملية الطحن وترحيل الأرصدة…</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-5 w-5" />
                      <span>حفظ واعتماد عملية الطحن</span>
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
