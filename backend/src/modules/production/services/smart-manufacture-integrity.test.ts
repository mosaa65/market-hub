import assert from "node:assert/strict";
import test from "node:test";
import { SmartManufactureService } from "./production.service";
import { journalBalance } from "../../../core/database/journal-balance.test-helper";
const U = "11111111-1111-4111-8111-111111111111";
function fixture(outputDelta?: number) {
  const movements: any[] = [],
    journals: any[] = [];
  const repo = {
    toBaseUnits: async (_t: any, _p: any, q: number) => q,
    getProduct: async (_t: any, id: string) => ({
      id,
      is_custody_item: false,
      item_class: "FINISHED_GOOD",
      inventory_account_code: id === "grain" ? "1312" : "1313",
    }),
  };
  const service = new SmartManufactureService(
    { withTransaction: (run: any) => run({}) } as never,
    repo as never,
    {
      lockCostLayer: async () => ({ qty: 3, value: 999 }),
      productCostPrice: async () => 999,
    } as never,
    {
      postStockDelta: async (_t: any, x: any) => {
        movements.push(x);
        return x.signedQty < 0
          ? { totalCost: 1, layerDelta: -1 }
          : { totalCost: x.exactValue, layerDelta: outputDelta ?? x.exactValue };
      },
    } as never,
    { hasRole: async () => true } as never,
    { createJournalEntryInner: async (_t: any, _s: any, x: any) => journals.push(x) } as never,
  );
  return { service, repo, movements, journals };
}
const input = {
  warehouseId: U,
  grainItemId: "grain",
  grainQty: 3,
  outputs: [
    { item_id: "one", qty: 1 },
    { item_id: "two", qty: 1 },
    { item_id: "three", qty: 1 },
  ],
};
const session = { userId: U, role: "owner", claims: {} };
test("smart grain manufacturing allocates actual issued value and preserves final cent", async () => {
  const f = fixture();
  await f.service.smartManufacture(session as never, input as never);
  assert.deepEqual(
    f.movements.slice(1).map((x) => x.exactValue),
    [0.33, 0.33, 0.34],
  );
  assert.equal(journalBalance(f.journals[0].lines).balanced, true);
  assert.equal(journalBalance(f.journals[0].lines).credit, 1);
  assert.equal(f.journals[0].lines.find((x: any) => x.credit === 1).account_code, "1312");
  assert.match(f.movements[0].sourceId, /^[0-9a-f-]{36}$/);
  assert.equal(new Set([...f.movements, ...f.journals].map((x) => x.sourceId)).size, 1);
});
test("negative output inventory valuation variance is posted to 5112 and journal balances", async () => {
  const f = fixture(0.2);
  await f.service.smartManufacture(session as never, input as never);
  assert.equal(journalBalance(f.journals[0].lines).balanced, true);
  assert.equal(f.journals[0].lines.find((x: any) => x.account_code === "5112").debit, 0.4);
});
test("smart manufacturing rejects customer-owned grain before changing inventory", async () => {
  const f = fixture();
  f.repo.getProduct = async (_t, id) => ({
    id,
    is_custody_item: id === "grain",
    item_class: "FINISHED_GOOD",
    inventory_account_code: "1313",
  });
  await assert.rejects(
    () => f.service.smartManufacture(session as never, input as never),
    /أمانات العملاء/,
  );
  assert.equal(f.movements.length, 0);
});
test("smart manufacturing rejects customer-owned output before changing inventory", async () => {
  const f = fixture();
  f.repo.getProduct = async (_t, id) => ({
    id,
    is_custody_item: id === "one",
    item_class: "FINISHED_GOOD",
    inventory_account_code: "1313",
  });
  await assert.rejects(
    () => f.service.smartManufacture(session as never, input as never),
    /أمانات العملاء/,
  );
  assert.equal(f.movements.length, 0);
});
