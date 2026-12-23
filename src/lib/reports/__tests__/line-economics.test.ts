import assert from "node:assert/strict";
import {
  PurchaseAccumulator,
  SalesAccumulator,
  purchaseLineFigures,
  salesCostBasis,
  salesLineFigures,
} from "../line-economics";

// فاتورة: إجمالي 1000، خصم رأس 100 موزع، ضريبة 5% على الصافي.
const lines = [
  { quantity: 3, unit_price: 150, tax: 20.25, total: 425.25, net_amount: 405, line_cost: 300 },
  { quantity: 1, unit_price: 150, tax: 6.75, total: 141.75, net_amount: 135, line_cost: 100 },
  { quantity: 2, unit_price: 100, tax: 9, total: 189, net_amount: 180, line_cost: 50 },
  { quantity: 1, unit_price: 200, tax: 9, total: 189, net_amount: 180, line_cost: 0 },
];

{
  const f = salesLineFigures(lines[0]);
  assert.equal(f.gross, 450);
  assert.equal(f.net, 405);
  assert.equal(f.discount, 45);
  assert.equal(f.cost, 300);
}

{
  const acc = new SalesAccumulator();
  for (const l of lines) acc.addRow(l);
  const t = acc.result();
  assert.equal(t.grossSales, 1000);
  assert.equal(t.itemDiscounts, 100);
  assert.equal(t.netSales, 900, "صافي المبيعات = الإجمالي − الخصم، بلا ضريبة (مثل قيد الإيراد)");
  assert.equal(t.totalTax, 45);
  assert.equal(t.grandTotal, 945);
  assert.equal(t.totalCost, 450);
  assert.equal(t.grossMargin, 450);
  assert.equal(t.marginPercentage, 50);
  assert.equal(salesCostBasis(t), "ACTUAL");
}

// صنف بلا تكلفة محسوبة لا يُعامل صفرًا ولا يرفع الهامش إلى 100%.
{
  const acc = new SalesAccumulator();
  acc.addRow({ quantity: 1, unit_price: 100, tax: 0, total: 100, line_cost: 60 });
  acc.addRow({ quantity: 1, unit_price: 300, tax: 0, total: 300, line_cost: null });
  const t = acc.result();
  assert.equal(t.netSales, 400);
  assert.equal(t.totalCost, 60);
  assert.equal(t.costedNetSales, 100);
  assert.equal(t.uncostedNetSales, 300);
  assert.equal(t.uncostedLines, 1);
  assert.equal(t.grossMargin, 40);
  assert.equal(t.marginPercentage, 40);
  assert.equal(salesCostBasis(t), "MIXED");
}

{
  const acc = new SalesAccumulator();
  acc.addRow({ quantity: 2, unit_price: 50, tax: 0, total: 100, line_cost: null });
  const t = acc.result();
  assert.equal(t.totalCost, null);
  assert.equal(t.grossMargin, null);
  assert.equal(t.marginPercentage, null);
  assert.equal(salesCostBasis(t), "REFERENCE_ONLY");
}

// بلا net_amount (عرض قديم) يُشتق الصافي من total − tax.
assert.equal(salesLineFigures({ quantity: 1, unit_price: 100, tax: 5, total: 105 }).net, 100);

// المشتريات: خصم 10% وتكاليف شحن 30 محمّلة على السطر.
{
  const f = purchaseLineFigures({
    quantity: 10,
    unit_cost: 20,
    tax: 0,
    total: 180,
    net_amount: 180,
    allocated_additional_cost: 30,
  });
  assert.equal(f.gross, 200);
  assert.equal(f.discount, 20);
  assert.equal(f.net, 180);
  assert.equal(f.inventoryCost, 230, "المخزون يُحمَّل بالإجمالي + التكاليف الإضافية");
  const t = new PurchaseAccumulator().add(f).result();
  assert.equal(t.netPurchases, 180);
  assert.equal(t.additionalCosts, 30);
}

console.log("line-economics: all assertions passed");
