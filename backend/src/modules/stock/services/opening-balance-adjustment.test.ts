import assert from "node:assert/strict";
import {
  netJournalDifference,
  openingJournalLines,
  partyDeltas,
  planStockMoves,
  type OpeningLineLike,
} from "./opening-balance-adjustment";

const stockAccount = () => "1313";
const cap = (amount: number): OpeningLineLike => ({
  section: "CAPITAL",
  side: "CREDIT",
  amount,
  ledger_account_code: "3111",
});

// 1) زيادة رصيد عميل: الفرق 500 مدين ذمم / 500 دائن رأس مال.
{
  const before: OpeningLineLike[] = [
    { section: "RECEIVABLE", side: "DEBIT", amount: 1000, customer_id: "c1" },
    cap(1000),
  ];
  const after: OpeningLineLike[] = [
    { section: "RECEIVABLE", side: "DEBIT", amount: 1500, customer_id: "c1" },
    cap(1500),
  ];
  const diff = netJournalDifference(
    openingJournalLines(before, stockAccount),
    openingJournalLines(after, stockAccount),
    "adj",
  );
  assert.deepEqual(
    diff.map((l) => [l.account_code, l.debit ?? 0, l.credit ?? 0]),
    [
      ["1211", 500, 0],
      ["3111", 0, 500],
    ],
  );
  assert.deepEqual([...partyDeltas(before, after, "RECEIVABLE")], [["c1", 50000]]);
}

// 2) نقل الرصيد من مورد لآخر: أثر الأستاذ صفر، والذمم تتحرك لكل مورد.
{
  const before: OpeningLineLike[] = [
    { section: "PAYABLE", side: "CREDIT", amount: 800, supplier_id: "s1" },
    { section: "CAPITAL", side: "DEBIT", amount: 800, ledger_account_code: "3111" },
  ];
  const after: OpeningLineLike[] = [
    { section: "PAYABLE", side: "CREDIT", amount: 800, supplier_id: "s2" },
    { section: "CAPITAL", side: "DEBIT", amount: 800, ledger_account_code: "3111" },
  ];
  const diff = netJournalDifference(
    openingJournalLines(before, stockAccount),
    openingJournalLines(after, stockAccount),
    "adj",
  );
  assert.equal(diff.length, 0);
  const deltas = partyDeltas(before, after, "PAYABLE");
  assert.equal(deltas.get("s1"), 80000); // يقل الدائن = حركة مدينة
  assert.equal(deltas.get("s2"), -80000);
}

// 3) المخزون — نفس التكلفة وزيادة الكمية: إدخال الفرق فقط.
{
  const before: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 1000,
      product_id: "p",
      warehouse_id: "w",
      quantity: 10,
      unit_cost: 100,
    },
  ];
  const after: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 1500,
      product_id: "p",
      warehouse_id: "w",
      quantity: 15,
      unit_cost: 100,
    },
  ];
  const moves = planStockMoves(before, after);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].kind, "post");
  assert.equal(moves[0].signedQty, 5);
  assert.equal(moves[0].exactValue, 500);
}

// 4) المخزون — نقص الكمية بنفس التكلفة: إخراج بالتكلفة الأصلية.
{
  const before: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 1000,
      product_id: "p",
      warehouse_id: "w",
      quantity: 10,
      unit_cost: 100,
    },
  ];
  const after: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 400,
      product_id: "p",
      warehouse_id: "w",
      quantity: 4,
      unit_cost: 100,
    },
  ];
  const moves = planStockMoves(before, after);
  assert.deepEqual(
    moves.map((m) => [m.kind, m.signedQty, m.unitCost]),
    [["reversal", -6, 100]],
  );
}

// 5) المخزون — تغيير التكلفة: إخراج القديم بتكلفته ثم إدخال الجديد بقيمته.
{
  const before: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 1000,
      product_id: "p",
      warehouse_id: "w",
      quantity: 10,
      unit_cost: 100,
    },
  ];
  const after: OpeningLineLike[] = [
    {
      section: "STOCK",
      side: "DEBIT",
      amount: 1200,
      product_id: "p",
      warehouse_id: "w",
      quantity: 10,
      unit_cost: 120,
    },
  ];
  const moves = planStockMoves(before, after);
  assert.deepEqual(
    moves.map((m) => [m.kind, m.signedQty, m.unitCost, m.exactValue]),
    [
      ["reversal", -10, 100, undefined],
      ["post", 10, 120, 1200],
    ],
  );
  const diff = netJournalDifference(
    openingJournalLines([...before, cap(1000)], stockAccount),
    openingJournalLines([...after, cap(1200)], stockAccount),
    "adj",
  );
  assert.deepEqual(
    diff.map((l) => [l.account_code, l.debit ?? 0, l.credit ?? 0]),
    [
      ["1313", 200, 0],
      ["3111", 0, 200],
    ],
  );
}

// 6) بلا تغيير: لا حركات ولا قيد.
{
  const lines: OpeningLineLike[] = [
    {
      section: "CASH",
      side: "DEBIT",
      amount: 50,
      ledger_account_code: "1101",
      currency_code: "USD",
      exchange_rate: 530,
      original_amount: 0.09,
    },
    cap(50),
  ];
  assert.equal(planStockMoves(lines, lines).length, 0);
  assert.equal(
    netJournalDifference(
      openingJournalLines(lines, stockAccount),
      openingJournalLines(lines, stockAccount),
      "x",
    ).length,
    0,
  );
}

// 7) نقدية بعملة أجنبية: الفرق يحمل العملة والمبلغ الأصلي.
{
  const before: OpeningLineLike[] = [
    {
      section: "CASH",
      side: "DEBIT",
      amount: 5300,
      ledger_account_code: "1101",
      currency_code: "USD",
      exchange_rate: 530,
      original_amount: 10,
    },
    cap(5300),
  ];
  const after: OpeningLineLike[] = [
    {
      section: "CASH",
      side: "DEBIT",
      amount: 10600,
      ledger_account_code: "1101",
      currency_code: "USD",
      exchange_rate: 530,
      original_amount: 20,
    },
    cap(10600),
  ];
  const diff = netJournalDifference(
    openingJournalLines(before, stockAccount),
    openingJournalLines(after, stockAccount),
    "adj",
  );
  const cash = diff.find((l) => l.account_code === "1101")!;
  assert.equal(cash.debit, 5300);
  assert.equal(cash.currency_code, "USD");
  assert.equal(cash.original_debit, 10);
}

console.log("opening-balance-adjustment tests passed");
