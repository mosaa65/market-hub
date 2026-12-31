import assert from "node:assert/strict";
import test from "node:test";
import { TreasuryService } from "./treasury.service";
import type { ServerSession } from "../../../core/auth/session-context";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const INVOICE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const session: ServerSession = {
  userId: USER_ID,
  role: "accountant",
  claims: {},
};

test("split customer receipt allocates each tender against its own payment row", async () => {
  let invoicePaid = 0;
  let paymentSequence = 0;
  const paymentAmounts = new Map<string, number>();
  const allocations: Array<{ paymentId: string; amount: number }> = [];

  const txRunner = {
    withTransaction: (run: (tx: unknown) => Promise<unknown>) =>
      run({
        query: async (sql: string) =>
          // Y5: العملة الأساسية مضبوطة صراحةً.
          sql.includes("FROM public.company_settings")
            ? { rows: [{ currency: "YER" }] }
            : { rows: [] },
      }),
  };
  const treasuryRepo = {
    customerBalanceLock: async () => undefined,
    nextCustomerReceiptNumber: async () => "REC-TEST-1",
    insertCustomerPayment: async (_tx: unknown, payment: { amount: number }) => {
      const paymentId = `payment-${++paymentSequence}`;
      paymentAmounts.set(paymentId, payment.amount);
      return paymentId;
    },
    insertCustomerLedgerPayment: async () => undefined,
    getInvoiceForUpdate: async () => ({
      id: INVOICE_ID,
      customer_id: CUSTOMER_ID,
      invoice_number: "INV-1",
      status: "confirmed",
      total: "200.00",
      paid: String(invoicePaid),
    }),
    updateSalesInvoicePaid: async (_tx: unknown, _invoiceId: string, amount: number) => {
      invoicePaid += amount;
    },
    insertCustomerPaymentAllocation: async (
      _tx: unknown,
      allocation: { paymentId: string; amount: number },
    ) => {
      allocations.push(allocation);
    },
    fetchOpenCustomerInvoices: async () => [],
    recalculateCustomerBalance: async () => 0,
  };
  const identityRepo = { hasRole: async () => true };
  const accountingService = { createJournalEntryInner: async () => undefined };
  const cacheService = { delete: () => undefined };
  const service = new TreasuryService(
    txRunner as never,
    {} as never,
    treasuryRepo as never,
    identityRepo as never,
    accountingService as never,
    cacheService as never,
  );

  await service.recordCustomerPaymentSplits(session, {
    customerId: CUSTOMER_ID,
    invoiceId: INVOICE_ID,
    amount: 100,
    splits: [
      { method: "cash", amount: 30, currencyCode: "YER" },
      { method: "bank_transfer", amount: 70, currencyCode: "YER" },
    ],
  });

  assert.deepEqual(
    allocations.map(({ paymentId, amount }) => ({ paymentId, amount })),
    [
      { paymentId: "payment-1", amount: 30 },
      { paymentId: "payment-2", amount: 70 },
    ],
  );
  for (const allocation of allocations) {
    assert.ok(allocation.amount <= paymentAmounts.get(allocation.paymentId)!);
  }
  assert.equal(invoicePaid, 100);
});
