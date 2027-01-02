import { describe, expect, it } from "vitest";
import {
  buildPersonalOpeningPreview,
  computePersonalPartyMetrics,
  computePersonalVoucherMetrics,
  parsePersonalPhone,
  personalBalanceFor,
  personalLastMovementDate,
  personalMovementLabel,
  personalNetEffect,
  personalVoucherMethodLabel,
  personalVoucherPreview,
} from "../personal-ledger-utils";
import type { PersonalLedgerParty, PersonalLedgerVoucher } from "@/lib/personal-ledger/types";

const party: PersonalLedgerParty = {
  id: "p1",
  name: "أحمد",
  phone: "+967771234567",
  notes: null,
  is_active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  balances: [
    {
      currencyCode: "YER",
      net: 100,
      receivable: 100,
      payable: 0,
      lastMovementDate: "2026-05-01",
    },
    {
      currencyCode: "SAR",
      net: -50,
      receivable: 0,
      payable: 50,
      lastMovementDate: "2026-05-10",
    },
  ],
};

const party2: PersonalLedgerParty = {
  id: "p2",
  name: "سالم",
  phone: null,
  notes: null,
  is_active: false,
  created_at: "2026-01-03T00:00:00Z",
  updated_at: "2026-01-03T00:00:00Z",
  balances: [
    {
      currencyCode: "YER",
      net: -40,
      receivable: 0,
      payable: 40,
      lastMovementDate: "2026-04-20",
    },
  ],
};

describe("personal ledger balance rules", () => {
  it("payment raises, receipt lowers what the party owes the owner", () => {
    expect(personalNetEffect("PAYMENT", 30)).toBe(30);
    expect(personalNetEffect("RECEIPT", 30)).toBe(-30);
  });

  it("keeps every currency on its own balance", () => {
    expect(personalBalanceFor(party, "YER").net).toBe(100);
    expect(personalBalanceFor(party, "SAR").payable).toBe(50);
    expect(personalBalanceFor(party, "USD")).toEqual({
      currencyCode: "USD",
      net: 0,
      receivable: 0,
      payable: 0,
    });
  });

  it("computes party KPI metrics per currency", () => {
    const metrics = computePersonalPartyMetrics([party, party2], "YER");
    expect(metrics.total).toBe(2);
    expect(metrics.activeCount).toBe(1);
    expect(metrics.inactiveCount).toBe(1);
    expect(metrics.receivable).toBe(100);
    expect(metrics.receivableCount).toBe(1);
    expect(metrics.payable).toBe(40);
    expect(metrics.payableCount).toBe(1);
    expect(metrics.net).toBe(60);
  });

  it("computes voucher KPI metrics excluding reversed rows from totals", () => {
    const vouchers: PersonalLedgerVoucher[] = [
      {
        id: "v1",
        party_id: "p1",
        party_name: "أحمد",
        voucher_number: "PV-1",
        voucher_type: "PAYMENT",
        relation_type: null,
        voucher_date: "2026-05-01",
        amount: 100,
        currency_code: "YER",
        payment_method: "CASH",
        payment_method_id: "cash",
        payment_method_name: "نقدًا",
        reference_no: null,
        description: "",
        notes: null,
        status: "POSTED",
        reversal_reason: null,
        created_at: "2026-05-01T10:00:00Z",
      },
      {
        id: "v2",
        party_id: "p1",
        party_name: "أحمد",
        voucher_number: "RV-1",
        voucher_type: "RECEIPT",
        relation_type: null,
        voucher_date: "2026-05-02",
        amount: 30,
        currency_code: "YER",
        payment_method: "CASH",
        payment_method_id: "cash",
        payment_method_name: "نقدًا",
        reference_no: null,
        description: "",
        notes: null,
        status: "POSTED",
        reversal_reason: null,
        created_at: "2026-05-02T10:00:00Z",
      },
      {
        id: "v3",
        party_id: "p2",
        party_name: "سالم",
        voucher_number: "PV-2",
        voucher_type: "PAYMENT",
        relation_type: null,
        voucher_date: "2026-05-03",
        amount: 500,
        currency_code: "YER",
        payment_method: "CASH",
        payment_method_id: "cash",
        payment_method_name: "نقدًا",
        reference_no: null,
        description: "",
        notes: null,
        status: "REVERSED",
        reversal_reason: "خطأ",
        created_at: "2026-05-03T10:00:00Z",
      },
    ];
    const metrics = computePersonalVoucherMetrics(vouchers, [party, party2], "YER");
    expect(metrics.totalAmount).toBe(130);
    expect(metrics.totalCount).toBe(2);
    expect(metrics.payments).toBe(100);
    expect(metrics.paymentCount).toBe(1);
    expect(metrics.receipts).toBe(30);
    expect(metrics.receiptCount).toBe(1);
    expect(metrics.reversedCount).toBe(1);
    expect(metrics.receivable).toBe(100);
    expect(metrics.receivableCount).toBe(1);
  });

  it("returns latest movement date across currencies or for a specific currency", () => {
    expect(personalLastMovementDate(party, "YER")).toBe("2026-05-01");
    expect(personalLastMovementDate(party)).toBe("2026-05-10");
  });

  it("parses phone numbers with dial code", () => {
    const parsed = parsePersonalPhone("+967771234567");
    expect(parsed.country.dialCode).toBe("+967");
    expect(parsed.local).toBe("771234567");
  });

  it("previews the balance after the voucher", () => {
    expect(personalVoucherPreview(100, "RECEIPT", 40)).toMatchObject({ after: 60, tone: "owner" });
    expect(personalVoucherPreview(100, "RECEIPT", 100)).toMatchObject({
      after: 0,
      tone: "settled",
    });
    expect(personalVoucherPreview(100, "RECEIPT", 130)).toMatchObject({
      after: -30,
      tone: "party",
    });
    expect(personalVoucherPreview(-50, "PAYMENT", 20)).toMatchObject({ after: -30, tone: "party" });
    expect(personalVoucherPreview(0, "PAYMENT", 0)).toBeNull();
  });
});

describe("personal ledger labels", () => {
  it("new vouchers are labelled by their type, legacy ones keep their classification", () => {
    expect(personalMovementLabel({ relation_type: null, voucher_type: "RECEIPT" }, true)).toBe(
      "قبض",
    );
    expect(personalMovementLabel({ relation_type: null, voucher_type: "PAYMENT" }, false)).toBe(
      "Payment",
    );
    expect(
      personalMovementLabel({ relation_type: "LOAN_GIVEN", voucher_type: "PAYMENT" }, false),
    ).toBe("Loan given");
  });

  it("shows the catalog method name, falling back to the legacy method", () => {
    expect(
      personalVoucherMethodLabel(
        { voucher_type: "RECEIPT", payment_method: "BANK", payment_method_name: "الكريمي" },
        true,
      ),
    ).toBe("الكريمي");
    expect(
      personalVoucherMethodLabel(
        { voucher_type: "RECEIPT", payment_method: "WALLET", payment_method_name: null },
        false,
      ),
    ).toBe("E-wallet");
    expect(
      personalVoucherMethodLabel(
        { voucher_type: "OPENING", payment_method: null, payment_method_name: null },
        true,
      ),
    ).toBe("—");
  });
});

describe("buildPersonalOpeningPreview", () => {
  it("builds balanced Dr/Cr legs with exact base currency equivalent for foreign currency", () => {
    const preview = buildPersonalOpeningPreview({
      amount: 500,
      side: "RECEIVABLE",
      currencyCode: "SAR",
      baseCurrency: "YER",
      exchangeRate: 140,
      rateReady: true,
    });
    expect(preview).not.toBeNull();
    expect(preview!.balanced).toBe(true);
    expect(preview!.difference).toBe(0);
    expect(preview!.partyLeg.side).toBe("DEBIT");
    expect(preview!.capitalLeg.side).toBe("CREDIT");
    expect(preview!.isForeign).toBe(true);
    expect(preview!.baseEquivalent).toBe(70000);
  });

  it("reverses legs for PAYABLE and hides base equivalent when rate is unavailable", () => {
    const preview = buildPersonalOpeningPreview({
      amount: 200,
      side: "PAYABLE",
      currencyCode: "USD",
      baseCurrency: "YER",
      exchangeRate: 0,
      rateReady: false,
    });
    expect(preview).not.toBeNull();
    expect(preview!.balanced).toBe(true);
    expect(preview!.partyLeg.side).toBe("CREDIT");
    expect(preview!.capitalLeg.side).toBe("DEBIT");
    expect(preview!.baseEquivalent).toBeNull();
  });

  it("returns null for non-positive amounts", () => {
    expect(
      buildPersonalOpeningPreview({
        amount: 0,
        side: "RECEIVABLE",
        currencyCode: "YER",
        baseCurrency: "YER",
        exchangeRate: 1,
        rateReady: true,
      }),
    ).toBeNull();
  });
});
