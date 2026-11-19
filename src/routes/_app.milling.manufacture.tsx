import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Package,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { ModuleGuard } from "@/lib/modules";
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
import { QuickProductionExpenseDialog } from "@/components/expenses/quick-production-expense-dialog";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import {
  createAndPostProductionOrder,
  loadProductionBatches,
  loadProductionExpenseSources,
  loadProductionLookups,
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
const localDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

export function CompanyProductionPage() {
  const formScopeRef = useFormNavigationScope<HTMLDivElement>();
  const qc = useQueryClient();
  const db = supabase as any;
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
  const [expenses, setExpenses] = useState<ExpenseDraft[]>([]);
  const [losses, setLosses] = useState<LossDraft[]>([]);
  const [quickExpenseOpen, setQuickExpenseOpen] = useState(false);
  const [quickWarehouseOpen, setQuickWarehouseOpen] = useState(false);
  const [quickCostCenterOpen, setQuickCostCenterOpen] = useState(false);

  const autoAllocateAllExpenses = () => {
    if (!expenseSources.length) {
      toast.info("لا توجد مصروفات تشغيل مرحّلة لهذا المركز");
      return;
    }
    const newExpenses: ExpenseDraft[] = expenseSources.map((source) => ({
      expenseLineId: source.expense_line_id,
      amount: String(source.available_amount),
      basis: "كتلة التشغيلة",
      note: "",
    }));
    setExpenses(newExpenses);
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
  // السياسة المطبقة في 9918: المنتج التام يكفي أن يكون مخزنياً مملوكاً؛ الناتج
  // الجانبي يجب أن يكون قابلاً للبيع لأنه بلا توزيع تكلفة في مسار البيع.
  const outputProducts = products.filter(
    (product) =>
      product.inventory_policy === "TRACKED" &&
      !product.is_custody_item &&
      (product.item_class === "FINISHED_GOOD" ||
        (product.item_class === "BY_PRODUCT" && product.is_sellable)),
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
      (source) => source.cost_center_id === costCenterId && Number(source.available_amount) > 0,
    );
    const seen = new Set<string>();
    return raw.filter((item) => {
      if (seen.has(item.expense_line_id)) return false;
      seen.add(item.expense_line_id);
      return true;
    });
  }, [expenseData?.expenseSources, costCenterId]);
  const canAllocateExpenses = expenseData?.canAllocateExpenses ?? false;
  const expenseSourcesError = expenseData?.expenseSourcesError ?? null;
  const selectedCostCenter = data?.centers.find((center) => center.id === costCenterId);
  const selectedCostCenterLabel =
    selectedCostCenter?.name_ar || selectedCostCenter?.name || "مركز التكلفة المحدد";
  const estimatedConversionCost = expenses.reduce(
    (sum, line) => sum + (Number(line.amount) || 0),
    0,
  );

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
      const cleanExpenses: ProductionExpenseInput[] = expenses
        .filter((line) => line.expenseLineId && Number(line.amount) > 0)
        .map((line) => ({
          expense_line_id: line.expenseLineId,
          amount: Number(line.amount),
          basis: line.basis.trim(),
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
      setExpenses([]);
      setLosses([]);
      setNotes("");
      await qc.invalidateQueries({ queryKey: ["company-production"] });
      await qc.invalidateQueries({ queryKey: ["company-production-batches"] });
      await qc.invalidateQueries({ queryKey: ["company-production-expense-sources"] });
      await qc.invalidateQueries({ queryKey: ["company-production-order-history"] });
      await qc.invalidateQueries({ queryKey: ["inventory"] });
      await qc.invalidateQueries({ queryKey: ["milling"] });
    },
    onError: (error) => toast.error(translateRpcError(error, "ar", "تعذر ترحيل تشغيلة الإنتاج.")),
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
    expenses.every(
      (line) => !line.expenseLineId || (Number(line.amount) > 0 && line.basis.trim().length >= 3),
    ) &&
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
                    className="h-10 rounded-2xl border-border/80 bg-background/80 text-xs"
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
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-bold"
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
                          onChange={(item) => {
                            updateMaterial(index, { productId: item.id, uomId: "", batchId: "" });
                            requestAnimationFrame(() => {
                              const el = document.getElementById(`mat-qty-${index}`);
                              el?.focus();
                              if (el instanceof HTMLInputElement) el.select();
                            });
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
                          </p>
                        )}
                      </MillingField>
                      <MillingField label="الكمية المدخلة">
                        <QuantityInput
                          id={`mat-qty-${index}`}
                          data-form-nav=""
                          value={line.quantity === "" ? null : Number(line.quantity)}
                          onValueChange={(value) =>
                            updateMaterial(index, { quantity: value == null ? "" : String(value) })
                          }
                          min={0}
                          decimals={3}
                          size="lg"
                          className="h-11 rounded-xl text-sm border-border/80 bg-background/80 focus:border-primary"
                          unit={
                            unitLabel(
                              unitById.get(product?.base_uom_id ?? product?.unit_id ?? ""),
                            ) || undefined
                          }
                          aria-label="كمية المادة المصروفة"
                        />
                      </MillingField>
                      <MillingField label="وحدة الصرف">
                        <MillingSelect
                          value={line.uomId || uom?.id || ""}
                          onChange={(event) => updateMaterial(index, { uomId: event.target.value })}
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
                        <div className="flex items-end text-[11px] text-muted-foreground">
                          قيمة الصرف تسجل من تكلفة المخزون الحالية.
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
                subtitle="تنقل توزيع التكلفة إلى المخزون"
                action={
                  <button
                    type="button"
                    onClick={() => setOutputs((current) => [...current, blankOutput()])}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-bold"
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
                          onChange={(item) => {
                            updateOutput(index, { productId: item.id, uomId: "" });
                            requestAnimationFrame(() => {
                              const el = document.getElementById(`out-qty-${index}`);
                              el?.focus();
                              if (el instanceof HTMLInputElement) el.select();
                            });
                          }}
                        />
                      </MillingField>
                      <MillingField label="الكمية الناتجة">
                        <QuantityInput
                          id={`out-qty-${index}`}
                          data-form-nav=""
                          value={line.quantity === "" ? null : Number(line.quantity)}
                          onValueChange={(value) =>
                            updateOutput(index, { quantity: value == null ? "" : String(value) })
                          }
                          min={0}
                          decimals={3}
                          size="lg"
                          className="h-11 rounded-xl text-sm border-border/80 bg-background/80 focus:border-primary"
                          unit={
                            unitLabel(
                              unitById.get(product?.base_uom_id ?? product?.unit_id ?? ""),
                            ) || undefined
                          }
                          aria-label="كمية الناتج المستلم"
                        />
                      </MillingField>
                      <MillingField label="وحدة الناتج">
                        <MillingSelect
                          value={line.uomId || uom?.id || ""}
                          onChange={(event) => updateOutput(index, { uomId: event.target.value })}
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
                        label="قيمة بيع تقديرية لوحدة الأساس"
                        hint={
                          outputs.length > 1
                            ? "للتوزيع النسبي لتكلفة الناتج المشترك فقط."
                            : "تستخدم فقط عند توزيع تكلفة عدة نواتج."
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
                            />
                          </MillingField>
                          <MillingField label="تاريخ الانتهاء">
                            <MillingInput
                              type="date"
                              value={line.expiryDate}
                              onChange={(event) =>
                                updateOutput(index, { expiryDate: event.target.value })
                              }
                            />
                          </MillingField>
                        </>
                      ) : (
                        <div className="flex items-end text-[11px] text-muted-foreground">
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
                title="تكاليف التصنيع والإنتاج"
                subtitle="مصروفات التشغيل التي تدخل تكلفة المنتج (تعبئة، كهرباء، ديزل، أجور) بدل أن تبقى مصروفات عامة. اختر مصروفاً مرحّلاً وحدّد المبلغ المحمّل على هذه التشغيلة."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    {expenseSources.length > 0 && canAllocateExpenses && (
                      <button
                        type="button"
                        onClick={autoAllocateAllExpenses}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition cursor-pointer"
                        title="احتساب وتخصيص كل مصروفات التشغيل المتاحة لهذا المركز تلقائياً"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> احتساب وتخصيص تلقائي (
                        {expenseSources.length})
                      </button>
                    )}
                    {costCenterId && canAllocateExpenses && (
                      <button
                        type="button"
                        onClick={() => setQuickExpenseOpen(true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 transition"
                      >
                        <Plus className="h-4 w-4" /> تسجيل مصروف تشغيل
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!expenseSources.length || !canAllocateExpenses}
                      onClick={() =>
                        setExpenses((current) => [
                          ...current,
                          { expenseLineId: "", amount: "", basis: "كتلة التشغيلة", note: "" },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" /> إضافة تكلفة للتشغيلة
                    </button>
                  </div>
                }
              />
              <div className="space-y-3 p-4">
                {!canAllocateExpenses && (
                  <p className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-xs leading-5 text-muted-foreground">
                    تعذر تحميل بنود مصروفات التشغيل. تحقق من صلاحية قراءة المالية.
                    {expenseSourcesError ? (
                      <span className="sr-only"> {expenseSourcesError}</span>
                    ) : null}
                  </p>
                )}
                {canAllocateExpenses && expenseSources.length === 0 && (
                  <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
                    <div>
                      <p className="text-sm font-semibold">لا توجد مصروفات تشغيل مرحّلة بعد</p>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {costCenterId
                          ? `سجّل مصروف التشغيل (تعبئة، كهرباء، أجور…) على مركز «${selectedCostCenterLabel}» من زر «تسجيل مصروف تشغيل» أعلاه، وسيظهر هنا تلقائياً بعد ترحيله.`
                          : "اختر مركز التكلفة في بيانات التشغيلة أولاً حتى تظهر مصروفات التشغيل المرتبطة به."}
                      </p>
                    </div>
                    {costCenterId && (
                      <button
                        type="button"
                        onClick={() => setQuickExpenseOpen(true)}
                        className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 transition"
                      >
                        <Plus className="size-4" /> تسجيل مصروف تشغيل
                      </button>
                    )}
                  </div>
                )}
                {expenses.map((line, index) => {
                  const source = expenseSources.find(
                    (item) => item.expense_line_id === line.expenseLineId,
                  );
                  return (
                    <div
                      key={index}
                      className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1.5fr_1.5fr_auto]"
                    >
                      <MillingField label="مصدر المصروف">
                        <MillingSelect
                          value={line.expenseLineId}
                          onChange={(event) => {
                            const selected = expenseSources.find(
                              (item) => item.expense_line_id === event.target.value,
                            );
                            setExpenses((current) =>
                              current.map((item, i) =>
                                i === index
                                  ? {
                                      ...item,
                                      expenseLineId: event.target.value,
                                      amount: selected
                                        ? String(selected.available_amount)
                                        : item.amount,
                                      // تُعبئة الأساس تلقائياً: الخادم يرفض التخصيص بلا أساس،
                                      // والمستخدم العادي لا يعرف ماذا يكتب هنا.
                                      basis: item.basis || "كتلة التشغيلة",
                                    }
                                  : item,
                              ),
                            );
                          }}
                        >
                          <option value="">اختر مصروف تشغيل مرحّلاً</option>
                          {expenseSources.map((item) => {
                            const accCode = item.account_code || item.code;
                            const accName =
                              item.account_name_ar || item.account_name || item.category_name;
                            const alreadyPicked = expenses.some(
                              (other, otherIdx) =>
                                otherIdx !== index && other.expenseLineId === item.expense_line_id,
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
                                {alreadyPicked ? " (مخصص بسطر آخر)" : ""}
                              </option>
                            );
                          })}
                        </MillingSelect>
                        {source && (
                          <span className="mt-1 block text-[11px] text-muted-foreground">
                            {`${source.account_code || source.code ? `${source.account_code || source.code} · ` : ""}${source.account_name_ar || source.account_name || source.category_name} · ${source.description} · صافي البند ${fmtNum(Number(source.net_amount))} · المتاح ${fmtNum(Number(source.available_amount))}`}
                            {Number(source.allocated_amount) > 0
                              ? ` · محمّل سابقاً ${fmtNum(Number(source.allocated_amount))}`
                              : ""}
                          </span>
                        )}
                      </MillingField>
                      <MillingField
                        label="المبلغ المحمّل على التشغيلة"
                        hint={
                          source
                            ? `المتاح للتخصيص ${fmtNum(Number(source.available_amount))}${Number(source.allocated_amount) > 0 ? ` — محمّل سابقاً ${fmtNum(Number(source.allocated_amount))}` : ""}`
                            : "اتركه كما هو لتحميل المبلغ المتاح كاملاً"
                        }
                      >
                        <MillingInput
                          inputMode="decimal"
                          max={source?.available_amount}
                          value={line.amount}
                          onChange={(event) =>
                            setExpenses((current) =>
                              current.map((item, i) =>
                                i === index ? { ...item, amount: event.target.value } : item,
                              ),
                            )
                          }
                        />
                      </MillingField>
                      <MillingField
                        label="أساس التحميل"
                        hint="يُستخدم للتوثيق في تقرير التكلفة — غالباً «كتلة التشغيلة» كافٍ"
                      >
                        <MillingSelect
                          value={line.basis}
                          onChange={(event) =>
                            setExpenses((current) =>
                              current.map((item, i) =>
                                i === index ? { ...item, basis: event.target.value } : item,
                              ),
                            )
                          }
                        >
                          <option value="">اختر الأساس…</option>
                          <option value="كتلة التشغيلة">كتلة التشغيلة (الافتراضي)</option>
                          <option value="ساعات تشغيل الماكينة">ساعات تشغيل الماكينة</option>
                          <option value="عدد الوحدات الناتجة">عدد الوحدات الناتجة</option>
                          <option value="قيمة المواد المستهلكة">قيمة المواد المستهلكة</option>
                          <option value="تحميل مباشر على التشغيلة">تحميل مباشر على التشغيلة</option>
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
            </MillingPanel>

            <MillingPanel>
              <MillingSectionTitle
                title="الفاقد الإنتاجي"
                subtitle="سجل الفاقد بوحدة كتلية؛ الطبيعي يُحمّل على المنتجات الجيدة، وغير الطبيعي يذهب إلى مصروف الفاقد."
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
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-bold disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" /> إضافة فاقد
                  </button>
                }
              />
              {losses.length > 0 && (
                <div className="space-y-3 p-4">
                  {losses.map((line, index) => (
                    <div
                      key={index}
                      className="grid gap-3 rounded-xl border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_2fr_auto]"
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
                        >
                          <option value="NORMAL">طبيعي</option>
                          <option value="ABNORMAL">غير طبيعي</option>
                        </MillingSelect>
                      </MillingField>
                      <MillingField label="الكمية">
                        <MillingInput
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(event) =>
                            setLosses((current) =>
                              current.map((item, i) =>
                                i === index ? { ...item, quantity: event.target.value } : item,
                              ),
                            )
                          }
                        />
                      </MillingField>
                      <MillingField
                        label={line.productId ? "الوحدة (وحدة الصنف)" : "وحدة الكتلة"}
                        hint={
                          line.productId
                            ? "الخادم يحوّل الكمية إلى مكافئ كتلي من صنف الناتج."
                            : "اختر صنفاً ناتجاً للفاقد العددي أو اتركه فارغاً لفاقد كتلي."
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
                          placeholder="يُطلب عند تسجيل الفاقد"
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
                  ))}
                </div>
              )}
            </MillingPanel>
          </div>

          {/* لوحة الملخص الثابتة — مثل سلة نقطة البيع: تلاحق الشاشة على الشاشات العريضة */}
          <div className="xl:col-span-4">
            <MillingPanel className="xl:sticky xl:top-4">
              <MillingSectionTitle
                title="ملخص التشغيلة"
                subtitle="الترحيل يحفظ الكل معاً في قيد واحد"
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

                <div className="grid grid-cols-2 gap-2">
                  <StatTile
                    tone="emerald"
                    title="تكاليف التصنيع"
                    value={fmtNum(estimatedConversionCost)}
                    unit="ر.ي"
                  />
                  <StatTile
                    tone="sky"
                    title="مكافئ الكتلة (كجم)"
                    value={
                      Number.isFinite(estimatedMaterialMass) && Number.isFinite(estimatedOutputMass)
                        ? `${fmtNum(estimatedMaterialMass)} ← ${fmtNum(estimatedOutputMass)}`
                        : "—"
                    }
                  />
                </div>

                <div className="rounded-xl border border-border/60 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  عند الترحيل تُحفظ التشغيلة وحركات المخزون والدفعات وقيود اليومية معاً. لا تدخل
                  حبوب العميل أو أجرة طحنه هنا؛ مسار الأمانة والخدمة مستقل.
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
          onExpenseAdded={async (createdEntryId, amount) => {
            const res = await expenseSourcesQuery.refetch();
            const freshSources = (res.data?.expenseSources ?? []).filter(
              (s) => s.cost_center_id === costCenterId && Number(s.available_amount) > 0,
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
                    basis: "تكلفة تحويل مباشرة للتشغيلة",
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
