/**
 * Market-Hub ERP — Opening balances: data access layer.
 *
 * الأرصدة الافتتاحية: قيد موازنة محاسبي للأصول والالتزامات وحقوق الملكية.
 * يستخدم وحدة الصنف المعرفة في دليل الأصناف، مع توجيه الحسابات إلى دفتر الأستاذ العام.
 */
import { supabase } from "@/integrations/supabase/client";
import { openingBalanceFn } from "@/functions/stock/opening-balance";
import {
  postOpeningBalanceFn,
  reverseOpeningBalanceFn,
} from "@/functions/stock/opening-balance-post";
import {
  createCustodyOpeningBalanceFn,
  postCustodyOpeningBalanceFn,
  reverseCustodyOpeningBalanceFn,
} from "@/functions/milling/custody-opening";

const db = supabase as any;

export type OpeningSection =
  "STOCK" | "RECEIVABLE" | "PAYABLE" | "CASH" | "BANK" | "ASSET" | "LIABILITY" | "CAPITAL";

export type OpeningStatus = "DRAFT" | "POSTED" | "REVERSED";

export const OPENING_SECTIONS: {
  value: OpeningSection;
  label: string;
  hint: string;
  needsRef: "customer" | "supplier" | "item" | null;
  needsQty: boolean;
  defaultAccountCode: string;
}[] = [
  {
    value: "STOCK",
    label: "مخزون بضاعة وحبوب",
    hint: "كمية × تكلفة، يُرحَّل لمخزون المستودع وطبقات التكلفة (حـ/ 1311 أو 1313)",
    needsRef: "item",
    needsQty: true,
    defaultAccountCode: "1311",
  },
  {
    value: "RECEIVABLE",
    label: "ذمم عملاء (مدين)",
    hint: "أرصدة افتتاحية مستحقة على العملاء في كشف حساب العميل (حـ/ 1211)",
    needsRef: "customer",
    needsQty: false,
    defaultAccountCode: "1211",
  },
  {
    value: "CASH",
    label: "نقدية بالصندوق",
    hint: "رصيد النقدية الفعلي في صندوق المتجر والدرج (حـ/ 1101)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "1101",
  },
  {
    value: "BANK",
    label: "أرصدة بنكية ومحافظ",
    hint: "أرصدة الحسابات البنكية والمحافظ الإلكترونية (حـ/ 1111 أو 1131)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "1111",
  },
  {
    value: "ASSET",
    label: "أصول ثابتة",
    hint: "قيمة الآلات، المعدات، وسائل النقل، والأثاث المكتبي (حـ/ 1411 أو 1421)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "1411",
  },
  {
    value: "PAYABLE",
    label: "ذمم موردين (دائن)",
    hint: "أرصدة افتتاحية مستحقة للموردين كالتزام على المنشأة (حـ/ 2111)",
    needsRef: "supplier",
    needsQty: false,
    defaultAccountCode: "2111",
  },
  {
    value: "LIABILITY",
    label: "التزامات أخرى",
    hint: "ديون وقروض أو مستحقات أخرى على المنشأة (حـ/ 2211 أو 2221)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "2111",
  },
  {
    value: "CAPITAL",
    label: "رأس المال (موازنة)",
    hint: "الرقم المحاسبي الذي يتوازن عليه القيد الافتتاحي (حـ/ 3111)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "3111",
  },
];

export interface OpeningLine {
  id: string;
  section: OpeningSection;
  side: "DEBIT" | "CREDIT";
  description: string;
  product_id: string | null;
  warehouse_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  ref_type?: string | null;
  ref_id?: string | null;
  quantity: number | null;
  unit_cost: number | null;
  amount: number;
  ledger_account_code?: string | null;
}

export interface OpeningDocument {
  id: string;
  document_number: string;
  effective_date: string;
  status: OpeningStatus;
  fiscal_year: number;
  notes: string | null;
  created_at: string;
}

export interface OpeningSummary extends OpeningDocument {
  total_debits: number;
  total_credits: number;
  is_balanced: boolean;
  capital_required_now: number;
  stock_amount: number;
  receivable_amount: number;
  payable_amount: number;
  cash_amount: number;
  bank_amount: number;
  asset_amount: number;
  liability_amount: number;
  capital_amount: number;
}

export interface OpeningLineDraft {
  section: OpeningSection;
  side?: "DEBIT" | "CREDIT" | null;
  description: string;
  amount: number;
  product_id?: string | null;
  warehouse_id?: string | null;
  customer_id?: string | null;
  supplier_id?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  ref_type?: string | null;
  ref_id?: string | null;
  quantity?: number | null;
  unit_cost?: number | null;
  ledger_account_code?: string | null;
  update_cost_price?: boolean;
}

/** لقطة أول المدة العينية لأمانات عميل المطحنة؛ لا تنشئ مبلغاً أو مخزون شركة. */
export type CustodyOpeningStage = "RAW_PENDING" | "IN_PROCESS" | "OUTPUT_READY" | "COMPOSITE";

export interface CustodyOpeningLineDraft {
  customerId: string;
  warehouseId: string;
  itemId?: string | null;
  stage?: CustodyOpeningStage;
  bags?: number;
  kg?: number;
  legacyReference?: string | null;
  notes?: string | null;

  // الحقول المركبة لدورة حياة الصنف والجانب المالي
  grainItemId?: string | null;
  outputItemId?: string | null;
  bagCapacityKg?: number;
  receivedBags?: number;
  receivedKg?: number;
  milledBags?: number;
  milledKg?: number;
  deliveredBags?: number;
  deliveredKg?: number;
  remainingRawBags?: number;
  remainingRawKg?: number;
  remainingOutputBags?: number;
  remainingOutputKg?: number;
  millingFeePerBag?: number;
  totalMillingFee?: number;
  paidAmount?: number;
  remainingAmount?: number;
}

export interface CustodyOpeningDocument {
  id: string;
  document_number: string;
  effective_date: string;
  status: "DRAFT" | "POSTED" | "REVERSED";
  notes: string | null;
  created_at: string;
}

/** سطر أمانة افتتاحية كما هو مخزَّن (أسماء الأطراف تُحل في الواجهة). */
export interface CustodyOpeningLine {
  id: string;
  customer_id: string;
  warehouse_id: string;
  item_id: string;
  stage: CustodyOpeningStage;
  bags: number;
  kg: number;
  legacy_reference: string | null;
  notes: string | null;
  grain_item_id?: string | null;
  output_item_id?: string | null;
  bag_capacity_kg?: number | null;
  received_bags?: number | null;
  received_kg?: number | null;
  milled_bags?: number | null;
  milled_kg?: number | null;
  delivered_bags?: number | null;
  delivered_kg?: number | null;
  remaining_raw_bags?: number | null;
  remaining_raw_kg?: number | null;
  remaining_output_bags?: number | null;
  remaining_output_kg?: number | null;
  milling_fee_per_bag?: number | null;
  total_milling_fee?: number | null;
  paid_amount?: number | null;
  remaining_amount?: number | null;
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data as T;
}

/* ---------------------------------------------------------------- reads */

export async function fetchOpeningDocuments(): Promise<OpeningSummary[]> {
  return unwrap(
    await db
      .from("opening_balance_summary")
      .select("*")
      .order("effective_date", { ascending: false })
      .limit(100),
    "تعذّر تحميل الأرصدة الافتتاحية",
  );
}

export async function fetchOpeningLines(documentId: string): Promise<OpeningLine[]> {
  return unwrap(
    await db.from("opening_balance_lines").select("*").eq("document_id", documentId),
    "تعذّر تحميل بنود الرصيد الافتتاحي",
  );
}

export interface StockableItem {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  name_ar: string | null;
  cost_price?: number | null;
  sale_price?: number | null;
  item_class?: string | null;
  item_nature?: string | null;
  unit?: { name: string; name_ar: string | null; short_name: string | null } | null;
}

export async function fetchStockableItems(): Promise<StockableItem[]> {
  const rows = unwrap(
    await db
      .from("products")
      .select(
        "id, sku, barcode, name, name_ar, cost_price, sale_price, item_class, item_nature, unit:units!products_unit_id_fkey(name, name_ar, short_name)",
      )
      .eq("inventory_policy", "TRACKED")
      .eq("is_custody_item", false)
      .eq("is_active", true)
      .order("name_ar"),
    "تعذّر تحميل أصناف المخزون",
  );
  return rows as any[];
}

export interface CustomerParty {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  is_system?: boolean | null;
}

export async function fetchCustomers(): Promise<CustomerParty[]> {
  return unwrap(
    await db
      .from("customers")
      .select("id, name, phone, balance, is_system")
      .eq("is_active", true)
      .order("name"),
    "تعذّر تحميل العملاء",
  ) as CustomerParty[];
}

export interface SupplierParty {
  id: string;
  name: string;
  phone?: string | null;
  balance?: number | null;
  is_system?: boolean | null;
}

export async function fetchSuppliers(): Promise<SupplierParty[]> {
  return unwrap(
    await db
      .from("suppliers")
      .select("id, name, phone, balance, is_system")
      .eq("is_active", true)
      .order("name"),
    "تعذّر تحميل الموردين",
  ) as SupplierParty[];
}

export interface CashboxItem {
  id: string;
  name_ar: string;
  name_en?: string | null;
  code: string;
  is_default: boolean;
  is_active: boolean;
}

export async function fetchCashboxes(): Promise<CashboxItem[]> {
  return unwrap(
    await db
      .from("cashboxes")
      .select("id, name_ar, name_en, code, is_default, is_active")
      .eq("is_active", true)
      .order("is_default", { ascending: false }),
    "تعذّر تحميل الصناديق",
  ) as CashboxItem[];
}

export interface BankAccountItem {
  id: string;
  name_ar: string;
  kind: string;
  bank_name: string;
  account_number?: string | null;
  is_default: boolean;
  is_active: boolean;
}

export async function fetchBankAccounts(): Promise<BankAccountItem[]> {
  return unwrap(
    await db
      .from("company_bank_accounts")
      .select("id, name_ar, kind, bank_name, account_number, is_default, is_active")
      .eq("is_active", true)
      .order("is_default", { ascending: false }),
    "تعذّر تحميل الحسابات البنكية والمحافظ",
  ) as BankAccountItem[];
}

export async function fetchWarehouses(): Promise<
  { id: string; name_ar: string | null; name: string }[]
> {
  return unwrap(
    await db.from("warehouses").select("id, name, name_ar").eq("is_active", true).order("name_ar"),
    "تعذّر تحميل المستودعات",
  ) as { id: string; name_ar: string | null; name: string }[];
}

export async function fetchAccounts(): Promise<
  { id: string; code: string; name_ar: string; account_type: string }[]
> {
  return unwrap(
    await db
      .from("accounts")
      .select("id, code, name_ar, account_type")
      .eq("is_active", true)
      .eq("is_postable", true)
      .order("code"),
    "تعذّر تحميل الحسابات القابلة للترحيل",
  ) as { id: string; code: string; name_ar: string; account_type: string }[];
}

export async function fetchCustodyOpeningDocuments(): Promise<CustodyOpeningDocument[]> {
  return unwrap(
    await db
      .from("milling_custody_opening_documents")
      .select("id, document_number, effective_date, status, notes, created_at")
      .order("effective_date", { ascending: false })
      .limit(100),
    "تعذّر تحميل أرصدة أمانات المطحنة الافتتاحية",
  ) as CustodyOpeningDocument[];
}

export async function fetchCustodyOpeningLines(documentId: string): Promise<CustodyOpeningLine[]> {
  const rows = unwrap(
    await db
      .from("milling_custody_opening_lines")
      .select("*")
      .eq("document_id", documentId)
      .order("id"),
    "تعذّر تحميل بنود أمانات المطحنة الافتتاحية",
  ) as CustodyOpeningLine[];
  return rows.map((row) => ({
    ...row,
    bags: Number(row.bags) || 0,
    kg: Number(row.kg) || 0,
    received_bags: Number(row.received_bags) || 0,
    received_kg: Number(row.received_kg) || 0,
    milled_bags: Number(row.milled_bags) || 0,
    milled_kg: Number(row.milled_kg) || 0,
    delivered_bags: Number(row.delivered_bags) || 0,
    delivered_kg: Number(row.delivered_kg) || 0,
    remaining_raw_bags: Number(row.remaining_raw_bags) || 0,
    remaining_raw_kg: Number(row.remaining_raw_kg) || 0,
    remaining_output_bags: Number(row.remaining_output_bags) || 0,
    remaining_output_kg: Number(row.remaining_output_kg) || 0,
    milling_fee_per_bag: Number(row.milling_fee_per_bag) || 0,
    total_milling_fee: Number(row.total_milling_fee) || 0,
    paid_amount: Number(row.paid_amount) || 0,
    remaining_amount: Number(row.remaining_amount) || 0,
  }));
}

/* --------------------------------------------------------------- writes */

export async function createOpeningDocument(input: {
  effectiveDate: string;
  lines: OpeningLineDraft[];
  notes?: string | null;
}): Promise<string> {
  const res = await openingBalanceFn({
    data: {
      op: "create",
      effectiveDate: input.effectiveDate,
      lines: input.lines as unknown as Array<Record<string, unknown>>,
      notes: input.notes ?? null,
    },
  });
  return res.documentId;
}

export async function updateOpeningDocument(input: {
  documentId: string;
  effectiveDate: string;
  lines: OpeningLineDraft[];
  notes?: string | null;
}): Promise<string> {
  const res = await openingBalanceFn({
    data: {
      op: "update",
      documentId: input.documentId,
      effectiveDate: input.effectiveDate,
      lines: input.lines as unknown as Array<Record<string, unknown>>,
      notes: input.notes ?? null,
    },
  });
  return res.documentId;
}

export async function postOpeningDocument(documentId: string): Promise<void> {
  // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (post_opening_balance سابقًا).
  await postOpeningBalanceFn({ data: { documentId } });
}

export async function reverseOpeningDocument(documentId: string, reason: string): Promise<void> {
  // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (reverse_opening_balance سابقًا).
  await reverseOpeningBalanceFn({ data: { documentId, reason } });
}

export async function createCustodyOpeningDocument(input: {
  effectiveDate: string;
  notes?: string | null;
  lines: CustodyOpeningLineDraft[];
}): Promise<{ documentId: string; documentNumber: string }> {
  return createCustodyOpeningBalanceFn({ data: input });
}

export async function postCustodyOpeningDocument(documentId: string): Promise<void> {
  await postCustodyOpeningBalanceFn({ data: { documentId } });
}

export async function reverseCustodyOpeningDocument(
  documentId: string,
  reason: string,
): Promise<void> {
  await reverseCustodyOpeningBalanceFn({ data: { documentId, reason } });
}

/* -------------------------------------------------------------- helpers */

export const yer = (v: number | null | undefined) =>
  `${(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ر.ي`;

/** رمز العملة فقط — للاستخدام بعد رقم مكتوب يدويًا في الواجهة. */
export const YER_SYMBOL = "ر.ي";
