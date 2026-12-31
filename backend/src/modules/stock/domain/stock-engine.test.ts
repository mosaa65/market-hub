import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { StockEngine } from "./stock-engine";
import type {
  InsertMovementArgs,
  StockKeys,
  StockRepository,
} from "../infrastructure/stock.repository";

interface SimState {
  allowNegativeSales: boolean;
  allowNegativeProduction: boolean;
  allowNegativeMillingFuel: boolean;
  inventoryQty: number;
  layerQty: number;
  layerVal: number;
  productCost: number;
  movements: Array<
    InsertMovementArgs & {
      id: string;
      totalCost?: number;
      uom?: { uomId: string; enteredQuantity: number; factor: number };
      uomTaggedWithEngineOn?: boolean;
    }
  >;
  costTxs: any[];
  audits: any[];
  stockEngineGucHistory: boolean[];
}

function createFixture(initial: Partial<SimState> = {}) {
  const state: SimState = {
    allowNegativeSales: false,
    allowNegativeProduction: false,
    allowNegativeMillingFuel: false,
    inventoryQty: 0,
    layerQty: 0,
    layerVal: 0,
    productCost: 10,
    movements: [],
    costTxs: [],
    audits: [],
    stockEngineGucHistory: [],
    ...initial,
  };

  const repo = {
    async companyCostingMethod() {
      return "MOVING_AVERAGE";
    },
    async companyAllowsNegativeSales() {
      return state.allowNegativeSales;
    },
    async companyAllowsNegativeProduction() {
      return state.allowNegativeProduction;
    },
    async companyAllowsNegativeMillingFuel() {
      return state.allowNegativeMillingFuel;
    },
    async itemNatureAndPolicy() {
      return { nature: "GOOD", policy: "TRACKED" };
    },
    async lockInventoryQty(_tx: PoolClient, _k: StockKeys) {
      return state.inventoryQty;
    },
    async upsertInventory(_tx: PoolClient, _k: StockKeys, qty: number) {
      state.inventoryQty = qty;
    },
    async lockCostLayer() {
      // مثل المستودع الحقيقي: النص كما يعيده PostgreSQL للحساب الدقيق.
      return {
        qty: state.layerQty,
        value: state.layerVal,
        qtyText: String(state.layerQty),
        valueText: String(state.layerVal),
      };
    },
    async costLayerValue() {
      return state.layerVal;
    },
    async upsertCostLayer(
      _tx: PoolClient,
      _k: StockKeys,
      data: { qty1: number; val1: number | string; method: string; lastUnitCost: number | string },
    ) {
      state.layerQty = data.qty1;
      state.layerVal = Number(data.val1);
    },
    async productCostPrice() {
      return state.productCost;
    },
    async setStockEngine(_tx: PoolClient, on: boolean) {
      state.stockEngineGucHistory.push(on);
    },
    async insertStockMovement(_tx: PoolClient, args: InsertMovementArgs) {
      const id = `mov-${state.movements.length + 1}`;
      state.movements.push({ ...args, id });
      return id;
    },
    async updateMovementCosts(
      _tx: PoolClient,
      movementId: string,
      totalCost: number | string,
      unitCost: number,
    ) {
      const mov = state.movements.find((m) => m.id === movementId);
      if (mov) {
        mov.totalCost = Number(totalCost);
        mov.unitCost = unitCost;
      }
    },
    async tagMovementUom(
      _tx: PoolClient,
      movementId: string,
      uom: { uomId: string; enteredQuantity: number; factor: number },
    ) {
      const mov = state.movements.find((m) => m.id === movementId);
      if (mov) {
        mov.uom = uom;
        mov.uomTaggedWithEngineOn = state.stockEngineGucHistory.at(-1) === true;
      }
    },
    async insertCostTransaction(_tx: PoolClient, t: any) {
      state.costTxs.push(t);
    },
    async insertCostAudit(_tx: PoolClient, a: any) {
      state.audits.push(a);
    },
  } as unknown as StockRepository;

  const tx = {
    async query(sql: string) {
      if (sql.includes("FROM public.item_cost_layers")) {
        return {
          rows: [
            {
              avg_cost:
                state.layerQty > 0
                  ? String(Math.round((state.layerVal / state.layerQty) * 1000000) / 1000000)
                  : null,
            },
          ],
        };
      }
      return { rows: [] };
    },
  } as unknown as PoolClient;

  return { engine: new StockEngine(repo), state, tx };
}

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const WAREHOUSE_ID = "22222222-2222-4222-8222-222222222222";
const ACTOR_ID = "33333333-3333-4333-8333-333333333333";

async function main() {
  // 1. مرتجع مبيعات (+52) على رصيد سالب سابق (-85) -> يجب أن ينجح ويصبح الرصيد -33
  {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: false,
      inventoryQty: -85,
      layerQty: -85,
      layerVal: -850,
    });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: 52,
      unitCost: 10,
      movementKind: "RECEIPT",
      sourceType: "sales_return",
      sourceId: "44444444-4444-4444-8444-444444444444",
      note: "مرتجع مبيعات",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, -33);
    assert.equal(state.layerQty, -33);
    assert.equal(state.layerVal, -330);
    assert.equal(state.movements.length, 1);
    assert.equal(state.movements[0].movementType, "sale_return");
    assert.equal(state.movements[0].totalCost, 520);
    assert.deepEqual(state.stockEngineGucHistory, [true, false]);
  }

  // 2. فاتورة شراء (+52) أو عكس تعديل فاتورة بيع (+52) على رصيد سالب (-85) -> يجب أن ينجح
  for (const sourceType of ["purchase_invoice", "sales_invoice_edit_reversal"]) {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: false,
      inventoryQty: -85,
      layerQty: -85,
      layerVal: -850,
    });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: 52,
      unitCost: 10,
      movementKind: "RECEIPT",
      sourceType,
      sourceId: "44444444-4444-4444-8444-444444444444",
      note: sourceType,
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, -33);
  }

  // 3. حركة صرف غير مصرح بها (-5) على رصيد سالب (-85) حتى مع تفعيل البيع بالسالب -> تظل مرفوضة
  {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: true,
      inventoryQty: -85,
      layerQty: -85,
      layerVal: -850,
    });
    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -5,
          unitCost: null,
          movementKind: "ISSUE",
          sourceType: "production_material",
          sourceId: "44444444-4444-4444-8444-444444444444",
          note: "إنتاج",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      (err: unknown) =>
        err instanceof BusinessRuleError &&
        /Insufficient stock.*available -85\.000, requested 5/.test(err.message),
    );
    assert.equal(state.inventoryQty, -85);
    assert.equal(state.movements.length, 0);
  }

  // 4. بيع بالسالب (-5 على رصيد 2): مرفوض عند التعطيل ومسموح عند التفعيل
  {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: false,
      inventoryQty: 2,
      layerQty: 2,
      layerVal: 20,
    });
    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -5,
          unitCost: null,
          movementKind: "ISSUE",
          sourceType: "sales_invoice",
          sourceId: "44444444-4444-4444-8444-444444444444",
          note: "بيع",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      BusinessRuleError,
    );
    state.allowNegativeSales = true;
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -5,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
      sourceId: "44444444-4444-4444-8444-444444444444",
      note: "بيع",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, -3);
  }

  // السماح بسالب الوقود عند الإيقاف يمنع الصرف، حتى لو فُعّل سالب المبيعات.
  {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: true,
      allowNegativeMillingFuel: false,
      inventoryQty: 0,
      layerQty: 0,
      layerVal: 0,
    });
    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -1,
          unitCost: null,
          movementKind: "ISSUE",
          sourceType: "milling_fuel",
          sourceId: "44444-4444-4444-8444-444",
          note: "ديزل الطحن",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      BusinessRuleError,
    );
    assert.equal(state.inventoryQty, 0);
    assert.equal(state.movements.length, 0);
  }

  // السماح بسالب الوقود مقتصر على مصدر صرف طحن، ولا يفتح بقية حركات الصرف.
  {
    const { engine, state, tx } = createFixture({
      allowNegativeMillingFuel: true,
      inventoryQty: 0,
      layerQty: 0,
      layerVal: 0,
      productCost: 4.5,
    });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -3,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "milling_fuel",
      sourceId: "44444-4444-4444-8444-444",
      note: "وقود طحن",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, -3);
    assert.equal(state.movements.length, 1);

    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -1,
          unitCost: null,
          movementKind: "ISSUE",
          sourceType: "production_material",
          sourceId: "55555-5555-4555-8555-555",
          note: "صرف إنتاج",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      BusinessRuleError,
    );
    assert.equal(state.movements.length, 1);
  }

  // الإنتاج بالسالب يحتاج سماحه المستقل، ولا تكفي سياسة البيع بالسالب.
  {
    const { engine, state, tx } = createFixture({
      allowNegativeSales: true,
      inventoryQty: 0,
      layerQty: 0,
      layerVal: 0,
    });
    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -4,
          unitCost: null,
          movementKind: "PRODUCTION",
          sourceType: "production_material",
          sourceId: "66666666-6666-4666-8666-666666666666",
          note: "صرف مادة إنتاج",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      BusinessRuleError,
    );
    assert.equal(state.inventoryQty, 0);
  }

  // السماح المنفصل يفتح مواد الإنتاج فقط، ولا يفتح التسويات أو عكس الإنتاج.
  {
    const { engine, state, tx } = createFixture({
      allowNegativeProduction: true,
      inventoryQty: 0,
      layerQty: 0,
      layerVal: 0,
      productCost: 7,
    });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -4,
      unitCost: null,
      movementKind: "PRODUCTION",
      sourceType: "production_material",
      sourceId: "77777777-7777-4777-8777-777777777777",
      note: "صرف مادة إنتاج",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, -4);

    await assert.rejects(
      () =>
        engine.postStockDelta(tx, {
          productId: PRODUCT_ID,
          warehouseId: WAREHOUSE_ID,
          ownerType: "COMPANY",
          ownerId: null,
          signedQty: -1,
          unitCost: null,
          movementKind: "ADJUSTMENT",
          sourceType: "production_reversal",
          sourceId: "88888888-8888-4888-8888-888888888888",
          note: "عكس إنتاج",
          actorId: ACTOR_ID,
          movementTypeLegacy: null,
        }),
      BusinessRuleError,
    );
    assert.equal(state.movements.length, 1);
  }

  // 5. مرتجع يتجاوز الرصيد السالب ويعبر إلى الموجب (-20 + 35 = +15)
  {
    const { engine, state, tx } = createFixture({
      inventoryQty: -20,
      layerQty: -20,
      layerVal: -200,
    });
    const res = await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: 35,
      unitCost: 12,
      movementKind: "RECEIPT",
      sourceType: "sales_return",
      sourceId: "44444444-4444-4444-8444-444444444444",
      note: "مرتجع",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.inventoryQty, 15);
    assert.equal(state.layerQty, 15);
    assert.equal(state.layerVal, 180);
    assert.equal(state.movements[0].totalCost, 380);
    assert.equal(res.layerDelta, 380);
  }

  // 6. (H4) توريد مشتريات يغلق سالباً مسعّراً بتكلفة قديمة (-20 بقيمة -150 + شراء 35 بسعر 12 = +180)
  // الفارق 420 - 330 = 90 يُكتشف من خلال (lineCost - layerDelta) ليرحّل إلى حساب فروق التكلفة 5112
  {
    const { engine, state, tx } = createFixture({
      inventoryQty: -20,
      layerQty: -20,
      layerVal: -150,
    });
    const res = await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: 35,
      unitCost: 12,
      movementKind: "RECEIPT",
      sourceType: "purchase_invoice",
      sourceId: "55555555-5555-4555-8555-555555555555",
      note: "توريد مشتريات على سالب",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.layerQty, 15);
    assert.equal(state.layerVal, 180);
    // layerDelta = val1 (180) - val0 (-150) = 330
    assert.equal(res.layerDelta, 330);
    assert.equal(420 - res.layerDelta, 90);
  }

  // 7. (M5) صرف يصفر الكمية بالكامل يُرجع تغير الطبقة الفعلي (-val0) حتى مع وجود كسر سنت في الطبقة
  {
    const { engine, state, tx } = createFixture({
      inventoryQty: 3,
      layerQty: 3,
      layerVal: 30.01,
    });
    const res = await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -3,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
      sourceId: "66666666-6666-4666-8666-666666666666",
      note: "تصفير طبقة مع كسر سنت",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.layerQty, 0);
    assert.equal(state.layerVal, 0);
    assert.equal(res.layerDelta, -30.01);
  }

  // Fractional stock values must accumulate before currency amounts are rounded.
  {
    const { engine, state, tx } = createFixture({
      productCost: 1.234567,
    });
    for (let index = 0; index < 10; index += 1) {
      await engine.postStockDelta(tx, {
        productId: PRODUCT_ID,
        warehouseId: WAREHOUSE_ID,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: 0.001,
        unitCost: 1.234567,
        movementKind: "RECEIPT",
        sourceType: "purchase_invoice",
        sourceId: "77777777-7777-4777-8777-777777777777",
        note: "Fractional unit-cost precision",
        actorId: ACTOR_ID,
        movementTypeLegacy: null,
      });
    }
    assert.equal(state.layerQty, 0.01);
    assert.equal(state.layerVal, 0.01234567);
    assert.equal(state.movements[0].unitCost, 1.234567);

    const issue = await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -0.001,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
      sourceId: "88888888-8888-4888-8888-888888888888",
      note: "Use precise moving average",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(issue.unitCost, 1.234567);
    assert.equal(state.movements.at(-1)?.unitCost, 1.234567);
    assert.equal(state.layerVal, 0.011111103);
  }

  // وحدة الحركة: كرتون (×12) يُسجَّل كوحدة إدخال بينما تبقى الكمية والتكلفة بوحدة الأساس.
  {
    const { engine, state, tx } = createFixture({
      inventoryQty: 48,
      layerQty: 48,
      layerVal: 480,
    });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -24,
      unitCost: null,
      movementKind: "ISSUE",
      sourceType: "sales_invoice",
      sourceId: "99999999-9999-4999-8999-999999999999",
      note: "Sell two cartons",
      actorId: ACTOR_ID,
      movementTypeLegacy: "sale",
      uom: { uomId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", enteredQuantity: 2, factor: 12 },
    });
    const mov = state.movements.at(-1)!;
    assert.equal(mov.signedQty, -24);
    assert.equal(mov.unitCost, 10);
    assert.equal(state.inventoryQty, 24);
    assert.deepEqual(mov.uom, {
      uomId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      enteredQuantity: 2,
      factor: 12,
    });
    assert.equal(mov.uomTaggedWithEngineOn, true);
  }

  // حركة بلا وحدة (تسوية) لا تُوسَم.
  {
    const { engine, state, tx } = createFixture({ inventoryQty: 5, layerQty: 5, layerVal: 50 });
    await engine.postStockDelta(tx, {
      productId: PRODUCT_ID,
      warehouseId: WAREHOUSE_ID,
      ownerType: "COMPANY",
      ownerId: null,
      signedQty: -1,
      unitCost: null,
      movementKind: "ADJUSTMENT",
      sourceType: "stock_adjustment",
      sourceId: null,
      note: "Count correction",
      actorId: ACTOR_ID,
      movementTypeLegacy: null,
    });
    assert.equal(state.movements.at(-1)?.uom, undefined);
  }

  // Included mill packaging follows production policy, not the sales or fuel policy.
  for (const allowed of [false, true]) {
    const { engine, state, tx } = createFixture({
      allowNegativeProduction: allowed,
      allowNegativeSales: true,
      allowNegativeMillingFuel: true,
      productCost: 7,
    });
    const run = () =>
      engine.postStockDelta(tx, {
        productId: PRODUCT_ID,
        warehouseId: WAREHOUSE_ID,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -4,
        unitCost: null,
        movementKind: "ISSUE",
        sourceType: "milling_packaging",
        sourceId: ACTOR_ID,
        note: "included packaging",
        actorId: ACTOR_ID,
        movementTypeLegacy: "adjustment",
      });
    if (allowed) {
      const posted = await run();
      assert.equal(state.inventoryQty, -4);
      assert.equal(posted.totalCost, 28);
    } else {
      await assert.rejects(run, BusinessRuleError);
      assert.equal(state.inventoryQty, 0);
    }
  }

  console.log("All StockEngine negative-balance, production-policy & return tests passed!");
}

void main();
