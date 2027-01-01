/**
 * اختبارات التقارير المالية من دفتر الأستاذ (C1, C5).
 * التشغيل: npx tsx src/lib/accounting/__tests__/financial-statements.test.ts
 */
import assert from "node:assert/strict";
import {
  aggregateIncomeStatement,
  fetchAllPagedRows,
  type IncomeStatementLineInput,
} from "../financial-statements";

async function run() {
  // 1) تخطي حد 1000 صف عبر التقسيم إلى صفحات (C1)
  const totalRows = 2505;
  const dataset = Array.from({ length: totalRows }, (_, i) => ({ id: i + 1, amount: 10 }));
  let calls = 0;
  const paged = await fetchAllPagedRows<{ id: number; amount: number }>(
    async (from, to) => {
      calls += 1;
      return { data: dataset.slice(from, to + 1), error: null };
    },
    { pageSize: 1000, maxRows: 10_000 },
  );
  assert.equal(paged.rows.length, 2505, "must fetch every row past the 1000-row boundary");
  assert.equal(paged.truncated, false);
  assert.equal(calls, 3);

  // 2) علامة الاقتطاع عند بلوغ السقف الأقصى
  const capped = await fetchAllPagedRows<{ id: number }>(
    async (from, to) => ({
      data: Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i })),
      error: null,
    }),
    { pageSize: 100, maxRows: 250 },
  );
  assert.equal(capped.truncated, true);

  // 3) تجميع قائمة الدخل من أكثر من 1000 سطر مع استبعاد قيد الإقفال السنوي (C1 + C5)
  const lines: IncomeStatementLineInput[] = [];
  for (let i = 0; i < 1200; i += 1) {
    lines.push({
      debit: 0,
      credit: 100,
      accounts: { code: "4111", name_ar: "إيراد المبيعات", account_type: "REVENUE" },
      journal_entries: { source_type: "sales_invoice" },
    });
    lines.push({
      debit: 60,
      credit: 0,
      accounts: { code: "5111", name_ar: "تكلفة المبيعات", account_type: "EXPENSE" },
      journal_entries: { source_type: "sales_invoice" },
    });
  }
  lines.push(
    {
      debit: 15000,
      credit: 0,
      accounts: { code: "5221", name_ar: "رواتب", account_type: "EXPENSE" },
      journal_entries: { source_type: "hr_payroll_run" },
    },
    // قيد إقفال سنوي يجب استبعاده من قائمة الدخل
    {
      debit: 120000,
      credit: 0,
      accounts: { code: "4111", name_ar: "إيراد المبيعات", account_type: "REVENUE" },
      journal_entries: { source_type: "fiscal_year_close" },
    },
  );

  const pnl = aggregateIncomeStatement(lines);
  assert.equal(pnl.revenue, 120000);
  assert.equal(pnl.cogs, 72000);
  assert.equal(pnl.grossProfit, 48000);
  assert.equal(pnl.operatingExpenses, 15000);
  assert.equal(pnl.netProfit, 33000);

  console.log("Financial statements C1 tests passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
