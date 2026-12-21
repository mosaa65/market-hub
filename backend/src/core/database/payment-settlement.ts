/**
 * Explicit split-payment settlement shared by sales, milling and purchasing.
 *
 * Treasury rows contain real tenders only. customer_credit and credit are
 * allocation instructions: the former is applied through advance_applied, the
 * latter remains party debt. Legacy callers that send neither retain the old
 * automatic advance/remainder behavior.
 */
export const CUSTOMER_CREDIT_ALLOCATION = "customer_credit";
export const DEFERRED_ALLOCATION = "credit";

export interface SettlementSplitInput {
  method?: string;
  amount?: number;
  paymentMethodId?: string | null;
  payment_method_id?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  reference?: string | null;
}

export interface PartitionedSplitPayment<T extends SettlementSplitInput = SettlementSplitInput> {
  allocations: T[];
  tenders: T[];
  cashPaid: number;
  customerCreditRequested: number;
  deferredAllocated: number;
  hasExplicitAllocation: boolean;
}

/** The backend compiler has strictNullChecks disabled; keep both channels optional. */
export interface SettlementResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;
const equalsMoney = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

export function partitionSplitPayment<T extends SettlementSplitInput>(
  splits: readonly T[] | null | undefined,
  paid: number,
): SettlementResult<PartitionedSplitPayment<T>> {
  const allocations = (splits ?? []).filter((line) => Number(line.amount) > 0);
  if (allocations.length < 2) {
    return {
      ok: false,
      error: "الدفع المجزأ يتطلب طريقتين على الأقل، ويمكن أن تكون إحداهما من حساب العميل أو آجلًا",
    };
  }
  const allocationKind = (line: T): string => line.method?.trim().toLowerCase() ?? "";
  if (allocations.some((line) => !allocationKind(line))) {
    return { ok: false, error: "كل صف في التوزيع يحتاج طريقة دفع محددة" };
  }
  if (allocations.some((line) => allocationKind(line) === "split")) {
    return { ok: false, error: "لا يمكن تداخل طريقة الدفع المجزأ داخل توزيع آخر" };
  }
  const allocationKeys = allocations.map(
    (line) => line.paymentMethodId ?? line.payment_method_id ?? allocationKind(line),
  );
  if (new Set(allocationKeys).size !== allocationKeys.length) {
    return { ok: false, error: "لا يمكن تكرار طريقة الدفع نفسها في التوزيع" };
  }
  const tenders = allocations.filter(
    (line) => ![CUSTOMER_CREDIT_ALLOCATION, DEFERRED_ALLOCATION].includes(allocationKind(line)),
  );
  const cashPaid = round2(tenders.reduce((sum, line) => sum + Number(line.amount), 0));
  if (!equalsMoney(cashPaid, round2(paid))) {
    return {
      ok: false,
      error: `مجموع قنوات الدفع (${cashPaid.toFixed(2)}) لا يطابق المدفوع النقدي (${round2(paid).toFixed(2)})`,
    };
  }
  const customerCreditRequested = round2(
    allocations
      .filter((line) => allocationKind(line) === CUSTOMER_CREDIT_ALLOCATION)
      .reduce((sum, line) => sum + Number(line.amount), 0),
  );
  const deferredAllocated = round2(
    allocations
      .filter((line) => allocationKind(line) === DEFERRED_ALLOCATION)
      .reduce((sum, line) => sum + Number(line.amount), 0),
  );
  return {
    ok: true,
    value: {
      allocations,
      tenders,
      cashPaid,
      customerCreditRequested,
      deferredAllocated,
      hasExplicitAllocation: allocations.some((line) =>
        [CUSTOMER_CREDIT_ALLOCATION, DEFERRED_ALLOCATION].includes(allocationKind(line)),
      ),
    },
  };
}

export interface AdvanceSettlementInput {
  total: number;
  cashPaid: number;
  currentBalance: number;
  customerCreditRequested?: number;
  deferredAllocated?: number;
  hasExplicitAllocation?: boolean;
  /** Wording of user-facing messages; the arithmetic is identical. */
  party?: "customer" | "supplier";
}

export interface AdvanceSettlement {
  advanceApplied: number;
  effectivePaid: number;
  finalRemaining: number;
  /** Net customer-ledger increase used by the credit-limit check. */
  ledgerImpact: number;
  projectedBalance: number;
}

/** Apply held party credit, then validate the explicit deferred remainder. */
export function settleAdvanceAndDeferred(
  input: AdvanceSettlementInput,
): SettlementResult<AdvanceSettlement> {
  const total = round2(input.total);
  const cashPaid = round2(input.cashPaid);
  const currentBalance = round2(input.currentBalance);
  const remainingBeforeCredit = round2(total - cashPaid);
  if (remainingBeforeCredit < -0.005) {
    return { ok: false, error: "قنوات الدفع تتجاوز إجمالي المستند" };
  }

  const partyName = input.party === "supplier" ? "المورد" : "العميل";
  const explicit = input.hasExplicitAllocation === true;
  const requested = round2(input.customerCreditRequested ?? 0);
  const available = Math.max(0, round2(-currentBalance));
  if (explicit && requested > available + 0.005) {
    return {
      ok: false,
      error: `المبلغ من حساب ${partyName} (${requested.toFixed(2)}) يتجاوز الرصيد الدائن المتاح (${available.toFixed(2)})`,
    };
  }

  const advanceApplied = explicit
    ? requested
    : round2(Math.min(available, Math.max(0, remainingBeforeCredit)));
  const effectivePaid = round2(cashPaid + advanceApplied);
  const finalRemaining = round2(total - effectivePaid);
  if (finalRemaining < -0.005) {
    return { ok: false, error: "التوزيع يتجاوز إجمالي المستند" };
  }

  if (explicit) {
    const deferred = round2(input.deferredAllocated ?? 0);
    if (!equalsMoney(deferred, finalRemaining)) {
      return {
        ok: false,
        error: `آجل على الحساب (${deferred.toFixed(2)}) يجب أن يساوي المتبقي بعد تسوية رصيد ${partyName} (${finalRemaining.toFixed(2)})`,
      };
    }
    const allocated = round2(cashPaid + advanceApplied + deferred);
    if (!equalsMoney(allocated, total)) {
      return {
        ok: false,
        error: `مجموع التوزيع (${allocated.toFixed(2)}) يجب أن يساوي إجمالي المستند (${total.toFixed(2)})`,
      };
    }
  }

  return {
    ok: true,
    value: {
      advanceApplied,
      effectivePaid,
      finalRemaining,
      ledgerImpact: round2(advanceApplied + finalRemaining),
      projectedBalance: round2(currentBalance + advanceApplied + finalRemaining),
    },
  };
}
