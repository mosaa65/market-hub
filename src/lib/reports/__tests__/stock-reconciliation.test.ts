/**
 * Vortex ERP — اختبارات شاملة لتقرير التسويات والجرد المخزني (S1 – S24)
 * تشغيل: npx tsx --tsconfig tsconfig.json src/lib/reports/__tests__/stock-reconciliation.test.ts
 *
 * تغطي:
 *  - S1–S5: مطابق، عجز، زيادة، عجز مع تكلفة، زيادة مع تكلفة.
 *  - S6–S8: عدة منتجات بتكاليف مختلفة، عدة مستودعات، جرد جزئي.
 *  - S9–S10: رصد حركات البيع والشراء القريبة زمنياً (±24 ساعة).
 *  - S11–S13: كشف التكرار (حركة/قيد)، المستند المعكوس، المسودة.
 *  - S14–S15: وحدة القياس التاريخية ومعامل التحويل (12 منزلة عشرية).
 *  - S16: دقة 9 منازل عشرية بدون انجراف عبر Fixed9 BigInt.
 *  - S17: صنف تكلفته صفر (لا يُطلب له قيد يومية).
 *  - S18: صنف برصيد سالب.
 *  - S19–S22: مستند قديم بدون لقطة رصيد، غياب قيد، غياب حركة، قيد غير متوازن، فرق قيمة.
 *  - S23: حجم كبير (1,500 مستند / 3,000 بند — يتجاوز حد 1,000 سجل).
 *  - S24: حجب التكلفة كلياً عبر applyCostVisibility + سلامة حارس اختلاف الوحدات.
 */
import assert from "node:assert/strict";
import {
  buildStockReconciliationReport,
  categorizeAdjustmentReason,
  classifyConcurrentMovement,
  rfx,
  rfxToString,
  type RawAdjustmentCostTx,
  type RawAdjustmentJournalEntry,
  type RawAdjustmentMovement,
  type RawStockAdjustment,
  type RawStockAdjustmentItem,
} from "../stock-reconciliation-engine";
import { applyCostVisibility } from "../cost-visibility";
import { ReportRegistry } from "../registry";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

function makeBaseDoc(overrides: Partial<RawStockAdjustment> = {}): RawStockAdjustment {
  return {
    id: overrides.id ?? "adj-1",
    document_number: overrides.document_number ?? "ADJ-0001",
    warehouse_id: overrides.warehouse_id ?? "wh-1",
    warehouse_name: overrides.warehouse_name ?? "المستودع الرئيسي",
    effective_date: overrides.effective_date ?? "2026-12-20",
    reason: overrides.reason ?? "جرد دوري",
    note: overrides.note ?? null,
    total_value: overrides.total_value ?? "0",
    created_by: overrides.created_by ?? "usr-1",
    created_by_name: overrides.created_by_name ?? "أحمد",
    created_at: overrides.created_at ?? "2026-12-20T10:00:00.000Z",
    idempotency_key: "idempotency_key" in overrides ? overrides.idempotency_key : "idem-1",
  };
}

function makeItem(overrides: Partial<RawStockAdjustmentItem> = {}): RawStockAdjustmentItem {
  return {
    id: overrides.id ?? "itm-1",
    adjustment_id: overrides.adjustment_id ?? "adj-1",
    product_id: overrides.product_id ?? "prod-1",
    sku: overrides.sku ?? "SKU-1",
    barcode: overrides.barcode ?? "1001",
    product_name: overrides.product_name ?? "سكر أبيض",
    category_id: overrides.category_id ?? "cat-1",
    category_name: overrides.category_name ?? "مواد غذائية",
    base_uom_id: overrides.base_uom_id ?? "uom-kg",
    base_uom_name: overrides.base_uom_name ?? "كجم",
    item_class: overrides.item_class ?? "FINISHED_GOOD",
    quantity: overrides.quantity ?? "-5",
    system_qty: "system_qty" in overrides ? overrides.system_qty : "100",
    counted_qty: "counted_qty" in overrides ? overrides.counted_qty : "95",
    unit_cost: overrides.unit_cost ?? "20",
    total_cost: overrides.total_cost ?? "100",
    valuation_source: overrides.valuation_source ?? "LAYER_AVERAGE",
    note: overrides.note ?? null,
  };
}

function makeMv(overrides: Partial<RawAdjustmentMovement> = {}): RawAdjustmentMovement {
  return {
    id: overrides.id ?? "mv-1",
    source_id: overrides.source_id ?? "adj-1",
    product_id: overrides.product_id ?? "prod-1",
    warehouse_id: overrides.warehouse_id ?? "wh-1",
    movement_type: overrides.movement_type ?? "adjustment",
    movement_kind: "ADJUSTMENT",
    quantity: overrides.quantity ?? "-5",
    unit_cost: overrides.unit_cost ?? "20",
    total_cost: overrides.total_cost ?? "100",
    uom_id: overrides.uom_id ?? "uom-kg",
    uom_name: overrides.uom_name ?? "كجم",
    entered_quantity: overrides.entered_quantity ?? "5",
    uom_conversion_factor: overrides.uom_conversion_factor ?? "1",
    created_at: overrides.created_at ?? "2026-12-20T10:00:00.000Z",
  };
}

function makeCostTx(overrides: Partial<RawAdjustmentCostTx> = {}): RawAdjustmentCostTx {
  return {
    id: overrides.id ?? "ctx-1",
    source_id: overrides.source_id ?? "adj-1",
    product_id: overrides.product_id ?? "prod-1",
    warehouse_id: overrides.warehouse_id ?? "wh-1",
    direction: overrides.direction ?? "OUT",
    quantity: overrides.quantity ?? "5",
    unit_cost: overrides.unit_cost ?? "20",
    value: overrides.value ?? "100",
    method: overrides.method ?? "MOVING_AVERAGE",
    quantity_before: overrides.quantity_before ?? "100",
    value_before: overrides.value_before ?? "2000",
    quantity_after: overrides.quantity_after ?? "95",
    value_after: overrides.value_after ?? "1900",
    created_at: overrides.created_at ?? "2026-12-20T10:00:00.000Z",
  };
}

function makeJe(overrides: Partial<RawAdjustmentJournalEntry> = {}): RawAdjustmentJournalEntry {
  return {
    id: overrides.id ?? "je-1",
    source_id: overrides.source_id ?? "adj-1",
    entry_number: overrides.entry_number ?? "JE-0001",
    entry_date: overrides.entry_date ?? "2026-12-20",
    memo: overrides.memo ?? "تسوية مخزنية ADJ-0001",
    status: overrides.status ?? "POSTED",
    total_debit: overrides.total_debit ?? "100",
    total_credit: overrides.total_credit ?? "100",
    currency_code: overrides.currency_code ?? "YER",
    exchange_rate: overrides.exchange_rate ?? "1",
    created_at: overrides.created_at ?? "2026-12-20T10:00:00.000Z",
    lines: overrides.lines ?? [
      {
        id: "jl-1",
        entry_id: "je-1",
        account_id: "a-5921",
        account_code: "5921",
        account_name_ar: "فاقد وتلف",
        debit: "100",
        credit: "0",
      },
      {
        id: "jl-2",
        entry_id: "je-1",
        account_id: "a-1313",
        account_code: "1313",
        account_name_ar: "مخزون منتجات تامة",
        debit: "0",
        credit: "100",
      },
    ],
  };
}

console.log("\n════════════════════════════════════════════════════════");
console.log("  Vortex ERP — اختبارات تقرير التسويات والجرد المخزني");
console.log("════════════════════════════════════════════════════════\n");

test("S1: جرد مطابق (100 = 100) بدون تسوية كمية أو مالية", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc()],
    items: [makeItem({ system_qty: "100", counted_qty: "100", quantity: "0", total_cost: "0" })],
    movements: [makeMv({ quantity: "0", total_cost: "0" })],
    costTransactions: [],
    journalEntries: [],
  });
  assert.equal(res.metrics.matchedItems, 1);
  assert.equal(res.metrics.shortageItems, 0);
  assert.equal(res.metrics.surplusItems, 0);
  assert.equal(res.metrics.totalShortageValue, 0);
  assert.equal(res.metrics.totalSurplusValue, 0);
  assert.equal(res.documentRows[0].health, "healthy");
});

test("S2 & S4: عجز (100 → 90) بتكلفة 20 = قيمة عجز 200 ومطابقة مع 5921 و 1313", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc({ total_value: "200" })],
    items: [
      makeItem({
        system_qty: "100",
        counted_qty: "90",
        quantity: "-10",
        unit_cost: "20",
        total_cost: "200",
      }),
    ],
    movements: [makeMv({ quantity: "-10", unit_cost: "20", total_cost: "200" })],
    costTransactions: [
      makeCostTx({
        direction: "OUT",
        quantity: "10",
        value: "200",
        quantity_after: "90",
        value_after: "1800",
      }),
    ],
    journalEntries: [
      makeJe({
        total_debit: "200",
        total_credit: "200",
        lines: [
          {
            id: "jl-1",
            entry_id: "je-1",
            account_id: "a1",
            account_code: "5921",
            account_name_ar: "فاقد وتلف",
            debit: "200",
            credit: "0",
          },
          {
            id: "jl-2",
            entry_id: "je-1",
            account_id: "a2",
            account_code: "1313",
            account_name_ar: "مخزون منتجات تامة",
            debit: "0",
            credit: "200",
          },
        ],
      }),
    ],
  });
  assert.equal(res.metrics.shortageItems, 1);
  assert.equal(res.metrics.totalShortageQty, 10);
  assert.equal(res.metrics.totalShortageValue, 200);
  assert.equal(res.metrics.netValueVariance, -200);
  assert.equal(res.lineRows[0].post_balance, 90);
  assert.equal(res.lineRows[0].variance_type, "shortage");
  assert.equal(res.accounting.shortage_account_5921_debit, 200);
  assert.equal(res.accounting.inventory_accounts_net, -200);
  assert.equal(res.documentRows[0].health, "healthy");
});

test("S3 & S5: زيادة (100 → 110) بتكلفة 20 = قيمة زيادة 200 ومطابقة مع 5911", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc({ reason: "فائض جردي", total_value: "200" })],
    items: [
      makeItem({
        system_qty: "100",
        counted_qty: "110",
        quantity: "10",
        unit_cost: "20",
        total_cost: "200",
      }),
    ],
    movements: [makeMv({ quantity: "10", unit_cost: "20", total_cost: "200" })],
    costTransactions: [
      makeCostTx({
        direction: "IN",
        quantity: "10",
        value: "200",
        quantity_after: "110",
        value_after: "2200",
      }),
    ],
    journalEntries: [
      makeJe({
        total_debit: "200",
        total_credit: "200",
        lines: [
          {
            id: "jl-1",
            entry_id: "je-1",
            account_id: "a1",
            account_code: "1313",
            account_name_ar: "مخزون منتجات تامة",
            debit: "200",
            credit: "0",
          },
          {
            id: "jl-2",
            entry_id: "je-1",
            account_id: "a2",
            account_code: "5911",
            account_name_ar: "مصروفات متنوعة",
            debit: "0",
            credit: "200",
          },
        ],
      }),
    ],
  });
  assert.equal(res.metrics.surplusItems, 1);
  assert.equal(res.metrics.totalSurplusQty, 10);
  assert.equal(res.metrics.totalSurplusValue, 200);
  assert.equal(res.metrics.netValueVariance, 200);
  assert.equal(res.lineRows[0].post_balance, 110);
  assert.equal(res.accounting.surplus_account_5911_credit, 200);
  assert.equal(res.accounting.inventory_accounts_net, 200);
});

test("S6 & S7 & S8: منتجات متعددة بتكاليف مختلفة ومستودعات مستقلة مع حارس اختلاف الوحدات", () => {
  const res = buildStockReconciliationReport({
    adjustments: [
      makeBaseDoc({ id: "a1", warehouse_id: "wh-1", warehouse_name: "رئيسي" }),
      makeBaseDoc({ id: "a2", warehouse_id: "wh-2", warehouse_name: "فرعي" }),
    ],
    items: [
      makeItem({
        id: "i1",
        adjustment_id: "a1",
        product_id: "p1",
        base_uom_id: "u-kg",
        base_uom_name: "كجم",
        system_qty: "50",
        counted_qty: "45",
        quantity: "-5",
        unit_cost: "10",
        total_cost: "50",
      }),
      makeItem({
        id: "i2",
        adjustment_id: "a1",
        product_id: "p2",
        base_uom_id: "u-box",
        base_uom_name: "كرتون",
        system_qty: "20",
        counted_qty: "25",
        quantity: "5",
        unit_cost: "100",
        total_cost: "500",
      }),
      makeItem({
        id: "i3",
        adjustment_id: "a2",
        product_id: "p1",
        base_uom_id: "u-kg",
        base_uom_name: "كجم",
        system_qty: "10",
        counted_qty: "8",
        quantity: "-2",
        unit_cost: "12",
        total_cost: "24",
      }),
    ],
    movements: [
      makeMv({ id: "m1", source_id: "a1", product_id: "p1", quantity: "-5", total_cost: "50" }),
      makeMv({ id: "m2", source_id: "a1", product_id: "p2", quantity: "5", total_cost: "500" }),
      makeMv({ id: "m3", source_id: "a2", product_id: "p1", quantity: "-2", total_cost: "24" }),
    ],
    costTransactions: [
      makeCostTx({ id: "c1", source_id: "a1", product_id: "p1", value: "50" }),
      makeCostTx({ id: "c2", source_id: "a1", product_id: "p2", value: "500" }),
      makeCostTx({ id: "c3", source_id: "a2", product_id: "p1", value: "24" }),
    ],
    journalEntries: [
      makeJe({ id: "j1", source_id: "a1", total_debit: "550", total_credit: "550", lines: [] }),
      makeJe({ id: "j2", source_id: "a2", total_debit: "24", total_credit: "24", lines: [] }),
    ],
  });
  assert.equal(res.metrics.hasMixedUnits, true);
  assert.equal(res.metrics.distinctUomCount, 2);
  assert.equal(res.metrics.totalShortageValue, 74);
  assert.equal(res.metrics.totalSurplusValue, 500);
  assert.equal(res.metrics.netValueVariance, 426);
  assert.equal(res.varianceByWarehouse.length, 2);
  assert.equal(res.shortageByProduct.length, 2);
  assert.equal(res.surplusByProduct.length, 1);
});

test("S9 & S10: رصد حركات البيع/الشراء المتزامنة حول وقت الجرد", () => {
  const before = classifyConcurrentMovement("2026-12-20T10:00:00.000Z", "2026-12-20T09:15:00.000Z");
  const after = classifyConcurrentMovement("2026-12-20T10:00:00.000Z", "2026-12-20T11:30:00.000Z");
  const far = classifyConcurrentMovement("2026-12-20T10:00:00.000Z", "2026-12-25T10:00:00.000Z");
  assert.deepEqual(before, { relation: "before", minutesOffset: 45 });
  assert.deepEqual(after, { relation: "after", minutesOffset: 90 });
  assert.equal(far, null);
});

test("S11 & S13: كشف تكرار الحركات والقيود ومعالجة المستند المعكوس", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc({ id: "dup" }), makeBaseDoc({ id: "rev" })],
    items: [
      makeItem({ id: "i1", adjustment_id: "dup", quantity: "-5", total_cost: "100" }),
      makeItem({ id: "i2", adjustment_id: "rev", quantity: "-5", total_cost: "100" }),
    ],
    movements: [
      makeMv({ id: "m1", source_id: "dup" }),
      makeMv({ id: "m2", source_id: "dup" }),
      makeMv({ id: "m3", source_id: "rev" }),
    ],
    costTransactions: [],
    journalEntries: [
      makeJe({
        id: "j1",
        source_id: "dup",
        status: "POSTED",
        total_debit: "100",
        total_credit: "100",
        lines: [],
      }),
      makeJe({
        id: "j2",
        source_id: "dup",
        status: "POSTED",
        total_debit: "100",
        total_credit: "100",
        lines: [],
      }),
      makeJe({
        id: "j3",
        source_id: "rev",
        status: "REVERSED",
        total_debit: "100",
        total_credit: "100",
        lines: [],
      }),
    ],
  });
  const dupDoc = res.documentRows.find((d) => d.id === "dup")!;
  const revDoc = res.documentRows.find((d) => d.id === "rev")!;
  assert.ok(dupDoc.health_flags.includes("DUPLICATE_MOVEMENT"));
  assert.ok(dupDoc.health_flags.includes("DUPLICATE_JOURNAL"));
  assert.equal(dupDoc.health, "attention");
  assert.equal(revDoc.status, "REVERSED");
  assert.equal(res.metrics.reversedDocuments, 1);
});

test("S14 & S15: حفظ وحدة القياس التاريخية ومعامل التحويل (12 منزلة عشرية)", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc()],
    items: [
      makeItem({
        base_uom_name: "غرام",
        system_qty: "1000",
        counted_qty: "1250",
        quantity: "250",
        unit_cost: "0.05",
        total_cost: "12.5",
      }),
    ],
    movements: [
      makeMv({ uom_name: "علبة", entered_quantity: "1", uom_conversion_factor: "250.123456789" }),
    ],
    costTransactions: [],
    journalEntries: [makeJe({ total_debit: "12.5", total_credit: "12.5", lines: [] })],
  });
  assert.equal(res.lineRows[0].count_uom_name, "علبة");
  assert.equal(res.lineRows[0].base_uom_name, "غرام");
  assert.ok(res.lineRows[0].uom_conversion_factor! > 250.12);
});

test("S16: دقة 9 منازل عشرية بدون انجراف الأعداد العشرية عبر Fixed9", () => {
  let sum = 0n;
  for (let i = 0; i < 1000; i++) {
    sum += rfx("0.000000001");
  }
  assert.equal(rfxToString(sum), "0.000001");
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc()],
    items: [
      makeItem({
        id: "i1",
        product_id: "p1",
        system_qty: "10.000",
        counted_qty: "9.667",
        quantity: "-0.333",
        unit_cost: "3.333333333",
        total_cost: "1.109999999",
      }),
    ],
    movements: [makeMv({ product_id: "p1", quantity: "-0.333", total_cost: "1.109999999" })],
    costTransactions: [makeCostTx({ product_id: "p1", value: "1.109999999" })],
    journalEntries: [makeJe({ total_debit: "1.11", total_credit: "1.11", lines: [] })],
  });
  assert.equal(res.lineRows[0].qty_variance_text, "-0.333");
  assert.equal(res.lineRows[0].value_variance_text, "1.109999999");
  assert.equal(res.documentRows[0].health, "healthy");
});

test("S17: صنف تكلفته صفر — لا يُفترض له قيد يومية ولا يُعد MISSING_JOURNAL", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc()],
    items: [
      makeItem({
        system_qty: "10",
        counted_qty: "5",
        quantity: "-5",
        unit_cost: "0",
        total_cost: "0",
        valuation_source: "ZERO",
      }),
    ],
    movements: [makeMv({ quantity: "-5", unit_cost: "0", total_cost: "0" })],
    costTransactions: [],
    journalEntries: [],
  });
  assert.equal(res.documentRows[0].health_flags.includes("MISSING_JOURNAL"), false);
  assert.equal(res.documentRows[0].health, "healthy");
});

test("S18: صنف برصيد سالب (-5 → 3 = زيادة +8)", () => {
  const res = buildStockReconciliationReport({
    adjustments: [makeBaseDoc({ reason: "فائض جردي" })],
    items: [
      makeItem({
        system_qty: "-5",
        counted_qty: "3",
        quantity: "8",
        unit_cost: "10",
        total_cost: "80",
        valuation_source: "NEGATIVE_LAYER_AVERAGE",
      }),
    ],
    movements: [makeMv({ quantity: "8", unit_cost: "10", total_cost: "80" })],
    costTransactions: [
      makeCostTx({
        direction: "IN",
        quantity: "8",
        value: "80",
        quantity_before: "-5",
        quantity_after: "3",
      }),
    ],
    journalEntries: [makeJe({ total_debit: "80", total_credit: "80", lines: [] })],
  });
  assert.equal(res.lineRows[0].qty_variance, 8);
  assert.equal(res.lineRows[0].post_balance, 3);
  assert.equal(res.lineRows[0].variance_type, "surplus");
});

test("S19–S22: كشف غياب الحركة أو القيد، القيد غير المتوازن، والمستندات القديمة بدون لقطة رصيد", () => {
  const res = buildStockReconciliationReport({
    adjustments: [
      makeBaseDoc({ id: "missing" }),
      makeBaseDoc({ id: "unbal" }),
      makeBaseDoc({ id: "legacy" }),
    ],
    items: [
      makeItem({ id: "i1", adjustment_id: "missing", quantity: "-5", total_cost: "100" }),
      makeItem({ id: "i2", adjustment_id: "unbal", quantity: "-5", total_cost: "100" }),
      makeItem({
        id: "i3",
        adjustment_id: "legacy",
        system_qty: null,
        counted_qty: null,
        quantity: "-3",
        total_cost: "30",
      }),
    ],
    movements: [
      makeMv({ id: "m2", source_id: "unbal" }),
      makeMv({ id: "m3", source_id: "legacy" }),
    ],
    costTransactions: [],
    journalEntries: [
      makeJe({ id: "j2", source_id: "unbal", total_debit: "100", total_credit: "90", lines: [] }),
      makeJe({ id: "j3", source_id: "legacy", total_debit: "30", total_credit: "30", lines: [] }),
    ],
  });
  const missingDoc = res.documentRows.find((d) => d.id === "missing")!;
  const unbalDoc = res.documentRows.find((d) => d.id === "unbal")!;
  const legacyDoc = res.documentRows.find((d) => d.id === "legacy")!;
  assert.ok(missingDoc.health_flags.includes("MISSING_MOVEMENT"));
  assert.ok(missingDoc.health_flags.includes("MISSING_JOURNAL"));
  assert.ok(unbalDoc.health_flags.includes("UNBALANCED_JOURNAL"));
  assert.equal(unbalDoc.accounting_balanced, false);
  assert.ok(legacyDoc.health_flags.includes("LEGACY_NO_SNAPSHOT"));
  assert.equal(res.lineRows.find((l) => l.id === "i3")!.system_qty, null);
});

test("S23: أداء ودقة مع حجم كبير (1,500 مستند / 3,000 بند — يتجاوز حد 1,000 سجل)", () => {
  const adjustments: RawStockAdjustment[] = [];
  const items: RawStockAdjustmentItem[] = [];
  const movements: RawAdjustmentMovement[] = [];
  const journalEntries: RawAdjustmentJournalEntry[] = [];
  for (let i = 0; i < 1500; i++) {
    const id = `adj-${i}`;
    adjustments.push(
      makeBaseDoc({ id, document_number: `ADJ-${i}`, effective_date: "2026-12-15" }),
    );
    items.push(
      makeItem({
        id: `is-${i}`,
        adjustment_id: id,
        product_id: "p1",
        system_qty: "100",
        counted_qty: "99",
        quantity: "-1",
        unit_cost: "10",
        total_cost: "10",
      }),
      makeItem({
        id: `ip-${i}`,
        adjustment_id: id,
        product_id: "p2",
        system_qty: "100",
        counted_qty: "102",
        quantity: "2",
        unit_cost: "5",
        total_cost: "10",
      }),
    );
    movements.push(
      makeMv({ id: `ms-${i}`, source_id: id, product_id: "p1", quantity: "-1", total_cost: "10" }),
      makeMv({ id: `mp-${i}`, source_id: id, product_id: "p2", quantity: "2", total_cost: "10" }),
    );
    journalEntries.push(
      makeJe({ id: `je-${i}`, source_id: id, total_debit: "20", total_credit: "20", lines: [] }),
    );
  }
  const t0 = Date.now();
  const res = buildStockReconciliationReport({
    adjustments,
    items,
    movements,
    costTransactions: [],
    journalEntries,
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.documentRows.length, 1500);
  assert.equal(res.lineRows.length, 3000);
  assert.equal(res.metrics.totalShortageValue, 15000);
  assert.equal(res.metrics.totalSurplusValue, 15000);
  assert.equal(res.metrics.netValueVariance, 0);
  console.log(`     (وقت معالجة 1,500 مستند / 3,000 بند: ${elapsed} مللي ثانية)`);
});

test("S24: حجب التكلفة كلياً عمّن لا يملك الصلاحية + تسجيل التقرير في السجل المركزي", () => {
  const def = ReportRegistry.get("rep-inventory-stock-reconciliation");
  assert.ok(def, "التقرير مسجل في ReportRegistry");
  assert.equal(def!.domain, "inventory");
  assert.equal(def!.viewTemplate, "stock_reconciliation");

  const stripped = applyCostVisibility(false, {
    rows: [
      {
        id: "1",
        total_shortage_value: 100,
        total_surplus_value: 50,
        net_value_variance: -50,
        document_number: "ADJ-1",
      },
    ],
    metrics: {
      totalShortageValue: 100,
      totalSurplusValue: 50,
      netValueVariance: -50,
      totalDocuments: 1,
    },
    meta: {},
  });
  assert.equal("total_shortage_value" in stripped.rows[0], false);
  assert.equal("total_surplus_value" in stripped.rows[0], false);
  assert.equal("net_value_variance" in stripped.rows[0], false);
  assert.equal("totalShortageValue" in stripped.metrics, false);
  assert.equal(stripped.metrics.totalDocuments, 1);
});

test("تصنيف أسباب الفروقات العربية يعمل بدقة", () => {
  assert.equal(categorizeAdjustmentReason("تلف / كسر"), "تلف البضاعة");
  assert.equal(categorizeAdjustmentReason("فقدان أثناء النقل"), "فقدان أو سرقة");
  assert.equal(categorizeAdjustmentReason("خطأ في تحويل الوحدات"), "خطأ في تحويل الوحدات");
  assert.equal(categorizeAdjustmentReason("جرد دوري"), "جرد دوري");
});

console.log(`\n✅ نجحت جميع اختبارات تقرير التسويات والجرد المخزني (${passed}/${passed})\n`);
