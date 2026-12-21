import assert from "node:assert/strict";
import test from "node:test";
import { FiscalYearService } from "./fiscal-year.service";

const service = new FiscalYearService(null as never, null as never, null as never, null as never);
const build = (balances: unknown[], target: "NONE" | "3111" | "3911" = "NONE") =>
  (service as any).buildClosingLines(
    2026,
    balances,
    target,
    new Map([
      ["3911", "أرباح محتجزة"],
      ["3111", "رأس المال"],
    ]),
  );

const acc = (code: string, account_type: string, bal: number) => ({
  code,
  name_ar: code,
  account_type,
  is_active: true,
  is_postable: true,
  bal,
});

test("profit year: revenue and expense are zeroed and net profit is credited to 3911", () => {
  const r = build([
    acc("4111", "REVENUE", -10000),
    acc("5111", "EXPENSE", 6000.5),
    acc("5211", "EXPENSE", 1000),
  ]);
  assert.equal(r.revenue, 10000);
  assert.equal(r.expense, 7000.5);
  assert.equal(r.net, 2999.5);
  const retained = r.lines.find((l: any) => l.role === "retained");
  assert.equal(retained.credit, 2999.5);
  assert.equal(retained.debit, 0);
  assert.equal(r.totalDebit, r.totalCredit);
});

test("loss year: net loss is debited to 3911 and entry stays balanced", () => {
  const r = build([acc("4111", "REVENUE", -2000), acc("5111", "EXPENSE", 5000)]);
  assert.equal(r.net, -3000);
  const retained = r.lines.find((l: any) => l.role === "retained");
  assert.equal(retained.debit, 3000);
  assert.equal(r.totalDebit, r.totalCredit);
});

test("drawings are left untouched unless a target equity account is chosen", () => {
  const balances = [acc("4111", "REVENUE", -100), acc("3211", "EQUITY", 40)];
  const none = build(balances, "NONE");
  assert.ok(!none.lines.some((l: any) => l.account_code === "3211"));
  const toCapital = build(balances, "3111");
  const drawings = toCapital.lines.find((l: any) => l.account_code === "3211");
  const capital = toCapital.lines.find((l: any) => l.role === "drawings_target");
  assert.equal(drawings.credit, 40);
  assert.equal(capital.account_code, "3111");
  assert.equal(capital.debit, 40);
  assert.equal(toCapital.net, 100);
  assert.equal(toCapital.totalDebit, toCapital.totalCredit);
});

test("current-period result account 3921 is swept into retained earnings", () => {
  const r = build([acc("3921", "EQUITY", -500), acc("5111", "EXPENSE", 200)]);
  assert.equal(r.net, 300);
  assert.equal(r.totalDebit, r.totalCredit);
});
