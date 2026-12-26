import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import type { InvoiceRevisionRecord } from "@/lib/api/sales-bridge";
import { createAndPostProductionOrderFn } from "@/functions/production/create-and-post-production-order";
import { reverseProductionOrderFn } from "@/functions/production/reverse-production-order";
import {
  productionOrderCostCheckFn,
  productionOrderCostDetailFn,
  productionCostSourcesFn,
  productionOrderHistoryFn,
} from "@/functions/production/production-reads";

const db = supabase as any;

export interface ProductionUnit {
  id: string;
  name_ar: string | null;
  short_name: string;
  dimension_code: string;
  factor_to_reference: number | null;
}

export interface ProductionProductUom {
  unit_id: string;
  factor_to_base: number;
  can_purchase: boolean;
  can_sell: boolean;
  is_active: boolean;
  is_base: boolean;
}

export interface ProductionProduct {
  id: string;
  sku: string | null;
  name_ar: string;
  name: string | null;
  item_class: string | null;
  item_nature: string;
  inventory_policy: string;
  tracking: string;
  track_expiry: boolean;
  is_sellable: boolean;
  is_custody_item: boolean;
  package_weight_kg: number | null;
  cost_price: number | null;
  sale_price: number | null;
  unit_id: string | null;
  base_uom_id: string | null;
  batch_dispatch_strategy: string | null;
  uoms: ProductionProductUom[];
}

export interface ProductionCostLayer {
  product_id: string;
  warehouse_id: string;
  quantity: number;
  total_value: number;
}

export interface ProductionWarehouse {
  id: string;
  name: string;
  name_ar: string | null;
  is_default: boolean;
}

export interface ProductionCostCenter {
  id: string;
  code: string | null;
  name: string;
  name_ar: string | null;
}

export interface ProductionBatch {
  id: string;
  product_id: string;
  warehouse_id: string;
  batch_number: string;
  expiry_date: string | null;
  quantity: number;
  created_at: string;
}

export interface ProductionExpenseSource {
  expense_line_id: string;
  expense_entry_id: string;
  reference: string;
  expense_date: string;
  description: string;
  category_name: string;
  cost_center_id: string | null;
  account_code: string;
  code?: string | null;
  account_name?: string | null;
  account_name_ar?: string | null;
  net_amount: number;
  allocated_amount: number;
  available_amount: number;
}

export interface ProductionOrderSummary {
  id: string;
  order_number: string;
  production_date: string;
  /** لحظة إنشاء التشغيلة — يُعرض وقتها بجانب تاريخ الإنتاج في السجل. */
  created_at: string | null;
  status: string;
  warehouse_id: string;
  cost_center_id: string | null;
  material_cost: number;
  conversion_cost: number;
  total_cost: number;
  output_cost: number;
  abnormal_loss_cost: number;
  notes: string | null;
  completed_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
}
export async function loadProductionLookups() {
  const [warehouses, products, units, productUoms, companyItems, inventory, costLayers] =
    await Promise.all([
      db.from("warehouses").select("id,name,name_ar,is_default").eq("is_active", true),
      db
        .from("products")
        .select(
          "id,sku,name,name_ar,item_class,item_nature,inventory_policy,tracking,track_expiry,is_sellable,is_custody_item,package_weight_kg,cost_price,sale_price,unit_id,base_uom_id,batch_dispatch_strategy",
        )
        .eq("is_active", true)
        .order("name_ar"),
      db
        .from("units")
        .select("id,name_ar,short_name,dimension_code,factor_to_reference")
        .order("name_ar"),
      db
        .from("product_uoms")
        .select("product_id,unit_id,factor_to_base,can_purchase,can_sell,is_active,is_base")
        .eq("is_active", true),
      db
        .from("company_items")
        .select("item_id,inventory_policy")
        .eq("company_id", 1)
        .eq("is_active", true),
      db.from("inventory").select("product_id,warehouse_id,quantity").eq("owner_type", "COMPANY"),
      db
        .from("item_cost_layers")
        .select("product_id,warehouse_id,quantity,total_value")
        .eq("owner_type", "COMPANY"),
    ]);

  // This read supplies the company-specific inventory policy used by the backend.
  // Falling back to the global product policy after an RLS/query failure can make
  // the form disagree with the production posting rule.
  const critical = [warehouses, products, units, companyItems, inventory];
  const failure = critical.find((item) => item.error);
  if (failure?.error) {
    const err = failure.error as { message?: string };
    throw new Error(err.message || "تعذر تحميل بيانات الإنتاج.");
  }

  const uomsByProduct = new Map<string, ProductionProductUom[]>();
  for (const uom of productUoms.error ? [] : (productUoms.data ?? [])) {
    const list = uomsByProduct.get(uom.product_id) ?? [];
    list.push(uom);
    uomsByProduct.set(uom.product_id, list);
  }
  const companyPolicyByProduct = new Map<string, string>();
  for (const item of companyItems.data ?? []) {
    if (item.inventory_policy) companyPolicyByProduct.set(item.item_id, item.inventory_policy);
  }

  /*
   * مصادر التكلفة نُقلت إلى استعلام مستقل `loadProductionExpenseSources`:
   * إضافة مصروف من حوار الإنتاج السريع كانت تعيد جلب *كل* بيانات الشاشة
   * (المنتجات، الدفعات، المخزون) فقط لتحديث قائمة بنود المصروفات — سبب بطء
   * واضح. الآن يُعاد جلب القائمة الخفيفة وحدها.
   */
  return {
    warehouses: (warehouses.data ?? []) as ProductionWarehouse[],
    centers: [] as ProductionCostCenter[],
    products: ((products.data ?? []) as Omit<ProductionProduct, "uoms">[]).map((product) => ({
      ...product,
      inventory_policy: companyPolicyByProduct.get(product.id) ?? product.inventory_policy,
      uoms: uomsByProduct.get(product.id) ?? [],
    })) as ProductionProduct[],
    units: (units.data ?? []) as ProductionUnit[],
    batches: [] as ProductionBatch[],
    inventory: (inventory.data ?? []) as {
      product_id: string;
      warehouse_id: string;
      quantity: number;
    }[],
    costLayers: (costLayers.error ? [] : (costLayers.data ?? [])) as ProductionCostLayer[],
    expenseSources: [] as ProductionExpenseSource[],
    canAllocateExpenses: true,
    expenseSourcesError: null as string | null,
  };
}

/** بنود المصروفات المؤهلة للتخصيص على أوامر الإنتاج — استعلام خفيف مستقل. */
export interface ProductionExpenseSourcesResult {
  expenseSources: ProductionExpenseSource[];
  canAllocateExpenses: boolean;
  expenseSourcesError: string | null;
}

export async function loadProductionExpenseSources(): Promise<ProductionExpenseSourcesResult> {
  try {
    const rows = (await productionCostSourcesFn()) as unknown as ProductionExpenseSource[];
    return { expenseSources: rows, canAllocateExpenses: true, expenseSourcesError: null };
  } catch (e) {
    return {
      expenseSources: [],
      canAllocateExpenses: false,
      expenseSourcesError: (e as Error).message ?? "expense sources unavailable",
    };
  }
}

/**
 * دفعات المستودع المختار فقط — كانت كل دفعات كل المستودعات تُجلب مع الـ
 * lookups مهما كان المستودع؛ الآن استعلام مستقل يعاد عند تغيير المستودع وحده.
 */
export async function loadProductionBatches(warehouseId: string): Promise<ProductionBatch[]> {
  if (!warehouseId) return [];
  const { data, error } = await db
    .from("product_batches")
    .select("id,product_id,warehouse_id,batch_number,expiry_date,quantity,created_at")
    .gt("quantity", 0)
    .eq("warehouse_id", warehouseId);
  if (error) throw error;
  return (data ?? []) as ProductionBatch[];
}

export async function loadProductionOrderHistory() {
  // السجل عبر الباك اند (production_order_history المنقولة — المرحلة 11).
  const [orders, centers, warehouses] = await Promise.all([
    productionOrderHistoryFn(),
    db.from("expense_cost_centers").select("id,name,name_ar").order("name"),
    db.from("warehouses").select("id,name,name_ar").order("name"),
  ]);
  if (centers.error) throw centers.error;

  return {
    orders: (orders ?? []) as unknown as ProductionOrderSummary[],
    centers: (centers.data ?? []) as ProductionCostCenter[],
    warehouses: (warehouses?.data ?? []) as { id: string; name: string; name_ar: string | null }[],
  };
}

export interface ProductionMaterialInput {
  product_id: string;
  quantity: number;
  uom_id: string | null;
  batch_id?: string | null;
  /** نواتج (أصناف) تتحمل تكلفة هذه المادة وحدها؛ null = مشتركة على كل النواتج بالوزن. */
  allocation_target_product_ids?: string[] | null;
}

/** أكياس/عبوات المنشأة المستردة: تدخل المخزون بقيمة ثابتة تُخصم من تكلفة الحبوب. */
export interface ProductionRecoveryInput {
  product_id: string;
  quantity: number;
  uom_id: string | null;
  /** قيمة الوحدة بالوحدة المختارة. */
  unit_value: number;
  /** الحبوب التي خرجت منها الشوالات (تُخصم قيمتها من تكلفتها وحدها)؛ null = كل الحبوب بالوزن. */
  source_product_id?: string | null;
}

export interface ProductionOutputInput {
  product_id: string;
  quantity: number;
  uom_id: string | null;
  /** قيمة تقديرية لكل وحدة أساس للتوزيع بالقيمة؛ تُترك null ليعتمد الخادم الوزن (الكتلة). */
  allocation_value_per_base?: number | null;
  batch_number?: string | null;
  expiry_date?: string | null;
}

export interface ProductionExpenseInput {
  expense_line_id: string;
  amount: number;
  basis: string;
  note?: string | null;
}

export interface ProductionDirectCostInput {
  category_id: string;
  amount: number;
  description?: string | null;
  basis?: string | null;
  payment_method?: string | null;
  payment_method_id?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  account_id?: string | null;
  note?: string | null;
}

export interface ProductionLossInput {
  loss_type: "NORMAL" | "ABNORMAL";
  /** الكمية بوحدة الكتلة المختارة (مسار الكتلة). */
  quantity: number;
  uom_id?: string | null;
  reason: string;
  /**
   * فاقد عددي بوحدة الصنف (كيس تالف مثلاً). عند إرساله تُحوَّل الكمية إلى
   * وحدة أساس الصنف في الخادم، ويُحسب مكافئ الكتلة من وزن العبوة أو وحدة
   * الكتلة. mass_kg اختياري عندما لا يعرف الصنف مكافئاً كتلياً.
   */
  product_id?: string | null;
  mass_kg?: number | null;
}

export async function createAndPostProductionOrder(input: {
  warehouse_id: string;
  cost_center_id?: string | null;
  production_date: string;
  notes?: string | null;
  materials: ProductionMaterialInput[];
  outputs: ProductionOutputInput[];
  expenses: ProductionExpenseInput[];
  direct_costs?: ProductionDirectCostInput[];
  losses: ProductionLossInput[];
  recoveries?: ProductionRecoveryInput[];
}): Promise<string> {
  const res = await createAndPostProductionOrderFn({
    data: {
      warehouseId: input.warehouse_id,
      costCenterId: input.cost_center_id ?? null,
      productionDate: input.production_date ?? null,
      notes: input.notes ?? null,
      materials: input.materials,
      outputs: input.outputs,
      expenses: input.expenses ?? [],
      directCosts: input.direct_costs ?? [],
      losses: input.losses ?? [],
      recoveries: input.recoveries ?? [],
    },
  });
  return (res as unknown as { orderId: string }).orderId;
}

async function reverseProductionOrder(orderId: string, reason: string): Promise<string> {
  const res = await reverseProductionOrderFn({ data: { orderId, reason } });
  return (res as unknown as { orderId: string }).orderId;
}

export type ProductionOrderEditContext = Awaited<
  ReturnType<typeof nestApi.production.getEditContext>
>;

export interface UpdateProductionOrderInput {
  warehouse_id: string;
  cost_center_id?: string | null;
  production_date: string;
  notes?: string | null;
  edit_reason: string;
  expected_revision?: number;
  materials: ProductionMaterialInput[];
  outputs: ProductionOutputInput[];
  expenses: ProductionExpenseInput[];
  direct_costs?: ProductionDirectCostInput[];
  losses: ProductionLossInput[];
  recoveries?: ProductionRecoveryInput[];
}

export type UpdateProductionOrderResult = Awaited<
  ReturnType<typeof nestApi.production.updateOrder>
>;

export async function getProductionOrderEditContext(
  orderId: string,
): Promise<ProductionOrderEditContext> {
  return nestApi.production.getEditContext(orderId);
}

export async function getProductionOrderRevisions(
  orderId: string,
): Promise<InvoiceRevisionRecord[]> {
  const res = await nestApi.production.getRevisions(orderId);
  return (Array.isArray(res) ? res : []) as unknown as InvoiceRevisionRecord[];
}

export async function updateProductionOrder(
  orderId: string,
  input: UpdateProductionOrderInput,
): Promise<UpdateProductionOrderResult> {
  return nestApi.production.updateOrder(orderId, {
    warehouseId: input.warehouse_id,
    costCenterId: input.cost_center_id ?? null,
    productionDate: input.production_date ?? null,
    notes: input.notes ?? null,
    editReason: input.edit_reason,
    expectedRevision: input.expected_revision,
    materials: input.materials,
    outputs: input.outputs,
    expenses: input.expenses ?? [],
    directCosts: input.direct_costs ?? [],
    losses: input.losses ?? [],
    recoveries: input.recoveries ?? [],
  });
}

/* ── تفاصيل تكلفة الأمر ─────────────────────────────────────────────────────
   تُقرأ من production_order_cost_detail (9917) لا من حساب في الواجهة، حتى
   تبقى الواجهة والمحرك على مصدر واحد للتكلفة. */
export interface ProductionCostMaterial {
  id: string;
  product_id: string;
  product_name: string | null;
  entered_quantity: number;
  entered_uom: string | null;
  base_quantity: number;
  base_uom: string | null;
  uom_conversion_factor: number;
  mass_kg: number | null;
  unit_cost: number;
  total_cost: number;
  inventory_account_code: string;
  stock_movement_id: string | null;
  batches: { batch_id: string; batch_number: string; base_quantity: number }[];
}

export interface ProductionCostSource {
  id: string;
  expense_line_id: string;
  expense_entry_id: string;
  reference: string | null;
  expense_date: string;
  category: string | null;
  expense_account_code: string;
  amount: number;
  allocation_basis: string;
  note: string | null;
  journal_entry_id: string | null;
}

export interface ProductionCostOutput {
  id: string;
  product_id: string;
  product_name: string | null;
  item_class: string | null;
  entered_quantity: number;
  entered_uom: string | null;
  base_quantity: number;
  base_uom: string | null;
  mass_kg: number | null;
  allocation_value_per_base: number;
  allocation_weight: number;
  allocated_cost: number;
  actual_stock_cost: number;
  unit_cost: number;
  inventory_account_code: string;
  batch_id: string | null;
  batch_number: string | null;
  expiry_date: string | null;
  stock_movement_id: string | null;
}

export interface ProductionCostLoss {
  id: string;
  loss_type: "NORMAL" | "ABNORMAL";
  quantity: number;
  uom: string | null;
  mass_kg: number;
  reason: string;
  charged_cost: number;
}

export interface ProductionCostJournal {
  id: string;
  entry_number: string;
  entry_date: string;
  memo: string;
  source_type: string;
  status: string;
}

export interface ProductionExcludedExpense {
  expense_line_id: string;
  expense_entry_id: string;
  reference: string | null;
  expense_date: string;
  category: string | null;
  net_amount: number;
  tax_amount: number;
  tax_recoverable: boolean;
  cost_center_matches: boolean;
  category_eligible: boolean;
  reason: string | null;
}

export interface ProductionOrderCostDetail {
  order: ProductionOrderSummary & {
    warehouse_id: string;
    cost_center_id: string | null;
  };
  materials: ProductionCostMaterial[];
  cost_sources: ProductionCostSource[];
  outputs: ProductionCostOutput[];
  losses: ProductionCostLoss[];
  journals: ProductionCostJournal[];
  excluded_expenses: ProductionExcludedExpense[];
  summary: {
    wip_debit: number;
    wip_credit: number;
    conversion_from_expenses: number;
    unallocated_conversion: number;
    /** مجاميع من السجلات (9918): لا تحسبها الواجهة. */
    material_subtotal?: number;
    conversion_subtotal?: number;
    wip_total_from_parts?: number;
    rounding_variance?: number;
    wip_balanced?: boolean;
    allocation_basis: string;
  };
}

export async function loadProductionOrderCostDetail(
  orderId: string,
): Promise<ProductionOrderCostDetail> {
  // تفاصيل التكلفة عبر الباك اند (production_order_cost_detail المنقولة — المرحلة 11).
  const res = await productionOrderCostDetailFn({ data: { orderId } });
  return res as unknown as ProductionOrderCostDetail;
}
