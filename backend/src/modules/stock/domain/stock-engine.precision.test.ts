/**
 * اختبارات الدقة الإلزامية: تحويل الكرتون/العلبة، المتوسط المرجح، البيع الجزئي،
 * المرتجعات، والتحويل المتكرر — مع طبقة تكلفة تُخزَّن «نصًا» بدقة numeric(28,9)
 * كما في PostgreSQL، فلا يمر أي رقم بـ Number في مسار التخزين.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { PoolClient } from "pg";
import { StockEngine, type StockDeltaArgs } from "./stock-engine";
import type { StockRepository } from "../infrastructure/stock.repository";
import { fx, fxToString } from "../../../core/numeric/fixed-decimal";

const P = "11111111-1111-4111-8111-111111111111";
const W = "22222222-2222-4222-8222-222222222222";

/** يحاكي عمود numeric(28,9): يقرب النص المكتوب إلى 9 منازل. */
const numeric9 = (v: number | string) => fxToString(fx(v));

function fixture() {
  const state = {
    inv: 0,
    layerQty: "0",
    layerVal: "0",
    movements: [] as Array<{
      id: string;
      totalCost?: string;
      unitCost?: number;
      signedQty: number;
    }>,
    costTxs: [] as any[],
  };
  const repo = {
    companyCostingMethod: async () => "MOVING_AVERAGE",
    companyAllowsNegativeSales: async () => false,
    companyAllowsNegativeProduction: async () => false,
    companyAllowsNegativeMillingFuel: async () => false,
    itemNatureAndPolicy: async () => ({ nature: "GOOD", policy: "TRACKED" }),
    lockInventoryQty: async () => state.inv,
    upsertInventory: async (_t: PoolClient, _k: unknown, q: number) => {
      state.inv = q;
    },
    lockCostLayer: async () => ({
      qty: Number(state.layerQty),
      value: Number(state.layerVal),
      qtyText: state.layerQty,
      valueText: state.layerVal,
    }),
    costLayerValue: async () => Number(state.layerVal),
    upsertCostLayer: async (
      _t: PoolClient,
      _k: unknown,
      d: { qty1: number; val1: number | string },
    ) => {
      state.layerQty = numeric9(d.qty1);
      state.layerVal = numeric9(d.val1);
    },
    productCostPrice: async () => 0,
    setStockEngine: async () => {},
    insertStockMovement: async (_t: PoolClient, a: { signedQty: number }) => {
      const id = `m${state.movements.length + 1}`;
      state.movements.push({ id, signedQty: a.signedQty });
      return id;
    },
    updateMovementCosts: async (
      _t: PoolClient,
      id: string,
      total: number | string,
      unit: number,
    ) => {
      const m = state.movements.find((x) => x.id === id)!;
      m.totalCost = String(total);
      m.unitCost = unit;
    },
    tagMovementUom: async () => {},
    insertCostTransaction: async (_t: PoolClient, t: any) => state.costTxs.push(t),
    insertCostAudit: async () => {},
  } as unknown as StockRepository;
  const tx = {
    query: async (sql: string) =>
      sql.includes("FROM public.item_cost_layers") ? { rows: [{ avg_cost: null }] } : { rows: [] },
  } as unknown as PoolClient;
  const engine = new StockEngine(repo);

  const base: Omit<StockDeltaArgs, "signedQty" | "unitCost" | "movementKind" | "sourceType"> = {
    productId: P,
    warehouseId: W,
    ownerType: "COMPANY",
    ownerId: null,
    sourceId: null,
    note: null,
    actorId: null,
    movementTypeLegacy: null,
  };

  /** شراء كراتين: الكمية تُرحَّل بوحدة الأساس (علبة) والقيمة الدقيقة = صافي السطر. */
  const buyCartons = (cartons: number, perCarton: number, cartonCost: number) => {
    const qty = cartons * perCarton;
    const lineValue = cartons * cartonCost;
    return engine.postStockDelta(tx, {
      ...base,
      signedQty: qty,
      unitCost: lineValue / qty,
      exactValue: lineValue,
      movementKind: "RECEIPT",
      sourceType: "purchase_invoice",
      uom: { uomId: null, enteredQuantity: cartons, factor: perCarton },
    });
  };
  const sell = (qty: number) =>
    engine.postStockDelta(tx, {
      ...base,
      signedQty: -qty,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
    });
  const salesReturn = (qty: number, unitCost: number) =>
    engine.postStockDelta(tx, {
      ...base,
      signedQty: qty,
      unitCost,
      movementKind: "RECEIPT",
      sourceType: "sales_return",
    });
  return { state, buyCartons, sell, salesReturn };
}

for (const [perCarton, cost] of [
  [24, 43000],
  [48, 43000],
  [12, 10000],
] as const) {
  test(`carton of ${perCarton} at ${cost}: inventory keeps the exact carton value`, async () => {
    const f = fixture();
    const r = await f.buyCartons(1, perCarton, cost);
    // بدون القيمة الدقيقة كانت 1,791.666666667 × 24 = 43,000.000000008.
    assert.equal(f.state.layerVal, String(cost));
    assert.equal(r.layerDelta, cost);
    assert.equal(r.exactValue, cost);
    assert.equal(f.state.layerQty, String(perCarton));
  });
}

test("selling every unit one by one releases exactly the purchase cost (no hidden residue)", async () => {
  const f = fixture();
  await f.buyCartons(1, 24, 43000);
  let cogs = fx(0);
  for (let i = 0; i < 24; i++) {
    const r = await f.sell(1);
    cogs += fx(String(r.exactValue));
  }
  assert.equal(fxToString(cogs), "43000");
  assert.equal(f.state.layerVal, "0");
  assert.equal(f.state.layerQty, "0");
});

test("weighted average across purchases with different costs stays exact", async () => {
  const f = fixture();
  await f.buyCartons(1, 24, 43000); // 24 @ 1791.666…
  await f.buyCartons(2, 48, 43000); // 96 @ 895.833…
  await f.buyCartons(1, 12, 10000); // 12 @ 833.333…
  assert.equal(f.state.layerVal, "139000");
  assert.equal(f.state.layerQty, "132");
  // بيع جزء: 50 علبة بمتوسط 139000/132
  const r = await f.sell(50);
  assert.equal(r.unitCost, Number(numeric9(139000 / 132)));
  // الباقي + ما صُرف = الإجمالي بالضبط
  assert.equal(fxToString(fx(f.state.layerVal) + fx(String(r.exactValue))), "139000");
  assert.equal(f.state.layerQty, "82");
});

test("partial sale, return, then full clearance keeps value consistent", async () => {
  const f = fixture();
  await f.buyCartons(1, 24, 43000);
  const sold = await f.sell(10);
  await f.salesReturn(4, sold.unitCost); // مرتجع بنفس تكلفة الصرف
  assert.equal(f.state.layerQty, "18");
  const rest = await f.sell(18);
  const totalOut =
    fx(String(sold.exactValue)) - fx(String(sold.unitCost * 4)) + fx(String(rest.exactValue));
  // ما خرج صافيًا = 43,000 ± فرق تقريب تكلفة المرتجع (≤ 1e-8) — ولا تبقى قيمة يتيمة.
  assert.ok(Math.abs(Number(fxToString(totalOut)) - 43000) < 1e-6);
  assert.equal(f.state.layerVal, "0");
});

test("repeated carton↔unit conversions do not drift", async () => {
  // التحويل بين الوحدات لا يُنشئ حركة قيمة: الكمية الأساسية واحدة. نحاكي 1000 تحويل
  // ذهابًا وإيابًا عبر المعامل بالحساب الدقيق ونتأكد أن الكمية والقيمة لا تنحرفان.
  let units = fx(24);
  for (let i = 0; i < 1000; i++) {
    const cartons = units / 24n; // Fixed9 ÷ عدد صحيح دقيق هنا (24 تقسم 24)
    units = cartons * 24n;
  }
  assert.equal(fxToString(units), "24");
  const f = fixture();
  await f.buyCartons(1, 24, 43000);
  for (let i = 0; i < 50; i++) {
    const out = await f.sell(24);
    await f.salesReturn(24, out.exactValue / 24);
    // نعيد ضبط القيمة الدقيقة كما لو كانت إعادة استلام الكرتون كاملًا
  }
  assert.equal(f.state.layerQty, "24");
  assert.ok(Math.abs(Number(f.state.layerVal) - 43000) < 1e-6);
});
