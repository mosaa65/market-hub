import { round2 } from "../engine";
/**
 * Statement Adapter — الخزينة / الصندوق (cash)
 *
 * يُبنى من الحركات النقدية الموجودة فعليًا في المشروع — بلا أي جدول جديد:
 *   customer_payments                 → وارد (debit)
 *   purchase_invoices.paid            → صادر (credit)
 *   expenses.amount                   → صادر (credit)
 *
 * شرط الدقة: تُحتسب فقط الدفعات غير النقدية؟ لا — القاعدة المحاسبية هنا:
 * كل حركة مرّت على الصندوق فعلًا. لذلك:
 *   - customer_payments: كل السدادات المُحصَّلة (نقدًا/بنكًا/شبكة) تُعدّ واردات صندوق.
 *   - purchase_invoices.paid: كل سداد لمورد يُعدّ صادرًا من الصندوق.
 *   - expenses: كل مصروف يُعدّ صادرًا من الصندوق.
 *
 * قراءة فقط — صفر تغيير في قاعدة البيانات.
 */

import { supabase } from "@/integrations/supabase/client";
import type { LedgerEntry, StatementEntity } from "../types";

export const CASH_ENTITY_ID = "treasury";
const CASH_ACCOUNT_PREFIX = "treasury:";

export type TreasuryStatementTarget =
  | { kind: "all"; id: typeof CASH_ENTITY_ID }
  | { kind: "unassigned"; id: `${typeof CASH_ENTITY_ID}:unassigned` }
  | { kind: "cashbox"; id: string }
  | { kind: "account"; id: string }
  | { kind: "group"; id: "bank" | "wallet" };

export function treasuryEntityId(kind: "cashbox" | "account", id: string): string {
  return `${CASH_ACCOUNT_PREFIX}${kind}:${id}`;
}

function parseTreasuryEntityId(entityId: string): TreasuryStatementTarget {
  if (entityId === CASH_ENTITY_ID) return { kind: "all", id: CASH_ENTITY_ID };
  if (entityId === `${CASH_ENTITY_ID}:unassigned`) {
    return { kind: "unassigned", id: `${CASH_ENTITY_ID}:unassigned` };
  }
  const match = /^treasury:(cashbox|account|group):([^:]+)$/.exec(entityId);
  if (!match) return { kind: "all", id: CASH_ENTITY_ID };
  if (match[1] === "group" && (match[2] === "bank" || match[2] === "wallet")) {
    return { kind: "group", id: match[2] };
  }
  if (match[1] === "group") return { kind: "all", id: CASH_ENTITY_ID };
  return { kind: match[1] as "cashbox" | "account", id: match[2] };
}

function movementSettlementId(row: {
  cashbox_id?: string | null;
  bank_account_id?: string | null;
}): string | null {
  if (row.cashbox_id) return treasuryEntityId("cashbox", row.cashbox_id);
  if (row.bank_account_id) return treasuryEntityId("account", row.bank_account_id);
  return null;
}

interface CustomerPaymentRow {
  id: string;
  customer_id: string;
  invoice_id?: string | null;
  amount: number | null;
  payment_method: string | null;
  payment_date: string;
  note: string | null;
  created_at: string;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  payment_method_id?: string | null;
  transaction_type?: "receipt" | "advance" | "refund" | null;
  receipt_number?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  customers: { name: string } | null;
  customer_payment_splits?: CustomerPaymentSplitRow[] | null;
}

interface CustomerPaymentSplitRow {
  method: string | null;
  amount: number | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  payment_method_id: string | null;
  reference_no?: string | null;
  reference?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
}

interface PurchasePaidRow {
  id: string;
  invoice_number: string;
  supplier_id: string | null;
  total: number | null;
  paid: number | null;
  payment_method: string | null;
  created_at: string;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  payment_method_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  suppliers?: { name: string } | null;
  customers?: { name: string } | null;
}

interface SupplierPaymentRow {
  id: string;
  voucher_number?: string | null;
  supplier_id: string | null;
  amount: number | null;
  payment_method: string | null;
  payment_date: string;
  notes: string | null;
  created_at?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  suppliers?: { name: string } | null;
}

interface ExpenseRow {
  id: string;
  amount: number | null;
  payment_method: string | null;
  expense_date: string;
  note: string | null;
  created_at: string;
  expense_categories: { name: string; name_ar: string | null } | null;
}

/**
 * A payment recorded by the new expense module.
 *
 * This is the row that actually moved money. `public.expenses.amount` only ever
 * knew what was SPENT, never what was PAID — a distinction that did not exist
 * while every expense was assumed to be settled on the spot.
 */
interface ExpensePaymentRow {
  id: string;
  entry_id: string;
  amount: number | null;
  payment_method: string | null;
  payment_date: string;
  account_label: string | null;
  note: string | null;
  created_at: string;
  reversal_of: string | null;
  reversed_by: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  payment_method_id?: string | null;
  expense_entries: {
    reference: string;
    status: string;
    expense_date: string;
  } | null;
}

/** تحويل سداد عميل إلى وارد صندوق */
function customerPaymentToCashEntry(
  row: CustomerPaymentRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry {
  const who = row.customers?.name ?? (lang === "ar" ? "عميل" : "Customer");
  const settlementId = movementSettlementId(row);
  const isRefund = row.transaction_type === "refund";
  return {
    id: `cp:${row.id}`,
    // نستخدم created_at لأنه يحمل الوقت الفعلي، و payment_date تاريخ فقط
    occurredAt: row.created_at || `${row.payment_date}T00:00:00Z`,
    kind: "payment",
    debit: isRefund ? 0 : Number(row.amount ?? 0),
    credit: isRefund ? Number(row.amount ?? 0) : 0,
    reference: row.receipt_number?.trim() || null,
    description:
      row.note ||
      (isRefund
        ? lang === "ar"
          ? `استرداد إلى ${who}`
          : `Refund to ${who}`
        : lang === "ar"
          ? `تحصيل من ${who}`
          : `Collection from ${who}`),
    referenceId: row.id,
    referenceType: "customer_payment",
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: {
      entitySource: "customer_payments",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

/** تحويل سداد مورد إلى صادر صندوق */
function supplierPaymentToCashEntry(
  row: PurchasePaidRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  const paid = Number(row.paid ?? 0);
  if (paid <= 0) return null;
  const who = row.suppliers?.name ?? (lang === "ar" ? "مورد" : "Supplier");
  const settlementId = movementSettlementId(row);
  return {
    id: `pinv-cash:${row.id}`,
    occurredAt: row.created_at,
    kind: "payment",
    debit: 0,
    credit: paid,
    reference: row.invoice_number,
    description: lang === "ar" ? `سداد للمورد ${who}` : `Payment to ${who}`,
    referenceId: row.id,
    referenceType: "purchase_invoice",
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: {
      entitySource: "purchase_invoices.paid",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      bundledWithInvoice: true,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

/** تحويل تحصيل فاتورة بيع إلى وارد الوعاء المالي */
function customerInvoicePaymentToCashEntry(
  row: PurchasePaidRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  const paid = Number(row.paid ?? 0);
  if (paid <= 0) return null;
  const who = row.customers?.name ?? (lang === "ar" ? "عميل نقدي" : "Cash sale");
  const settlementId = movementSettlementId(row);
  return {
    id: `sinv-cash:${row.id}`,
    occurredAt: row.created_at,
    kind: "payment",
    debit: paid,
    credit: 0,
    reference: row.invoice_number,
    description: lang === "ar" ? `تحصيل فاتورة بيع ${who}` : `Sales invoice collection — ${who}`,
    referenceId: row.id,
    referenceType: "sales_invoice",
    meta: {
      entitySource: "sales_invoices.paid",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      bundledWithInvoice: true,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

function supplierVoucherToCashEntry(
  row: SupplierPaymentRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  const amt = Number(row.amount ?? 0);
  if (amt <= 0) return null;
  const who = row.suppliers?.name ?? (lang === "ar" ? "مورد" : "Supplier");
  const ref = row.voucher_number?.trim() || null;
  const settlementId = movementSettlementId(row);
  return {
    id: `sp-cash:${row.id}`,
    occurredAt: row.created_at || `${row.payment_date}T00:00:00Z`,
    kind: "payment",
    debit: 0,
    credit: amt,
    reference: ref,
    description:
      row.notes ||
      (lang === "ar" ? `سند صرف للمورد ${who} (${ref})` : `Payment voucher to ${who} (${ref})`),
    referenceId: row.id,
    referenceType: "supplier_payment",
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: {
      entitySource: "supplier_payments",
      paymentMethod: row.payment_method,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      voucherNumber: row.voucher_number,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

/** تحويل مصروف إلى صادر صندوق */
export interface TreasuryVoucherRow {
  id: string;
  voucher_number: string;
  voucher_type: "RECEIPT" | "PAYMENT";
  voucher_date: string;
  amount: number | null;
  payment_method: string | null;
  payment_reference?: string | null;
  party_name: string;
  description: string;
  status: string;
  created_at?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
}

function treasuryVoucherToCashEntry(
  row: TreasuryVoucherRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  if (row.status !== "POSTED") return null;
  const amt = Number(row.amount ?? 0);
  if (amt <= 0) return null;
  const isReceipt = row.voucher_type === "RECEIPT";
  const settlementId = movementSettlementId(row);
  const who = row.party_name || (lang === "ar" ? "طرف عام" : "General Party");
  const defaultDesc = isReceipt
    ? lang === "ar"
      ? `سند قبض عام ${row.voucher_number} — ${who}`
      : `Receipt voucher ${row.voucher_number} — ${who}`
    : lang === "ar"
      ? `سند صرف عام ${row.voucher_number} — ${who}`
      : `Payment voucher ${row.voucher_number} — ${who}`;

  return {
    id: `tv-cash:${row.id}`,
    occurredAt: row.created_at || `${row.voucher_date}T00:00:00Z`,
    kind: isReceipt ? "payment" : "expense",
    debit: isReceipt ? amt : 0,
    credit: isReceipt ? 0 : amt,
    reference: row.voucher_number,
    description: row.description || defaultDesc,
    referenceId: row.id,
    referenceType: "treasury_voucher",
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: {
      entitySource: "treasury_vouchers",
      paymentMethod: row.payment_method,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      voucherNumber: row.voucher_number,
      voucherType: row.voucher_type,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

export interface TreasuryTransferRow {
  id: string;
  transfer_number: string;
  transfer_date: string;
  amount: number | null;
  from_cashbox_id: string | null;
  from_bank_account_id: string | null;
  to_cashbox_id: string | null;
  to_bank_account_id: string | null;
  reference: string | null;
  notes: string | null;
  status: string;
  created_at: string;
}

/**
 * التحويل المالي حركتان: صادر من الوعاء المصدر ووارد إلى الوعاء الوجهة،
 * بنفس رقم السند (TRF) — فيظهر في كشف كل وعاء بأثره الصحيح.
 */
function treasuryTransferToCashEntries(
  row: TreasuryTransferRow,
  lang: "ar" | "en" = "ar",
  names: { from: string; to: string },
): LedgerEntry[] {
  const amount = Number(row.amount ?? 0);
  if (!(amount > 0)) return [];
  const occurredAt = row.created_at || `${row.transfer_date}T00:00:00Z`;
  const side = (direction: "out" | "in"): LedgerEntry => {
    const cashboxId = direction === "out" ? row.from_cashbox_id : row.to_cashbox_id;
    const bankAccountId = direction === "out" ? row.from_bank_account_id : row.to_bank_account_id;
    const settlementId = movementSettlementId({
      cashbox_id: cashboxId,
      bank_account_id: bankAccountId,
    });
    const counterparty = direction === "out" ? names.to : names.from;
    return {
      id: `trf:${row.id}:${direction}`,
      occurredAt,
      kind: "transfer",
      debit: direction === "in" ? amount : 0,
      credit: direction === "out" ? amount : 0,
      reference: row.transfer_number,
      description:
        row.notes?.trim() ||
        (lang === "ar"
          ? direction === "out"
            ? `تحويل إلى ${names.to}`
            : `تحويل من ${names.from}`
          : direction === "out"
            ? `Transfer to ${names.to}`
            : `Transfer from ${names.from}`),
      referenceId: row.id,
      referenceType: "treasury_transfer",
      meta: {
        entitySource: "treasury_transfers",
        documentDate: row.transfer_date,
        cashboxId,
        bankAccountId,
        settlementId,
        counterparty,
        entityId: settlementId ?? CASH_ENTITY_ID,
      },
    };
  };
  return [side("out"), side("in")];
}

function expenseToCashEntry(row: ExpenseRow, lang: "ar" | "en" = "ar"): LedgerEntry {
  const cat =
    (lang === "ar" ? row.expense_categories?.name_ar : null) ??
    row.expense_categories?.name ??
    (lang === "ar" ? "مصروف عام" : "General expense");
  const raw = row as unknown as {
    cashbox_id?: string | null;
    bank_account_id?: string | null;
    payment_method_id?: string | null;
  };
  const settlementId = movementSettlementId(raw);
  return {
    id: `exp:${row.id}`,
    occurredAt: `${row.expense_date}T00:00:00Z`,
    kind: "expense",
    debit: 0,
    credit: Number(row.amount ?? 0),
    reference: null,
    description: row.note || cat,
    referenceId: row.id,
    referenceType: "expense",
    meta: {
      entitySource: "expenses",
      paymentMethod: row.payment_method,
      paymentMethodId: raw.payment_method_id ?? null,
      cashboxId: raw.cashbox_id ?? null,
      bankAccountId: raw.bank_account_id ?? null,
      category: cat,
      settlementId,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

/**
 * Converts a recorded expense payment into a cash movement.
 *
 * Two rules are enforced here, and both are the reason this function exists
 * rather than reusing `expenseToCashEntry`:
 *
 *  1. **A reversal nets to zero.** A reversed payment and its reversal row both
 *     stay in the table as evidence, but neither moves money any more, so both
 *     are dropped from the cash register. Including either one alone would show
 *     cash leaving twice or not at all.
 *
 *  2. **Only settled money leaves the drawer.** An accrued expense with no
 *     payment produces no entry at all — which is exactly what the old adapter
 *     got wrong when it treated every expense amount as a cash outflow.
 */
function expensePaymentToCashEntry(
  row: ExpensePaymentRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  if (row.reversed_by || row.reversal_of) return null;

  const amount = Number(row.amount ?? 0);
  if (amount <= 0) return null;

  const reference = row.expense_entries?.reference ?? null;
  const label = lang === "ar" ? "سداد مصروف" : "Expense payment";
  const settlementId = movementSettlementId(row);

  return {
    id: `exppay:${row.id}`,
    // `created_at` carries the real time of the transaction; `payment_date` is
    // a date only and would sort every payment of a day at midnight.
    occurredAt: row.created_at,
    kind: "expense",
    debit: 0,
    credit: amount,
    reference,
    description: row.note || (reference ? `${label} ${reference}` : label),
    referenceId: row.id,
    referenceType: "expense_payment",
    meta: {
      entitySource: "expense_payments",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      account: row.account_label,
      expenseEntryId: row.entry_id,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

export interface CashStatementData {
  entity: StatementEntity;
  entries: LedgerEntry[];
  cachedBalance: null;
  target: TreasuryStatementTarget;
  breakdown: {
    collections: number;
    supplierPayments: number;
    expenses: number;
  };
}

/**
 * كشف الخزينة. الترتيب محسوب في الـ Engine، لذلك نُعيد الحركات خامًا.
 * ملاحظة: تُدرج فقط حركات لها تاريخ صالح.
 */
export async function loadCashStatement(
  lang: "ar" | "en" = "ar",
  entityId: string = CASH_ENTITY_ID,
): Promise<CashStatementData> {
  const target = parseTreasuryEntityId(entityId);
  const [
    cashboxesRes,
    accountsRes,
    bankAccountsRes,
    paymentsRes,
    customerSplitsRes,
    salesRes,
    salesSplitsRes,
    purchasesRes,
    purchaseSplitsRes,
    expensesRes,
    expensePaymentsRes,
    supplierPaymentsRes,
    treasuryVouchersRes,
    treasuryTransfersRes,
  ] = await Promise.all([
    (supabase as any)
      .from("cashboxes")
      .select("id,name_ar,code,is_active,is_default")
      .eq("is_active", true),
    (supabase as any).from("accounts").select("id,code,name_ar").eq("is_active", true),
    (supabase as any)
      .from("company_bank_accounts")
      .select("id,name_ar,name_en,kind,account_id,is_active,is_default")
      .eq("is_active", true),
    (supabase as any)
      .from("customer_payments")
      .select(
        "id, customer_id, invoice_id, amount, payment_method, payment_date, note, created_at, cashbox_id, bank_account_id, payment_method_id, transaction_type, receipt_number, currency_code, exchange_rate, original_amount, customers(name)",
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("customer_payment_splits")
      .select(
        "id,payment_id,invoice_id,method,amount,cashbox_id,bank_account_id,payment_method_id,reference_no,occurred_at,created_by,currency_code,exchange_rate,original_amount",
      )
      .not("payment_id", "is", null)
      .order("occurred_at", { ascending: true }),
    (supabase as any)
      .from("sales_invoices")
      .select(
        "id, invoice_number, customer_id, total, paid, payment_method, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, original_amount, customers(name)",
      )
      .gt("paid", 0)
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("customer_payment_splits")
      .select(
        "id,payment_id,invoice_id,method,amount,cashbox_id,bank_account_id,payment_method_id,reference_no,occurred_at,created_by,currency_code,exchange_rate,original_amount",
      )
      .not("invoice_id", "is", null)
      .is("payment_id", null)
      .order("occurred_at", { ascending: true }),
    (supabase as any)
      .from("purchase_invoices")
      .select(
        "id, invoice_number, supplier_id, total, paid, payment_method, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, original_amount, suppliers(name)",
      )
      .gt("paid", 0)
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("payment_splits")
      .select(
        "id,document_type,document_id,method,amount,reference,cashbox_id,bank_account_id,payment_method_id,occurred_at,created_by",
      )
      .eq("document_type", "purchase_invoice")
      .order("occurred_at", { ascending: true }),
    // Legacy rows only. Expense rows are included only when settled immediately;
    // newer expense entries are represented by their individual payment rows below.
    (supabase as any)
      .from("expenses")
      .select(
        "id, amount, payment_method, expense_date, note, created_at, expense_categories(name,name_ar)",
      )
      .eq("payment_method", "cash")
      .order("expense_date", { ascending: true }),
    (supabase as any)
      .from("expense_payments")
      .select(
        "id, entry_id, amount, payment_method, payment_date, account_label, note, created_at, reversal_of, reversed_by, cashbox_id, bank_account_id, payment_method_id, expense_entries(reference,status,expense_date)",
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("supplier_payments")
      .select(
        "id, voucher_number, supplier_id, amount, payment_method, payment_date, notes, created_at, cashbox_id, bank_account_id, currency_code, exchange_rate, original_amount, suppliers(name)",
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("treasury_vouchers")
      .select(
        "id, voucher_number, voucher_type, voucher_date, amount, payment_method, payment_reference, party_name, description, status, created_at, cashbox_id, bank_account_id, currency_code, exchange_rate, original_amount",
      )
      .eq("status", "POSTED")
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("treasury_transfers")
      .select(
        "id, transfer_number, transfer_date, amount, from_cashbox_id, from_bank_account_id, to_cashbox_id, to_bank_account_id, reference, notes, status, created_at",
      )
      .eq("status", "POSTED")
      .order("created_at", { ascending: true }),
  ]);

  /*
   * Rows that have been bridged into the new module are excluded from the
   * legacy pass. The bridge is one-way and additive, so without this filter a
   * migrated expense would appear once as its old self and once as its new
   * document's payment.
   */
  let bridgedLegacyIds = new Set<string>();
  const legacyRows = (expensesRes.data ?? []) as unknown as ExpenseRow[];

  if (legacyRows.length) {
    // Cast through `unknown`: `database.ts` is generated from the DEPLOYED
    // schema, so it cannot know about `expense_entries` until the migration is
    // applied and the types are regenerated. Casting only here — rather than
    // weakening the client type for the whole app — keeps every other query in
    // this file fully checked.
    const { data: bridged } = (await (supabase as any)
      .from("expense_entries")
      .select("legacy_expense_id")
      .not("legacy_expense_id", "is", null)) as {
      data: { legacy_expense_id: string | null }[] | null;
    };

    bridgedLegacyIds = new Set(
      (bridged ?? []).map((row) => row.legacy_expense_id).filter((id): id is string => Boolean(id)),
    );
  }

  const entries: LedgerEntry[] = [];
  const salesInvoices = (salesRes.data ?? []) as unknown as PurchasePaidRow[];
  const collectionPayments = (paymentsRes.data ?? []) as unknown as CustomerPaymentRow[];
  const allCustomerPaymentSplits = (customerSplitsRes.data ?? []) as unknown as Array<
    CustomerPaymentSplitRow & {
      id: string;
      payment_id: string | null;
      invoice_id: string | null;
      occurred_at: string;
    }
  >;
  const customerPaymentSplits = allCustomerPaymentSplits.filter(
    (split) => split.payment_id !== null,
  );
  const salesPaymentSplits = allCustomerPaymentSplits.filter(
    (split) => split.payment_id === null && split.invoice_id !== null,
  );
  const purchasePaymentSplits = (purchaseSplitsRes.data ?? []) as unknown as Array<
    CustomerPaymentSplitRow & {
      id: string;
      document_id: string;
      occurred_at: string;
      reference: string | null;
    }
  >;
  const detailedPaymentIds = new Set(
    customerPaymentSplits
      .map((split) => split.payment_id)
      .filter((id): id is string => Boolean(id)),
  );
  const customerPaymentsByInvoice = collectionPayments.reduce((totals, payment) => {
    if (!payment.invoice_id || detailedPaymentIds.has(payment.id)) return totals;
    totals.set(
      payment.invoice_id,
      (totals.get(payment.invoice_id) ?? 0) + Number(payment.amount ?? 0),
    );
    return totals;
  }, new Map<string, number>());
  const salesPaymentSplitsByInvoice = salesPaymentSplits.reduce((groups, split) => {
    const invoiceId = split.invoice_id;
    if (!invoiceId) return groups;
    const current = groups.get(invoiceId) ?? [];
    current.push(split);
    groups.set(invoiceId, current);
    return groups;
  }, new Map<string, typeof salesPaymentSplits>());
  const customerPaymentSplitsByPayment = customerPaymentSplits.reduce((groups, split) => {
    const paymentId = split.payment_id;
    if (!paymentId) return groups;
    const current = groups.get(paymentId) ?? [];
    current.push(split);
    groups.set(paymentId, current);
    return groups;
  }, new Map<string, typeof customerPaymentSplits>());

  for (const row of collectionPayments) {
    const splits = customerPaymentSplitsByPayment.get(row.id) ?? [];
    if (splits.length) {
      for (const split of splits) {
        if (split.amount == null || Number(split.amount) <= 0) continue;
        const splitRow: CustomerPaymentRow = {
          ...row,
          amount: split.amount,
          payment_method: split.method ?? row.payment_method,
          cashbox_id: split.cashbox_id,
          bank_account_id: split.bank_account_id,
          payment_method_id: split.payment_method_id ?? null,
          currency_code: split.currency_code ?? row.currency_code ?? null,
          exchange_rate: split.exchange_rate ?? row.exchange_rate ?? null,
          original_amount: split.original_amount ?? split.amount,
        };
        const entry = customerPaymentToCashEntry(splitRow, lang);
        entry.id = `cp-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference_no ?? null;
        entry.meta = { ...entry.meta, paymentSplit: true };
        entries.push(entry);
      }
      continue;
    }
    if (Number(row.amount ?? 0) > 0 && !detailedPaymentIds.has(row.id)) {
      const entry = customerPaymentToCashEntry(row, lang);
      entries.push(entry);
    }
  }
  for (const invoice of salesInvoices) {
    const splits = salesPaymentSplitsByInvoice.get(invoice.id) ?? [];
    if (splits.length) {
      for (const split of splits) {
        if (Number(split.amount ?? 0) <= 0) continue;
        const splitRow: PurchasePaidRow = {
          ...invoice,
          paid: split.amount,
          payment_method: split.method ?? invoice.payment_method,
          cashbox_id: split.cashbox_id,
          bank_account_id: split.bank_account_id,
          payment_method_id: split.payment_method_id ?? null,
          currency_code: split.currency_code ?? invoice.currency_code ?? null,
          exchange_rate: split.exchange_rate ?? invoice.exchange_rate ?? null,
          original_amount: split.original_amount ?? split.amount,
        };
        const entry = customerInvoicePaymentToCashEntry(splitRow, lang);
        if (!entry) continue;
        entry.id = `sale-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference_no || invoice.invoice_number;
        entry.meta = {
          ...entry.meta,
          entitySource: "sales_invoice_payment_split",
          paymentSplit: true,
        };
        entries.push(entry);
      }
      continue;
    }
    const originalSalePaid = Math.max(
      0,
      Number(invoice.paid ?? 0) - (customerPaymentsByInvoice.get(invoice.id) ?? 0),
    );
    const entry = customerInvoicePaymentToCashEntry({ ...invoice, paid: originalSalePaid }, lang);
    if (entry) {
      entries.push(entry);
    }
  }
  const purchaseSplitsByInvoice = purchasePaymentSplits.reduce((groups, split) => {
    const current = groups.get(split.document_id) ?? [];
    current.push(split);
    groups.set(split.document_id, current);
    return groups;
  }, new Map<string, typeof purchasePaymentSplits>());

  for (const invoice of (purchasesRes.data ?? []) as unknown as PurchasePaidRow[]) {
    const splits = purchaseSplitsByInvoice.get(invoice.id) ?? [];
    if (splits.length) {
      for (const split of splits) {
        if (Number(split.amount ?? 0) <= 0) continue;
        const splitRow: PurchasePaidRow = {
          ...invoice,
          paid: split.amount,
          payment_method: split.method ?? invoice.payment_method,
          cashbox_id: split.cashbox_id,
          bank_account_id: split.bank_account_id,
          payment_method_id: split.payment_method_id ?? null,
          currency_code: split.currency_code ?? invoice.currency_code ?? null,
          exchange_rate: split.exchange_rate ?? invoice.exchange_rate ?? null,
          original_amount: split.original_amount ?? split.amount,
        };
        const entry = supplierPaymentToCashEntry(splitRow, lang);
        if (!entry) continue;
        entry.id = `purchase-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference || invoice.invoice_number;
        entry.meta = { ...entry.meta, paymentSplit: true };
        entries.push(entry);
      }
      continue;
    }
    const entry = supplierPaymentToCashEntry(invoice, lang);
    if (!entry) continue;
    entries.push(entry);
  }
  for (const row of (supplierPaymentsRes?.data ?? []) as unknown as SupplierPaymentRow[]) {
    const entry = supplierVoucherToCashEntry(row, lang);
    if (!entry) continue;
    entries.push(entry);
  }
  for (const row of (treasuryVouchersRes?.data ?? []) as unknown as TreasuryVoucherRow[]) {
    const entry = treasuryVoucherToCashEntry(row, lang);
    if (!entry) continue;
    entries.push(entry);
  }
  {
    const vesselName = (cashboxId: string | null, bankAccountId: string | null) => {
      if (cashboxId) {
        return (
          ((cashboxesRes.data ?? []) as Array<{ id: string; name_ar: string }>).find(
            (c) => c.id === cashboxId,
          )?.name_ar ?? (lang === "ar" ? "صندوق" : "Cashbox")
        );
      }
      return (
        ((bankAccountsRes.data ?? []) as Array<{ id: string; name_ar: string }>).find(
          (b) => b.id === bankAccountId,
        )?.name_ar ?? (lang === "ar" ? "حساب بنكي / محفظة" : "Bank / wallet")
      );
    };
    for (const row of (treasuryTransfersRes?.data ?? []) as unknown as TreasuryTransferRow[]) {
      entries.push(
        ...treasuryTransferToCashEntries(row, lang, {
          from: vesselName(row.from_cashbox_id, row.from_bank_account_id),
          to: vesselName(row.to_cashbox_id, row.to_bank_account_id),
        }),
      );
    }
  }
  for (const row of legacyRows) {
    if (bridgedLegacyIds.has(row.id)) continue;
    const entry = expenseToCashEntry(row, lang);
    entries.push(entry);
  }
  for (const row of (expensePaymentsRes.data ?? []) as unknown as ExpensePaymentRow[]) {
    const entry = expensePaymentToCashEntry(row, lang);
    if (!entry) continue;
    entries.push(entry);
  }

  const filteredEntries = entries.filter((entry) => {
    const settlementId = String(entry.meta?.settlementId ?? "");
    if (!settlementId && target.kind !== "all" && target.kind !== "unassigned") {
      return false;
    }
    if (target.kind === "all") return true;
    if (target.kind === "unassigned") return !settlementId;
    if (target.kind === "group") {
      const accountId = settlementId.startsWith(`${CASH_ACCOUNT_PREFIX}account:`)
        ? settlementId.slice(`${CASH_ACCOUNT_PREFIX}account:`.length)
        : "";
      const selectedKind = (
        (bankAccountsRes.data ?? []) as Array<{
          id: string;
          kind: string;
        }>
      ).find((account) => account.id === accountId)?.kind;
      return target.id === "wallet" ? selectedKind === "WALLET" : selectedKind === "BANK";
    }
    return settlementId === treasuryEntityId(target.kind, target.id);
  });
  const selectedCashbox =
    target.kind === "cashbox"
      ? ((cashboxesRes.data ?? []) as Array<{ id: string; name_ar: string }>).find(
          (item) => item.id === target.id,
        )
      : null;
  const selectedBankAccount =
    target.kind === "account"
      ? (
          (bankAccountsRes.data ?? []) as Array<{
            id: string;
            name_ar: string;
            name_en?: string | null;
            kind: string;
          }>
        ).find((item) => item.id === target.id)
      : null;
  const selectedAccount =
    target.kind === "account" && !selectedBankAccount
      ? (
          (accountsRes.data ?? []) as Array<{
            id: string;
            name_ar: string;
            code: string;
          }>
        ).find((item) => item.id === target.id)
      : null;
  const selectedGroupName =
    target.kind === "group"
      ? target.id === "wallet"
        ? lang === "ar"
          ? "حساب المحافظ"
          : "Wallet accounts"
        : lang === "ar"
          ? "حساب البنوك"
          : "Bank accounts"
      : null;
  const selectedName =
    selectedCashbox?.name_ar ??
    selectedBankAccount?.name_ar ??
    selectedAccount?.name_ar ??
    selectedGroupName;
  const selectedKind = selectedBankAccount?.kind;
  const entityName = selectedName
    ? `${selectedName}${
        selectedKind === "WALLET" ? (lang === "ar" ? " — محفظة إلكترونية" : " — Wallet") : ""
      }`
    : target.kind === "group"
      ? selectedGroupName!
      : lang === "ar"
        ? "حركات غير محدد وعاؤها"
        : "Movements without a resolved settlement account";

  return {
    entity: {
      id: entityId,
      type: "cash",
      name:
        target.kind === "all"
          ? lang === "ar"
            ? "الصندوق والبنك والمحافظ — إجمالي الحركات"
            : "Cash, banks & wallets — all movements"
          : target.kind === "unassigned"
            ? lang === "ar"
              ? "حركات غير محدد وعاؤها"
              : "Unassigned treasury movements"
            : entityName,
      phone: null,
      email: null,
      address: null,
      creditLimit: null,
      cachedBalance: null,
    },
    entries: filteredEntries,
    cachedBalance: null,
    target,
    breakdown: {
      collections: round2(
        filteredEntries.filter((row) => row.debit > 0).reduce((sum, row) => sum + row.debit, 0),
      ),
      supplierPayments: round2(
        filteredEntries
          .filter(
            (row) =>
              row.referenceType === "supplier_payment" || row.referenceType === "purchase_invoice",
          )
          .reduce((sum, row) => sum + row.credit, 0),
      ),
      expenses: round2(
        filteredEntries
          .filter(
            (row) =>
              row.referenceType === "expense" ||
              row.referenceType === "expense_payment" ||
              (row.referenceType === "treasury_voucher" && row.credit > 0),
          )
          .reduce((sum, row) => sum + row.credit, 0),
      ),
    },
  };
}
