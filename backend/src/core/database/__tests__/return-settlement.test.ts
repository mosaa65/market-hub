import { describe, expect, it } from "vitest";
import {
  assertReturnDateNotBeforeInvoice,
  computeReturnSettlement,
} from "../return-settlement";

describe("computeReturnSettlement", () => {
  it("credit invoice, nothing paid: the whole return reduces the debt, no cash", () => {
    expect(
      computeReturnSettlement({ returnTotal: 300, invoiceTotal: 1000, invoicePaid: 0, toPartyCredit: false }),
    ).toEqual({ invoiceReduction: 300, partySettled: 300, cashRefund: 0 });
  });

  it("fully paid invoice: the return is refunded in cash", () => {
    expect(
      computeReturnSettlement({ returnTotal: 300, invoiceTotal: 1000, invoicePaid: 1000, toPartyCredit: false }),
    ).toEqual({ invoiceReduction: 0, partySettled: 0, cashRefund: 300 });
  });

  it("partially paid: debt first, then the excess in cash", () => {
    expect(
      computeReturnSettlement({ returnTotal: 800, invoiceTotal: 1000, invoicePaid: 400, toPartyCredit: false }),
    ).toEqual({ invoiceReduction: 600, partySettled: 600, cashRefund: 200 });
  });

  it("party credit: nothing goes through the cashbox", () => {
    expect(
      computeReturnSettlement({ returnTotal: 800, invoiceTotal: 1000, invoicePaid: 400, toPartyCredit: true }),
    ).toEqual({ invoiceReduction: 600, partySettled: 800, cashRefund: 0 });
  });

  it("overpaid invoice never yields a negative open amount", () => {
    expect(
      computeReturnSettlement({ returnTotal: 100, invoiceTotal: 1000, invoicePaid: 1200, toPartyCredit: false }),
    ).toEqual({ invoiceReduction: 0, partySettled: 0, cashRefund: 100 });
  });
});

describe("assertReturnDateNotBeforeInvoice", () => {
  it("rejects a return dated before its invoice", () => {
    expect(() => assertReturnDateNotBeforeInvoice("2026-01-01", "2026-01-05")).toThrow();
  });
  it("accepts same day and later", () => {
    expect(() => assertReturnDateNotBeforeInvoice("2026-01-05", "2026-01-05")).not.toThrow();
    expect(() => assertReturnDateNotBeforeInvoice(null, "2026-01-05")).not.toThrow();
  });
});
