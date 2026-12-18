import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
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
const PACKING_NAME_RE = /كيس|أكياس|اكياس|شوال|جونية|bag|sack/i;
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
  const [materialSearchQuery, setMaterialSearchQuery] = useState("");
  const [materialSearchOpen, setMaterialSearchOpen] = useState(false);
  const [materialHighlightIdx, setMaterialHighlightIdx] = useState(0);
  const materialSearchInputRef = useRef<HTMLInputElement | null>(null);
  const materialSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const materialQtyInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  const [outputSearchQuery, setOutputSearchQuery] = useState("");
  const [outputSearchOpen, setOutputSearchOpen] = useState(false);
  const [outputHighlightIdx, setOutputHighlightIdx] = useState(0);
  const outputSearchInputRef = useRef<HTMLInputElement | null>(null);
  const outputSearchDropdownRef = useRef<HTMLDivElement | null>(null);
  const outputQtyInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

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
  const dieselManual = useRef(false);
  const autoDieselId = useMemo(() => {
    if (isEditMode || costsSettings.data?.enabled === false) return "";
    const fuel = pickDefaultFuel(fuelProducts.items, costsSettings.data?.defaultDieselProductId);
    return fuel?.id ?? "";
  }, [isEditMode, costsSettings.data, fuelProducts.items]);

  const fuelIds = useMemo(
    () => new Set([autoDieselId, ...fuelProducts.items.map((f) => f.id)].filter(Boolean)),
    [autoDieselId, fuelProducts.items],
  );
  const rawBagsForFuel = useMemo(() => {
    const byId = new Map((data?.products ?? []).map((p) => [p.id, p]));
    return materials.reduce((sum, line) => {
      const product = byId.get(line.productId);
      // تُعدّ أكياس الحبوب فقط: يُستثنى الديزل/الوقود ومواد التعبئة (أكياس، شوالات).
      if (
        !product ||
        product.item_class !== "RAW_MATERIAL" ||
        fuelIds.has(product.id) ||
        PACKING_NAME_RE.test(`${product.name_ar ?? ""} ${product.name ?? ""}`)
      )
        return sum;
      const qty = Number(line.quantity) || 0;
      const uom = product.uoms.find((u) => u.unit_id === line.uomId);
      const baseQty = qty * (uom ? Number(uom.factor_to_base) || 1 : 1);
      const pkg = Number(product.package_weight_kg) || 0;
      return sum + (pkg > 0 ? baseQty / pkg : baseQty);
    }, 0);
  }, [materials, data?.products, fuelIds]);

  useEffect(() => {
    if (!autoDieselId || dieselManual.current) return;
    const rate = costsSettings.data?.productionFuelRatePerBag ?? 0;
    const qty = rate > 0 && rawBagsForFuel > 0 ? roundQty(rawBagsForFuel * rate) : 0;
    setMaterials((current) => {
      const idx = current.findIndex((m) => m.productId === autoDieselId);
      if (qty <= 0) return idx >= 0 ? current.filter((_, i) => i !== idx) : current;
      if (idx < 0)
        return [
          ...current,
          { productId: autoDieselId, quantity: String(qty), uomId: "", batchId: "" },
        ];
      if (current[idx].quantity === String(qty)) return current;
      return current.map((m, i) => (i === idx ? { ...m, quantity: String(qty) } : m));
    });
  }, [autoDieselId, rawBagsForFuel, costsSettings.data?.productionFuelRatePerBag]);

  /* أجور العمالة المباشرة = أكياس المواد الخام × أجر الكيس (الافتراضي 100).
   * يُنشأ السطر مرة واحدة، ثم يتبع مبلغه عدد الأكياس حتى يعدّله المستخدم. */
  const laborPerBag = costsSettings.data?.productionLaborDefault ?? 0;
  const autoLaborAmount =
    laborPerBag > 0 && rawBagsForFuel > 0
      ? Math.round(rawBagsForFuel * laborPerBag * 100) / 100
      : 0;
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
      !product.is_custody_item,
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

  const filteredMaterials = useMemo(() => {
    const q = materialSearchQuery.trim();
    if (!q) return materialProducts;
    return materialProducts.filter((item) =>
      fuzzyMatch(`${item.name_ar || ""} ${item.name || ""} ${item.sku || ""}`, q),
    );
  }, [materialProducts, materialSearchQuery]);

  const filteredOutputs = useMemo(() => {
    const q = outputSearchQuery.trim();
    if (!q) return outputProducts;
    return outputProducts.filter((item) =>
      fuzzyMatch(`${item.name_ar || ""} ${item.name || ""} ${item.sku || ""}`, q),
    );
  }, [outputProducts, outputSearchQuery]);

  // إغلاق قوائم البحث عند النقر خارجها
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        materialSearchDropdownRef.current &&
        !materialSearchDropdownRef.current.contains(target) &&
        materialSearchInputRef.current &&
        !materialSearchInputRef.current.contains(target)
      ) {
        setMaterialSearchOpen(false);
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
          if (materials.length === 0) {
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
  }, [materials.length]);

  const handlePickMaterial = (product: ProductionProduct) => {
    const existingIdx = materials.findIndex((m) => m.productId === product.id);
    if (existingIdx >= 0) {
      setMaterialSearchQuery("");
      setMaterialSearchOpen(false);
      materialQtyInputRefs.current.get(existingIdx)?.focus();
      materialQtyInputRefs.current.get(existingIdx)?.select();
      return;
    }
    const newIdx = materials.length;
    setMaterials((current) => [
      ...current,
      { productId: product.id, quantity: "", uomId: "", batchId: "" },
    ]);
    setMaterialSearchQuery("");
    setMaterialSearchOpen(false);
    setTimeout(() => {
      const el = materialQtyInputRefs.current.get(newIdx);
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
  };

  const handlePickOutput = (product: ProductionProduct) => {
    const newIdx = outputs.length;
    setOutputs((current) => [
      ...current,
      { productId: product.id, quantity: "", uomId: "", batchNumber: "", expiryDate: "" },
    ]);
    setOutputSearchQuery("");
    setOutputSearchOpen(false);
    setTimeout(() => {
      const el = outputQtyInputRefs.current.get(newIdx);
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
  };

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
    dieselManual.current = false;
    setMaterials([]);
    setOutputs([]);
    setDirectCosts([]);
    setExpenses([]);
    setLosses([]);
    setNotes("");
    setMaterialSearchQuery("");
    setOutputSearchQuery("");
    setMaterialSearchOpen(false);
    setOutputSearchOpen(false);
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
    if (materials[index]?.productId === autoDieselId && "quantity" in values) {
      dieselManual.current = true;
    }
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

  const quantityField = (el: HTMLElement | null) =>
    el?.querySelector<HTMLInputElement>("input") ?? null;

  /** وحدة الصرف/الناتج في الصف نفسه — الهدف التالي بعد الكمية داخل الصف. */
  const rowUomSelect = (selector: string, index: number) =>
    document.querySelectorAll<HTMLSelectElement>(selector)[index] ?? null;

  /** نهاية قسم التكاليف: زر الإنتاج. */
  const goToSubmit = () => focusElement(submitButtonRef.current);

  /**
   * سلوك Enter داخل صف واحد:
   *   الكمية ← وحدة الصرف ← دفعة الصرف (إن وجدت) ← نهاية الصف.
   * كان Enter في الكمية يقفز مباشرة إلى قسم النواتج فيتخطى الوحدة والدفعة.
   */
  const advanceWithinRow = (
    kind: "material" | "output",
    index: number,
    field: "qty" | "uom" | "extra",
  ) => {
    if (field === "qty") {
      const uom = rowUomSelect(
        kind === "material" ? "select[data-mat-uom]" : "select[data-out-uom]",
        index,
      );
      return focusElement(uom) || advanceFromRow(kind, index);
    }
    if (field === "uom" && kind === "material") {
      const batch = rowUomSelect("select[data-mat-batch]", index);
      if (batch) return focusElement(batch);
    }
    return advanceFromRow(kind, index);
  };

  /** نهاية صف مواد/ناتج: الصف التالي، وإلا أول تكلفة، وإلا زر الإنتاج. */
  const advanceFromRow = (kind: "material" | "output", index: number) => {
    if (kind === "material") {
      const next = materialQtyInputRefs.current.get(index + 1);
      if (next) return focusElement(next);
      return focusElement(outputSearchInputRef.current);
    }
    const next = outputQtyInputRefs.current.get(index + 1);
    if (next) return focusElement(next);
    return focusElement(firstCostField()) || goToSubmit();
  };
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
        className="flex-1 min-h-0 flex flex-col overflow-hidden p-2 sm:p-2.5 max-w-[1650px] w-full mx-auto"
      >
        {/* ─── الكاونتر الرئيسي: شبكة التشغيل (يمين) + سلة الملخص والترحيل (يسار) ─── */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12 gap-2.5 overflow-hidden">
          {/* الجانب الأيمن: المواد المصروفة + النواتج المستلمة + التكاليف المباشرة + الفاقد */}
          <div className="lg:col-span-7 xl:col-span-8 flex flex-col h-full min-h-0 rounded-2xl border border-border/80 bg-card shadow-xs overflow-hidden">
            {/* ترويسة بطاقة الإنتاج */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5 bg-muted/20 shrink-0">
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
                  <span>سجل التشغيلات</span>
                </Link>
                {!isEditMode && (
                  <>
                    <Link
                      to="/milling/milling"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    >
                      <span>طحن حبوب العملاء</span>
                      <ArrowLeft className="size-3" />
                    </Link>
                    <button
                      type="button"
                      onClick={handleResetCounter}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 cursor-pointer"
                      title="تفريغ الحقول وبدء تشغيلة جديدة"
                    >
                      <RefreshCw className="size-3" />
                      <span className="hidden sm:inline">عملية جديدة</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* منطقة العمل القابلة للتمرير الداخلي */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3.5 custom-scrollbar">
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
                      {translateRpcError(editContextQuery.error, "ar", "تعذر تحميل سياق التعديل.")}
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
              <div className="rounded-2xl border border-border/80 bg-surface-2/30 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wheat className="size-4 text-amber-500" />
                    <h4 className="text-xs font-bold text-foreground">
                      المواد المصروفة (تُخصم من مخزون المنشأة)
                    </h4>
                  </div>
                  <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                    {materials.length} مادة ·{" "}
                    {Number.isFinite(estimatedMaterialMass)
                      ? `${fmtNum(estimatedMaterialMass)} كجم`
                      : `${fmtNum(estimatedMaterialCost)} ${currencySymbol}`}
                  </span>
                </div>

                {/* شريط البحث التسامحي عن المواد الخام ومواد التعبئة */}
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3 text-muted-foreground">
                    <Search className="size-4" />
                  </div>
                  <input
                    ref={materialSearchInputRef}
                    type="text"
                    value={materialSearchQuery}
                    onFocus={() => setMaterialSearchOpen(true)}
                    onChange={(e) => {
                      setMaterialSearchQuery(e.target.value);
                      setMaterialSearchOpen(true);
                      setMaterialHighlightIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (!materialSearchOpen) setMaterialSearchOpen(true);
                        setMaterialHighlightIdx((prev) =>
                          Math.min(prev + 1, Math.max(0, filteredMaterials.length - 1)),
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setMaterialHighlightIdx((prev) => Math.max(prev - 1, 0));
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        if (filteredMaterials[materialHighlightIdx]) {
                          handlePickMaterial(filteredMaterials[materialHighlightIdx]);
                        }
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setMaterialSearchOpen(false);
                      }
                    }}
                    placeholder="ابحث عن مادة خام أو مادة تعبئة (اسم، كود) أو اضغط Enter للإضافة…"
                    className="h-10 w-full rounded-xl border border-border/80 bg-background ps-9 pe-9 text-xs font-medium text-foreground outline-none transition placeholder:text-muted-foreground hover:border-amber-500/50 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                  />
                  {materialSearchQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMaterialSearchQuery("");
                        materialSearchInputRef.current?.focus();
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

                {/* القائمة المنسدلة لنتائج البحث التسامحي للمواد */}
                {materialSearchOpen && (
                  <div
                    ref={materialSearchDropdownRef}
                    className="relative z-50 max-h-56 overflow-y-auto rounded-xl border border-border/80 bg-popover p-1 shadow-xl animate-in fade-in-50"
                  >
                    {query.isLoading && materialProducts.length === 0 ? (
                      <div className="p-3 text-center text-xs font-semibold text-muted-foreground">
                        جارٍ تحميل المواد…
                      </div>
                    ) : filteredMaterials.length === 0 ? (
                      <div className="p-3 text-center text-xs font-semibold text-muted-foreground">
                        {materialProducts.length === 0
                          ? "لا توجد مواد خام أو مواد تعبئة مخزنية مملوكة للمنشأة."
                          : "لا توجد مواد مطابقة للبحث"}
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredMaterials.map((item, idx) => {
                          const isHighlighted = idx === materialHighlightIdx;
                          const isAdded = materials.some((m) => m.productId === item.id);
                          const stock = availableQuantity(item.id);
                          const baseU = unitById.get(item.base_uom_id ?? item.unit_id ?? "");
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onMouseEnter={() => setMaterialHighlightIdx(idx)}
                              onClick={() => handlePickMaterial(item)}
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
                                <span className="truncate font-bold">{item.name_ar}</span>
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
                                    "text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums",
                                    isHighlighted
                                      ? "bg-white/20 text-white"
                                      : "border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                                  )}
                                >
                                  المتاح: {fmtNum(stock)} {unitLabel(baseU)}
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

                {/* أزرار سريعة للأصناف الشائعة */}
                {materials.length === 0 && !materialSearchQuery && materialProducts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      أصناف شائعة:
                    </span>
                    {materialProducts.slice(0, 5).map((item) => {
                      const stock = availableQuantity(item.id);
                      const baseU = unitById.get(item.base_uom_id ?? item.unit_id ?? "");
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handlePickMaterial(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition hover:border-amber-500/50 hover:bg-amber-500/10 active:scale-95 cursor-pointer"
                        >
                          <Plus className="size-2.5 text-amber-600" />
                          <span>{item.name_ar}</span>
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            ({fmtNum(stock)} {unitLabel(baseU)})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* قائمة بنود المواد المصروفة */}
                {materials.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {materials.map((line, index) => {
                      const product = products.find((item) => item.id === line.productId);
                      const uoms = getUomChoices(product);
                      const uom = selectedUom(product, line.uomId);
                      const batches = availableBatches(line.productId);
                      const stock = availableQuantity(line.productId);
                      const estUnit = materialUnitCost(product);
                      const estLineCost =
                        product && Number(line.quantity) > 0
                          ? Number(line.quantity) * Number(uom?.factor ?? 1) * estUnit
                          : 0;
                      return (
                        <div
                          key={`${line.productId}-${index}`}
                          className="rounded-xl border border-border/80 bg-background p-2.5 shadow-2xs space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Wheat className="size-3.5 shrink-0 text-amber-500" />
                              <span className="truncate text-xs font-bold text-foreground">
                                {product?.name_ar ?? "مادة"}
                              </span>
                              {product?.sku && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                  {product.sku}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {product && (
                                <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
                                  المتاح: {fmtNum(stock)}{" "}
                                  {unitLabel(
                                    unitById.get(product.base_uom_id ?? product.unit_id ?? ""),
                                  )}
                                  {estLineCost > 0
                                    ? ` · تقدير: ${fmtNum(estLineCost)} ${currencySymbol}`
                                    : ""}
                                </span>
                              )}
                              <button
                                type="button"
                                aria-label="حذف المادة"
                                onClick={() => {
                                  if (materials[index]?.productId === autoDieselId) {
                                    dieselManual.current = true;
                                  }
                                  setMaterials((current) => current.filter((_, i) => i !== index));
                                }}
                                className="rounded-full p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div
                            className={cn(
                              "grid gap-2 sm:grid-cols-2",
                              product?.tracking === "BATCH" ? "xl:grid-cols-3" : "xl:grid-cols-2",
                            )}
                          >
                            <MillingField label="الكمية المدخلة">
                              <QuantityInput
                                ref={(el) => {
                                  if (el) materialQtyInputRefs.current.set(index, el);
                                  else materialQtyInputRefs.current.delete(index);
                                }}
                                id={`mat-qty-${index}`}
                                data-form-nav=""
                                value={line.quantity === "" ? null : Number(line.quantity)}
                                onValueChange={(value) =>
                                  updateMaterial(index, {
                                    quantity: value == null ? "" : String(value),
                                  })
                                }
                                min={0}
                                decimals={3}
                                size="lg"
                                className={rowControlInputClass}
                                aria-label="كمية المادة المصروفة"
                                onKeyDown={(event) => {
                                  if (event.key !== "Enter") return;
                                  event.preventDefault();
                                  advanceWithinRow("material", index, "qty");
                                }}
                              />
                            </MillingField>
                            <MillingField label="وحدة الصرف">
                              <MillingSelect
                                data-mat-uom
                                value={line.uomId || uom?.id || ""}
                                onChange={(event) =>
                                  updateMaterial(index, { uomId: event.target.value })
                                }
                                onKeyDown={(e) => {
                                  // كمية ← وحدة ← دفعة ← الصف التالي ← النواتج ← التكاليف ← الإنتاج
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    advanceWithinRow("material", index, "uom");
                                  }
                                }}
                                className={rowSelectClass}
                              >
                                {uoms.map((choice) => (
                                  <option key={choice.id} value={choice.id}>
                                    {choice.label}
                                    {choice.isBase ? " (الأساس)" : ` × ${fmtNum(choice.factor)}`}
                                  </option>
                                ))}
                              </MillingSelect>
                            </MillingField>
                            {product?.tracking === "BATCH" && (
                              <MillingField label="دفعة الصرف">
                                <MillingSelect
                                  data-mat-batch
                                  value={line.batchId}
                                  onChange={(event) =>
                                    updateMaterial(index, { batchId: event.target.value })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key !== "Enter") return;
                                    e.preventDefault();
                                    advanceWithinRow("material", index, "extra");
                                  }}
                                  className={rowSelectClass}
                                >
                                  <option value="">تلقائي حسب السياسة</option>
                                  {batches.map((batch) => (
                                    <option key={batch.id} value={batch.id}>
                                      {batch.batch_number} · {fmtNum(Number(batch.quantity))}
                                      {batch.expiry_date ? ` · ${batch.expiry_date}` : ""}
                                    </option>
                                  ))}
                                </MillingSelect>
                              </MillingField>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border/70 p-3 text-center text-xs text-muted-foreground">
                    ابحث عن المواد المصروفة بالأعلى أو اختر من الأصناف الشائعة لإضافتها.
                  </div>
                )}
              </div>

              {/* ─── 2. النواتج المستلمة (نفس شريط البحث والاختصارات في الطحن والاستلام) ─── */}
              <div className="rounded-2xl border border-border/80 bg-surface-2/30 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package className="size-4 text-emerald-600" />
                    <h4 className="text-xs font-bold text-foreground">
                      النواتج المستلمة (تنقل التكلفة للمخزون وتحدّث المتوسط المرجح)
                    </h4>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {outputs.length} ناتج ·{" "}
                    {Number.isFinite(estimatedOutputMass)
                      ? `${fmtNum(estimatedOutputMass)} كجم`
                      : "—"}
                  </span>
                </div>

                {/* شريط البحث التسامحي عن النواتج */}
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
                      setOutputHighlightIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (!outputSearchOpen) setOutputSearchOpen(true);
                        setOutputHighlightIdx((prev) =>
                          Math.min(prev + 1, Math.max(0, filteredOutputs.length - 1)),
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setOutputHighlightIdx((prev) => Math.max(prev - 1, 0));
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        if (filteredOutputs[outputHighlightIdx]) {
                          handlePickOutput(filteredOutputs[outputHighlightIdx]);
                        }
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setOutputSearchOpen(false);
                      }
                    }}
                    placeholder="ابحث عن منتج تام أو ناتج جانبي (اسم، كود) أو اضغط Enter للإضافة…"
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
                    {query.isLoading && outputProducts.length === 0 ? (
                      <div className="p-3 text-center text-xs font-semibold text-muted-foreground">
                        جارٍ تحميل النواتج…
                      </div>
                    ) : filteredOutputs.length === 0 ? (
                      <div className="p-3 text-center text-xs font-semibold text-muted-foreground">
                        لا توجد أصناف نواتج مطابقة للبحث
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredOutputs.map((item, idx) => {
                          const isHighlighted = idx === outputHighlightIdx;
                          const isAdded = outputs.some((o) => o.productId === item.id);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onMouseEnter={() => setOutputHighlightIdx(idx)}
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
                                {isAdded && (
                                  <span
                                    className={cn(
                                      "text-[9px] px-1.5 py-0.2 rounded font-bold",
                                      isHighlighted
                                        ? "bg-white/30 text-white"
                                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                                    )}
                                  >
                                    مضاف
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {item.package_weight_kg ? (
                                  <span
                                    className={cn(
                                      "text-[10px] font-semibold px-2 py-0.5 rounded-full",
                                      isHighlighted
                                        ? "bg-white/20 text-white"
                                        : "border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                                    )}
                                  >
                                    {item.package_weight_kg} كجم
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
                {outputs.length === 0 && !outputSearchQuery && outputProducts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      أصناف شائعة:
                    </span>
                    {outputProducts.slice(0, 5).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handlePickOutput(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground transition hover:border-emerald-500/50 hover:bg-emerald-500/[0.04] active:scale-95 cursor-pointer"
                      >
                        <Plus className="size-2.5 text-emerald-600" />
                        <span>{item.name_ar || item.name}</span>
                        {item.package_weight_kg ? (
                          <span className="text-[9px] text-muted-foreground">
                            ({item.package_weight_kg} كجم)
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}

                {/* قائمة بنود النواتج المستلمة */}
                {outputs.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    {outputs.map((line, index) => {
                      const product = products.find((item) => item.id === line.productId);
                      const uoms = getUomChoices(product);
                      const uom = selectedUom(product, line.uomId);
                      return (
                        <div
                          key={`${line.productId}-${index}`}
                          className="rounded-xl border border-border/80 bg-background p-2.5 shadow-2xs space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Package className="size-3.5 shrink-0 text-emerald-600" />
                              <span className="truncate text-xs font-bold text-foreground">
                                {product?.name_ar || product?.name || "منتج ناتج"}
                              </span>
                              {product?.sku && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                  {product.sku}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              aria-label="حذف الناتج"
                              onClick={() =>
                                setOutputs((current) => current.filter((_, i) => i !== index))
                              }
                              className="rounded-full p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div
                            className={cn(
                              "grid gap-2 sm:grid-cols-2",
                              product?.tracking === "BATCH" ? "xl:grid-cols-4" : "xl:grid-cols-2",
                            )}
                          >
                            <MillingField label="الكمية الناتجة">
                              <QuantityInput
                                ref={(el) => {
                                  if (el) outputQtyInputRefs.current.set(index, el);
                                  else outputQtyInputRefs.current.delete(index);
                                }}
                                id={`out-qty-${index}`}
                                data-form-nav=""
                                value={line.quantity === "" ? null : Number(line.quantity)}
                                onValueChange={(value) =>
                                  updateOutput(index, {
                                    quantity: value == null ? "" : String(value),
                                  })
                                }
                                min={0}
                                decimals={3}
                                size="lg"
                                className={rowControlInputClass}
                                aria-label="كمية الناتج المستلم"
                                onKeyDown={(event) => {
                                  if (event.key !== "Enter") return;
                                  event.preventDefault();
                                  advanceWithinRow("output", index, "qty");
                                }}
                              />
                            </MillingField>
                            <MillingField label="وحدة الناتج">
                              <MillingSelect
                                data-out-uom
                                value={line.uomId || uom?.id || ""}
                                onChange={(event) =>
                                  updateOutput(index, { uomId: event.target.value })
                                }
                                onKeyDown={(e) => {
                                  // كمية ← وحدة ← دفعة/انتهاء ← التكاليف ← زر الإنتاج
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    advanceWithinRow("output", index, "uom");
                                  }
                                }}
                                className={rowSelectClass}
                              >
                                {uoms.map((choice) => (
                                  <option key={choice.id} value={choice.id}>
                                    {choice.label}
                                    {choice.isBase ? " (الأساس)" : ` × ${fmtNum(choice.factor)}`}
                                  </option>
                                ))}
                              </MillingSelect>
                            </MillingField>
                            {product?.tracking === "BATCH" && (
                              <>
                                <MillingField label="رقم دفعة الناتج">
                                  <MillingInput
                                    value={line.batchNumber}
                                    onChange={(event) =>
                                      updateOutput(index, { batchNumber: event.target.value })
                                    }
                                    onKeyDown={(event) => {
                                      if (event.key !== "Enter") return;
                                      event.preventDefault();
                                      advanceFromRow("output", index);
                                    }}
                                    placeholder="تلقائي عند تركه فارغاً"
                                    className="h-11"
                                  />
                                </MillingField>
                                <MillingField label="تاريخ الانتهاء">
                                  <MillingInput
                                    type="date"
                                    value={line.expiryDate}
                                    onChange={(event) =>
                                      updateOutput(index, { expiryDate: event.target.value })
                                    }
                                    onKeyDown={(event) => {
                                      if (event.key !== "Enter") return;
                                      event.preventDefault();
                                      advanceFromRow("output", index);
                                    }}
                                    className="h-11"
                                  />
                                </MillingField>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border/70 p-3 text-center text-xs text-muted-foreground">
                    ابحث عن النواتج المستلمة بالأعلى أو اختر من الأصناف الشائعة لإضافتها.
                  </div>
                )}
              </div>

              <MillingPanel>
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
                <div className="space-y-4 p-3 sm:p-4">
                  {/* 1. المسار البسيط المباشر: اختر البند والمبلغ وطريقة السداد */}
                  {canDirectPostCosts && (
                    <div className="space-y-2.5">
                      {directCosts.length === 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border/80 bg-surface-2/30 p-3.5">
                          <div className="space-y-0.5">
                            <p className="text-xs font-bold text-foreground">
                              لا توجد تكاليف مباشرة مضافة بعد (اختياري)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              أضف مبلغًا مباشرًا يمكن ربطه بهذه التشغيلة فقط، مثل أجرة عامل خاص بها
                              أو وقود مقاس لها أو مواد تعبئة غير مخزنية. لا تضف المصاريف المشتركة أو
                              المواد المصروفة من المخزون هنا.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setDirectCosts([blankDirectCost(eligibleCostCategories[0]?.id ?? "")])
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
                                onValueChange={(value) =>
                                  setDirectCosts((current) =>
                                    current.map((item, i) =>
                                      i === index
                                        ? {
                                            ...item,
                                            amount: value == null ? "" : String(value),
                                            autoLabor: false,
                                          }
                                        : item,
                                    ),
                                  )
                                }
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
                                  setDirectCosts((current) => current.filter((_, i) => i !== index))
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
                          تظهر هنا التكاليف المباشرة غير المربوطة بتشغيلة. أضف القيمة كاملة إذا كانت
                          تخص هذه التشغيلة.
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

              <MillingPanel>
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
          <div className="lg:col-span-5 xl:col-span-4 flex flex-col h-full min-h-0">
            <MillingPanel className="flex flex-col lg:min-h-0 lg:flex-1">
              <div className="shrink-0">
                <MillingSectionTitle
                  icon={<WarehouseIcon className="h-4 w-4" />}
                  title="ملخص التشغيلة (السلة)"
                  subtitle="بيانات التشغيلة وحساب التكلفة الفوري"
                  action={
                    <span className="rounded-xl border border-border/70 bg-surface-2/60 px-2.5 py-1 text-[11px] font-bold tabular-nums text-muted-foreground">
                      {materials.filter((m) => m.productId).length} مادة ·{" "}
                      {outputs.filter((o) => o.productId).length} ناتج
                    </span>
                  }
                />
              </div>

              <div className="space-y-3 p-3 xl:min-h-0 xl:flex-1 xl:overflow-y-auto custom-scrollbar">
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

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <MillingField label="تاريخ الإنتاج *">
                      <PosDatePicker
                        value={productionDate}
                        onChange={setProductionDate}
                        lang="ar"
                        label="تاريخ الإنتاج"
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

                {/* تفصيل التكاليف المحسوبة تلقائياً — بطاقة POS */}
                <PosTotalsCard
                  countLabel="المواد المصروفة"
                  count={materials.filter((m) => m.productId).length}
                  rows={[
                    {
                      label: "تكلفة المواد (متوسط مرجح تقديري)",
                      value: `${fmtNum(estimatedMaterialCost)} ${currencySymbol}`,
                    },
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

              <div className="shrink-0 space-y-2.5 border-t border-border/60 bg-surface-1/95 p-3">
                {selfReferencingMaterial && (
                  <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] font-semibold leading-5 text-rose-700 dark:text-rose-300">
                    «{selfReferencingName}» مستخدم كمادة مصروفة وناتج في نفس التشغيلة. اختر مادة خام
                    أخرى أو أزل الناتج — تشغيلة تعيد إنتاج الصنف نفسه لا تُرحَّل ولا تُعكس.
                  </p>
                )}
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  عند الترحيل تُصرف المواد إلى الإنتاج تحت التنفيذ (1312)، وتُرسمل التكاليف المباشرة
                  إلى تكلفة النواتج (1313/1314) مع تحديث المتوسط المرجح تلقائياً.
                </p>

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
                    "inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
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
