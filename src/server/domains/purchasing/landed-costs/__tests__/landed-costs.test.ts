import { computeLandedCostAllocations } from "../landed-costs.engine";
import type { TargetInvoiceItemDetails } from "../landed-costs.repository";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ Assertion failed: ${message}`);
    process.exit(1);
  }
}

console.log("▶ Running Landed Costs Calculation Engine Test...");

const dummyItems: TargetInvoiceItemDetails[] = [
  {
    invoiceItemId: "item-1",
    invoiceId: "inv-1",
    invoiceNumber: "PUR-001",
    productId: "prod-1",
    productName: "قمح صلب",
    productNameAr: "قمح صلب",
    itemClass: "RAW_MATERIAL",
    quantity: 100, // 100 كيس
    unitCost: 1000, // 1000 ريال
    lineTotal: 100000,
    packageWeightKg: 50, // 50 كجم للكيس
    allocatedAdditionalCost: 0,
    currentWarehouseStock: 100, // كامل الكمية في المخزن
    warehouseId: "wh-1",
  },
  {
    invoiceItemId: "item-2",
    invoiceId: "inv-1",
    invoiceNumber: "PUR-001",
    productId: "prod-2",
    productName: "سكر ناعم",
    productNameAr: "سكر ناعم",
    itemClass: "RAW_MATERIAL",
    quantity: 100,
    unitCost: 3000, // 3000 ريال (قيمته 3 أضعاف القمح)
    lineTotal: 300000,
    packageWeightKg: 25, // 25 كجم للكيس
    allocatedAdditionalCost: 0,
    currentWarehouseStock: 100,
    warehouseId: "wh-1",
  },
];

// 1. By Value
const resValue = computeLandedCostAllocations(dummyItems, 40000, "BY_VALUE");
assert(resValue.totalAllocated === 40000, "totalAllocated matches");
assert(resValue.lines[0].allocatedCost === 10000, "25% allocated to line 1");
assert(resValue.lines[1].allocatedCost === 30000, "75% allocated to line 2");
assert(resValue.lines[0].newUnitCost === 1100, "new unit cost for line 1 is 1100");
assert(resValue.lines[1].newUnitCost === 3300, "new unit cost for line 2 is 3300");
assert(resValue.inventoryAbsorbedTotal === 40000, "all absorbed into inventory");
assert(resValue.cogsAbsorbedTotal === 0, "cogs absorbed is 0 when nothing sold");
console.log("  ✔ Test 1 (By Value) passed");

// 2. By Quantity
const resQty = computeLandedCostAllocations(dummyItems, 40000, "BY_QUANTITY");
assert(resQty.lines[0].allocatedCost === 20000, "50% allocated to line 1");
assert(resQty.lines[1].allocatedCost === 20000, "50% allocated to line 2");
console.log("  ✔ Test 2 (By Quantity) passed");

// 3. By Weight
const resWeight = computeLandedCostAllocations(dummyItems, 30000, "BY_WEIGHT");
assert(resWeight.lines[0].allocatedCost === 20000, "66.67% allocated to heavier line 1");
assert(resWeight.lines[1].allocatedCost === 10000, "33.33% allocated to line 2");
console.log("  ✔ Test 3 (By Weight) passed");

// 4. Sold absorption
const partiallySoldItems: TargetInvoiceItemDetails[] = [
  {
    ...dummyItems[0],
    currentWarehouseStock: 40, // 40 remaining, 60 sold
  },
];
const resSold = computeLandedCostAllocations(partiallySoldItems, 10000, "BY_VALUE");
assert(resSold.lines[0].inventoryAbsorbed === 4000, "40% absorbed to remaining inventory");
assert(resSold.lines[0].cogsAbsorbed === 6000, "60% absorbed to COGS for sold goods");
console.log("  ✔ Test 4 (COGS Absorption for pre-sold stock) passed");

// 5. Fraction balancing
const threeItems: TargetInvoiceItemDetails[] = [
  { ...dummyItems[0], invoiceItemId: "1", quantity: 1, unitCost: 10 },
  { ...dummyItems[0], invoiceItemId: "2", quantity: 1, unitCost: 10 },
  { ...dummyItems[0], invoiceItemId: "3", quantity: 1, unitCost: 10 },
];
const resThree = computeLandedCostAllocations(threeItems, 100, "MANUAL");
const sum = resThree.lines.reduce((s, l) => s + l.allocatedCost, 0);
assert(sum === 100, "Sum of fractional allocations equals 100 exactly");
assert(resThree.lines[2].allocatedCost === 33.34, "Last line absorbs 0.01 fractional remainder");
console.log("  ✔ Test 5 (Fraction balancing on last line) passed");

// 6. Cumulative allocation
const cumulativeItems: TargetInvoiceItemDetails[] = [
  {
    ...dummyItems[0],
    allocatedAdditionalCost: 10000, // already had 100 per unit
  },
];
const resCumulative = computeLandedCostAllocations(cumulativeItems, 5000, "BY_VALUE");
assert(resCumulative.lines[0].allocatedCost === 5000, "incremental allocation is 5000");
assert(
  resCumulative.lines[0].newUnitCost === 1150,
  "new unit cost is 1000 + 100 (prior) + 50 (new) = 1150",
);
console.log("  ✔ Test 6 (Cumulative cost allocation without double counting) passed");

console.log("🎉 All Landed Costs calculation tests PASSED!");
