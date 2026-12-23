import { resolveSplitPayment, type PaymentCustomer, type PaymentEditBaseline } from "./payment-rules";

/** Use the same reversal baseline as validation when exposing credit during invoice edits. */
export function splitAvailableCustomerCredit(
  customer?: PaymentCustomer | null,
  editBaseline?: PaymentEditBaseline | null,
): number {
  if (!customer || customer.is_system) return 0;
  return resolveSplitPayment({
    total: 0, method: "split", paidRaw: "", customerId: customer.id,
    customers: [customer], splitLines: [], editBaseline,
  }).availableCustomerCredit;
}

/** Amounts shown in a row are in its currency; allocation limits are in base currency. */
export interface SplitAllocationAmount {
  amount: string;
  currencyCode?: string | null;
  exchangeRate?: number | null;
}

export function splitAllocationRate(line: SplitAllocationAmount): number | null {
  const rate = line.exchangeRate ?? (line.currencyCode ? NaN : 1);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Always derive the base amount from current input, never cached baseAmount metadata. */
export function splitAllocationBaseAmount(line: SplitAllocationAmount): number {
  const rate = splitAllocationRate(line);
  const amount = Number(line.amount);
  return rate !== null && Number.isFinite(amount)
    ? Math.round(amount * rate * 100) / 100
    : 0;
}

/** Explicit quick action only. Preserve row currency and never exceed the base-currency cap. */
export function fillSplitAllocationAmount(
  line: SplitAllocationAmount,
  additionInBase: number,
): string | null {
  const rate = splitAllocationRate(line);
  const current = Number(line.amount);
  if (rate === null || !Number.isFinite(current) || current < 0 ||
      !Number.isFinite(additionInBase) || additionInBase <= 0) return null;
  const targetInBase = splitAllocationBaseAmount(line) + additionInBase;
  // Floor rather than round: a fraction of a foreign cent must not overdraw party credit.
  let cents = Math.floor((targetInBase / rate) * 100 + 1e-8);
  while (Math.round((cents / 100) * rate * 100) / 100 > targetInBase + 1e-8) cents--;
  const amount = cents / 100;
  return amount > current ? String(amount) : null;
}