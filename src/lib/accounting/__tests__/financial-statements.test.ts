/**
 * اختبارات التقارير المالية من دفتر الأستاذ (C1, C5).
 * التشغيل: npx tsx src/lib/accounting/__tests__/financial-statements.test.ts
 */
import assert from "node:assert/strict";
import {
  aggregateIncomeStatement,
  computeBalanceSheet,
  fetchAllPagedRows,
  type BalanceSheetAccountNode,
  type BalanceSheetJournalLine,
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

  // 4) الميزانية العمومية: التصنيف الدقيق (C2) + ربح الفترة الجارية + الحسابات غير النشطة (C3)
  const coa: BalanceSheetAccountNode[] = [
    { id: "a1000", code: "1000", name_ar: "الأصول", account_type: "ASSET", parent_id: null },
    { id: "a1100", code: "1100", name_ar: "النقدية", account_type: "ASSET", parent_id: "a1000" },
    { id: "a1200", code: "1200", name_ar: "المدينون", account_type: "ASSET", parent_id: "a1000" },
    { id: "a1300", code: "1300", name_ar: "المخزون", account_type: "ASSET", parent_id: "a1000" },
    { id: "a1101", code: "1101", name_ar: "الصندوق", account_type: "ASSET", parent_id: "a1100" },
    {
      id: "a1132",
      code: "1132",
      name_ar: "سلف للموردين",
      account_type: "ASSET",
      parent_id: "a1200",
    },
    {
      id: "a1211",
      code: "1211",
      name_ar: "ذمم العملاء",
      account_type: "ASSET",
      parent_id: "a1200",
    },
    {
      id: "a1221",
      code: "1221",
      name_ar: "شيكات تحت التحصيل",
      account_type: "ASSET",
      parent_id: "a1200",
    },
    {
      id: "a1232",
      code: "1232",
      name_ar: "سلف الموظفين",
      account_type: "ASSET",
      parent_id: "a1200",
      is_active: false,
    },
    {
      id: "a1311",
      code: "1311",
      name_ar: "مخزون بضاعة",
      account_type: "ASSET",
      parent_id: "a1300",
    },
    {
      id: "a1316",
      code: "1316",
      name_ar: "ضريبة المدخلات",
      account_type: "ASSET",
      parent_id: "a1300",
    },
    {
      id: "a1321",
      code: "1321",
      name_ar: "بضاعة أمانات",
      account_type: "ASSET",
      parent_id: "a1300",
    },
    {
      id: "a2111",
      code: "2111",
      name_ar: "ذمم الموردين",
      account_type: "LIABILITY",
      parent_id: null,
    },
    {
      id: "a2121",
      code: "2121",
      name_ar: "دفعات مقدمة عملاء",
      account_type: "LIABILITY",
      parent_id: null,
    },
    { id: "a3111", code: "3111", name_ar: "رأس المال", account_type: "EQUITY", parent_id: null },
    { id: "a3888", code: "3888", name_ar: "احتياطي مخصص", account_type: "EQUITY", parent_id: null },
    {
      id: "a4111",
      code: "4111",
      name_ar: "إيراد المبيعات",
      account_type: "REVENUE",
      parent_id: null,
    },
    {
      id: "a5111",
      code: "5111",
      name_ar: "تكلفة المبيعات",
      account_type: "EXPENSE",
      parent_id: null,
    },
  ];

  // قيود متوازنة بالكامل: مجموع المدين = مجموع الدائن
  const bsLines: BalanceSheetJournalLine[] = [
    // رأس المال والاحتياطي في الصندوق
    { account_id: "a1101", debit: 10000, credit: 0 },
    { account_id: "a3111", debit: 0, credit: 8000 },
    { account_id: "a3888", debit: 0, credit: 2000 },
    // سلفة للمورد 1132 + شيكات 1221 + سلفة موظف غير نشطة 1232 من الصندوق
    { account_id: "a1132", debit: 500, credit: 0 },
    { account_id: "a1221", debit: 700, credit: 0 },
    { account_id: "a1232", debit: 300, credit: 0 },
    { account_id: "a1101", debit: 0, credit: 1500 },
    // شراء مخزون 1311 مع ضريبة مدخلات 1316 آجل على 2111
    { account_id: "a1311", debit: 2000, credit: 0 },
    { account_id: "a1316", debit: 300, credit: 0 },
    { account_id: "a2111", debit: 0, credit: 2300 },
    // أمانة عميل 1321 + دفعة مقدمة 2121
    { account_id: "a1321", debit: 400, credit: 0 },
    { account_id: "a2121", debit: 0, credit: 400 },
    // مبيعات آجلة 1211 بـ 1500 وتكلفتها 900 (ربح غير مقفل = 600)
    { account_id: "a1211", debit: 1500, credit: 0 },
    { account_id: "a4111", debit: 0, credit: 1500 },
    { account_id: "a5111", debit: 900, credit: 0 },
    { account_id: "a1311", debit: 0, credit: 900 },
  ];

  const bs = computeBalanceSheet(coa, bsLines);
  assert.equal(bs.cashOnHand, 8500, "1132 must NOT inflate cashOnHand");
  assert.equal(bs.receivables, 1500);
  assert.equal(bs.otherReceivables, 1500, "includes 1132 + 1221 + inactive 1232");
  assert.equal(bs.inventoryValue, 1100, "1316 and 1321 must NOT inflate inventoryValue");
  assert.equal(bs.otherCurrentAssets, 700, "1316 + 1321 separated cleanly");
  assert.equal(bs.payables, 2300);
  assert.equal(bs.customerAdvances, 400, "2121 captured in liabilities");
  assert.equal(bs.capital, 8000);
  assert.equal(bs.otherEquity, 2000, "custom equity 3888 captured");
  assert.equal(bs.currentNetProfit, 600, "current unclosed profit 1500 - 900 included");
  assert.equal(bs.inactiveWithBalanceCount, 1);
  assert.equal(bs.difference, 0, "balance sheet must balance exactly before annual closing");

  console.log("Financial statements C1/C2/C3/C5 tests passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
