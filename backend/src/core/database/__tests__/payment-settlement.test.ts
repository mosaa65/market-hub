import assert from "node:assert/strict";
import {
  partitionSplitPayment,
  settleAdvanceAndDeferred,
  type SettlementSplitInput,
} from "../payment-settlement";

const line = (method: string, amount: number): SettlementSplitInput => ({
  method,
  amount,
  paymentMethodId: method,
});

/* The reported case: 100,000 invoice, 50,000 held credit, 50,000 deferred. */
{
  const split = partitionSplitPayment(
    [line("customer_credit", 50_000), line("credit", 50_000)],
    0,
  );
  assert.equal(split.ok, true);
  if ("error" in split) throw new Error(split.error);
  assert.equal(split.value.tenders.length, 0);
  const settled = settleAdvanceAndDeferred({
    total: 100_000,
    cashPaid: split.value.cashPaid,
    currentBalance: -50_000,
    ...split.value,
  });
  assert.equal(settled.ok, true);
  if ("error" in settled) throw new Error(settled.error);
  assert.equal(settled.value.advanceApplied, 50_000);
  assert.equal(settled.value.finalRemaining, 50_000);
  assert.equal(settled.value.projectedBalance, 50_000);
}

/* Cash + bank + held credit + deferred: only cash and bank reach tender storage. */
{
  const split = partitionSplitPayment(
    [
      line("customer_credit", 20),
      line("cash", 30),
      line("bank_transfer", 25),
      line("credit", 25),
    ],
    55,
  );
  assert.equal(split.ok, true);
  if ("error" in split) throw new Error(split.error);
  assert.deepEqual(split.value.tenders.map((row) => row.method), ["cash", "bank_transfer"]);
  const settled = settleAdvanceAndDeferred({
    total: 100,
    cashPaid: 55,
    currentBalance: -20,
    ...split.value,
  });
  assert.equal(settled.ok, true);
  if ("error" in settled) throw new Error(settled.error);
  assert.equal(settled.value.effectivePaid, 75);
  assert.equal(settled.value.finalRemaining, 25);
  assert.equal(settled.value.ledgerImpact, 45);
}

/* A partial held-credit choice must not be silently increased to all available credit. */
{
  const split = partitionSplitPayment(
    [line("customer_credit", 20), line("cash", 80)],
    80,
  );
  assert.equal(split.ok, true);
  if ("error" in split) throw new Error(split.error);
  const settled = settleAdvanceAndDeferred({
    total: 100,
    cashPaid: 80,
    currentBalance: -50,
    ...split.value,
  });
  assert.equal(settled.ok, true);
  if ("error" in settled) throw new Error(settled.error);
  assert.equal(settled.value.advanceApplied, 20);
  assert.equal(settled.value.projectedBalance, -30);
}

/* Exceeding held credit, missing deferred allocation and mismatched cash are rejected. */
{
  const overCredit = partitionSplitPayment(
    [line("customer_credit", 60), line("cash", 40)],
    40,
  );
  assert.equal(overCredit.ok, true);
  if ("error" in overCredit) throw new Error(overCredit.error);
  const settled = settleAdvanceAndDeferred({
    total: 100,
    cashPaid: 40,
    currentBalance: -50,
    ...overCredit.value,
  });
  assert.equal(settled.ok, false);
  if (settled.ok) throw new Error("over-credit must fail");
  assert.match(settled.error, /يتجاوز الرصيد الدائن/);

  const missingDeferred = partitionSplitPayment(
    [line("customer_credit", 20), line("cash", 30)],
    30,
  );
  assert.equal(missingDeferred.ok, true);
  if ("error" in missingDeferred) throw new Error(missingDeferred.error);
  const incomplete = settleAdvanceAndDeferred({
    total: 100,
    cashPaid: 30,
    currentBalance: -20,
    ...missingDeferred.value,
  });
  assert.equal(incomplete.ok, false);
  if (incomplete.ok) throw new Error("unallocated remainder must fail");
  assert.match(incomplete.error, /آجل على الحساب/);

  assert.equal(partitionSplitPayment([line("cash", 30), line("credit", 70)], 20).ok, false);
}

/* Legacy split and ordinary deferred sales keep automatic held-credit settlement. */
{
  const legacy = partitionSplitPayment([line("cash", 40), line("bank_transfer", 20)], 60);
  assert.equal(legacy.ok, true);
  if ("error" in legacy) throw new Error(legacy.error);
  assert.equal(legacy.value.hasExplicitAllocation, false);
  const settled = settleAdvanceAndDeferred({
    total: 100,
    cashPaid: 60,
    currentBalance: -25,
    ...legacy.value,
  });
  assert.equal(settled.ok, true);
  if ("error" in settled) throw new Error(settled.error);
  assert.equal(settled.value.advanceApplied, 25);
  assert.equal(settled.value.finalRemaining, 15);
}

console.log("payment-settlement: all assertions passed");
