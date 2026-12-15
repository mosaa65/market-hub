/**
 * Unit tests for MillingService operational materials (consumables), direct milling costs (5351-5354),
 * idempotency replay, stock availability gate, fuel double-counting prevention, and atomic reversal.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MillingService } from "../services/milling.service";
import {
  AuthorizationError,
  BusinessRuleError,
} from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";

const SESSION: ServerSession = {
  userId: "11111111-1111-4111-8111-111111111111",
  role: "authenticated",
  claims: {},
};

const CUSTOMER_ID = "22222222-2222-4222-8222-222222222222";
const WH_ID = "33333333-3333-4333-8333-333333333333";
const WH_DIESEL_ID = "33333333-3333-4333-8333-333333333399";
const GRAIN_ID = "44444444-4444-4444-8444-444444444444";
const FLOUR_ID = "55555555-5555-4555-8555-555555555555";
const DIESEL_ID = "66666666-6666-4666-8666-666666666666";
const UNIT_LITER_ID = "77777777-7777-4777-8777-777777777771";
const UNIT_JERRYCAN_ID = "77777777-7777-4777-8777-777777777772";
const CAT_LABOR_ID = "88888888-8888-4888-8888-888888888851";
const CAT_FUEL_ID = "88888888-8888-4888-8888-888888888852";
const OP_ID = "99999999-9999-4999-8999-999999999999";

interface FixtureOptions {
  roles?: string[];
  millingTrackConsumables?: boolean;
  allowNegativeSales?: boolean;
  availableStockQty?: number;
  stockUnitCost?: number;
  custodyGrainBalance?: { bags: number; kg: number };
  custodyOutputBalance?: { bags: number; kg: number };
  existingByIdempotency?: {
    id: string;
    reference_number: string;
    consumables_total_cost: number;
    direct_costs_total: number;
  } | null;
  operationForReversal?: {
    id: string;
    reference_number: string;
    customer_id: string;
    warehouse_id: string;
    operation_date: string;
    status: string;
    journal_entry_id: string | null;
  } | null;
  operationConsumables?: Array<{
    id: string;
    warehouse_id: string;
    product_id: string;
    base_quantity: string;
    unit_cost: string;
    total_cost: string;
    journal_entry_id: string | null;
    status: string;
  }>;
  operationDirectCosts?: Array<{
    id: string;
    account_code: string;
    amount: string;
    expense_entry_id: string | null;
    journal_entry_id: string | null;
    status: string;
  }>;
  operationCustodyLines?: Array<{
    id: string;
    customer_id: string;
    warehouse_id: string;
    item_id: string;
    entry_type: string;
    bags_in: string;
    bags_out: string;
    kg_in: string;
    kg_out: string;
  }>;
}

function createMillingFixture(opts: FixtureOptions = {}) {
  const roles = new Set(opts.roles ?? ["owner", "manager", "accountant", "warehouse"]);
  const recorded = {
    custodyMovements: [] as any[],
    custodyAdjustments: [] as any[],
    stockDeltas: [] as any[],
    journalEntries: [] as any[],
    reversedJournalEntries: [] as any[],
    insertedOperations: [] as any[],
    finalizedOperations: [] as any[],
    insertedConsumables: [] as any[],
    insertedDirectCosts: [] as any[],
    expensePayments: [] as any[],
    sqlUpdates: [] as Array<{ sql: string; params: any[] }>,
    periodsChecked: [] as string[],
  };

  let expEntrySeq = 0;
  let expLineSeq = 0;
  let jeSeq = 0;
  let movSeq = 0;

  const fakeTx = {
    query: async (sql: string, params: any[] = []) => {
      if (sql.includes("FROM public.expense_categories c")) {
        const catId = params[0];
        if (catId === CAT_LABOR_ID) {
          return {
            rows: [{ id: CAT_LABOR_ID, label: "أجور عمال الطحن", account_code: "5351" }],
          };
        }
        if (catId === CAT_FUEL_ID) {
          return {
            rows: [{ id: CAT_FUEL_ID, label: "وقود وديزل", account_code: "5352" }],
          };
        }
        return { rows: [] };
      }

      if (sql.includes("resolve_writable_payment_method")) {
        return { rows: [{ m: String(params[0] || "cash") }] };
      }

      if (sql.includes("INSERT INTO public.expense_entries")) {
        expEntrySeq++;
        return { rows: [{ id: `exp-entry-${expEntrySeq}` }] };
      }
      if (sql.includes("INSERT INTO public.expense_lines")) {
        expLineSeq++;
        return { rows: [{ id: `exp-line-${expLineSeq}` }] };
      }
      if (sql.includes("UPDATE public.")) {
        recorded.sqlUpdates.push({ sql: sql.trim().split("\n")[0], params });
        return { rows: [] };
      }

      return { rows: [] };
    },
  };

  const txRunner = {
    withTransaction: async <T>(cb: (tx: any) => Promise<T>): Promise<T> => cb(fakeTx),
  } as any;

  const custodyRepo = {
    nextCustodyReceiptNumber: async () => "CST-2026-0001",
    lockCustodyBalance: async (_tx: any, _c: string, _w: string, itemId: string) => {
      if (itemId === FLOUR_ID) {
        return opts.custodyOutputBalance ?? { bags: 10, kg: 500 };
      }
      return opts.custodyGrainBalance ?? { bags: 20, kg: 1000 };
    },
    insertCustodyMovement: async (_tx: any, m: any) => {
      recorded.custodyMovements.push(m);
      return `cm-${recorded.custodyMovements.length}`;
    },
  } as any;

  const custodyDocRepo = {
    insertAdjustment: async (_tx: any, a: any) => {
      recorded.custodyAdjustments.push(a);
      return `cadj-${recorded.custodyAdjustments.length}`;
    },
  } as any;

  const identityRepo = {
    hasRole: async (_tx: any, _userId: string, role: string) => roles.has(role),
  } as any;

  const accountingService = {
    assertPeriodOpen: async (_tx: any, date: string) => {
      recorded.periodsChecked.push(date);
    },
    createJournalEntryInner: async (_tx: any, _session: any, payload: any) => {
      jeSeq++;
      const entryId = `je-${jeSeq}`;
      recorded.journalEntries.push({ entryId, ...payload });
      return { entryId };
    },
    reverseJournalEntryInner: async (_tx: any, _session: any, payload: any) => {
      recorded.reversedJournalEntries.push(payload);
      return { reversalEntryId: `rev-je-${recorded.reversedJournalEntries.length}` };
    },
  } as any;

  const salesRepo = {} as any;
  const cacheService = { delete: () => {} } as any;

  const millingOpsRepo = {
    findByIdempotencyKey: async () => opts.existingByIdempotency ?? null,
    getCompanyMillingSettings: async () => ({
      millingTrackConsumables: opts.millingTrackConsumables ?? true,
      defaultConsumableItemId: null,
      defaultConsumableUomId: null,
      defaultConsumableBasis: null,
      defaultConsumableRate: null,
      allowNegativeSales: opts.allowNegativeSales ?? false,
      currency: "YER",
      currencySymbol: "ر.ي",
    }),
    insertOperation: async (_tx: any, op: any) => {
      recorded.insertedOperations.push(op);
      return OP_ID;
    },
    finalizeOperationTotals: async (
      _tx: any,
      operationId: string,
      consumablesTotalCost: number,
      directCostsTotal: number,
      journalEntryId: string | null,
    ) => {
      recorded.finalizedOperations.push({
        operationId,
        consumablesTotalCost,
        directCostsTotal,
        journalEntryId,
      });
    },
    assertWarehouseActive: async () => {},
    loadConsumableProductFact: async (_tx: any, productId: string) => ({
      id: productId,
      sku: "DSL-01",
      name: "Diesel Fuel",
      name_ar: "ديزل تشغيل",
      item_class: "RAW_MATERIAL",
      item_nature: "GOOD",
      inventory_policy: "TRACKED",
      is_active: true,
      is_custody_item: false,
      unit_id: UNIT_LITER_ID,
      cost_price: opts.stockUnitCost ?? 600,
      inventory_account_code: "1311",
    }),
    resolveUomFactor: async (_tx: any, _productId: string, _baseUnitId: string | null, uomId?: string | null) => {
      if (uomId === UNIT_JERRYCAN_ID) {
        return { resolvedUomId: UNIT_JERRYCAN_ID, factor: 20 };
      }
      return { resolvedUomId: uomId ?? UNIT_LITER_ID, factor: 1 };
    },
    insertConsumableRecord: async (_tx: any, row: any) => {
      recorded.insertedConsumables.push(row);
      return `cons-${recorded.insertedConsumables.length}`;
    },
    insertDirectCostRecord: async (_tx: any, row: any) => {
      recorded.insertedDirectCosts.push(row);
      return `dc-${recorded.insertedDirectCosts.length}`;
    },
    loadConsumablesLookups: async () => ({
      settings: {
        millingTrackConsumables: opts.millingTrackConsumables ?? true,
        defaultConsumableItemId: null,
        defaultConsumableUomId: null,
        defaultConsumableBasis: null,
        defaultConsumableRate: null,
        allowNegativeSales: opts.allowNegativeSales ?? false,
        currency: "YER",
        currencySymbol: "ر.ي",
      },
      items: [],
      directCostCategories: [],
    }),
    lockOperationForReversal: async () =>
      opts.operationForReversal !== undefined
        ? opts.operationForReversal
        : {
            id: OP_ID,
            reference_number: "CST-2026-0001",
            customer_id: CUSTOMER_ID,
            warehouse_id: WH_ID,
            operation_date: "2026-12-15",
            status: "POSTED",
            journal_entry_id: "je-1",
          },
    loadOperationCustodyLines: async () =>
      opts.operationCustodyLines ?? [
        {
          id: "cl-1",
          customer_id: CUSTOMER_ID,
          warehouse_id: WH_ID,
          item_id: GRAIN_ID,
          entry_type: "MILLING",
          bags_in: "0",
          bags_out: "10",
          kg_in: "0",
          kg_out: "500",
        },
        {
          id: "cl-2",
          customer_id: CUSTOMER_ID,
          warehouse_id: WH_ID,
          item_id: FLOUR_ID,
          entry_type: "ADJUSTMENT",
          bags_in: "10",
          bags_out: "0",
          kg_in: "485",
          kg_out: "0",
        },
      ],
    loadOperationConsumables: async () => opts.operationConsumables ?? [],
    loadOperationDirectCosts: async () => opts.operationDirectCosts ?? [],
  } as any;

  const stockEngine = {
    postStockDeltaDetailed: async (_tx: any, args: any) => {
      movSeq++;
      const unitCost = Number(args.unitCost ?? opts.stockUnitCost ?? 600);
      const qtyAbs = Math.abs(Number(args.signedQty || 0));
      const totalCost = Math.round(qtyAbs * unitCost * 100) / 100;
      const movementId = `smov-${movSeq}`;
      recorded.stockDeltas.push({ movementId, ...args, unitCost, totalCost });
      return { movementId, totalCost, unitCost };
    },
  } as any;

  const stockRepo = {
    lockInventoryQty: async () => opts.availableStockQty ?? 500,
  } as any;

  const expensesRepo = {
    resolveVesselAccountCode: async () => "1111",
    nextExpenseNumber: async () => "EXP-2026-0001",
    insertExpensePayment: async (_tx: any, p: any) => {
      recorded.expensePayments.push(p);
      return `epay-${recorded.expensePayments.length}`;
    },
  } as any;

  const service = new MillingService(
    txRunner,
    custodyRepo,
    custodyDocRepo,
    identityRepo,
    accountingService,
    salesRepo,
    cacheService,
    millingOpsRepo,
    stockEngine,
    stockRepo,
    expensesRepo,
  );

  return { service, recorded };
}

const baseInput = () => ({
  customerId: CUSTOMER_ID,
  warehouseId: WH_ID,
  grains: [{ itemId: GRAIN_ID, bags: 10, kg: 500 }],
  outputs: [{ itemId: FLOUR_ID, bags: 10, kg: 485 }],
  lossKg: 15,
  operationDate: "2026-12-15",
  notes: "تشغيلة صباحية",
});

test("custodyMillingMulti returns existing operation on idempotency replay without duplicating ledger or stock", async () => {
  const { service, recorded } = createMillingFixture({
    existingByIdempotency: {
      id: OP_ID,
      reference_number: "CST-2026-0001",
      consumables_total_cost: 12000,
      direct_costs_total: 3500,
    },
  });

  const res = await service.custodyMillingMulti(SESSION, {
    ...baseInput(),
    idempotencyKey: "idem-key-1",
    consumables: [{ productId: DIESEL_ID, quantity: 20 }],
  } as any);

  assert.equal(res.ok, true);
  assert.equal(res.idempotentReplay, true);
  assert.equal(res.operationId, OP_ID);
  assert.equal(res.consumablesTotalCost, 12000);
  assert.equal(res.directCostsTotal, 3500);
  assert.equal(recorded.custodyMovements.length, 0);
  assert.equal(recorded.stockDeltas.length, 0);
  assert.equal(recorded.journalEntries.length, 0);
});

test("custodyMillingMulti blocks consumables and direct costs when feature flag is disabled", async () => {
  const { service, recorded } = createMillingFixture({
    millingTrackConsumables: false,
  });

  await assert.rejects(
    () =>
      service.custodyMillingMulti(SESSION, {
        ...baseInput(),
        consumables: [{ productId: DIESEL_ID, quantity: 5 }],
      } as any),
    (err: unknown) =>
      err instanceof BusinessRuleError && err.message.includes("غير مفعّلة في إعدادات المنشأة"),
  );
  assert.equal(recorded.custodyMovements.length, 0);
  assert.equal(recorded.stockDeltas.length, 0);
});

test("custodyMillingMulti converts UOM to base units, deducts company stock, and posts balanced GL (Dr 5352 / Cr 1311)", async () => {
  const { service, recorded } = createMillingFixture({
    millingTrackConsumables: true,
    availableStockQty: 200,
    stockUnitCost: 600,
  });

  const res = await service.custodyMillingMulti(SESSION, {
    ...baseInput(),
    idempotencyKey: "idem-key-uom",
    consumables: [
      {
        productId: DIESEL_ID,
        warehouseId: WH_DIESEL_ID,
        uomId: UNIT_JERRYCAN_ID,
        quantity: 5, // 5 jerrycans * 20 = 100 base liters @ 600 = 60,000
        expenseAccountCode: "5352",
      },
    ],
  } as any);

  assert.equal(res.ok, true);
  assert.equal(res.consumablesTotalCost, 60000);
  assert.equal(res.directCostsTotal, 0);

  assert.equal(recorded.stockDeltas.length, 1);
  assert.equal(recorded.stockDeltas[0].warehouseId, WH_DIESEL_ID);
  assert.equal(recorded.stockDeltas[0].ownerType, "COMPANY");
  assert.equal(recorded.stockDeltas[0].signedQty, -100);
  assert.equal(recorded.stockDeltas[0].sourceType, "milling_consumption");
  assert.equal(recorded.stockDeltas[0].allowNegativeIfCompanyPermits, true);

  assert.equal(recorded.journalEntries.length, 1);
  const je = recorded.journalEntries[0];
  assert.equal(je.sourceType, "milling_operation");
  assert.deepEqual(
    je.lines.map((l: any) => ({
      account_code: l.account_code,
      debit: l.debit ?? 0,
      credit: l.credit ?? 0,
    })),
    [
      { account_code: "5352", debit: 60000, credit: 0 },
      { account_code: "1311", debit: 0, credit: 60000 },
    ],
  );

  assert.equal(recorded.insertedConsumables.length, 1);
  assert.equal(recorded.insertedConsumables[0].enteredQuantity, 5);
  assert.equal(recorded.insertedConsumables[0].uomConversionFactor, 20);
  assert.equal(recorded.insertedConsumables[0].baseQuantity, 100);
  assert.equal(recorded.insertedConsumables[0].totalCost, 60000);
});

test("custodyMillingMulti blocks insufficient consumable stock when allowNegativeSales is false and allows when true", async () => {
  const blocked = createMillingFixture({
    millingTrackConsumables: true,
    allowNegativeSales: false,
    availableStockQty: 40, // less than 5 * 20 = 100
  });

  await assert.rejects(
    () =>
      blocked.service.custodyMillingMulti(SESSION, {
        ...baseInput(),
        consumables: [
          {
            productId: DIESEL_ID,
            uomId: UNIT_JERRYCAN_ID,
            quantity: 5,
            expenseAccountCode: "5352",
          },
        ],
      } as any),
    (err: unknown) => err instanceof BusinessRuleError && err.message.includes("غير كافٍ"),
  );
  assert.equal(blocked.recorded.stockDeltas.length, 0);

  const allowed = createMillingFixture({
    millingTrackConsumables: true,
    allowNegativeSales: true,
    availableStockQty: 40,
    stockUnitCost: 500,
  });

  const okRes = await allowed.service.custodyMillingMulti(SESSION, {
    ...baseInput(),
    consumables: [
      {
        productId: DIESEL_ID,
        uomId: UNIT_JERRYCAN_ID,
        quantity: 5,
        expenseAccountCode: "5352",
      },
    ],
  } as any);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.consumablesTotalCost, 50000);
  assert.equal(allowed.recorded.stockDeltas.length, 1);
});

test("custodyMillingMulti rejects duplicate manual 5352 fuel cost when fuel inventory is already consumed", async () => {
  const { service, recorded } = createMillingFixture({
    millingTrackConsumables: true,
    availableStockQty: 200,
    stockUnitCost: 600,
  });

  await assert.rejects(
    () =>
      service.custodyMillingMulti(SESSION, {
        ...baseInput(),
        consumables: [
          {
            productId: DIESEL_ID,
            quantity: 10,
            expenseAccountCode: "5352",
          },
        ],
        directCosts: [
          {
            categoryId: CAT_FUEL_ID,
            amount: 5000,
            paymentMethod: "cash",
          },
        ],
      } as any),
    (err: unknown) => err instanceof BusinessRuleError && err.message.includes("5352"),
  );
  assert.equal(recorded.insertedDirectCosts.length, 0);
});

test("custodyMillingMulti posts direct milling labor cost (5351) with expense payment and balanced GL", async () => {
  const { service, recorded } = createMillingFixture({
    millingTrackConsumables: true,
    availableStockQty: 200,
    stockUnitCost: 600,
  });

  const res = await service.custodyMillingMulti(SESSION, {
    ...baseInput(),
    directCosts: [
      {
        categoryId: CAT_LABOR_ID,
        amount: 4500,
        paymentMethod: "cash",
        note: "أجرة عامل طحن",
      },
    ],
  } as any);

  assert.equal(res.ok, true);
  assert.equal(res.directCostsTotal, 4500);
  assert.equal(recorded.expensePayments.length, 1);
  assert.equal(recorded.insertedDirectCosts.length, 1);
  assert.equal(recorded.insertedDirectCosts[0].accountCode, "5351");
  assert.equal(recorded.insertedDirectCosts[0].amount, 4500);

  assert.equal(recorded.journalEntries.length, 1);
  const dcJe = recorded.journalEntries[0];
  assert.equal(dcJe.sourceType, "milling_direct_cost");
  assert.deepEqual(
    dcJe.lines.map((l: any) => ({
      account_code: l.account_code,
      debit: l.debit ?? 0,
      credit: l.credit ?? 0,
    })),
    [
      { account_code: "5351", debit: 4500, credit: 0 },
      { account_code: "1111", debit: 0, credit: 4500 },
    ],
  );
});

test("reverseMillingOperation enforces edit role, blocks delivered outputs, and atomically reverses custody, stock, GL, and expenses", async () => {
  // 1. Unauthorized role
  const unauth = createMillingFixture({ roles: ["warehouse", "cashier"] });
  await assert.rejects(
    () => unauth.service.reverseMillingOperation(SESSION, OP_ID, { reason: "خطأ إدخال" }),
    AuthorizationError,
  );

  // 2. Output already delivered -> block reversal
  const delivered = createMillingFixture({
    roles: ["accountant"],
    custodyOutputBalance: { bags: 2, kg: 100 }, // operation produced 485kg, customer already took part
  });
  await assert.rejects(
    () => delivered.service.reverseMillingOperation(SESSION, OP_ID, { reason: "خطأ إدخال" }),
    (err: unknown) => err instanceof BusinessRuleError && err.message.includes("استلم جزءاً من النواتج"),
  );

  // 3. Full reversal path
  const okFixture = createMillingFixture({
    roles: ["accountant"],
    custodyOutputBalance: { bags: 10, kg: 500 },
    operationConsumables: [
      {
        id: "moc-1",
        warehouse_id: WH_DIESEL_ID,
        product_id: DIESEL_ID,
        base_quantity: "25",
        unit_cost: "600",
        total_cost: "15000",
        journal_entry_id: "je-1",
        status: "POSTED",
      },
    ],
    operationDirectCosts: [
      {
        id: "modc-1",
        account_code: "5351",
        amount: "4500",
        expense_entry_id: "exp-1",
        journal_entry_id: "je-2",
        status: "POSTED",
      },
    ],
  });

  const rev = await okFixture.service.reverseMillingOperation(SESSION, OP_ID, {
    reason: "إلغاء تشغيلة خاطئة",
  });
  assert.equal(rev.ok, true);
  assert.equal(rev.operationId, OP_ID);

  // Custody adjustments: -output (-485) and +grain input (+500)
  assert.equal(okFixture.recorded.custodyAdjustments.length, 2);
  assert.ok(
    okFixture.recorded.custodyAdjustments.some((a) => a.itemId === FLOUR_ID && a.kgDelta === -485),
  );
  assert.ok(
    okFixture.recorded.custodyAdjustments.some((a) => a.itemId === GRAIN_ID && a.kgDelta === 500),
  );

  // Stock reversal back into company inventory
  assert.equal(okFixture.recorded.stockDeltas.length, 1);
  assert.equal(okFixture.recorded.stockDeltas[0].signedQty, 25);
  assert.equal(okFixture.recorded.stockDeltas[0].sourceType, "milling_consumption_reversal");

  // Reversed both consumables JE and direct cost JE
  assert.equal(okFixture.recorded.reversedJournalEntries.length, 2);
  assert.equal(okFixture.recorded.reversedJournalEntries[0].entryId, "je-1");
  assert.equal(okFixture.recorded.reversedJournalEntries[1].entryId, "je-2");

  // Updates marked REVERSED on consumable, expense_entry, direct_cost, and operation
  assert.equal(okFixture.recorded.sqlUpdates.length, 4);
  assert.ok(
    okFixture.recorded.sqlUpdates.some((u) =>
      u.sql.includes("UPDATE public.milling_operations"),
    ),
  );
});
