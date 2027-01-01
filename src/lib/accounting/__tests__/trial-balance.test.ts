import { describe, expect, it } from "vitest";
import {
  applyTreeCollapse,
  computeTrialBalance,
  computeVisibleTotals,
  filterTrialBalanceNodes,
  type TrialBalanceAccountInput,
  type TrialBalanceJournalLineInput,
} from "../trial-balance";

const ACCOUNTS: TrialBalanceAccountInput[] = [
  {
    id: "a-1000",
    code: "1000",
    name_ar: "الأصول",
    account_type: "ASSET",
    parent_id: null,
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-1100",
    code: "1100",
    name_ar: "النقدية والبنوك",
    account_type: "ASSET",
    parent_id: "a-1000",
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-1101",
    code: "1101",
    name_ar: "الصندوق الرئيسي",
    account_type: "ASSET",
    parent_id: "a-1100",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-1111",
    code: "1111",
    name_ar: "البنك الأهلي",
    account_type: "ASSET",
    parent_id: "a-1100",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-1211",
    code: "1211",
    name_ar: "ذمم العملاء",
    account_type: "ASSET",
    parent_id: "a-1000",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-2000",
    code: "2000",
    name_ar: "الخصوم",
    account_type: "LIABILITY",
    parent_id: null,
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-2111",
    code: "2111",
    name_ar: "ذمم الموردين",
    account_type: "LIABILITY",
    parent_id: "a-2000",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-3000",
    code: "3000",
    name_ar: "حقوق الملكية",
    account_type: "EQUITY",
    parent_id: null,
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-3111",
    code: "3111",
    name_ar: "رأس المال",
    account_type: "EQUITY",
    parent_id: "a-3000",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-4000",
    code: "4000",
    name_ar: "الإيرادات",
    account_type: "REVENUE",
    parent_id: null,
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-4111",
    code: "4111",
    name_ar: "إيرادات المبيعات",
    account_type: "REVENUE",
    parent_id: "a-4000",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-5000",
    code: "5000",
    name_ar: "المصروفات",
    account_type: "EXPENSE",
    parent_id: null,
    is_postable: false,
    is_active: true,
  },
  {
    id: "a-5111",
    code: "5111",
    name_ar: "مصروفات تشغيلية",
    account_type: "EXPENSE",
    parent_id: "a-5000",
    is_postable: true,
    is_active: true,
  },
  {
    id: "a-9999",
    code: "9999",
    name_ar: "حساب معطل",
    account_type: "EXPENSE",
    parent_id: null,
    is_postable: true,
    is_active: false,
  },
];

describe("Trial Balance Accounting Engine", () => {
  it("handles opening debit/credit, period boundaries, flips, zeroing, reversed/draft/cancelled, and hierarchy without double-counting", () => {
    const lines: TrialBalanceJournalLineInput[] = [
      // Before period (< 2026-02-01): Opening balance entry
      {
        account_id: "a-1101",
        debit: 1000,
        credit: 0,
        entry_date: "2026-01-01",
        status: "POSTED",
        source_type: "opening_balance",
      },
      {
        account_id: "a-1111",
        debit: 200,
        credit: 0,
        entry_date: "2026-01-01",
        status: "POSTED",
        source_type: "opening_balance",
      },
      {
        account_id: "a-2111",
        debit: 0,
        credit: 400,
        entry_date: "2026-01-01",
        status: "POSTED",
        source_type: "opening_balance",
      },
      {
        account_id: "a-3111",
        debit: 0,
        credit: 800,
        entry_date: "2026-01-01",
        status: "POSTED",
        source_type: "opening_balance",
      },

      // Boundary: exactly on fromDate (2026-02-01) -> Period Movement
      // 1111 flips from Debit 200 to Credit 100 (200 - 300 = -100)
      { account_id: "a-1111", debit: 0, credit: 300, entry_date: "2026-02-01", status: "POSTED" },
      { account_id: "a-5111", debit: 300, credit: 0, entry_date: "2026-02-01", status: "POSTED" },

      // 2111 flips from Credit 400 to Debit 150 (0 - 400 + 550 = +150)
      { account_id: "a-2111", debit: 550, credit: 0, entry_date: "2026-02-15", status: "POSTED" },
      { account_id: "a-1101", debit: 0, credit: 550, entry_date: "2026-02-15", status: "POSTED" },

      // 1211 has movement only (no opening) and becomes zero by end of period
      { account_id: "a-1211", debit: 250, credit: 0, entry_date: "2026-02-10", status: "POSTED" },
      { account_id: "a-4111", debit: 0, credit: 250, entry_date: "2026-02-10", status: "POSTED" },
      { account_id: "a-1101", debit: 250, credit: 0, entry_date: "2026-02-28", status: "POSTED" }, // Boundary: on toDate
      { account_id: "a-1211", debit: 0, credit: 250, entry_date: "2026-02-28", status: "POSTED" },

      // Reversed pair: original REVERSED + counter POSTED -> must net to 0
      { account_id: "a-1101", debit: 999, credit: 0, entry_date: "2026-02-20", status: "REVERSED" },
      { account_id: "a-4111", debit: 0, credit: 999, entry_date: "2026-02-20", status: "REVERSED" },
      { account_id: "a-1101", debit: 0, credit: 999, entry_date: "2026-02-20", status: "POSTED" },
      { account_id: "a-4111", debit: 999, credit: 0, entry_date: "2026-02-20", status: "POSTED" },

      // DRAFT and CANCELLED must be ignored
      { account_id: "a-1101", debit: 5000, credit: 0, entry_date: "2026-02-22", status: "DRAFT" },
      {
        account_id: "a-4111",
        debit: 0,
        credit: 5000,
        entry_date: "2026-02-22",
        status: "CANCELLED",
      },

      // After toDate (2026-03-01) -> must be excluded
      { account_id: "a-1101", debit: 777, credit: 0, entry_date: "2026-03-01", status: "POSTED" },
      { account_id: "a-4111", debit: 0, credit: 777, entry_date: "2026-03-01", status: "POSTED" },
    ];

    const res = computeTrialBalance(ACCOUNTS, lines, {
      fromDate: "2026-02-01",
      toDate: "2026-02-28",
      precisionDecimals: 2,
    });

    // Inactive account 9999 excluded
    expect(res.byCode.has("9999")).toBe(false);

    // 1101: Open Dr 1000, Mov Dr 250+999=1249, Mov Cr 550+999=1549, Close Dr 700
    const acc1101 = res.byCode.get("1101")!;
    expect(acc1101.opening_debit).toBe(1000);
    expect(acc1101.opening_credit).toBe(0);
    expect(acc1101.movement_debit).toBe(1249);
    expect(acc1101.movement_credit).toBe(1549);
    expect(acc1101.closing_debit).toBe(700);
    expect(acc1101.closing_credit).toBe(0);

    // 1111: Open Dr 200, Mov Cr 300 -> Flips to Close Cr 100
    const acc1111 = res.byCode.get("1111")!;
    expect(acc1111.opening_debit).toBe(200);
    expect(acc1111.closing_debit).toBe(0);
    expect(acc1111.closing_credit).toBe(100);
    expect(acc1111.natural_balance).toBe(-100);

    // 2111: Open Cr 400, Mov Dr 550 -> Flips to Close Dr 150
    const acc2111 = res.byCode.get("2111")!;
    expect(acc2111.opening_credit).toBe(400);
    expect(acc2111.closing_debit).toBe(150);
    expect(acc2111.closing_credit).toBe(0);
    expect(acc2111.natural_balance).toBe(-150);

    // 1211: Movement only, zero closing
    const acc1211 = res.byCode.get("1211")!;
    expect(acc1211.opening_debit).toBe(0);
    expect(acc1211.movement_debit).toBe(250);
    expect(acc1211.movement_credit).toBe(250);
    expect(acc1211.closing_debit).toBe(0);
    expect(acc1211.closing_credit).toBe(0);
    expect(acc1211.has_movement).toBe(true);
    expect(acc1211.has_closing).toBe(false);

    // 3111: Opening only, no movement
    const acc3111 = res.byCode.get("3111")!;
    expect(acc3111.opening_credit).toBe(800);
    expect(acc3111.has_movement).toBe(false);
    expect(acc3111.closing_credit).toBe(800);

    // Parent rollup 1100 = 1101 + 1111
    const acc1100 = res.byCode.get("1100")!;
    expect(acc1100.is_summary).toBe(true);
    expect(acc1100.opening_debit).toBe(1200);
    expect(acc1100.closing_debit).toBe(700);
    expect(acc1100.closing_credit).toBe(100);

    // All 3 balance checks must pass independently
    expect(res.totals.opening.debit).toBe(1200);
    expect(res.totals.opening.credit).toBe(1200);
    expect(res.totals.opening.difference).toBe(0);
    expect(res.totals.opening.isBalanced).toBe(true);

    expect(res.totals.movement.debit).toBe(3348);
    expect(res.totals.movement.credit).toBe(3348);
    expect(res.totals.movement.difference).toBe(0);
    expect(res.totals.movement.isBalanced).toBe(true);

    // Closing: Dr = 700 (1101) + 150 (2111) + 300 (5111) = 1150
    //          Cr = 100 (1111) + 800 (3111) + 250 (4111) = 1150
    expect(res.totals.closing.debit).toBe(1150);
    expect(res.totals.closing.credit).toBe(1150);
    expect(res.totals.closing.difference).toBe(0);
    expect(res.totals.isAllBalanced).toBe(true);

    // Visible totals must match grand totals (no double-counting parents + children)
    const visibleAll = computeVisibleTotals(res.nodes);
    expect(visibleAll.closing.debit).toBe(1150);
    expect(visibleAll.closing.credit).toBe(1150);

    const summaryOnly = filterTrialBalanceNodes(res.nodes, res.byCode, { accountLevel: "SUMMARY" });
    const visibleSummary = computeVisibleTotals(summaryOnly, { levelFilter: "SUMMARY" });
    expect(visibleSummary.closing.debit).toBe(1150);
    expect(visibleSummary.closing.credit).toBe(1150);
  });

  it("flags direct postings on summary accounts without duplicating them in grand totals", () => {
    const lines: TrialBalanceJournalLineInput[] = [
      { account_id: "a-1100", debit: 500, credit: 0, entry_date: "2026-02-05", status: "POSTED" },
      { account_id: "a-1101", debit: 300, credit: 0, entry_date: "2026-02-05", status: "POSTED" },
      { account_id: "a-3111", debit: 0, credit: 800, entry_date: "2026-02-05", status: "POSTED" },
    ];

    const res = computeTrialBalance(ACCOUNTS, lines, {
      fromDate: "2026-02-01",
      toDate: "2026-02-28",
    });

    expect(res.totals.hasDirectPostingsOnSummary).toBe(true);
    expect(res.byCode.get("1100")!.has_direct_postings_on_summary).toBe(true);
    expect(res.byCode.get("1100")!.closing_debit).toBe(800);
    expect(res.totals.closing.debit).toBe(800);
    expect(res.totals.closing.credit).toBe(800);
    expect(res.totals.isAllBalanced).toBe(true);
  });

  it("detects unbalanced entries and respects 2-decimal vs 3-decimal currency precision", () => {
    const lines: TrialBalanceJournalLineInput[] = [
      {
        account_id: "a-1101",
        debit: 100.004,
        credit: 0,
        entry_date: "2026-02-05",
        status: "POSTED",
      },
      { account_id: "a-3111", debit: 0, credit: 100.0, entry_date: "2026-02-05", status: "POSTED" },
    ];

    // At 2 decimals (tolerance 0.005), 0.004 rounds to 0.00
    const res2 = computeTrialBalance(ACCOUNTS, lines, { precisionDecimals: 2 });
    expect(res2.totals.closing.isBalanced).toBe(true);

    // At 3 decimals (KWD/BHD/OMR, tolerance 0.0005), 0.004 is unbalanced!
    const res3 = computeTrialBalance(ACCOUNTS, lines, { precisionDecimals: 3 });
    expect(res3.totals.closing.isBalanced).toBe(false);
    expect(res3.totals.closing.difference).toBe(0.004);
  });

  it("avoids floating-point drift on decimal additions (0.1 + 0.2 = 0.3)", () => {
    const lines: TrialBalanceJournalLineInput[] = [
      { account_id: "a-1101", debit: 0.1, credit: 0, entry_date: "2026-02-05", status: "POSTED" },
      { account_id: "a-1101", debit: 0.2, credit: 0, entry_date: "2026-02-06", status: "POSTED" },
      { account_id: "a-4111", debit: 0, credit: 0.3, entry_date: "2026-02-06", status: "POSTED" },
    ];

    const res = computeTrialBalance(ACCOUNTS, lines, { precisionDecimals: 3 });
    expect(res.byCode.get("1101")!.closing_debit).toBe(0.3);
    expect(res.totals.closing.difference).toBe(0);
    expect(res.totals.isAllBalanced).toBe(true);
  });

  it("handles > 1000 journal lines accurately without truncation", () => {
    const lines: TrialBalanceJournalLineInput[] = [];
    for (let i = 0; i < 1500; i++) {
      lines.push({
        account_id: "a-1101",
        debit: 10.25,
        credit: 0,
        entry_date: "2026-02-10",
        status: "POSTED",
      });
      lines.push({
        account_id: "a-4111",
        debit: 0,
        credit: 10.25,
        entry_date: "2026-02-10",
        status: "POSTED",
      });
    }

    const res = computeTrialBalance(ACCOUNTS, lines, {
      fromDate: "2026-02-01",
      toDate: "2026-02-28",
    });

    expect(res.totals.movement.debit).toBe(15375);
    expect(res.totals.movement.credit).toBe(15375);
    expect(res.totals.isAllBalanced).toBe(true);
  });

  it("filters by cost center, search, zero rows, and collapses/expands tree", () => {
    const lines: TrialBalanceJournalLineInput[] = [
      {
        account_id: "a-5111",
        debit: 400,
        credit: 0,
        entry_date: "2026-02-10",
        status: "POSTED",
        cost_center_id: "cc-1",
      },
      {
        account_id: "a-1101",
        debit: 0,
        credit: 400,
        entry_date: "2026-02-10",
        status: "POSTED",
        cost_center_id: null,
      },
    ];

    const resCC = computeTrialBalance(ACCOUNTS, lines, { costCenterId: "cc-1" });
    expect(resCC.byCode.get("5111")!.closing_debit).toBe(400);
    expect(resCC.byCode.get("1101")!.closing_credit).toBe(0);

    const visibleNonZero = filterTrialBalanceNodes(resCC.nodes, resCC.byCode, {
      hideZeroRows: true,
    });
    expect(visibleNonZero.map((n) => n.code)).toEqual(["5000", "5111"]);

    const collapsed = applyTreeCollapse(visibleNonZero, new Set(["5000"]), resCC.byCode);
    expect(collapsed.map((n) => n.code)).toEqual(["5000"]);
  });
});
