import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeSuggestedConsumableQty,
  evaluateConsumableLine,
  hasFuelDirectCostConflict,
} from "../consumables-helpers";
import type { MillingConsumablesLookups } from "@/lib/milling";

const sampleDieselItem: MillingConsumablesLookups["items"][number] = {
  id: "diesel-1",
  sku: "DSL-1",
  name: "Diesel",
  nameAr: "ديزل",
  itemClass: "RAW_MATERIAL",
  inventoryAccountCode: "1311",
  defaultCost: 550,
  baseUnitId: "u-liter",
  baseUnitName: "لتر",
  uoms: [
    { unitId: "u-liter", name: "لتر", shortName: "ل", factorToBase: 1, isBase: true },
    { unitId: "u-jerry", name: "دبة 20 لتر", shortName: "دبة", factorToBase: 20, isBase: false },
  ],
  balances: [{ warehouseId: "wh-1", quantity: 100, estimatedUnitCost: 600 }],
};

const sampleCategories: MillingConsumablesLookups["directCostCategories"] = [
  {
    id: "cat-5351",
    name: "Milling Labor",
    name_ar: "عمالة طحن",
    account_id: "a-5351",
    account_code: "5351",
    account_name: "Direct Milling Labor",
    account_name_ar: "أجور عمال الطحن",
  },
  {
    id: "cat-5352",
    name: "Milling Fuel",
    name_ar: "وقود المطحنة",
    account_id: "a-5352",
    account_code: "5352",
    account_name: "Fuel",
    account_name_ar: "وقود وديزل",
  },
];

test("computeSuggestedConsumableQty computes suggestion from PER_BAG or PER_KG basis and handles empty inputs", () => {
  assert.equal(
    computeSuggestedConsumableQty({
      basis: "PER_BAG",
      rate: 0.75,
      grainsBags: 12,
      grainsKg: 600,
    }),
    9,
  );
  assert.equal(
    computeSuggestedConsumableQty({
      basis: "PER_KG",
      rate: 0.02,
      grainsBags: 12,
      grainsKg: 500,
    }),
    10,
  );
  assert.equal(
    computeSuggestedConsumableQty({ basis: null, rate: 1, grainsBags: 10, grainsKg: 500 }),
    null,
  );
  assert.equal(
    computeSuggestedConsumableQty({ basis: "PER_BAG", rate: 0, grainsBags: 10, grainsKg: 500 }),
    null,
  );
  assert.equal(
    computeSuggestedConsumableQty({ basis: "PER_BAG", rate: 1, grainsBags: 0, grainsKg: 500 }),
    null,
  );
});

test("evaluateConsumableLine scales UOM to base units, estimates weighted cost, and checks allowNegativeSales", () => {
  const ok = evaluateConsumableLine({
    line: { productId: "diesel-1", warehouseId: "wh-1", uomId: "u-jerry", quantity: "4" },
    defaultWarehouseId: "wh-1",
    item: sampleDieselItem,
    allowNegativeSales: false,
  });

  assert.equal(ok.factor, 20);
  assert.equal(ok.baseQuantity, 80);
  assert.equal(ok.availableBaseQty, 100);
  assert.equal(ok.availableInUom, 5);
  assert.equal(ok.unitCostBase, 600);
  assert.equal(ok.estimatedTotalCost, 48000);
  assert.equal(ok.exceedsStock, false);
  assert.equal(ok.blockedByStock, false);

  const blocked = evaluateConsumableLine({
    line: { productId: "diesel-1", warehouseId: "wh-1", uomId: "u-jerry", quantity: "6" },
    defaultWarehouseId: "wh-1",
    item: sampleDieselItem,
    allowNegativeSales: false,
  });
  assert.equal(blocked.baseQuantity, 120);
  assert.equal(blocked.exceedsStock, true);
  assert.equal(blocked.blockedByStock, true);

  const allowed = evaluateConsumableLine({
    line: { productId: "diesel-1", warehouseId: "wh-1", uomId: "u-jerry", quantity: "6" },
    defaultWarehouseId: "wh-1",
    item: sampleDieselItem,
    allowNegativeSales: true,
  });
  assert.equal(allowed.exceedsStock, true);
  assert.equal(allowed.blockedByStock, false);
});

test("hasFuelDirectCostConflict detects 5352 overlap with fuel inventory consumption only", () => {
  assert.equal(
    hasFuelDirectCostConflict(
      [{ productId: "diesel-1", quantity: "10", expenseAccountCode: "5352" }],
      [{ categoryId: "cat-5352", amount: "5000" }],
      sampleCategories,
    ),
    true,
  );
  assert.equal(
    hasFuelDirectCostConflict(
      [{ productId: "diesel-1", quantity: "10", expenseAccountCode: "5352" }],
      [{ categoryId: "cat-5351", amount: "5000" }],
      sampleCategories,
    ),
    false,
  );
});
