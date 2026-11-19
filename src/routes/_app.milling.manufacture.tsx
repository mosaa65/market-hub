import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Coins,
  Package,
  Plus,
  Receipt,
  Scale,
  Sparkles,
  Trash2,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { translateRpcError } from "@/lib/errors/rpc-errors";
import {
  MillingField,
  MillingInput,
  MillingPanel,
  MillingSectionTitle,
  MillingSelect,
  StatTile,
  fmtNum,
} from "@/components/milling/milling-ui";
import { ProductPicker } from "@/components/products/product-picker";
import { WarehousePicker } from "@/components/warehouse/warehouse-picker";
import { WarehouseFormDialog } from "@/components/warehouse/warehouse-form-dialog";
import { CostCenterPicker, QuickCostCenterDialog } from "@/components/expenses/cost-center-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { QuantityInput } from "@/components/ui/quantity-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { QuickProductionExpenseDialog } from "@/components/expenses/quick-production-expense-dialog";
import { useExpenseLookups } from "@/hooks/use-expenses";
import { expenseKeys } from "@/lib/expenses/query-keys";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import {
  createAndPostProductionOrder,
  loadProductionBatches,
  loadProductionExpenseSources,
  loadProductionLookups,
  type ProductionDirectCostInput,
  type ProductionExpenseInput,
  type ProductionLossInput,
  type ProductionMaterialInput,
  type ProductionOutputInput,
  type ProductionProduct,
} from "@/lib/production/production-orders";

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
  allocationValue: string;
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
  allocationValue: "",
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

export function CompanyProductionPage() {
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const qc = useQueryClient();
  const db = supabase as any;
  const { hasRole, isPlatformSuperadmin } = useAuth();
  const canDirectPostCosts = hasRole("owner") || hasRole("manager") || isPlatformSuperadmin;
  const { currencySymbol } = useCompanyCurrency();
  const expenseLookups = useExpenseLookups();
  const query = useQuery({ queryKey: ["company-production"], queryFn: loadProductionLookups });
  /* بنود المصروفات المؤهلة في استعلام مستقل خفيف — إضافة مصروف لا تعيد جلب كل الشاشة. */
  const expenseSourcesQuery = useQuery({
    queryKey: ["company-production-expense-sources"],
    queryFn: loadProductionExpenseSources,
    staleTime: 15_000,
  });
  const data = query.data;
  const expenseData = expenseSourcesQuery.data;

  const [warehouseId, setWarehouseId] = useState("");
  const [costCenterId, setCostCenterId] = useState("");
  const [productionDate, setProductionDate] = useState(localDate);
  const [notes, setNotes] = useState("");
  const [materials, setMaterials] = useState<MaterialDraft[]>([blankMaterial()]);
  const [outputs, setOutputs] = useState<OutputDraft[]>([blankOutput()]);
  const [directCosts, setDirectCosts] = useState<DirectCostDraft[]>([]);
  const [expenses, setExpenses] = useState<ExpenseDraft[]>([]);
  const [losses, setLosses] = useState<LossDraft[]>([]);
  const [quickExpenseOpen, setQuickExpenseOpen] = useState(false);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [quickCostCenterOpen, setQuickCostCenterOpen] = useState(false);
  const [showPostedSources, setShowPostedSources] = useState(false);

  // تصنيفات تكاليف الإنتاج المؤهلة مرتبة ومزالة التكرار
  const eligibleCostCategories = useMemo(() => {
    const raw = (expenseLookups.data?.categories ?? [])
      .filter((c) => c.is_active && c.production_cost_eligible && c.account_id)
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

  const autoAllocateAllExpenses = () => {
    if (!expenseSources.length) {
      toast.info("لا توجد مصروفات تشغيل مرحّلة متاحة حتى تاريخ التشغيلة");
      return;
    }
    const newExpenses: ExpenseDraft[] = expenseSources.map((source) => ({
      expenseLineId: source.expense_line_id,
      amount: String(source.available_amount),
      basis: "تحميل مباشر على التشغيلة",
      note: "",
    }));
    setExpenses(newExpenses);
    setShowPostedSources(true);
    toast.success(`تم احتساب وتخصيص ${newExpenses.length} مصروف(ات) تشغيل تلقائياً على التشغيلة`);
  };

  useEffect(() => {
    if (!data) return;
    if (!warehouseId)
      setWarehouseId(data.warehouses.find((w) => w.is_default)?.id ?? data.warehouses[0]?.id ?? "");
    if (!costCenterId) {
      const productionCenter = data.centers.find(
        (center) =>
          center.code?.trim().toUpperCase() === "PROD" ||
          [center.name, center.name_ar].some((name) =>
            ["production", "الإنتاج", "الانتاج"].includes(
              name?.trim().toLocaleLowerCase("ar") ?? "",
            ),
          ),
      );
      setCostCenterId(
        productionCenter?.id ?? (data.centers.length === 1 ? data.centers[0].id : ""),
      );
    }
  }, [data, warehouseId, costCenterId]);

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
  const rawMaterialProducts = materialProducts.filter(
    (product) => product.item_class === "RAW_MATERIAL",
  );
  const packagingProducts = materialProducts.filter(
    (product) => product.item_class === "PACKAGING",
  );
  // السياسة المطبقة في الخادم (production.usecases): الناتج التام أو الجانبي يجب أن يكون
  // مخزونياً مملوكاً ومتاحاً للبيع.
  const outputProducts = products.filter(
    (product) =>
      product.inventory_policy === "TRACKED" &&
      !product.is_custody_item &&
      product.item_nature !== "SERVICE" &&
      product.is_sellable === true &&
      (product.item_class === "FINISHED_GOOD" || product.item_class === "BY_PRODUCT"),
  );
  const massUnits = data?.units.filter((u) => u.dimension_code === "MASS") ?? [];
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
  const availableQuantity = useCallback(
    (productId: string) => {
      if (!data || !warehouseId) return 0;
      const inventory = data.inventory.find(
        (i) => i.product_id === productId && i.warehouse_id === warehouseId,
      );
      return Number(inventory?.quantity ?? 0);
    },
    [data, warehouseId],
  );
  const availableBatches = useCallback(
    (productId: string) =>
      warehouseBatches.filter(
        (batch) => batch.product_id === productId && batch.warehouse_id === warehouseId,
      ),
    [warehouseBatches, warehouseId],
  );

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

  const pickerMaterials = useMemo(
    () =>
      materialProducts.map((product) => ({
        ...product,
        nameAr: product.name_ar,
        balanceKg: availableQuantity(product.id),
      })),
    [materialProducts, availableQuantity],
  );
  const pickerOutputs = useMemo(
    () => outputProducts.map((product) => ({ ...product, nameAr: product.name_ar })),
    [outputProducts],
  );

  const expenseSources = useMemo(() => {
    const raw = (expenseData?.expenseSources ?? []).filter(
      (source) =>
        source.cost_center_id === costCenterId &&
        Number(source.available_amount) > 0 &&
        (!productionDate || source.expense_date <= productionDate),
    );
    const seen = new Set<string>();
    return raw.filter((item) => {
      if (seen.has(item.expense_line_id)) return false;
      seen.add(item.expense_line_id);
      return true;
    });
  }, [expenseData?.expenseSources, costCenterId, productionDate]);
  const canAllocateExpenses = expenseData?.canAllocateExpenses ?? false;
  const expenseSourcesError = expenseData?.expenseSourcesError ?? null;
  const selectedCostCenter = data?.centers.find((center) => center.id === costCenterId);
  const selectedCostCenterLabel =
    selectedCostCenter?.name_ar || selectedCostCenter?.name || "مركز التكلفة المحدد";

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
      const cleanOutputs: ProductionOutputInput[] = outputs.map((line) => ({
        product_id: line.productId,
        quantity: Number(line.quantity),
        uom_id: line.uomId || null,
        allocation_value_per_base: Number(line.allocationValue) || 0,
        batch_number: line.batchNumber.trim() || null,
        expiry_date: line.expiryDate || null,
      }));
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
      const cleanLosses: ProductionLossInput[] = losses
        .filter((line) => Number(line.quantity) > 0)
        .map((line) => ({
          loss_type: line.type,
          quantity: Number(line.quantity),
          uom_id: line.productId ? null : line.uomId || null,
          product_id: line.productId || null,
          reason: line.reason.trim(),
        }));

      return createAndPostProductionOrder({
        warehouse_id: warehouseId,
        cost_center_id: costCenterId,
        production_date: productionDate,
        notes: notes.trim() || null,
        materials: cleanMaterials,
        outputs: cleanOutputs,
        expenses: cleanExpenses,
        direct_costs: cleanDirectCosts,
        losses: cleanLosses,
      });
    },
    onSuccess: async (orderId) => {
      const { data: order } = await db
        .from("production_orders")
        .select("order_number")
        .eq("id", orderId)
        .maybeSingle();
      toast.success(`تم ترحيل تشغيلة الإنتاج ${order?.order_number ?? ""}`);
      setMaterials([blankMaterial()]);
      setOutputs([blankOutput()]);
      setDirectCosts([]);
      setExpenses([]);
      setLosses([]);
      setNotes("");
      await qc.invalidateQueries({ queryKey: ["company-production"] });
      await qc.invalidateQueries({ queryKey: ["company-production-batches"] });
      await qc.invalidateQueries({ queryKey: ["company-production-expense-sources"] });
      await qc.invalidateQueries({ queryKey: ["company-production-order-history"] });
      await qc.invalidateQueries({ queryKey: expenseKeys.all });
      await qc.invalidateQueries({ queryKey: ["inventory"] });
      await qc.invalidateQueries({ queryKey: ["milling"] });
    },
    onError: (error) => toast.error(translateRpcError(error, "ar", "تعذر ترحيل تشغيلة الإنتاج.")),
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
    costCenterId &&
    productionDate &&
    materials.length > 0 &&
    materials.every((line) => line.productId && Number(line.quantity) > 0) &&
    outputs.length > 0 &&
    outputs.every((line) => line.productId && Number(line.quantity) > 0) &&
    (outputs.length < 2 || outputs.every((line) => Number(line.allocationValue) > 0)) &&
    directCostsValid &&
    allocatedExpensesValid &&
    losses.every(
      (line) =>
        !Number(line.quantity) ||
        (Boolean(line.uomId || line.productId) && line.reason.trim().length >= 3),
    ),
  );

  if (query.isLoading)
    return <div className="p-6 text-sm text-muted-foreground">جارٍ تحميل بيانات التصنيع…</div>;
  if (query.error) {
    return (
      <ModuleGuard moduleId="milling_operations">
        <div className="mx-auto max-w-5xl p-4">
          <PageHeader
            title="تصنيع منتجات المنشأة"
            subtitle="تعذر تحميل إعدادات المستودعات أو المنتجات أو الوحدات."
          />
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700">
            {String(query.error)}
          </div>
        </div>
      </ModuleGuard>
    );
  }

  const updateMaterial = (index: number, values: Partial<MaterialDraft>) =>
    setMaterials((current) =>
      current.map((line, i) => (i === index ? { ...line, ...values } : line)),
    );
  const updateOutput = (index: number, values: Partial<OutputDraft>) =>
    setOutputs((current) =>
      current.map((line, i) => (i === index ? { ...line, ...values } : line)),
    );
  const productOption = (product: ProductionProduct | undefined) =>
    product ? `${product.name_ar}${product.sku ? ` · ${product.sku}` : ""}` : "—";

  return (
    <ModuleGuard moduleId="milling_operations">
      <div
        ref={formScopeRef}
        data-form-nav-scope
        className="mx-auto max-w-7xl space-y-5 p-3 sm:p-5"
      >
        <PageHeader
          title="التصنيع والإنتاج"
          subtitle="أنشئ تشغيلة تنقل تكلفة المواد والتكاليف الصناعية المؤهلة إلى مخزون المنتجات الناتجة."
          actions={
            <div className="flex flex-wrap gap-2">
              <Link
                to="/production/orders"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-bold text-foreground hover:bg-muted"
              >
                <ClipboardList className="h-4 w-4" /> سجل التشغيلات
              </Link>
              <Link
                to="/milling/milling"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-bold text-foreground hover:bg-muted"
              >
                خدمة طحن حبوب العملاء <ArrowLeft className="h-3.5 w-3.5" />
              </Link>
              {/* الارتباط بمسار الطحن يبقى اختياريًا — الإنتاج وحدة مستقلة. */}
            </div>
          }
        />

        {/* تخطيط نقطة البيع: محتوى النموذج يميناً + لوحة ملخص ثابتة يساراً */}
        <div className="grid gap-4 xl:grid-cols-12 xl:items-start">
          <div className="space-y-4 xl:col-span-8">
            <MillingPanel>
              <MillingSectionTitle
                icon={<WarehouseIcon className="h-4 w-4" />}
                title="بيانات التشغيلة"
                subtitle="المستودع والتاريخ ومركز التكلفة"
              />
              <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-4">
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
                      className="h-10 min-w-0 flex-1 rounded-2xl border-amber-500/20 bg-amber-500/[0.035] text-xs hover:border-amber-500/50 hover:bg-amber-500/[0.07]"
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
                <MillingField label="مركز التكلفة *">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <CostCenterPicker
                      options={(data?.centers ?? []).map((c) => ({
                        id: c.id,
                        name: c.name,
                        name_ar: c.name_ar,
                        code: c.code,
                      }))}
                      value={costCenterId}
                      onChange={setCostCenterId}
                      lang="ar"
                      onAddNew={() => setQuickCostCenterOpen(true)}
                      className="h-10 min-w-0 flex-1 rounded-2xl border-primary/20 bg-primary/[0.035] text-xs hover:border-primary/50 hover:bg-primary/[0.07]"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickCostCenterOpen(true)}
                      className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 text-primary shadow-xs transition hover:border-primary/40 hover:bg-primary/15 active:scale-95 cursor-pointer"
                      title="إضافة مركز تكلفة جديد"
                      aria-label="إضافة مركز تكلفة جديد"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </MillingField>
                <MillingField label="تاريخ الإنتاج *">
                  <PosDatePicker
                    value={productionDate}
                    onChange={setProductionDate}
                    lang="ar"
                    label="تاريخ الإنتاج"
                    className="w-full"
                    controlClassName="h-10 rounded-2xl border-border/80 bg-background/80 text-xs"
                  />
                </MillingField>
                <MillingField label="ملاحظات">
                  <MillingInput
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="اختياري"
                    className="h-10 rounded-2xl"
                  />
                </MillingField>
              </div>
            </MillingPanel>
            <MillingPanel>
              <MillingSectionTitle
                title="المواد المصروفة"
                subtitle="تُخصم من مخزون المنشأة"
                action={
                  <button
                    type="button"
                    onClick={() => setMaterials((current) => [...current, blankMaterial()])}
                    className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-bold hover:bg-muted transition"
                  >
                    <Plus className="h-4 w-4" /> إضافة مادة
                  </button>
                }
              />
              <div className="space-y-2.5 p-3">
                {materials.map((line, index) => {
                  const product = products.find((item) => item.id === line.productId);
                  const uoms = getUomChoices(product);
                  const uom = selectedUom(product, line.uomId);
                  const batches = availableBatches(line.productId);
                  const stock = availableQuantity(line.productId);
                  const matQtyId = `mat-qty-${index}`;
                  const estUnit = materialUnitCost(product);
                  const estLineCost =
                    product && Number(line.quantity) > 0
                      ? Number(line.quantity) * Number(uom?.factor ?? 1) * estUnit
                      : 0;
                  return (
                    <div
                      key={index}
                      className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1.4fr_auto]"
                    >
                      <MillingField label="المادة / الصنف">
                        <ProductPicker
                          value={line.productId || null}
                          ariaLabel="اختيار المادة المصروفة"
                          placeholder="ابحث عن مادة خام أو مادة تعبئة…"
                          items={pickerMaterials}
                          nextFocusId={matQtyId}
                          onChange={(item) => {
                            updateMaterial(index, { productId: item.id, uomId: "", batchId: "" });
                          }}
                        />
                        {!materialProducts.length && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            لا توجد مواد خام أو مواد تعبئة مخزنية مملوكة للمنشأة. أصناف الأمانات
                            والمنتجات التامة لا تُصرف كمواد خام.
                          </p>
                        )}
                        {product && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            المتاح: {fmtNum(stock)}{" "}
                            {unitLabel(unitById.get(product.base_uom_id ?? product.unit_id ?? ""))}
                            {estLineCost > 0
                              ? ` · تقدير: ${fmtNum(estLineCost)} ${currencySymbol}`
                              : ""}
                          </p>
                        )}
                      </MillingField>
                      <MillingField label="الكمية المدخلة">
                        <QuantityInput
                          id={matQtyId}
                          data-form-nav=""
                          value={line.quantity === "" ? null : Number(line.quantity)}
                          onValueChange={(value) =>
                            updateMaterial(index, { quantity: value == null ? "" : String(value) })
                          }
                          min={0}
                          decimals={3}
                          size="lg"
                          className={rowControlInputClass}
                          unit={product ? uom?.label : undefined}
                          aria-label="كمية المادة المصروفة"
                        />
                      </MillingField>
                      <MillingField label="وحدة الصرف">
                        <MillingSelect
                          value={line.uomId || uom?.id || ""}
                          onChange={(event) => updateMaterial(index, { uomId: event.target.value })}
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
                      {product?.tracking === "BATCH" ? (
                        <MillingField
                          label="دفعة الصرف"
                          hint="حدد الدفعة عند اتباع سياسة MANUAL؛ وإلا يتبع الصرف استراتيجية FIFO/FEFO."
                        >
                          <MillingSelect
                            value={line.batchId}
                            onChange={(event) =>
                              updateMaterial(index, { batchId: event.target.value })
                            }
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
                      ) : (
                        <div className="flex items-end pb-2 text-[11px] text-muted-foreground">
                          قيمة الصرف تُحتسب بالمتوسط المرجح الفعلي من المخزون.
                        </div>
                      )}
                      <div className="flex items-end justify-end">
                        <button
                          type="button"
                          aria-label="حذف المادة"
                          onClick={() =>
                            setMaterials((current) =>
                              current.length > 1
                                ? current.filter((_, i) => i !== index)
                                : [blankMaterial()],
                            )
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
            </MillingPanel>

            <MillingPanel>
              <MillingSectionTitle
                title="النواتج المستلمة"
                subtitle="تنقل توزيع التكلفة إلى المخزون وتحدّث المتوسط المرجح"
                action={
                  <button
                    type="button"
                    onClick={() => setOutputs((current) => [...current, blankOutput()])}
                    className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-bold hover:bg-muted transition"
                  >
                    <Plus className="h-4 w-4" /> إضافة ناتج
                  </button>
                }
              />
              <div className="space-y-2.5 p-3">
                {outputs.map((line, index) => {
                  const product = products.find((item) => item.id === line.productId);
                  const uoms = getUomChoices(product);
                  const uom = selectedUom(product, line.uomId);
                  const outQtyId = `out-qty-${index}`;
                  return (
                    <div
                      key={index}
                      className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1.3fr_1fr_1fr_auto]"
                    >
                      <MillingField label="المنتج الناتج">
                        <ProductPicker
                          value={line.productId || null}
                          ariaLabel="اختيار المنتج الناتج"
                          placeholder="ابحث عن منتج تام أو ناتج جانبي…"
                          items={pickerOutputs}
                          nextFocusId={outQtyId}
                          onChange={(item) => {
                            const picked = products.find((p) => p.id === item.id);
                            updateOutput(index, {
                              productId: item.id,
                              uomId: "",
                              allocationValue:
                                picked?.sale_price && picked.sale_price > 0
                                  ? String(picked.sale_price)
                                  : line.allocationValue,
                            });
                          }}
                        />
                      </MillingField>
                      <MillingField label="الكمية الناتجة">
                        <QuantityInput
                          id={outQtyId}
                          data-form-nav=""
                          value={line.quantity === "" ? null : Number(line.quantity)}
                          onValueChange={(value) =>
                            updateOutput(index, { quantity: value == null ? "" : String(value) })
                          }
                          min={0}
                          decimals={3}
                          size="lg"
                          className={rowControlInputClass}
                          unit={product ? uom?.label : undefined}
                          aria-label="كمية الناتج المستلم"
                        />
                      </MillingField>
                      <MillingField label="وحدة الناتج">
                        <MillingSelect
                          value={line.uomId || uom?.id || ""}
                          onChange={(event) => updateOutput(index, { uomId: event.target.value })}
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
                      <MillingField
                        label="سعر البيع التقديري (لوحدة الأساس)"
                        hint={
                          outputs.length > 1
                            ? "مطلوب للتوزيع النسبي بين النواتج المشتركة."
                            : "يُستخدم عند تعدد النواتج لتوزيع التكلفة."
                        }
                      >
                        <QuantityInput
                          value={line.allocationValue === "" ? null : Number(line.allocationValue)}
                          onValueChange={(value) =>
                            updateOutput(index, {
                              allocationValue: value == null ? "" : String(value),
                            })
                          }
                          min={0}
                          decimals={2}
                          size="lg"
                          unit={currencySymbol}
                          className={rowControlInputClass}
                          aria-label="قيمة التوزيع التقديرية"
                        />
                      </MillingField>
                      {product?.tracking === "BATCH" ? (
                        <>
                          <MillingField label="رقم دفعة الناتج">
                            <MillingInput
                              value={line.batchNumber}
                              onChange={(event) =>
                                updateOutput(index, { batchNumber: event.target.value })
                              }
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
                              className="h-11"
                            />
                          </MillingField>
                        </>
                      ) : (
                        <div className="flex items-end pb-2 text-[11px] text-muted-foreground">
                          لا توجد دفعة لهذا الصنف.
                        </div>
                      )}
                      <div className="flex items-end justify-end">
                        <button
                          type="button"
                          aria-label="حذف الناتج"
                          onClick={() =>
                            setOutputs((current) =>
                              current.length > 1
                                ? current.filter((_, i) => i !== index)
                                : [blankOutput()],
                            )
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
            </MillingPanel>

            <MillingPanel>
              <MillingSectionTitle
                icon={<Coins className="h-4 w-4" />}
                title="تكاليف التصنيع والإنتاج"
                subtitle="أدخل بنود التكلفة مباشرةً (أجور، كهرباء، ديزل، تعبئة، صيانة) وتُضاف تلقائياً لتكلفة المنتج عند الترحيل."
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
                    {!canDirectPostCosts && costCenterId && (
                      <button
                        type="button"
                        onClick={() => setQuickExpenseOpen(true)}
                        className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 transition"
                      >
                        <Plus className="h-4 w-4" /> تسجيل مصروف للاعتماد
                      </button>
                    )}
                    {expenseSources.length > 0 && canAllocateExpenses && (
                      <button
                        type="button"
                        onClick={autoAllocateAllExpenses}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition cursor-pointer"
                        title="تحميل كل المصروفات المرحّلة المسبقة لهذا المركز تلقائياً"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> تحميل مصروفات سابقة (
                        {expenseSources.length})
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
                            لا توجد تكاليف تصنيع مضافة بعد (اختياري)
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            أضف الأجور أو الكهرباء أو الديزل أو التعبئة هنا مباشرة لتدخل في تكلفة
                            النواتج وتُرحَّل محاسبياً في ضغطة واحدة.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDirectCosts([blankDirectCost(eligibleCostCategories[0]?.id ?? "")])
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/15 transition cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> إضافة تكلفة تصنيع
                        </button>
                      </div>
                    ) : (
                      directCosts.map((line, index) => (
                        <div
                          key={index}
                          className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[1.8fr_1fr_1.4fr_1.2fr_auto]"
                        >
                          <MillingField label="بند التكلفة / الحساب">
                            <MillingSelect
                              value={line.categoryId}
                              onChange={(event) =>
                                setDirectCosts((current) =>
                                  current.map((item, i) =>
                                    i === index
                                      ? { ...item, categoryId: event.target.value }
                                      : item,
                                  ),
                                )
                              }
                              className={rowSelectClass}
                            >
                              <option value="">اختر بند التكلفة…</option>
                              {eligibleCostCategories.map((cat) => {
                                const official =
                                  cat.account_name_ar?.trim() ||
                                  cat.account_name?.trim() ||
                                  cat.name_ar ||
                                  cat.name;
                                return (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.account_code ? `${cat.account_code} · ` : ""}
                                    {official}
                                  </option>
                                );
                              })}
                            </MillingSelect>
                          </MillingField>

                          <MillingField label="المبلغ">
                            <QuantityInput
                              data-form-nav=""
                              value={line.amount === "" ? null : Number(line.amount)}
                              onValueChange={(value) =>
                                setDirectCosts((current) =>
                                  current.map((item, i) =>
                                    i === index
                                      ? { ...item, amount: value == null ? "" : String(value) }
                                      : item,
                                  ),
                                )
                              }
                              min={0}
                              decimals={2}
                              size="lg"
                              unit={currencySymbol}
                              className={rowControlInputClass}
                              aria-label="مبلغ تكلفة التصنيع"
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

                {/* 2. المسار الاختياري الثانوي: ربط مصروف تشغيل مرحّل مسبقاً (مثل فاتورة كهرباء/ديزل مجمعة) */}
                {!canAllocateExpenses && (
                  <p className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs leading-5 text-muted-foreground">
                    ربط المصروفات المرحّلة مسبقاً يتطلب صلاحية مالية (محاسب / مدير / مالك).
                    {expenseSourcesError ? (
                      <span className="sr-only"> {expenseSourcesError}</span>
                    ) : null}
                  </p>
                )}

                {canAllocateExpenses && (expenseSources.length > 0 || expenses.length > 0) && (
                  <div className="space-y-2.5 rounded-xl border border-border/60 bg-surface-2/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-foreground">
                          مصروفات تشغيل مرحّلة مسبقاً لمركز «{selectedCostCenterLabel}» (
                          {expenseSources.length} متاح)
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          استخدم هذا القسم فقط إذا كانت لديك فواتير كهرباء أو إيجار أو صيانة مسجلة
                          مسبقاً وتريد تحميل جزء منها أو كاملها على هذه التشغيلة.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {expenses.length === 0 && (
                          <button
                            type="button"
                            onClick={() => setShowPostedSources((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:bg-muted transition"
                          >
                            {showPostedSources ? "إخفاء المصروفات السابقة" : "تخصيص من مصروف سابق"}
                          </button>
                        )}
                        {(showPostedSources || expenses.length > 0) &&
                          expenses.length < expenseSources.length && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpenses((current) => [
                                  ...current,
                                  {
                                    expenseLineId: "",
                                    amount: "",
                                    basis: "تحميل مباشر على التشغيلة",
                                    note: "",
                                  },
                                ])
                              }
                              className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-bold hover:bg-muted transition"
                            >
                              <Plus className="h-3.5 w-3.5" /> ربط مصروف سابق
                            </button>
                          )}
                      </div>
                    </div>

                    {(showPostedSources || expenses.length > 0) &&
                      expenses.map((line, index) => {
                        const source = expenseSources.find(
                          (item) => item.expense_line_id === line.expenseLineId,
                        );
                        const isDuplicate = Boolean(
                          line.expenseLineId && duplicateExpenseIds.has(line.expenseLineId),
                        );
                        const exceedsAvailable = Boolean(
                          source && Number(line.amount) > Number(source.available_amount) + 0.005,
                        );
                        return (
                          <div
                            key={index}
                            className="grid gap-3 rounded-xl border border-border/60 bg-surface p-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1.4fr_1.2fr_auto]"
                          >
                            <MillingField label="مصدر المصروف المرحّل">
                              <MillingSelect
                                value={line.expenseLineId}
                                onChange={(event) => {
                                  const nextId = event.target.value;
                                  const selected = expenseSources.find(
                                    (item) => item.expense_line_id === nextId,
                                  );
                                  setExpenses((current) => {
                                    if (
                                      nextId &&
                                      current.some(
                                        (other, idx) =>
                                          idx !== index && other.expenseLineId === nextId,
                                      )
                                    ) {
                                      toast.warning("هذا البند مخصّص بالفعل في سطر آخر");
                                      return current;
                                    }
                                    return current.map((item, i) =>
                                      i === index
                                        ? {
                                            ...item,
                                            expenseLineId: nextId,
                                            amount: selected
                                              ? String(selected.available_amount)
                                              : "",
                                            basis: item.basis || "تحميل مباشر على التشغيلة",
                                          }
                                        : item,
                                    );
                                  });
                                }}
                                className={rowSelectClass}
                              >
                                <option value="">اختر مصروف تشغيل مرحّلاً</option>
                                {expenseSources.map((item) => {
                                  const accCode = item.account_code || item.code;
                                  const accName =
                                    item.account_name_ar || item.account_name || item.category_name;
                                  const alreadyPicked = expenses.some(
                                    (other, otherIdx) =>
                                      otherIdx !== index &&
                                      other.expenseLineId === item.expense_line_id,
                                  );
                                  return (
                                    <option
                                      key={item.expense_line_id}
                                      value={item.expense_line_id}
                                      disabled={alreadyPicked}
                                    >
                                      {accCode ? `${accCode} · ` : ""}
                                      {accName} ({item.reference}) · متاح{" "}
                                      {fmtNum(Number(item.available_amount))}
                                      {alreadyPicked ? " (مخصّص بسطر آخر)" : ""}
                                    </option>
                                  );
                                })}
                              </MillingSelect>
                              {source && (
                                <span className="mt-1 block text-[11px] text-muted-foreground">
                                  {`${source.account_code || source.code ? `${source.account_code || source.code} · ` : ""}${source.account_name_ar || source.account_name || source.category_name} · ${source.description} · المتاح ${fmtNum(Number(source.available_amount))} ${currencySymbol}`}
                                  {Number(source.allocated_amount) > 0
                                    ? ` · محمّل سابقاً ${fmtNum(Number(source.allocated_amount))}`
                                    : ""}
                                </span>
                              )}
                              {isDuplicate && (
                                <span className="mt-1 block text-[11px] font-semibold text-rose-600">
                                  لا يمكن اختيار نفس بند المصروف مرتين.
                                </span>
                              )}
                            </MillingField>
                            <MillingField
                              label="المبلغ المحمّل"
                              hint={
                                source
                                  ? `الحد الأقصى ${fmtNum(Number(source.available_amount))} ${currencySymbol}`
                                  : undefined
                              }
                            >
                              <QuantityInput
                                value={line.amount === "" ? null : Number(line.amount)}
                                onValueChange={(value) =>
                                  setExpenses((current) =>
                                    current.map((item, i) =>
                                      i === index
                                        ? { ...item, amount: value == null ? "" : String(value) }
                                        : item,
                                    ),
                                  )
                                }
                                min={0}
                                max={source ? Number(source.available_amount) : undefined}
                                decimals={2}
                                size="lg"
                                unit={currencySymbol}
                                className={rowControlInputClass}
                                aria-label="المبلغ المحمّل من المصروف"
                              />
                              {exceedsAvailable && (
                                <span className="mt-1 block text-[11px] font-semibold text-rose-600">
                                  يتجاوز الرصيد المتاح!
                                </span>
                              )}
                            </MillingField>
                            <MillingField label="أساس التحميل">
                              <MillingSelect
                                value={line.basis}
                                onChange={(event) =>
                                  setExpenses((current) =>
                                    current.map((item, i) =>
                                      i === index ? { ...item, basis: event.target.value } : item,
                                    ),
                                  )
                                }
                                className={rowSelectClass}
                              >
                                <option value="تحميل مباشر على التشغيلة">
                                  تحميل مباشر على التشغيلة
                                </option>
                                <option value="كتلة التشغيلة">كتلة التشغيلة</option>
                                <option value="ساعات تشغيل الماكينة">ساعات تشغيل الماكينة</option>
                                <option value="عدد الوحدات الناتجة">عدد الوحدات الناتجة</option>
                                <option value="قيمة المواد المستهلكة">قيمة المواد المستهلكة</option>
                              </MillingSelect>
                            </MillingField>
                            <MillingField label="ملاحظة">
                              <MillingInput
                                value={line.note}
                                onChange={(event) =>
                                  setExpenses((current) =>
                                    current.map((item, i) =>
                                      i === index ? { ...item, note: event.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder="اختياري"
                                className="h-11"
                              />
                            </MillingField>
                            <div className="flex items-end justify-end">
                              <button
                                type="button"
                                aria-label="حذف تخصيص المصروف"
                                onClick={() =>
                                  setExpenses((current) => current.filter((_, i) => i !== index))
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
                    disabled={!massUnits.length}
                    onClick={() =>
                      setLosses((current) => [
                        ...current,
                        {
                          type: "NORMAL",
                          quantity: "",
                          uomId: kiloUnit?.id ?? "",
                          productId: "",
                          reason: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-bold hover:bg-muted transition disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" /> إضافة فاقد
                  </button>
                }
              />
              {losses.length > 0 && (
                <div className="space-y-3 p-4">
                  {losses.map((line, index) => {
                    const lossUnitLabel = line.productId
                      ? unitLabel(
                          unitById.get(
                            products.find((p) => p.id === line.productId)?.base_uom_id ??
                              products.find((p) => p.id === line.productId)?.unit_id ??
                              "",
                          ),
                        )
                      : unitLabel(unitById.get(line.uomId));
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
                            unit={lossUnitLabel}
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
                                    i === index ? { ...item, productId: event.target.value } : item,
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

          {/* لوحة الملخص الثابتة — مثل سلة نقطة البيع: تحسب تكاليف المواد والتصنيع تلقائياً */}
          <div className="xl:col-span-4">
            <MillingPanel className="xl:sticky xl:top-4">
              <MillingSectionTitle
                title="ملخص التشغيلة (السلة)"
                subtitle="حساب تلقائي فوري لتكلفة التشغيل والترحيل في قيد واحد"
              />
              <div className="space-y-3 p-3">
                {/* بطاقة موجز رأس التشغيلة */}
                <div className="rounded-xl border border-border/70 bg-surface-2/40 p-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="flex items-center gap-1.5">
                      <WarehouseIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="font-semibold text-foreground">
                        {data?.warehouses.find((w) => w.id === warehouseId)?.name_ar ||
                          data?.warehouses.find((w) => w.id === warehouseId)?.name ||
                          "—"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 sm:justify-end">
                      <span className="tabular-nums text-muted-foreground">{productionDate}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Package className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="text-muted-foreground">{selectedCostCenterLabel}</span>
                    </div>
                    <div className="flex items-center gap-1.5 sm:justify-end">
                      <Receipt className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="tabular-nums text-muted-foreground">
                        {materials.filter((m) => m.productId).length} مادة ·{" "}
                        {outputs.filter((o) => o.productId).length} ناتج
                      </span>
                    </div>
                  </div>
                </div>

                {/* تفصيل التكاليف المحسوبة تلقائياً */}
                <div className="space-y-2 rounded-xl border border-border/70 bg-surface-2/30 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">تكلفة المواد (متوسط مرجح تقديري)</span>
                    <span className="font-bold tabular-nums text-foreground">
                      {fmtNum(estimatedMaterialCost)} {currencySymbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">
                      تكاليف التصنيع والتحويل (
                      {directCosts.filter((d) => Number(d.amount) > 0).length +
                        expenses.filter((e) => Number(e.amount) > 0).length}
                      )
                    </span>
                    <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {fmtNum(estimatedConversionCost)} {currencySymbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border/60 pt-2">
                    <span className="font-bold text-foreground">إجمالي تكلفة التشغيلة</span>
                    <span className="text-sm font-black tabular-nums text-primary">
                      {fmtNum(estimatedTotalRunCost)} {currencySymbol}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <StatTile
                    tone="emerald"
                    title="تكاليف التصنيع"
                    value={fmtNum(estimatedConversionCost)}
                    unit={currencySymbol}
                  />
                  <StatTile
                    tone="sky"
                    title="ميزان الكتلة (كجم)"
                    value={
                      Number.isFinite(estimatedMaterialMass) && Number.isFinite(estimatedOutputMass)
                        ? `${fmtNum(estimatedMaterialMass)} ← ${fmtNum(estimatedOutputMass + estimatedLossMass)}`
                        : "—"
                    }
                  />
                </div>

                <div className="rounded-xl border border-border/60 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  عند الترحيل تُصرف المواد إلى الإنتاج تحت التنفيذ (1312)، وتُرسمل تكاليف التصنيع
                  إلى تكلفة النواتج (1313/1314) مع تحديث المتوسط المرجح تلقائياً.
                </div>

                <button
                  type="button"
                  disabled={!formValid || submit.isPending}
                  onClick={() => submit.mutate()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />{" "}
                  {submit.isPending ? "جارٍ ترحيل التشغيلة…" : "ترحيل تشغيلة الإنتاج"}
                </button>
              </div>
            </MillingPanel>
          </div>
        </div>

        <QuickProductionExpenseDialog
          open={quickExpenseOpen}
          onOpenChange={setQuickExpenseOpen}
          costCenterId={costCenterId}
          costCenterName={selectedCostCenterLabel}
          warehouseId={warehouseId}
          defaultDate={productionDate}
          onExpenseAdded={async (createdEntryId, amount) => {
            const res = await expenseSourcesQuery.refetch();
            const freshSources = (res.data?.expenseSources ?? []).filter(
              (s) => s.cost_center_id === costCenterId && Number(s.available_amount) > 0,
            );
            const matched = createdEntryId
              ? freshSources.find((s) => s.expense_entry_id === createdEntryId)
              : undefined;
            if (matched) {
              setShowPostedSources(true);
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

        <QuickCostCenterDialog
          open={quickCostCenterOpen}
          onOpenChange={setQuickCostCenterOpen}
          onCreated={(newCenter) => {
            setCostCenterId(newCenter.id);
            setQuickCostCenterOpen(false);
            void qc.invalidateQueries({ queryKey: ["company-production"] });
          }}
        />
      </div>
    </ModuleGuard>
  );
}
