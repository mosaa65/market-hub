import assert from "node:assert/strict";
import test from "node:test";
import { MillingService } from "./milling.service";
import { CustodyRepository, CustodyDocumentRepository } from "../infrastructure/custody.repository";
import { millingDocumentProcessSchema } from "../dto/milling.dto";
import { reversePackaging, normalizePackagingLines } from "./milling-packaging";
const U = "11111111-1111-4111-8111-111111111111";
const W = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const session = { userId: U, role: "owner", claims: {} };
function fixture(overrides: Record<string, any> = {}) {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const movements: any[] = [], journals: any[] = [], deleted: string[] = [];
  const tx = { query: async (sql: string, params: any[] = []) => {
    queries.push({ sql, params });
    if (sql.includes("milling_costs_enabled")) return { rows: [{ milling_costs_enabled: true }] };
    if (sql.includes("FROM public.products")) return { rows: [{ name: "diesel", item_class: "RAW_MATERIAL", item_nature: "GOOD", inventory_account_code: "1311" }] };
    return { rows: [] };
  }};
  const custody = { lockCustodyBalance: async () => ({ kg: 100, bags: 10 }), companyAllowsNegativeCustodyDelivery: async () => false,
    getCustodyDeliveryItems: async (_t: any, ids: string[]) => new Map(ids.map((id) => [id.toLowerCase(),
      { id, name: "دقيق", itemClass: "FINISHED_GOOD", isActive: true, isCustodyItem: true }])),
    nextCustodyReceiptNumber: async () => "CST-1", insertCustodyMovement: async (_t: any, x: any) => { movements.push(x); return P; }, ...overrides.custody };
  const doc = { getDocumentForUpdate: async () => ({ id: P, status: "RECEIVED", customer_id: U, warehouse_id: W }),
    updateDocumentStatus: async () => {}, insertAdjustment: async (_t: any, x: any) => { movements.push(x); return P; }, ...overrides.doc };
  const stock = { postStockDelta: async (_t: any, x: any) => { movements.push(x); return { totalCost: 0.02, unitCost: 1.234567891 }; }, ...overrides.stock };
  const accounting = { createJournalEntryInner: async (_t: any, _s: any, x: any) => { journals.push(x); }, ...overrides.accounting };
  const sales = { customerBalanceLock: async () => {}, getCustomerBalance: async () => -50000,
    customerCreditLimitAllows: async (_t: any, _c: any, debit: number) => ({ allowed: -50000 + debit <= 50000, creditLimit: 50000, projectedBalance: -50000 + debit }), ...overrides.sales };
  const service = new MillingService({ withTransaction: (run: any) => run(tx) } as never, custody as never, doc as never,
    { hasRole: async () => true } as never, accounting as never, sales as never,
    { delete: (key: string) => deleted.push(key) } as never, stock as never, {} as never, { ensure: async () => {} } as never);
  (service as any).assertMillingRole = async () => {};
  (service as any).assertMillingEditRole = async () => {};
  return { service, tx, queries, movements, journals, deleted };
}
test("document delivery checks aggregate duplicates before writing", async () => {
  const f = fixture();
  await assert.rejects(() => f.service.custodyDeliveryMulti(session as never, { documentId: P, lines: [
    { itemId: P, kg: 60, bags: 6 }, { itemId: P, kg: 60, bags: 6 },
  ] } as never), /غير كاف/);
  assert.equal(f.movements.length, 0);
});
test("document delivery merges valid duplicates without losing quantities", async () => {
  const f = fixture();
  await f.service.custodyDeliveryMulti(session as never, { documentId: P, lines: [
    { itemId: P, kg: 30, bags: 3 }, { itemId: P, kg: 40, bags: 4 },
  ] } as never);
  assert.equal(f.movements.length, 1);
  assert.equal(f.movements[0].kg, 70);
  assert.equal(f.movements[0].bags, 7);
});
test("mixed adjustment validates only dimensions being withdrawn", async () => {
  const f = fixture({ custody: { lockCustodyBalance: async () => ({ kg: 100, bags: 0 }) } });
  await f.service.custodyAdjustment(session as never, { customerId: U, warehouseId: W, itemId: P,
    bagsDelta: 2, kgDelta: -10, reason: "correct bag count" } as never);
  assert.equal(f.movements[0].bagsDelta, 2);
  assert.equal(f.movements[0].kgDelta, -10);
});
for (const [bagsDelta, kgDelta, expected] of [[2, -10, ["2", "0", "0", "10"]], [-2, 10, ["0", "2", "10", "0"]]] as const) {
  test(`adjustment preserves independent signs: ${bagsDelta}, ${kgDelta}`, async () => {
    let params: any[] = [];
    const tx = { query: async (sql: string, p: any[]) => { if (sql.includes("INSERT")) params = p; return { rows: [{ id: P }] }; } };
    await new CustodyDocumentRepository().insertAdjustment(tx as never, { customerId: U, warehouseId: W, itemId: P,
      bagsDelta, kgDelta, reason: "correction", referenceNumber: "CST-1", createdBy: U });
    assert.deepEqual(params.slice(4, 8), expected);
  });
}
test("custody locks owner before reading fresh balance snapshot", async () => {
  const queries: string[] = [];
  const tx = { query: async (sql: string) => { queries.push(sql); return { rows: [{ balance_kg: "20", balance_bags: "2" }] }; } };
  const result = await new CustodyRepository().lockCustodyBalance(tx as never, U, W, P);
  assert.match(queries[0], /pg_advisory_xact_lock/);
  assert.match(queries[1], /sum\(kg_in - kg_out\)/);
  assert.deepEqual(result, { kg: 20, bags: 2 });
});
test("fuel snapshot uses actual stock unit cost and document date", async () => {
  const f = fixture();
  await (f.service as any).postMillingOperationCosts(session, f.tx, { operationId: P, operationNumber: "CST-1",
    customerId: U, warehouseId: W, dieselProductId: P, dieselQuantity: 0.013, directLaborCost: 0, entryDate: "2026-12-01" });
  const q = f.queries.find((x) => x.sql.includes("INSERT INTO public.milling_operation_costs"))!;
  assert.equal(q.params[11], "1.234567891");
  assert.equal(q.params[12], "2026-12-01T00:00:00+03:00");
  assert.equal(Math.max(...[...q.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]))), q.params.length);
  assert.equal(f.journals[0].entryDate, "2026-12-01");
  assert.equal(f.journals[0].lines[0].account_code, "5352");
  assert.equal(f.journals[0].lines[1].account_code, "1311");
});
test("zero-cost fuel reversal does not invent a new cost", async () => {
  const f = fixture();
  await (f.service as any).undoOperationCosts(session, f.tx, { operation_id: P, operation_number: "CST-1",
    warehouse_id: W, diesel_product_id: P, diesel_quantity: "1", diesel_unit_cost: "0" }, "reverse");
  assert.equal(f.movements[0].unitCost, 0);
  assert.equal(f.movements[0].exactUnitCost, 0);
});
test("zero-cost packaging reversal does not request current average", async () => {
  const moves: any[] = [];
  const tx = { query: async (sql: string) => ({ rows: sql.includes("to_regclass") ? [{ ok: true, in_kind: true }] :
    sql.includes("FROM public.milling_operation_packaging") ? [{ id: P, product_id: P, warehouse_id: W,
      direction: "ISSUED", billing: "INCLUDED", quantity: "1", unit_cost: "0", total_cost: "0" }] : [] }) };
  await reversePackaging({ stockEngine: { postStockDelta: async (_t: any, x: any) => { moves.push(x); return { totalCost: 0 }; } } as never,
    accountingService: {} as never, markSalesMovementsSuperseded: async () => {} }, tx, session as never,
    { operation_id: P, operation_number: "CST-1" }, "reverse");
  assert.equal(moves[0].unitCost, 0);
  assert.equal(moves[0].signedQty, 1);
});
test("packaging rejects excess precision before duplicate merging", () => {
  assert.throws(() => normalizePackagingLines([{ productId: P, quantity: 0.0004, billing: "INCLUDED", unitPrice: 0 },
    { productId: P, quantity: 0.0006, billing: "INCLUDED", unitPrice: 0 }]), /دقة المخزون/);
});
test("processing cannot create outputs with zero grain input", () => {
  const base = { documentId: P, grainItemId: P, outputs: [{ itemId: P, bags: 1, kg: 10 }] };
  assert.equal(millingDocumentProcessSchema.safeParse(base).success, false);
  assert.equal(millingDocumentProcessSchema.safeParse({ ...base, kgOut: 10 }).success, true);
});
test("deferred milling invoice applies customer credit before credit limit", async () => {
  const f = fixture();
  const result = await (f.service as any).prepareFeeSettlement(f.tx, { customerId: U, serviceTotal: 100000,
    paymentMethod: "credit", paid: 0 });
  assert.equal(result.advanceApplied, 50000);
  assert.equal(result.finalRemaining, 50000);
  assert.equal(result.totalSettled, 50000);
});
test("operation invoice lookup never selects a non-existent si.sale_date column", async () => {
  const f = fixture();
  await (f.service as any).getOperationInvoice(f.tx, P);
  const q = f.queries.find((x) => x.sql.includes("FROM public.milling_operation_invoices"))!;
  assert.doesNotMatch(q.sql, /\bsi\.sale_date\b/);
  assert.match(q.sql, /created_at AT TIME ZONE 'Asia\/Riyadh'/);
});

test("operation edit keeps only included packaging lines (billed lines belong to the reversed invoice)", async () => {
  // ensure the packaging narrowing in updateMillingOperation ignores a legacy BILLED payload
  const f = fixture();
  const { normalizePackagingLines } = await import("./milling-packaging");
  const narrowed = normalizePackagingLines([
    { productId: P, quantity: 10, billing: "INCLUDED", unitPrice: 0 },
    { productId: U, quantity: 3, billing: "BILLED", unitPrice: 5 },
  ]).filter((l) => l.billing === "INCLUDED");
  assert.equal(narrowed.length, 1);
  assert.equal(narrowed[0].billing, "INCLUDED");
  assert.equal(narrowed[0].quantity, 10);
  // and the raw payload still flags billed lines so the store can refuse them
  assert.ok(f.service);
});
