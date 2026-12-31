import { describe, expect, it } from "vitest";
import {
  personalBalanceFor,
  personalMovementLabel,
  personalNetEffect,
  personalVoucherMethodLabel,
  personalVoucherPreview,
} from "../personal-ledger-utils";
import type { PersonalLedgerParty } from "@/lib/personal-ledger/types";

const party: PersonalLedgerParty = {
  id: "p1",
  name: "أحمد",
  phone: null,
  notes: null,
  is_active: true,
  created_at: "",
  updated_at: "",
  balances: [
    { currencyCode: "YER", net: 100, receivable: 100, payable: 0 },
    { currencyCode: "SAR", net: -50, receivable: 0, payable: 50 },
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
