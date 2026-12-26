/**
 * Market-Hub ERP — Custody data layer (the simplified mill).
 *
 * One table (custody_ledger), one line per movement, and the balance is always
 * derived — never stored. Every write goes through an atomic RPC; the browser
 * has no INSERT on the table (R-23).
 *
 * The three concepts this module keeps apart, on purpose:
 *   custodyIntake()    customer grain arrives      → stock impact: NONE
 *   custodyMilling()   grain is milled for someone → stock impact: NONE
 *   custodyDelivery()  goods leave to the customer → stock impact: NONE
 *
 * A mill that sells its own flour does that through the ordinary sales screens.
 * Nothing here touches grain stock — that is the whole point of the module.
 *
 * المرجع: docs/milling/00_خطة_التبسيط_المعتمدة.md
 */

import { splitCashTenderTotal } from "@/lib/payments/split-tenders";
import { supabase } from "@/integrations/supabase/client";
import {
  createMillingServiceDocumentFn,
  custodyAdjustmentFn,
  custodyDeliveryFn,
  custodyIntakeFn,
  custodyIntakeMultiFn,
  custodyLinkInvoiceFn,
  custodyMillingFn,
  custodyMillingMultiFn,
  getMillingDeliveryEditContextFn,
  getMillingDeliveryRevisionsFn,
  getMillingIntakeEditContextFn,
  getMillingIntakeRevisionsFn,
  millingDocumentDeliveryFn,
  millingDocumentProcessFn,
  updateMillingDeliveryFn,
  updateMillingIntakeFn,
  getMillingOperationEditContextFn,
  getMillingOperationRevisionsFn,
  updateMillingOperationFn,
  reverseMillingOperationFn,
} from "@/functions/milling/custody";
import type { InvoiceRevisionRecord } from "@/lib/api/sales-bridge";
import { convertStockFn, smartManufactureFn } from "@/functions/production/smart-manufacture";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { UnifiedDocumentData } from "@/lib/templates/types";

/* The generated types do not know the custody schema yet. Widening the global
 * Database type for one feature would hide real errors elsewhere, so we keep a
 * single narrow, documented escape hatch here. */
const db = supabase as any;

/* ------------------------------------------------------------------ types */

export type CustodyEntryType = "INTAKE" | "MILLING" | "DELIVERY" | "ADJUSTMENT" | "OPENING";

export interface ProductOption {
  id: string;
  sku: string;
  name: string;
  name_ar: string | null;
  item_class: string;
  sale_price: number;
  cost_price?: number | null;
  base_uom_id?: string | null;
  unit_id?: string | null;
  base_unit?: { id?: string; name: string; name_ar: string | null; short_name: string } | null;
  /** سعة العبوة بالكجم إن كان الصنف معبّأً — تُستخدم لاحتساب الوزن تلقائياً. */
  package_weight_kg: number | null;
}

export interface CustodyBalance {
  customer_id: string;
  warehouse_id: string;
  item_id: string;
  sku: string;
  name_ar: string;
  item_class: string;
  bags_balance: number;
  kg_balance: number;
}

export interface CustodyStatementRow {
  customer_id: string;
  customer_name_ar: string;
  warehouse_id: string;
  warehouse_name_ar: string;
  item_id: string;
  sku: string;
  item_name_ar: string;
  item_class: string;
  received_bags: number;
  received_kg: number;
  issued_bags: number;
  issued_kg: number;
  remaining_bags: number;
  remaining_kg: number;
  last_movement_at: string;
}

export interface CustodyMoneyRow {
  custody_entry_id: string;
  customer_id: string;
  customer_name_ar: string;
  doc_number: string;
  created_at: string;
  invoice_id: string;
  invoice_number: string;
  status: string;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paid: number;
  outstanding: number;
}

export interface CustodyLossRow {
  customer_id: string;
  customer_name_ar: string;
  warehouse_id: string;
  warehouse_name_ar: string;
  item_id: string;
  grain_name_ar: string;
  milled_bags: number;
  milled_kg: number;
  produced_bags: number;
  produced_kg: number;
  detected_loss_kg: number;
  loss_status: "OK" | "REVIEW";
}

export interface CustodyLine {
  itemId: string;
  bags: number;
  kg: number;
}

/** مستند خدمة موحّد: أمانة العميل وفاتورة أجوره في مرجع واحد. */
export interface MillingServiceDocument {
  id: string;
  document_number: string;
  customer_id: string;
  warehouse_id: string;
  sales_invoice_id: string;
  status: "RECEIVED" | "PROCESSED" | "DELIVERED";
  received_at: string;
  processed_at: string | null;
  delivered_at: string | null;
  /** P1-1: أساس التسعير المسجَّل (PER_BAG أو PER_KG). */
  billing_basis?: string | null;
  /** P1-1: سعر الوحدة المتعاقد عليه (للكيس أو للكيلو). */
  fee_per_unit?: number | null;
  /** P1-1: الكمية المسعّرة (عدد الأكياس أو الكيلوجرامات). */
  fee_quantity?: number | null;
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edited_by?: string | null;
  last_edit_reason?: string | null;
  customers?: { name: string; phone: string | null } | null;
  warehouses?: { name: string; name_ar: string | null } | null;
  sales_invoices?: {
    invoice_number: string;
    status?: string | null;
    subtotal?: number;
    discount?: number;
    total: number;
    paid: number;
    payment_method: string | null;
    payment_status: string;
  } | null;
}

export interface MillingServiceDocumentCreated {
  document_id: string;
  document_number: string;
  invoice_id: string | null;
  invoice_number: string | null;
  billing_basis?: string | null;
  fee_per_unit?: number | null;
  fee_quantity?: number | null;
  /** المدفوع الفعلي (نقد + رصيد دائن مُسوّى) كما اعتمده الخادم. */
  paid?: number;
  /** ما سُوّي تلقائياً من الرصيد الدائن المسبق للعميل. */
  advance_applied?: number;
  remaining?: number;
}

export interface MillingDocumentLine {
  id: string;
  entry_type: CustodyEntryType;
  item_id: string;
  item_name_ar: string;
  item_sku: string;
  item_class: string;
  package_weight_kg: number | null;
  doc_number: string;
  bags_in: number;
  bags_out: number;
  kg_in: number;
  kg_out: number;
  notes: string | null;
  created_at: string;
}

export interface IntakeGrainSummary {
  itemId: string;
  nameAr: string;
  packageWeightKg: number | null;
  bagsReceived: number;
  kgReceived: number;
  bagsMilled: number;
  kgMilled: number;
  bagsRemaining: number;
  kgRemaining: number;
}

export interface MillingDocumentDetails extends MillingServiceDocument {
  lines: MillingDocumentLine[];
  operationCosts: Array<{
    operation_id: string;
    operation_number: string;
    diesel_product_id: string | null;
    diesel_quantity: number;
    diesel_unit_cost: number;
    diesel_total_cost: number;
    direct_labor_cost: number;
    reversed_at?: string | null;
    reversal_reason?: string | null;
    products?: { name: string; name_ar: string | null } | null;
  }>;
  totalDieselCost: number;
  totalDirectLaborCost: number;
  /**
   * ملخص الحبوب المستلمة — متعدد الأصناف: سطر لكل نوع حبوب مستلم
   * في المستند (بر 50كجم + بر 25كجم + …) بإجماليات مستقلة.
   */
  intakeGrains: IntakeGrainSummary[];
  /** توافق خلفي: أول سطر حبوب فقط (تستخدمه بعض الشاشات القديمة). */
  intakeGrain: IntakeGrainSummary | null;
  outputsSummary: {
    itemId: string;
    nameAr: string;
    itemClass: string;
    bagsProduced: number;
    kgProduced: number;
    bagsDelivered: number;
    kgDelivered: number;
    bagsRemaining: number;
    kgRemaining: number;
  }[];
}

export interface OpResult<T = string> {
  ok: boolean;
  id?: T;
  data?: T;
  message?: string;
}

/* --------------------------------------------------------- label helpers */

/**
 * E7/M7 — أدوات ترجمة أخطاء أمانات الطحن.
 *
 * كانت وظيفة هذه الدالة قاعدة معرفة مستقلة في ملف الأمانات، فبقيت قواعد
 * الأخطاء الخاصة بالأمانات (رصيد أقل من المطلوب، RAW_MATERIAL، سبب
 * إلزامي...) منفصلة عن قواعد RPC العامة في `lib/errors/rpc-errors.ts`.
 *
 * التوحيد المطلوب: الأمانات لا تحتاج قاعدة معرفة ثانية — نحول كل قواعد
 * الأمانات إلى قواعد Regex في `rpc-errors.ts`، وتصبح هذه الدالة غلافًا
 * رقيقًا حول `translateRpcError` حتى لا ينكسر أي مستدِ قائم.
 */
import { translateRpcError } from "@/lib/errors/rpc-errors";

function translateCustodyError(msg: string): string {
  if (!msg) return "حدث خطأ غير متوقع في معالجة العملية.";
  return translateRpcError(msg, "ar", msg);
}

/* ------------------------------------------------------------- item reads */

/**
 * حبوب خام للأمانات فقط — من RPC `custody_grain_items` المعزول: كل حبوب
 * `is_custody_item = true` (بغضّ النظر عن ملكيتها للشركة أو لعملاء الأمانات).
 */
export async function fetchGrainItems(): Promise<ProductOption[]> {
  // المرحلة 13.2-ج: قراءة مباشرة بنفس شرط custody_grain_items حرفياً (بلا RPC).
  const { data, error } = await db
    .from("products")
    .select("id, sku, name, name_ar, item_class, sale_price, cost_price, package_weight_kg")
    .eq("item_class", "RAW_MATERIAL")
    .eq("is_custody_item", true)
    .eq("is_active", true)
    .order("name_ar", { ascending: true, nullsFirst: false })
    .order("name");
  if (error) throw error;
  return (data ?? []) as ProductOption[];
}

/* ------------------------------------------------------------------ */
/* E6 / M5 — أنواع الحبوب المرجعية (grain_types)                        */
/*                                                                      */
/* البيانات المرجعية للحبوب مستقلة عن كتالوج الشراء (products). كل نوع   */
/* يحمل نسبة فاقد افتراضية ونسب نواتج افتراضية قابلة للتعديل لكل عملية.  */
/* ------------------------------------------------------------------ */

export interface GrainOutputDefault {
  /** معرّف منتج الكتالوج الذي يمثّل الناتج (اختياري في التسوية اليدوية). */
  product_id?: string | null;
  /** اسم الناتج بالعربية (يُستخدم عند غياب product_id). */
  label: string;
  /** النسبة المئوية لوزن الحبوب (مثال: 78 = 78% دقيق). */
  ratio: number;
}

export interface GrainType {
  id: string;
  name_ar: string;
  name_en: string | null;
  default_loss_rate_pct: number;
  default_output_map: GrainOutputDefault[];
  representative_product_id: string | null;
  notes: string | null;
  is_active: boolean;
}

/** أنواع الحبوب المرجعية النشطة — مصدر القائمة في شاشة الطحن. */
async function fetchGrainTypes(): Promise<GrainType[]> {
  const { data, error } = await db
    .from("grain_types")
    .select(
      "id, name_ar, name_en, default_loss_rate_pct, default_output_map, representative_product_id, notes, is_active",
    )
    .eq("is_active", true)
    .order("name_ar");
  if (error) throw error;
  return (data ?? []) as GrainType[];
}

/** نوع حبة واحد بالمعرّف — يستخدمه فورم الطحن لتعبئة الفاقد الافتراضي. */
async function fetchGrainType(id: string): Promise<GrainType | null> {
  if (!id) return null;
  const { data, error } = await db
    .from("grain_types")
    .select(
      "id, name_ar, name_en, default_loss_rate_pct, default_output_map, representative_product_id, notes, is_active",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data ?? null) as GrainType | null;
}

/** نواتج الأمانات فقط — من RPC `custody_output_items` المعزول. */
export async function fetchOutputItems(): Promise<ProductOption[]> {
  // المرحلة 13.2-ج: قراءة مباشرة بنفس شرط custody_output_items حرفياً.
  const { data, error } = await db
    .from("products")
    .select("id, sku, name, name_ar, item_class, sale_price, cost_price, package_weight_kg")
    .in("item_class", ["FINISHED_GOOD", "BY_PRODUCT"])
    .eq("is_active", true)
    .eq("is_custody_item", true)
    .order("name_ar", { ascending: true, nullsFirst: false })
    .order("name");
  if (error) throw error;
  return (data ?? []) as ProductOption[];
}

/** صنف الأجور الخدمي — سعره هو مصدر السعر الوحيد (ق5). */
export async function fetchServiceItem(): Promise<ProductOption | null> {
  // م5: جلب خدمة أجور الطحن بدقة (بالكود أو الاسم) وتجنب الترتيب العشوائي حسب UUID
  const { data, error } = await db
    .from("products")
    .select(
      "id, sku, name, name_ar, item_class, sale_price, cost_price, package_weight_kg, base_uom_id, unit_id",
    )
    .eq("item_class", "SERVICE")
    .eq("is_active", true);

  if (error) throw error;
  const list = (data ?? []) as ProductOption[];
  if (list.length === 0) return null;

  // تفضيل خدمة أجور الطحن المخصصة
  const millingService = list.find(
    (p) =>
      p.sku?.toUpperCase() === "SRV-MILL" ||
      p.sku?.toUpperCase().includes("MILL") ||
      (p.name_ar && (p.name_ar.includes("طحن") || p.name_ar.includes("أجور"))) ||
      (p.name && p.name.toLowerCase().includes("milling")),
  );

  const selected = millingService || list[0];
  const unitId = selected.base_uom_id || selected.unit_id;
  if (!unitId) return selected;

  const { data: unit, error: unitError } = await db
    .from("units")
    .select("id, name, name_ar, short_name")
    .eq("id", unitId)
    .maybeSingle();
  if (unitError) throw unitError;
  return { ...selected, base_unit: unit ?? null };
}

/**
 * سعة العبوة الرسمية (بالكجم) لصنف من القاعدة — مصدر واحد لا يُدخل في الواجهة.
 * منتج بلا سعة أو بغير وزن يُعيد null والواجهة تعامل الوزن يدوياً.
 */
export function capacityKgOf(
  item:
    | ProductOption
    | { package_weight_kg?: number | null; name_ar?: string | null; name?: string | null }
    | null
    | undefined,
): number | null {
  const v = Number(item?.package_weight_kg ?? 0);
  if (Number.isFinite(v) && v > 0) return v;
  const name = (item as any)?.name_ar || (item as any)?.name || "";
  const match = name.match(/(\d+(?:\.\d+)?)\s*(?:كجم|كيلو|كج|kg)/i);
  if (match) {
    const parsed = parseFloat(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/* -------------------------------------------------------------- balances */

export async function fetchCustodyBalances(
  customerId?: string,
  warehouseId?: string,
): Promise<CustodyBalance[]> {
  let q = db.from("custody_balances").select("*").order("name_ar");
  if (customerId) q = q.eq("customer_id", customerId);
  if (warehouseId) q = q.eq("warehouse_id", warehouseId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as CustodyBalance[];
}

/* ------------------------------------------------------------ the writes */

export interface CustodyIntakeInput {
  customerId: string;
  warehouseId: string;
  itemId: string;
  bags: number;
  kg: number;
  notes?: string;
}

async function custodyIntake(input: CustodyIntakeInput): Promise<OpResult> {
  if (!input.customerId) return { ok: false, message: "اختر العميل أولاً." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  if (!input.itemId) return { ok: false, message: "اختر صنف الحبوب." };
  if ((input.bags ?? 0) <= 0 && (input.kg ?? 0) <= 0) {
    return { ok: false, message: "سجّل عدد الأكياس أو الوزن على الأقل." };
  }

  try {
    const { id } = await custodyIntakeFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        bags: input.bags ?? 0,
        kg: input.kg ?? 0,
        notes: input.notes ?? null,
      },
    });
    return { ok: true, id };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/**
 * استلام أمانة متعدد الأصناف: قد يستلم العميل عدة أنواع حبوب في عملية واحدة
 * (مثال: بر خريف كيس 50 كجم ×10 + بر خريف كيس 25 كجم ×10 + أي صنف آخر).
 * كل سطر يمثل نوع حبوب مستقلاً بأكياسه ووزنه — سند واحد للعملية كلها.
 */
export interface CustodyIntakeLineInput {
  itemId: string;
  bags: number;
  kg: number;
}

async function custodyIntakeMulti(input: {
  customerId: string;
  warehouseId: string;
  lines: CustodyIntakeLineInput[];
  notes?: string;
}): Promise<OpResult> {
  if (!input.customerId) return { ok: false, message: "اختر العميل أولاً." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  const valid = (input.lines ?? []).filter(
    (l) => l.itemId && ((l.bags ?? 0) > 0 || (l.kg ?? 0) > 0),
  );
  if (valid.length === 0) {
    return { ok: false, message: "سجّل صنف حبوب واحد على الأقل مع كميته." };
  }

  try {
    await custodyIntakeMultiFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        lines: valid.map((l) => ({ itemId: l.itemId, bags: l.bags ?? 0, kg: l.kg ?? 0 })),
        notes: input.notes ?? null,
      },
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/**
 * ينشئ من كاونتر المطحنة عملية واحدة حقيقية: استلام أمانة + فاتورة مبيعات
 * رسمية + أثر الذمة عند وجود آجل. لا يوجد ربط فاتورة لاحق.
 */
export async function createMillingServiceDocument(input: {
  customerId: string;
  warehouseId: string;
  grainItemId: string;
  bags: number;
  kg: number;
  serviceItemId: string;
  serviceUnitPrice: number;
  discount?: number;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid: number;
  notes?: string;
}): Promise<OpResult<MillingServiceDocumentCreated>> {
  if (!input.customerId || !input.warehouseId || !input.grainItemId || !input.serviceItemId) {
    return { ok: false, message: "اختر العميل والمخزن والحبوب وخدمة الطحن." };
  }
  if ((input.bags ?? 0) <= 0 && (input.kg ?? 0) <= 0) {
    return { ok: false, message: "سجّل عدد الأكياس أو الوزن على الأقل." };
  }
  if ((input.serviceUnitPrice ?? 0) < 0 || (input.discount ?? 0) < 0 || (input.paid ?? 0) < 0) {
    return { ok: false, message: "السعر والخصم والمدفوع لا يمكن أن تكون سالبة." };
  }

  let created: MillingServiceDocumentCreated;
  try {
    created = await createMillingServiceDocumentFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        grains: [{ itemId: input.grainItemId, bags: input.bags ?? 0, kg: input.kg ?? 0 }],
        serviceItemId: input.serviceItemId,
        serviceTotal: input.serviceUnitPrice ?? 0,
        discount: input.discount ?? 0,
        paymentMethod: input.paymentMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? null,
        paymentReference: input.paymentReference ?? null,
        paid: input.paid ?? 0,
        notes: input.notes ?? null,
        billingBasis: (input.bags ?? 0) > 0 ? "PER_BAG" : "PER_KG",
        feeQuantity: Number((input.bags ?? 0) > 0 ? input.bags : input.kg) || 0,
      },
    });
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }

  return { ok: true, data: created };
}

/**
 * مستند استلام متعدد الأصناف: فاتورة أجور واحدة للعملية كلها + سطر استلام
 * لكل نوع حبوب (بر 50كجم ×10 + بر 25كجم ×10 + ...). الحساب المالي يبقى
 * على مستوى العملية (إجمالي الأكياس × سعر الكيس).
 */
export async function createMillingServiceDocumentMulti(input: {
  customerId: string;
  warehouseId: string;
  grains: CustodyIntakeLineInput[];
  serviceItemId: string;
  serviceTotal: number;
  billingBasis: "PER_BAG" | "PER_KG";
  feeQuantity: number;
  discount?: number;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid: number;
  paymentSplits?:
    | {
        method: string;
        amount: number;
        payment_method_id?: string | null;
        paymentMethodId?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }[]
    | null;
  notes?: string;
  documentDate?: string | null;
  /** سند استلام عيني فقط: الأجور والدفع تُسجَّل في شاشة طحن الحبوب. */
  receiptOnly?: boolean;
}): Promise<OpResult<MillingServiceDocumentCreated>> {
  const valid = (input.grains ?? []).filter(
    (g) => g.itemId && ((g.bags ?? 0) > 0 || (g.kg ?? 0) > 0),
  );
  if (input.receiptOnly) {
    if (!input.customerId || !input.warehouseId) {
      return { ok: false, message: "اختر العميل والمخزن." };
    }
    if (valid.length === 0) {
      return { ok: false, message: "سجّل نوع حبوب واحد على الأقل مع كميته." };
    }
    try {
      const created = await createMillingServiceDocumentFn({
        data: {
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          grains: valid.map((g) => ({ itemId: g.itemId, bags: g.bags ?? 0, kg: g.kg ?? 0 })),
          serviceItemId: null,
          serviceTotal: 0,
          discount: 0,
          paymentMethod: "cash",
          paid: 0,
          paymentSplits: null,
          notes: input.notes ?? null,
          billingBasis: input.billingBasis,
          feeQuantity: 0,
          documentDate: input.documentDate ?? null,
        },
      });
      return { ok: true, data: created };
    } catch (error) {
      return { ok: false, message: translateCustodyError((error as Error).message) };
    }
  }
  if (!input.customerId || !input.warehouseId || !input.serviceItemId) {
    return { ok: false, message: "اختر العميل والمخزن وخدمة الطحن." };
  }
  if (valid.length === 0) {
    return { ok: false, message: "سجّل نوع حبوب واحد على الأقل مع كميته." };
  }
  const expectedQuantity = valid.reduce(
    (sum, line) =>
      sum + (input.billingBasis === "PER_BAG" ? Number(line.bags || 0) : Number(line.kg || 0)),
    0,
  );
  if (input.feeQuantity <= 0 || Math.abs(expectedQuantity - input.feeQuantity) > 0.001) {
    return { ok: false, message: "كمية الفوترة لا تطابق كمية الاستلام حسب وحدة خدمة الطحن." };
  }
  if (
    input.paymentMethod === "split" &&
    (input.paymentSplits ?? []).filter((line) => Number(line.amount) > 0).length < 2
  ) {
    return { ok: false, message: "الدفع المجزأ يتطلب وسيطين على الأقل." };
  }

  const paymentSplits = (input.paymentSplits ?? []).filter((line) => Number(line.amount) > 0);
  const resolvedMethod = input.paymentMethod === "split" ? "split" : input.paymentMethod;
  const resolvedPaid =
    input.paymentMethod === "split"
      ? // Only real tender channels are cash received; customer credit and
        // deferred lines are settled on the customer account by the server.
        splitCashTenderTotal(paymentSplits)
      : (input.paid ?? 0);

  try {
    const created = await createMillingServiceDocumentFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        grains: valid.map((g) => ({ itemId: g.itemId, bags: g.bags ?? 0, kg: g.kg ?? 0 })),
        serviceItemId: input.serviceItemId,
        serviceTotal: input.serviceTotal ?? 0,
        discount: input.discount ?? 0,
        paymentMethod: resolvedMethod,
        cashboxId: input.cashboxId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        paymentMethodId: input.paymentMethodId ?? (resolvedMethod === "split" ? "split" : null),
        paymentReference: input.paymentReference ?? null,
        paid: resolvedPaid,
        paymentSplits:
          input.paymentMethod === "split"
            ? paymentSplits.map((p) => ({
                method: p.method,
                amount: Number(p.amount),
                payment_method_id: p.payment_method_id ?? p.paymentMethodId ?? null,
                paymentMethodId: p.paymentMethodId ?? p.payment_method_id ?? null,
                cashboxId: p.cashboxId ?? null,
                bankAccountId: p.bankAccountId ?? null,
                reference: p.reference ?? null,
              }))
            : null,
        notes: input.notes ?? null,
        billingBasis: input.billingBasis,
        feeQuantity: input.feeQuantity,
        documentDate: input.documentDate ?? null,
      },
    });
    return { ok: true, data: created };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export async function fetchMillingServiceDocument(
  documentId: string,
): Promise<MillingServiceDocument | null> {
  if (!documentId) return null;
  const { data, error } = await db
    .from("milling_service_documents")
    .select(
      `id, document_number, customer_id, warehouse_id, sales_invoice_id, status,
       received_at, processed_at, delivered_at, billing_basis, fee_per_unit, fee_quantity,
       revision_count, last_edited_at, last_edited_by, last_edit_reason,
       estimated_cost_basis, estimated_cost_rate, estimated_cost_quantity, estimated_cost_amount,
       customers(name, phone), warehouses(name, name_ar),
       sales_invoices(invoice_number, status, subtotal, discount, total, paid, payment_method, payment_status)`,
    )
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  return (data ?? null) as MillingServiceDocument | null;
}

async function fetchMillingDocuments(options?: {
  customerId?: string;
  status?: string;
  search?: string;
}): Promise<MillingServiceDocument[]> {
  let q = db
    .from("milling_service_documents")
    .select(
      `id, document_number, customer_id, warehouse_id, sales_invoice_id, status,
       received_at, processed_at, delivered_at, created_at, billing_basis, fee_per_unit, fee_quantity,
       revision_count, last_edited_at, last_edited_by, last_edit_reason,
       estimated_cost_basis, estimated_cost_rate, estimated_cost_quantity, estimated_cost_amount,
       customers(name, phone), warehouses(name, name_ar),
       sales_invoices(invoice_number, status, subtotal, discount, total, paid, payment_method, payment_status)`,
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (options?.customerId) {
    q = q.eq("customer_id", options.customerId);
  }
  if (options?.status && options.status !== "ALL") {
    q = q.eq("status", options.status);
  }

  const { data, error } = await q;
  if (error) throw error;
  let list = (data ?? []) as MillingServiceDocument[];
  if (options?.search?.trim()) {
    const s = options.search.trim().toLowerCase();
    list = list.filter(
      (d) =>
        (d.document_number || "").toLowerCase().includes(s) ||
        (d.customers?.name || "").toLowerCase().includes(s) ||
        (d.sales_invoices?.invoice_number || "").toLowerCase().includes(s),
    );
  }
  return list;
}

export async function fetchMillingDocumentDetails(
  documentId: string,
): Promise<MillingDocumentDetails | null> {
  if (!documentId) return null;

  const doc = await fetchMillingServiceDocument(documentId);
  if (!doc) return null;

  const { data: rawLines, error } = await db
    .from("custody_ledger")
    .select(
      `id, entry_type, item_id, doc_number, bags_in, bags_out, kg_in, kg_out, notes, created_at,
       products(name, name_ar, sku, item_class, package_weight_kg)`,
    )
    .eq("milling_document_id", documentId)
    .order("created_at", { ascending: true });

  if (error) throw error;

  const { data: rawCosts, error: costsError } = await db
    .from("milling_operation_costs")
    .select(
      "operation_id, operation_number, diesel_product_id, diesel_quantity, diesel_unit_cost, diesel_total_cost, direct_labor_cost, reversed_at, reversal_reason, products(name, name_ar)",
    )
    .eq("milling_document_id", documentId)
    .order("created_at", { ascending: true });
  if (costsError) throw costsError;
  const operationCosts = (rawCosts ?? []).map((row: any) => ({
    ...row,
    diesel_quantity: Number(row.diesel_quantity ?? 0),
    diesel_unit_cost: Number(row.diesel_unit_cost ?? 0),
    diesel_total_cost: Number(row.diesel_total_cost ?? 0),
    direct_labor_cost: Number(row.direct_labor_cost ?? 0),
  }));

  const lines: MillingDocumentLine[] = (rawLines ?? []).map((r: any) => ({
    id: r.id,
    entry_type: r.entry_type,
    item_id: r.item_id,
    item_name_ar: r.products?.name_ar || r.products?.name || "—",
    item_sku: r.products?.sku || "",
    item_class: r.products?.item_class || "",
    package_weight_kg: r.products?.package_weight_kg ?? null,
    doc_number: r.doc_number,
    bags_in: Number(r.bags_in ?? 0),
    bags_out: Number(r.bags_out ?? 0),
    kg_in: Number(r.kg_in ?? 0),
    kg_out: Number(r.kg_out ?? 0),
    notes: r.notes,
    created_at: r.created_at,
  }));

  // 1) ملخص الحبوب المستلمة — متعدد الأصناف: سطر لكل نوع حبوب مستلم
  const intakeLines = lines.filter((l) => l.entry_type === "INTAKE");
  const intakeGrains: NonNullable<MillingDocumentDetails["intakeGrains"]> = intakeLines.map(
    (first) => {
      const sameItemLines = intakeLines.filter((l) => l.item_id === first.item_id);
      const totalBagsIn = sameItemLines.reduce((acc, l) => acc + l.bags_in, 0);
      const totalKgIn = sameItemLines.reduce((acc, l) => acc + l.kg_in, 0);
      const milledLines = lines.filter(
        (l) =>
          l.entry_type === "MILLING" && l.item_id === first.item_id && l.bags_out + l.kg_out > 0,
      );
      const totalBagsMilled = milledLines.reduce((acc, l) => acc + l.bags_out, 0);
      const totalKgMilled = milledLines.reduce((acc, l) => acc + l.kg_out, 0);

      const derivedCapacity =
        first.package_weight_kg ||
        (totalBagsIn > 0 && totalKgIn > 0 ? Math.round(totalKgIn / totalBagsIn) : null);

      return {
        itemId: first.item_id,
        nameAr: first.item_name_ar,
        packageWeightKg: derivedCapacity,
        bagsReceived: totalBagsIn,
        kgReceived: totalKgIn,
        bagsMilled: totalBagsMilled,
        kgMilled: totalKgMilled,
        bagsRemaining: Math.max(0, totalBagsIn - totalBagsMilled),
        kgRemaining: Math.max(0, totalKgIn - totalKgMilled),
      };
    },
  );
  // توافق خلفي: أول سطر حبوب فقط
  const intakeGrain = intakeGrains[0] ?? null;

  // 2) Outputs summary
  const outputLines = lines.filter(
    (l) => l.entry_type === "MILLING" && (l.bags_in > 0 || l.kg_in > 0),
  );
  const outputsByItem = new Map<
    string,
    {
      itemId: string;
      nameAr: string;
      itemClass: string;
      bagsProduced: number;
      kgProduced: number;
    }
  >();

  for (const o of outputLines) {
    const curr = outputsByItem.get(o.item_id) ?? {
      itemId: o.item_id,
      nameAr: o.item_name_ar,
      itemClass: o.item_class,
      bagsProduced: 0,
      kgProduced: 0,
    };
    curr.bagsProduced += o.bags_in;
    curr.kgProduced += o.kg_in;
    outputsByItem.set(o.item_id, curr);
  }

  const deliveryLines = lines.filter((l) => l.entry_type === "DELIVERY");
  const outputsSummary = Array.from(outputsByItem.values()).map((out) => {
    const itemDeliveries = deliveryLines.filter((d) => d.item_id === out.itemId);
    const bagsDelivered = itemDeliveries.reduce((acc, d) => acc + d.bags_out, 0);
    const kgDelivered = itemDeliveries.reduce((acc, d) => acc + d.kg_out, 0);
    return {
      itemId: out.itemId,
      nameAr: out.nameAr,
      itemClass: out.itemClass,
      bagsProduced: out.bagsProduced,
      kgProduced: out.kgProduced,
      bagsDelivered,
      kgDelivered,
      bagsRemaining: Math.max(0, out.bagsProduced - bagsDelivered),
      kgRemaining: Math.max(0, out.kgProduced - kgDelivered),
    };
  });

  return {
    ...doc,
    lines,
    operationCosts,
    totalDieselCost: operationCosts.reduce(
      (sum: number, row: any) => sum + Number(row.diesel_total_cost ?? 0),
      0,
    ),
    totalDirectLaborCost: operationCosts.reduce(
      (sum: number, row: any) => sum + Number(row.direct_labor_cost ?? 0),
      0,
    ),
    intakeGrains,
    intakeGrain,
    outputsSummary,
  };
}

export function buildMillingDocumentUnifiedDoc(
  details: MillingDocumentDetails,
  stage: "intake" | "milled" | "delivery" = "intake",
): UnifiedDocumentData {
  const inv = details.sales_invoices as any;
  const subtotal = Number(inv?.subtotal ?? inv?.total ?? 0);
  const discount = Number(inv?.discount ?? 0);
  const total = Number(inv?.total ?? Math.max(0, subtotal - discount));
  const paid = Number(inv?.paid ?? 0);
  const remaining = Math.max(0, total - paid);
  // سند استلام عيني (الأجور تُفوتر عند الطحن): لا فاتورة ولا بيانات دفع.
  const receiptOnly = !inv;
  const title =
    stage === "delivery"
      ? "سند تسليم نواتج الطحن"
      : stage === "milled"
        ? "سند تشغيل الطحن"
        : receiptOnly
          ? "سند استلام حبوب"
          : "سند استلام حبوب وفاتورة أجور";

  const lines: any[] = [];

  // أسطر الحبوب المستلمة — سطر لكل نوع حبوب (متعدد الأصناف)
  for (const g of details.intakeGrains ?? (details.intakeGrain ? [details.intakeGrain] : [])) {
    const bagSize =
      g.packageWeightKg ||
      (g.bagsReceived > 0 && g.kgReceived > 0 ? Math.round(g.kgReceived / g.bagsReceived) : 0);
    lines.push({
      product: `حبوب مستلمة: ${g.nameAr}`,
      qty: g.bagsReceived > 0 ? g.bagsReceived : g.kgReceived,
      unit: "", // أصناف أمانات بدون نص وحدة
      price: 0,
      total: 0,
      remainingKg: g.kgReceived,
      kind: "grain_intake",
      bags: g.bagsReceived > 0 ? g.bagsReceived : undefined,
      kg: g.kgReceived,
      bagSizeKg: bagSize || null,
      remainingQty: g.bagsReceived > 0 ? g.bagsRemaining : undefined,
      note:
        g.bagsReceived > 0
          ? `${g.bagsReceived}${bagSize ? ` سعة ${bagSize} كجم` : ""} (إجمالي ${g.kgReceived.toLocaleString()} كجم) — المتبقي غير المطحون: ${g.bagsRemaining}`
          : `إجمالي ${g.kgReceived.toLocaleString()} كجم — المتبقي غير المطحون: ${g.kgRemaining.toLocaleString()} كجم`,
    });
  }

  // أسطر النواتج إن كانت المرحلة طحن أو تسليم
  if (stage !== "intake" && details.outputsSummary.length > 0) {
    for (const out of details.outputsSummary) {
      const deliveredBags = out.bagsDelivered || 0;
      const deliveredKg = out.kgDelivered || 0;
      lines.push({
        product: `ناتج طحن: ${out.nameAr}`,
        qty:
          stage === "delivery" && deliveredBags > 0
            ? deliveredBags
            : out.bagsProduced > 0
              ? out.bagsProduced
              : out.kgProduced,
        unit: "", // أصناف أمانات بدون نص وحدة
        previousQty: out.bagsProduced,
        remainingQty: out.bagsRemaining,
        previousKg: out.kgProduced,
        remainingKg: out.kgRemaining,
        currentKg: deliveredKg,
        kind: stage === "delivery" ? "delivery" : "milling_output",
        bags:
          stage === "delivery"
            ? deliveredBags || undefined
            : out.bagsProduced > 0
              ? out.bagsProduced
              : undefined,
        kg: stage === "delivery" ? deliveredKg : out.kgProduced,
        bagSizeKg:
          out.bagsProduced > 0 && out.kgProduced > 0
            ? Math.round((out.kgProduced / out.bagsProduced) * 1000) / 1000
            : null,
        price: 0,
        total: 0,
        note: `المسجل: ${out.bagsProduced} | المسلّم: ${out.bagsDelivered} | المتبقي: ${out.bagsRemaining}`,
      });
    }
  }

  // سطر فاتورة أجور الطحن الرسمية — أساس التسعير على مستوى العملية كلها
  const totalReceivedBags = (details.intakeGrains ?? []).reduce((s, g) => s + g.bagsReceived, 0);
  const totalReceivedKg = (details.intakeGrains ?? []).reduce((s, g) => s + g.kgReceived, 0);
  const basis =
    details.billing_basis === "PER_BAG" || details.billing_basis === "PER_KG"
      ? details.billing_basis
      : totalReceivedBags > 0
        ? "PER_BAG"
        : "PER_KG";
  const feeQty =
    Number(details.fee_quantity) > 0
      ? Number(details.fee_quantity)
      : basis === "PER_BAG"
        ? totalReceivedBags || 1
        : totalReceivedKg || 1;
  const feePerUnit =
    Number(details.fee_per_unit) > 0
      ? Number(details.fee_per_unit)
      : Number((subtotal / feeQty).toFixed(9));
  if (!receiptOnly)
    lines.push({
      product: "أجور طحن وتجهيز (العملية كاملة)",
      qty: feeQty,
      unit: basis === "PER_KG" ? "كجم" : undefined,
      price: feePerUnit,
      total: subtotal,
      kind: "service",
      note: inv?.invoice_number ? `فاتورة أجور رسمية ${inv.invoice_number}` : undefined,
    });

  const statusLabel =
    details.status === "DELIVERED"
      ? "تم التسليم بالكامل"
      : details.status === "PROCESSED"
        ? "تم الطحن — بانتظار التسليم"
        : "مستلم — بانتظار الطحن";

  return {
    docType: stage === "delivery" ? "delivery_note" : "mill_document",
    title,
    number: details.document_number,
    relatedRef: inv?.invoice_number ? `فاتورة رسمية ${inv.invoice_number}` : undefined,
    // لا نستبدل تاريخ العملية المفقود بتاريخ إعادة الطباعة الحالي.
    date: details.received_at || "",
    partyLabel: "العميل:",
    partyName: details.customers?.name || "العميل",
    partyPhone: details.customers?.phone || undefined,
    warehouse: details.warehouses?.name_ar || details.warehouses?.name || "المستودع الرئيسي",
    movementType: receiptOnly
      ? "حبوب ومنتجات خاصة بالعميل (أمانة) — أجور الطحن تُفوتر عند الطحن"
      : "حبوب ومنتجات خاصة بالعميل + فاتورة أجور رسمية للعملية كاملة",
    status: statusLabel,
    lines,
    subtotal,
    discount,
    total,
    paid,
    balance: remaining,
    // مبالغ فاتورة الأجور مخزنة بالأساسية دائمًا؛ نطبع رمزها (أو عملة المنشأة).
    currencyCode:
      String(inv?.base_currency_code || "")
        .trim()
        .toUpperCase() || undefined,
    advanceApplied: Number(inv?.advance_applied) > 0 ? Number(inv.advance_applied) : undefined,
    //
    // لا نُسمّي طريقة لم تُدفع «نقداً» افتراضيًا: إن لم توجد طريقة مسجّلة،
    // فالمستند يقول ذلك بوضوح بدل أن يدّعي استلام نقد. البيان المالي على
    // ورقة يُقرأ سنينَ بعد التسليم، والافتراض الخاطئ فيه لا يمكن تصحيحه لاحقًا.
    payment: inv?.payment_method ? paymentMethodLabel(inv.payment_method) : "—",
    notes: receiptOnly
      ? "الحبوب والنواتج تخص العميل وتُدار بشكل مستقل عن مخزون المنشأة. تصدر فاتورة أجور الطحن والتجهيز عند الطحن على الكمية المطحونة فعلياً."
      : "الحبوب والنواتج تخص العميل وتُدار بشكل مستقل عن مخزون المنشأة. أجور الخدمة مثبتة بالفاتورة الرسمية المبينة أعلاه.",
    options: {
      showFinancialDetails: !receiptOnly,
      showPaymentInfo: !receiptOnly,
      showBarcode: true,
      showQrCode: false,
      showSignatures: true,
      showNotes: true,
    },
  };
}

function syncAutoWeightOnItemChange(
  newItem: ProductOption | null | undefined,
  currentBags: number | string,
  isCurrentlyAuto: boolean,
  currentKg: string,
): { kg: string; isAuto: boolean } {
  const cap = capacityKgOf(newItem);
  const bags = Number(currentBags) || 0;
  if (cap && cap > 0) {
    if (isCurrentlyAuto || currentKg === "" || Number(currentKg) === 0) {
      return {
        kg: bags > 0 ? String(bags * cap) : "",
        isAuto: bags > 0,
      };
    }
    return { kg: currentKg, isAuto: isCurrentlyAuto };
  }
  if (isCurrentlyAuto) {
    return { kg: "", isAuto: false };
  }
  return { kg: currentKg, isAuto: false };
}

/** رقم السند من معرّف السطر — لاستخدام طباعة السند بعد الحفظ مباشرة. */
async function fetchCustodyDocNumber(entryId: string): Promise<string | null> {
  const { data, error } = await db
    .from("custody_ledger")
    .select("doc_number")
    .eq("id", entryId)
    .maybeSingle();
  if (error) throw error;
  return (data as { doc_number: string | null } | null)?.doc_number ?? null;
}

export interface CustodyMillingInput {
  customerId: string;
  warehouseId: string;
  grainItemId: string;
  bagsOut: number;
  kgOut: number;
  outputs: CustodyLine[];
  dieselProductId: string;
  dieselQuantity: number;
  directLaborCost?: number;
  notes?: string;
  /** E6/M5: نوع الحبة المرجعي (grain_types) — اختياري، يوثّق في السجل والتدقيق. */
  grainTypeId?: string | null;
}

async function custodyMilling(input: CustodyMillingInput): Promise<OpResult> {
  if (!input.customerId) return { ok: false, message: "اختر العميل." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  if (!input.grainItemId) return { ok: false, message: "اختر صنف الحبوب المطحونة." };
  if ((input.bagsOut ?? 0) <= 0 && (input.kgOut ?? 0) <= 0) {
    return { ok: false, message: "حدد كمية الحبوب المطحونة (أكياس أو كجم)." };
  }
  const validOutputs = (input.outputs ?? []).filter(
    (o) => o.itemId && ((o.bags ?? 0) > 0 || (o.kg ?? 0) > 0),
  );
  if (validOutputs.length === 0) {
    return { ok: false, message: "أضف ناتجاً واحداً على الأقل (صنف + كمية)." };
  }
  if (
    !input.dieselProductId ||
    !Number.isFinite(input.dieselQuantity) ||
    input.dieselQuantity <= 0
  ) {
    return { ok: false, message: "اختر صنف الديزل وحدد الكمية المستهلكة لهذه العملية." };
  }

  try {
    const { id: docNumber } = await custodyMillingFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        grainItemId: input.grainItemId,
        bagsOut: input.bagsOut ?? 0,
        kgOut: input.kgOut ?? 0,
        outputs: validOutputs.map((o) => ({ itemId: o.itemId, bags: o.bags ?? 0, kg: o.kg ?? 0 })),
        dieselProductId: input.dieselProductId,
        dieselQuantity: input.dieselQuantity,
        directLaborCost: input.directLaborCost ?? 0,
        notes: input.notes ?? null,
        grainTypeId: input.grainTypeId ?? null,
      },
    });
    return { ok: true, data: docNumber };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/**
 * طحن أمانات متعدد الأصناف: قد يطحن المشغّل أكثر من نوع حبوب في عملية واحدة
 * ويُنتج أكثر من ناتج — أسطر حبوب صادرة + أسطر نواتج واردة في سند واحد.
 * كل صنف من أمانات العميل مباشرة (يُتحقّق رصيده سطراً سطراً في RPC).
 */
/** أجور الطحن والدفع كما تُرسَل مع عملية الطحن. */
export interface MillingOperationFeeInput {
  serviceItemId: string;
  billingBasis: "PER_BAG" | "PER_KG";
  feePerUnit: number;
  discount?: number;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid: number;
  paymentSplits?:
    | {
        method: string;
        amount: number;
        payment_method_id?: string | null;
        paymentMethodId?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }[]
    | null;
}

export interface MillingOperationFeeResult {
  invoiceId: string | null;
  invoiceNumber: string | null;
  feeQuantity: number;
  prepaidApplied: number;
  total: number;
  paid: number;
  advanceApplied: number;
  remaining: number;
}

/**
 * الكمية المدفوعة أجورها مسبقاً (عند الاستلام قبل نقل الأجور) لكل صنف حبوب
 * في أمانة عميل/مستودع. تُخصم تلقائياً من كمية الفوترة عند الطحن.
 */
export async function fetchMillingFeePrepaidBalances(
  customerId: string,
  warehouseId: string,
): Promise<Record<string, { bags: number; kg: number }>> {
  if (!customerId || !warehouseId) return {};
  const { data, error } = await db
    .from("milling_fee_prepaid_balances")
    .select("item_id, prepaid_bags, prepaid_kg")
    .eq("customer_id", customerId)
    .eq("warehouse_id", warehouseId);
  // قبل تطبيق الترحيل لا يوجد العرض: لا رصيد مسبق (الخادم هو المرجع النهائي).
  if (error) return {};
  const out: Record<string, { bags: number; kg: number }> = {};
  for (const row of data ?? []) {
    out[row.item_id] = { bags: Number(row.prepaid_bags ?? 0), kg: Number(row.prepaid_kg ?? 0) };
  }
  return out;
}

export type MillingPackagingLinePayload = {
  productId: string;
  quantity: number;
  billing: "BILLED" | "INCLUDED";
  unitPrice: number;
};

export type MillingBagExchangePayload = {
  productId: string;
  quantity: number;
  unitValue: number;
};

function cleanPackagingLines(
  lines: MillingPackagingLinePayload[] | null | undefined,
): MillingPackagingLinePayload[] {
  return (lines ?? [])
    .filter((l) => l.productId && Number(l.quantity) > 0)
    .map((l) => ({
      productId: l.productId,
      quantity: Number(l.quantity),
      billing: l.billing,
      unitPrice: l.billing === "INCLUDED" ? 0 : Number(l.unitPrice) || 0,
    }));
}

/**
 * طحن أمانات متعدد الأصناف: قد يطحن المشغّل أكثر من نوع حبوب في عملية واحدة
 * ويُنتج أكثر من ناتج — أسطر حبوب صادرة + أسطر نواتج واردة في سند واحد.
 * كل صنف من أمانات العميل مباشرة (يُتحقّق رصيده سطراً سطراً في RPC).
 * بعد نقل الأجور: تُصدر فاتورة أجور الطحن والدفع ضمن العملية نفسها.
 */
export async function custodyMillingMulti(input: {
  customerId: string;
  warehouseId: string;
  grains: CustodyIntakeLineInput[];
  outputs: CustodyLine[];
  dieselProductId?: string | null;
  dieselQuantity?: number;
  directLaborCost?: number;
  /** false عند تعطيل تكاليف الطحن في الإعدادات: لا يُطلب الديزل. */
  requireOperatingCosts?: boolean;
  /** أجور الطحن والدفع (مطلوبة متى كانت هناك كمية غير مدفوعة مسبقاً). */
  fee?: MillingOperationFeeInput | null;
  /** مفتاح تكرار يمنع إنشاء عملية ثانية عند إعادة إرسال نفس الطلب. */
  idempotencyKey?: string;
  notes?: string;
  documentDate?: string | null;
  /** مواد التعبئة المصروفة من مخزون المنشأة (مفوترة أو ضمن الخدمة). */
  packaging?: MillingPackagingLinePayload[];
  /** أكياس فارغة يسلّمها العميل وتُخصم قيمتها من فاتورته. */
  bagExchange?: MillingBagExchangePayload | null;
}): Promise<OpResult & { fee?: MillingOperationFeeResult }> {
  if (!input.customerId) return { ok: false, message: "اختر العميل." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  const validGrains = (input.grains ?? []).filter(
    (g) => g.itemId && ((g.bags ?? 0) > 0 || (g.kg ?? 0) > 0),
  );
  const validOutputs = (input.outputs ?? []).filter(
    (o) => o.itemId && ((o.bags ?? 0) > 0 || (o.kg ?? 0) > 0),
  );
  if (validGrains.length === 0) {
    return { ok: false, message: "سجّل صنف حبوب مطحونة واحداً على الأقل مع كميته." };
  }
  if (validOutputs.length === 0) {
    return { ok: false, message: "أضف ناتجاً واحداً على الأقل (صنف + كمية)." };
  }
  if (
    input.requireOperatingCosts !== false &&
    (!input.dieselProductId ||
      !Number.isFinite(input.dieselQuantity) ||
      Number(input.dieselQuantity) <= 0)
  ) {
    return { ok: false, message: "اختر صنف الديزل وحدد الكمية المستهلكة لهذه العملية." };
  }
  const fee = input.fee ?? null;
  if (fee) {
    if (!fee.serviceItemId) return { ok: false, message: "اختر خدمة الطحن." };
    const hasPackagingBill =
      (input.packaging ?? []).some((l) => l.billing === "BILLED" && l.quantity > 0) ||
      Boolean(input.bagExchange);
    if (!(Number(fee.feePerUnit) > 0) && !hasPackagingBill) {
      return { ok: false, message: "لا يُسمح بالطحن بأجور صفرية — أدخل الأجر لكل وحدة." };
    }
    if ((fee.discount ?? 0) < 0 || (fee.paid ?? 0) < 0) {
      return { ok: false, message: "الخصم والمدفوع لا يمكن أن يكونا سالبين." };
    }
    if (
      fee.paymentMethod === "split" &&
      (fee.paymentSplits ?? []).filter((line) => Number(line.amount) > 0).length < 2
    ) {
      return { ok: false, message: "الدفع المجزأ يتطلب وسيطين على الأقل." };
    }
  }
  const splits = (fee?.paymentSplits ?? []).filter((line) => Number(line.amount) > 0);

  try {
    const res = await custodyMillingMultiFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        grains: validGrains.map((g) => ({ itemId: g.itemId, bags: g.bags ?? 0, kg: g.kg ?? 0 })),
        outputs: validOutputs.map((o) => ({ itemId: o.itemId, bags: o.bags ?? 0, kg: o.kg ?? 0 })),
        dieselProductId: input.requireOperatingCosts === false ? null : input.dieselProductId,
        dieselQuantity: input.requireOperatingCosts === false ? 0 : input.dieselQuantity,
        directLaborCost: input.requireOperatingCosts === false ? 0 : (input.directLaborCost ?? 0),
        idempotencyKey: input.idempotencyKey ?? null,
        notes: input.notes ?? null,
        documentDate: input.documentDate ?? null,
        packaging: cleanPackagingLines(input.packaging),
        bagExchange:
          input.bagExchange &&
          input.bagExchange.productId &&
          input.bagExchange.quantity > 0 &&
          input.bagExchange.unitValue > 0
            ? input.bagExchange
            : null,
        fee: fee
          ? {
              serviceItemId: fee.serviceItemId,
              billingBasis: fee.billingBasis,
              feePerUnit: Number(fee.feePerUnit),
              discount: Number(fee.discount ?? 0),
              paymentMethod: fee.paymentMethod,
              cashboxId: fee.cashboxId ?? null,
              bankAccountId: fee.bankAccountId ?? null,
              paymentMethodId:
                fee.paymentMethodId ?? (fee.paymentMethod === "split" ? "split" : null),
              paymentReference: fee.paymentReference ?? null,
              // في المجزأ: النقد الفعلي فقط؛ الرصيد/الآجل يسوّيه الخادم على حساب العميل.
              paid: fee.paymentMethod === "split" ? splitCashTenderTotal(splits) : fee.paid,
              paymentSplits:
                fee.paymentMethod === "split"
                  ? splits.map((p) => ({
                      method: p.method,
                      amount: Number(p.amount),
                      payment_method_id: p.payment_method_id ?? p.paymentMethodId ?? null,
                      paymentMethodId: p.paymentMethodId ?? p.payment_method_id ?? null,
                      cashboxId: p.cashboxId ?? null,
                      bankAccountId: p.bankAccountId ?? null,
                      reference: p.reference ?? null,
                    }))
                  : null,
            }
          : null,
      },
    });
    return { ok: true, data: res.id, fee: res.fee };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export async function processMillingServiceDocument(input: {
  documentId: string;
  grainItemId: string;
  bagsOut: number;
  kgOut: number;
  outputs: CustodyLine[];
  dieselProductId: string;
  dieselQuantity: number;
  directLaborCost?: number;
  notes?: string;
  idempotencyKey?: string;
}): Promise<OpResult> {
  const validOutputs = (input.outputs ?? []).filter(
    (line) => line.itemId && ((line.bags ?? 0) > 0 || (line.kg ?? 0) > 0),
  );
  if (!input.documentId || !input.grainItemId || validOutputs.length === 0) {
    return { ok: false, message: "اختر المستند والحبوب وأضف ناتجاً واحداً على الأقل." };
  }
  if (
    !input.dieselProductId ||
    !Number.isFinite(input.dieselQuantity) ||
    input.dieselQuantity <= 0
  ) {
    return { ok: false, message: "اختر صنف الديزل وحدد الكمية المستهلكة لهذه العملية." };
  }
  try {
    const { id } = await millingDocumentProcessFn({
      data: {
        documentId: input.documentId,
        grainItemId: input.grainItemId,
        bagsOut: input.bagsOut ?? 0,
        kgOut: input.kgOut ?? 0,
        outputs: validOutputs.map((line) => ({
          itemId: line.itemId,
          bags: line.bags ?? 0,
          kg: line.kg ?? 0,
        })),
        dieselProductId: input.dieselProductId,
        dieselQuantity: input.dieselQuantity,
        directLaborCost: input.directLaborCost ?? 0,
        notes: input.notes ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });
    return { ok: true, data: id };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export interface CustodyDeliveryInput {
  customerId: string;
  warehouseId: string;
  lines: CustodyLine[];
  notes?: string;
  documentDate?: string | null;
}

export async function custodyDelivery(input: CustodyDeliveryInput): Promise<OpResult> {
  if (!input.customerId) return { ok: false, message: "اختر العميل." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  const validLines = (input.lines ?? []).filter(
    (l) => l.itemId && ((l.bags ?? 0) > 0 || (l.kg ?? 0) > 0),
  );
  if (validLines.length === 0) {
    return { ok: false, message: "أضف سطر تسليم واحداً على الأقل." };
  }

  try {
    const { id } = await custodyDeliveryFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        lines: validLines.map((l) => ({ itemId: l.itemId, bags: l.bags ?? 0, kg: l.kg ?? 0 })),
        notes: input.notes ?? null,
        documentDate: input.documentDate ?? null,
      },
    });
    return { ok: true, data: id };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/* --------------------------------- intake & delivery editing + revisions */

export type MillingIntakeEditContext = Awaited<ReturnType<typeof getMillingIntakeEditContextFn>>;
export type MillingDeliveryEditContext = Awaited<
  ReturnType<typeof getMillingDeliveryEditContextFn>
>;

export interface UpdateMillingIntakeArgs {
  /** سند استلام عيني (بدون أجور ودفع) — الأجور تُفوتر في شاشة الطحن. */
  receiptOnly?: boolean;
  customerId: string;
  warehouseId: string;
  grains: CustodyIntakeLineInput[];
  serviceItemId: string;
  serviceTotal: number;
  billingBasis: "PER_BAG" | "PER_KG";
  feeQuantity: number;
  discount?: number;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid: number;
  paymentSplits?:
    | {
        method: string;
        amount: number;
        payment_method_id?: string | null;
        paymentMethodId?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }[]
    | null;
  notes?: string;
  documentDate?: string | null;
  editReason: string;
  expectedRevision?: number;
}

export interface UpdateMillingIntakeResult {
  documentId: string;
  documentNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  revisionNumber: number;
  total: number;
  paid: number;
  advanceApplied: number;
  remaining: number;
  reversedJournalEntryId: string | null;
  newJournalEntryId: string | null;
}

export interface UpdateMillingDeliveryArgs {
  customerId: string;
  warehouseId: string;
  lines: CustodyLine[];
  notes?: string;
  documentDate?: string | null;
  editReason: string;
  expectedRevision?: number;
}

export interface UpdateMillingDeliveryResult {
  documentId: string;
  deliveryNumber: string;
  revisionNumber: number;
  totalBags: number;
  totalKg: number;
}

export async function getMillingIntakeEditContext(
  documentId: string,
): Promise<MillingIntakeEditContext> {
  return getMillingIntakeEditContextFn(documentId);
}

export async function getMillingIntakeRevisions(
  documentId: string,
): Promise<InvoiceRevisionRecord[]> {
  const res = await getMillingIntakeRevisionsFn(documentId);
  return (Array.isArray(res) ? res : []) as InvoiceRevisionRecord[];
}

export async function executeUpdateMillingIntake(
  documentId: string,
  input: UpdateMillingIntakeArgs,
): Promise<OpResult<UpdateMillingIntakeResult>> {
  const valid = (input.grains ?? []).filter(
    (g) => g.itemId && ((g.bags ?? 0) > 0 || (g.kg ?? 0) > 0),
  );
  if (!input.customerId || !input.warehouseId || (!input.receiptOnly && !input.serviceItemId)) {
    return { ok: false, message: "اختر العميل والمخزن وخدمة الطحن." };
  }
  if (valid.length === 0) {
    return { ok: false, message: "سجّل نوع حبوب واحد على الأقل مع كميته." };
  }
  if (!input.editReason || input.editReason.trim().length < 3) {
    return { ok: false, message: "سبب التعديل إلزامي (3 أحرف على الأقل)." };
  }
  if (
    input.paymentMethod === "split" &&
    (input.paymentSplits ?? []).filter((line) => Number(line.amount) > 0).length < 2
  ) {
    return { ok: false, message: "الدفع المجزأ يتطلب وسيطين على الأقل." };
  }

  const paymentSplits = (input.paymentSplits ?? []).filter((line) => Number(line.amount) > 0);
  const resolvedMethod = input.paymentMethod === "split" ? "split" : input.paymentMethod;
  const resolvedPaid =
    input.paymentMethod === "split"
      ? // Only real tender channels are cash received; customer credit and
        // deferred lines are settled on the customer account by the server.
        splitCashTenderTotal(paymentSplits)
      : (input.paid ?? 0);

  try {
    const res = await updateMillingIntakeFn(documentId, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      grains: valid.map((g) => ({ itemId: g.itemId, bags: g.bags ?? 0, kg: g.kg ?? 0 })),
      serviceItemId: input.receiptOnly ? null : input.serviceItemId,
      serviceTotal: input.receiptOnly ? 0 : (input.serviceTotal ?? 0),
      discount: input.receiptOnly ? 0 : (input.discount ?? 0),
      paymentMethod: input.receiptOnly ? "cash" : resolvedMethod,
      cashboxId: input.cashboxId ?? null,
      bankAccountId: input.bankAccountId ?? null,
      paymentMethodId: input.paymentMethodId ?? (resolvedMethod === "split" ? "split" : null),
      paymentReference: input.paymentReference ?? null,
      paid: input.receiptOnly ? 0 : resolvedPaid,
      paymentSplits:
        !input.receiptOnly && input.paymentMethod === "split"
          ? paymentSplits.map((p) => ({
              method: p.method,
              amount: Number(p.amount),
              payment_method_id: p.payment_method_id ?? p.paymentMethodId ?? null,
              paymentMethodId: p.paymentMethodId ?? p.payment_method_id ?? null,
              cashboxId: p.cashboxId ?? null,
              bankAccountId: p.bankAccountId ?? null,
              reference: p.reference ?? null,
            }))
          : null,
      notes: input.notes ?? null,
      billingBasis: input.billingBasis,
      feeQuantity: input.receiptOnly ? 0 : input.feeQuantity,
      documentDate: input.documentDate ?? null,
      editReason: input.editReason.trim(),
      expectedRevision: input.expectedRevision,
    });
    return { ok: true, data: res };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export async function getMillingDeliveryEditContext(
  idOrDocNumber: string,
): Promise<MillingDeliveryEditContext> {
  return getMillingDeliveryEditContextFn(idOrDocNumber);
}

export async function getMillingDeliveryRevisions(
  idOrDocNumber: string,
): Promise<InvoiceRevisionRecord[]> {
  const res = await getMillingDeliveryRevisionsFn(idOrDocNumber);
  return (Array.isArray(res) ? res : []) as InvoiceRevisionRecord[];
}

export async function executeUpdateMillingDelivery(
  idOrDocNumber: string,
  input: UpdateMillingDeliveryArgs,
): Promise<OpResult<UpdateMillingDeliveryResult>> {
  if (!input.customerId) return { ok: false, message: "اختر العميل." };
  if (!input.warehouseId) return { ok: false, message: "اختر المستودع." };
  const validLines = (input.lines ?? []).filter(
    (l) => l.itemId && ((l.bags ?? 0) > 0 || (l.kg ?? 0) > 0),
  );
  if (validLines.length === 0) {
    return { ok: false, message: "أضف سطر تسليم واحداً على الأقل." };
  }
  if (!input.editReason || input.editReason.trim().length < 3) {
    return { ok: false, message: "سبب التعديل إلزامي (3 أحرف على الأقل)." };
  }

  try {
    const res = await updateMillingDeliveryFn(idOrDocNumber, {
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      lines: validLines.map((l) => ({ itemId: l.itemId, bags: l.bags ?? 0, kg: l.kg ?? 0 })),
      notes: input.notes ?? null,
      documentDate: input.documentDate ?? null,
      editReason: input.editReason.trim(),
      expectedRevision: input.expectedRevision,
    });
    return { ok: true, data: res };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export async function deliverMillingServiceDocument(input: {
  documentId: string;
  lines: CustodyLine[];
  notes?: string;
}): Promise<OpResult> {
  const validLines = (input.lines ?? []).filter(
    (line) => line.itemId && ((line.bags ?? 0) > 0 || (line.kg ?? 0) > 0),
  );
  if (!input.documentId || validLines.length === 0) {
    return { ok: false, message: "اختر المستند وأضف سطر تسليم واحداً على الأقل." };
  }
  try {
    const { id } = await millingDocumentDeliveryFn({
      data: {
        documentId: input.documentId,
        lines: validLines.map((line) => ({
          itemId: line.itemId,
          bags: line.bags ?? 0,
          kg: line.kg ?? 0,
        })),
        notes: input.notes ?? null,
      },
    });
    return { ok: true, data: id };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export interface CustodyAdjustmentInput {
  customerId: string;
  warehouseId: string;
  itemId: string;
  bagsDelta: number;
  kgDelta: number;
  reason: string;
}

async function custodyAdjustment(input: CustodyAdjustmentInput): Promise<OpResult> {
  if (!input.customerId || !input.warehouseId || !input.itemId) {
    return { ok: false, message: "يرجى تحديد العميل والمخزن والصنف." };
  }
  if (!input.reason?.trim()) return { ok: false, message: "سبب التعديل إلزامي." };
  if ((input.bagsDelta ?? 0) === 0 && (input.kgDelta ?? 0) === 0) {
    return { ok: false, message: "التعديل يحتاج فرقاً غير صفري في الأكياس أو الكجم." };
  }

  try {
    const { id } = await custodyAdjustmentFn({
      data: {
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        bagsDelta: input.bagsDelta ?? 0,
        kgDelta: input.kgDelta ?? 0,
        reason: input.reason.trim(),
      },
    });
    return { ok: true, id };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/* ------------------------------------------------------- the statement */

export async function fetchCustodyStatement(customerId?: string): Promise<CustodyStatementRow[]> {
  let q = db.from("custody_customer_statement").select("*").order("customer_name_ar");
  if (customerId) q = q.eq("customer_id", customerId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as CustodyStatementRow[];
}

/** التبويب المالي: فواتير الأجور المرتبطة بسطور الأمانة. */
export async function fetchCustodyServiceMoney(customerId?: string): Promise<CustodyMoneyRow[]> {
  let q = db
    .from("custody_service_money")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);
  if (customerId) q = q.eq("customer_id", customerId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as CustodyMoneyRow[];
}

/** سطور الطحن غير المربوطة بفاتورة أجور — تُربط من التبويب المالي. */
export interface UnlinkedMillingEntry {
  id: string;
  customer_id: string;
  doc_number: string;
  created_at: string;
}
async function fetchUnlinkedMillingEntries(): Promise<UnlinkedMillingEntry[]> {
  const { data, error } = await db
    .from("custody_ledger")
    .select("id, customer_id, doc_number, created_at")
    .eq("entry_type", "MILLING")
    .is("service_invoice_id", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as UnlinkedMillingEntry[];
}

/** فواتير مبيعات مؤكدة ولم تُسدَّد بالكامل لعميل — مرشّحات لربط الأجور. */
async function fetchCustomerOpenInvoices(customerId: string) {
  const { data, error } = await db
    .from("sales_invoices")
    .select("id, invoice_number, total, paid, status, payment_status, created_at")
    .eq("customer_id", customerId)
    /*
     * الفلترة على المحورين المنفصلين (01_core_enums_and_helpers):
     *  * status        = دورة المستند  -> 'confirmed' فقط (draft/cancelled/returned لا تُربط)
     *  * payment_status = حالة السداد  -> نستثني 'paid' المُسدَّدة بالكامل
     * كان الاستعلام السابق يفلتر status in ('confirmed','partial') و«partial»
     * ليست قيمة في invoice_status إطلاقاً، فكان الفلتر بلا أثر حقيقي.
     */
    .eq("status", "confirmed")
    .neq("payment_status", "paid")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []) as {
    id: string;
    invoice_number: string;
    total: number;
    paid: number;
    status: string;
    payment_status: string;
    created_at: string;
  }[];
}

/**
 * ربط سطر أمانة (MILLING) بفاتورة الأجور — القيمة الوحيدة المالية المرتبطة
 * بالأمانات. الفاتورة نفسها تُنشأ من شاشات المبيعات القياسية (ق5: سطر واحد)،
 * وهذا الربط فقط ما يجعلها تظهر في التبويب المالي للكشف.
 */
async function linkCustodyInvoice(custodyEntryId: string, invoiceId: string): Promise<OpResult> {
  if (!custodyEntryId || !invoiceId) {
    return { ok: false, message: "سطر التشغيل والفاتورة مطلوبان." };
  }
  try {
    await custodyLinkInvoiceFn({ data: { entryId: custodyEntryId, invoiceId } });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/** الفاقد المكتشف — يُكتشف لا يُدخل (ق2). تنبيه ولا يمنع. */
async function fetchDetectedLoss(): Promise<CustodyLossRow[]> {
  const { data, error } = await db
    .from("custody_detected_loss")
    .select("*")
    .order("customer_name_ar");
  if (error) throw error;
  return (data ?? []) as CustodyLossRow[];
}

/* ---------------------------------------------------------------- misc */

const MILLING_MODULE_ID = "milling_operations";

/* ------------------------------------- print vouchers (05 §بند 8.4) */

/**
 * سند طباعة موحّد لعملية أمانة (استلام/طحن/تسليم/تعديل).
 *
 * يُبنى من سجل السند الفعلي في `custody_ledger` (لا من حالة الشاشة)، مع
 * أسماء العميل/المخزن/الأصناف من جداول النظام. الحقول المالية صفرية لأن
 * الأمانات بلا مال (ق2/د6) — الفاتورة الوحيدة هي فاتورة الأجور المربوطة.
 *
 * المستند يمرّ عبر محرك الطباعة القياسي للنظام (renderUnifiedDocument /
 * printUnifiedDocument) فترث أوراق A4/حراري وقالب `milling-clean` وقواعد
 * الطباعة العامة — لا قالب خاص بالمطحنة ولا مصدر ثانٍ للتنسيق.
 */
export interface CustodyVoucherData {
  entryType: "INTAKE" | "MILLING" | "DELIVERY" | "ADJUSTMENT";
  docNumber: string;
  createdAt: string;
  customerName: string;
  customerPhone?: string | null;
  warehouseName: string;
  notes?: string | null;
  /** أسطر السند: صنف + كمية — كجم يظهر وإن صفر لأكياس فقط. */
  lines: { item: string; bags: number; kg: number }[];
}

const VOUCHER_TITLES: Record<CustodyVoucherData["entryType"], string> = {
  INTAKE: "سند استلام الحبوب",
  MILLING: "سند طحن الحبوب",
  DELIVERY: "سند تسليم الحبوب ونواتج الطحن",
  ADJUSTMENT: "سند تعديل جردي",
};

async function buildCustodyVoucher(docNumber: string): Promise<CustodyVoucherData | null> {
  if (!docNumber?.trim()) return null;

  /* سطور السند من السجل الوحيد — بلا حالة شاشة ولا حساب محلي. */
  const { data, error } = await db
    .from("custody_ledger")
    .select(
      `id, entry_type, doc_number, bags_in, bags_out, kg_in, kg_out, notes, created_at,
       customers(name, phone),
       warehouses(name, name_ar),
       products(name, name_ar, sku)`,
    )
    .eq("doc_number", docNumber.trim())
    .order("created_at");
  if (error) throw error;
  if (!data?.length) return null;

  const first = data[0] as {
    entry_type: CustodyVoucherData["entryType"];
    doc_number: string;
    created_at: string;
    notes: string | null;
    customers: { name: string; phone: string | null } | null;
    warehouses: { name: string; name_ar: string | null } | null;
  };

  const lines = data.map((r: any) => ({
    item: r.products?.name_ar || r.products?.name || "—",
    bags: Number(r.bags_in ?? 0) + Number(r.bags_out ?? 0),
    kg: Number(r.kg_in ?? 0) + Number(r.kg_out ?? 0),
  }));

  return {
    entryType: first.entry_type,
    docNumber: first.doc_number,
    createdAt: first.created_at,
    customerName: first.customers?.name || "—",
    customerPhone: first.customers?.phone || null,
    warehouseName: first.warehouses?.name_ar || first.warehouses?.name || "—",
    notes: first.notes,
    lines,
  };
}

/** يحوّل سند الأمانة إلى UnifiedDocumentData لمحرك الطباعة القياسي. */
function custodyVoucherToDoc(v: CustodyVoucherData): UnifiedDocumentData {
  const isDelivery = v.entryType === "DELIVERY";
  const title = VOUCHER_TITLES[v.entryType];
  return {
    docType: isDelivery ? ("delivery_note" as const) : ("mill_document" as const),
    title,
    number: v.docNumber,
    date: new Date(v.createdAt).toLocaleString("ar-EG"),
    partyLabel: "العميل:",
    partyName: v.customerName,
    partyPhone: v.customerPhone ?? undefined,
    warehouse: v.warehouseName,
    movementType: isDelivery
      ? "تسليم حبوب ونواتج طحن للعميل"
      : "حبوب ونواتج — بلا أثر مخزني أو مالي",
    status: "مسجّل",
    lines: v.lines.map((l: any) => ({
      product: l.item,
      qty: l.bags > 0 ? l.bags : l.kg,
      unit: "", // أصناف أمانات بدون نص وحدة
      price: 0,
      total: 0,
      note: l.note || (l.bags > 0 && l.kg > 0 ? `${l.kg} كجم` : undefined),
      previousQty: l.previousBags,
      remainingQty: l.remainingBags,
      previousKg: l.previousKg,
      remainingKg: l.remainingKg,
      currentKg: l.kg,
    })),
    notes:
      v.notes ??
      (isDelivery
        ? "تم تسليم الحبوب والنواتج للعميل بحالة ممتازة."
        : "حبوب/نواتج ملك العميل — صفر أثر على مخزون المطحنة."),
    options: {
      showFinancialDetails: false,
      showPaymentInfo: false,
      showBarcode: true,
      showQrCode: false,
      showSignatures: true,
    },
  };
}

/** بناء سند تسليم حبوب ونواتج مخصص بالدفعات (الرصيد السابق، المسلّم الآن، المتبقي). */
export function buildCustodyDeliveryDoc({
  docNumber,
  customerName,
  customerPhone,
  warehouseName,
  lines,
  notes,
  date,
}: {
  docNumber: string;
  customerName: string;
  customerPhone?: string | null;
  warehouseName: string;
  lines: {
    itemName: string;
    previousBags?: number;
    previousKg?: number;
    deliveredBags: number;
    deliveredKg: number;
    remainingBags?: number;
    remainingKg?: number;
    unit?: string;
    note?: string;
  }[];
  notes?: string;
  date?: string;
}): UnifiedDocumentData {
  return {
    docType: "delivery_note",
    title: "سند تسليم الحبوب ونواتج الطحن",
    number: docNumber,
    date: date || new Date().toISOString(),
    partyLabel: "العميل المستلم:",
    partyName: customerName,
    partyPhone: customerPhone || undefined,
    warehouse: warehouseName,
    movementType: "صرف وتسليم حبوب ونواتج طحن (دفعات)",
    status: "تم التسليم",
    lines: lines.map((l) => ({
      product: l.itemName,
      qty: l.deliveredBags > 0 ? l.deliveredBags : l.deliveredKg,
      unit: l.unit ?? "", // أصناف أمانات بدون نص وحدة
      price: 0,
      total: 0,
      previousQty: l.previousBags,
      remainingQty: l.remainingBags,
      previousKg: l.previousKg,
      remainingKg: l.remainingKg,
      currentKg: l.deliveredKg,
      kind: "delivery" as const,
      bags: l.deliveredBags > 0 ? l.deliveredBags : undefined,
      kg: l.deliveredKg,
      bagSizeKg:
        l.deliveredBags > 0 && l.deliveredKg > 0
          ? Math.round((l.deliveredKg / l.deliveredBags) * 1000) / 1000
          : null,
      note:
        l.note || (l.deliveredBags > 0 && l.deliveredKg > 0 ? `${l.deliveredKg} كجم` : undefined),
    })),
    notes: notes || "تم تسليم الكميات الموضحة أعلاه للعميل بموجب إذن الصرف المعتمد.",
    options: {
      showFinancialDetails: false,
      showPaymentInfo: false,
      showBarcode: true,
      showQrCode: false,
      showSignatures: true,
      showCustomerInfo: true,
      showCompanyInfo: true,
      showNotes: true,
    },
  };
}

/* ----------------------------------------- smart manufacture (خطوة 7) */

/** مستند تحويل/تصنيع: وارد قمح يُنقص، صادر نواتج تزيد، تكلفة موزّعة نسبياً. */
/**
 * التحويل الداخلي بنموذج «عدّ المنتجات» (V1 المعتمد):
 * صادر منتج المصدر + وارد النواتج بعدّ صافٍ، فاقد اختياري بوحدات،
 * بلا توزيع تكلفة ولا قيود — تكلفة كل منتج ثابتة يدوياً.
 */
async function convertStock(input: {
  warehouseId: string;
  sourceItemId: string;
  sourceQty: number;
  outputs: { itemId: string; qty: number }[];
  lossQty?: number;
  notes?: string;
}): Promise<OpResult> {
  if (!input.warehouseId || !input.sourceItemId) {
    return { ok: false, message: "اختر المخزن وصنف المصدر." };
  }
  if ((input.sourceQty ?? 0) <= 0) {
    return { ok: false, message: "كمية المصدر يجب أن تكون أكبر من صفر." };
  }
  const validOutputs = (input.outputs ?? []).filter((o) => o.itemId && (o.qty ?? 0) > 0);
  if (validOutputs.length === 0) {
    return { ok: false, message: "أضف ناتجاً واحداً على الأقل (منتج + كمية)." };
  }
  const lossQty = input.lossQty ?? 0;
  const totalOut = validOutputs.reduce((s, o) => s + (Number(o.qty) || 0), 0);
  if (totalOut + lossQty !== input.sourceQty) {
    return {
      ok: false,
      message: `النواتج + الفاقد (${totalOut + lossQty}) يجب أن تساوي كمية المصدر (${input.sourceQty}).`,
    };
  }

  // التحويل عبر الباك اند (convert_stock المنقولة — المرحلة 11).
  const res = await convertStockFn({
    data: {
      warehouseId: input.warehouseId,
      sourceItemId: input.sourceItemId,
      sourceQty: input.sourceQty,
      outputs: validOutputs.map((o) => ({ item_id: o.itemId, qty: o.qty })),
      lossQty,
      notes: input.notes ?? null,
    },
  });
  return { ok: true, data: (res as unknown as { ref: string }).ref };
}

async function smartManufacture(input: {
  warehouseId: string;
  grainItemId: string;
  grainQty: number;
  /** وحدة كمية القمح المرسلة. تُستبعد عند عدم اختيارها فتستخدم وحدة الأساس. */
  grainUomId?: string | null;
  outputs: { itemId: string; qty: number; uomId?: string | null }[];
  notes?: string;
}): Promise<OpResult> {
  if (!input.warehouseId || !input.grainItemId) {
    return { ok: false, message: "اختر المخزن وصنف القمح." };
  }
  if ((input.grainQty ?? 0) <= 0) {
    return { ok: false, message: "كمية القمح يجب أن تكون أكبر من صفر." };
  }
  const validOutputs = (input.outputs ?? []).filter((o) => o.itemId && (o.qty ?? 0) > 0);
  if (validOutputs.length === 0) {
    return { ok: false, message: "أضف ناتجاً واحداً على الأقل (صنف + كمية)." };
  }

  // الوحدات تُرسل صراحةً لكل سطر؛ القاعدة الآن في SQL: تحويل كل كمية إلى وحدة
  // أساس الصنف قبل مقارنة الكتل واحتساب الفاقد. إغفال الوحدة = وحدة الأساس.
  // التصنيع الذكي عبر الباك اند (smart_manufacture المنقولة — المرحلة 11).
  const res = await smartManufactureFn({
    data: {
      warehouseId: input.warehouseId,
      grainItemId: input.grainItemId,
      grainQty: input.grainQty,
      grainUomId: input.grainUomId || null,
      outputs: validOutputs.map((o) => ({
        item_id: o.itemId,
        qty: o.qty,
        uom_id: o.uomId || null,
      })),
      notes: input.notes ?? null,
    },
  });
  return { ok: true, data: (res as unknown as { ref: string }).ref };
}

/* V5 (rebuild-plan-v2 §6): مسار «مستهلكات تعبئة» من المخزون ملغى رسمياً.
   الأكياس/الخيط/الزيت = سندات مصروفات عادية في وحدة المصروفات — لا صرف مخزني. */

/* ------------------------------------------------ milling runs register */

export interface MillingOperationLine {
  id: string;
  item_id: string;
  item_name: string;
  item_sku: string;
  bags: number;
  kg: number;
}

export interface MillingOperationRecord {
  id: string;
  operation_number: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  warehouse_id: string;
  warehouse_name: string;
  milling_document_id: string | null;
  milling_document_number: string | null;
  diesel_product_id: string | null;
  diesel_product_name: string | null;
  diesel_quantity: number;
  diesel_total_cost: number;
  direct_labor_cost: number;
  total_cost: number;
  created_at: string;
  reversed_at: string | null;
  reversal_reason: string | null;
  revision_count: number;
  last_edit_reason: string | null;
  last_edited_at: string | null;
  notes: string | null;
  grains: MillingOperationLine[];
  outputs: MillingOperationLine[];
  grain_kg: number;
  grain_bags: number;
  output_kg: number;
  output_bags: number;
  loss_kg: number;
  /** النواتج ÷ الحبوب × 100 */
  yield_pct: number | null;
}

/**
 * سجل عمليات الطحن: صف تكلفة لكل عملية + سطور دفتر الأمانة بنفس الرقم
 * (MILLING = حبوب مصروفة، ADJUSTMENT بدخول = ناتج مضاف).
 */
export async function fetchMillingOperations(limit = 400): Promise<MillingOperationRecord[]> {
  const { data: rawOps, error } = await db
    .from("milling_operation_costs")
    .select("*, customers(name, phone), warehouses(name, name_ar), products(name, name_ar)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const ops = (rawOps ?? []) as any[];
  if (ops.length === 0) return [];

  const numbers = ops.map((o) => o.operation_number).filter(Boolean);
  const docIds = [...new Set(ops.map((o) => o.milling_document_id).filter(Boolean))];

  const linesByNumber = new Map<string, any[]>();
  for (let i = 0; i < numbers.length; i += 150) {
    const chunk = numbers.slice(i, i + 150);
    const { data: rawLines, error: lErr } = await db
      .from("custody_ledger")
      .select(
        "id, entry_type, item_id, doc_number, bags_in, bags_out, kg_in, kg_out, created_at, products(name, name_ar, sku)",
      )
      .in("doc_number", chunk)
      .in("entry_type", ["MILLING", "ADJUSTMENT"])
      .order("created_at", { ascending: true });
    if (lErr) throw lErr;
    for (const l of rawLines ?? []) {
      const arr = linesByNumber.get(l.doc_number) ?? [];
      arr.push(l);
      linesByNumber.set(l.doc_number, arr);
    }
  }

  const docNumbers = new Map<string, string>();
  if (docIds.length > 0) {
    const { data: docs } = await db
      .from("milling_service_documents")
      .select("id, document_number")
      .in("id", docIds);
    for (const d of docs ?? []) docNumbers.set(d.id, d.document_number);
  }

  const toLine = (l: any, dir: "in" | "out"): MillingOperationLine => ({
    id: l.id,
    item_id: l.item_id,
    item_name: l.products?.name_ar || l.products?.name || "—",
    item_sku: l.products?.sku || "",
    bags: Number(dir === "in" ? l.bags_in : l.bags_out) || 0,
    kg: Number(dir === "in" ? l.kg_in : l.kg_out) || 0,
  });
  const sum = (arr: MillingOperationLine[], k: "kg" | "bags") =>
    Math.round(arr.reduce((a, l) => a + l[k], 0) * 1000) / 1000;

  return ops.map((o) => {
    const lines = linesByNumber.get(o.operation_number) ?? [];
    const grains = lines.filter((l) => l.entry_type === "MILLING").map((l) => toLine(l, "out"));
    const outputs = lines
      .filter((l) => l.entry_type === "ADJUSTMENT" && Number(l.kg_in) + Number(l.bags_in) > 0)
      .map((l) => toLine(l, "in"));
    const grainKg = sum(grains, "kg");
    const outputKg = sum(outputs, "kg");
    const diesel = Number(o.diesel_total_cost ?? 0);
    const labor = Number(o.direct_labor_cost ?? 0);
    return {
      id: o.operation_id ?? o.id,
      operation_number: o.operation_number,
      customer_id: o.customer_id ?? null,
      customer_name: o.customers?.name || "عميل غير محدد",
      customer_phone: o.customers?.phone ?? null,
      warehouse_id: o.warehouse_id,
      warehouse_name: o.warehouses?.name_ar || o.warehouses?.name || "—",
      milling_document_id: o.milling_document_id ?? null,
      milling_document_number: o.milling_document_id
        ? (docNumbers.get(o.milling_document_id) ?? null)
        : null,
      diesel_product_id: o.diesel_product_id ?? null,
      diesel_product_name: o.products?.name_ar || o.products?.name || null,
      diesel_quantity: Number(o.diesel_quantity ?? 0),
      diesel_total_cost: diesel,
      direct_labor_cost: labor,
      total_cost: Math.round((diesel + labor) * 100) / 100,
      created_at: o.created_at,
      reversed_at: o.reversed_at ?? null,
      reversal_reason: o.reversal_reason ?? null,
      revision_count: Number(o.revision_count ?? 1) || 1,
      last_edit_reason: o.last_edit_reason ?? null,
      last_edited_at: o.last_edited_at ?? null,
      notes: o.notes ?? null,
      grains,
      outputs,
      grain_kg: grainKg,
      grain_bags: sum(grains, "bags"),
      output_kg: outputKg,
      output_bags: sum(outputs, "bags"),
      loss_kg: Math.max(0, Math.round((grainKg - outputKg) * 1000) / 1000),
      yield_pct: grainKg > 0 ? (outputKg / grainKg) * 100 : null,
    };
  });
}

export type MillingOperationEditContext = Awaited<
  ReturnType<typeof getMillingOperationEditContextFn>
>;

export async function getMillingOperationEditContext(
  operationNumber: string,
): Promise<MillingOperationEditContext> {
  return getMillingOperationEditContextFn(operationNumber);
}

export async function getMillingOperationRevisions(
  operationNumber: string,
): Promise<InvoiceRevisionRecord[]> {
  const res = await getMillingOperationRevisionsFn(operationNumber);
  return (Array.isArray(res) ? res : []) as InvoiceRevisionRecord[];
}

export async function executeUpdateMillingOperation(
  operationNumber: string,
  input: {
    grains: CustodyIntakeLineInput[];
    outputs: CustodyLine[];
    dieselProductId: string;
    dieselQuantity: number;
    directLaborCost?: number;
    /** false عند تعطيل تكاليف الطحن في الإعدادات: لا يُطلب الديزل في التعديل. */
    requireOperatingCosts?: boolean;
    /** مواد التعبئة ضمن الخدمة؛ undefined يُبقي المواد السابقة كما هي. */
    packaging?: MillingPackagingLinePayload[];
    notes?: string | null;
    editReason: string;
    expectedRevision?: number;
  },
): Promise<OpResult<{ operationNumber: string; revisionNumber: number }>> {
  const grains = (input.grains ?? []).filter(
    (g) => g.itemId && ((g.bags ?? 0) > 0 || (g.kg ?? 0) > 0),
  );
  const outputs = (input.outputs ?? []).filter(
    (o) => o.itemId && ((o.bags ?? 0) > 0 || (o.kg ?? 0) > 0),
  );
  if (grains.length === 0) return { ok: false, message: "سجّل صنف حبوب واحداً على الأقل." };
  if (outputs.length === 0) return { ok: false, message: "أضف ناتجاً واحداً على الأقل." };
  const requireCosts = input.requireOperatingCosts !== false;
  if (requireCosts && (!input.dieselProductId || !(input.dieselQuantity > 0))) {
    return { ok: false, message: "اختر صنف الديزل وحدد الكمية المستهلكة لهذه العملية." };
  }
  if (!input.editReason || input.editReason.trim().length < 3) {
    return { ok: false, message: "سبب التعديل إلزامي (3 أحرف على الأقل)." };
  }
  try {
    const res = await updateMillingOperationFn(operationNumber, {
      grains: grains.map((g) => ({ itemId: g.itemId, bags: g.bags ?? 0, kg: g.kg ?? 0 })),
      outputs: outputs.map((o) => ({ itemId: o.itemId, bags: o.bags ?? 0, kg: o.kg ?? 0 })),
      dieselProductId: requireCosts ? input.dieselProductId : input.dieselProductId || null,
      dieselQuantity: requireCosts ? input.dieselQuantity : 0,
      directLaborCost: requireCosts ? (input.directLaborCost ?? 0) : 0,
      packaging: input.packaging ? cleanPackagingLines(input.packaging) : undefined,
      notes: input.notes ?? null,
      editReason: input.editReason.trim(),
      expectedRevision: input.expectedRevision,
    });
    return {
      ok: true,
      data: { operationNumber: res.operationNumber, revisionNumber: res.revisionNumber },
    };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

export async function reverseMillingOperation(
  operationNumber: string,
  reason: string,
): Promise<OpResult<{ grainsReturnedKg: number; outputsWithdrawnKg: number }>> {
  if (!reason || reason.trim().length < 3) {
    return { ok: false, message: "سبب العكس إلزامي (3 أحرف على الأقل)." };
  }
  try {
    const res = await reverseMillingOperationFn(operationNumber, reason.trim());
    return {
      ok: true,
      data: { grainsReturnedKg: res.grainsReturnedKg, outputsWithdrawnKg: res.outputsWithdrawnKg },
    };
  } catch (error) {
    return { ok: false, message: translateCustodyError((error as Error).message) };
  }
}

/** بنود مواد التعبئة ومقايضة الأكياس لعملية طحن (للعرض في التفاصيل). */
export interface MillingOperationPackagingLine {
  id: string;
  product_id: string;
  product_name: string;
  direction: "ISSUED" | "RECEIVED";
  billing: "BILLED" | "INCLUDED" | "EXCHANGE";
  quantity: number;
  unit_cost: number;
  total_cost: number;
  unit_price: number;
  line_total: number;
  reversed_at: string | null;
}

export async function fetchMillingOperationPackaging(
  operationNumber: string,
  includeReversed = false,
): Promise<MillingOperationPackagingLine[]> {
  if (!operationNumber) return [];
  let q = db
    .from("milling_operation_packaging")
    .select(
      "id, product_id, direction, billing, quantity, unit_cost, total_cost, unit_price, line_total, reversed_at, products(name, name_ar)",
    )
    .eq("operation_number", operationNumber)
    .order("created_at", { ascending: true });
  if (!includeReversed) q = q.is("reversed_at", null);
  const { data, error } = await q;
  // قبل تطبيق الترحيل لا يوجد الجدول: نعرض القسم فارغاً بدلاً من كسر اللوحة.
  if (error) return [];
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id,
    product_id: r.product_id,
    product_name: r.products?.name_ar || r.products?.name || "صنف",
    direction: r.direction,
    billing: r.billing,
    quantity: Number(r.quantity) || 0,
    unit_cost: Number(r.unit_cost) || 0,
    total_cost: Number(r.total_cost) || 0,
    unit_price: Number(r.unit_price) || 0,
    line_total: Number(r.line_total) || 0,
    reversed_at: r.reversed_at ?? null,
  }));
}
