/**
 * /milling/delivery — واجهة تسليم منتجات وحبوب الطحن بتصميم نقاط البيع السريع (POS).
 *
 * بدون تمرير للصفحة (Zero-Scroll)، سلة تسليم موحدة في اليسار، شريط بحث ذكي للأصناف
 * المتاحة برصيد العميل، دعم كامل للكيبورد واختصارات سريعة، واحتساب آلي للمتبقي.
 */
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Truck,
  UserPlus,
  Plus,
  Trash2,
  PackageCheck,
  CheckCircle2,
  AlertCircle,
  Building2,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  Check,
  Search,
  X,
  Phone,
  FileText,
  Layers,
  ChevronDown,
  Pencil,
  History,
  ArrowRight,
  Calendar,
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
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { QuickProductDialog } from "@/components/milling/quick-product-dialog";
import { PartyPicker } from "@/components/commerce/party-picker";
import { fetchMillingCustomers, MILLING_CUSTOMERS_QUERY_KEY } from "@/lib/milling/customers";
import { clearMillingHandoff, readMillingHandoff } from "@/lib/milling/handoff";
import { CustomerFormDialog } from "@/components/contacts/customer-form-dialog";
import { useI18n } from "@/lib/i18n";
import { useNegativeCustodySetting } from "@/hooks/use-negative-custody-setting";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { fuzzyMatch } from "@/lib/fuzzy-search";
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
  const currencySymbol = lang === "ar" ? "ر.ي" : "YER";
  const negativeCustody = useNegativeCustodySetting();
  const allowNegativeCustodyDelivery = negativeCustody.data === true;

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

  // شريط البحث في أصناف العميل المتاحة
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlightIndex, setSearchHighlightIndex] = useState(0);

  // مراجع عناصر الإدخال
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchDropdownRef = useRef<HTMLDivElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const bagsInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const kgInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  // حالة معاينة وطباعة الفاتورة الفاخرة
  const [deliveryPrintDoc, setDeliveryPrintDoc] = useState<UnifiedDocumentData | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [deliverySuccess, setDeliverySuccess] = useState<{
    number: string;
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

  // النواتج والحبوب المتاحة للتسليم
  const available = useMemo(() => {
    return effectiveBalances.filter(
      (b) => allowNegativeCustodyDelivery || Number(b.bags_balance) > 0 || Number(b.kg_balance) > 0,
    );
  }, [effectiveBalances, allowNegativeCustodyDelivery]);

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
        setTimeout(() => {
          const el = bagsInputRefs.current.get(0);
          if (el) {
            el.focus();
            el.select();
          }
        }, 80);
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
    const prepared = handoff.lines
      .map((line) => {
        const bal = available.find((b) => b.item_id === line.itemId);
        if (!bal) return null;
        const cap = (value: number, balance: number) =>
          allowNegativeCustodyDelivery ? value : Math.min(value, Math.max(0, balance || 0));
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
    if (prepared.length > 0) {
      setLines(prepared);
      // الكمية المطحونة جاهزة للتسليم؛ يُحدَّد حقل الكمية الأول للمراجعة أو التعديل السريع.
      setTimeout(() => {
        const el = bagsInputRefs.current.get(0) ?? kgInputRefs.current.get(0);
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
    available,
    allowNegativeCustodyDelivery,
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

  // فلترة الأصناف بالبحث التسامحي
  const filteredAvailable = useMemo(() => {
    if (!searchQuery.trim()) return available;
    return available.filter(
      (b) => fuzzyMatch(b.name_ar, searchQuery) || (b.sku && fuzzyMatch(b.sku, searchQuery)),
    );
  }, [available, searchQuery]);

  // إغلاق قائمة البحث عند النقر بالخارج
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        searchDropdownRef.current &&
        !searchDropdownRef.current.contains(event.target as Node) &&
        searchInputRef.current &&
        !searchInputRef.current.contains(event.target as Node)
      ) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // اختيار صنف من البحث أو الشارات
  function handlePickItem(item: CustodyBalance) {
    const existingIdx = lines.findIndex((l) => l.itemId === item.item_id);
    if (existingIdx >= 0) {
      setSearchQuery("");
      setSearchOpen(false);
      const el = bagsInputRefs.current.get(existingIdx);
      if (el) {
        el.focus();
        el.select();
      }
      return;
    }

    const newIdx = lines.length;
    setLines((prev) => [...prev, { itemId: item.item_id, bags: "", kg: "" }]);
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
    setSearchQuery("");
    setSearchOpen(false);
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
          summary.afterBags += Math.max(0, beforeBags - (Number(deliveryLine?.bags) || 0));
          summary.afterKg += Math.max(0, beforeKg - (Number(deliveryLine?.kg) || 0));
          return summary;
        },
        { beforeBags: 0, beforeKg: 0, afterBags: 0, afterKg: 0 },
      ),
    [available, lines],
  );

  // التحقق من تجاوز الكمية المتاحة
  const hasOverdeliver = useMemo(() => {
    if (allowNegativeCustodyDelivery) return false;
    return lines.some((l) => {
      if (!l.itemId) return false;
      const bBags = Number(l.bags) || 0;
      const bKg = Number(l.kg) || 0;
      if (bBags <= 0 && bKg <= 0) return false;
      const b = balanceFor(l.itemId);
      if (!b) return true;
      return bBags > Number(b.bags_balance) + 0.0005 || bKg > Number(b.kg_balance) + 0.0005;
    });
  }, [lines, available, allowNegativeCustodyDelivery]);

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
      void navigate({ to: "/milling/records" });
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
      toast.success(`تم تسجيل التسليم بنجاح — فاتورة تسليم رقم ${docNumber}`);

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
                    to="/milling/records"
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

            {/* شبكة الكاونتر الموحدة: تفاصيل الصرف (يمين) + سلة التسليم والاعتماد (يسار) */}
            <div className="grid grid-cols-1 gap-2.5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_330px] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_350px]">
              {/* الجانب الأيمن (7 أعمدة): العميل والمستودع + بنود التسليم */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة بطاقة التسليم */}
                <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex items-center gap-2">
                    <Truck className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-sm font-bold text-foreground">بيانات تسليم وصرف النواتج</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    {available.length > 0 && (
                      <button
                        type="button"
                        onClick={handleDeliverAllAvailable}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 active:scale-95 transition cursor-pointer"
                      >
                        <Sparkles className="size-3" />
                        <span>تسليم كامل الرصيد المتاح</span>
                      </button>
                    )}
                    {!isEditMode && (
                      <button
                        type="button"
                        onClick={handleResetCounter}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                        title="تفريغ الحقول وبدء عملية جديدة"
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

                  {/* شريط معلومات العميل ورصيده المالي */}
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

                {/* منطقة العمل القابلة للتمرير الداخلي: بنود التسليم */}
                <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  {/* شريط البحث في أرصدة الحبوب ونواتج العميل المتاحة */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Search className="size-3.5 text-primary" />
                        <span>البحث في أصناف الحبوب ونواتج العميل الجاهزة للتسليم</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setQuickItemOpen(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        <Plus className="size-3.5" />
                        <span>إضافة صنف جديد</span>
                      </button>
                    </div>

                    <div className="relative">
                      <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3 text-muted-foreground">
                        <Search className="size-4" />
                      </div>
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={searchQuery}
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
                              Math.min(prev + 1, Math.max(0, filteredAvailable.length - 1)),
                            );
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setSearchHighlightIndex((prev) => Math.max(prev - 1, 0));
                          } else if (e.key === "Enter") {
                            e.preventDefault();
                            if (searchOpen && filteredAvailable.length > 0) {
                              const item =
                                filteredAvailable[searchHighlightIndex] ?? filteredAvailable[0];
                              if (item) handlePickItem(item);
                            }
                          } else if (e.key === "Escape") {
                            setSearchOpen(false);
                          }
                        }}
                        placeholder={
                          !customerId
                            ? "اختر العميل أولاً لعرض أرصدته المتاحة…"
                            : "ابحث باسم الصنف أو ناتج الطحن (اضغط / للتركيز)…"
                        }
                        disabled={!customerId}
                        className="h-10 w-full rounded-xl border border-border bg-background ps-9 pe-16 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50"
                      />
                      <div className="absolute inset-y-0 end-0 flex items-center pe-2 gap-1">
                        <kbd className="hidden sm:inline-block rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                          /
                        </kbd>
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchQuery("");
                              searchInputRef.current?.focus();
                            }}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </div>

                      {/* قائمة نتائج البحث المنسدلة */}
                      {searchOpen && customerId && (
                        <div
                          ref={searchDropdownRef}
                          className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
                        >
                          {filteredAvailable.length === 0 ? (
                            <div className="py-3 text-center text-xs text-muted-foreground">
                              {available.length === 0
                                ? "لا توجد حبوب أو نواتج مسجلة لهذا العميل في هذا المستودع."
                                : "لا توجد نتائج مطابقة لنص البحث."}
                            </div>
                          ) : (
                            filteredAvailable.map((item, idx) => (
                              <button
                                key={item.item_id}
                                type="button"
                                onClick={() => handlePickItem(item)}
                                className={cn(
                                  "flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-xs transition cursor-pointer",
                                  idx === searchHighlightIndex
                                    ? "bg-primary/10 text-primary font-bold"
                                    : "text-foreground hover:bg-muted",
                                )}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={cn(
                                      "size-2 rounded-full",
                                      item.item_class === "RAW_MATERIAL"
                                        ? "bg-amber-500"
                                        : "bg-emerald-500",
                                    )}
                                  />
                                  <span>{item.name_ar}</span>
                                  <span className="text-[10px] text-muted-foreground">
                                    ({item.item_class === "RAW_MATERIAL" ? "حبوب خام" : "ناتج طحن"})
                                  </span>
                                </div>
                                <div className="text-end font-mono text-xs">
                                  <span className="font-bold">{fmtNum(item.bags_balance)}</span>
                                  <span className="ms-1 text-[11px] text-muted-foreground">
                                    ({fmtNum(item.kg_balance)} كجم)
                                  </span>
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>

                    {/* شارات سريعة للأصناف المتاحة برصيد العميل */}
                    {available.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[10px] font-semibold text-muted-foreground me-1">
                          الأصناف المتاحة:
                        </span>
                        {available.slice(0, 8).map((b) => (
                          <button
                            key={b.item_id}
                            type="button"
                            onClick={() => handlePickItem(b)}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer",
                              lines.some((l) => l.itemId === b.item_id)
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "border-border/70 bg-background hover:bg-muted text-foreground",
                            )}
                          >
                            <span>{b.name_ar}</span>
                            <span className="text-[10px] opacity-75 font-mono">
                              ({fmtNum(b.bags_balance)})
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* قائمة بنود التسليم المحددة */}
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-foreground">
                        الأصناف المحددة للتسليم ({lines.length})
                      </h4>
                      {lines.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setLines([])}
                          className="text-[11px] text-muted-foreground hover:text-rose-600 transition"
                        >
                          تفريغ الكل
                        </button>
                      )}
                    </div>

                    {!customerId ? (
                      <div className="rounded-xl border border-dashed border-border/70 p-8 text-center text-xs text-muted-foreground space-y-1">
                        <p className="font-bold text-foreground">يرجى اختيار العميل أولاً</p>
                        <p>حدد العميل لعرض أرصدة الحبوب ونواتج الطحن المتاحة للتسليم.</p>
                      </div>
                    ) : lines.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground space-y-1.5">
                        <div className="grid size-9 mx-auto place-items-center rounded-full bg-muted text-muted-foreground">
                          <PackageCheck className="size-4" />
                        </div>
                        <p className="font-bold text-foreground">لا توجد أصناف محددة للتسليم بعد</p>
                        <p>
                          اضغط على{" "}
                          <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">
                            /
                          </kbd>{" "}
                          للبحث، أو اختر من الشارات السريعة أعلاه، أو انقر "تسليم كامل الرصيد
                          المتاح".
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {lines.map((line, idx) => {
                          const b = balanceFor(line.itemId);
                          const ctxLine = isEditMode
                            ? editContextQuery.data?.lines?.find((cl) => cl.item_id === line.itemId)
                            : undefined;
                          const itemName = b?.name_ar || ctxLine?.item_name || "صنف ناتج";
                          const itemClass = b?.item_class || ctxLine?.item_class || "FINISHED_GOOD";
                          const balBags = Number(b?.bags_balance ?? 0);
                          const balKg = Number(b?.kg_balance ?? 0);
                          const lineBags = Number(line.bags) || 0;
                          const lineKg = Number(line.kg) || 0;
                          const isOverBags =
                            !allowNegativeCustodyDelivery &&
                            lineBags > 0 &&
                            (!b || lineBags > balBags + 0.0005);
                          const isOverKg =
                            !allowNegativeCustodyDelivery &&
                            lineKg > 0 &&
                            (!b || lineKg > balKg + 0.0005);
                          const remBags = Math.max(0, balBags - lineBags);
                          const remKg = Math.max(0, balKg - lineKg);

                          return (
                            <div
                              key={line.itemId || idx}
                              className={cn(
                                "rounded-xl border p-2.5 transition-all shadow-2xs space-y-2",
                                isOverBags || isOverKg
                                  ? "border-rose-500/40 bg-rose-500/[0.04]"
                                  : "border-border/80 bg-background/80 hover:border-primary/40",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="grid size-5.5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-bold text-muted-foreground">
                                    {idx + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-bold text-xs text-foreground truncate">
                                        {itemName}
                                      </span>
                                      <span
                                        className={cn(
                                          "rounded-full px-1.5 py-0.5 text-[9px] font-bold",
                                          itemClass === "RAW_MATERIAL"
                                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                                        )}
                                      >
                                        {itemClass === "RAW_MATERIAL" ? "حبوب خام" : "ناتج طحن"}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <div className="text-end text-[11px] leading-tight text-muted-foreground">
                                    <span>المتاح: </span>
                                    <span className="font-bold font-mono text-foreground">
                                      {fmtNum(balBags)}
                                    </span>
                                    <span className="text-[10px] font-mono ms-1">
                                      ({fmtNum(balKg)} كجم)
                                    </span>
                                  </div>
                                  {b && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeliverAllForLine(idx)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/20 active:scale-95 cursor-pointer"
                                      title="تسليم كامل الرصيد المتاح لهذا الصنف"
                                    >
                                      <Sparkles className="size-3" />
                                      <span>تسليم الكل</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveLine(idx)}
                                    className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 transition cursor-pointer"
                                    title="حذف هذا البند"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 items-center">
                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-muted-foreground block">
                                    العدد المسلّم
                                  </label>
                                  <input
                                    ref={(el) => {
                                      if (el) bagsInputRefs.current.set(idx, el);
                                      else bagsInputRefs.current.delete(idx);
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    value={line.bags}
                                    onChange={(e) => setLineBags(idx, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        kgInputRefs.current.get(idx)?.focus();
                                        kgInputRefs.current.get(idx)?.select();
                                      }
                                    }}
                                    placeholder="0"
                                    className={cn(
                                      "h-9 w-full rounded-xl border bg-background px-3 text-xs font-mono font-bold text-foreground text-center focus:outline-none focus:ring-2 focus:ring-primary/40",
                                      isOverBags
                                        ? "border-rose-500 bg-rose-500/10 text-rose-600"
                                        : "border-border",
                                    )}
                                  />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[10px] font-semibold text-muted-foreground block">
                                    الوزن المسلّم (كجم)
                                  </label>
                                  <input
                                    ref={(el) => {
                                      if (el) kgInputRefs.current.set(idx, el);
                                      else kgInputRefs.current.delete(idx);
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    value={line.kg}
                                    onChange={(e) => setLineKg(idx, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        submitButtonRef.current?.focus();
                                      }
                                    }}
                                    placeholder="0.00"
                                    className={cn(
                                      "h-9 w-full rounded-xl border bg-background px-3 text-xs font-mono font-bold text-foreground text-center focus:outline-none focus:ring-2 focus:ring-primary/40",
                                      isOverKg
                                        ? "border-rose-500 bg-rose-500/10 text-rose-600"
                                        : "border-border",
                                    )}
                                  />
                                </div>

                                <div className="col-span-2 flex items-center justify-between rounded-xl bg-muted/40 px-3 py-2 text-xs border border-border/50">
                                  <span className="text-[11px] text-muted-foreground">
                                    الرصيد المتبقي:
                                  </span>
                                  <span
                                    className={cn(
                                      "font-mono font-bold text-xs",
                                      remBags === 0 && remKg === 0
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-foreground",
                                    )}
                                  >
                                    {fmtNum(remBags)} · {fmtNum(remKg)} كجم
                                    {remBags === 0 && remKg === 0 && (
                                      <span className="ms-1 text-[10px] font-bold text-emerald-600">
                                        (خالص)
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* الجانب الأيسر (5 أعمدة): سلة الصرف وسند التسليم المعتمد */}
              <div className="flex min-w-0 flex-col rounded-2xl border border-border/80 bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden">
                {/* ترويسة السلة */}
                <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
                  <div className="flex items-center gap-2">
                    <PackageCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-sm font-bold text-foreground">سلة الصرف وسند التسليم</h3>
                  </div>
                  {selectedCustomer && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="size-3" />
                      {selectedCustomer.name}
                    </span>
                  )}
                </div>

                {/* محتوى السلة القابل للتمرير */}
                <div className="p-3 space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-3 py-1.5 text-[11px]">
                    <span className="inline-flex items-baseline gap-1 text-muted-foreground">
                      <span>العدد المسلّم:</span>
                      <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                        {fmtNum(totalBags)}
                      </strong>
                      <span>كيس</span>
                    </span>
                    <span className="inline-flex items-baseline gap-1 text-muted-foreground">
                      <span>الوزن:</span>
                      <strong className="font-mono text-foreground">{fmtNum(totalKg)}</strong>
                      <span>كجم</span>
                    </span>
                    <span className="inline-flex items-baseline gap-1 text-muted-foreground">
                      <span>الأصناف:</span>
                      <strong className="font-mono text-primary">{parsedLines.length}</strong>
                    </span>
                  </div>

                  <PosTotalsCard
                    countLabel="أصناف لها رصيد"
                    count={available.length}
                    rows={[
                      {
                        label: "الرصيد قبل التسليم",
                        value: `${fmtNum(balanceSummary.beforeBags)} كيس · ${fmtNum(balanceSummary.beforeKg)} كجم`,
                      },
                      {
                        label: "الكمية المسلّمة",
                        value: `${fmtNum(totalBags)} كيس · ${fmtNum(totalKg)} كجم`,
                      },
                    ]}
                    highlightRows={[
                      {
                        label: "المتبقي بعد التسليم",
                        value: `${fmtNum(balanceSummary.afterBags)} كيس · ${fmtNum(balanceSummary.afterKg)} كجم`,
                      },
                    ]}
                    totalLabel="ملخص الأرصدة"
                    total=""
                    showTotal={false}
                  />

                  {/* تنبيه الصرف بالسالب إن كان مفعّلاً */}
                  {allowNegativeCustodyDelivery && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                      تسليم الحبوب بالسالب مفعّل. أي كمية تتجاوز الرصيد المتاح ستُسجّل كعجز على حساب
                      العميل.
                    </div>
                  )}

                  <details className="group rounded-xl border border-border/70 bg-surface-2/30">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 text-xs font-semibold text-foreground">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Layers className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate">تفاصيل الرصيد قبل وبعد التسليم</span>
                        <span className="shrink-0 text-[10px] font-normal text-muted-foreground">
                          {available.length} صنف
                        </span>
                      </span>
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                    </summary>

                    {available.length === 0 ? (
                      <div className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground">
                        {!customerId
                          ? "اختر العميل لعرض حركة الحبوب والنواتج"
                          : "لا توجد حبوب أو نواتج مسجلة لهذا العميل"}
                      </div>
                    ) : (
                      <div className="max-h-44 space-y-1 overflow-y-auto border-t border-border/60 p-2">
                        {available.map((b) => {
                          const deliveredLine = lines.find((l) => l.itemId === b.item_id);
                          const delBags = Number(deliveredLine?.bags) || 0;
                          const delKg = Number(deliveredLine?.kg) || 0;
                          const remBags = Math.max(0, Number(b.bags_balance) - delBags);
                          const remKg = Math.max(0, Number(b.kg_balance) - delKg);
                          const isDelivering = delBags > 0 || delKg > 0;

                          return (
                            <div
                              key={b.item_id}
                              className={cn(
                                "rounded-lg border px-2 py-1.5 text-xs transition",
                                isDelivering
                                  ? "border-emerald-500/30 bg-emerald-500/[0.05]"
                                  : "border-border/60 bg-background/50",
                              )}
                            >
                              <div className="flex items-center justify-between font-semibold">
                                <span className="text-foreground text-[11px] truncate">
                                  {b.name_ar}
                                </span>
                                {isDelivering ? (
                                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                    جاري الصرف
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-muted-foreground">
                                    لم يُحدد
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] text-muted-foreground">
                                <div>
                                  <span>السابق: </span>
                                  <span className="font-mono font-bold text-foreground">
                                    {fmtNum(b.bags_balance)}
                                  </span>
                                </div>
                                <div>
                                  <span>المسلّم: </span>
                                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                    {fmtNum(delBags)}
                                  </span>
                                </div>
                                <div>
                                  <span>المتبقي: </span>
                                  <span className="font-mono font-bold text-foreground">
                                    {fmtNum(remBags)}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </details>

                  {/* تاريخ السند وملاحظات التسليم */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <Calendar className="size-3 text-muted-foreground" />
                        <span>تاريخ السند</span>
                      </label>
                      <input
                        type="date"
                        value={documentDate}
                        onChange={(e) => setDocumentDate(e.target.value)}
                        aria-label="تاريخ سند التسليم"
                        className="h-9 w-full rounded-xl border border-border bg-background px-2.5 text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                        <FileText className="size-3 text-muted-foreground" />
                        <span>ملاحظات التسليم (اختياري)</span>
                      </label>
                      <textarea
                        rows={1}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="مثال: تسليم كامل الكمية، أو دفعة أولى…"
                        className="h-9 w-full rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
                      />
                    </div>
                  </div>

                  {/* بطاقة توثيق السند والاعتماد */}
                  <div className="flex items-start gap-2 rounded-xl bg-muted/40 p-2.5 text-[11px] text-muted-foreground border border-border/50">
                    <ShieldCheck className="size-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">
                      سند تسليم رسمي موثق ومطابق لنظام الحسابات وأرصدة العميل. يُطبع حرارياً ومتاح
                      للإرسال عبر واتساب فوراً.
                    </span>
                  </div>
                </div>

                {/* شريط الإجراءات الثابت بالأسفل مع زر الاعتماد */}
                <div className="sticky bottom-0 z-20 shrink-0 space-y-2 rounded-b-2xl border-t border-border/70 bg-card/95 p-3 shadow-[0_-6px_16px_-10px_oklch(0_0_0/0.25)] backdrop-blur lg:static lg:rounded-none lg:bg-surface/50 lg:shadow-none">
                  <button
                    ref={submitButtonRef}
                    type="button"
                    disabled={!canSubmit || submit.isPending || editMutation.isPending}
                    onClick={handlePrimarySubmit}
                    className={cn(
                      "w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 px-4 text-sm font-black text-white shadow-md transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer focus:outline-none focus:ring-4 focus:ring-sky-400/60 focus:bg-sky-600 focus:shadow-lg focus:scale-[1.01]",
                      isEditMode
                        ? "bg-amber-600 hover:bg-amber-700"
                        : "bg-emerald-600 hover:bg-emerald-700",
                    )}
                  >
                    {submit.isPending || editMutation.isPending ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        <span>
                          {isEditMode
                            ? "جارٍ حفظ التعديل وتحديث الأرصدة…"
                            : "جارٍ تسجيل الصرف وإصدار السند…"}
                        </span>
                      </>
                    ) : isEditMode ? (
                      <>
                        <Pencil className="h-4 w-4" />
                        <span>مراجعة واعتماد تعديل سند التسليم (Ctrl+Enter)</span>
                      </>
                    ) : (
                      <>
                        <Check className="h-5 w-5" />
                        <span>تأكيد التسليم وإصدار السند (Ctrl+Enter)</span>
                      </>
                    )}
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
                    balance: Number(deliverySuccess.customer.balance ?? 0),
                  }
                : null
            }
            eventType="milling_document_share"
            millingContext={{
              stage: "delivery",
              ticketNumber: deliverySuccess.number,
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
