import assert from "node:assert/strict";
import test from "node:test";
import { toCreateSaleItems } from "../sale-payload";
import { hasTrackedStock, isServiceProduct } from "../../../components/sales/invoice-pos-types";
import type { SellableProduct } from "..";

const baseProduct: SellableProduct = {
  id: "item-1",
  sku: "SKU-1",
  barcode: null,
  name: "صنف",
  sale_price: 100,
  tax_rate: 0,
  unit_id: "unit-1",
  item_class: "FINISHED_GOOD",
  item_nature: "GOOD",
  inventory_policy: "TRACKED",
  on_hand: 8,
  base_unit_label: "كيس",
  sale_uoms: [],
  default_sales_uom_id: "unit-1",
  default_sales_factor: 1,
  default_unit_label: "كيس",
};

test("service invoice line uses the server's camelCase contract and a numeric unitPrice", () => {
  const [line] = toCreateSaleItems([
    {
      kind: "service",
      name: "خدمة طحن",
      quantity: 2,
      unit_price: 150,
      tax_rate: 0,
    },
  ]);

  assert.deepEqual(line, {
    productId: null,
    quantity: 2,
    unitPrice: 150,
    taxRate: 0,
    isService: true,
    name: "خدمة طحن",
  });
  assert.equal(typeof line.unitPrice, "number");
});

test("catalog invoice line preserves product, unit, and batch fields for goods and services", () => {
  const [line] = toCreateSaleItems([
    {
      kind: "catalog",
      product_id: "p-1",
      name: "دقيق",
      quantity: 3,
      unit_price: 50,
      tax_rate: 5,
      is_service: false,
      uom_id: "uom-1",
      batch_id: "batch-1",
      batch_number: "LOT-1",
    },
  ]);

  assert.deepEqual(line, {
    productId: "p-1",
    quantity: 3,
    unitPrice: 50,
    taxRate: 5,
    isService: false,
    name: "دقيق",
    batchId: "batch-1",
    batchNumber: "LOT-1",
    uomId: "uom-1",
  });
});

test("service products are labeled as services and never treated as company stock", () => {
  const service = {
    ...baseProduct,
    item_class: "SERVICE",
    item_nature: "SERVICE",
    inventory_policy: "UNTRACKED",
    on_hand: 0,
  } satisfies SellableProduct;

  assert.equal(isServiceProduct(service), true);
  assert.equal(hasTrackedStock(service), false);
  const legacyService = {
    ...baseProduct,
    item_class: null,
    item_nature: null,
    is_service: true,
  } satisfies SellableProduct;
  assert.equal(isServiceProduct(legacyService), true);
  assert.equal(hasTrackedStock(legacyService), false);
  assert.equal(hasTrackedStock(baseProduct), true);
  assert.equal(hasTrackedStock({ ...baseProduct, inventory_policy: "UNTRACKED" }), false);
});
