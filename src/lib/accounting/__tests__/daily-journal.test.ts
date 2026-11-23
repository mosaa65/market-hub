/**
 * Daily journal view rules.
 * Run: npx tsx src/lib/accounting/__tests__/daily-journal.test.ts
 */
import {
  buildJournalRows,
  filterJournalRows,
  journalTotals,
  shiftDateKey,
  sortJournalRows,
  type JournalEntry,
} from "../daily-journal";

let failures = 0;
const eq = (label: string, actual: unknown, expected: unknown) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures += 1;
    console.error(`✗ ${label}: got ${a}, expected ${e}`);
  } else {
    console.log(`✓ ${label}`);
  }
};

const cash = { code: "1101", name_ar: "الصندوق" };
const sales = { code: "4101", name_ar: "المبيعات" };
const vat = { code: "2201", name_ar: "ضريبة مستحقة" };

const entries: JournalEntry[] = [
  {
    id: "a",
    entry_number: "JE-0002",
    entry_date: "2026-11-23",
    created_at: "2026-11-23T08:00:00Z",
    memo: "فاتورة مبيعات نقدية",
    status: "POSTED",
    source_type: "sales_invoice",
    journal_lines: [
      { debit: "1150", credit: 0, memo: null, accounts: cash },
      { debit: 0, credit: "1000", memo: null, accounts: sales },
      { debit: 0, credit: "150", memo: null, accounts: vat },
    ],
  },
  {
    id: "b",
    entry_number: "JE-0010",
    entry_date: "2026-11-23",
    created_at: "2026-11-23T10:00:00Z",
    memo: "قيد يدوي",
    status: "DRAFT",
    source_type: null,
    journal_lines: [
      { debit: 300, credit: 0, memo: null, accounts: sales },
      { debit: 0, credit: 250, memo: null, accounts: cash },
    ],
  },
];

const rows = buildJournalRows(entries);

eq(
  "debit/credit sides split per entry",
  [rows[0]?.debitLines.length, rows[0]?.creditLines.length],
  [1, 2],
);
eq("string amounts are summed as numbers", [rows[0]?.debit, rows[0]?.credit], [1150, 1150]);
eq("balanced entry is flagged balanced", rows[0]?.balanced, true);
eq(
  "unbalanced entry carries its difference",
  [rows[1]?.balanced, rows[1]?.difference],
  [false, 50],
);

const totals = journalTotals(rows);
// The old footer printed the debit total under "credit"; credit must be its own sum.
eq("credit total is the sum of credit lines", totals.credit, 1400);
eq("debit total is the sum of debit lines", totals.debit, 1450);
eq(
  "difference and unbalanced count",
  [totals.difference, totals.unbalancedCount, totals.balanced],
  [50, 1, false],
);

eq(
  "search by account code",
  filterJournalRows(rows, { query: "2201" }).map((r) => r.id),
  ["a"],
);
eq(
  "search accepts Arabic digits",
  filterJournalRows(rows, { query: "٠٠١٠" }).map((r) => r.id),
  ["b"],
);
eq(
  "every search word must match",
  filterJournalRows(rows, { query: "ضريبة يدوي" }).map((r) => r.id),
  [],
);
eq(
  "manual source filter",
  filterJournalRows(rows, { source: "manual" }).map((r) => r.id),
  ["b"],
);
eq(
  "status filter",
  filterJournalRows(rows, { status: "POSTED" }).map((r) => r.id),
  ["a"],
);
eq(
  "unbalanced filter",
  filterJournalRows(rows, { balance: "unbalanced" }).map((r) => r.id),
  ["b"],
);

eq(
  "newest first by posting time",
  sortJournalRows(rows, { key: "entry", direction: "desc" }).map((r) => r.id),
  ["b", "a"],
);
eq(
  "highest amount first",
  sortJournalRows(rows, { key: "amount", direction: "desc" }).map((r) => r.id),
  ["a", "b"],
);
eq(
  "no sort keeps server order",
  sortJournalRows(rows, null).map((r) => r.id),
  ["a", "b"],
);

eq("previous day across a month edge", shiftDateKey("2026-12-01", -1), "2026-11-30");
eq("next day across a year edge", shiftDateKey("2026-12-31", 1), "2027-01-01");

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll daily-journal checks passed");
