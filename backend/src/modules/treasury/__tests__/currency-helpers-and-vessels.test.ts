/**
 * Y3 (اتساق السطور) + Y5 (لا YER صامت) + Y6 (التقريب حسب العملة) + Y8 + Y11 (أرصدة الأوعية من الأستاذ).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CurrencyPrecision,
  readBaseCurrency,
  requireExplicitCurrency,
  roundMoney,
} from "../../../common/money";
import {
  checkLineCurrencyConsistency,
  lineConsistencyMode,
} from "../../accounting/services/accounting.service";
import { TreasuryVesselsService } from "../services/treasury-vessels.service";

const q = (rows: any[]) => ({ query: async () => ({ rows }) });

test("Y5: base currency is read from company_settings and never defaults to YER", async () => {
  assert.equal(await readBaseCurrency(q([{ currency: "sar" }])), "SAR");
  await assert.rejects(readBaseCurrency(q([])), /غير مضبوطة/);
  await assert.rejects(readBaseCurrency(q([{ currency: "" }])), /غير مضبوطة/);
  await assert.rejects(readBaseCurrency(q([{ currency: "RIAL" }])), /غير مضبوطة/);
});

test("Y8: requireExplicitCurrency rejects missing or malformed codes", () => {
  assert.equal(requireExplicitCurrency(" usd ", "x"), "USD");
  assert.throws(() => requireExplicitCurrency(null, "x"), /ISO 4217/);
  assert.throws(() => requireExplicitCurrency("US", "x"), /ISO 4217/);
});

test("Y6: rounding honours currency decimals (0 for JPY/YER catalogue, 2 for USD) and half-away-from-zero", async () => {
  // M-8: السعة التخزينية صارت 3 منازل بعد توسيع الأعمدة — لذا نمرّر المنازل صراحةً.
  assert.equal(roundMoney(1.005, 2), 1.01);
  assert.equal(roundMoney(-1.005, 2), -1.01);
  assert.equal(roundMoney(2.5, 0), 3);
  // افتراضي (سعة التخزين 3 منازل) لا يقتصر عند 2.
  assert.equal(roundMoney(1.005), 1.005);
  assert.equal(roundMoney(10.5555, 3), 10.556);
  const prec = new CurrencyPrecision({
    query: async (_sql: string, params?: unknown[]) => ({
      rows:
        params?.[0] === "YER"
          ? [{ decimal_places: 0 }]
          : params?.[0] === "USD"
            ? [{ decimal_places: 2 }]
            : params?.[0] === "KWD"
              ? [{ decimal_places: 3 }]
              : [],
    }),
  });
  assert.equal(await prec.round(1234.56, "YER"), 1235);
  assert.equal(await prec.round(10.555, "USD"), 10.56);
  // KWD بثلاث منازل — كانت تُقصّ إلى 2 قبل M-8.
  assert.equal(await prec.round(10.5555, "KWD"), 10.556);
  // كتالوج غير معروف ⇒ منازل ISO (JPY = 0).
  assert.equal(await prec.round(99.6, "JPY"), 100);
});

test("Y3: line currency consistency catches rate/original mismatches", () => {
  const base = {
    index: 0,
    accountCode: "1101",
    baseCurrency: "YER",
    credit: 0,
    originalCredit: null,
  };
  // سليم: أجنبي بسعر وأصلي متطابقين.
  assert.deepEqual(
    checkLineCurrencyConsistency({
      ...base,
      lineCurrency: "USD",
      lineRate: 2650,
      debit: 265000,
      originalDebit: 100,
    }),
    [],
  );
  const codes = (v: any[]) => v.map((x) => x.code).sort();
  assert.deepEqual(
    codes(
      checkLineCurrencyConsistency({
        ...base,
        lineCurrency: "USD",
        lineRate: 1,
        debit: 100,
        originalDebit: null,
      }),
    ),
    ["foreign_currency_rate_one", "foreign_original_missing"],
  );
  assert.deepEqual(
    codes(
      checkLineCurrencyConsistency({
        ...base,
        lineCurrency: "YER",
        lineRate: 2,
        debit: 100,
        originalDebit: 50,
      }),
    ),
    ["base_currency_rate_not_one"],
  );
  assert.deepEqual(
    codes(
      checkLineCurrencyConsistency({
        ...base,
        lineCurrency: "USD",
        lineRate: 2650,
        debit: 200000,
        originalDebit: 100,
      }),
    ),
    ["original_amount_mismatch"],
  );
});

test("Y11: vessel balances come from the ledger per currency; shared accounts are counted once in totals", async () => {
  const row = (o: any) => ({
    vessel_type: "cashbox",
    kind: "CASHBOX",
    branch_id: null,
    is_active: true,
    is_default: false,
    account_name: null,
    shared: false,
    ...o,
  });
  const rows = [
    row({
      vessel_id: "c1",
      vessel_name: "A",
      account_id: "a1",
      account_code: "1101",
      currency_code: "USD",
      original_balance: "100",
      book_value: "260000",
    }),
    row({
      vessel_id: "c1",
      vessel_name: "A",
      account_id: "a1",
      account_code: "1101",
      currency_code: "YER",
      original_balance: "5000",
      book_value: "5000",
    }),
    // وعاءان على الحساب نفسه 1102 (مشترك) — لا يُعدّ مرتين.
    row({
      vessel_id: "c2",
      vessel_name: "B",
      account_id: "a2",
      account_code: "1102",
      shared: true,
      currency_code: "USD",
      original_balance: "10",
      book_value: "26500",
    }),
    row({
      vessel_id: "c3",
      vessel_name: "C",
      account_id: "a2",
      account_code: "1102",
      shared: true,
      currency_code: "USD",
      original_balance: "10",
      book_value: "26500",
    }),
    // وعاء بلا حركات.
    row({
      vessel_id: "c4",
      vessel_name: "D",
      account_id: "a4",
      account_code: "1104",
      currency_code: null,
      original_balance: null,
      book_value: null,
    }),
  ];
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("WITH v AS")) return { rows };
      return { rows: [] };
    },
  };
  const svc = new TreasuryVesselsService(
    { withTransaction: (fn: any) => fn(tx) } as never,
    { hasRole: async () => true } as never,
    { delete: () => undefined } as never,
    { resolveRateInner: async () => ({ rate: 2700 }) } as never,
  );
  const res = await svc.getVesselBalances(
    { userId: "u", role: "accountant", claims: {} } as never,
    { asOf: "2026-12-25" } as never,
  );
  assert.equal(res.balances.length, 4);
  const usdA = res.balances.find((b) => b.vesselId === "c1" && b.currencyCode === "USD")!;
  assert.equal(usdA.originalBalance, 100);
  assert.equal(usdA.bookValueBase, 260000);
  assert.equal(usdA.currentValueBase, 270000);
  assert.equal(usdA.unrealizedFx, 10000);
  const usdTotal = res.totalsByCurrency.find((t) => t.currencyCode === "USD")!;
  assert.equal(usdTotal.originalBalance, 110); // 100 + 10 (المشترك مرة واحدة)
  assert.equal(usdTotal.bookValueBase, 286500);
  assert.equal(res.totalBookValueBase, 291500);
  assert.equal(res.totalCurrentValueBase, 270000 + 27000 + 5000);
});
test("Y3: line consistency defaults to reject; warn/off remain explicit opt-outs", () => {
  const prev = process.env.ACCOUNTING_LINE_CONSISTENCY_MODE;
  try {
    delete process.env.ACCOUNTING_LINE_CONSISTENCY_MODE;
    assert.equal(lineConsistencyMode(), "reject");
    process.env.ACCOUNTING_LINE_CONSISTENCY_MODE = "";
    assert.equal(lineConsistencyMode(), "reject");
    process.env.ACCOUNTING_LINE_CONSISTENCY_MODE = "warn";
    assert.equal(lineConsistencyMode(), "warn");
    process.env.ACCOUNTING_LINE_CONSISTENCY_MODE = "off";
    assert.equal(lineConsistencyMode(), "off");
    process.env.ACCOUNTING_LINE_CONSISTENCY_MODE = "reject";
    assert.equal(lineConsistencyMode(), "reject");
  } finally {
    if (prev === undefined) delete process.env.ACCOUNTING_LINE_CONSISTENCY_MODE;
    else process.env.ACCOUNTING_LINE_CONSISTENCY_MODE = prev;
  }
});

test("M-6: deactivating a vessel on a shared account is blocked while the account has a non-zero balance", async () => {
  const tx = {
    query: async (sql: string) => {
      if (sql.includes("SELECT account_id::text AS account_id"))
        return { rows: [{ account_id: "acc-1" }] };
      if (sql.includes("FROM public.cashboxes WHERE account_id")) return { rows: [{ n: "2" }] }; // مشترك
      if (sql.includes("original_debit - jl.original_credit")) {
        return { rows: [{ currency_code: "USD", balance: "100", base_balance: "265000" }] };
      }
      return { rows: [] };
    },
  };
  const svc = new TreasuryVesselsService(
    { withTransaction: (fn: any) => fn(tx) } as never,
    { hasRole: async () => true } as never,
    { delete: () => undefined } as never,
    { resolveRateInner: async () => ({ rate: 2650 }) } as never,
  );
  await assert.rejects(
    svc.setActive(
      { userId: "u", role: "owner", claims: {} } as never,
      {
        type: "cashbox",
        id: "cb-1",
        isActive: false,
      } as never,
    ),
    /مشترك الحساب/,
  );
});
