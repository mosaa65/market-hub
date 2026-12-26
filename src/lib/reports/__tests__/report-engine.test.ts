/**
 * محرك التقارير في الخادم (R3): الجلب بمفتاح ثابت، الحد الأعلى، التجميع
 * الواحد، التخزين المؤقت، والعقد الموحد.
 */
import assert from "node:assert/strict";
import { aggregateRows, sumBy } from "../execution/aggregate";
import { cachedReport, clearReportCache, reportCacheKey, stableKey } from "../execution/cache";
import { buildReportResponse, sortReportRows, toReportResponse } from "../execution/contract";
import { fetchRowsByIds, fetchRowsKeyset, ReportRowLimitError } from "../execution/fetch";

/** عميل Supabase وهمي يطبق gt/order/limit/in على مصفوفة في الذاكرة. */
function fakeSupabase(table: Record<string, any>[], calls: string[] = []) {
  return {
    from() {
      const state: any = { gt: null, limit: Infinity, in: null };
      const builder: any = {
        select() {
          return builder;
        },
        gt(column: string, value: unknown) {
          state.gt = [column, value];
          return builder;
        },
        in(column: string, values: unknown[]) {
          state.in = [column, values];
          calls.push(`in:${values.length}`);
          return builder;
        },
        order(column: string) {
          state.order = column;
          return builder;
        },
        limit(n: number) {
          state.limit = n;
          return builder;
        },
        then(resolve: (value: any) => void) {
          let rows = [...table];
          if (state.in) rows = rows.filter((r) => state.in[1].includes(r[state.in[0]]));
          if (state.gt) rows = rows.filter((r) => r[state.gt[0]] > state.gt[1]);
          if (state.order) rows.sort((a, b) => (a[state.order] < b[state.order] ? -1 : 1));
          calls.push(`batch:${state.gt ? state.gt[1] : "start"}`);
          resolve({ data: rows.slice(0, state.limit), error: null });
        },
      };
      return builder;
    },
  };
}

const table = Array.from({ length: 25 }, (_, i) => ({
  id: `k${String(i).padStart(3, "0")}`,
  amount: i + 1,
}));

// الجلب بمفتاح ثابت: كل الصفوف بلا تكرار، ودفعات بقدر الحجم.
{
  const calls: string[] = [];
  const rows = await fetchRowsKeyset(fakeSupabase(table, calls), {
    source: "t",
    columns: ["amount"],
    key: "id",
    context: "test",
    batchSize: 10,
  });
  assert.equal(rows.length, 25);
  assert.equal(new Set(rows.map((r) => r.id)).size, 25);
  assert.equal(calls.length, 3);
}

// الحد الأعلى: رسالة عربية تطلب تضييق الفترة.
await assert.rejects(
  fetchRowsKeyset(fakeSupabase(table), {
    source: "t",
    columns: ["amount"],
    key: "id",
    context: "test",
    batchSize: 10,
    limit: 15,
  }),
  (error: unknown) => error instanceof ReportRowLimitError && /ضيّق الفترة/.test(error.message),
);

// الجلب بالمعرفات على دفعات وتجاهل الفارغ والمكرر.
{
  const calls: string[] = [];
  const ids = [...table.map((r) => r.id), null, "k000"];
  const rows = await fetchRowsByIds(fakeSupabase(table, calls), {
    source: "t",
    columns: ["amount"],
    idColumn: "id",
    ids,
    context: "test",
  });
  assert.equal(rows.length, 25);
  assert.deepEqual(
    calls.filter((c) => c.startsWith("in:")),
    ["in:25"],
  );
}

// التجميع الواحد: مجموعات + إجمالي كلي يطابق مجموع المجموعات.
{
  const lines = [
    { product: "a", qty: 2, amount: 10 },
    { product: "b", qty: 1, amount: 5.555 },
    { product: "a", qty: 3, amount: 15 },
    { product: null, qty: 9, amount: 99 },
  ];
  const result = aggregateRows(lines, {
    keyOf: (row) => row.product,
    init: () => ({ qty: 0, amount: 0 }),
    initTotals: () => ({ qty: 0, amount: 0 }),
    add: (acc, row) => {
      acc.qty += row.qty;
      acc.amount += row.amount;
    },
    finalize: (acc, key) => ({ key, ...acc }),
  });
  assert.equal(result.rows.length, 2);
  assert.equal(result.sourceRowCount, 3);
  assert.deepEqual(result.totals, { qty: 6, amount: 30.555 });
  assert.equal(
    sumBy(result.rows, (row) => row.qty),
    result.totals!.qty,
  );
  assert.equal(
    sumBy([{ v: 0.1 }, { v: 0.2 }], (r) => r.v),
    0.3,
  );
}

// الترتيب: الفارغ في النهاية في الاتجاهين.
{
  const rows = [{ v: 2 }, { v: null }, { v: 5 }, { v: 1 }];
  assert.deepEqual(
    sortReportRows(rows, "v", "desc").map((r) => r.v),
    [5, 2, 1, null],
  );
  assert.deepEqual(
    sortReportRows(rows, "v", "asc").map((r) => r.v),
    [1, 2, 5, null],
  );
}

// المفتاح الثابت: ترتيب الحقول لا يغيره، والمستخدم يغيّره.
assert.equal(
  stableKey({ a: 1, b: [1, { c: 2, d: 3 }] }),
  stableKey({ b: [1, { d: 3, c: 2 }], a: 1 }),
);
assert.notEqual(
  reportCacheKey({ userId: "u1", reportId: "r", kind: "k", filters: {} }),
  reportCacheKey({ userId: "u2", reportId: "r", kind: "k", filters: {} }),
);

// التخزين المؤقت: نداءان متزامنان = حساب واحد، والفشل لا يُخزّن.
{
  clearReportCache();
  let computed = 0;
  const compute = async () => {
    computed += 1;
    return { value: 42 };
  };
  const [a, b] = await Promise.all([cachedReport("k1", compute), cachedReport("k1", compute)]);
  assert.equal(computed, 1);
  assert.equal(a, b);
  await assert.rejects(cachedReport("k2", async () => Promise.reject(new Error("x"))));
  assert.equal((await cachedReport("k2", async () => 7)) as number, 7);
}

// العقد الموحد: ترقيم من كل الصفوف، والعدد الكلي في المقاييس.
{
  const rows = Array.from({ length: 7 }, (_, i) => ({ i }));
  const response = buildReportResponse({
    reportId: "r",
    allRows: rows,
    metrics: { netSales: 100, totalCost: undefined },
    filters: { startDate: "2026-01-01" },
    page: 2,
    pageSize: 3,
    costBasisNotice: "MIXED",
  });
  assert.deepEqual(
    response.rows.map((r) => r.i),
    [3, 4, 5],
  );
  assert.equal(response.totalRowCount, 7);
  assert.equal(response.metrics.totalRowCount, 7);
  assert.equal(response.metrics.totalCost, null);
  assert.equal(response.meta.totalPages, 3);
  assert.equal(response.costBasisNotice, "MIXED");
  assert.ok(response.generatedAt);
  const legacy = toReportResponse({
    rows: [],
    meta: { costBasisNotice: "ACTUAL", uncostedLines: 0 },
  });
  assert.equal((legacy as any).costBasisNotice, "ACTUAL");
  assert.ok((legacy as any).generatedAt);
}

console.log("report-engine tests passed");
