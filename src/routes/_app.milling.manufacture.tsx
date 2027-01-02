import { withCurrencySymbol } from "@/lib/format";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Cog,
  FilePlus2,
  Package2,
  PackageX,
  Receipt,
  StickyNote,
  Wand2,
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
  ShieldAlert,
  Warehouse as WarehouseIcon,
  Wheat,
  X,
  Sparkles,
  Recycle,
  Wallet,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/components/milling/milling-ui";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { QuickProductionExpenseDialog } from "@/components/expenses/quick-production-expense-dialog";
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
import {
  MaterialTargetPicker,
  type TargetOption,
} from "@/components/production/material-target-picker";
import { RecoveryLines } from "@/components/production/production-recovery-lines";
import {
  allocateProductionCosts,
  deductFromPools,
  type CostPool,
} from "@/lib/production/cost-allocation";
import { MillingOperationCosts } from "@/components/milling/milling-operation-costs";
import { calculateDirectLaborCost, referenceLaborUnits } from "@/lib/milling/labor-cost";
import {
  ProductionIconButton,
  ProductionSection,
  ProductionToneAvatar,
} from "@/components/production/production-section";
import {
  costIconFor,
  ProductionCostLinesGrid,
  type ProductionCostLine,
} from "@/components/production/production-cost-lines";
import {
  ProductionLossLinesGrid,
  type ProductionLossLine,
} from "@/components/production/production-loss-lines";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { toSystemDigits } from "@/lib/format-preferences";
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
  type ProductionRecoveryInput,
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

type MaterialDraft = {
  productId: string;
  quantity: string;
  uomId: string;
  batchId: string;
  /** نواتج (أصناف) تتحمل تكلفة هذه المادة وحدها؛ فارغ = مشتركة على كل النواتج بالوزن. */
  targets: string[];
  /**
   * الهدف اقتراح آلي لم يغيّره المستخدم: يُعاد اقتراحه كلما تغيّرت النواتج
   * (كيس قطمة أُضيف قبل ناتج القطمة كان يبقى مشتركاً ويُحمَّل على كل النواتج).
   */
  targetsAuto?: boolean;
};
/** أكياس/عبوات المنشأة المستردة من الحبوب المطحونة: تدخل المخزون بقيمة ثابتة. */
type RecoveryDraft = {
  productId: string;
  quantity: string;
  uomId: string;
  unitValue: string;
  /** الحبوب التي خرجت منها الشوالات؛ "" = كل الحبوب بنسبة الوزن. */
  sourceProductId: string;
};
type OutputDraft = {
  productId: string;
  quantity: string;
  uomId: string;
  batchNumber: string;
  expiryDate: string;
  /** محفوظ للتوافق مع أوامر قديمة؛ التوزيع الآن تلقائي بالوزن ولا يُرسل. */
  allocationValue: string;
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
  targets: [],
});
const blankOutput = (): OutputDraft => ({
  productId: "",
  quantity: "",
  uomId: "",
  batchNumber: "",
  expiryDate: "",
  allocationValue: "",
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
  useRealtimeSubscription(
    warehouseId
      ? {
          domain: "production",
          table: "product_batches",
          filter: `warehouse_id=eq.${warehouseId}`,
          queryKeys: [["company-production-batches", warehouseId]],
          mode: "invalidate",
        }
      : null,
  );
  const [productionDate, setProductionDate] = useState(localDate);
  const [notes, setNotes] = useState("");
  const [materials, setMaterials] = useState<MaterialDraft[]>([]);
  const [outputs, setOutputs] = useState<OutputDraft[]>([]);
  const [directCosts, setDirectCosts] = useState<DirectCostDraft[]>([]);
  /**
   * طريقة سداد التكاليف المباشرة — واحدة للتشغيلة في السلة كما في سلة الفاتورة،
   * وتُطبَّق على كل بنود التكلفة المباشرة عند الترحيل.
   */
  const [costSettlement, setCostSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [expenses, setExpenses] = useState<ExpenseDraft[]>([]);
  const [losses, setLosses] = useState<LossDraft[]>([]);
  const [recoveries, setRecoveries] = useState<RecoveryDraft[]>([]);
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
              targets: [],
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
        targets: Array.isArray(m.allocation_target_product_ids)
          ? m.allocation_target_product_ids.filter(Boolean)
          : [],
      })),
    );

    const recoveredRows = (editContext.outputs ?? []).filter((o) => o.output_role === "RECOVERY");
    setRecoveries(
      recoveredRows.map((o) => {
        const qty = Number(o.entered_quantity) || 0;
        return {
          productId: o.product_id,
          quantity: String(qty),
          uomId: o.uom_id ?? o.base_uom_id ?? "",
          unitValue:
            qty > 0 ? String(Math.round((Number(o.allocated_cost) / qty) * 100) / 100) : "",
          sourceProductId: o.recovery_source_product_id ?? "",
        };
      }),
    );

    setOutputs(
      (editContext.outputs ?? [])
        .filter((o) => o.output_role !== "RECOVERY")
        .map((o) => ({
          productId: o.product_id,
          quantity: String(Number(o.entered_quantity)),
          uomId: o.uom_id ?? o.base_uom_id ?? "",
          batchNumber: o.batch_number ?? "",
          expiryDate: o.expiry_date ? String(o.expiry_date).slice(0, 10) : "",
          allocationValue: "",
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
    if (loadedDirectCosts[0]) setCostSettlement(loadedDirectCosts[0].settlement);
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

  /**
   * اقتراح ذكي لمواد التعبئة: كيس/قطمة بسعة تطابق وزن عبوة ناتج واحد فقط
   * يُخصَّص لذلك الناتج تلقائياً (يبقى قابلاً للتغيير من منتقي «يتحملها»).
   */
  const suggestTargetsFor = (
    product: ProductionProduct,
    outputLines: Array<{ productId: string }> = outputs,
  ): string[] => {
    if (product.item_class !== "PACKAGING") return [];
    const cap = Number(product.package_weight_kg) || 0;
    const outputProducts = outputLines
      .filter((o, i, arr) => o.productId && arr.findIndex((x) => x.productId === o.productId) === i)
      .map((o) => productsById.get(o.productId))
      .filter((p): p is ProductionProduct => Boolean(p));
    if (outputProducts.length < 2) return [];
    let matches =
      cap > 0
        ? outputProducts.filter((p) => Math.abs((Number(p.package_weight_kg) || 0) - cap) < 0.0005)
        : [];
    if (matches.length !== 1) {
      const digits = (product.name_ar ?? "").match(/\d+(?:[.,]\d+)?/g) ?? [];
      const sizes = digits.map((d) => Number(d.replace(",", ".")));
      matches = outputProducts.filter((p) =>
        sizes.some((size) => Math.abs((Number(p.package_weight_kg) || 0) - size) < 0.0005),
      );
    }
    return matches.length === 1 ? [matches[0].id] : [];
  };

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
      {
        productId: product.id,
        quantity: "",
        uomId: "",
        batchId: "",
        targets: suggestTargetsFor(product),
        targetsAuto: product.item_class === "PACKAGING",
      },
    ]);
    setFocusMaterialKey(materialLineKey(product.id, newIdx));
    setFocusMaterialRequest((n) => n + 1);
  };

  const handlePickOutput = (product: ProductionProduct) => {
    const newIdx = outputs.length;
    const defaultValue = "";
    setOutputs((current) => [
      ...current,
      {
        productId: product.id,
        quantity: "",
        uomId: "",
        batchNumber: "",
        expiryDate: "",
        allocationValue: defaultValue,
      },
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

  /** كتلة السطر بالكيلوجرام (وحدة كتلة أو وزن العبوة في بطاقة الصنف)، أو null. */
  const lineMassKg = useCallback(
    (product: ProductionProduct | undefined, baseQty: number): number | null => {
      if (!product) return null;
      const baseUnit = unitById.get(product.base_uom_id ?? product.unit_id ?? "");
      if (baseUnit?.dimension_code === "MASS" && baseUnit.factor_to_reference) {
        return (
          (baseQty * Number(baseUnit.factor_to_reference)) /
          Number(kiloUnit?.factor_to_reference ?? 1000)
        );
      }
      return product.package_weight_kg ? baseQty * Number(product.package_weight_kg) : null;
    },
    [unitById, kiloUnit?.factor_to_reference],
  );

  /**
   * أساس الديزل بالوزن: كل كيس مرجعي (50 كجم افتراضياً) يستهلك معدل الإعدادات،
   * فكيس 25 كجم يأخذ النصف وكيس 10 كجم الخُمس. إن لم تُعرف كتلة كل المواد الخام
   * نعود إلى عدد الوحدات كما كان.
   */
  const fuelReferenceKg = costsSettings.data?.productionFuelReferenceKg ?? 50;
  const dieselBasis = useMemo(() => {
    let mass = 0;
    let allMass = true;
    let any = false;
    materials.forEach((line) => {
      const product = productsById.get(line.productId);
      const qty = Number(line.quantity) || 0;
      if (!product || qty <= 0 || product.item_class !== "RAW_MATERIAL" || fuelIds.has(product.id))
        return;
      any = true;
      const uom = selectedUom(product, line.uomId);
      const kg = lineMassKg(product, qty * Number(uom?.factor ?? 1));
      if (kg == null || kg <= 0) allMass = false;
      else mass += kg;
    });
    if (any && allMass && fuelReferenceKg > 0) {
      return {
        units: Math.round((mass / fuelReferenceKg) * 1000) / 1000,
        word: `كيس ${fmtNum(fuelReferenceKg)} كجم`,
        byMass: true,
        massKg: mass,
      };
    }
    return { units: rawUnitsCount, word: "وحدة", byMass: false, massKg: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materials, productsById, fuelIds, lineMassKg, fuelReferenceKg, rawUnitsCount]);

  const laborPerBag = costsSettings.data?.productionLaborDefault ?? 0;
  const laborUnits = referenceLaborUnits(dieselBasis.massKg, rawUnitsCount);
  const laborUnitWord = dieselBasis.massKg != null ? "كيس 50 كجم" : "وحدة";
  const autoLaborAmount = calculateDirectLaborCost(laborUnits, laborPerBag);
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

  /** حصص المواد الخام من أساس الديزل — تُعرض في «عرض المزيد» داخل بطاقة الديزل. */
  const dieselBreakdown = useMemo(() => {
    const rows: { key: string; label: string; detail?: string; units: number }[] = [];
    materials.forEach((line, index) => {
      const product = productsById.get(line.productId);
      const qty = Number(line.quantity) || 0;
      if (!product || qty <= 0 || product.item_class !== "RAW_MATERIAL" || fuelIds.has(product.id))
        return;
      const uom = selectedUom(product, line.uomId);
      const baseQty = qty * Number(uom?.factor ?? 1);
      const kg = lineMassKg(product, baseQty);
      const perUnitKg = kg != null && qty > 0 ? kg / qty : null;
      const units =
        dieselBasis.byMass && kg != null && fuelReferenceKg > 0 ? kg / fuelReferenceKg : baseQty;
      rows.push({
        key: `m-${index}`,
        label: product.name_ar || product.name || "مادة خام",
        detail:
          perUnitKg != null
            ? `${fmtNum(qty)} ${uom?.label ?? ""} · ${fmtNum(Math.round(perUnitKg * 1000) / 1000)} كجم`
            : `${fmtNum(qty)} ${uom?.label ?? ""}`,
        units,
      });
    });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materials, productsById, fuelIds, lineMassKg, fuelReferenceKg, dieselBasis.byMass]);

  /** الحبوب المطحونة (مواد خام غير الوقود) — مصادر الشوالات المستردة. */
  const recoverySourceOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string }> = [];
    for (const line of materials) {
      const product = productsById.get(line.productId);
      if (!product || product.item_class !== "RAW_MATERIAL" || fuelIds.has(product.id)) continue;
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      list.push({ id: product.id, name: product.name_ar ?? product.name ?? "—" });
    }
    return list;
  }, [materials, productsById, fuelIds]);
  const recoverySourceIds = useMemo(
    () => new Set(recoverySourceOptions.map((o) => o.id)),
    [recoverySourceOptions],
  );

  const recoveryLinesTotal = recoveries.reduce(
    (sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitValue) || 0),
    0,
  );

  // معاينة توزيع تكلفة التشغيلة على النواتج — المحرّك نفسه الذي يرحّل به الخادم
  // (src/lib/production/cost-allocation.ts): كل مادة مجمّع تكلفة مستقل، المخصّصة
  // لنواتجها فقط والمشتركة على الجميع، وداخل كل مجمّع التوزيع بالوزن (كجم).
  const outputAllocationPreview = useMemo(() => {
    const rows = outputs
      .map((line, index) => {
        const product = selectedOutputs[index];
        const qty = Number(line.quantity) || 0;
        if (!product || qty <= 0) return null;
        const uom = selectedUom(product, line.uomId);
        const baseQty = qty * Number(uom?.factor ?? 1);
        return {
          index,
          productId: product.id,
          baseQty,
          massKg: lineMassKg(product, baseQty),
          explicitValuePerBase: null,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const outputIds = new Set(rows.map((r) => r.productId));
    let pools: CostPool[] = [];
    const massRawIds = new Set<string>();
    const rawIds = new Set<string>();
    const massByPool = new Map<string, number>();
    const poolProduct = new Map<string, string>();
    let totalRawMass = 0;
    materials.forEach((line, i) => {
      const product = selectedProducts[i];
      const qty = Number(line.quantity) || 0;
      if (!product || qty <= 0) return;
      const uom = selectedUom(product, line.uomId);
      const baseQty = qty * Number(uom?.factor ?? 1);
      const amount = Math.round(baseQty * materialUnitCost(product) * 100) / 100;
      const id = `m${i}`;
      const targets = line.targets.filter((t) => outputIds.has(t));
      pools.push({ id, amount, targetProductIds: targets.length ? targets : null });
      poolProduct.set(id, product.id);
      if (product.item_class === "RAW_MATERIAL" && !fuelIds.has(product.id)) {
        rawIds.add(id);
        const mass = lineMassKg(product, baseQty);
        if (mass && mass > 0) {
          massRawIds.add(id);
          massByPool.set(id, mass);
          totalRawMass += mass;
        }
      }
    });

    const abnormalMass = losses
      .filter((l) => l.type === "ABNORMAL")
      .reduce((sum, l) => {
        const qty = Number(l.quantity) || 0;
        if (qty <= 0) return sum;
        if (l.productId) return sum + (lineMassKg(productsById.get(l.productId), qty) ?? 0);
        const unit = unitById.get(l.uomId);
        return unit?.dimension_code === "MASS" && unit.factor_to_reference
          ? sum +
              (qty * Number(unit.factor_to_reference)) /
                Number(kiloUnit?.factor_to_reference ?? 1000)
          : sum;
      }, 0);
    let abnormalCost = 0;
    if (abnormalMass > 0 && totalRawMass > 0) {
      const ratio = Math.min(1, abnormalMass / totalRawMass);
      pools = pools.map((p) => {
        if (!massRawIds.has(p.id)) return p;
        const next = Math.round(p.amount * (1 - ratio) * 100) / 100;
        abnormalCost += p.amount - next;
        return { ...p, amount: next };
      });
    }

    let recoveryError: string | null = null;
    if (recoveryLinesTotal > 0) {
      // نفس قاعدة الخادم: المحدد مصدره يُخصم من حبوبه وحدها، والباقي من كل الحبوب بنسبة الكيلوجرامات.
      const grainIds = massRawIds.size ? massRawIds : rawIds;
      const bySource = new Map<string, number>();
      for (const line of recoveries) {
        const value = (Number(line.quantity) || 0) * (Number(line.unitValue) || 0);
        if (value <= 0) continue;
        const key = recoverySourceIds.has(line.sourceProductId) ? line.sourceProductId : "";
        bySource.set(key, (bySource.get(key) ?? 0) + value);
      }
      try {
        for (const [sourceId, value] of bySource) {
          if (!sourceId) continue;
          const ids = new Set([...grainIds].filter((id) => poolProduct.get(id) === sourceId));
          pools = deductFromPools(pools, ids, value, "قيمة الأكياس المستردة", massByPool);
        }
        const unsourced = bySource.get("") ?? 0;
        if (unsourced > 0) {
          pools = deductFromPools(pools, grainIds, unsourced, "قيمة الأكياس المستردة", massByPool);
        }
      } catch (e) {
        recoveryError = e instanceof Error ? e.message : String(e);
      }
    }
    if (estimatedConversionCost > 0) {
      pools.push({
        id: "conversion",
        amount: Math.round(estimatedConversionCost * 100) / 100,
        targetProductIds: null,
      });
    }

    const byIndex = new Map<number, number>();
    let mode: "MASS" | "VALUE" | "QTY" = "MASS";
    let error: string | null = recoveryError;
    if (rows.length) {
      try {
        const result = allocateProductionCosts(rows, pools);
        rows.forEach((r, i) => byIndex.set(r.index, result.perOutput[i]));
        const modes = new Set(result.pools.map((p) => p.mode));
        mode = modes.has("QUANTITY") ? "QTY" : modes.has("VALUE") ? "VALUE" : "MASS";
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    return { byIndex, mode, error, abnormalCost: Math.round(abnormalCost * 100) / 100 };
  }, [
    outputs,
    selectedOutputs,
    selectedProducts,
    materials,
    losses,
    unitById,
    kiloUnit?.factor_to_reference,
    estimatedConversionCost,
    recoveryLinesTotal,
    recoveries,
    recoverySourceIds,
    selectedUom,
    lineMassKg,
    materialUnitCost,
    fuelIds,
    productsById,
  ]);

  // إعادة اقتراح هدف مواد التعبئة الآلية عند تغيّر النواتج (إضافة/حذف/تبديل صنف).
  const outputProductKey = outputs.map((o) => o.productId).join("|");
  useEffect(() => {
    setMaterials((current) => {
      let changed = false;
      const next = current.map((line) => {
        if (!line.targetsAuto) return line;
        const product = productsById.get(line.productId);
        if (!product) return line;
        const suggested = suggestTargetsFor(product, outputs);
        if (suggested.join("|") === line.targets.join("|")) return line;
        changed = true;
        return { ...line, targets: suggested };
      });
      return changed ? next : current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputProductKey, productsById]);

  const submit = useMutation({
    mutationFn: async () => {
      const cleanMaterials: ProductionMaterialInput[] = materials.map((line) => ({
        product_id: line.productId,
        quantity: Number(line.quantity),
        uom_id: line.uomId || null,
        batch_id: line.batchId || null,
        // تخصيص تكلفة المادة لنواتج بعينها (فقط النواتج الموجودة فعلاً في التشغيلة).
        allocation_target_product_ids: (() => {
          const present = new Set(outputs.map((o) => o.productId));
          const t = line.targets.filter((id) => present.has(id));
          return t.length && t.length < present.size ? t : null;
        })(),
      }));
      const cleanRecoveries: ProductionRecoveryInput[] = recoveries
        .filter((line) => line.productId && Number(line.quantity) > 0)
        .map((line) => ({
          product_id: line.productId,
          quantity: Number(line.quantity),
          uom_id: line.uomId || null,
          unit_value: Number(line.unitValue) || 0,
          // يُرسل المصدر فقط إن كان ما زال من حبوب التشغيلة وعندها أكثر من صنف حبوب.
          source_product_id:
            recoverySourceOptions.length > 1 && recoverySourceIds.has(line.sourceProductId)
              ? line.sourceProductId
              : null,
        }));
      // التوزيع بالوزن تلقائياً في الخادم: لا نرسل سعر البيع كقيمة توزيع
      // (كان يحوّل التوزيع إلى القيمة البيعية بدل الوزن فتختل تكلفة الأكياس).
      const cleanOutputs: ProductionOutputInput[] = outputs.map((line) => ({
        product_id: line.productId,
        quantity: Number(line.quantity),
        uom_id: line.uomId || null,
        allocation_value_per_base: null,
        batch_number: line.batchNumber.trim() || null,
        expiry_date: line.expiryDate || null,
      }));
      const cleanDirectCosts: ProductionDirectCostInput[] = directCosts
        .filter((line) => line.categoryId && Number(line.amount) > 0)
        .map((line) => ({
          category_id: line.categoryId,
          amount: Number(line.amount),
          basis: "تحميل مباشر على التشغيلة",
          // طريقة السداد موحّدة من السلة لكل بنود التكلفة المباشرة.
          payment_method: costSettlement.method || "cash",
          payment_method_id: costSettlement.paymentMethodId || costSettlement.method || "cash",
          cashbox_id: costSettlement.cashboxId || null,
          bank_account_id: costSettlement.bankAccountId || null,
          account_id: costSettlement.chartAccountId || null,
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
          recoveries: cleanRecoveries,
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
        recoveries: cleanRecoveries,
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
    setCostSettlement({ method: "cash", paymentMethodId: "cash" });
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

  /** نهاية قسم التكاليف: زر الإنتاج. */
  const goToSubmit = () => focusElement(submitButtonRef.current);

  /* ── أقسام الشاشة: التعبئة والفاقد مطويان افتراضياً، ويفتحان تلقائياً عند وجود بنود ── */
  const [packagingOpenState, setPackagingOpenState] = useState<boolean | null>(null);
  const [lossesOpenState, setLossesOpenState] = useState<boolean | null>(null);
  const [showAdditional, setShowAdditional] = useState(false);
  /* الملاحظة المحفوظة (عند التعديل) تفتح حاوية المعلومات الإضافية تلقائياً */
  useEffect(() => {
    if (notes.trim()) setShowAdditional(true);
  }, [notes]);
  const packagingSearchInputRef = useRef<HTMLInputElement | null>(null);
  const costSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lossSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [focusCostKey, setFocusCostKey] = useState<string | null>(null);
  const [focusCostRequest, setFocusCostRequest] = useState(0);
  const [focusLossKey, setFocusLossKey] = useState<string | null>(null);
  const [focusLossRequest, setFocusLossRequest] = useState(0);

  const isPackagingProduct = useCallback(
    (productId: string) => productsById.get(productId)?.item_class === "PACKAGING",
    [productsById],
  );
  const rawMaterialCount = materials.filter(
    (m) => m.productId && !isFuelLine(m.productId) && !isPackagingProduct(m.productId),
  ).length;
  const packagingCount = materials.filter(
    (m) => m.productId && isPackagingProduct(m.productId),
  ).length;
  const packagingOpen = packagingOpenState ?? packagingCount > 0;
  const [recoveryOpenState, setRecoveryOpenState] = useState<boolean | null>(null);
  const recoveryOpen = recoveryOpenState ?? recoveries.length > 0;
  const recoverySearchInputRef = useRef<HTMLInputElement | null>(null);
  const handlePickRecovery = (product: ProductionProduct) => {
    setRecoveries((current) => {
      const existing = current.findIndex((r) => r.productId === product.id);
      if (existing >= 0) return current;
      const cost = materialUnitCost(product);
      return [
        ...current,
        {
          productId: product.id,
          quantity: "",
          uomId: "",
          unitValue: cost > 0 ? String(Math.round(cost * 100) / 100) : "",
          sourceProductId: "",
        },
      ];
    });
  };
  const lossesOpen = lossesOpenState ?? losses.length > 0;

  const rawFinderProducts = useMemo(
    () => materialFinderProducts.filter((p) => p.item_class !== "PACKAGING"),
    [materialFinderProducts],
  );
  const packagingFinderProducts = useMemo(
    () => materialFinderProducts.filter((p) => p.item_class === "PACKAGING"),
    [materialFinderProducts],
  );

  /** تكلفة مجموعة من المواد المصروفة (خام / تعبئة) بالمتوسط المرجح. */
  const materialCostWhere = (predicate: (product: ProductionProduct) => boolean) =>
    materials.reduce((sum, line) => {
      const product = productsById.get(line.productId);
      const qty = Number(line.quantity) || 0;
      if (!product || qty <= 0 || fuelIds.has(product.id) || !predicate(product)) return sum;
      const uom = selectedUom(product, line.uomId);
      return sum + qty * Number(uom?.factor ?? 1) * materialUnitCost(product);
    }, 0);
  const estimatedPackagingCost = materialCostWhere((p) => p.item_class === "PACKAGING");
  const estimatedRawCost = materialCostWhere((p) => p.item_class !== "PACKAGING");

  /** النواتج المتاحة لتخصيص تكلفة مادة (تظهر المنتقي عند وجود ناتجين فأكثر). */
  const targetOptions: TargetOption[] = outputs
    .filter((o, i, arr) => o.productId && arr.findIndex((x) => x.productId === o.productId) === i)
    .map((o) => {
      const p = productsById.get(o.productId);
      return {
        productId: o.productId,
        name: p?.name_ar ?? "—",
        hint: p?.package_weight_kg ? `${fmtNum(Number(p.package_weight_kg))} كجم` : null,
      };
    });

  const materialGridLines = (filter: (productId: string) => boolean) =>
    materials
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.productId && !isFuelLine(line.productId) && filter(line.productId))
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
          adornment:
            targetOptions.length > 1 ? (
              <MaterialTargetPicker
                value={line.targets}
                options={targetOptions}
                onChange={(targets) => updateMaterial(index, { targets, targetsAuto: false })}
              />
            ) : null,
          batchMode: product?.tracking === "BATCH" ? ("pick" as const) : null,
          batchId: line.batchId,
          batchOptions: availableBatches(line.productId).map((batch) => ({
            id: batch.id,
            label: `${batch.batch_number}${batch.expiry_date ? ` · ${batch.expiry_date}` : ""} · ${fmtNum(Number(batch.quantity))}`,
          })),
        };
      });

  /* ── باحث التكاليف المباشرة: بنود التكلفة (5251–5253) + مصروفات مسجّلة مسبقاً ── */
  const costCategoryById = useMemo(
    () => new Map(eligibleCostCategories.map((c) => [c.id, c])),
    [eligibleCostCategories],
  );
  const costCategoryName = (categoryId: string) => {
    const c = costCategoryById.get(categoryId);
    return (c?.name_ar || c?.account_name_ar || c?.name || "بند تكلفة").trim();
  };
  const unusedExpenseSources = expenseSources.filter(
    (source) => !expenses.some((line) => line.expenseLineId === source.expense_line_id),
  );
  const costFinderItems = useMemo(() => {
    const items: SellableProduct[] = [];
    if (canDirectPostCosts) {
      for (const c of eligibleCostCategories) {
        items.push({
          id: `cat:${c.id}`,
          name: (c.name_ar || c.account_name_ar || c.name || "").trim(),
          sku: c.account_code ?? null,
          sale_uoms: [],
          barcode: null,
          on_hand: 0,
          sale_price: 0,
          inventory_policy: null,
          item_class: null,
        } as unknown as SellableProduct);
      }
    }
    if (canAllocateExpenses) {
      for (const s of unusedExpenseSources) {
        items.push({
          id: `exp:${s.expense_line_id}`,
          name: `${s.account_name_ar || s.category_name || "مصروف"}${s.description ? ` — ${s.description}` : ""}`,
          sku: s.reference || null,
          sale_uoms: [],
          barcode: null,
          on_hand: 0,
          sale_price: Number(s.available_amount) || 0,
          inventory_policy: null,
          item_class: null,
        } as unknown as SellableProduct);
      }
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canDirectPostCosts, canAllocateExpenses, eligibleCostCategories, expenseSources, expenses]);

  const costLineKey = (kind: "d" | "e", index: number) => `${kind}:${index}`;
  const handlePickCost = (item: SellableProduct) => {
    if (item.id.startsWith("cat:")) {
      const categoryId = item.id.slice(4);
      const newIdx = directCosts.length;
      setDirectCosts((current) => [...current, blankDirectCost(categoryId)]);
      setFocusCostKey(costLineKey("d", newIdx));
      setFocusCostRequest((n) => n + 1);
      return;
    }
    const sourceId = item.id.slice(4);
    const source = expenseSources.find((s) => s.expense_line_id === sourceId);
    if (!source) return;
    setExpenses((current) =>
      current.some((l) => l.expenseLineId === sourceId)
        ? current
        : [
            ...current,
            {
              expenseLineId: sourceId,
              amount: String(source.available_amount),
              basis: "تحميل مباشر على التشغيلة",
              note: "",
            },
          ],
    );
  };

  const costGridLines: ProductionCostLine[] = [
    ...directCosts.map((line, index) => {
      const category = costCategoryById.get(line.categoryId);
      const isLabor = line.autoLabor || line.note === "أجور عمالة مباشرة";
      return {
        index,
        key: costLineKey("d", index),
        kind: "direct" as const,
        name: costCategoryName(line.categoryId),
        code: category?.account_code ?? null,
        amount: line.amount,
        note: line.note,
        autoLabor: Boolean(line.autoLabor),
        autoHint:
          isLabor && laborPerBag > 0
            ? `${fmtNum(laborUnits)} ${laborUnitWord} × ${fmtNum(laborPerBag)}`
            : null,
        canRecalc: isLabor && laborPerBag > 0 && !line.autoLabor,
      };
    }),
    ...expenses.map((line, index) => {
      const source = expenseSources.find((s) => s.expense_line_id === line.expenseLineId);
      return {
        index,
        key: costLineKey("e", index),
        kind: "expense" as const,
        name: source?.account_name_ar || source?.category_name || "تكلفة مباشرة",
        code: source?.account_code ?? null,
        amount: line.amount,
        note: line.note,
        reference: source?.reference ?? null,
      };
    }),
  ];
  const updateDirectCost = (index: number, values: Partial<DirectCostDraft>) =>
    setDirectCosts((current) =>
      current.map((item, i) => (i === index ? { ...item, ...values } : item)),
    );

  /* ── باحث الفاقد: فاقد وزني، أو فاقد عددي من أحد نواتج التشغيلة ── */
  const lossFinderItems = useMemo(() => {
    const items: SellableProduct[] = [];
    if (massUnits.length > 0) {
      items.push({
        id: "mass",
        name: "فاقد وزني",
        sku: kiloUnit?.short_name ?? "كجم",
        sale_uoms: [],
        barcode: null,
        on_hand: 0,
        sale_price: 0,
        inventory_policy: null,
        item_class: null,
      } as unknown as SellableProduct);
    }
    const seen = new Set<string>();
    for (const output of outputs) {
      if (!output.productId || seen.has(output.productId)) continue;
      seen.add(output.productId);
      const product = productsById.get(output.productId);
      if (!product) continue;
      items.push({
        id: `out:${product.id}`,
        name: `تالف من «${product.name_ar}»`,
        sku: product.sku ?? null,
        sale_uoms: [],
        barcode: null,
        on_hand: 0,
        sale_price: 0,
        inventory_policy: null,
        item_class: null,
      } as unknown as SellableProduct);
    }
    return items;
  }, [massUnits.length, kiloUnit?.short_name, outputs, productsById]);

  const lossLineKey = (index: number) => `l:${index}`;
  const addLoss = (productId: string, quantity = "") => {
    const newIdx = losses.length;
    setLosses((current) => [
      ...current,
      {
        type: "NORMAL",
        quantity,
        uomId: kiloUnit?.id ?? massUnits[0]?.id ?? "",
        productId,
        reason: "",
      },
    ]);
    setLossesOpenState(true);
    setFocusLossKey(lossLineKey(newIdx));
    setFocusLossRequest((n) => n + 1);
  };
  const lossKgOf = (line: LossDraft) => {
    const qty = Number(line.quantity) || 0;
    if (qty <= 0) return 0;
    if (line.productId) {
      const product = productsById.get(line.productId);
      if (!product) return 0;
      const baseUnit = unitById.get(product.base_uom_id ?? product.unit_id ?? "");
      return baseUnit?.dimension_code === "MASS" && baseUnit.factor_to_reference
        ? (qty * Number(baseUnit.factor_to_reference)) /
            Number(kiloUnit?.factor_to_reference ?? 1000)
        : product.package_weight_kg
          ? qty * Number(product.package_weight_kg)
          : 0;
    }
    const unit = unitById.get(line.uomId);
    return unit?.dimension_code === "MASS" && unit.factor_to_reference
      ? (qty * Number(unit.factor_to_reference)) / Number(kiloUnit?.factor_to_reference ?? 1000)
      : 0;
  };
  const lossGridLines: ProductionLossLine[] = losses.map((line, index) => {
    const product = line.productId ? productsById.get(line.productId) : undefined;
    const unit = unitById.get(line.uomId);
    return {
      index,
      key: lossLineKey(index),
      type: line.type,
      productName: product?.name_ar ?? null,
      quantity: line.quantity,
      unitLabel: product
        ? unitLabel(unitById.get(product.base_uom_id ?? product.unit_id ?? ""))
        : unit?.short_name || unit?.name_ar || "كجم",
      massUnits: massUnits.map((u) => ({ id: u.id, label: u.short_name || u.name_ar || "" })),
      uomId: line.uomId,
      reason: line.reason,
      kg: lossKgOf(line),
    };
  });
  const updateLoss = (index: number, values: Partial<LossDraft>) =>
    setLosses((current) => current.map((item, i) => (i === index ? { ...item, ...values } : item)));
  const abnormalLossKg = losses
    .filter((l) => l.type === "ABNORMAL")
    .reduce((s, l) => s + lossKgOf(l), 0);
  /** فرق ميزان الكتلة غير المفسَّر (مدخل − ناتج − فاقد مسجّل) لاقتراح فاقد بضغطة. */
  const unexplainedMassKg =
    Number.isFinite(estimatedMaterialMass) && Number.isFinite(estimatedOutputMass)
      ? Math.round((estimatedMaterialMass - estimatedOutputMass - estimatedLossMass) * 1000) / 1000
      : 0;

  const outputCount = outputs.filter((o) => o.productId).length;
  const warehouseOptions = (data?.warehouses ?? []).map((w) => ({
    id: w.id,
    name: w.name,
    name_ar: w.name_ar,
    is_default: Boolean(w.is_default),
  }));
  /** ما ينقص لإكمال التشغيلة — يظهر فوق زر الترحيل بدل زر معطل بلا تفسير. */
  const missingSteps: string[] = [];
  if (!warehouseId) missingSteps.push("المستودع");
  if (materials.filter((m) => m.productId && !isFuelLine(m.productId)).length === 0)
    missingSteps.push("مادة مصروفة");
  else if (materials.some((m) => m.productId && !(Number(m.quantity) > 0)))
    missingSteps.push("كميات المواد");
  if (outputCount === 0) missingSteps.push("ناتج مستلم");
  else if (outputs.some((o) => o.productId && !(Number(o.quantity) > 0)))
    missingSteps.push("كميات النواتج");
  if (!directCostsValid) missingSteps.push("مبالغ التكاليف");
  if (losses.some((l) => Number(l.quantity) > 0 && l.reason.trim().length < 3))
    missingSteps.push("سبب الفاقد");
  const submitDisabled =
    !formValid || submit.isPending || (isEditMode && (!canEditProduction || !editContext?.canEdit));

  const runTotalsRows: PosTotalsRow[] = [
    ...(rawMaterialCount > 0
      ? [
          {
            label: `المواد الخام (${toSystemDigits(rawMaterialCount)})`,
            value: `${withCurrencySymbol(fmtNum(estimatedRawCost), currencySymbol)}`,
          } as PosTotalsRow,
        ]
      : []),
    ...(packagingCount > 0
      ? [
          {
            label: `مواد التعبئة (${toSystemDigits(packagingCount)})`,
            value: (
              <span className="text-violet-600 dark:text-violet-400">
                {withCurrencySymbol(fmtNum(estimatedPackagingCost), currencySymbol)}
              </span>
            ),
          } as PosTotalsRow,
        ]
      : []),
    ...(estimatedDieselCost > 0
      ? [
          {
            label: `الديزل (${fmtNum(Number(dieselLine?.quantity) || 0)})`,
            value: `${withCurrencySymbol(fmtNum(estimatedDieselCost), currencySymbol)}`,
          } as PosTotalsRow,
        ]
      : []),
    ...(estimatedConversionCost > 0
      ? [
          {
            label: `التكاليف المباشرة (${toSystemDigits(
              directCosts.filter((d) => Number(d.amount) > 0).length +
                expenses.filter((e) => Number(e.amount) > 0).length,
            )})`,
            value: (
              <span className="text-sky-600 dark:text-sky-400">
                {withCurrencySymbol(fmtNum(estimatedConversionCost), currencySymbol)}
              </span>
            ),
          } as PosTotalsRow,
        ]
      : []),
    ...(estimatedLossMass > 0
      ? [
          {
            label:
              abnormalLossKg > 0
                ? `الفاقد (غير طبيعي ${fmtNum(abnormalLossKg)})`
                : "الفاقد الطبيعي",
            value: (
              <span className="font-mono text-rose-600 dark:text-rose-400">
                {fmtNum(estimatedLossMass)} كجم
              </span>
            ),
          } as PosTotalsRow,
        ]
      : []),
    ...(Number.isFinite(estimatedMaterialMass) &&
    Number.isFinite(estimatedOutputMass) &&
    estimatedMaterialMass > 0 &&
    estimatedOutputMass > 0
      ? [
          {
            label: "ميزان الكتلة (مدخل ← ناتج + فاقد)",
            value: (
              <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                {fmtNum(estimatedMaterialMass)} ← {fmtNum(estimatedOutputMass + estimatedLossMass)}
              </span>
            ),
          } as PosTotalsRow,
        ]
      : []),
  ];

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
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain scroll-smooth p-2 pb-40 sm:p-2.5 lg:overflow-hidden lg:pb-2.5 [-webkit-overflow-scrolling:touch]">
          <div className="grid shrink-0 grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:shrink lg:grid-cols-[minmax(0,1fr)_330px] lg:gap-2.5 lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_350px]">
            {/* ─── الحاوية الرئيسية: هوية مصنع المنشأة ─── */}
            <div
              className={cn(
                "relative min-w-0 flex flex-col rounded-2xl border bg-card shadow-xs lg:h-full lg:min-h-0 lg:overflow-hidden",
                isEditMode ? "border-amber-500/30" : "border-primary/20",
              )}
            >
              {/* ترويسة التشغيلة: أيقونة متدرجة + أيقونة شفافة كبيرة + أزرار أيقونية */}
              <div
                className={cn(
                  "relative shrink-0 overflow-hidden rounded-t-2xl border-b bg-gradient-to-l to-transparent px-3 py-3 sm:px-4",
                  isEditMode
                    ? "border-amber-500/20 from-amber-500/[0.1] via-amber-400/[0.04]"
                    : "border-primary/15 from-primary/[0.09] via-sky-500/[0.04]",
                )}
              >
                <Factory
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute -bottom-5 end-32 size-24 -rotate-6 sm:end-56",
                    isEditMode ? "text-amber-500/[0.08]" : "text-primary/[0.07]",
                  )}
                />
                <Cog
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute -top-4 end-14 size-14 sm:end-40",
                    isEditMode ? "text-amber-500/[0.07]" : "text-sky-500/[0.08]",
                  )}
                />
                <div className="relative flex items-center gap-3">
                  <span
                    className={cn(
                      "grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-md ring-1",
                      isEditMode
                        ? "from-amber-400 to-amber-600 shadow-amber-500/25 ring-amber-500/40"
                        : "from-primary to-sky-600 shadow-primary/25 ring-primary/40",
                    )}
                  >
                    {isEditMode ? (
                      <Pencil className="size-5" />
                    ) : (
                      <Factory className="size-5" strokeWidth={2.1} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-[15px] font-black text-foreground">
                        {isEditMode
                          ? `تعديل التشغيلة ${editContext?.order.order_number ?? ""}`
                          : "تشغيلة إنتاج جديدة"}
                      </h3>
                      {isEditMode && editContext && (
                        <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                          v{editContext.order.revision_count}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Wheat className="size-3 text-amber-500" />
                        {toSystemDigits(rawMaterialCount)} خام
                      </span>
                      {packagingCount > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Package2 className="size-3 text-violet-500" />
                          {toSystemDigits(packagingCount)} تعبئة
                        </span>
                      )}
                      <ArrowLeft className="size-3 opacity-60" />
                      <span className="inline-flex items-center gap-1">
                        <Package className="size-3 text-emerald-500" />
                        {toSystemDigits(outputCount)} ناتج
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isEditMode && editOrderId && (
                      <>
                        <ProductionIconButton
                          tone="neutral"
                          icon={History}
                          label="سجل التعديلات"
                          onClick={() => setRevisionsOpen(true)}
                        />
                        <Link
                          to="/production/orders"
                          title="إلغاء التعديل"
                          aria-label="إلغاء التعديل"
                          className="grid size-8 place-items-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 transition hover:bg-rose-500/15 dark:text-rose-400"
                        >
                          <X className="size-3.5" />
                        </Link>
                      </>
                    )}
                    <Link
                      to="/production/orders"
                      title="سجل التشغيلات"
                      aria-label="سجل التشغيلات"
                      className="grid size-8 place-items-center rounded-lg border border-border bg-background/80 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    >
                      <ClipboardList className="size-3.5" />
                    </Link>
                    {!isEditMode && (
                      <>
                        <Link
                          to="/milling/milling"
                          title="طحن حبوب العملاء"
                          aria-label="طحن حبوب العملاء"
                          className="grid size-8 place-items-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-600 transition hover:bg-amber-500/15 dark:text-amber-400"
                        >
                          <Wheat className="size-3.5" />
                        </Link>
                        <ProductionIconButton
                          tone="primary"
                          icon={RefreshCw}
                          label="تشغيلة جديدة (تفريغ الحقول)"
                          onClick={handleResetCounter}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* منطقة العمل القابلة للتمرير الداخلي */}
              <div className="space-y-3 rounded-b-2xl bg-muted/[0.15] p-2.5 sm:p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-6 custom-scrollbar">
                {isEditMode && !canEditProduction && (
                  <div className="flex items-center gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="size-4 shrink-0" />
                    <span>تعديل أوامر الإنتاج مسموح فقط للمالك أو المدير أو المحاسب.</span>
                  </div>
                )}

                {isEditMode && canEditProduction && editContextQuery.isLoading && (
                  <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-muted/30 p-3.5 text-xs text-muted-foreground">
                    <RefreshCw className="size-4 shrink-0 animate-spin text-primary" />
                    <span>جارٍ تحميل بيانات تشغيلة الإنتاج وفحص موانع التعديل…</span>
                  </div>
                )}

                {isEditMode && canEditProduction && editContextQuery.isError && (
                  <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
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
                    <ProductionIconButton
                      tone="rose"
                      icon={RefreshCw}
                      label="إعادة المحاولة"
                      onClick={() => void editContextQuery.refetch()}
                    />
                  </div>
                )}

                {isEditMode && editContext && !editContext.canEdit && (
                  <div className="space-y-1.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-center gap-2 font-bold">
                      <ShieldAlert className="size-4 shrink-0 text-amber-500" />
                      <span>تعذر تعديل هذه التشغيلة لوجود الموانع التالية:</span>
                    </div>
                    <ul className="list-disc space-y-0.5 ps-6 text-[11px]">
                      {editContext.blockers.map((blocker, i) => (
                        <li key={i}>{blocker}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* ─── 1. المواد الخام ─── */}
                <ProductionSection
                  tone="amber"
                  icon={Wheat}
                  title="المواد الخام المصروفة"
                  subtitle="تُخصم من مخزون المنشأة بالمتوسط المرجّح"
                  chip={
                    rawMaterialCount > 0
                      ? `${toSystemDigits(rawMaterialCount)} مادة · ${
                          Number.isFinite(estimatedMaterialMass)
                            ? `${fmtNum(estimatedMaterialMass)} كجم`
                            : `${withCurrencySymbol(fmtNum(estimatedRawCost), currencySymbol)}`
                        }`
                      : undefined
                  }
                >
                  <InvoiceProductFinder
                    products={rawFinderProducts}
                    isRtl
                    tone="custody"
                    loading={query.isPending}
                    inputRef={materialSearchInputRef}
                    listId="production-material-results"
                    placeholder="ابحث عن مادة خام… ( / )"
                    ariaLabel="ابحث عن مادة خام لإضافتها"
                    emptyTitle="لا توجد مادة مطابقة"
                    priceOf={(item) => materialUnitCost(productsById.get(item.id))}
                    priceHint="تكلفة"
                    onPick={(item) => {
                      const product = productsById.get(item.id);
                      if (product) handlePickMaterial(product);
                    }}
                  />
                  <ProductionLinesGrid
                    kind="material"
                    isRtl
                    focusLineKey={focusMaterialKey}
                    focusLineRequest={focusMaterialRequest}
                    lines={materialGridLines((id) => !isPackagingProduct(id))}
                    onQuantityChange={(index, quantity) => updateMaterial(index, { quantity })}
                    onUnitChange={(index, uomId) => updateMaterial(index, { uomId })}
                    onBatchChange={(index, batchId) => updateMaterial(index, { batchId })}
                    onRemove={(index) =>
                      setMaterials((current) => current.filter((_, i) => i !== index))
                    }
                    onRequestAdd={() => materialSearchInputRef.current?.focus()}
                    onExitForward={() => focusElement(outputSearchInputRef.current)}
                    emptyTitle="لم تُصرف مواد خام بعد"
                    emptyHint="ابحث بالأعلى عن الحبوب أو المواد الأولية. الديزل يُحسب تلقائياً في الملخص."
                  />
                </ProductionSection>

                {/* ─── 2. النواتج المستلمة ─── */}
                <ProductionSection
                  tone="emerald"
                  icon={Package}
                  title="النواتج المستلمة"
                  subtitle="تنقل التكلفة إلى المخزون وتحدّث المتوسط المرجّح"
                  chip={
                    outputCount > 0
                      ? `${toSystemDigits(outputCount)} ناتج${
                          Number.isFinite(estimatedOutputMass)
                            ? ` · ${fmtNum(estimatedOutputMass)} كجم`
                            : ""
                        }`
                      : undefined
                  }
                >
                  <InvoiceProductFinder
                    products={outputFinderProducts}
                    isRtl
                    tone="delivery"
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
                    showCost
                    priceLabel="تكلفة الوحدة"
                    costCaption={null}
                    focusLineKey={focusOutputKey}
                    focusLineRequest={focusOutputRequest}
                    lines={outputs
                      .map((line, index) => ({ line, index }))
                      .filter(({ line }) => line.productId)
                      .map(({ line, index }) => {
                        const product = productsById.get(line.productId);
                        const choices = getUomChoices(product);
                        const uom = selectedUom(product, line.uomId);
                        const preview = outputAllocationPreview.byIndex.get(index);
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
                          unitCost:
                            preview != null && (Number(line.quantity) || 0) > 0
                              ? preview / (Number(line.quantity) || 1)
                              : 0,
                          allocatedPreview: preview,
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
                    onExitForward={() => focusElement(costSearchInputRef.current) || goToSubmit()}
                    emptyTitle="لا توجد نواتج بعد"
                    emptyHint="ابحث بالأعلى عن المنتجات التامة أو النواتج الجانبية وأدخل الكمية المستلمة."
                  />
                  {outputAllocationPreview.error ? (
                    <p className="mt-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] font-semibold text-destructive">
                      {outputAllocationPreview.error}
                    </p>
                  ) : outputCount > 1 ? (
                    <p className="mt-2 flex items-center gap-1.5 px-1 text-[10.5px] text-muted-foreground">
                      <Scale className="size-3 shrink-0 text-emerald-600" />
                      {outputAllocationPreview.mode === "MASS"
                        ? "التكلفة موزعة بالوزن (كجم) حسب وزن عبوة كل صنف، والمواد المخصّصة على نواتجها فقط."
                        : "بعض النواتج بلا وزن عبوة في بطاقة الصنف؛ وُزّعت تكلفتها بالكمية. أضف وزن العبوة لدقة أعلى."}
                    </p>
                  ) : null}
                </ProductionSection>

                {/* ─── 3. التكاليف المباشرة — نفس الباحث والبنود ─── */}
                <ProductionSection
                  tone="sky"
                  icon={Coins}
                  title="التكاليف المباشرة"
                  subtitle="أجور عمالة، وقود مقاس، تعبئة غير مخزنية — ما يخص هذه التشغيلة فقط"
                  chip={
                    costGridLines.length > 0
                      ? `${toSystemDigits(costGridLines.length)} بند · ${withCurrencySymbol(fmtNum(estimatedConversionCost), currencySymbol)}`
                      : undefined
                  }
                  actions={
                    <ProductionIconButton
                      tone="sky"
                      icon={FilePlus2}
                      label="تسجيل مصروف للاعتماد"
                      onClick={() => setQuickExpenseOpen(true)}
                    />
                  }
                >
                  {costFinderItems.length > 0 || costGridLines.length > 0 ? (
                    <InvoiceProductFinder
                      products={costFinderItems}
                      isRtl
                      tone="cost"
                      hideRoleBadge
                      inputRef={costSearchInputRef}
                      listId="production-cost-results"
                      placeholder="ابحث عن بند تكلفة: أجور، ديزل مقاس، تعبئة…"
                      ariaLabel="ابحث عن بند تكلفة مباشرة"
                      emptyTitle="لا يوجد بند تكلفة مطابق"
                      priceOf={(item) => (item.id.startsWith("exp:") ? item.sale_price : 0)}
                      priceHint="متاح"
                      renderLeading={(item, active) => (
                        <ProductionToneAvatar
                          tone="sky"
                          active={active}
                          icon={
                            item.id.startsWith("exp:")
                              ? Receipt
                              : costIconFor(costCategoryById.get(item.id.slice(4))?.account_code)
                          }
                        />
                      )}
                      renderMeta={(item) => (
                        <span className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                          {item.sku && (
                            <span className="font-mono">{toSystemDigits(item.sku)}</span>
                          )}
                          <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1 text-[9px] font-semibold text-sky-700 dark:text-sky-300">
                            {item.id.startsWith("exp:") ? "مصروف مسجّل" : "يُسدَّد الآن"}
                          </span>
                        </span>
                      )}
                      onPick={handlePickCost}
                    />
                  ) : (
                    <div className="rounded-xl border border-dashed border-sky-500/30 bg-sky-500/[0.04] p-3 text-[11px] text-muted-foreground">
                      لا توجد بنود تكلفة مباشرة متاحة. استخدم زر التسجيل لإرسال مصروف للاعتماد.
                    </div>
                  )}
                  {costGridLines.length > 0 ? (
                    <ProductionCostLinesGrid
                      lines={costGridLines}
                      currency={currencySymbol}
                      focusLineKey={focusCostKey}
                      focusLineRequest={focusCostRequest}
                      onAmountChange={(line, amount) =>
                        // الخروج من الحقل يعيد إرسال المبلغ نفسه: لا يوقف الاحتساب التلقائي للأجور.
                        (Number(amount) || 0) === (Number(line.amount) || 0) && amount !== ""
                          ? undefined
                          : line.kind === "direct"
                            ? updateDirectCost(line.index, { amount, autoLabor: false })
                            : setExpenses((current) =>
                                current.map((item, i) =>
                                  i === line.index ? { ...item, amount } : item,
                                ),
                              )
                      }
                      onNoteChange={(line, note) =>
                        line.kind === "direct"
                          ? updateDirectCost(line.index, { note })
                          : setExpenses((current) =>
                              current.map((item, i) =>
                                i === line.index ? { ...item, note } : item,
                              ),
                            )
                      }
                      onRecalc={(line) =>
                        updateDirectCost(line.index, {
                          amount: String(autoLaborAmount),
                          autoLabor: true,
                        })
                      }
                      onRemove={(line) =>
                        line.kind === "direct"
                          ? setDirectCosts((current) => current.filter((_, i) => i !== line.index))
                          : setExpenses((current) => current.filter((_, i) => i !== line.index))
                      }
                      onExitForward={() => {
                        if (packagingOpen) focusElement(packagingSearchInputRef.current);
                        else if (lossesOpen) focusElement(lossSearchInputRef.current);
                        else goToSubmit();
                      }}
                    />
                  ) : (
                    <DocumentLinesEmptyState
                      isRtl
                      shortcut={null}
                      onRequestAdd={() => costSearchInputRef.current?.focus()}
                      actionLabel="اختر بند تكلفة"
                      accentClassName="from-sky-400/25 to-sky-500/5 text-sky-600 ring-sky-500/20"
                      icon={Coins}
                      title="لا توجد تكاليف مباشرة (اختياري)"
                      hint="أجور العمالة تُحسب تلقائياً حسب وزن المواد الخام على أساس كيس 50 كجم، أو حسب عدد الوحدات عند تعذر معرفة الوزن. الإيجار والكهرباء والصيانة المشتركة تُسجّل كمصروفات عامة."
                    />
                  )}
                </ProductionSection>

                {/* ─── 4. مواد التعبئة والتغليف — اختيارية، تحت التكاليف المباشرة ─── */}
                <ProductionSection
                  tone="violet"
                  icon={Package2}
                  title="مواد التعبئة والتغليف"
                  subtitle="شوالات وجواني وأكياس تُصرف من المخزون"
                  collapsedHint={
                    packagingCount > 0
                      ? `${toSystemDigits(packagingCount)} مادة · ${withCurrencySymbol(fmtNum(estimatedPackagingCost), currencySymbol)}`
                      : "اضغط لإضافة شوالات أو أكياس للتشغيلة (اختياري)"
                  }
                  chip={
                    packagingCount > 0
                      ? `${toSystemDigits(packagingCount)} · ${withCurrencySymbol(fmtNum(estimatedPackagingCost), currencySymbol)}`
                      : undefined
                  }
                  collapsible
                  open={packagingOpen}
                  onToggle={() => {
                    const next = !packagingOpen;
                    setPackagingOpenState(next);
                    if (next) requestAnimationFrame(() => packagingSearchInputRef.current?.focus());
                  }}
                >
                  <InvoiceProductFinder
                    products={packagingFinderProducts}
                    isRtl
                    tone="packaging"
                    loading={query.isPending}
                    inputRef={packagingSearchInputRef}
                    listId="production-packaging-results"
                    placeholder="ابحث عن شوال أو كيس أو جونية…"
                    ariaLabel="ابحث عن مادة تعبئة لإضافتها"
                    emptyTitle="لا توجد مادة تعبئة مطابقة"
                    priceOf={(item) => materialUnitCost(productsById.get(item.id))}
                    priceHint="تكلفة"
                    onPick={(item) => {
                      const product = productsById.get(item.id);
                      if (product) handlePickMaterial(product);
                    }}
                  />
                  <ProductionLinesGrid
                    kind="material"
                    isRtl
                    focusLineKey={focusMaterialKey}
                    focusLineRequest={focusMaterialRequest}
                    lines={materialGridLines((id) => isPackagingProduct(id))}
                    onQuantityChange={(index, quantity) => updateMaterial(index, { quantity })}
                    onUnitChange={(index, uomId) => updateMaterial(index, { uomId })}
                    onBatchChange={(index, batchId) => updateMaterial(index, { batchId })}
                    onRemove={(index) =>
                      setMaterials((current) => current.filter((_, i) => i !== index))
                    }
                    onRequestAdd={() => packagingSearchInputRef.current?.focus()}
                    onExitForward={() => {
                      if (lossesOpen) focusElement(lossSearchInputRef.current);
                      else goToSubmit();
                    }}
                    emptyTitle="لا توجد مواد تعبئة"
                    emptyHint="مواد التعبئة لا تدخل في عدد وحدات الديزل والأجور."
                  />
                </ProductionSection>

                {/* ─── 4ب. أكياس المنشأة المستردة — مقايضة شوالات الحبوب ─── */}
                <ProductionSection
                  tone="violet"
                  icon={Recycle}
                  title="أكياس المنشأة المستردة"
                  subtitle="شوالات الحبوب المفرّغة تعود للمخزون وتُخصم قيمتها من تكلفة الحبوب"
                  collapsedHint={
                    recoveries.length > 0
                      ? `${toSystemDigits(recoveries.length)} صنف · ${withCurrencySymbol(fmtNum(recoveryLinesTotal), currencySymbol)}`
                      : "اضغط لإرجاع شوالات الحبوب إلى المخزون (اختياري)"
                  }
                  chip={
                    recoveries.length > 0
                      ? `− ${withCurrencySymbol(fmtNum(recoveryLinesTotal), currencySymbol)}`
                      : undefined
                  }
                  collapsible
                  open={recoveryOpen}
                  onToggle={() => {
                    const next = !recoveryOpen;
                    setRecoveryOpenState(next);
                    if (next) requestAnimationFrame(() => recoverySearchInputRef.current?.focus());
                  }}
                >
                  <InvoiceProductFinder
                    products={packagingFinderProducts}
                    isRtl
                    tone="packaging"
                    loading={query.isPending}
                    inputRef={recoverySearchInputRef}
                    listId="production-recovery-results"
                    placeholder="ابحث عن الشوال أو الكيس المسترد…"
                    ariaLabel="ابحث عن عبوة مستردة لإضافتها"
                    emptyTitle="لا توجد عبوة مطابقة"
                    priceOf={(item) => materialUnitCost(productsById.get(item.id))}
                    priceHint="تكلفة"
                    onPick={(item) => {
                      const product = productsById.get(item.id);
                      if (product) handlePickRecovery(product);
                    }}
                  />
                  <RecoveryLines
                    currency={currencySymbol}
                    lines={recoveries.map((line, index) => {
                      const product = productsById.get(line.productId);
                      const baseChoice = getUomChoices(product).find((c) => c.isBase);
                      return {
                        index,
                        key: `recovery-${line.productId}-${index}`,
                        name: product?.name_ar ?? "—",
                        sku: product?.sku ?? null,
                        quantity: line.quantity,
                        unitValue: line.unitValue,
                        unitLabel: baseChoice?.label ?? "وحدة",
                        sourceProductId: recoverySourceIds.has(line.sourceProductId)
                          ? line.sourceProductId
                          : "",
                      };
                    })}
                    sourceOptions={recoverySourceOptions}
                    onSourceChange={(index, sourceProductId) =>
                      setRecoveries((cur) =>
                        cur.map((r, i) => (i === index ? { ...r, sourceProductId } : r)),
                      )
                    }
                    onQuantityChange={(index, quantity) =>
                      setRecoveries((cur) =>
                        cur.map((r, i) => (i === index ? { ...r, quantity } : r)),
                      )
                    }
                    onValueChange={(index, unitValue) =>
                      setRecoveries((cur) =>
                        cur.map((r, i) => (i === index ? { ...r, unitValue } : r)),
                      )
                    }
                    onRemove={(index) => setRecoveries((cur) => cur.filter((_, i) => i !== index))}
                    onExitForward={() => {
                      if (lossesOpen) focusElement(lossSearchInputRef.current);
                      else goToSubmit();
                    }}
                  />
                </ProductionSection>

                {/* ─── 5. الفاقد الإنتاجي — قسم مطوي افتراضياً ─── */}
                <ProductionSection
                  tone="rose"
                  icon={Scale}
                  title="الفاقد الإنتاجي"
                  subtitle="الطبيعي يبقى في تكلفة النواتج، وغير الطبيعي يُفصل إلى حساب 5921"
                  collapsedHint={
                    losses.length > 0
                      ? `${toSystemDigits(losses.length)} فاقد · ≈ ${fmtNum(estimatedLossMass)} كجم`
                      : unexplainedMassKg > 0
                        ? `فرق غير مسجّل في ميزان الكتلة: ${fmtNum(unexplainedMassKg)} كجم`
                        : "اضغط لتسجيل فاقد وزني أو تالف من النواتج (اختياري)"
                  }
                  chip={
                    losses.length > 0
                      ? `${toSystemDigits(losses.length)} · ≈ ${fmtNum(estimatedLossMass)} كجم`
                      : undefined
                  }
                  actions={
                    lossesOpen && unexplainedMassKg > 0 && massUnits.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => addLoss("", String(unexplainedMassKg))}
                        title="تسجيل فرق ميزان الكتلة كفاقد"
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-700 transition hover:bg-rose-500/15 dark:text-rose-300"
                      >
                        <Wand2 className="size-3.5" />
                        <span className="tabular-nums">{fmtNum(unexplainedMassKg)} كجم</span>
                      </button>
                    ) : undefined
                  }
                  collapsible
                  open={lossesOpen}
                  onToggle={() => {
                    const next = !lossesOpen;
                    setLossesOpenState(next);
                    if (next) requestAnimationFrame(() => lossSearchInputRef.current?.focus());
                  }}
                >
                  <InvoiceProductFinder
                    products={lossFinderItems}
                    isRtl
                    tone="loss"
                    hideRoleBadge
                    inputRef={lossSearchInputRef}
                    listId="production-loss-results"
                    placeholder="فاقد وزني، أو تالف من أحد النواتج…"
                    ariaLabel="ابحث عن نوع الفاقد"
                    emptyTitle="أضف نواتج أولاً لتسجيل تالف منها"
                    priceOf={() => 0}
                    renderLeading={(item, active) => (
                      <ProductionToneAvatar
                        tone="rose"
                        active={active}
                        icon={item.id === "mass" ? Scale : PackageX}
                      />
                    )}
                    renderMeta={(item) => (
                      <span className="text-[10.5px] text-muted-foreground">
                        {item.id === "mass" ? "بالكيلوجرام أو بوحدة كتلة" : "بعدد وحدات الناتج"}
                      </span>
                    )}
                    onPick={(item) => addLoss(item.id === "mass" ? "" : item.id.slice(4))}
                  />
                  {lossGridLines.length > 0 ? (
                    <ProductionLossLinesGrid
                      lines={lossGridLines}
                      focusLineKey={focusLossKey}
                      focusLineRequest={focusLossRequest}
                      onTypeChange={(line, type) => updateLoss(line.index, { type })}
                      onQuantityChange={(line, quantity) => updateLoss(line.index, { quantity })}
                      onUnitChange={(line, uomId) => updateLoss(line.index, { uomId })}
                      onReasonChange={(line, reason) => updateLoss(line.index, { reason })}
                      onRemove={(line) =>
                        setLosses((current) => current.filter((_, i) => i !== line.index))
                      }
                      onExitForward={goToSubmit}
                    />
                  ) : (
                    <DocumentLinesEmptyState
                      isRtl
                      shortcut={null}
                      onRequestAdd={() => lossSearchInputRef.current?.focus()}
                      actionLabel="اختر نوع الفاقد"
                      accentClassName="from-rose-400/25 to-rose-500/5 text-rose-600 ring-rose-500/20"
                      icon={Scale}
                      title="لا يوجد فاقد مسجّل"
                      hint="اختر «فاقد وزني» للهدر بالكيلو، أو ناتجاً لتسجيل عبوات تالفة منه."
                    />
                  )}
                </ProductionSection>
              </div>
            </div>

            {/* ─── سلة التشغيلة: نفس بنية سلة فاتورة المبيعات ─── */}
            <div className="flex min-w-0 flex-col lg:h-full lg:min-h-0">
              <div className="relative flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:min-h-0 lg:flex-1">
                {/* ترويسة السلة: التاريخ • المستودع • إضافة — صف واحد كترويسة سلة فاتورة المشتريات */}
                <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
                  <div className="shrink-0">
                    <PosDatePicker
                      value={productionDate}
                      onChange={setProductionDate}
                      lang="ar"
                      label="تاريخ الإنتاج"
                      fiscalGuard
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <WarehousePicker
                      options={warehouseOptions}
                      value={warehouseId}
                      onChange={setWarehouseId}
                      lang="ar"
                      label="المستودع / المخزن"
                      onAddNew={() => setQuickWarehouseOpen(true)}
                      variant="pill"
                    />
                  </div>
                </div>

                <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain custom-scrollbar">
                  {/* ③ الديزل — البطاقة الكاملة نفسها كما في شاشة الطحن */}
                  {dieselEnabled && (
                    <>
                      <div className="px-3 py-2.5">
                        <MillingOperationCosts
                          mode="production"
                          variant="inline"
                          warehouseId={warehouseId}
                          milledBags={dieselBasis.units}
                          unitWord={dieselBasis.word}
                          showLabor={false}
                          followBags={!isEditMode}
                          title="ديزل التشغيلة"
                          breakdown={dieselBreakdown}
                          value={dieselCardValue}
                          onChange={handleDieselChange}
                        />
                      </div>
                    </>
                  )}

                  {/* طريقة سداد التكاليف المباشرة — حقل واحد في السلة كسلة الفاتورة */}
                  {directCosts.some((line) => Number(line.amount) > 0) && (
                    <div className="space-y-1.5 border-t border-border/60 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          <span className="grid size-4 place-items-center rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400">
                            <Wallet className="size-2.5" />
                          </span>
                          سداد التكاليف المباشرة
                        </span>
                        <span className="font-mono text-[11px] font-bold tabular-nums text-sky-700 dark:text-sky-300">
                          {withCurrencySymbol(fmtNum(directCostsTotal), currencySymbol)}
                        </span>
                      </div>
                      <DynamicPaymentSelector
                        context="expenses"
                        value={costSettlement.method || "cash"}
                        onChange={(method) =>
                          setCostSettlement((current) =>
                            current.method === method
                              ? current
                              : { method, paymentMethodId: method },
                          )
                        }
                        settlement={costSettlement}
                        onSettlementChange={setCostSettlement}
                        includeCredit
                      />
                    </div>
                  )}

                  {/* معلومات إضافية (الملاحظة) — نفس حاوية الإخفاء في سلة المبيعات */}
                  <div className="border-t border-border/60 px-3 py-1.5">
                    <button
                      type="button"
                      data-form-nav
                      onClick={() => setShowAdditional((visible) => !visible)}
                      aria-expanded={showAdditional}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                    >
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="size-3 text-primary" />
                        معلومات إضافية (الملاحظة)
                      </span>
                      {notes.trim() ? (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">
                          مُدخل
                        </span>
                      ) : (
                        <span className="text-[11px] text-primary">
                          {showAdditional ? "إخفاء ▲" : "إظهار ▼"}
                        </span>
                      )}
                    </button>
                    {showAdditional && (
                      <div className="mt-2 pb-1 animate-in fade-in duration-200">
                        <PosLabeledField
                          label="الملاحظة"
                          icon={<StickyNote className="size-3" />}
                          htmlFor="production-run-note"
                        >
                          <input
                            id="production-run-note"
                            value={notes}
                            onChange={(event) => setNotes(event.target.value)}
                            data-form-nav
                            placeholder="ملاحظة على التشغيلة (اختياري)"
                            className={POS_FIELD_CLASS}
                          />
                        </PosLabeledField>
                      </div>
                    )}
                  </div>
                </div>

                {/* الإجماليات + الترحيل — مثبتة أسفل السلة كما في سلة المبيعات */}
                <div
                  className={cn(
                    "shrink-0 space-y-2 border-t border-border/70 bg-card px-3 pb-2.5 pt-2",
                    !selfReferencingMaterial && "hidden lg:block",
                  )}
                >
                  <div className="hidden lg:block">
                    <PosTotalsCard
                      countLabel="المواد المصروفة"
                      count={visibleMaterialCount}
                      rows={runTotalsRows}
                      totalLabel="إجمالي تكلفة التشغيلة"
                      total={`${withCurrencySymbol(fmtNum(estimatedTotalRunCost), currencySymbol)}`}
                    />
                  </div>
                  {selfReferencingMaterial && (
                    <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] font-semibold leading-5 text-rose-700 dark:text-rose-300">
                      «{selfReferencingName}» مستخدم كمادة مصروفة وناتج في نفس التشغيلة. اختر مادة
                      خام أخرى أو أزل الناتج — تشغيلة تعيد إنتاج الصنف نفسه لا تُرحَّل ولا تُعكس.
                    </p>
                  )}
                  {!formValid && missingSteps.length > 0 && (
                    <div className="hidden flex-wrap items-center gap-1 text-[10.5px] text-muted-foreground lg:flex">
                      <CircleDashed className="size-3 shrink-0" />
                      <span>أكمل:</span>
                      {missingSteps.map((step) => (
                        <span
                          key={step}
                          className="rounded-full border border-border/70 bg-muted/50 px-1.5 py-px font-semibold"
                        >
                          {step}
                        </span>
                      ))}
                    </div>
                  )}
                  <button
                    ref={submitButtonRef}
                    type="button"
                    data-form-nav
                    disabled={submitDisabled}
                    onClick={handlePrimaryAction}
                    className={cn(
                      "hidden h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-md transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none lg:inline-flex",
                      isEditMode
                        ? "bg-amber-500 text-white shadow-amber-500/20 hover:bg-amber-600"
                        : "bg-primary text-primary-foreground shadow-primary/20 hover:opacity-95",
                    )}
                  >
                    {submit.isPending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : isEditMode ? (
                      <Pencil className="size-4" />
                    ) : (
                      <CheckCircle2 className="size-4" />
                    )}
                    <span className="truncate">
                      {submit.isPending
                        ? isEditMode
                          ? "جارٍ حفظ التعديل…"
                          : "جارٍ ترحيل التشغيلة…"
                        : isEditMode
                          ? "مراجعة وحفظ التعديل"
                          : "ترحيل تشغيلة الإنتاج"}
                    </span>
                    <kbd className="ms-1 rounded border border-current/25 px-1 text-[9px] font-medium opacity-80">
                      Ctrl+↵
                    </kbd>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        {/* شريط الإجمالي والترحيل على الجوال — ثابت أسفل الشاشة (نفس نمط الفواتير) */}
        <div className="fixed inset-x-0 bottom-0 z-40 flex flex-col gap-1.5 border-t border-border/80 bg-card/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur lg:hidden">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] text-muted-foreground">إجمالي تكلفة التشغيلة</span>
              <span className="block truncate font-mono text-base font-black tabular-nums text-foreground">
                {withCurrencySymbol(fmtNum(estimatedTotalRunCost), currencySymbol)}
              </span>
              <span className="block truncate text-[10px] text-muted-foreground">
                {visibleMaterialCount} مادة · {outputs.filter((o) => o.productId).length} ناتج
              </span>
            </div>
            <button
              type="button"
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
