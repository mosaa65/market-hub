import { describe, expect, it } from "vitest";
import type { VesselCurrencyBalance } from "@/lib/api/nest-client";
import {
  groupLedgerByVessel,
  ledgerCurrencyTotals,
  reconcileVessel,
  vesselInBranch,
} from "../ledger-reconciliation";

const toId = (kind: "cashbox" | "account", id: string) => `cash:${kind}:${id}`;

function row(p: Partial<VesselCurrencyBalance>): VesselCurrencyBalance {
  return {
    vesselType: "cashbox",
    vesselId: "c1",
    vesselName: "الصندوق",
    kind: "CASHBOX",
    branchId: null,
    isActive: true,
    isDefault: true,
    accountCode: "110101",
    accountName: null,
    sharedAccount: false,
    currencyCode: "YER",
    originalBalance: 0,
    bookValueBase: 0,
    currentRate: 1,
    currentValueBase: 0,
    unrealizedFx: 0,
    ...p,
  };
}

describe("groupLedgerByVessel", () => {
  it("يجمع عملات الوعاء الواحد ويرتب الأساسية أولاً", () => {
    const map = groupLedgerByVessel(
      [
        row({
          currencyCode: "usd",
          originalBalance: 100,
          bookValueBase: 53000,
          currentValueBase: 53500,
        }),
        row({
          currencyCode: "YER",
          originalBalance: 20000,
          bookValueBase: 20000,
          currentValueBase: 20000,
        }),
        row({
          vesselType: "bank_account",
          vesselId: "b1",
          kind: "BANK",
          currencyCode: "SAR",
          originalBalance: 50,
          bookValueBase: 7000,
        }),
      ],
      "YER",
      toId,
    );
    const box = map.get("cash:cashbox:c1")!;
    expect(box.currencies.map((c) => c.currencyCode)).toEqual(["YER", "USD"]);
    expect(box.bookValueBase).toBe(73000);
    expect(map.get("cash:account:b1")!.currencies[0].originalBalance).toBe(50);
  });

  it("لا يخلط المبالغ الأصلية لعملات مختلفة", () => {
    const box = groupLedgerByVessel(
      [
        row({ currencyCode: "USD", originalBalance: 10, bookValueBase: 5300 }),
        row({ currencyCode: "SAR", originalBalance: 10, bookValueBase: 1400 }),
      ],
      "YER",
      toId,
    ).get("cash:cashbox:c1")!;
    expect(box.currencies.find((c) => c.currencyCode === "USD")!.originalBalance).toBe(10);
    expect(box.currencies.find((c) => c.currencyCode === "SAR")!.originalBalance).toBe(10);
  });
});

describe("reconcileVessel", () => {
  const ledger = (bookValueBase: number, sharedAccount = false) => ({
    vId: "x",
    vesselId: "x",
    branchId: null,
    accountCode: "1",
    sharedAccount,
    currencies: [],
    bookValueBase,
  });

  it("مطابق ضمن فرق التقريب", () => {
    expect(reconcileVessel(1000.004, ledger(1000), true).status).toBe("match");
  });
  it("غير مطابق مع قيمة الفرق (الأستاذ − الكشف)", () => {
    expect(reconcileVessel(800, ledger(1000), true)).toEqual({
      status: "mismatch",
      difference: 200,
    });
  });
  it("وعاء بلا قيود في الأستاذ وحركات في الكشف = غير مطابق", () => {
    expect(reconcileVessel(50, undefined, true).status).toBe("mismatch");
    expect(reconcileVessel(0, undefined, true).status).toBe("match");
  });
  it("الحساب المشترك لا يُحكم عليه", () => {
    expect(reconcileVessel(1, ledger(999, true), true).status).toBe("shared");
  });
  it("فشل تحميل الأستاذ لا يُظهر مطابقة كاذبة", () => {
    expect(reconcileVessel(1, undefined, false).status).toBe("unavailable");
  });
});

describe("ledgerCurrencyTotals", () => {
  it("يسقط الأصفار ويرتب الأساسية أولاً", () => {
    const out = ledgerCurrencyTotals(
      [
        { currencyCode: "usd", originalBalance: 5, bookValueBase: 2650, currentValueBase: 2700 },
        { currencyCode: "SAR", originalBalance: 0, bookValueBase: 0, currentValueBase: 0 },
        { currencyCode: "YER", originalBalance: 100, bookValueBase: 100, currentValueBase: 100 },
      ],
      "YER",
    );
    expect(out.map((t) => t.currencyCode)).toEqual(["YER", "USD"]);
  });
});

describe("vesselInBranch", () => {
  it("الوعاء المشترك يظهر في كل فرع، وغيره في فرعه فقط", () => {
    expect(vesselInBranch(null, "w1")).toBe(true);
    expect(vesselInBranch("w1", "w1")).toBe(true);
    expect(vesselInBranch("w2", "w1")).toBe(false);
    expect(vesselInBranch("w2", "all")).toBe(true);
  });
});
