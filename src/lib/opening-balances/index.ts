/**
 * Market-Hub ERP — Opening balances: data access layer.
 *
 * الأرصدة الافتتاحية: قيد موازنة محاسبي للأصول والالتزامات وحقوق الملكية،
 * مع توجيه الحسابات إلى دفتر الأستاذ العام.
 */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { formatAmountNumber } from "@/lib/format-preferences";
import { money } from "@/lib/format";
import { openingBalanceFn } from "@/functions/stock/opening-balance";
import {
  adjustPostedOpeningBalanceFn,
  postOpeningBalanceFn,
  reverseOpeningBalanceFn,
} from "@/functions/stock/opening-balance-post";

const db = supabase as any;

export type OpeningSection =
  | "STOCK"
  | "RECEIVABLE"
  | "PAYABLE"
  | "CURRENT_ASSET"
  | "CASH"
  | "BANK"
  | "ASSET"
  | "LIABILITY"
  | "CAPITAL";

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
    label: "بضاعة المخزون (مدين)",
    hint: "أرصدة بضاعة المخزون الافتتاحية بالمستودعات مقيمة بسعر التكلفة (حـ/ 1311 أو 1313)",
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
    value: "CURRENT_ASSET",
    label: "أصول متداولة (مدين)",
    hint: "نقدية وبنوك ومحافظ ومصروفات مقدمة وإيرادات مستحقة وضريبة مشتريات (حـ/ 1101، 1111، 1231، 1316، 1511)",
    needsRef: null,
    needsQty: false,
    defaultAccountCode: "1101",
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
  currency_code?: string | null;
  exchange_rate?: number | null;
  original_amount?: number | null;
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
  posted_at?: string | null;
  /** مستند عكس (OBR-…) يشير إلى المستند الذي عكسه. */
  reverses_document_id?: string | null;
  /** 1 = لم يُعدَّل بعد الترحيل؛ كل تعديل مرحّل بقيد تسوية يزيده واحداً. */
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
}

/** مستند عكس لقيد افتتاحي آخر (لا يُعدَّل ولا يُعكس ولا يُحتسب في المؤشرات). */
export function isOpeningReversalDoc(
  doc: Pick<OpeningSummary, "document_number" | "reverses_document_id">,
): boolean {
  return Boolean(doc.reverses_document_id) || doc.document_number.startsWith("OBR-");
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
  currency_code?: string | null;
  exchange_rate?: number | null;
  original_amount?: number | null;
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

export async function fetchOpeningDocumentById(documentId: string): Promise<OpeningSummary | null> {
  const { data, error } = await db
    .from("opening_balance_summary")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw new Error(`تعذّر تحميل بيانات القيد الافتتاحي: ${error.message}`);
  return (data as OpeningSummary | null) ?? null;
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
  unit_id?: string | null;
  item_class?: string | null;
  item_nature?: string | null;
  inventory_policy?: string | null;
  unit?: { name: string; name_ar: string | null; short_name: string | null } | null;
}

export async function fetchStockableItems(): Promise<StockableItem[]> {
  const rows = unwrap(
    await db
      .from("products")
      .select(
        "id, sku, barcode, name, name_ar, cost_price, sale_price, unit_id, item_class, item_nature, inventory_policy, unit:units!products_unit_id_fkey(name, name_ar, short_name)",
      )
      .eq("inventory_policy", "TRACKED")
      .eq("is_custody_item", false)
      .eq("is_active", true)
      .order("name_ar"),
    "تعذّر تحميل أصناف المخزون",
  );
  return rows as StockableItem[];
}

export interface StockWarehouseOption {
  id: string;
  name: string;
  name_ar?: string | null;
  code?: string | null;
  is_default?: boolean;
}

export async function fetchStockWarehouses(): Promise<StockWarehouseOption[]> {
  const rows = unwrap(
    await db
      .from("warehouses")
      .select("id, name, name_ar, code, is_default")
      .eq("is_active", true)
      .order("name_ar"),
    "تعذّر تحميل المستودعات",
  );
  return rows as StockWarehouseOption[];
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
  account_id?: string | null;
  warehouse_id?: string | null;
  is_default: boolean;
  is_active: boolean;
}

export async function fetchCashboxes(): Promise<CashboxItem[]> {
  // E4: قراءة الأوعية من الخادم (نفس عقد treasury/vessels) لا من Supabase مباشرةً.
  const res = await nestApi.treasuryVessels.listCashboxes({ includeInactive: false });
  const rows = (res.cashboxes ?? []) as unknown as CashboxItem[];
  return rows
    .filter((c) => c.is_active)
    .sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

export interface BankAccountItem {
  id: string;
  name_ar: string;
  kind: string;
  bank_name: string;
  account_number?: string | null;
  account_id?: string | null;
  is_default: boolean;
  is_active: boolean;
  /** E7: عملة الحساب البنكي/المحفظة الثابتة — رصيده الافتتاحي بها فقط. */
  currency_code?: string | null;
  currency?: string | null;
}

export async function fetchBankAccounts(): Promise<BankAccountItem[]> {
  // E4: قراءة الأوعية من الخادم (نفس عقد treasury/vessels) لا من Supabase مباشرةً.
  const res = await nestApi.treasuryVessels.listBankAccounts({ includeInactive: false });
  const rows = (res.accounts ?? []) as unknown as BankAccountItem[];
  return rows
    .filter((a) => a.is_active)
    .sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

async function fetchWarehouses(): Promise<{ id: string; name_ar: string | null; name: string }[]> {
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

/**
 * تعديل مستند مرحّل: يستبدل البنود ويُرحّل الفرق فقط بقيد تسوية
 * (`opening_balance_adjustment`) مع سجل مراجعة قبل/بعد.
 */
export async function adjustPostedOpeningDocument(input: {
  documentId: string;
  lines: OpeningLineDraft[];
  notes?: string | null;
  reason: string;
}): Promise<{ documentId: string; revision: number }> {
  const res = await adjustPostedOpeningBalanceFn({
    data: {
      documentId: input.documentId,
      lines: input.lines as unknown as Array<Record<string, unknown>>,
      notes: input.notes ?? null,
      reason: input.reason,
    },
  });
  return { documentId: res.documentId, revision: res.revision };
}

export async function postOpeningDocument(documentId: string): Promise<void> {
  // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (post_opening_balance سابقًا).
  await postOpeningBalanceFn({ data: { documentId } });
}

export async function reverseOpeningDocument(documentId: string, reason: string): Promise<void> {
  // المرحلة 13.2: نفس الذرّية عبر server function بدل RPC (reverse_opening_balance سابقًا).
  await reverseOpeningBalanceFn({ data: { documentId, reason } });
}

/* -------------------------------------------------------------- helpers */

export const yer = (v: number | null | undefined) => money(v ?? 0);

/** رمز العملة فقط — للاستخدام بعد رقم مكتوب يدويًا في الواجهة. */
const YER_SYMBOL = "ر.ي";
