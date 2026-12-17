import assert from "node:assert/strict";
import test from "node:test";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { TreasuryService } from "./treasury.service";

function service() {
  return new TreasuryService(
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );
}

test("uses the explicitly selected cashbox account before the generic cash method", async () => {
  const calls: string[] = [];
  const tx = {
    query: async (sql: string) => {
      calls.push(sql);
      if (sql.includes("cashboxes")) return { rows: [{ code: "1102" }] };
      return { rows: [{ code: "1101" }] };
    },
  };

  const account = await (service() as any).resolveVesselAccount(tx, {
    cashboxId: "cashbox-2",
    paymentMethodId: "cash",
    method: "cash",
  });

  assert.equal(account, "1102");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /cashboxes/);
});

test("keeps the generic method fallback when no explicit vessel is selected", async () => {
  const tx = {
    query: async () => ({ rows: [{ code: "1101" }] }),
  };

  const account = await (service() as any).resolveVesselAccount(tx, {
    paymentMethodId: "cash",
    method: "cash",
  });

  assert.equal(account, "1101");
});

test("throws BusinessRuleError when an explicit bankAccountId lacks an active postable account", async () => {
  const tx = {
    query: async () => ({ rows: [] }),
  };

  await assert.rejects(
    () =>
      (service() as any).resolveVesselAccount(tx, {
        bankAccountId: "bank-unlinked",
        method: "bank_transfer",
      }),
    BusinessRuleError,
  );
});

test("throws BusinessRuleError when an explicit cashboxId lacks an active postable account", async () => {
  const tx = {
    query: async () => ({ rows: [] }),
  };

  await assert.rejects(
    () =>
      (service() as any).resolveVesselAccount(tx, {
        cashboxId: "cashbox-unlinked",
        method: "cash",
      }),
    BusinessRuleError,
  );
});
