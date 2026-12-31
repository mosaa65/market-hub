import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { FxService } from "./fx.service";

const session: ServerSession = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "accountant",
  claims: {},
};

function buildService(opts: {
  balances: Array<{
    account_code: string;
    account_name: string;
    account_type: string | null;
    partner_type: string | null;
    partner_id: string | null;
    currency_code: string;
    foreign_balance: string;
    base_balance: string;
  }>;
  rates: Record<string, number>;
}) {
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
          if (sql.includes("FROM public.journal_lines")) return { rows: opts.balances };
          return { rows: [] };
        },
      }),
  };
  const currencyService = {
    resolveRateInner: async (_tx: any, from: string) => ({
      rate: opts.rates[from] ?? 1,
      via: "DIRECT",
    }),
  };
  const service = new FxService(
    txRunner as never,
    currencyService as never,
    {} as never,
    { hasRole: async () => true } as never,
  );
  return service;
}

test("previewRevaluation computes unrealized gain/loss for asset and liability balances", async () => {
  const service = buildService({
    rates: { USD: 2700 },
    balances: [
      // أصل: 100 USD، قيمة أساسية 260,000 (سعر قديم 2600) ⇒ صعود إلى 2700 = ربح 10,000
      {
        account_code: "1211",
        account_name: "ذمم العملاء",
        account_type: "ASSET",
        partner_type: "customer",
        partner_id: "c-1",
        currency_code: "USD",
        foreign_balance: "100.00",
        base_balance: "260000.00",
      },
      // التزام: 50 USD، قيمة أساسية 130,000 (سعر قديم 2600) ⇒ صعود إلى 2700 = خسارة 5,000
      {
        account_code: "2111",
        account_name: "ذمم الموردين",
        account_type: "LIABILITY",
        partner_type: "supplier",
        partner_id: "s-1",
        currency_code: "USD",
        foreign_balance: "-50.00",
        base_balance: "-130000.00",
      },
    ],
  });

  const res = await service.previewRevaluation(session, { revaluationDate: "2026-12-31" });
  assert.equal(res.baseCurrency, "YER");
  assert.equal(res.items.length, 2);

  const asset = res.items.find((i) => i.account_code === "1211")!;
  assert.equal(asset.side, "ASSET");
  assert.equal(asset.old_rate, 2600);
  assert.equal(asset.new_rate, 2700);
  assert.equal(asset.gain_loss, 10000);

  const liab = res.items.find((i) => i.account_code === "2111")!;
  assert.equal(liab.side, "LIABILITY");
  assert.equal(liab.gain_loss, -5000);

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 5000);
  assert.equal(res.net, 5000);
});

test("previewRevaluation flags unclassified accounts and treats them as assets", async () => {
  const service = buildService({
    rates: { USD: 2700 },
    balances: [
      {
        account_code: "9999",
        account_name: "حساب غامض",
        account_type: "EXPENSE",
        partner_type: null,
        partner_id: null,
        currency_code: "USD",
        foreign_balance: "10.00",
        base_balance: "26000.00",
      },
    ],
  });
  const res = await service.previewRevaluation(session, {});
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].unclassified, true);
  assert.equal(res.items[0].side, "ASSET");
  assert.equal(res.items[0].gain_loss, 1000);
  assert.deepEqual(res.missingRateCurrencies, []);
});

test("previewRevaluation reports currencies missing an exchange rate", async () => {
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
          if (sql.includes("FROM public.journal_lines")) {
            return {
              rows: [
                {
                  account_code: "1211",
                  account_name: "ذمم العملاء",
                  account_type: "ASSET",
                  partner_type: null,
                  partner_id: null,
                  currency_code: "EUR",
                  foreign_balance: "100.00",
                  base_balance: "280000.00",
                },
              ],
            };
          }
          return { rows: [] };
        },
      }),
  };
  const currencyService = {
    resolveRateInner: async () => {
      throw new Error("no rate");
    },
  };
  const service = new FxService(
    txRunner as never,
    currencyService as never,
    {} as never,
    { hasRole: async () => true } as never,
  );
  const res = await service.previewRevaluation(session, { revaluationDate: "2026-12-31" });
  assert.equal(res.items.length, 0);
  assert.deepEqual(res.missingRateCurrencies, ["EUR"]);
});
