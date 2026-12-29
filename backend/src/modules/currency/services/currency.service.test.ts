import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { CurrencyService } from "./currency.service";

const session: ServerSession = {
  userId: "11111111-1111-4111-8111-111111111111",
  role: "owner",
  claims: {},
};

test("setBaseCurrency rejects changing the base after posted financial entries exist", async () => {
  let changed = false;
  const service = new CurrencyService(
    {
      withTransaction: (run: (tx: any) => Promise<unknown>) =>
        run({ query: async () => ({ rows: [{ count: "1" }] }) }),
    } as never,
    {
      findCurrency: async () => ({ code: "USD", is_active: true }),
      getBaseCurrency: async () => "YER",
      setBaseCurrency: async () => {
        changed = true;
      },
    } as never,
    { hasRole: async () => true } as never,
  );

  await assert.rejects(() => service.setBaseCurrency(session, "USD"), BusinessRuleError);
  assert.equal(changed, false);
});

test("createRate rejects future effective_date", async () => {
  const service = new CurrencyService(
    {
      withTransaction: (run: (tx: any) => Promise<unknown>) =>
        run({ query: async () => ({ rows: [] }) }),
    } as never,
    {} as never,
    { hasRole: async () => true } as never,
  );

  await assert.rejects(
    () =>
      service.createRate(session, {
        from_currency: "USD",
        to_currency: "YER",
        rate: 2700,
        effective_date: "2099-12-31",
      }),
    /مستقبلي/,
  );
});
