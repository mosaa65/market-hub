/**
 * payment-rules.ts — قواعد الدفع المشتركة، بلا React وبلا DOM.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHY A SEPARATE MODULE FROM THE PANEL
 * ════════════════════════════════════════════════════════════════════════════
 * The arithmetic is the part that must be identical on every screen, and the
 * part worth testing without a browser. `usePaymentPanel` is a thin React
 * wrapper around `resolvePayment`, and the tests import this file directly.
 *
 * Every branch here mirrors a rule the database also enforces, so the operator
 * sees the same sentence the server would have raised:
 *
 *   create_sale          "A customer is required when the sale has an unpaid amount"
 *   create_sale  (P1-6)  "The system cash customer cannot carry credit"
 *   create_sale          "Credit limit exceeded: current balance …, limit …"
 *   post_sales_invoice   "a payment cannot exceed the invoice"
 */

import {
  getPaymentMethodDefinition,
  requiresPaymentReference,
  type PaymentMethodDefinition,
} from "./payment-methods";

export interface PaymentCustomer {
  id: string;
  name: string;
  balance?: number | null;
  credit_limit?: number | null;
  /** `customers.is_system` — the seeded cash customer, which must never owe. */
  is_system?: boolean | null;
}

export type PaymentBlockingReason =
  | "overpaid"
  | "credit_method_requires_zero_paid"
  | "customer_required_for_credit"
  | "credit_customer_locked"
  | "credit_limit"
  | "split_invalid_amount"
  | "split_duplicate_method"
  | "split_requires_two_methods"
  | "split_unallocated"
  | "customer_credit_unavailable"
  | "customer_credit_exceeded";

export interface PaymentResolution {
  definition: PaymentMethodDefinition | undefined;
  isCredit: boolean;
  isCash: boolean;
  total: number;
  paid: number;
  advanceApplied: number;
  remaining: number;
  /** Cash handed over above the total. */
  change: number;
  isOverpaid: boolean;
  isPaidEmpty: boolean;
  needsReference: boolean;
  customer: PaymentCustomer | undefined;
  isSystemCustomer: boolean;
  debtOnSystemCustomer: boolean;
  debtWithoutCustomer: boolean;
  exceedsCreditLimit: boolean;
  projectedBalance: number;
  creditLimit: number | null;
  /** Customer balance before the edit (edits of the same customer only). */
  balanceBeforeEdit: number | null;
  /** Remaining > 0 on a customer that may carry it. */
  booksAsDebt: boolean;
  /** Answer already rounded to the fils/piaster the ledger stores. */
  payable: boolean;
  blockingReason: PaymentBlockingReason | null;
}

export interface SplitPaymentResolutionLine {
  /** Catalogue id, so two institutions sharing a legacy value stay distinct. */
  methodId: string;
  /** A stored tender value, "credit", or the split-only "customer_credit". */
  legacyValue: string;
  amount: number;
}

export interface SplitPaymentResolution extends PaymentResolution {
  /** Money received through real treasury channels, before held credit. */
  tenderPaid: number;
  /** Explicitly allocated to آجل على الحساب. */
  deferred: number;
  /** Sum of every visible row, including customer credit and deferred rows. */
  allocated: number;
  /** Part of the invoice not assigned to any visible row. */
  unallocated: number;
  availableCustomerCredit: number;
  splitMethodCount: number;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/** Final customer ledger balance after applying held credit and booking any remainder as debt. */
export function projectCustomerBalance(
  currentBalance: number,
  advanceApplied: number,
  remainingDebt: number,
): number {
  return roundMoney(currentBalance + advanceApplied + remainingDebt);
}

/**
 * What an invoice being EDITED already put on its customer's ledger.
 *
 * The balance loaded from `customers` still contains the old version of the
 * invoice. Without this baseline an edit would count that debt twice (old
 * version + new version), and a customer sitting at their credit limit could
 * not even REDUCE what they owe. The server reverses the old ledger rows
 * before it checks the limit; this mirrors that on screen.
 */
export interface PaymentEditBaseline {
  /** Customer the original invoice was booked to (null for walk-in). */
  customerId: string | null;
  /** Net debit (debit − credit) the original invoice left on that customer. */
  ledgerDebit: number;
}

export interface ResolvePaymentInput {
  total: number;
  /** Catalogue id (e.g. "kuraimi_bank") or a residual ENUM value. */
  method: string;
  /** What the operator typed. Empty means "not decided yet". */
  paidRaw: string;
  customerId: string | null | undefined;
  customers?: PaymentCustomer[];
  /** Explicit split rows; omitted by legacy callers, which keep automatic settlement. */
  splitLines?: readonly SplitPaymentResolutionLine[];
  /** Purchases defer to a supplier, so they do not require a customer record. */
  allowDeferredWithoutCustomer?: boolean;
  /** Set only while editing a posted invoice. */
  editBaseline?: PaymentEditBaseline | null;
}

/**
 * Credit-limit rule shared by sale creation and invoice edits.
 *
 *   • No limit (null / ≤ 0)            → always allowed.
 *   • Projected balance within limit   → allowed.
 *   • Edit that does not RAISE what the customer owes compared with before the
 *     edit (same customer, projected ≤ balance before the edit) → allowed even
 *     when the customer is already over the limit: reducing or keeping a debt
 *     can never be what the limit is protecting against.
 *   • Anything else                    → blocked.
 */
export function creditLimitAllows({
  projectedBalance,
  creditLimit,
  balanceBeforeEdit,
}: {
  projectedBalance: number;
  creditLimit: number | null;
  /** The customer's balance before the edit, when editing an invoice of THIS customer. */
  balanceBeforeEdit?: number | null;
}): boolean {
  if (creditLimit === null || creditLimit <= 0) return true;
  if (projectedBalance <= creditLimit + 0.005) return true;
  if (balanceBeforeEdit !== null && balanceBeforeEdit !== undefined) {
    return projectedBalance <= roundMoney(balanceBeforeEdit) + 0.005;
  }
  return false;
}

export function resolvePaidAmount(
  total: number,
  method: string,
  paidRaw: string,
  paidManuallyEdited: boolean,
): number {
  const totalN = Math.max(0, roundMoney(total));
  if (method === "credit") return 0;
  if (!paidManuallyEdited) return totalN;

  const trimmed = paidRaw.trim();
  if (trimmed === "") return 0;
  const typed = Number(trimmed);
  return Math.max(0, Number.isFinite(typed) ? typed : 0);
}

interface CustomerResolutionContext {
  customer: PaymentCustomer | undefined;
  balanceBeforeEdit: number | null;
}

function resolveCustomerContext(
  customerId: string | null | undefined,
  customers: PaymentCustomer[] | undefined,
  editBaseline: PaymentEditBaseline | null | undefined,
): CustomerResolutionContext {
  const listedCustomer = customers?.find((c) => c.id === customerId);
  // While editing, remove what the ORIGINAL invoice put on this customer so the
  // balance is the one the server sees after reversing the old version.
  const editsOwnCustomer = Boolean(
    editBaseline && listedCustomer && editBaseline.customerId === listedCustomer.id,
  );
  const balanceBeforeEdit = editsOwnCustomer
    ? roundMoney(Number(listedCustomer?.balance ?? 0))
    : null;
  const customer =
    listedCustomer && editsOwnCustomer
      ? {
          ...listedCustomer,
          balance: roundMoney(
            Number(listedCustomer.balance ?? 0) - Number(editBaseline?.ledgerDebit ?? 0),
          ),
        }
      : listedCustomer;
  return { customer, balanceBeforeEdit };
}

/**
 * Resolve the explicit allocation shown by the split-payment editor.
 *
 * Unlike an ordinary deferred sale, nothing is inferred here: held customer
 * credit is used only when its row exists, and an unpaid amount must have an
 * explicit آجل على الحساب row. This makes the screen and the posting payload
 * describe the same transaction, including credit-only-plus-customer-credit
 * sales that have no treasury tender at all.
 */
export function resolveSplitPayment({
  total,
  customerId,
  customers,
  splitLines = [],
  allowDeferredWithoutCustomer = false,
  editBaseline,
}: ResolvePaymentInput): SplitPaymentResolution {
  const definition = getPaymentMethodDefinition("split");
  const totalN = Math.max(0, roundMoney(total));
  const { customer, balanceBeforeEdit } = resolveCustomerContext(
    customerId,
    customers,
    editBaseline,
  );
  const lines = splitLines.map((line) => ({
    ...line,
    amount: Number.isFinite(Number(line.amount)) ? roundMoney(Number(line.amount)) : 0,
  }));
  const invalidAmount = lines.length === 0 || lines.some((line) => line.amount <= 0);
  const ids = lines.map((line) => line.methodId).filter(Boolean);
  const duplicateMethod = new Set(ids).size !== ids.length || ids.length !== lines.length;
  const tenderPaid = roundMoney(
    lines
      .filter((line) => !["credit", "customer_credit"].includes(line.legacyValue))
      .reduce((sum, line) => sum + Math.max(0, line.amount), 0),
  );
  const advanceApplied = roundMoney(
    lines
      .filter((line) => line.legacyValue === "customer_credit")
      .reduce((sum, line) => sum + Math.max(0, line.amount), 0),
  );
  const deferred = roundMoney(
    lines
      .filter((line) => line.legacyValue === "credit")
      .reduce((sum, line) => sum + Math.max(0, line.amount), 0),
  );
  const allocated = roundMoney(tenderPaid + advanceApplied + deferred);
  const unallocated = Math.max(0, roundMoney(totalN - allocated));
  const isOverpaid = allocated > totalN + 0.005;
  const paid = roundMoney(tenderPaid + advanceApplied);
  const remaining = Math.max(0, roundMoney(totalN - paid));
  const availableCustomerCredit = Math.max(0, roundMoney(-Number(customer?.balance ?? 0)));
  const splitMethodCount = new Set(ids).size;
  const isSystemCustomer = Boolean(customer?.is_system);
  const requiresCustomer = advanceApplied > 0 || (deferred > 0 && !allowDeferredWithoutCustomer);
  const debtWithoutCustomer = requiresCustomer && !customer;
  const debtOnSystemCustomer = requiresCustomer && isSystemCustomer;
  const customerCreditUnavailable = advanceApplied > 0 && availableCustomerCredit <= 0;
  const customerCreditExceeded = advanceApplied > availableCustomerCredit + 0.005;
  const projectedBalance = projectCustomerBalance(
    Number(customer?.balance ?? 0),
    advanceApplied,
    deferred,
  );
  const rawLimit = customer?.credit_limit;
  const creditLimit =
    rawLimit === null || rawLimit === undefined || Number(rawLimit) <= 0 ? null : Number(rawLimit);
  const exceedsCreditLimit =
    deferred > 0 &&
    !debtOnSystemCustomer &&
    !creditLimitAllows({ projectedBalance, creditLimit, balanceBeforeEdit });

  const blockingReason: PaymentBlockingReason | null = invalidAmount
    ? "split_invalid_amount"
    : duplicateMethod
      ? "split_duplicate_method"
      : splitMethodCount < 2
        ? "split_requires_two_methods"
        : debtWithoutCustomer
          ? "customer_required_for_credit"
          : debtOnSystemCustomer
            ? "credit_customer_locked"
            : customerCreditUnavailable || customerCreditExceeded
              ? customerCreditExceeded
                ? "customer_credit_exceeded"
                : "customer_credit_unavailable"
              : isOverpaid
                ? "overpaid"
                : unallocated > 0
                  ? "split_unallocated"
                  : exceedsCreditLimit
                    ? "credit_limit"
                    : null;

  return {
    definition,
    isCredit: false,
    isCash: false,
    total: totalN,
    paid,
    advanceApplied,
    remaining,
    change: 0,
    isOverpaid,
    isPaidEmpty: allocated <= 0,
    needsReference: false,
    customer,
    isSystemCustomer,
    debtOnSystemCustomer,
    debtWithoutCustomer,
    exceedsCreditLimit,
    projectedBalance,
    creditLimit,
    balanceBeforeEdit,
    booksAsDebt: deferred > 0 && Boolean(customer) && !isSystemCustomer,
    payable: blockingReason === null,
    blockingReason,
    tenderPaid,
    deferred,
    allocated,
    unallocated,
    availableCustomerCredit,
    splitMethodCount,
  };
}

export function resolvePayment(
  input: ResolvePaymentInput & {
    method: "split";
    splitLines: readonly SplitPaymentResolutionLine[];
  },
): SplitPaymentResolution;
export function resolvePayment(input: ResolvePaymentInput): PaymentResolution;
export function resolvePayment({
  total,
  method,
  paidRaw,
  customerId,
  customers,
  splitLines,
  allowDeferredWithoutCustomer,
  editBaseline,
}: ResolvePaymentInput): PaymentResolution {
  if (method === "split" && splitLines) {
    return resolveSplitPayment({
      total,
      method,
      paidRaw,
      customerId,
      customers,
      splitLines,
      allowDeferredWithoutCustomer,
      editBaseline,
    });
  }
  const definition = getPaymentMethodDefinition(method);
  const isCredit = Boolean(definition?.isCreditTerm) || method === "credit";
  const isCash = definition?.ledgerKind === "CASH" || method === "cash";
  const totalN = Math.max(0, roundMoney(total));
  const { customer, balanceBeforeEdit } = resolveCustomerContext(
    customerId,
    customers,
    editBaseline,
  );

  const isPaidEmpty = paidRaw.trim() === "";
  const typed = isPaidEmpty ? NaN : Number(paidRaw);
  const paidAmount = resolvePaidAmount(totalN, method, paidRaw, !isPaidEmpty);
  const creditMethodHasPayment = isCredit && !isPaidEmpty && Number.isFinite(typed) && typed > 0;

  // 1. A credit term collects nothing now. Anything else defaults to "paid in
  //    full" when the field is left empty — the counter's usual case.
  const cashPaid = isCredit ? 0 : Math.min(paidAmount, totalN);
  const availableAdvance = Math.max(0, -Number(customer?.balance ?? 0));
  const advanceApplied = roundMoney(Math.min(availableAdvance, totalN - cashPaid));
  const paid = roundMoney(cashPaid + advanceApplied);

  // 2. Above the total is CHANGE on cash, and an error on anything else.
  const overTender = !isCredit && !isPaidEmpty && Number.isFinite(typed) && typed > totalN;
  const change = isCash && overTender ? roundMoney(typed - totalN) : 0;
  const isOverpaid = overTender && !isCash;

  const remaining = Math.max(0, roundMoney(totalN - paid));

  const isSystemCustomer = Boolean(customer?.is_system);
  const debtWithoutCustomer = remaining > 0 && !customer;
  const debtOnSystemCustomer = remaining > 0 && isSystemCustomer;

  const projectedBalance = projectCustomerBalance(
    Number(customer?.balance ?? 0),
    advanceApplied,
    remaining,
  );
  const rawLimit = customer?.credit_limit;
  const creditLimit =
    rawLimit === null || rawLimit === undefined || Number(rawLimit) <= 0 ? null : Number(rawLimit);
  const exceedsCreditLimit =
    remaining > 0 &&
    !debtOnSystemCustomer &&
    !creditLimitAllows({ projectedBalance, creditLimit, balanceBeforeEdit });

  // 3. One reason at a time, in the order the operator can act on it.
  const blockingReason: PaymentBlockingReason | null = isOverpaid
    ? "overpaid"
    : creditMethodHasPayment
      ? "credit_method_requires_zero_paid"
      : debtWithoutCustomer
        ? "customer_required_for_credit"
        : debtOnSystemCustomer
          ? "credit_customer_locked"
          : exceedsCreditLimit
            ? "credit_limit"
            : null;

  return {
    definition,
    isCredit,
    isCash,
    total: totalN,
    paid,
    advanceApplied,
    remaining,
    change,
    isOverpaid,
    isPaidEmpty,
    needsReference: requiresPaymentReference(method),
    customer,
    isSystemCustomer,
    debtOnSystemCustomer,
    debtWithoutCustomer,
    exceedsCreditLimit,
    projectedBalance,
    creditLimit,
    balanceBeforeEdit,
    booksAsDebt: remaining > 0 && Boolean(customer) && !isSystemCustomer,
    payable: blockingReason === null,
    blockingReason,
  };
}
