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
import { nestApi } from "@/lib/api/nest-client";
import { documentPartyName, normalizeWalkInName } from "@/lib/parties/walk-in-names";
import type { LedgerEntry, StatementEntity } from "../types";

import {
  summarizeCashSources,
  type CashSourceFailure,
  type CashSourceSpec,
} from "./cash-source-health";
import {
  pickUnambiguousVessel,
  resolveNonCashReturnSettlement,
  resolveOriginalAmountForEntry,
  resolveOriginalInvoiceCashPaid,
  resolveTransferCashLegs,
} from "./invoice-cash-reconciliation";
import {
  missingSplitParentIds,
  parentsWithoutScopedSplits,
  queryByIdChunks,
} from "./split-completion";

export const CASH_ENTITY_ID = "treasury";
const CASH_ACCOUNT_PREFIX = "treasury:";

export type TreasuryStatementTarget =
  | { kind: "all"; id: typeof CASH_ENTITY_ID }
  | { kind: "unassigned"; id: `${typeof CASH_ENTITY_ID}:unassigned` }
  | { kind: "cashbox"; id: string }
  | { kind: "account"; id: string }
  | { kind: "group"; id: "cash" | "bank" | "wallet" };

export function treasuryEntityId(kind: "cashbox" | "account", id: string): string {
  return `${CASH_ACCOUNT_PREFIX}${kind}:${id}`;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidTreasuryEntityId(entityId: string): boolean {
  if (entityId === CASH_ENTITY_ID || entityId === `${CASH_ENTITY_ID}:unassigned`) return true;
  if (
    entityId === `${CASH_ACCOUNT_PREFIX}group:cash` ||
    entityId === `${CASH_ACCOUNT_PREFIX}group:bank` ||
    entityId === `${CASH_ACCOUNT_PREFIX}group:wallet`
  ) {
    return true;
  }
  const match = /^treasury:(cashbox|account):([^:]+)$/.exec(entityId);
  return Boolean(match && UUID_PATTERN.test(match[2]));
}

function parseTreasuryEntityId(entityId: string): TreasuryStatementTarget {
  if (entityId === CASH_ENTITY_ID) return { kind: "all", id: CASH_ENTITY_ID };
  if (entityId === `${CASH_ENTITY_ID}:unassigned`) {
    return { kind: "unassigned", id: `${CASH_ENTITY_ID}:unassigned` };
  }
  const match = /^treasury:(cashbox|account|group):([^:]+)$/.exec(entityId);
  if (!match) {
    throw new Error(`Invalid treasury entity identifier: ${entityId}`);
  }
  if (match[1] === "group") {
    if (match[2] === "cash" || match[2] === "bank" || match[2] === "wallet") {
      return { kind: "group", id: match[2] };
    }
    throw new Error(`Invalid treasury group identifier: ${entityId}`);
  }
  if (!UUID_PATTERN.test(match[2])) {
    throw new Error(`Invalid treasury ${match[1]} UUID: ${match[2]}`);
  }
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
  status?: string | null;
  created_at: string;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  payment_method_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  base_currency_code?: string | null;
  original_amount?: number | string | null;
  walk_in_name?: string | null;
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
  category_id?: string | null;
  expense_categories?: { name: string; name_ar: string | null } | null;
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
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  expense_entries: {
    reference: string;
    status: string;
    expense_date: string;
  } | null;
}

interface ReturnCashRow {
  id: string;
  invoice_id?: string | null;
  return_number: string | null;
  total: number | null;
  refund_method: string | null;
  note: string | null;
  created_at: string;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  payment_method_id?: string | null;
  payment_reference?: string | null;
  cash_refund_amount?: number | null;
  party_settled_amount?: number | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  base_currency_code?: string | null;
  customers?: { name: string } | null;
  suppliers?: { name: string } | null;
}

const CASH_REFUND_METHODS = new Set([
  "cash",
  "bank_transfer",
  "bank",
  "card",
  "mobile_money",
  "wallet",
]);

function resolveCashRefundAmount(row: ReturnCashRow): { amount: number; legacyFallback: boolean } {
  if (row.cash_refund_amount !== undefined && row.cash_refund_amount !== null) {
    return { amount: Number(row.cash_refund_amount) || 0, legacyFallback: false };
  }
  const method = String(row.refund_method ?? "")
    .trim()
    .toLowerCase();
  if (CASH_REFUND_METHODS.has(method)) {
    return { amount: Number(row.total ?? 0) || 0, legacyFallback: true };
  }
  return { amount: 0, legacyFallback: false };
}

function salesReturnToCashEntry(row: ReturnCashRow, lang: "ar" | "en" = "ar"): LedgerEntry | null {
  const { amount, legacyFallback } = resolveCashRefundAmount(row);
  if (!(amount > 0)) return null;
  const who = row.customers?.name ?? (lang === "ar" ? "عميل" : "Customer");
  const settlementId = movementSettlementId(row);
  return {
    id: `sr-cash:${row.id}`,
    occurredAt: row.created_at,
    kind: "return",
    debit: 0,
    credit: amount,
    reference: row.payment_reference?.trim() || row.return_number || null,
    description:
      row.note ||
      (lang === "ar"
        ? `استرداد نقدي لمرتجع مبيعات — ${who}`
        : `Cash refund for sales return — ${who}`),
    referenceId: row.id,
    referenceType: "sales_return",
    sourceKind: "derived",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
      baseCurrencyCode: row.base_currency_code,
    }),
    meta: {
      entitySource: "sales_returns",
      paymentMethod: row.refund_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      legacyRefundFallback: legacyFallback,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

function purchaseReturnToCashEntry(
  row: ReturnCashRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  const { amount, legacyFallback } = resolveCashRefundAmount(row);
  if (!(amount > 0)) return null;
  const who = row.suppliers?.name ?? (lang === "ar" ? "مورد" : "Supplier");
  const settlementId = movementSettlementId(row);
  return {
    id: `pr-cash:${row.id}`,
    occurredAt: row.created_at,
    kind: "return",
    debit: amount,
    credit: 0,
    reference: row.payment_reference?.trim() || row.return_number || null,
    description:
      row.note ||
      (lang === "ar"
        ? `استرداد نقدي من مرتجع مشتريات — ${who}`
        : `Cash refund from purchase return — ${who}`),
    referenceId: row.id,
    referenceType: "purchase_return",
    sourceKind: "derived",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
      baseCurrencyCode: row.base_currency_code,
    }),
    meta: {
      entitySource: "purchase_returns",
      paymentMethod: row.refund_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      legacyRefundFallback: legacyFallback,
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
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
    sourceKind: "derived",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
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
      isRefund,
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
  const walkInName = normalizeWalkInName(row.walk_in_name) || null;
  const who = documentPartyName(
    row.walk_in_name,
    row.suppliers?.name,
    lang === "ar" ? "مورد" : "Supplier",
  );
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
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: paid,
      originalAmount: row.original_amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
      baseCurrencyCode: row.base_currency_code,
    }),
    meta: {
      entitySource: "purchase_invoices.paid",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      walkInName,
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
  const walkInName = normalizeWalkInName(row.walk_in_name) || null;
  const who = documentPartyName(
    row.walk_in_name,
    row.customers?.name,
    lang === "ar" ? "عميل نقدي" : "Cash sale",
  );
  const settlementId = movementSettlementId(row);
  return {
    id: `sinv-cash:${row.id}`,
    occurredAt: row.created_at,
    kind: "sale",
    debit: paid,
    credit: 0,
    reference: row.invoice_number,
    description: lang === "ar" ? `فاتورة بيع نقدية — ${who}` : `Cash sales invoice — ${who}`,
    referenceId: row.id,
    referenceType: "sales_invoice",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: paid,
      originalAmount: row.original_amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
      baseCurrencyCode: row.base_currency_code,
    }),
    meta: {
      entitySource: "sales_invoices.paid",
      paymentMethod: row.payment_method,
      paymentMethodId: row.payment_method_id ?? null,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: who,
      walkInName,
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
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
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

interface SupplierRefundRow {
  id: string;
  voucher_number: string | null;
  supplier_id: string | null;
  amount: number | null;
  payment_method: string | null;
  refund_date: string;
  notes: string | null;
  created_at?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  suppliers?: { name: string } | null;
}

/** سند قبض استرداد دفعة مقدمة من مورد → وارد إلى الصندوق/البنك المستلم. */
function supplierRefundToCashEntry(
  row: SupplierRefundRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  const amt = Number(row.amount ?? 0);
  if (amt <= 0) return null;
  const who = row.suppliers?.name ?? (lang === "ar" ? "مورد" : "Supplier");
  const ref = row.voucher_number?.trim() || null;
  const settlementId = movementSettlementId(row);
  return {
    id: `sup-refund:${row.id}`,
    occurredAt: row.created_at || `${row.refund_date}T00:00:00Z`,
    kind: "payment",
    debit: amt,
    credit: 0,
    reference: ref,
    description:
      row.notes ||
      (lang === "ar"
        ? `استرداد دفعة مقدمة من المورد ${who} (${ref})`
        : `Prepayment refund from ${who} (${ref})`),
    referenceId: row.id,
    referenceType: "supplier_refund",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    meta: {
      entitySource: "supplier_refunds",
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
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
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
  from_currency_code?: string | null;
  to_currency_code?: string | null;
  from_amount?: number | string | null;
  to_amount?: number | string | null;
  exchange_rate?: number | string | null;
  fx_gain_loss_amount?: number | string | null;
  fee_amount?: number | string | null;
  fee_currency_code?: string | null;
  fee_borne_by?: string | null;
}

/**
 * التحويل المالي حركتان: صادر من الوعاء المصدر ووارد إلى الوعاء الوجهة،
 * مع دعم تعدد العملات (fromBase = toBase - fxGainLoss) وعمولة التحويل إن تحملها
 * المرسل أو المستلم — بنفس رقم السند (TRF).
 */
function treasuryTransferToCashEntries(
  row: TreasuryTransferRow,
  lang: "ar" | "en" = "ar",
  names: { from: string; to: string },
  baseCurrencyCode?: string | null,
): LedgerEntry[] {
  const metrics = resolveTransferCashLegs(row, baseCurrencyCode);
  if (!(metrics.toBase > 0) && !(metrics.fromBase > 0)) return [];
  const occurredAt = row.created_at || `${row.transfer_date}T00:00:00Z`;
  const side = (direction: "out" | "in"): LedgerEntry => {
    const cashboxId = direction === "out" ? row.from_cashbox_id : row.to_cashbox_id;
    const bankAccountId = direction === "out" ? row.from_bank_account_id : row.to_bank_account_id;
    const settlementId = movementSettlementId({
      cashbox_id: cashboxId,
      bank_account_id: bankAccountId,
    });
    const counterparty = direction === "out" ? names.to : names.from;
    const baseAmt = direction === "out" ? metrics.fromBase : metrics.toBase;
    const currencyCode = direction === "out" ? metrics.fromCurrency : metrics.toCurrency;
    const originalAmount =
      direction === "out" ? metrics.fromOriginalAmount : metrics.toOriginalAmount;
    const exchangeRate = direction === "out" ? metrics.fromExchangeRate : metrics.toExchangeRate;
    return {
      id: `trf:${row.id}:${direction}`,
      occurredAt,
      kind: "transfer",
      debit: direction === "in" ? baseAmt : 0,
      credit: direction === "out" ? baseAmt : 0,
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
      cashboxId: cashboxId ?? null,
      bankAccountId: bankAccountId ?? null,
      currencyCode,
      exchangeRate,
      originalAmount,
      meta: {
        entitySource: "treasury_transfers",
        documentDate: row.transfer_date,
        cashboxId,
        bankAccountId,
        settlementId,
        counterparty,
        fxGainLoss: metrics.fxGainLoss,
        entityId: settlementId ?? CASH_ENTITY_ID,
      },
    };
  };
  const result: LedgerEntry[] = [side("out"), side("in")];
  if (metrics.fee && metrics.fee.baseAmount > 0) {
    const onSender = metrics.fee.bearer === "sender";
    const feeCashboxId = onSender ? row.from_cashbox_id : row.to_cashbox_id;
    const feeBankAccountId = onSender ? row.from_bank_account_id : row.to_bank_account_id;
    const feeSettlementId = movementSettlementId({
      cashbox_id: feeCashboxId,
      bank_account_id: feeBankAccountId,
    });
    result.push({
      id: `trf:${row.id}:fee`,
      occurredAt,
      kind: "expense",
      debit: 0,
      credit: metrics.fee.baseAmount,
      reference: row.transfer_number,
      description:
        lang === "ar"
          ? `عمولة تحويل ${row.transfer_number} (${onSender ? `على ${names.from}` : `على ${names.to}`})`
          : `Transfer fee ${row.transfer_number} (${onSender ? `borne by ${names.from}` : `borne by ${names.to}`})`,
      referenceId: row.id,
      referenceType: "treasury_transfer",
      cashboxId: feeCashboxId ?? null,
      bankAccountId: feeBankAccountId ?? null,
      currencyCode: metrics.fee.currencyCode,
      exchangeRate: metrics.fee.exchangeRate,
      originalAmount: metrics.fee.originalAmount,
      meta: {
        entitySource: "treasury_transfers",
        documentDate: row.transfer_date,
        cashboxId: feeCashboxId,
        bankAccountId: feeBankAccountId,
        settlementId: feeSettlementId,
        counterparty: onSender ? names.from : names.to,
        isTransferFee: true,
        feeBearer: metrics.fee.bearer,
        entityId: feeSettlementId ?? CASH_ENTITY_ID,
      },
    });
  }
  return result;
}

function expenseToCashEntry(row: ExpenseRow, lang: "ar" | "en" = "ar"): LedgerEntry {
  const raw = row as unknown as {
    cashbox_id?: string | null;
    bank_account_id?: string | null;
    payment_method_id?: string | null;
  };
  const cat =
    (lang === "ar" ? row.expense_categories?.name_ar : null) ??
    row.expense_categories?.name ??
    (lang === "ar" ? "مصروف عام" : "General expense");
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
    cashboxId: raw.cashbox_id ?? null,
    bankAccountId: raw.bank_account_id ?? null,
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
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: amount,
      originalAmount: row.original_amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
    }),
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

export interface OwnerDrawingCashRow {
  id: string;
  drawing_number: string;
  drawing_date: string;
  amount: number | string | null;
  description: string | null;
  owner_name: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  payment_method_id: string | null;
  status: string;
  created_at: string | null;
  overdraft_amount?: number | string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  base_currency_code?: string | null;
}

/**
 * مسحوبات المالك صادرة من الوعاء (دائن صندوق/بنك). تُعرض المرحّلة فقط؛
 * السحب الملغى وقيده العكسي يتعادلان فلا يظهر أيّ منهما.
 */
function ownerDrawingToCashEntry(
  row: OwnerDrawingCashRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry | null {
  if (row.status !== "POSTED") return null;
  const amount = Number(row.amount ?? 0);
  if (!(amount > 0)) return null;
  const settlementId = movementSettlementId(row);
  const owner = row.owner_name || (lang === "ar" ? "المالك" : "Owner");
  const label =
    lang === "ar" ? `مسحوبات المالك ${row.drawing_number}` : `Owner drawing ${row.drawing_number}`;
  return {
    id: `drw:${row.id}`,
    occurredAt: row.created_at || `${row.drawing_date}T00:00:00Z`,
    kind: "expense",
    debit: 0,
    credit: amount,
    reference: row.drawing_number,
    description: row.description ? `${label} — ${row.description}` : label,
    referenceId: row.id,
    referenceType: "owner_drawing",
    sourceKind: "derived",
    cashboxId: row.cashbox_id ?? null,
    bankAccountId: row.bank_account_id ?? null,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: resolveOriginalAmountForEntry({
      baseAmount: amount,
      originalAmount: row.original_amount,
      exchangeRate: row.exchange_rate,
      currencyCode: row.currency_code,
      baseCurrencyCode: row.base_currency_code,
    }),
    meta: {
      entitySource: "owner_drawings",
      paymentMethod: row.payment_method_id,
      paymentMethodId: row.payment_method_id,
      cashboxId: row.cashbox_id ?? null,
      bankAccountId: row.bank_account_id ?? null,
      settlementId,
      counterparty: owner,
      documentDate: row.drawing_date,
      overdraftAmount: Number(row.overdraft_amount ?? 0),
      entityId: settlementId ?? CASH_ENTITY_ID,
    },
  };
}

/**
 * السحب بالسالب: لكل وعاء نتتبع «عجز السحب بالسالب» المسجَّل على سندات
 * مسحوبات المالك (overdraft_amount). كل وارد لاحق إلى الوعاء نفسه يُخصم منه
 * العجز أولًا، فنكتب في بيانه كم غطّى من العجز وكم بقي، ليرى المالك أن الإيداع
 * اختُصم مما كان عليه. يُعيد العجز المتبقي لكل وعاء.
 */
function annotateOverdraftCoverage(
  entries: LedgerEntry[],
  lang: "ar" | "en",
  resolveVesselKind?: (settlementId: string) => "cashbox" | "bank" | "wallet",
): Map<string, number> {
  const byVessel = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    const settlementId = String(entry.meta?.settlementId ?? "");
    if (!settlementId) continue;
    const list = byVessel.get(settlementId) ?? [];
    list.push(entry);
    byVessel.set(settlementId, list);
  }
  const remaining = new Map<string, number>();
  const fmt = (n: number) =>
    n.toLocaleString(lang === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  for (const [settlementId, list] of byVessel) {
    if (!list.some((e) => Number(e.meta?.overdraftAmount ?? 0) > 0)) continue;
    list.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
    const vesselKind = resolveVesselKind ? resolveVesselKind(settlementId) : "cashbox";
    const vesselNounAr =
      vesselKind === "bank"
        ? "الحساب البنكي"
        : vesselKind === "wallet"
          ? "المحفظة الإلكترونية"
          : "الصندوق";
    const vesselNounEn =
      vesselKind === "bank" ? "bank account" : vesselKind === "wallet" ? "wallet" : "cashbox";
    let deficit = 0;
    for (const entry of list) {
      const overdraft = round2(Number(entry.meta?.overdraftAmount ?? 0));
      if (entry.referenceType === "owner_drawing" && overdraft > 0) {
        deficit = round2(deficit + overdraft);
        entry.description =
          `${entry.description ?? ""} — ` +
          (lang === "ar"
            ? `سحب مكشوف: تجاوز رصيد ${vesselNounAr} بمبلغ ${fmt(overdraft)} (المبلغ المكشوف ${fmt(deficit)})`
            : `Overdraft on ${vesselNounEn} by ${fmt(overdraft)} (outstanding overdraft ${fmt(deficit)})`);
        entry.meta = { ...entry.meta, deficitAfter: deficit };
        continue;
      }
      if (deficit <= 0 || !(entry.debit > 0)) continue;
      const covered = round2(Math.min(entry.debit, deficit));
      deficit = round2(deficit - covered);
      const rest = round2(entry.debit - covered);
      entry.description =
        `${entry.description ?? ""} — ` +
        (lang === "ar"
          ? `خُصم منها ${fmt(covered)} لتغطية السحب المكشوف على ${vesselNounAr}` +
            (rest > 0 ? `، والباقي ${fmt(rest)} أُضيف للرصيد` : "") +
            (deficit > 0 ? ` (المتبقي لتغطية المكشوف ${fmt(deficit)})` : " (تمت تغطية المكشوف بالكامل)")
          : `${fmt(covered)} covered the ${vesselNounEn} overdraft` +
            (rest > 0 ? `, ${fmt(rest)} added to the balance` : "") +
            (deficit > 0 ? ` (overdraft left ${fmt(deficit)})` : " (overdraft fully covered)"));
      entry.meta = { ...entry.meta, deficitCovered: covered, deficitAfter: deficit };
    }
    remaining.set(settlementId, deficit);
  }
  return remaining;
}

export interface CashStatementData {
  entity: StatementEntity;
  entries: LedgerEntry[];
  cachedBalance: null;
  target: TreasuryStatementTarget;
  partialData?: boolean;
  warnings?: string[];
  /** المصادر التي فشل تحميلها؛ فارغة عند اكتمال الكشف. */
  failedSources?: CashSourceFailure[];
  /** فشل مصدر يؤثر على المبالغ، فالأرصدة المعروضة قد تكون ناقصة. */
  balancesIncomplete?: boolean;
  /** عجز السحب بالسالب المتبقي لكل وعاء (settlementId → المبلغ). */
  overdraftDeficits?: Record<string, number>;
  breakdown: {
    collections: number;
    supplierPayments: number;
    expenses: number;
    ownerDrawings?: number;
    salesRefunds?: number;
    purchaseRefunds?: number;
    transfersIn?: number;
    transfersOut?: number;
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
  const singleCol =
    target.kind === "cashbox" ? "cashbox_id" : target.kind === "account" ? "bank_account_id" : null;
  const isSingleTarget = target.kind === "cashbox" || target.kind === "account";
  const applySingleVessel = (query: any) =>
    singleCol && isSingleTarget ? query.eq(singleCol, target.id) : query;
  const groupAccountFilter =
    target.kind === "group" && target.id === "cash"
      ? "cashbox_id.not.is.null"
      : target.kind === "group"
        ? "bank_account_id.not.is.null"
        : null;
  const singleTransferFilter =
    target.kind === "cashbox"
      ? `from_cashbox_id.eq.${target.id},to_cashbox_id.eq.${target.id}`
      : target.kind === "account"
        ? `from_bank_account_id.eq.${target.id},to_bank_account_id.eq.${target.id}`
        : null;
  /*
   * سطور الدفع المجزأ تُصفّى بوعائها هي لا بوعاء رأس المستند، فرأس المستند المجزأ
   * بلا صندوق ولا بنك. نشمل أيضًا السطور بلا وعاء لتُسند لاحقًا إلى الوعاء
   * الافتراضي لطريقتها (assignRealVessel) كما يفعل الخادم عند الترحيل.
   */
  const splitWithoutVessel = "and(cashbox_id.is.null,bank_account_id.is.null)";
  const splitVesselFilter = isSingleTarget
    ? `${singleCol}.eq.${target.id},${splitWithoutVessel}`
    : groupAccountFilter
      ? `${groupAccountFilter},${splitWithoutVessel}`
      : null;
  const completesSplitParents = isSingleTarget || target.kind === "group";

  // استعلامات التقسيمات تُجلب كاملة فقط عند الحاجة (أو مقيّدة بالوعاء، مع جلب التقسيمات لتحديد السندات المفصّلة)
  const [
    cashboxesRes,
    accountsRes,
    bankAccountsRes,
    paymentsRes,
    customerSplitsRes,
    salesInitialRes,
    salesSplitsRes,
    purchasesInitialRes,
    purchaseSplitsRes,
    expensesRes,
    expenseCategoriesRes,
    expensePaymentsInitialRes,
    supplierPaymentsRes,
    treasuryVouchersRes,
    treasuryTransfersInitialRes,
    salesReturnsInitialRes,
    purchaseReturnsInitialRes,
    supplierRefundsRes,
    ownerDrawingsInitialRes,
    paymentMethodsRes,
    companySettingsRes,
  ] = await Promise.all([
    // تشمل الأوعية غير النشطة حتى تظهر أسماؤها الصحيحة للحركات التاريخية
    // E4: قراءة الأوعية من الخادم (نفس عقد treasury/vessels) لا من Supabase مباشرةً.
    nestApi.treasuryVessels.listCashboxes({ includeInactive: true }).then((r) => ({
      data: (r.cashboxes ?? []) as unknown as Array<{
        id: string;
        name_ar: string;
        code: string;
        is_active: boolean;
        is_default: boolean;
      }>,
    })),
    (supabase as any).from("accounts").select("id,code,name_ar,is_active"),
    nestApi.treasuryVessels.listBankAccounts({ includeInactive: true }).then((r) => ({
      data: (r.accounts ?? []) as unknown as Array<{
        id: string;
        name_ar: string;
        name_en: string | null;
        kind: string;
        account_id: string;
        is_active: boolean;
        is_default: boolean;
      }>,
    })),
    applySingleVessel(
      (supabase as any)
        .from("customer_payments")
        .select(
          "id, customer_id, invoice_id, amount, payment_method, payment_date, note, created_at, cashbox_id, bank_account_id, payment_method_id, transaction_type, receipt_number, currency_code, exchange_rate, original_amount, customers(name)",
        ),
    )
      .or(
        groupAccountFilter ?? (isSingleTarget ? `${singleCol}.eq.${target.id}` : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("customer_payment_splits")
      .select(
        "id,payment_id,invoice_id,method,amount,cashbox_id,bank_account_id,payment_method_id,reference_no,occurred_at,created_by,currency_code,exchange_rate,original_amount",
      )
      .not("payment_id", "is", null)
      .or(splitVesselFilter ?? "payment_id.not.is.null")
      .order("occurred_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("sales_invoices")
        .select(
          "id, invoice_number, customer_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, base_currency_code, walk_in_name, customers(name)",
        )
        .gt("paid", 0),
    )
      .or(
        groupAccountFilter ?? (isSingleTarget ? `${singleCol}.eq.${target.id}` : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("customer_payment_splits")
      .select(
        "id,payment_id,invoice_id,method,amount,cashbox_id,bank_account_id,payment_method_id,reference_no,occurred_at,created_by,currency_code,exchange_rate,original_amount",
      )
      .not("invoice_id", "is", null)
      .is("payment_id", null)
      .or(splitVesselFilter ?? "invoice_id.not.is.null")
      .order("occurred_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("purchase_invoices")
        .select(
          "id, invoice_number, supplier_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, base_currency_code, walk_in_name, suppliers(name)",
        )
        .gt("paid", 0),
    )
      .or(
        groupAccountFilter ?? (isSingleTarget ? `${singleCol}.eq.${target.id}` : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    (supabase as any)
      .from("payment_splits")
      .select(
        "id,document_type,document_id,method,amount,reference,cashbox_id,bank_account_id,payment_method_id,occurred_at,created_by,currency_code,exchange_rate,original_amount",
      )
      .eq("document_type", "purchase_invoice")
      .or(splitVesselFilter ?? "document_id.not.is.null")
      .order("occurred_at", { ascending: true }),
    // جميع المصروفات القديمة غير المرحلة للنظام الجديد (بغض النظر عن payment_method)
    (supabase as any)
      .from("expenses")
      .select("id, category_id, amount, payment_method, expense_date, note, created_at")
      .order("expense_date", { ascending: true }),
    (supabase as any).from("expense_categories").select("id,name_ar"),
    applySingleVessel(
      (supabase as any)
        .from("expense_payments")
        .select(
          "id, entry_id, amount, payment_method, payment_date, account_label, note, created_at, reversal_of, reversed_by, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, original_amount, expense_entries(reference,status,expense_date)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("supplier_payments")
        .select(
          "id, voucher_number, supplier_id, amount, payment_method, payment_date, notes, created_at, cashbox_id, bank_account_id, currency_code, exchange_rate, original_amount, suppliers(name)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("treasury_vouchers")
        .select(
          "id, voucher_number, voucher_type, voucher_date, amount, payment_method, payment_reference, party_name, description, status, created_at, cashbox_id, bank_account_id, currency_code, exchange_rate, original_amount",
        )
        .eq("status", "POSTED"),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    (() => {
      const q = (supabase as any)
        .from("treasury_transfers")
        .select(
          "id, transfer_number, transfer_date, amount, from_cashbox_id, from_bank_account_id, to_cashbox_id, to_bank_account_id, reference, notes, status, created_at, from_currency_code, to_currency_code, from_amount, to_amount, exchange_rate, fx_gain_loss_amount, fee_amount, fee_currency_code, fee_borne_by",
        )
        .eq("status", "POSTED");
      const transferFilter = isSingleTarget
        ? singleTransferFilter
        : target.kind === "group" && target.id === "cash"
          ? "from_cashbox_id.not.is.null,to_cashbox_id.not.is.null"
          : target.kind === "group"
            ? "from_bank_account_id.not.is.null,to_bank_account_id.not.is.null"
            : null;
      return (transferFilter ? q.or(transferFilter) : q).order("created_at", { ascending: true });
    })(),
    applySingleVessel(
      (supabase as any)
        .from("sales_returns")
        .select(
          "id, invoice_id, return_number, total, refund_method, note, created_at, cashbox_id, bank_account_id, payment_method_id, payment_reference, cash_refund_amount, party_settled_amount, currency_code, exchange_rate, base_currency_code, customers(name)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("purchase_returns")
        .select(
          "id, invoice_id, return_number, total, refund_method, note, created_at, cashbox_id, bank_account_id, payment_method_id, payment_reference, cash_refund_amount, party_settled_amount, currency_code, exchange_rate, base_currency_code, suppliers(name)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("supplier_refunds")
        .select(
          "id, voucher_number, supplier_id, amount, payment_method, refund_date, notes, created_at, cashbox_id, bank_account_id, suppliers(name)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    applySingleVessel(
      (supabase as any)
        .from("owner_drawings")
        .select(
          "id, drawing_number, drawing_date, amount, description, owner_name, cashbox_id, bank_account_id, payment_method_id, status, created_at, overdraft_amount, currency_code, exchange_rate, original_amount, base_currency_code",
        )
        .eq("status", "POSTED"),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true }),
    // نوع القناة لكل طريقة دفع (نقد/بنك/محفظة) لإسناد الحركات القديمة بلا وعاء إلى وعائها الحقيقي.
    (supabase as any).from("payment_methods").select("id, ledger_kind, legacy_id"),
    (supabase as any).from("company_settings").select("currency").eq("id", 1).maybeSingle(),
  ]);

  const isMissingCol = (err: unknown) =>
    /column .* does not exist|schema cache/i.test(String((err as { message?: string })?.message ?? ""));

  let salesRes = salesInitialRes;
  let salesHasCurrencyCols = !salesRes.error;
  if (salesRes.error && isMissingCol(salesRes.error)) {
    salesHasCurrencyCols = false;
    salesRes = await applySingleVessel(
      (supabase as any)
        .from("sales_invoices")
        .select(
          "id, invoice_number, customer_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, walk_in_name, customers(name)",
        )
        .gt("paid", 0),
    )
      .or(
        groupAccountFilter ?? (isSingleTarget ? `${singleCol}.eq.${target.id}` : "id.not.is.null"),
      )
      .order("created_at", { ascending: true });
  }

  let purchasesRes = purchasesInitialRes;
  let purchasesHasCurrencyCols = !purchasesRes.error;
  if (purchasesRes.error && isMissingCol(purchasesRes.error)) {
    purchasesHasCurrencyCols = false;
    purchasesRes = await applySingleVessel(
      (supabase as any)
        .from("purchase_invoices")
        .select(
          "id, invoice_number, supplier_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, walk_in_name, suppliers(name)",
        )
        .gt("paid", 0),
    )
      .or(
        groupAccountFilter ?? (isSingleTarget ? `${singleCol}.eq.${target.id}` : "id.not.is.null"),
      )
      .order("created_at", { ascending: true });
  }

  let expensePaymentsRes = expensePaymentsInitialRes;
  if (expensePaymentsRes.error && isMissingCol(expensePaymentsRes.error)) {
    expensePaymentsRes = await applySingleVessel(
      (supabase as any)
        .from("expense_payments")
        .select(
          "id, entry_id, amount, payment_method, payment_date, account_label, note, created_at, reversal_of, reversed_by, cashbox_id, bank_account_id, payment_method_id, expense_entries(reference,status,expense_date)",
        ),
    )
      .or(
        groupAccountFilter ??
          (target.kind === "cashbox" || target.kind === "account"
            ? `${singleCol}.eq.${target.id}`
            : "id.not.is.null"),
      )
      .order("created_at", { ascending: true });
  }

  let treasuryTransfersRes = treasuryTransfersInitialRes;
  if (treasuryTransfersRes.error && isMissingCol(treasuryTransfersRes.error)) {
    const q = (supabase as any)
      .from("treasury_transfers")
      .select(
        "id, transfer_number, transfer_date, amount, from_cashbox_id, from_bank_account_id, to_cashbox_id, to_bank_account_id, reference, notes, status, created_at",
      )
      .eq("status", "POSTED");
    const transferFilter = isSingleTarget
      ? singleTransferFilter
      : target.kind === "group" && target.id === "cash"
        ? "from_cashbox_id.not.is.null,to_cashbox_id.not.is.null"
        : target.kind === "group"
          ? "from_bank_account_id.not.is.null,to_bank_account_id.not.is.null"
          : null;
    treasuryTransfersRes = await (transferFilter ? q.or(transferFilter) : q).order("created_at", {
      ascending: true,
    });
  }

  let salesReturnsRes = salesReturnsInitialRes;
  if (
    salesReturnsRes.error &&
    /cash_refund_amount|party_settled_amount|column .* does not exist/i.test(
      String(salesReturnsRes.error.message ?? ""),
    )
  ) {
    salesReturnsRes = await applySingleVessel(
      (supabase as any)
        .from("sales_returns")
        .select(
          "id, invoice_id, return_number, total, refund_method, note, created_at, cashbox_id, bank_account_id, payment_method_id, payment_reference, customers(name)",
        ),
    ).order("created_at", { ascending: true });
  }

  let purchaseReturnsRes = purchaseReturnsInitialRes;
  if (
    purchaseReturnsRes.error &&
    /cash_refund_amount|party_settled_amount|column .* does not exist/i.test(
      String(purchaseReturnsRes.error.message ?? ""),
    )
  ) {
    purchaseReturnsRes = await applySingleVessel(
      (supabase as any)
        .from("purchase_returns")
        .select(
          "id, invoice_id, return_number, total, refund_method, note, created_at, cashbox_id, bank_account_id, payment_method_id, payment_reference, suppliers(name)",
        ),
    ).order("created_at", { ascending: true });
  }

  // قبل تطبيق ترحيل السحب بالسالب لا يوجد عمود overdraft_amount؛ نعيد القراءة بدونه.
  let ownerDrawingsRes = ownerDrawingsInitialRes;
  if (
    ownerDrawingsRes?.error &&
    /overdraft_amount|column .* does not exist/i.test(String(ownerDrawingsRes.error.message ?? ""))
  ) {
    ownerDrawingsRes = await applySingleVessel(
      (supabase as any)
        .from("owner_drawings")
        .select(
          "id, drawing_number, drawing_date, amount, description, owner_name, cashbox_id, bank_account_id, payment_method_id, status, created_at",
        )
        .eq("status", "POSTED"),
    ).order("created_at", { ascending: true });
  }

  const namedResults: CashSourceSpec[] = [
    { key: "cashboxes", result: cashboxesRes, core: false },
    { key: "accounts", result: accountsRes, core: false },
    { key: "company_bank_accounts", result: bankAccountsRes, core: false },
    { key: "customer_payments", result: paymentsRes, core: true },
    { key: "customer_payment_splits(payment)", result: customerSplitsRes, core: true },
    { key: "sales_invoices", result: salesRes, core: true },
    { key: "customer_payment_splits(sale)", result: salesSplitsRes, core: true },
    { key: "purchase_invoices", result: purchasesRes, core: true },
    { key: "payment_splits(purchase)", result: purchaseSplitsRes, core: true },
    { key: "expenses", result: expensesRes, core: false },
    { key: "expense_categories", result: expenseCategoriesRes, core: false },
    { key: "expense_payments", result: expensePaymentsRes, core: true },
    { key: "supplier_payments", result: supplierPaymentsRes, core: true },
    { key: "treasury_vouchers", result: treasuryVouchersRes, core: false },
    { key: "treasury_transfers", result: treasuryTransfersRes, core: false },
    { key: "sales_returns", result: salesReturnsRes, core: false },
    { key: "purchase_returns", result: purchaseReturnsRes, core: false },
  ];
  // جدول الاستردادات قد لا يوجد قبل تطبيق ترحيله؛ لا يُعد ذلك نقصًا في البيانات.
  if (
    supplierRefundsRes?.error &&
    !/supplier_refunds|does not exist|schema cache/i.test(
      String(supplierRefundsRes.error.message ?? ""),
    )
  ) {
    namedResults.push({ key: "supplier_refunds", result: supplierRefundsRes, core: false });
  }
  // مسحوبات المالك مقروءة للمالك والمدير والمحاسب فقط؛ غيابها لا يُعد نقصًا إن لم يُطبَّق ترحيلها.
  if (
    ownerDrawingsRes?.error &&
    !/owner_drawings|does not exist|schema cache/i.test(
      String(ownerDrawingsRes.error.message ?? ""),
    )
  ) {
    namedResults.push({ key: "owner_drawings", result: ownerDrawingsRes, core: false });
  }

  const sourceHealth = summarizeCashSources(namedResults, lang);
  if (sourceHealth.allCoreFailed) {
    throw new Error(
      lang === "ar"
        ? "تعذّر تحميل جميع مصادر حركة الخزينة."
        : "Failed to load all treasury movement sources.",
    );
  }
  const failedSources: CashSourceFailure[] = [...sourceHealth.failures];
  const warnings: string[] = [...sourceHealth.warnings];

  /*
   * استبعاد المصروفات القديمة المُرحّلة إلى expense_entries حتى لا تُحتسب مرتين.
   */
  let bridgedLegacyIds = new Set<string>();
  const legacyRows = expensesRes.error ? [] : ((expensesRes.data ?? []) as unknown as ExpenseRow[]);

  if (legacyRows.length) {
    const bridgedRes = (await (supabase as any)
      .from("expense_entries")
      .select("legacy_expense_id")
      .not("legacy_expense_id", "is", null)) as {
      data: { legacy_expense_id: string | null }[] | null;
      error?: { message?: string } | null;
    };
    if (bridgedRes.error) {
      const bridged = summarizeCashSources(
        [{ key: "expense_entries", result: bridgedRes, core: false }],
        lang,
      );
      // فشل الفحص قد يُظهر المصروف القديم مرتين، فهو يؤثر على المبالغ.
      failedSources.push(...bridged.failures);
      warnings.push(...bridged.warnings);
    } else {
      bridgedLegacyIds = new Set(
        (bridgedRes.data ?? [])
          .map((row) => row.legacy_expense_id)
          .filter((id): id is string => Boolean(id)),
      );
    }
  }

  const expenseCategoryNames = new Map<string, string>();
  if (!expenseCategoriesRes.error) {
    for (const category of (expenseCategoriesRes.data ?? []) as Array<{
      id: string;
      name_ar: string | null;
    }>) {
      expenseCategoryNames.set(category.id, category.name_ar ?? "");
    }
  }

  /*
   * الإسناد إلى الوعاء الحقيقي: حركة قديمة سُجّلت بلا صندوق/بنك (cashbox_id و
   * bank_account_id فارغان) رحّلها الخادم فعليًا على الوعاء الافتراضي لقناة
   * طريقة دفعها (resolve_document_settlement_account ← resolve_default_settlement_vessel):
   * النقد ← الصندوق الافتراضي، البنك/الشبكة ← البنك الافتراضي، المحفظة ← المحفظة
   * الافتراضية. نُسندها لذلك الوعاء بدل «غير مسند»، ونعلّمها vesselInferred.
   * الآجل والشيكات تحت التحصيل لا وعاء لها فتبقى كما هي.
   */
  const methodKinds = new Map<string, string>();
  if (!paymentMethodsRes?.error) {
    for (const m of (paymentMethodsRes?.data ?? []) as Array<{
      id: string;
      ledger_kind: string | null;
      legacy_id: string | null;
    }>) {
      if (m.ledger_kind) methodKinds.set(String(m.id).toLowerCase(), m.ledger_kind.toUpperCase());
    }
  }
  const pickDefault = <T extends { id: string; is_default?: boolean; is_active?: boolean }>(
    list: T[],
  ): T | undefined => pickUnambiguousVessel(list);
  const allCashboxes = (cashboxesRes.data ?? []) as Array<{
    id: string;
    is_default?: boolean;
    is_active?: boolean;
  }>;
  const allBankAccounts = (bankAccountsRes.data ?? []) as Array<{
    id: string;
    kind?: string;
    is_default?: boolean;
    is_active?: boolean;
  }>;
  const ledgerKindFor = (method: string, methodId: string): string | null => {
    const known = methodKinds.get(methodId) ?? methodKinds.get(method);
    if (known) return known;
    const m = methodId || method;
    if (m === "cash") return "CASH";
    if (m === "bank_transfer" || m === "bank" || m === "card") return "BANK";
    if (m === "mobile_money" || m === "wallet") return "WALLET";
    return null;
  };
  const assignRealVessel = (entry: LedgerEntry) => {
    if (entry.meta?.settlementId || entry.referenceType === "treasury_transfer") return;
    const method = String(entry.meta?.paymentMethod ?? "")
      .trim()
      .toLowerCase();
    const methodId = String(entry.meta?.paymentMethodId ?? "")
      .trim()
      .toLowerCase();
    if (["credit", "split", "cheque"].includes(methodId || method)) return;
    const kind = ledgerKindFor(method, methodId);
    let cashboxId: string | null = null;
    let bankAccountId: string | null = null;
    if (kind === "CASH") {
      cashboxId = pickDefault(allCashboxes)?.id ?? null;
    } else if (kind === "BANK" || kind === "CARD") {
      bankAccountId =
        pickDefault(allBankAccounts.filter((a) => (a.kind ?? "BANK") === "BANK"))?.id ?? null;
    } else if (kind === "WALLET") {
      bankAccountId = pickDefault(allBankAccounts.filter((a) => a.kind === "WALLET"))?.id ?? null;
    }
    if (!cashboxId && !bankAccountId) return;
    const settlementId = cashboxId
      ? treasuryEntityId("cashbox", cashboxId)
      : treasuryEntityId("account", bankAccountId!);
    entry.cashboxId = cashboxId;
    entry.bankAccountId = bankAccountId;
    entry.meta = {
      ...entry.meta,
      cashboxId,
      bankAccountId,
      settlementId,
      entityId: settlementId,
      vesselInferred: true,
    };
  };

  const entries: LedgerEntry[] = [];
  const isPostableInvoice = (row: { status?: string | null }) => {
    const st = String(row.status ?? "")
      .trim()
      .toLowerCase();
    return st !== "draft" && st !== "cancelled";
  };
  const salesInvoices = salesRes.error
    ? []
    : ((salesRes.data ?? []) as unknown as PurchasePaidRow[]).filter(isPostableInvoice);
  const collectionPayments = paymentsRes.error
    ? []
    : ((paymentsRes.data ?? []) as unknown as CustomerPaymentRow[]);
  const purchaseInvoices = purchasesRes.error
    ? []
    : ((purchasesRes.data ?? []) as unknown as PurchasePaidRow[]).filter(isPostableInvoice);

  /*
   * مستندات مجلوبة لأن رأسها يحمل الوعاء لكن لها سطور تقسيم في أوعية أخرى فقط:
   * لا يُعرض مبلغ رأسها على هذا الوعاء (وإلا ظهر المبلغ كاملًا على وعاء واحد).
   */
  const salesSplitElsewhere = new Set<string>();
  const paymentsSplitElsewhere = new Set<string>();
  const purchasesSplitElsewhere = new Set<string>();

  if (completesSplitParents) {
    const salesSplitRows = (salesSplitsRes.error ? [] : (salesSplitsRes.data ?? [])) as Array<{
      invoice_id: string | null;
    }>;
    const paymentSplitRows = (
      customerSplitsRes.error ? [] : (customerSplitsRes.data ?? [])
    ) as Array<{ payment_id: string | null }>;
    const purchaseSplitRows = (
      purchaseSplitsRes.error ? [] : (purchaseSplitsRes.data ?? [])
    ) as Array<{ document_id: string | null }>;

    const salesSelect = salesHasCurrencyCols
      ? "id, invoice_number, customer_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, base_currency_code, walk_in_name, customers(name)"
      : "id, invoice_number, customer_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, walk_in_name, customers(name)";
    const paymentsSelect =
      "id, customer_id, invoice_id, amount, payment_method, payment_date, note, created_at, cashbox_id, bank_account_id, payment_method_id, transaction_type, receipt_number, currency_code, exchange_rate, original_amount, customers(name)";
    const purchasesSelect = purchasesHasCurrencyCols
      ? "id, invoice_number, supplier_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, currency_code, exchange_rate, base_currency_code, walk_in_name, suppliers(name)"
      : "id, invoice_number, supplier_id, total, paid, payment_method, status, created_at, cashbox_id, bank_account_id, payment_method_id, walk_in_name, suppliers(name)";

    const [
      missingSales,
      missingPayments,
      missingPurchases,
      salesSplitOwners,
      paymentSplitOwners,
      purchaseSplitOwners,
    ] = await Promise.all([
      queryByIdChunks<PurchasePaidRow>(
        salesRes.error
          ? []
          : missingSplitParentIds(
              salesInvoices.map((r) => r.id),
              salesSplitRows.map((r) => r.invoice_id),
            ),
        (ids) => (supabase as any).from("sales_invoices").select(salesSelect).in("id", ids),
      ),
      queryByIdChunks<CustomerPaymentRow>(
        paymentsRes.error
          ? []
          : missingSplitParentIds(
              collectionPayments.map((r) => r.id),
              paymentSplitRows.map((r) => r.payment_id),
            ),
        (ids) => (supabase as any).from("customer_payments").select(paymentsSelect).in("id", ids),
      ),
      queryByIdChunks<PurchasePaidRow>(
        purchasesRes.error
          ? []
          : missingSplitParentIds(
              purchaseInvoices.map((r) => r.id),
              purchaseSplitRows.map((r) => r.document_id),
            ),
        (ids) => (supabase as any).from("purchase_invoices").select(purchasesSelect).in("id", ids),
      ),
      queryByIdChunks<{ invoice_id: string | null }>(
        parentsWithoutScopedSplits(
          salesInvoices.map((r) => r.id),
          salesSplitRows.map((r) => r.invoice_id),
        ),
        (ids) =>
          (supabase as any)
            .from("customer_payment_splits")
            .select("invoice_id")
            .is("payment_id", null)
            .in("invoice_id", ids),
      ),
      queryByIdChunks<{ payment_id: string | null }>(
        parentsWithoutScopedSplits(
          collectionPayments.map((r) => r.id),
          paymentSplitRows.map((r) => r.payment_id),
        ),
        (ids) =>
          (supabase as any)
            .from("customer_payment_splits")
            .select("payment_id")
            .in("payment_id", ids),
      ),
      queryByIdChunks<{ document_id: string | null }>(
        parentsWithoutScopedSplits(
          purchaseInvoices.map((r) => r.id),
          purchaseSplitRows.map((r) => r.document_id),
        ),
        (ids) =>
          (supabase as any)
            .from("payment_splits")
            .select("document_id")
            .eq("document_type", "purchase_invoice")
            .in("document_id", ids),
      ),
    ]);

    const completion = summarizeCashSources(
      [
        { key: "sales_invoices(split)", result: missingSales, core: true },
        { key: "customer_payments(split)", result: missingPayments, core: true },
        { key: "purchase_invoices(split)", result: missingPurchases, core: true },
        { key: "customer_payment_splits(sale)", result: salesSplitOwners, core: true },
        { key: "customer_payment_splits(payment)", result: paymentSplitOwners, core: true },
        { key: "payment_splits(purchase)", result: purchaseSplitOwners, core: true },
      ],
      lang,
    );
    failedSources.push(...completion.failures);
    warnings.push(...completion.warnings);

    salesInvoices.push(...missingSales.data.filter(isPostableInvoice));
    collectionPayments.push(...missingPayments.data);
    purchaseInvoices.push(...missingPurchases.data.filter(isPostableInvoice));
    for (const row of salesSplitOwners.data)
      if (row.invoice_id) salesSplitElsewhere.add(row.invoice_id);
    for (const row of paymentSplitOwners.data)
      if (row.payment_id) paymentsSplitElsewhere.add(row.payment_id);
    for (const row of purchaseSplitOwners.data)
      if (row.document_id) purchasesSplitElsewhere.add(row.document_id);
  }

  const customerPaymentSplits = customerSplitsRes.error
    ? []
    : (
        (customerSplitsRes.data ?? []) as unknown as Array<
          CustomerPaymentSplitRow & {
            id: string;
            payment_id: string | null;
            invoice_id: string | null;
            occurred_at: string;
          }
        >
      ).filter((split) => split.payment_id !== null);

  // الإصلاح الحرج: قراءة تقسيمات فواتير البيع من salesSplitsRes.data مباشرة بدل customerSplitsRes!
  const salesPaymentSplits = salesSplitsRes.error
    ? []
    : (
        (salesSplitsRes.data ?? []) as unknown as Array<
          CustomerPaymentSplitRow & {
            id: string;
            payment_id: string | null;
            invoice_id: string | null;
            occurred_at: string;
          }
        >
      ).filter((split) => split.payment_id === null && split.invoice_id !== null);

  const purchasePaymentSplits = purchaseSplitsRes.error
    ? []
    : ((purchaseSplitsRes.data ?? []) as unknown as Array<
        CustomerPaymentSplitRow & {
          id: string;
          document_id: string;
          occurred_at: string;
          reference: string | null;
        }
      >);

  const detailedPaymentIds = new Set(
    customerPaymentSplits
      .map((split) => split.payment_id)
      .filter((id): id is string => Boolean(id)),
  );
  /*
   * احتساب الخصومات اللاحقة على فواتير البيع والمشتريات غير المجزأة (دون فلترة بالوعاء!)
   * حتى لا يُعاد إظهار نقد وهمي من مرتجع مسوّى على الحساب، ولا يُضاعَف سداد لاحق
   * عبر وعاء آخر (سند مخصص أو مجزأ) داخل حصة هذا الوعاء من الفاتورة.
   */
  const salesIdsWithSplits = new Set(
    salesPaymentSplits.map((s) => s.invoice_id).filter((id): id is string => Boolean(id)),
  );
  const nonSplitSaleIds = salesInvoices
    .filter((inv) => !salesIdsWithSplits.has(inv.id) && !salesSplitElsewhere.has(inv.id))
    .map((inv) => inv.id);
  const purchaseIdsWithSplits = new Set(
    purchasePaymentSplits.map((s) => s.document_id).filter((id): id is string => Boolean(id)),
  );
  const nonSplitPurchaseIds = purchaseInvoices
    .filter((inv) => !purchaseIdsWithSplits.has(inv.id) && !purchasesSplitElsewhere.has(inv.id))
    .map((inv) => inv.id);

  const [
    salesAllocationsRes,
    salesDirectPaymentsRes,
    salesInvoiceReturnsRes,
    purchaseAllocationsRes,
    purchaseInvoiceReturnsRes,
  ] = await Promise.all([
    queryByIdChunks<{ invoice_id: string | null; payment_id: string | null; amount: number | null }>(
      nonSplitSaleIds,
      (ids) =>
        (supabase as any)
          .from("customer_payment_allocations")
          .select("invoice_id, payment_id, amount")
          .in("invoice_id", ids),
    ),
    queryByIdChunks<{ id: string; invoice_id: string | null; amount: number | null }>(
      nonSplitSaleIds,
      (ids) =>
        (supabase as any)
          .from("customer_payments")
          .select("id, invoice_id, amount")
          .in("invoice_id", ids),
    ),
    queryByIdChunks<{
      invoice_id: string | null;
      party_settled_amount?: number | null;
      cash_refund_amount?: number | null;
      total?: number | null;
      refund_method?: string | null;
    }>(nonSplitSaleIds, async (ids) => {
      const r = await (supabase as any)
        .from("sales_returns")
        .select("invoice_id, party_settled_amount, cash_refund_amount, total, refund_method")
        .in("invoice_id", ids);
      if (r?.error && isMissingCol(r.error)) {
        return (supabase as any)
          .from("sales_returns")
          .select("invoice_id, total, refund_method")
          .in("invoice_id", ids);
      }
      return r;
    }),
    queryByIdChunks<{ invoice_id: string | null; payment_id: string | null; amount: number | null }>(
      nonSplitPurchaseIds,
      async (ids) => {
        const r = await (supabase as any)
          .from("supplier_payment_allocations")
          .select("invoice_id, payment_id, amount")
          .in("invoice_id", ids);
        if (
          r?.error &&
          /supplier_payment_allocations|does not exist|schema cache/i.test(
            String(r.error.message ?? ""),
          )
        ) {
          return { data: [], error: null };
        }
        return r;
      },
    ),
    queryByIdChunks<{
      invoice_id: string | null;
      party_settled_amount?: number | null;
      cash_refund_amount?: number | null;
      total?: number | null;
      refund_method?: string | null;
    }>(nonSplitPurchaseIds, async (ids) => {
      const r = await (supabase as any)
        .from("purchase_returns")
        .select("invoice_id, party_settled_amount, cash_refund_amount, total, refund_method")
        .in("invoice_id", ids);
      if (r?.error && isMissingCol(r.error)) {
        return (supabase as any)
          .from("purchase_returns")
          .select("invoice_id, total, refund_method")
          .in("invoice_id", ids);
      }
      return r;
    }),
  ]);

  const deductionHealth = summarizeCashSources(
    [
      { key: "customer_payment_allocations", result: salesAllocationsRes, core: false },
      { key: "customer_payments(invoice)", result: salesDirectPaymentsRes, core: false },
      { key: "sales_returns(deduction)", result: salesInvoiceReturnsRes, core: false },
      { key: "supplier_payment_allocations", result: purchaseAllocationsRes, core: false },
      { key: "purchase_returns(deduction)", result: purchaseInvoiceReturnsRes, core: false },
    ],
    lang,
  );
  failedSources.push(...deductionHealth.failures);
  warnings.push(...deductionHealth.warnings);

  const salesAllocByInvoice = new Map<string, number>();
  const allocatedPaymentIdsBySale = new Map<string, Set<string>>();
  for (const alloc of salesAllocationsRes.data) {
    if (!alloc.invoice_id) continue;
    salesAllocByInvoice.set(
      alloc.invoice_id,
      round2((salesAllocByInvoice.get(alloc.invoice_id) ?? 0) + Number(alloc.amount ?? 0)),
    );
    if (alloc.payment_id) {
      const set = allocatedPaymentIdsBySale.get(alloc.invoice_id) ?? new Set<string>();
      set.add(alloc.payment_id);
      allocatedPaymentIdsBySale.set(alloc.invoice_id, set);
    }
  }
  const salesDirectByInvoice = new Map<string, number>();
  for (const payment of salesDirectPaymentsRes.data) {
    if (!payment.invoice_id) continue;
    // منع الخصم المزدوج: الدفعة الموجودة في جدول التخصيصات خُصمت بالفعل بمبلغ تخصيصها الدقيق.
    if (allocatedPaymentIdsBySale.get(payment.invoice_id)?.has(payment.id)) continue;
    salesDirectByInvoice.set(
      payment.invoice_id,
      round2((salesDirectByInvoice.get(payment.invoice_id) ?? 0) + Number(payment.amount ?? 0)),
    );
  }
  const salesNonCashReturnsByInvoice = new Map<string, number>();
  for (const ret of salesInvoiceReturnsRes.data) {
    if (!ret.invoice_id) continue;
    const settled = resolveNonCashReturnSettlement(ret);
    if (settled <= 0) continue;
    salesNonCashReturnsByInvoice.set(
      ret.invoice_id,
      round2((salesNonCashReturnsByInvoice.get(ret.invoice_id) ?? 0) + settled),
    );
  }

  const purchaseAllocByInvoice = new Map<string, number>();
  for (const alloc of purchaseAllocationsRes.data) {
    if (!alloc.invoice_id) continue;
    purchaseAllocByInvoice.set(
      alloc.invoice_id,
      round2((purchaseAllocByInvoice.get(alloc.invoice_id) ?? 0) + Number(alloc.amount ?? 0)),
    );
  }
  const purchaseNonCashReturnsByInvoice = new Map<string, number>();
  for (const ret of purchaseInvoiceReturnsRes.data) {
    if (!ret.invoice_id) continue;
    const settled = resolveNonCashReturnSettlement(ret);
    if (settled <= 0) continue;
    purchaseNonCashReturnsByInvoice.set(
      ret.invoice_id,
      round2((purchaseNonCashReturnsByInvoice.get(ret.invoice_id) ?? 0) + settled),
    );
  }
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
          original_amount: resolveOriginalAmountForEntry({
            baseAmount: Number(split.amount ?? 0),
            originalAmount: split.original_amount,
            exchangeRate: split.exchange_rate ?? row.exchange_rate,
            currencyCode: split.currency_code ?? row.currency_code,
          }),
        };
        const entry = customerPaymentToCashEntry(splitRow, lang);
        entry.id = `cp-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference_no ?? entry.reference;
        entry.meta = { ...entry.meta, paymentSplit: true };
        entries.push(entry);
      }
      continue;
    }
    if (paymentsSplitElsewhere.has(row.id)) continue;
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
          base_currency_code: invoice.base_currency_code ?? null,
          original_amount: resolveOriginalAmountForEntry({
            baseAmount: Number(split.amount ?? 0),
            originalAmount: split.original_amount,
            exchangeRate: split.exchange_rate ?? invoice.exchange_rate,
            currencyCode: split.currency_code ?? invoice.currency_code,
            baseCurrencyCode: invoice.base_currency_code,
          }),
        };
        const entry = customerInvoicePaymentToCashEntry(splitRow, lang);
        if (!entry) continue;
        entry.id = `sale-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference_no || invoice.invoice_number;
        entry.sourceKind = "derived";
        entry.meta = {
          ...entry.meta,
          entitySource: "sales_invoice_payment_split",
          paymentSplit: true,
        };
        entries.push(entry);
      }
      continue;
    }
    if (salesSplitElsewhere.has(invoice.id)) continue;
    const originalSalePaid = resolveOriginalInvoiceCashPaid(invoice.paid, {
      subsequentAllocatedPayments: salesAllocByInvoice.get(invoice.id) ?? 0,
      subsequentDirectPayments: salesDirectByInvoice.get(invoice.id) ?? 0,
      nonCashReturnSettlements: salesNonCashReturnsByInvoice.get(invoice.id) ?? 0,
    });
    const entry = customerInvoicePaymentToCashEntry({ ...invoice, paid: originalSalePaid }, lang);
    if (entry) {
      entry.sourceKind = "derived";
      entries.push(entry);
    }
  }
  const purchaseSplitsByInvoice = purchasePaymentSplits.reduce((groups, split) => {
    const current = groups.get(split.document_id) ?? [];
    current.push(split);
    groups.set(split.document_id, current);
    return groups;
  }, new Map<string, typeof purchasePaymentSplits>());

  for (const invoice of purchaseInvoices) {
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
          base_currency_code: invoice.base_currency_code ?? null,
          original_amount: resolveOriginalAmountForEntry({
            baseAmount: Number(split.amount ?? 0),
            originalAmount: split.original_amount,
            exchangeRate: split.exchange_rate ?? invoice.exchange_rate,
            currencyCode: split.currency_code ?? invoice.currency_code,
            baseCurrencyCode: invoice.base_currency_code,
          }),
        };
        const entry = supplierPaymentToCashEntry(splitRow, lang);
        if (!entry) continue;
        entry.id = `purchase-split:${split.id}`;
        entry.occurredAt = split.occurred_at;
        entry.reference = split.reference || invoice.invoice_number;
        entry.sourceKind = "derived";
        entry.meta = { ...entry.meta, paymentSplit: true };
        entries.push(entry);
      }
      continue;
    }
    if (purchasesSplitElsewhere.has(invoice.id)) continue;
    const originalPurchasePaid = resolveOriginalInvoiceCashPaid(invoice.paid, {
      subsequentAllocatedPayments: purchaseAllocByInvoice.get(invoice.id) ?? 0,
      nonCashReturnSettlements: purchaseNonCashReturnsByInvoice.get(invoice.id) ?? 0,
    });
    const entry = supplierPaymentToCashEntry({ ...invoice, paid: originalPurchasePaid }, lang);
    if (!entry) continue;
    entry.sourceKind = "derived";
    entries.push(entry);
  }
  for (const row of (supplierPaymentsRes?.error
    ? []
    : (supplierPaymentsRes?.data ?? [])) as unknown as SupplierPaymentRow[]) {
    const entry = supplierVoucherToCashEntry(row, lang);
    if (!entry) continue;
    entry.sourceKind = "derived";
    entries.push(entry);
  }
  for (const row of (supplierRefundsRes?.error
    ? []
    : (supplierRefundsRes?.data ?? [])) as unknown as SupplierRefundRow[]) {
    const entry = supplierRefundToCashEntry(row, lang);
    if (!entry) continue;
    entry.sourceKind = "derived";
    entries.push(entry);
  }
  for (const row of (ownerDrawingsRes?.error
    ? []
    : (ownerDrawingsRes?.data ?? [])) as unknown as OwnerDrawingCashRow[]) {
    const entry = ownerDrawingToCashEntry(row, lang);
    if (entry) entries.push(entry);
  }
  for (const row of (treasuryVouchersRes?.error
    ? []
    : (treasuryVouchersRes?.data ?? [])) as unknown as TreasuryVoucherRow[]) {
    const entry = treasuryVoucherToCashEntry(row, lang);
    if (!entry) continue;
    entry.sourceKind = "derived";
    entries.push(entry);
  }
  if (!salesReturnsRes?.error) {
    for (const row of (salesReturnsRes?.data ?? []) as unknown as ReturnCashRow[]) {
      const entry = salesReturnToCashEntry(row, lang);
      if (entry) entries.push(entry);
    }
  }
  if (!purchaseReturnsRes?.error) {
    for (const row of (purchaseReturnsRes?.data ?? []) as unknown as ReturnCashRow[]) {
      const entry = purchaseReturnToCashEntry(row, lang);
      if (entry) entries.push(entry);
    }
  }
  if (!treasuryTransfersRes?.error) {
    const cashboxLookup = (cashboxesRes.data ?? []) as Array<{ id: string; name_ar: string }>;
    const bankLookup = (bankAccountsRes.data ?? []) as Array<{ id: string; name_ar: string }>;
    const vesselName = (cashboxId: string | null, bankAccountId: string | null) => {
      if (cashboxId) {
        return (
          cashboxLookup.find((c) => c.id === cashboxId)?.name_ar ??
          (lang === "ar" ? "صندوق" : "Cashbox")
        );
      }
      return (
        bankLookup.find((b) => b.id === bankAccountId)?.name_ar ??
        (lang === "ar" ? "حساب بنكي / محفظة" : "Bank / wallet")
      );
    };
    const baseCurrencyCode =
      String((companySettingsRes?.data as { currency?: string | null } | null)?.currency ?? "")
        .trim()
        .toUpperCase() || null;
    for (const row of (treasuryTransfersRes?.data ?? []) as unknown as TreasuryTransferRow[]) {
      const sides = treasuryTransferToCashEntries(
        row,
        lang,
        {
          from: vesselName(row.from_cashbox_id, row.from_bank_account_id),
          to: vesselName(row.to_cashbox_id, row.to_bank_account_id),
        },
        baseCurrencyCode,
      );
      for (const side of sides) {
        // عمولة التحويل تدفق خارج حقيقي حتى في التقرير المجمّع؛ أما طرفا التحويل فمعلوماتيان في المجمّع.
        const isFee = Boolean(side.meta?.isTransferFee);
        side.sourceKind = target.kind === "all" && !isFee ? "informational" : "derived";
        entries.push(side);
      }
    }
  }
  for (const row of legacyRows) {
    if (bridgedLegacyIds.has(row.id)) continue;
    const categoryName = expenseCategoryNames.get(row.category_id ?? "");
    const entry = expenseToCashEntry(
      {
        ...row,
        expense_categories: categoryName ? { name: categoryName, name_ar: categoryName } : null,
      },
      lang,
    );
    assignRealVessel(entry);
    entry.sourceKind = "derived";
    entries.push(entry);
  }
  for (const row of (expensePaymentsRes.error
    ? []
    : (expensePaymentsRes.data ?? [])) as unknown as ExpensePaymentRow[]) {
    const entry = expensePaymentToCashEntry(row, lang);
    if (!entry) continue;
    entry.sourceKind = "derived";
    entries.push(entry);
  }

  const bankAccountsList = (bankAccountsRes.data ?? []) as Array<{
    id: string;
    name_ar: string;
    name_en?: string | null;
    account_id?: string | null;
    kind: string;
    is_active?: boolean | null;
  }>;
  const cashboxesList = (cashboxesRes.data ?? []) as Array<{
    id: string;
    name_ar: string;
    is_active?: boolean | null;
  }>;
  const accountsList = (accountsRes.data ?? []) as Array<{
    id: string;
    name_ar: string;
    code: string;
  }>;

  const walletAccountIds = new Set(
    bankAccountsList.filter((a) => a.kind === "WALLET").map((a) => a.id),
  );
  for (const entry of entries) {
    assignRealVessel(entry);
    if (entry.bankAccountId && walletAccountIds.has(entry.bankAccountId)) {
      entry.walletId = entry.bankAccountId;
    }
  }

  const resolveVesselKind = (settlementId: string): "cashbox" | "bank" | "wallet" => {
    if (settlementId.startsWith(`${CASH_ACCOUNT_PREFIX}cashbox:`)) return "cashbox";
    if (settlementId.startsWith(`${CASH_ACCOUNT_PREFIX}account:`)) {
      const accountId = settlementId.slice(`${CASH_ACCOUNT_PREFIX}account:`.length);
      return walletAccountIds.has(accountId) ? "wallet" : "bank";
    }
    return "cashbox";
  };

  const overdraftDeficits = annotateOverdraftCoverage(entries, lang, resolveVesselKind);

  const filteredEntries = entries.filter((entry) => {
    const settlementId = String(entry.meta?.settlementId ?? "");
    if (!settlementId && target.kind !== "all" && target.kind !== "unassigned") {
      return false;
    }
    if (target.kind === "all") return true;
    if (target.kind === "unassigned") return !settlementId;
    if (target.kind === "group") {
      if (target.id === "cash") {
        return settlementId.startsWith(`${CASH_ACCOUNT_PREFIX}cashbox:`);
      }
      const accountId = settlementId.startsWith(`${CASH_ACCOUNT_PREFIX}account:`)
        ? settlementId.slice(`${CASH_ACCOUNT_PREFIX}account:`.length)
        : "";
      const selectedKind = bankAccountsList.find((account) => account.id === accountId)?.kind;
      return target.id === "wallet" ? selectedKind === "WALLET" : selectedKind === "BANK";
    }
    return settlementId === treasuryEntityId(target.kind, target.id);
  });

  const selectedCashbox =
    target.kind === "cashbox" ? cashboxesList.find((item) => item.id === target.id) : null;
  const selectedBankAccount =
    target.kind === "account" ? bankAccountsList.find((item) => item.id === target.id) : null;
  const selectedLedgerAccount =
    target.kind === "account" && selectedBankAccount
      ? accountsList.find((item) => item.id === selectedBankAccount.account_id)
      : null;
  const selectedAccount =
    target.kind === "account" && !selectedBankAccount
      ? accountsList.find((item) => item.id === target.id)
      : null;
  const selectedGroupName =
    target.kind === "group"
      ? target.id === "wallet"
        ? lang === "ar"
          ? "المحافظ الإلكترونية"
          : "E-Wallet Account"
        : target.id === "cash"
          ? lang === "ar"
            ? "الصندوق الرئيسي"
            : "Main Cash Account"
          : lang === "ar"
            ? "حساب البنوك"
            : "Bank Account"
      : null;
  const inactiveSuffix =
    (selectedCashbox && selectedCashbox.is_active === false) ||
    (selectedBankAccount && selectedBankAccount.is_active === false)
      ? lang === "ar"
        ? " (غير نشط)"
        : " (inactive)"
      : "";
  const selectedName =
    selectedCashbox?.name_ar ??
    (selectedLedgerAccount?.name_ar
      ? `${selectedLedgerAccount.name_ar} (${selectedLedgerAccount.code})`
      : selectedBankAccount?.name_ar) ??
    selectedAccount?.name_ar ??
    selectedGroupName;
  const selectedKind = selectedBankAccount?.kind;
  const entityName = selectedName
    ? `${selectedName}${
        selectedKind === "WALLET" ? (lang === "ar" ? " — محفظة إلكترونية" : " — Wallet") : ""
      }${inactiveSuffix}`
    : target.kind === "group"
      ? selectedGroupName!
      : lang === "ar"
        ? "وعاء غير معروف أو محذوف"
        : "Unknown or deleted vessel";

  const collections = round2(
    filteredEntries
      .filter(
        (row) =>
          row.debit > 0 &&
          row.referenceType !== "treasury_transfer" &&
          row.referenceType !== "purchase_return" &&
          row.referenceType !== "supplier_refund",
      )
      .reduce((sum, row) => sum + row.debit, 0),
  );
  const supplierPayments = round2(
    filteredEntries
      .filter(
        (row) =>
          row.referenceType === "supplier_payment" || row.referenceType === "purchase_invoice",
      )
      .reduce((sum, row) => sum + row.credit, 0),
  );
  const salesRefunds = round2(
    filteredEntries
      .filter(
        (row) =>
          row.referenceType === "sales_return" ||
          (row.referenceType === "customer_payment" && Boolean(row.meta?.isRefund)),
      )
      .reduce((sum, row) => sum + row.credit, 0),
  );
  const purchaseRefunds = round2(
    filteredEntries
      .filter(
        (row) => row.referenceType === "purchase_return" || row.referenceType === "supplier_refund",
      )
      .reduce((sum, row) => sum + row.debit, 0),
  );
  const expenses = round2(
    filteredEntries
      .filter(
        (row) =>
          row.referenceType === "expense" ||
          row.referenceType === "expense_payment" ||
          (row.referenceType === "treasury_voucher" && row.credit > 0) ||
          (row.referenceType === "treasury_transfer" && Boolean(row.meta?.isTransferFee)),
      )
      .reduce((sum, row) => sum + row.credit, 0),
  );
  const ownerDrawings = round2(
    filteredEntries
      .filter((row) => row.referenceType === "owner_drawing")
      .reduce((sum, row) => sum + row.credit, 0),
  );
  const transfersIn = round2(
    filteredEntries
      .filter((row) => row.referenceType === "treasury_transfer" && row.debit > 0)
      .reduce((sum, row) => sum + row.debit, 0),
  );
  const transfersOut = round2(
    filteredEntries
      .filter(
        (row) =>
          row.referenceType === "treasury_transfer" &&
          row.credit > 0 &&
          !row.meta?.isTransferFee,
      )
      .reduce((sum, row) => sum + row.credit, 0),
  );

  return {
    entity: {
      id: entityId,
      type: "cash",
      name:
        target.kind === "all"
          ? lang === "ar"
            ? "كل الأوعية (تقرير مجمّع)"
            : "All vessels (consolidated report)"
          : target.kind === "unassigned"
            ? lang === "ar"
              ? "غير مسند (بدون وعاء)"
              : "Unassigned (no vessel)"
            : entityName,
      phone: null,
      email: null,
      address: null,
      creditLimit: null,
      cachedBalance: null,
      treasuryKind:
        target.kind === "all"
          ? "all"
          : target.kind === "unassigned"
            ? "unassigned"
            : target.kind === "cashbox"
              ? "cashbox"
              : target.kind === "group"
                ? target.id === "cash"
                  ? "cashbox"
                  : target.id === "wallet"
                    ? "wallet"
                    : "bank"
                : selectedKind === "WALLET"
                  ? "wallet"
                  : "bank",
    },
    entries: filteredEntries,
    cachedBalance: null,
    target,
    partialData: warnings.length > 0,
    warnings,
    failedSources,
    balancesIncomplete: failedSources.some((source) => source.affectsBalances),
    overdraftDeficits: Object.fromEntries(overdraftDeficits),
    breakdown: {
      collections,
      supplierPayments,
      expenses,
      ownerDrawings,
      salesRefunds,
      purchaseRefunds,
      transfersIn,
      transfersOut,
    },
  };
}
