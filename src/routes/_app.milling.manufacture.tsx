import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  ClipboardList,
  Coins,
  Factory,
  History,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Trash2,
  Warehouse as WarehouseIcon,
  Wheat,
  X,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { fuzzyMatch } from "@/lib/fuzzy-search";
import { cn } from "@/lib/utils";
import {
  MillingField,
  MillingInput,
  MillingPanel,
  MillingSectionTitle,
  MillingSelect,
  fmtNum,
} from "@/components/milling/milling-ui";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { QuantityInput } from "@/components/ui/quantity-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { QuickProductionExpenseDialog } from "@/components/expenses/quick-production-expense-dialog";
import { ExpenseCategoryPicker } from "@/components/expenses/expense-category-picker";
import { InvoiceEditConfirmDialog } from "@/components/invoices/invoice-edit-confirm-dialog";
import { InvoiceRevisionsDrawer } from "@/components/invoices/invoice-revisions-drawer";
import { useExpenseLookups } from "@/hooks/use-expenses";
import {
  pickDefaultFuel,
  roundQty,
  useFuelProducts,
  useMillingCostsSettings,
} from "@/hooks/use-milling-costs-settings";
import { expenseKeys } from "@/lib/expenses/query-keys";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { PosTotalsCard } from "@/components/commerce/pos-totals-card";
import { InvoiceProductFinder } from "@/components/sales/invoice-product-finder";
import { useProductCatalogRealtime } from "@/hooks/use-product-catalog";
import { useRealtimeSubscription } from "@/domains/realtime/realtime-subscriptions";
import type { SellableProduct } from "@/lib/sales-invoice";
import { ProductionLinesGrid } from "@/components/production/production-lines-grid";
import { MillingOperationCosts } from "@/components/milling/milling-operation-costs";
import type { PosTotalsRow } from "@/components/commerce/pos-totals-card";
import {
  createAndPostProductionOrder,
  getProductionOrderEditContext,
  loadProductionBatches,
  loadProductionExpenseSources,
  loadProductionLookups,
  updateProductionOrder,
  type ProductionDirectCostInput,
  type ProductionExpenseInput,
  type ProductionExpenseSource,
  type ProductionLossInput,
  type ProductionMaterialInput,
  type ProductionOutputInput,
  type ProductionProduct,
} from "@/lib/production/production-orders";
import { useToastMessage } from "@/hooks/use-toast-message";

/*
 * المسار القديم /milling/manufacture أصبح تحويلًا توافقيًا إلى الوحدة
 * المستقلة /production (فصل الإنتاج عن المطحنة). مكوّن الشاشة يبقى مُصدَّرًا
 * من هنا ويُقدَّم فعليًا عبر _app.production.tsx — بنفس الصلاحيات والوحدة.
 */
export const Route = createFileRoute("/_app/milling/manufacture")({
  head: () => ({ meta: [{ title: "التصنيع والإنتاج — فورتكس ERP" }] }),
  beforeLoad: () => {
    throw redirect({ to: "/production" });
  },
});

type MaterialDraft = { productId: string; quantity: string; uomId: string; batchId: string };
type OutputDraft = {
  productId: string;
  quantity: string;
  uomId: string;
  batchNumber: string;
  expiryDate: string;
};
type ExpenseDraft = { expenseLineId: string; amount: string; basis: string; note: string };
type DirectCostDraft = {
  categoryId: string;
  amount: string;
  paymentMethod: string;
  settlement: PaymentSettlementSelection;
  note: string;
  /** سطر أجور العمالة التلقائي: يتبع عدد الأكياس حتى يُعدَّل مبلغه يدوياً. */
  autoLabor?: boolean;
};
type LossDraft = {
  type: "NORMAL" | "ABNORMAL";
  quantity: string;
  /** وحدة كتلة للفاقد المقاس بالوزن. */
  uomId: string;
  /** فاقد عددي بوحدة الصنف: عند اختيار ناتج يُطلب أن تكون الكمية بوحدته. */
  productId: string;
  reason: string;
};

const blankMaterial = (): MaterialDraft => ({
  productId: "",
  quantity: "",
  uomId: "",
  batchId: "",
});
const blankOutput = (): OutputDraft => ({
  productId: "",
  quantity: "",
  uomId: "",
  batchNumber: "",
  expiryDate: "",
});
const blankDirectCost = (defaultCategoryId = ""): DirectCostDraft => ({
  categoryId: defaultCategoryId,
  amount: "",
  paymentMethod: "cash",
  settlement: { method: "cash", paymentMethodId: "cash" },
  note: "",
});
const localDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const rowControlInputClass =
  "h-11 rounded-xl border border-border/80 bg-surface text-sm shadow-none hover:border-border focus:border-primary/60 focus:bg-surface focus:ring-2 focus:ring-primary/20";
const rowSelectClass =
  "h-11 rounded-xl border border-border/80 bg-surface text-xs font-medium hover:border-border focus:border-primary/60 focus:ring-2 focus:ring-primary/20";

export function CompanyProductionPage({ editOrderId }: { editOrderId?: string } = {}) {
  const navigate = useNavigate();
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const qc = useQueryClient();
  const db = supabase as any;
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const canEditProduction = hasRole("owner") || hasRole("manager") || hasRole("accountant");
  const canDirectPostCosts =
    hasRole("owner") ||
    hasRole("manager") ||
    isPlatformSuperadmin ||
    (Boolean(editOrderId) && canEditProduction);
  const isEditMode = Boolean(editOrderId);
  const { currencySymbol } = useCompanyCurrency();
  const expenseLookups = useExpenseLookups();
  const query = useQuery({
    queryKey: ["company-production"],
    queryFn: loadProductionLookups,
    staleTime: 60_000,
  });
  /*
   * تحديث لحظي لباحث المواد والنواتج: تغيّر صنف أو سعر أو وحدة، أو أي حركة
   * مخزون (بيع من نقطة بيع، شراء، تسوية)، يحدّث القوائم والأرصدة دون إعادة فتح
   * الشاشة. مدير Realtime يجمع الأحداث المتلاحقة في طلب واحد.
   */
  useProductCatalogRealtime(["company-production"]);
  useRealtimeSubscription({
    domain: "production",
    table: "inventory",
    queryKeys: [["company-production"]],
    mode: "invalidate",
  });
  /* بنود المصروفات المؤهلة في استعلام مستقل خفيف — إضافة مصروف لا تعيد جلب كل الشاشة. */
  const expenseSourcesQuery = useQuery({
    queryKey: ["company-production-expense-sources"],
    queryFn: loadProductionExpenseSources,
    staleTime: 15_000,
  });
  const editContextQuery = useQuery({
    queryKey: ["production-order-edit-context", editOrderId],
    queryFn: () => getProductionOrderEditContext(editOrderId!),
    enabled: Boolean(editOrderId && canEditProduction),
    retry: 1,
  });
  const data = query.data;
  const expenseData = expenseSourcesQuery.data;
  const editContext = editContextQuery.data;

  const [warehouseId, setWarehouseId] = useState("");
  const [productionDate, setProductionDate] = useState(localDate);
  const [notes, setNotes] = useState("");
  const [materials, setMaterials] = useState<MaterialDraft[]>([]);
  const [outputs, setOutputs] = useState<OutputDraft[]>([]);
  const [directCosts, setDirectCosts] = useState<DirectCostDraft[]>([]);
  const [expenses, setExpenses] = useState<ExpenseDraft[]>([]);
  const [losses, setLosses] = useState<LossDraft[]>([]);
  const [quickExpenseOpen, setQuickExpenseOpen] = useState(false);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [editConfirmOpen, setEditConfirmOpen] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const hydratedKeyRef = useRef<string | null>(null);

  // شريط البحث عن المواد المصروفة والنواتج (نفس تجربة الطحن والاستلام)
  // باحث الأصناف الموحّد (نفس مكوّن فاتورة المبيعات) للمواد المصروفة والنواتج
  const materialSearchInputRef = useRef<HTMLInputElement | null>(null);
  const outputSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [focusMaterialKey, setFocusMaterialKey] = useState<string | null>(null);
  const [focusMaterialRequest, setFocusMaterialRequest] = useState(0);
  const [focusOutputKey, setFocusOutputKey] = useState<string | null>(null);
  const [focusOutputRequest, setFocusOutputRequest] = useState(0);

  /**
   * مرجع زر الترحيل: يسمح لسلسلة Enter (منتج ← تكلفة ← زر الإنتاج) أن تنتهي
   * عند زر الترحيل بدل أن تختفي في حقل لا علاقة له. مثل الشاشات الأخرى
   * (milling / delivery) حيث ينتقل Enter من آخر سطر إلى زر الحفظ.
   */
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);

  // تصنيفات تكاليف الإنتاج المؤهلة مرتبة ومزالة التكرار
  const eligibleCostCategories = useMemo(() => {
    const raw = (expenseLookups.data?.categories ?? [])
      .filter(
        (c) =>
          c.is_active &&
          c.account_costing_scope === "MANUFACTURING" &&
          ["5251", "5252", "5253"].includes(c.account_code ?? "") &&
          c.account_id,
      )
      .sort((a, b) => (a.account_code || "").localeCompare(b.account_code || ""));

    const seen = new Set<string>();
    const list: typeof raw = [];
    for (const cat of raw) {
      const code = (cat.account_code || "").trim();
      const accId = (cat.account_id || "").trim();
      const key = code ? `code_${code}` : accId ? `acc_${accId}` : cat.id;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cat);
      }
    }
    return list;
  }, [expenseLookups.data?.categories]);

  useEffect(() => {
    if (!data || isEditMode) return;
    if (!warehouseId)
      setWarehouseId(data.warehouses.find((w) => w.is_default)?.id ?? data.warehouses[0]?.id ?? "");
  }, [data, warehouseId, isEditMode]);

  /* ── التعبئة التلقائية لتكاليف التشغيلة (ديزل + أجور عمالة مباشرة) ──
   * - العمالة: سطر تكلفة مباشرة على 5251 بالقيمة الافتراضية من الإعدادات (100).
   * - الديزل: صنف مخزني، فيُصرف كمادة من المخزون (يدخل تكلفة التشغيلة عبر 1312)
   *   لا كمصروف نقدي، وكميته = أكياس المواد الخام × معدل الإنتاج (لتر/كيس).
   * كلاهما يبقى قابلاً للتعديل أو الحذف، ولا يُطبّق في وضع التعديل. */
  const costsSettings = useMillingCostsSettings();
  const fuelProducts = useFuelProducts(warehouseId);
  const laborSeeded = useRef(false);
  /** صنف الديزل المختار في بطاقة الديزل (قبل إدخال كمية له). */
  const [dieselPickId, setDieselPickId] = useState("");
  const dieselEnabled = costsSettings.data?.enabled !== false;

  /* أصناف الوقود (ديزل…) تُدار من بطاقة الديزل في السلة لا من جدول المواد،
   * لكنها تبقى سطراً مصروفاً من المخزون داخل materials عند الترحيل (1312). */
  const fuelIds = useMemo(
    () => new Set(fuelProducts.items.map((f) => f.id).filter(Boolean)),
    [fuelProducts.items],
  );
  const isFuelLine = useCallback(
    (productId: string) => Boolean(productId) && fuelIds.has(productId),
    [fuelIds],
  );

  /**
   * عدد وحدات المواد الأولية = مجموع الكميات المُدخلة لأصناف «مادة خام» كما هي
   * (كيس أو قطعة أو أي وحدة — لا فرق، المهم الكمية). يُستثنى منها الديزل/الوقود
   * ومواد التعبئة والتغليف (شوالات، جواني، أكياس) حسب دور الصنف لا اسمه.
   * هذا العدد هو أساس احتساب الديزل (× معدل الإعدادات 0.7) وأجور العمالة.
   */
  const rawUnitsCount = useMemo(() => {
    const byId = new Map((data?.products ?? []).map((p) => [p.id, p]));
    const total = materials.reduce((sum, line) => {
      const product = byId.get(line.productId);
      if (!product || product.item_class !== "RAW_MATERIAL" || fuelIds.has(product.id)) return sum;
      return sum + Math.max(0, Number(line.quantity) || 0);
    }, 0);
    return Math.round(total * 1000) / 1000;
  }, [materials, data?.products, fuelIds]);

  const dieselLine = materials.find((m) => isFuelLine(m.productId));
  const dieselCardValue = useMemo(
    () => ({
      dieselProductId: dieselLine?.productId || dieselPickId,
      dieselQuantity: dieselLine?.quantity ?? "",
      directLaborCost: "",
    }),
    [dieselLine?.productId, dieselLine?.quantity, dieselPickId],
  );
  const handleDieselChange = useCallback(
    (next: { dieselProductId: string; dieselQuantity: string }) => {
      setDieselPickId(next.dieselProductId);
      const qty = Number(next.dieselQuantity) || 0;
      setMaterials((current) => {
        const idx = current.findIndex((m) => fuelIds.has(m.productId));
        if (!next.dieselProductId || qty <= 0) {
          return idx >= 0 ? current.filter((_, i) => i !== idx) : current;
        }
        if (idx < 0) {
          return [
            ...current,
            {
              productId: next.dieselProductId,
              quantity: next.dieselQuantity,
              uomId: "",
              batchId: "",
            },
          ];
        }
        const prev = current[idx];
        if (prev.productId === next.dieselProductId && prev.quantity === next.dieselQuantity)
          return current;
        return current.map((m, i) =>
          i === idx
            ? {
                ...m,
                productId: next.dieselProductId,
                quantity: next.dieselQuantity,
                uomId: prev.productId === next.dieselProductId ? m.uomId : "",
                batchId: prev.productId === next.dieselProductId ? m.batchId : "",
              }
            : m,
        );
      });
    },
    [fuelIds],
  );

  /* أجور العمالة المباشرة = عدد وحدات المواد الأولية × أجر الوحدة (الافتراضي 100).
   * يُنشأ السطر مرة واحدة، ثم يتبع مبلغه العدد حتى يعدّله المستخدم يدوياً. */
  const laborPerBag = costsSettings.data?.productionLaborDefault ?? 0;
  const autoLaborAmount =
    laborPerBag > 0 && rawUnitsCount > 0 ? Math.round(rawUnitsCount * laborPerBag * 100) / 100 : 0;
  useEffect(() => {
    if (isEditMode || !canDirectPostCosts) return;
    if (!costsSettings.isSuccess || costsSettings.data.enabled === false) return;
    const laborCategory = eligibleCostCategories.find((c) => c.account_code === "5251");
    if (!laborCategory || !(laborPerBag > 0)) return;
    setDirectCosts((current) => {
      const idx = current.findIndex((line) => line.autoLabor);
      const amount = autoLaborAmount > 0 ? String(autoLaborAmount) : "";
      if (idx >= 0) {
        if (current[idx].amount === amount) return current;
        return current.map((line, i) => (i === idx ? { ...line, amount } : line));
      }
      if (laborSeeded.current || current.length > 0) return current;
      laborSeeded.current = true;
      return [
        {
          ...blankDirectCost(laborCategory.id),
          amount,
          note: "أجور عمالة مباشرة",
          autoLabor: true,
        },
      ];
    });
  }, [
    isEditMode,
    canDirectPostCosts,
    costsSettings.isSuccess,
    costsSettings.data,
    eligibleCostCategories,
    laborPerBag,
    autoLaborAmount,
  ]);

  const products = data?.products ?? [];
  /* دفعات المستودع المختار فقط — استعلام مستقل يعاد عند تغيير المستودع. */
  const batchesQuery = useQuery({
    queryKey: ["company-production-batches", warehouseId],
    queryFn: () => loadProductionBatches(warehouseId),
    enabled: Boolean(warehouseId),
    staleTime: 30_000,
  });
  const warehouseBatches = useMemo(() => batchesQuery.data ?? [], [batchesQuery.data]);
  const materialProducts = products.filter(
    (product) =>
      ["RAW_MATERIAL", "PACKAGING"].includes(product.item_class ?? "") &&
      product.item_nature !== "SERVICE" &&
      product.inventory_policy === "TRACKED" &&
      !product.is_custody_item &&
      // الديزل/الوقود يُصرف من بطاقة الديزل المستقلة في السلة.
      !(dieselEnabled && fuelIds.has(product.id)),
  );
  // السياسة المطبقة في الخادم (9918 production_allocate_joint_cost/complete_production_order):
  // الناتج التام مخزني مملوك، والناتج الجانبي يشترط قابلية البيع (تكلفته لا تُعطى
  // بلا سعر بيع). المنتج التام غير القابل للبيع صالح كناتج — كان يُخفى من القائمة
  // فيصطدم المستخدم برسالة رفض رغم أن الصنف صحيح.
  const outputProducts = products.filter(
    (product) =>
      product.inventory_policy === "TRACKED" &&
      !product.is_custody_item &&
      product.item_nature !== "SERVICE" &&
      (product.item_class === "FINISHED_GOOD" ||
        (product.item_class === "BY_PRODUCT" && product.is_sellable === true)),
  );
  const massUnits = useMemo(
    () => data?.units.filter((u) => u.dimension_code === "MASS") ?? [],
    [data?.units],
  );
  const kiloUnit =
    massUnits.find((u) => ["kg", "كجم", "كيلوجرام"].includes(u.short_name.toLowerCase())) ??
    massUnits[0];
  const unitById = useMemo(
    () => new Map((data?.units ?? []).map((unit) => [unit.id, unit])),
    [data?.units],
  );

  const getUomChoices = (product: ProductionProduct | undefined) => {
    if (!product || !data) return [];
    const baseId = product.base_uom_id ?? product.unit_id;
    const allowed = product.uoms.filter((u) => u.is_active);
    if (allowed.length) {
      return allowed.map((uom) => ({
        id: uom.unit_id,
        factor: Number(uom.factor_to_base),
        label: unitLabel(unitById.get(uom.unit_id)),
        isBase: uom.is_base,
      }));
    }
    const baseUnit = baseId ? unitById.get(baseId) : undefined;
    return [{ id: baseId ?? "", factor: 1, label: unitLabel(baseUnit), isBase: true }];
  };

  const unitLabel = (unit?: { name_ar: string | null; short_name: string } | null) =>
    unit?.name_ar || unit?.short_name || "وحدة الأساس";
  const selectedUom = (product: ProductionProduct | undefined, uomId: string) => {
    const choices = getUomChoices(product);
    return (
      choices.find((choice) => choice.id === uomId) ??
      choices.find((choice) => choice.isBase) ??
      choices[0]
    );
  };
  const editMaterialCreditByProduct = useMemo(() => {
    const map = new Map<string, number>();
    if (!editContext || warehouseId !== editContext.order.warehouse_id) return map;
    for (const m of editContext.materials ?? []) {
      map.set(m.product_id, (map.get(m.product_id) ?? 0) + Number(m.base_quantity || 0));
    }
    return map;
  }, [editContext, warehouseId]);

  const availableQuantity = useCallback(
    (productId: string) => {
      if (!data || !warehouseId) return 0;
      const inventory = data.inventory.find(
        (i) => i.product_id === productId && i.warehouse_id === warehouseId,
      );
      return Number(inventory?.quantity ?? 0) + (editMaterialCreditByProduct.get(productId) ?? 0);
    },
    [data, warehouseId, editMaterialCreditByProduct],
  );
  const availableBatches = useCallback(
    (productId: string) => {
      const base = warehouseBatches.filter(
        (batch) => batch.product_id === productId && batch.warehouse_id === warehouseId,
      );
      if (!editContext || warehouseId !== editContext.order.warehouse_id) return base;
      const merged = new Map(base.map((b) => [b.id, { ...b }]));
      for (const m of editContext.materials ?? []) {
        if (m.product_id !== productId) continue;
        for (const b of m.batches ?? []) {
          const prev = merged.get(b.batch_id);
          if (prev) {
            prev.quantity = Number(prev.quantity) + Number(b.base_quantity || 0);
          } else {
            merged.set(b.batch_id, {
              id: b.batch_id,
              product_id: productId,
              warehouse_id: warehouseId,
              batch_number: b.batch_number,
              expiry_date: b.expiry_date,
              quantity: Number(b.current_quantity || 0) + Number(b.base_quantity || 0),
              created_at: "",
            });
          }
        }
      }
      return Array.from(merged.values());
    },
    [warehouseBatches, warehouseId, editContext],
  );

  // تعبئة حقول التشغيلة عند فتحها في وضع التعديل
  useEffect(() => {
    if (!editOrderId) {
      hydratedKeyRef.current = null;
      return;
    }
    if (!editContext || !data) return;
    const revKey = `${editOrderId}:v${editContext.order.revision_count}`;
    if (hydratedKeyRef.current === revKey) return;
    hydratedKeyRef.current = revKey;

    setWarehouseId(editContext.order.warehouse_id);
    setProductionDate(String(editContext.order.production_date ?? "").slice(0, 10) || localDate());
    setNotes(editContext.order.notes ?? "");

    setMaterials(
      (editContext.materials ?? []).map((m) => ({
        productId: m.product_id,
        quantity: String(Number(m.entered_quantity)),
        uomId: m.uom_id ?? m.base_uom_id ?? "",
        batchId: m.batches?.length === 1 ? m.batches[0].batch_id : "",
      })),
    );

    setOutputs(
      (editContext.outputs ?? []).map((o) => ({
        productId: o.product_id,
        quantity: String(Number(o.entered_quantity)),
        uomId: o.uom_id ?? o.base_uom_id ?? "",
        batchNumber: o.batch_number ?? "",
        expiryDate: o.expiry_date ? String(o.expiry_date).slice(0, 10) : "",
      })),
    );

    const loadedDirectCosts: DirectCostDraft[] = [];
    const loadedExpenses: ExpenseDraft[] = [];
    for (const alloc of editContext.allocations ?? []) {
      if (alloc.is_direct_cost) {
        const method = alloc.payment_method || "cash";
        loadedDirectCosts.push({
          categoryId: alloc.category_id ?? "",
          amount: String(Number(alloc.amount)),
          paymentMethod: method,
          settlement: {
            method,
            paymentMethodId: alloc.payment_method_id || method,
            cashboxId: alloc.cashbox_id || undefined,
            bankAccountId: alloc.bank_account_id || undefined,
          },
          note: alloc.note ?? "",
        });
      } else {
        loadedExpenses.push({
          expenseLineId: alloc.expense_line_id,
          amount: String(Number(alloc.amount)),
          basis: alloc.allocation_basis || "تحميل مباشر على التشغيلة",
          note: alloc.note ?? "",
        });
      }
    }
    setDirectCosts(loadedDirectCosts);
    setExpenses(loadedExpenses);

    setLosses(
      (editContext.losses ?? []).map((l) => {
        const isMass = l.uom_id ? massUnits.some((u) => u.id === l.uom_id) : true;
        const matchingOutput =
          !isMass && l.uom_id
            ? editContext.outputs?.find((o) => (o.uom_id ?? o.base_uom_id) === l.uom_id)
            : undefined;
        return {
          type: l.loss_type,
          quantity: String(Number(l.quantity)),
          uomId: isMass
            ? (l.uom_id ?? kiloUnit?.id ?? "")
            : (kiloUnit?.id ?? massUnits[0]?.id ?? ""),
          productId: matchingOutput?.product_id ?? "",
          reason: l.reason ?? "",
        };
      }),
    );
  }, [editOrderId, editContext, data, kiloUnit?.id, massUnits]);

  const selectedProducts = materials.map((line) => products.find((p) => p.id === line.productId));
  const selectedOutputs = outputs.map((line) => products.find((p) => p.id === line.productId));
  const estimatedMaterialMass = materials.reduce((sum, line, index) => {
    const product = selectedProducts[index];
    const qty = Number(line.quantity) || 0;
    // الكتلة للمواد الأولية فقط: لا يدخل فيها الديزل ولا مواد التعبئة والتغليف.
    if (!product || qty <= 0) return sum;
    if (product.item_class !== "RAW_MATERIAL" || fuelIds.has(product.id)) return sum;
    const uom = selectedUom(product, line.uomId);
    const baseQty = qty * Number(uom?.factor ?? 1);
    const baseUnit = unitById.get(product.base_uom_id ?? product.unit_id ?? "");
    const kg =
      baseUnit?.dimension_code === "MASS" && baseUnit.factor_to_reference
        ? (baseQty * Number(baseUnit.factor_to_reference)) /
          Number(kiloUnit?.factor_to_reference ?? 1000)
        : product.package_weight_kg
          ? baseQty * Number(product.package_weight_kg)
          : null;
    return kg === null ? Number.NaN : sum + kg;
  }, 0);
  const estimatedOutputMass = outputs.reduce((sum, line, index) => {
    const product = selectedOutputs[index];
    const qty = Number(line.quantity) || 0;
    if (!product || qty <= 0) return sum;
    const uom = selectedUom(product, line.uomId);
    const baseQty = qty * Number(uom?.factor ?? 1);
    const baseUnit = unitById.get(product.base_uom_id ?? product.unit_id ?? "");
    const kg =
      baseUnit?.dimension_code === "MASS" && baseUnit.factor_to_reference
        ? (baseQty * Number(baseUnit.factor_to_reference)) /
          Number(kiloUnit?.factor_to_reference ?? 1000)
        : product.package_weight_kg
          ? baseQty * Number(product.package_weight_kg)
          : null;
    return kg === null ? Number.NaN : sum + kg;
  }, 0);

  const materialUnitCost = useCallback(
    (product: ProductionProduct | undefined): number => {
      if (!product || !warehouseId) return Number(product?.cost_price ?? 0) || 0;
      const layer = (data?.costLayers ?? []).find(
        (cl) => cl.product_id === product.id && cl.warehouse_id === warehouseId,
      );
      if (layer && Number(layer.quantity) > 0 && Number(layer.total_value) > 0) {
        return Number(layer.total_value) / Number(layer.quantity);
      }
      return Number(product.cost_price ?? 0) || 0;
    },
    [data?.costLayers, warehouseId],
  );

  const estimatedMaterialCost = materials.reduce((sum, line, index) => {
    const product = selectedProducts[index];
    const qty = Number(line.quantity) || 0;
    if (!product || qty <= 0) return sum;
    const uom = selectedUom(product, line.uomId);
    const baseQty = qty * Number(uom?.factor ?? 1);
    return sum + baseQty * materialUnitCost(product);
  }, 0);

  /** تكلفة الديزل التقديرية (تُعرض منفصلة في السلة، وهي جزء من تكلفة المواد المصروفة). */
  const estimatedDieselCost = materials.reduce((sum, line, index) => {
    const product = selectedProducts[index];
    const qty = Number(line.quantity) || 0;
    if (!product || qty <= 0 || !fuelIds.has(product.id)) return sum;
    const uom = selectedUom(product, line.uomId);
    return sum + qty * Number(uom?.factor ?? 1) * materialUnitCost(product);
  }, 0);
  const visibleMaterialCount = materials.filter((m) => !isFuelLine(m.productId)).length;

  const estimatedLossMass = losses.reduce((sum, line) => {
    const qty = Number(line.quantity) || 0;
    if (qty <= 0) return sum;
    if (line.productId) {
      const product = products.find((p) => p.id === line.productId);
      if (!product) return sum;
      const baseUnit = unitById.get(product.base_uom_id ?? product.unit_id ?? "");
      const kg =
        baseUnit?.dimension_code === "MASS" && baseUnit.factor_to_reference
          ? (qty * Number(baseUnit.factor_to_reference)) /
            Number(kiloUnit?.factor_to_reference ?? 1000)
          : product.package_weight_kg
            ? qty * Number(product.package_weight_kg)
            : 0;
      return sum + kg;
    }
    const unit = unitById.get(line.uomId);
    if (unit?.dimension_code === "MASS" && unit.factor_to_reference) {
      return (
        sum +
        (qty * Number(unit.factor_to_reference)) / Number(kiloUnit?.factor_to_reference ?? 1000)
      );
    }
    return sum;
  }, 0);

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
          if (visibleMaterialCount === 0) {
            materialSearchInputRef.current?.focus();
            materialSearchInputRef.current?.select();
          } else {
            outputSearchInputRef.current?.focus();
            outputSearchInputRef.current?.select();
          }
        }
      }
    }
    window.addEventListener("keydown", handleSlashKey);
    return () => window.removeEventListener("keydown", handleSlashKey);
  }, [visibleMaterialCount]);

  const materialLineKey = (productId: string, index: number) => `m:${productId}:${index}`;
  const outputLineKey = (productId: string, index: number) => `o:${productId}:${index}`;

  const handlePickMaterial = (product: ProductionProduct) => {
    const existingIdx = materials.findIndex((m) => m.productId === product.id);
    if (existingIdx >= 0) {
      setFocusMaterialKey(materialLineKey(product.id, existingIdx));
      setFocusMaterialRequest((n) => n + 1);
      return;
    }
    const newIdx = materials.length;
    setMaterials((current) => [
      ...current,
      { productId: product.id, quantity: "", uomId: "", batchId: "" },
    ]);
    setFocusMaterialKey(materialLineKey(product.id, newIdx));
    setFocusMaterialRequest((n) => n + 1);
  };

  const handlePickOutput = (product: ProductionProduct) => {
    const newIdx = outputs.length;
    setOutputs((current) => [
      ...current,
      { productId: product.id, quantity: "", uomId: "", batchNumber: "", expiryDate: "" },
    ]);
    setFocusOutputKey(outputLineKey(product.id, newIdx));
    setFocusOutputRequest((n) => n + 1);
  };

  /** تحويل صنف الإنتاج إلى نموذج الصنف الذي يعرضه باحث فاتورة المبيعات كما هو. */
  const toFinderProduct = useCallback(
    (product: ProductionProduct, onHand: number): SellableProduct => {
      const baseId = product.base_uom_id ?? product.unit_id ?? null;
      const baseUnit = baseId ? unitById.get(baseId) : undefined;
      return {
        id: product.id,
        name_ar: product.name_ar,
        // الباحث يعرض ويبحث بحقل name: نعرض الاسم العربي كما في الفاتورة.
        name: product.name_ar || product.name || "",
        base_unit_label: unitLabel(baseUnit),
        default_unit_label: unitLabel(baseUnit),
        default_sales_factor: 1,
        sale_uoms: [],
        sku: product.sku ?? null,
        barcode: null,
        sale_price: Number(product.sale_price ?? 0) || 0,
        cost_price: Number(product.cost_price ?? 0) || 0,
        unit_id: product.unit_id ?? null,
        base_uom_id: baseId,
        base_unit_name_ar: baseUnit?.name_ar ?? null,
        base_unit_short_name: baseUnit?.short_name ?? null,
        on_hand: onHand,
        item_class: product.item_class ?? null,
        item_nature: product.item_nature ?? null,
        inventory_policy: product.inventory_policy ?? null,
        tracking: product.tracking ?? null,
      } as unknown as SellableProduct;
    },
    [unitById],
  );
  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const materialFinderProducts = useMemo(
    () => materialProducts.map((p) => toFinderProduct(p, availableQuantity(p.id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [materialProducts.length, products, toFinderProduct, availableQuantity, fuelIds],
  );
  const outputFinderProducts = useMemo(
    () => outputProducts.map((p) => toFinderProduct(p, availableQuantity(p.id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outputProducts.length, products, toFinderProduct, availableQuantity],
  );

  const expenseSources = useMemo(() => {
    const mergedMap = new Map<string, ProductionExpenseSource>();
    for (const s of expenseData?.expenseSources ?? []) {
      mergedMap.set(s.expense_line_id, { ...s });
    }
    if (editContext) {
      for (const alloc of editContext.allocations ?? []) {
        if (alloc.is_direct_cost) continue;
        const creditAmt = Number(alloc.amount || 0);
        const existing = mergedMap.get(alloc.expense_line_id);
        if (existing) {
          existing.available_amount = Number(existing.available_amount) + creditAmt;
          existing.allocated_amount = Math.max(0, Number(existing.allocated_amount) - creditAmt);
        } else {
          mergedMap.set(alloc.expense_line_id, {
            expense_line_id: alloc.expense_line_id,
            expense_entry_id: alloc.expense_entry_id,
            reference: alloc.reference ?? "",
            expense_date: alloc.expense_date ?? "",
            description: alloc.description ?? "",
            category_name: alloc.category_name ?? "",
            cost_center_id: null,
            account_code: alloc.account_code,
            account_name_ar: alloc.account_name_ar,
            net_amount: Number(alloc.net_amount || creditAmt),
            allocated_amount: Math.max(0, Number(alloc.amount || 0) - creditAmt),
            available_amount: Number(alloc.available_amount || 0) + creditAmt,
          });
        }
      }
    }
    return Array.from(mergedMap.values()).filter(
      (source) =>
        Number(source.available_amount) > 0 &&
        (!productionDate || !source.expense_date || source.expense_date <= productionDate),
    );
  }, [expenseData?.expenseSources, editContext, productionDate]);
  const canAllocateExpenses = expenseData?.canAllocateExpenses ?? false;

  const directCostsTotal = directCosts.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  const allocatedExpensesTotal = expenses.reduce(
    (sum, line) => sum + (Number(line.amount) || 0),
    0,
  );
  const estimatedConversionCost = directCostsTotal + allocatedExpensesTotal;
  const estimatedTotalRunCost = estimatedMaterialCost + estimatedConversionCost;

  const submit = useMutation({
    mutationFn: async () => {
      const cleanMaterials: ProductionMaterialInput[] = materials.map((line) => ({
        product_id: line.productId,
        quantity: Number(line.quantity),
        uom_id: line.uomId || null,
        batch_id: line.batchId || null,
      }));
      const cleanOutputs: ProductionOutputInput[] = outputs.map((line) => {
        const product = products.find((p) => p.id === line.productId);
        const autoAllocValue =
          product?.sale_price && product.sale_price > 0
            ? product.sale_price
            : product?.cost_price && product.cost_price > 0
              ? product.cost_price
              : 1;
        return {
          product_id: line.productId,
          quantity: Number(line.quantity),
          uom_id: line.uomId || null,
          allocation_value_per_base: autoAllocValue,
          batch_number: line.batchNumber.trim() || null,
          expiry_date: line.expiryDate || null,
        };
      });
      const cleanDirectCosts: ProductionDirectCostInput[] = directCosts
        .filter((line) => line.categoryId && Number(line.amount) > 0)
        .map((line) => ({
          category_id: line.categoryId,
          amount: Number(line.amount),
          basis: "تحميل مباشر على التشغيلة",
          payment_method: line.settlement.method || line.paymentMethod || "cash",
          payment_method_id:
            line.settlement.paymentMethodId ||
            line.settlement.method ||
            line.paymentMethod ||
            "cash",
          cashbox_id: line.settlement.cashboxId || null,
          bank_account_id: line.settlement.bankAccountId || null,
          account_id: line.settlement.chartAccountId || null,
          note: line.note.trim() || null,
        }));
      const cleanExpenses: ProductionExpenseInput[] = expenses
        .filter((line) => line.expenseLineId && Number(line.amount) > 0)
        .map((line) => ({
          expense_line_id: line.expenseLineId,
          amount: Number(line.amount),
          basis: line.basis.trim() || "تحميل مباشر على التشغيلة",
          note: line.note.trim() || null,
        }));
      // الفاقد العددي: صنف ناتج + كميته بوحدة الصنف، ويُحوّل الخادم للمكافئ
      // الكتلي. الفاقد الكتلي: وحدة كتلة صريحة بلا صنف.
      // ترتيب الحقول مقصود: `uom_id` قبل `product_id` ليطابق عقد الاختبار
      // (اختبار العقود يقرأ الحقلين متجاورين بهذا الترتيب).
      const cleanLosses: ProductionLossInput[] = losses
        .filter((line) => Number(line.quantity) > 0)
        .map((line) => ({
          loss_type: line.type,
          quantity: Number(line.quantity),
          uom_id: line.productId ? null : line.uomId || null,
          product_id: line.productId || null,
          reason: line.reason.trim(),
        }));

      if (editOrderId) {
        const res = await updateProductionOrder(editOrderId, {
          warehouse_id: warehouseId,
          cost_center_id: editContext?.order.cost_center_id ?? null,
          production_date: productionDate,
          notes: notes.trim() || null,
          edit_reason: editReason.trim(),
          expected_revision: editContext?.order.revision_count,
          materials: cleanMaterials,
          outputs: cleanOutputs,
          expenses: cleanExpenses,
          direct_costs: cleanDirectCosts,
          losses: cleanLosses,
        });
        return { mode: "edit" as const, res };
      }

      const orderId = await createAndPostProductionOrder({
        warehouse_id: warehouseId,
        cost_center_id: null,
        production_date: productionDate,
        notes: notes.trim() || null,
        materials: cleanMaterials,
        outputs: cleanOutputs,
        expenses: cleanExpenses,
        direct_costs: cleanDirectCosts,
        losses: cleanLosses,
      });
      return { mode: "create" as const, orderId };
    },
    onSuccess: async (result) => {
      if (result.mode === "edit") {
        setEditConfirmOpen(false);
        setEditReason("");
        toast.success(
          `تم تعديل تشغيلة الإنتاج ${result.res.orderNumber} (النسخة v${result.res.revisionNumber})`,
        );
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["company-production"] }),
          qc.invalidateQueries({ queryKey: ["company-production-batches"] }),
          qc.invalidateQueries({ queryKey: ["company-production-expense-sources"] }),
          qc.invalidateQueries({ queryKey: ["company-production-order-history"] }),
          qc.invalidateQueries({ queryKey: ["production-order-cost-detail", editOrderId] }),
          qc.invalidateQueries({ queryKey: ["production-order-edit-context", editOrderId] }),
          qc.invalidateQueries({ queryKey: expenseKeys.all }),
          qc.invalidateQueries({ queryKey: ["inventory"] }),
          qc.invalidateQueries({ queryKey: ["milling"] }),
        ]);
        void navigate({ to: "/production/orders" });
        return;
      }
      const { data: order } = await db
        .from("production_orders")
        .select("order_number")
        .eq("id", result.orderId)
        .maybeSingle();
      toast.success(`تم ترحيل تشغيلة الإنتاج ${order?.order_number ?? ""}`);
      handleResetCounter();
      await qc.invalidateQueries({ queryKey: ["company-production"] });
      await qc.invalidateQueries({ queryKey: ["company-production-batches"] });
      await qc.invalidateQueries({ queryKey: ["company-production-expense-sources"] });
      await qc.invalidateQueries({ queryKey: ["company-production-order-history"] });
      await qc.invalidateQueries({ queryKey: expenseKeys.all });
      await qc.invalidateQueries({ queryKey: ["inventory"] });
      await qc.invalidateQueries({ queryKey: ["milling"] });
    },
    onError: (error) =>
      toast.error(
        translateRpcError(
          error,
          "ar",
          isEditMode ? "تعذر تعديل تشغيلة الإنتاج." : "تعذر ترحيل تشغيلة الإنتاج.",
        ),
      ),
  });

  const duplicateExpenseIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of expenses) {
      if (!line.expenseLineId) continue;
      counts.set(line.expenseLineId, (counts.get(line.expenseLineId) ?? 0) + 1);
    }
    return new Set(
      Array.from(counts.entries())
        .filter(([, c]) => c > 1)
        .map(([id]) => id),
    );
  }, [expenses]);

  const directCostsValid = directCosts.every((line) => {
    const hasAny = Boolean(line.categoryId || Number(line.amount) > 0 || line.note.trim());
    if (!hasAny) return true;
    return Boolean(line.categoryId) && Number(line.amount) > 0;
  });

  const allocatedExpensesValid =
    duplicateExpenseIds.size === 0 &&
    expenses.every((line) => {
      if (!line.expenseLineId) return !Number(line.amount);
      const src = expenseSources.find((s) => s.expense_line_id === line.expenseLineId);
      const amt = Number(line.amount);
      if (!(amt > 0)) return false;
      if (src && amt > Number(src.available_amount) + 0.005) return false;
      return (line.basis.trim() || "تحميل مباشر على التشغيلة").length >= 3;
    });

  const formValid = Boolean(
    warehouseId &&
    productionDate &&
    materials.length > 0 &&
    materials.every((line) => line.productId && Number(line.quantity) > 0) &&
    outputs.length > 0 &&
    outputs.every((line) => line.productId && Number(line.quantity) > 0) &&
    // الخادم يرفض تشغيلة تعيد إنتاج الصنف نفسه المستخدم كمدخل (وعكسها مستحيل) —
    // نمنعه في الواجهة قبل صرف أي مخزون.
    !materials.some(
      (material) =>
        material.productId && outputs.some((output) => output.productId === material.productId),
    ) &&
    directCostsValid &&
    allocatedExpensesValid &&
    losses.every(
      (line) =>
        !Number(line.quantity) ||
        (Boolean(line.uomId || line.productId) && line.reason.trim().length >= 3),
    ),
  );
  const selfReferencingMaterial = materials.find(
    (material) =>
      material.productId && outputs.some((output) => output.productId === material.productId),
  );
  const selfReferencingName =
    products.find((p) => p.id === selfReferencingMaterial?.productId)?.name_ar ?? "";

  function handleResetCounter() {
    laborSeeded.current = false;
    setDieselPickId("");
    setMaterials([]);
    setOutputs([]);
    setDirectCosts([]);
    setExpenses([]);
    setLosses([]);
    setNotes("");
    materialSearchInputRef.current?.focus();
  }

  const handlePrimaryAction = useCallback(() => {
    if (!formValid || submit.isPending) return;
    if (isEditMode) {
      if (!editContext || !editContext.canEdit) return;
      setEditConfirmOpen(true);
      return;
    }
    submit.mutate();
  }, [formValid, submit, isEditMode, editContext]);

  // اختصار Ctrl+Enter للترحيل السريع
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        handlePrimaryAction();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handlePrimaryAction]);

  const lookupErrorMessage = query.error
    ? translateRpcError(query.error, "ar", "تعذر تحميل بيانات الإنتاج.")
    : null;
  useToastMessage(lookupErrorMessage, "error", {
    action: { label: "إعادة المحاولة", onClick: () => void query.refetch() },
  });

  const updateMaterial = (index: number, values: Partial<MaterialDraft>) => {
    setMaterials((current) =>
      current.map((line, i) => (i === index ? { ...line, ...values } : line)),
    );
  };
  const updateOutput = (index: number, values: Partial<OutputDraft>) =>
    setOutputs((current) =>
      current.map((line, i) => (i === index ? { ...line, ...values } : line)),
    );

  /**
   * سلسلة Enter في نموذج الإنتاج: مادة ← نواتج ← تكاليف التحويل ← زر الترحيل.
   * كانت الشاشة تهيّئ الحقول تلقائياً (textarea/input) لعناصر الإنتاج، فتدخل
   * ترتيب التنقل العام وتختطف Enter من نهاية الصف. هنا نوجّه التركيز يدوياً
   * بعد آخر حقل في كل قسم.
   */
  const focusElement = (el: HTMLElement | null | undefined) => {
    if (!el) return false;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return true;
  };

  /** أول حقل (صنف/مبلغ) في صف تكلفة تحويل — المكوّن ExpenseCategoryPicker */
  const firstCostField = () =>
    document.querySelector<HTMLElement>(
      "[data-production-cost-row] button, [data-production-cost-row] input, [data-production-cost-row] select",
    );

  /** نهاية قسم التكاليف: زر الإنتاج. */
  const goToSubmit = () =>
    focusElement(
      submitButtonRef.current?.offsetParent
        ? submitButtonRef.current
        : document.querySelector<HTMLElement>("[data-mobile-summary-submit]"),
    );

  /** حلقة Enter على قسم التكاليف: بند ← مبلغ ← طريقة السداد ← بيان ← بند تالٍ ← زر الإنتاج. */
  const advanceInCostRow = (index: number) => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-production-cost-row]"));
    const fields = rows[index]
      ? Array.from(
          rows[index].querySelectorAll<HTMLElement>(
            'button, input, select, [role="combobox"], [data-form-nav]',
          ),
        )
      : [];
    const active = document.activeElement as HTMLElement | null;
    const at = active ? fields.findIndex((f) => f === active || f.contains(active)) : -1;
    const next = at >= 0 ? fields[at + 1] : undefined;
    if (next) return focusElement(next);
    if (rows[index + 1]) {
      const first = rows[index + 1].querySelector<HTMLElement>(
        'button, input, select, [role="combobox"], [data-form-nav]',
      );
      if (first) return focusElement(first);
    }
    return goToSubmit();
  };

  const productOption = (product: ProductionProduct | undefined) =>
    product ? `${product.name_ar}${product.sku ? ` · ${product.sku}` : ""}` : "—";

  return (
    <ModuleGuard moduleId="core">
      <div
        ref={formScopeRef}
        data-form-nav-scope
        dir="rtl"
        className="flex-1 min-h-0 flex flex-col overflow-hidden max-w-[1650px] w-full mx-auto"
      >
        {/*
         * حاوية التمرير: على الجوال تتمرّر الصفحة كاملة تمريرًا طبيعيًا واحدًا للأسفل
         * (بلا تمرير متداخل)، بينما يبقى شريط الإجمالي والترحيل ثابتًا في الأسفل.
         * من lg وأعلى يعود التخطيط لعمودين بارتفاع الشاشة وتمرير داخلي لكل عمود.
         */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1 pb-28 sm:p-2.5 sm:pb-28 lg:overflow-hidden lg:pb-2.5">
          {/* ─── الكاونتر الرئيسي: شبكة التشغيل (يمين) + سلة الملخص والترحيل (يسار) ─── */}
          <div className="grid shrink-0 grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-12 lg:gap-2.5 lg:overflow-hidden">
            {/* الجانب الأيمن: المواد المصروفة + النواتج المستلمة + التكاليف المباشرة + الفاقد */}
            <div className="lg:col-span-7 xl:col-span-8 flex flex-col rounded-2xl border border-border/80 bg-card shadow-xs overflow-hidden lg:h-full lg:min-h-0">
              {/* ترويسة بطاقة الإنتاج */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-gradient-to-b from-muted/40 to-transparent px-3 py-2.5 shrink-0 sm:px-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {isEditMode ? (
                    <Pencil className="size-4 text-amber-500" />
                  ) : (
                    <Factory className="size-4 text-primary" />
                  )}
                  <h3 className="text-sm font-bold text-foreground">
                    {isEditMode
                      ? `تعديل تشغيلة الإنتاج ${editContext?.order.order_number ?? ""}`
                      : "تشغيلة إنتاج جديدة"}
                  </h3>
                  {isEditMode && editContext && (
                    <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      v{editContext.order.revision_count}
                    </span>
                  )}
                </div>
                {/* أزرار الترويسة: مختصرة على الجوال لتبقى في صف العنوان نفسه */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {isEditMode && editOrderId && (
                    <>
                      <button
                        type="button"
                        onClick={() => setRevisionsOpen(true)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground transition hover:bg-muted cursor-pointer"
                      >
                        <History className="size-3.5" />
                        <span>سجل التعديلات</span>
                      </button>
                      <Link
                        to="/production/orders"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/5 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 transition hover:bg-rose-500/10"
                      >
                        <X className="size-3.5" />
                        <span>إلغاء التعديل</span>
                      </Link>
                    </>
                  )}
                  <Link
                    to="/production/orders"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground transition hover:bg-muted"
                  >
                    <ClipboardList className="size-3.5" />
                    <span>
                      <span className="hidden sm:inline">سجل </span>التشغيلات
                    </span>
                  </Link>
                  {!isEditMode && (
                    <>
                      <Link
                        to="/milling/milling"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
                      >
                        <span>
                          طحن<span className="hidden sm:inline"> حبوب العملاء</span>
                        </span>
                        <ArrowLeft className="size-3" />
                      </Link>
                      <button
                        type="button"
                        onClick={handleResetCounter}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                        title="تفريغ الحقول وبدء تشغيلة جديدة"
                        aria-label="عملية جديدة"
                      >
                        <RefreshCw className="size-3" />
                        <span className="hidden sm:inline">عملية جديدة</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* منطقة العمل القابلة للتمرير الداخلي */}
              <div className="space-y-3.5 p-2.5 sm:p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto custom-scrollbar">
                {isEditMode && !canEditProduction && (
                  <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <ShieldAlert className="size-4 shrink-0" />
                    <span>تعديل أوامر الإنتاج مسموح فقط للمالك أو المدير أو المحاسب.</span>
                  </div>
                )}

                {isEditMode && canEditProduction && editContextQuery.isLoading && (
                  <div className="rounded-2xl border border-border/70 bg-muted/30 p-3.5 text-xs text-muted-foreground flex items-center gap-2">
                    <RefreshCw className="size-4 animate-spin text-primary shrink-0" />
                    <span>جارٍ تحميل بيانات تشغيلة الإنتاج وفحص موانع التعديل…</span>
                  </div>
                )}

                {isEditMode && canEditProduction && editContextQuery.isError && (
                  <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <AlertCircle className="size-4 shrink-0" />
                      <span>
                        {translateRpcError(
                          editContextQuery.error,
                          "ar",
                          "تعذر تحميل سياق التعديل.",
                        )}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void editContextQuery.refetch()}
                      className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] font-bold hover:bg-rose-500/15"
                    >
                      إعادة المحاولة
                    </button>
                  </div>
                )}

                {isEditMode && editContext && !editContext.canEdit && (
                  <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300 space-y-1.5">
                    <div className="font-bold flex items-center gap-2">
                      <ShieldAlert className="size-4 shrink-0 text-amber-500" />
                      <span>تعذر تعديل هذه التشغيلة لوجود الموانع التالية:</span>
                    </div>
                    <ul className="list-disc ps-6 space-y-0.5 text-[11px]">
                      {editContext.blockers.map((blocker, i) => (
                        <li key={i}>{blocker}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {/* ─── 1. المواد المصروفة (نفس شريط البحث والاختصارات في الطحن والاستلام) ─── */}
                <div className="space-y-2.5 border-b border-border/60 pb-3.5 lg:rounded-2xl lg:border lg:border-border/80 lg:bg-surface-2/30 lg:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wheat className="size-4 text-amber-500" />
                      <h4 className="text-xs font-bold text-foreground">
                        المواد المصروفة{" "}
                        <span className="hidden sm:inline">(تُخصم من مخزون المنشأة)</span>
                      </h4>
                    </div>
                    <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                      {visibleMaterialCount} مادة ·{" "}
                      {Number.isFinite(estimatedMaterialMass)
                        ? `${fmtNum(estimatedMaterialMass)} كجم`
                        : `${fmtNum(estimatedMaterialCost)} ${currencySymbol}`}
                    </span>
                  </div>

                  {/* باحث الأصناف الموحّد — نفس مكوّن فاتورة المبيعات (عرض الصنف والبيانات) */}
                  <InvoiceProductFinder
                    products={materialFinderProducts}
                    isRtl
                    loading={query.isPending}
                    inputRef={materialSearchInputRef}
                    listId="production-material-results"
                    placeholder="ابحث عن مادة خام أو مواد تعبئة وتغليف… ( / )"
                    ariaLabel="ابحث عن مادة مصروفة لإضافتها"
                    emptyTitle="لا توجد مادة مطابقة"
                    priceOf={(item) => materialUnitCost(productsById.get(item.id))}
                    priceHint="تكلفة"
                    onPick={(item) => {
                      const product = productsById.get(item.id);
                      if (product) handlePickMaterial(product);
                    }}
                  />

                  {/* البنود المختارة — التصميم الموحّد لبنود الفواتير والتسويات */}
                  <ProductionLinesGrid
                    kind="material"
                    isRtl
                    focusLineKey={focusMaterialKey}
                    focusLineRequest={focusMaterialRequest}
                    lines={materials
                      .map((line, index) => ({ line, index }))
                      .filter(({ line }) => line.productId && !isFuelLine(line.productId))
                      .map(({ line, index }) => {
                        const product = productsById.get(line.productId);
                        const choices = getUomChoices(product);
                        const uom = selectedUom(product, line.uomId);
                        const baseChoice = choices.find((c) => c.isBase) ?? choices[0];
                        return {
                          index,
                          key: materialLineKey(line.productId, index),
                          name: product?.name_ar ?? "—",
                          sku: product?.sku ?? null,
                          itemClass: product?.item_class ?? null,
                          itemNature: product?.item_nature ?? null,
                          inventoryPolicy: product?.inventory_policy ?? null,
                          quantity: line.quantity,
                          uomId: line.uomId || uom?.id || "",
                          units: choices,
                          available: availableQuantity(line.productId),
                          baseUnitLabel: baseChoice?.label,
                          unitCost: materialUnitCost(product) * Number(uom?.factor ?? 1),
                          batchMode: product?.tracking === "BATCH" ? ("pick" as const) : null,
                          batchId: line.batchId,
                          batchOptions: availableBatches(line.productId).map((batch) => ({
                            id: batch.id,
                            label: `${batch.batch_number}${batch.expiry_date ? ` · ${batch.expiry_date}` : ""} · ${fmtNum(Number(batch.quantity))}`,
                          })),
                        };
                      })}
                    onQuantityChange={(index, quantity) => updateMaterial(index, { quantity })}
                    onUnitChange={(index, uomId) => updateMaterial(index, { uomId })}
                    onBatchChange={(index, batchId) => updateMaterial(index, { batchId })}
                    onRemove={(index) =>
                      setMaterials((current) => current.filter((_, i) => i !== index))
                    }
                    onRequestAdd={() => materialSearchInputRef.current?.focus()}
                    onExitForward={() => focusElement(outputSearchInputRef.current)}
                    emptyTitle="لا توجد مواد مصروفة بعد"
                    emptyHint="ابحث بالأعلى عن المواد الخام أو مواد التعبئة والتغليف (شوالات، جواني، أكياس). الديزل يُحسب تلقائياً في السلة."
                  />
                </div>

                {/* ─── 2. النواتج المستلمة (نفس شريط البحث والاختصارات في الطحن والاستلام) ─── */}
                <div className="space-y-2.5 border-b border-border/60 pb-3.5 lg:rounded-2xl lg:border lg:border-border/80 lg:bg-surface-2/30 lg:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="size-4 text-emerald-600" />
                      <h4 className="text-xs font-bold text-foreground">
                        النواتج المستلمة{" "}
                        <span className="hidden sm:inline">
                          (تنقل التكلفة للمخزون وتحدّث المتوسط المرجح)
                        </span>
                      </h4>
                    </div>
                    <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {outputs.length} ناتج ·{" "}
                      {Number.isFinite(estimatedOutputMass)
                        ? `${fmtNum(estimatedOutputMass)} كجم`
                        : "—"}
                    </span>
                  </div>

                  {/* باحث الأصناف الموحّد — نفس مكوّن فاتورة المبيعات */}
                  <InvoiceProductFinder
                    products={outputFinderProducts}
                    isRtl
                    loading={query.isPending}
                    inputRef={outputSearchInputRef}
                    listId="production-output-results"
                    placeholder="ابحث عن منتج تام أو ناتج جانبي…"
                    ariaLabel="ابحث عن ناتج لإضافته"
                    emptyTitle="لا يوجد ناتج مطابق"
                    onPick={(item) => {
                      const product = productsById.get(item.id);
                      if (product) handlePickOutput(product);
                    }}
                  />

                  <ProductionLinesGrid
                    kind="output"
                    isRtl
                    showCost={false}
                    focusLineKey={focusOutputKey}
                    focusLineRequest={focusOutputRequest}
                    lines={outputs
                      .map((line, index) => ({ line, index }))
                      .filter(({ line }) => line.productId)
                      .map(({ line, index }) => {
                        const product = productsById.get(line.productId);
                        const choices = getUomChoices(product);
                        const uom = selectedUom(product, line.uomId);
                        return {
                          index,
                          key: outputLineKey(line.productId, index),
                          name: product?.name_ar ?? "—",
                          sku: product?.sku ?? null,
                          itemClass: product?.item_class ?? null,
                          itemNature: product?.item_nature ?? null,
                          inventoryPolicy: product?.inventory_policy ?? null,
                          quantity: line.quantity,
                          uomId: line.uomId || uom?.id || "",
                          units: choices,
                          hint: product?.package_weight_kg
                            ? `عبوة ${fmtNum(Number(product.package_weight_kg))} كجم`
                            : null,
                          batchMode: product?.tracking === "BATCH" ? ("create" as const) : null,
                          batchNumber: line.batchNumber,
                          expiryDate: line.expiryDate,
                        };
                      })}
                    onQuantityChange={(index, quantity) => updateOutput(index, { quantity })}
                    onUnitChange={(index, uomId) => updateOutput(index, { uomId })}
                    onBatchNumberChange={(index, batchNumber) =>
                      updateOutput(index, { batchNumber })
                    }
                    onExpiryChange={(index, expiryDate) => updateOutput(index, { expiryDate })}
                    onRemove={(index) =>
                      setOutputs((current) => current.filter((_, i) => i !== index))
                    }
                    onRequestAdd={() => outputSearchInputRef.current?.focus()}
                    onExitForward={() => focusElement(firstCostField()) || goToSubmit()}
                    emptyTitle="لا توجد نواتج بعد"
                    emptyHint="ابحث بالأعلى عن المنتجات التامة أو النواتج الجانبية وأدخل الكمية المستلمة."
                  />
                </div>

                <MillingPanel className="[&_[data-section-subtitle]]:hidden sm:[&_[data-section-subtitle]]:block">
                  <MillingSectionTitle
                    icon={<Coins className="h-4 w-4" />}
                    title="تكاليف مباشرة للتشغيلة"
                    subtitle="أضف فقط التكلفة التي تستطيع تحديدها لهذه التشغيلة مباشرة. الإيجار والكهرباء والصيانة المشتركة تسجل كمصروفات عامة."
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        {canDirectPostCosts && (
                          <button
                            type="button"
                            onClick={() =>
                              setDirectCosts((current) => [
                                ...current,
                                blankDirectCost(eligibleCostCategories[0]?.id ?? ""),
                              ])
                            }
                            className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 transition cursor-pointer"
                          >
                            <Plus className="h-4 w-4" /> إضافة بند تكلفة
                          </button>
                        )}
                        {!canDirectPostCosts && (
                          <button
                            type="button"
                            onClick={() => setQuickExpenseOpen(true)}
                            className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 transition"
                          >
                            <Plus className="h-4 w-4" /> تسجيل مصروف للاعتماد
                          </button>
                        )}
                      </div>
                    }
                  />
                  <div
                    className={cn(
                      "space-y-4 p-3 sm:p-4",
                      // لا مساحة فارغة على الجوال ما دام لا يوجد بند تكلفة يُعرض.
                      directCosts.length === 0 &&
                        expenses.length === 0 &&
                        !(canAllocateExpenses && expenseSources.length > 0) &&
                        "hidden sm:block",
                    )}
                  >
                    {/* 1. المسار البسيط المباشر: اختر البند والمبلغ وطريقة السداد */}
                    {canDirectPostCosts && (
                      <div className="space-y-2.5">
                        {directCosts.length === 0 ? (
                          <div className="hidden flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed sm:flex border-border/80 bg-surface-2/30 p-3.5">
                            <div className="space-y-0.5">
                              <p className="text-xs font-bold text-foreground">
                                لا توجد تكاليف مباشرة مضافة بعد (اختياري)
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                أضف مبلغًا مباشرًا يمكن ربطه بهذه التشغيلة فقط، مثل أجرة عامل خاص
                                بها أو وقود مقاس لها أو مواد تعبئة غير مخزنية. لا تضف المصاريف
                                المشتركة أو المواد المصروفة من المخزون هنا.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setDirectCosts([
                                  blankDirectCost(eligibleCostCategories[0]?.id ?? ""),
                                ])
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/15 transition cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" /> إضافة تكلفة مباشرة
                            </button>
                          </div>
                        ) : (
                          directCosts.map((line, index) => (
                            <div
                              key={index}
                              data-production-cost-row
                              className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[1.8fr_1fr_1.4fr_1.2fr_auto]"
                            >
                              <MillingField label="بند التكلفة / الحساب">
                                <div data-cost-focus-next className="w-full">
                                  <ExpenseCategoryPicker
                                    categories={eligibleCostCategories}
                                    value={line.categoryId}
                                    onChange={(value) =>
                                      setDirectCosts((current) =>
                                        current.map((item, i) =>
                                          i === index ? { ...item, categoryId: value } : item,
                                        ),
                                      )
                                    }
                                    lang="ar"
                                    label="بند التكلفة / الحساب"
                                    emptyLabel="اختر بند التكلفة…"
                                    className="w-full"
                                    loading={expenseLookups.isLoading}
                                    error={expenseLookups.isError}
                                    onRetry={() => void expenseLookups.refetch()}
                                  />
                                </div>
                              </MillingField>

                              <MillingField label="المبلغ">
                                <QuantityInput
                                  data-form-nav=""
                                  value={line.amount === "" ? null : Number(line.amount)}
                                  onValueChange={(value) => {
                                    const nextAmount = value == null ? "" : String(value);
                                    setDirectCosts((current) =>
                                      current.map((item, i) =>
                                        i === index
                                          ? {
                                              ...item,
                                              amount: nextAmount,
                                              // لا يُفصل السطر عن الاحتساب التلقائي إلا بتعديل فعلي للمبلغ
                                              autoLabor:
                                                Number(nextAmount || 0) === Number(item.amount || 0)
                                                  ? item.autoLabor
                                                  : false,
                                            }
                                          : item,
                                      ),
                                    );
                                  }}
                                  min={0}
                                  decimals={2}
                                  size="lg"
                                  className={rowControlInputClass}
                                  aria-label="مبلغ تكلفة التحويل"
                                  onKeyDown={(event) => {
                                    // آخر تكلفة ← زر الترحيل مباشرة
                                    if (event.key !== "Enter") return;
                                    event.preventDefault();
                                    goToSubmit();
                                  }}
                                />
                                {line.note === "أجور عمالة مباشرة" && laborPerBag > 0 && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() =>
                                      setDirectCosts((current) =>
                                        current.map((item, i) =>
                                          i === index
                                            ? {
                                                ...item,
                                                amount:
                                                  autoLaborAmount > 0
                                                    ? String(autoLaborAmount)
                                                    : "",
                                                autoLabor: true,
                                              }
                                            : item,
                                        ),
                                      )
                                    }
                                    className="mt-1 block cursor-pointer text-[10px] tabular-nums text-muted-foreground hover:text-primary"
                                    title="إعادة الاحتساب التلقائي"
                                  >
                                    {fmtNum(rawUnitsCount)} وحدة مادة أولية × {fmtNum(laborPerBag)}{" "}
                                    = {fmtNum(autoLaborAmount)}
                                    {!line.autoLabor ? " · (يدوي — اضغط للاحتساب)" : ""}
                                  </button>
                                )}
                              </MillingField>

                              <MillingField label="طريقة السداد">
                                <DynamicPaymentSelector
                                  context="expenses"
                                  value={line.paymentMethod}
                                  onChange={(method) =>
                                    setDirectCosts((current) =>
                                      current.map((item, i) =>
                                        i === index ? { ...item, paymentMethod: method } : item,
                                      ),
                                    )
                                  }
                                  settlement={line.settlement}
                                  onSettlementChange={(settlement) =>
                                    setDirectCosts((current) =>
                                      current.map((item, i) =>
                                        i === index ? { ...item, settlement } : item,
                                      ),
                                    )
                                  }
                                  includeCredit={true}
                                  triggerClassName="h-11 rounded-xl border-border/80 bg-surface"
                                />
                              </MillingField>

                              <MillingField label="ملاحظة / بيان">
                                <MillingInput
                                  value={line.note}
                                  onChange={(event) =>
                                    setDirectCosts((current) =>
                                      current.map((item, i) =>
                                        i === index ? { ...item, note: event.target.value } : item,
                                      ),
                                    )
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key !== "Enter") return;
                                    event.preventDefault();
                                    advanceInCostRow(index);
                                  }}
                                  placeholder="اختياري (مثلاً: أجر وردية)"
                                  className="h-11"
                                />
                              </MillingField>

                              <div className="flex items-end justify-end">
                                <button
                                  type="button"
                                  aria-label="حذف بند التكلفة"
                                  onClick={() =>
                                    setDirectCosts((current) =>
                                      current.filter((_, i) => i !== index),
                                    )
                                  }
                                  className="rounded-full p-2 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {expenses.length > 0 && (
                      <div className="space-y-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.035] p-3">
                        <p className="text-xs font-bold text-foreground">تكاليف مباشرة مضافة</p>
                        {expenses.map((line, index) => {
                          const source = expenseSources.find(
                            (item) => item.expense_line_id === line.expenseLineId,
                          );
                          return (
                            <div
                              key={line.expenseLineId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/70 px-3 py-2 text-xs"
                            >
                              <span className="min-w-0 truncate font-medium">
                                {source?.account_name_ar || source?.category_name || "تكلفة مباشرة"}
                                {source?.reference ? ` · ${source.reference}` : ""}
                              </span>
                              <span className="font-bold tabular-nums">
                                {fmtNum(Number(line.amount))} {currencySymbol}
                              </span>
                              <button
                                type="button"
                                aria-label="إزالة التكلفة من التشغيلة"
                                onClick={() =>
                                  setExpenses((current) => current.filter((_, i) => i !== index))
                                }
                                className="rounded-full p-1.5 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {canAllocateExpenses &&
                      expenseSources.some(
                        (source) =>
                          !expenses.some((line) => line.expenseLineId === source.expense_line_id),
                      ) && (
                        <div className="space-y-2 rounded-xl border border-border/60 bg-surface-2/20 p-3">
                          <p className="text-xs font-bold text-foreground">
                            تكاليف مباشرة مسجلة مسبقًا
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            تظهر هنا التكاليف المباشرة غير المربوطة بتشغيلة. أضف القيمة كاملة إذا
                            كانت تخص هذه التشغيلة.
                          </p>
                          {expenseSources
                            .filter(
                              (source) =>
                                !expenses.some(
                                  (line) => line.expenseLineId === source.expense_line_id,
                                ),
                            )
                            .map((source) => (
                              <div
                                key={source.expense_line_id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/70 px-3 py-2 text-xs"
                              >
                                <span className="min-w-0 truncate font-medium">
                                  {source.account_name_ar || source.category_name} ·{" "}
                                  {source.reference}
                                </span>
                                <span className="font-bold tabular-nums">
                                  {fmtNum(Number(source.available_amount))} {currencySymbol}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpenses((current) => [
                                      ...current,
                                      {
                                        expenseLineId: source.expense_line_id,
                                        amount: String(source.available_amount),
                                        basis: "تحميل مباشر على التشغيلة",
                                        note: "",
                                      },
                                    ])
                                  }
                                  className="rounded-lg border border-primary/25 bg-primary/10 px-2.5 py-1.5 font-semibold text-primary hover:bg-primary/15"
                                >
                                  إضافة للتشغيلة
                                </button>
                              </div>
                            ))}
                        </div>
                      )}
                  </div>
                </MillingPanel>

                <MillingPanel className="[&_[data-section-subtitle]]:hidden sm:[&_[data-section-subtitle]]:block">
                  <MillingSectionTitle
                    icon={<Scale className="h-4 w-4" />}
                    title="الفاقد الإنتاجي"
                    subtitle="الفاقد الطبيعي يظل ضمن تكلفة النواتج، وغير الطبيعي يُفصل إلى حساب الفاقد والتلف (5921)."
                    action={
                      <button
                        type="button"
                        disabled={massUnits.length === 0 && outputs.length === 0}
                        onClick={() =>
                          setLosses((current) => [
                            ...current,
                            {
                              type: "NORMAL",
                              quantity: "",
                              uomId: kiloUnit?.id ?? massUnits[0]?.id ?? "",
                              productId: "",
                              reason: "",
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-bold hover:bg-muted transition disabled:opacity-50 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" /> إضافة فاقد
                      </button>
                    }
                  />
                  {losses.length > 0 && (
                    <div className="space-y-3 p-4">
                      {losses.map((line, index) => {
                        return (
                          <div
                            key={index}
                            className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1.2fr_1.8fr_auto]"
                          >
                            <MillingField label="تصنيف الفاقد">
                              <MillingSelect
                                value={line.type}
                                onChange={(event) =>
                                  setLosses((current) =>
                                    current.map((item, i) =>
                                      i === index
                                        ? { ...item, type: event.target.value as LossDraft["type"] }
                                        : item,
                                    ),
                                  )
                                }
                                className={rowSelectClass}
                              >
                                <option value="NORMAL">طبيعي</option>
                                <option value="ABNORMAL">غير طبيعي</option>
                              </MillingSelect>
                            </MillingField>
                            <MillingField label="الكمية">
                              <QuantityInput
                                value={line.quantity === "" ? null : Number(line.quantity)}
                                onValueChange={(value) =>
                                  setLosses((current) =>
                                    current.map((item, i) =>
                                      i === index
                                        ? { ...item, quantity: value == null ? "" : String(value) }
                                        : item,
                                    ),
                                  )
                                }
                                min={0}
                                decimals={3}
                                size="lg"
                                className={rowControlInputClass}
                                aria-label="كمية الفاقد"
                              />
                            </MillingField>
                            <MillingField
                              label={line.productId ? "الوحدة (وحدة الصنف)" : "وحدة الكتلة"}
                              hint={
                                line.productId
                                  ? "يُحوَّل تلقائياً إلى مكافئ كتلي (كجم) من الصنف."
                                  : "أو فعّل الفاقد العددي بوحدة الناتج."
                              }
                            >
                              {line.productId ? (
                                <MillingSelect
                                  value={line.productId}
                                  onChange={(event) =>
                                    setLosses((current) =>
                                      current.map((item, i) =>
                                        i === index
                                          ? { ...item, productId: event.target.value }
                                          : item,
                                      ),
                                    )
                                  }
                                  className={rowSelectClass}
                                >
                                  {outputs
                                    .filter((output) => output.productId)
                                    .map((output, outputIndex) => (
                                      <option
                                        key={`${output.productId}-${outputIndex}`}
                                        value={output.productId}
                                      >
                                        {productOption(
                                          products.find((item) => item.id === output.productId)!,
                                        )}
                                      </option>
                                    ))}
                                </MillingSelect>
                              ) : (
                                <MillingSelect
                                  value={line.uomId}
                                  onChange={(event) =>
                                    setLosses((current) =>
                                      current.map((item, i) =>
                                        i === index ? { ...item, uomId: event.target.value } : item,
                                      ),
                                    )
                                  }
                                  className={rowSelectClass}
                                >
                                  {massUnits.map((unit) => (
                                    <option key={unit.id} value={unit.id}>
                                      {unit.name_ar || unit.short_name}
                                    </option>
                                  ))}
                                </MillingSelect>
                              )}
                              {outputs.every((output) => !output.productId) ? null : (
                                <label className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(line.productId)}
                                    onChange={(event) =>
                                      setLosses((current) =>
                                        current.map((item, i) =>
                                          i === index
                                            ? {
                                                ...item,
                                                productId: event.target.checked
                                                  ? (outputs.find((output) => output.productId)
                                                      ?.productId ?? "")
                                                  : "",
                                              }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                  فاقد عددي بوحدة الصنف (كيس تالف مثلاً)
                                </label>
                              )}
                            </MillingField>
                            <MillingField label="سبب الفاقد">
                              <MillingInput
                                value={line.reason}
                                onChange={(event) =>
                                  setLosses((current) =>
                                    current.map((item, i) =>
                                      i === index ? { ...item, reason: event.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder="يُطلب عند تسجيل الفاقد (3 أحرف فأكثر)"
                                className="h-11"
                              />
                            </MillingField>
                            <div className="flex items-end justify-end">
                              <button
                                type="button"
                                aria-label="حذف الفاقد"
                                onClick={() =>
                                  setLosses((current) => current.filter((_, i) => i !== index))
                                }
                                className="rounded-full p-2 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </MillingPanel>
              </div>
            </div>

            {/* سلة ملخص التشغيلة الثابتة في اليسار — تضم بيانات التشغيلة وحساب التكاليف التلقائي وزر الترحيل */}
            <div className="lg:col-span-5 xl:col-span-4 flex flex-col lg:h-full lg:min-h-0">
              <MillingPanel className="flex flex-col lg:min-h-0 lg:flex-1">
                <div className="shrink-0">
                  <MillingSectionTitle
                    icon={<WarehouseIcon className="h-4 w-4" />}
                    title="ملخص التشغيلة (السلة)"
                    subtitle="بيانات التشغيلة وحساب التكلفة الفوري"
                    action={
                      <span className="rounded-xl border border-border/70 bg-surface-2/60 px-2.5 py-1 text-[11px] font-bold tabular-nums text-muted-foreground">
                        {visibleMaterialCount} مادة · {outputs.filter((o) => o.productId).length}{" "}
                        ناتج
                        {dieselLine ? " · ديزل" : ""}
                      </span>
                    }
                  />
                </div>

                <div className="space-y-3 p-2.5 sm:p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto custom-scrollbar">
                  {/* بيانات التشغيلة مدمجة داخل السلة لتوفير المساحة */}
                  <div className="space-y-2.5 rounded-xl border border-border/70 bg-surface-2/40 p-3">
                    <MillingField label="المستودع / المخزن *">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <WarehousePicker
                          options={(data?.warehouses ?? []).map((w) => ({
                            id: w.id,
                            name: w.name,
                            name_ar: w.name_ar,
                            is_default: Boolean(w.is_default),
                          }))}
                          value={warehouseId}
                          onChange={setWarehouseId}
                          lang="ar"
                          onAddNew={() => setQuickWarehouseOpen(true)}
                          className="h-10 min-w-0 flex-1 rounded-xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
                        />
                        <button
                          type="button"
                          onClick={() => setQuickWarehouseOpen(true)}
                          className="grid size-9 shrink-0 place-items-center rounded-full border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400 shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/15 active:scale-95 cursor-pointer"
                          title="إضافة مستودع جديد"
                          aria-label="إضافة مستودع جديد"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </MillingField>

                    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-1 2xl:grid-cols-2">
                      <MillingField label="تاريخ الإنتاج *">
                        <PosDatePicker
                          value={productionDate}
                          onChange={setProductionDate}
                          lang="ar"
                          label="تاريخ الإنتاج"
                          fiscalGuard
                          className="w-full"
                          controlClassName="h-10 rounded-xl border-border/80 bg-background/80 text-xs"
                        />
                      </MillingField>
                      <MillingField label="ملاحظات">
                        <MillingInput
                          value={notes}
                          onChange={(event) => setNotes(event.target.value)}
                          placeholder="اختياري"
                          className="h-10 rounded-xl"
                        />
                      </MillingField>
                    </div>
                  </div>

                  {/* الديزل منفصل عن المواد الخام — نفس بطاقة شاشة الطحن.
                    الكمية = عدد وحدات المواد الأولية × معدل الإعدادات (0.7 افتراضياً)،
                    ولا تدخل مواد التعبئة والتغليف في هذا العدد. */}
                  {dieselEnabled && (
                    <MillingOperationCosts
                      mode="production"
                      warehouseId={warehouseId}
                      milledBags={rawUnitsCount}
                      unitWord="وحدة"
                      showLabor={false}
                      followBags={!isEditMode}
                      title="ديزل التشغيلة"
                      subtitle="يُحسب تلقائياً من عدد المواد الأولية × معدل الإعدادات"
                      value={dieselCardValue}
                      onChange={handleDieselChange}
                    />
                  )}

                  {/* تفصيل التكاليف المحسوبة تلقائياً — بطاقة POS */}
                  <PosTotalsCard
                    countLabel="المواد المصروفة"
                    count={visibleMaterialCount}
                    rows={[
                      {
                        label: "تكلفة المواد (متوسط مرجح تقديري)",
                        value: `${fmtNum(estimatedMaterialCost - estimatedDieselCost)} ${currencySymbol}`,
                      },
                      ...(estimatedDieselCost > 0
                        ? [
                            {
                              label: `الديزل (${fmtNum(Number(dieselLine?.quantity) || 0)})`,
                              value: `${fmtNum(estimatedDieselCost)} ${currencySymbol}`,
                            } as PosTotalsRow,
                          ]
                        : []),
                      {
                        label: `التكاليف المباشرة (${directCosts.filter((d) => Number(d.amount) > 0).length + expenses.filter((e) => Number(e.amount) > 0).length})`,
                        value: (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {fmtNum(estimatedConversionCost)} {currencySymbol}
                          </span>
                        ),
                      },
                      ...(Number.isFinite(estimatedMaterialMass) &&
                      Number.isFinite(estimatedOutputMass)
                        ? [
                            {
                              label: "ميزان الكتلة (كجم مدخل ← ناتج)",
                              value: (
                                <span className="text-sky-600 dark:text-sky-400 font-mono text-[11px]">
                                  {fmtNum(estimatedMaterialMass)} ←{" "}
                                  {fmtNum(estimatedOutputMass + estimatedLossMass)}
                                </span>
                              ),
                            } as PosTotalsRow,
                          ]
                        : []),
                    ]}
                    totalLabel="إجمالي تكلفة التشغيلة"
                    total={`${fmtNum(estimatedTotalRunCost)} ${currencySymbol}`}
                  />
                </div>

                <div
                  className={cn(
                    "shrink-0 space-y-2.5 border-t border-border/60 bg-surface-1/95 p-3",
                    // على الجوال زر الترحيل في الشريط الثابت بالأسفل؛ يبقى هنا التنبيه فقط إن وُجد.
                    !selfReferencingMaterial && "hidden lg:block",
                  )}
                >
                  {selfReferencingMaterial && (
                    <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] font-semibold leading-5 text-rose-700 dark:text-rose-300">
                      «{selfReferencingName}» مستخدم كمادة مصروفة وناتج في نفس التشغيلة. اختر مادة
                      خام أخرى أو أزل الناتج — تشغيلة تعيد إنتاج الصنف نفسه لا تُرحَّل ولا تُعكس.
                    </p>
                  )}
                  <button
                    ref={submitButtonRef}
                    type="button"
                    disabled={
                      !formValid ||
                      submit.isPending ||
                      (isEditMode && (!canEditProduction || !editContext?.canEdit))
                    }
                    onClick={handlePrimaryAction}
                    className={cn(
                      "hidden lg:inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
                      isEditMode ? "bg-amber-500 text-white" : "bg-primary text-primary-foreground",
                    )}
                  >
                    {isEditMode ? (
                      <Pencil className="h-4 w-4" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>
                      {submit.isPending
                        ? isEditMode
                          ? "جارٍ حفظ التعديل وإعادة الترحيل…"
                          : "جارٍ ترحيل التشغيلة…"
                        : isEditMode
                          ? "مراجعة وحفظ تعديل التشغيلة"
                          : "ترحيل تشغيلة الإنتاج"}
                    </span>
                    <kbd className="hidden sm:inline-block rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-mono">
                      Ctrl+Enter
                    </kbd>
                  </button>
                </div>
              </MillingPanel>
            </div>
          </div>
        </div>

        {/* شريط الإجمالي والترحيل على الجوال — ثابت أسفل الشاشة (نفس نمط الفواتير) */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1">
            <span className="block text-[10px] text-muted-foreground">إجمالي تكلفة التشغيلة</span>
            <span className="block truncate font-mono text-base font-black tabular-nums text-foreground">
              {fmtNum(estimatedTotalRunCost)} {currencySymbol}
            </span>
            <span className="block truncate text-[10px] text-muted-foreground">
              {visibleMaterialCount} مادة · {outputs.filter((o) => o.productId).length} ناتج
            </span>
          </div>
          <button
            type="button"
            data-mobile-summary-submit
            disabled={
              !formValid ||
              submit.isPending ||
              (isEditMode && (!canEditProduction || !editContext?.canEdit))
            }
            onClick={handlePrimaryAction}
            className={cn(
              "inline-flex h-11 min-w-40 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold shadow-md transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
              isEditMode
                ? "bg-amber-500 text-white shadow-amber-500/20"
                : "bg-primary text-primary-foreground shadow-primary/20",
            )}
          >
            {submit.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isEditMode ? (
              <Pencil className="h-4 w-4" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <span>{isEditMode ? "حفظ التعديل" : "ترحيل التشغيلة"}</span>
          </button>
        </div>

        <QuickProductionExpenseDialog
          open={quickExpenseOpen}
          onOpenChange={setQuickExpenseOpen}
          warehouseId={warehouseId}
          defaultDate={productionDate}
          onExpenseAdded={async (createdEntryId, amount) => {
            const res = await expenseSourcesQuery.refetch();
            const freshSources = (res.data?.expenseSources ?? []).filter(
              (s) => Number(s.available_amount) > 0,
            );
            const matched = createdEntryId
              ? freshSources.find((s) => s.expense_entry_id === createdEntryId)
              : undefined;
            if (matched) {
              setExpenses((current) => {
                if (current.some((item) => item.expenseLineId === matched.expense_line_id)) {
                  return current;
                }
                return [
                  ...current,
                  {
                    expenseLineId: matched.expense_line_id,
                    amount: String(amount ?? matched.available_amount),
                    basis: "تحميل مباشر على التشغيلة",
                    note: "",
                  },
                ];
              });
            }
          }}
        />

        <WarehouseFormDialog
          open={quickWarehouseOpen}
          onClose={() => setQuickWarehouseOpen(false)}
          onSaved={(newWh) => {
            setWarehouseId(newWh.id);
            setQuickWarehouseOpen(false);
            void qc.invalidateQueries({ queryKey: ["company-production"] });
          }}
        />

        {isEditMode && editContext && (
          <InvoiceEditConfirmDialog
            open={editConfirmOpen}
            onOpenChange={setEditConfirmOpen}
            invoiceNumber={editContext.order.order_number}
            currentRevision={Number(editContext.order.revision_count ?? 1)}
            type="production_order"
            before={{
              partyName:
                data?.warehouses.find((w) => w.id === editContext.order.warehouse_id)?.name_ar ||
                data?.warehouses.find((w) => w.id === editContext.order.warehouse_id)?.name ||
                "—",
              date: String(editContext.order.production_date ?? "").slice(0, 10),
              paymentLabel: "",
              lineCount: editContext.materials.length,
              outputCount: editContext.outputs.length,
              materialCost: Number(editContext.order.material_cost || 0),
              conversionCost: Number(editContext.order.conversion_cost || 0),
              subtotal: Number(editContext.order.material_cost || 0),
              discount: 0,
              total: Number(editContext.order.total_cost || 0),
              paid: 0,
              remaining: 0,
            }}
            after={{
              partyName:
                data?.warehouses.find((w) => w.id === warehouseId)?.name_ar ||
                data?.warehouses.find((w) => w.id === warehouseId)?.name ||
                "—",
              date: productionDate,
              paymentLabel: "",
              lineCount: materials.filter((m) => m.productId).length,
              outputCount: outputs.filter((o) => o.productId).length,
              materialCost: estimatedMaterialCost,
              conversionCost: estimatedConversionCost,
              subtotal: estimatedMaterialCost,
              discount: 0,
              total: estimatedTotalRunCost,
              paid: 0,
              remaining: 0,
            }}
            editReason={editReason}
            onEditReasonChange={setEditReason}
            submitting={submit.isPending}
            onConfirm={() => submit.mutate()}
          />
        )}

        {isEditMode && editOrderId && (
          <InvoiceRevisionsDrawer
            open={revisionsOpen}
            onOpenChange={setRevisionsOpen}
            type="production_order"
            invoiceId={editOrderId}
            invoiceNumber={editContext?.order.order_number ?? null}
            initialRevisions={
              editContext?.revisions as unknown as Parameters<
                typeof InvoiceRevisionsDrawer
              >[0]["initialRevisions"]
            }
          />
        )}
      </div>
    </ModuleGuard>
  );
}
