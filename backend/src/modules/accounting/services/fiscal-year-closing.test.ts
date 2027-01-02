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
// ─── حراسة فجوات الإقفال (regression) ────────────────────────────────────────

test("closingBalances scopes the balance query to the fiscal year window (not <= year-end only)", async () => {
  let captured = "";
  const tx = {
    query: async (sql: string) => {
      captured = sql;
      return { rows: [] };
    },
  } as never;
  await (service as any).closingBalances(tx, 2026, false);
  assert.match(
    captured,
    /BETWEEN\s+make_date\(\$1,\s*1,\s*1\)\s+AND\s+make_date\(\$1,\s*12,\s*31\)/,
  );
  assert.doesNotMatch(captured, /entry_date\s*<=\s*make_date\(\$1,\s*12,\s*31\)/);
});

test("buildPreview blocks closing when year periods are incomplete, overlap or leave gaps", async () => {
  // tx mock responds to the four queries the preview makes before the checklist is built.
  const responses: Array<{ match: RegExp; rows: any[] }> = [
    { match: /FROM public\.fiscal_years WHERE fiscal_year = \$1$/, rows: [{ status: "OPEN" }] },
    {
      match: /SELECT count\(\*\)::int AS total/,
      rows: [{ total: 10, closed: 0, dec_status: null }],
    },
    { match: /FROM \(\s*SELECT fiscal_year AS y/, rows: [] },
    { match: /sum\(jl\.debit\)/, rows: [{ dr: "0", cr: "0" }] },
    { match: /SELECT count\(\*\)::int AS n\s+FROM public\.journal_entries je/, rows: [{ n: 0 }] },
    { match: /round\(je\.total_debit, 2\)/, rows: [{ n: 0 }] },
    { match: /SELECT sum\(end_date - start_date \+ 1\)/, rows: [{ days: 300, overlaps: 0 }] },
    { match: /FROM public\.fiscal_periods WHERE fiscal_year = \$1\s*$/, rows: [{ n: 0 }] },
  ];
  const tx = {
    query: async (sql: string) => {
      const hit = responses.find((r) => r.match.test(sql));
      return { rows: hit?.rows ?? [] };
    },
  } as never;
  const prev = await (service as any).buildPreview(tx, 2026, "NONE");
  const keys = prev.checklist.map((c: any) => c.key);
  assert.ok(keys.includes("incomplete_periods"));
  assert.ok(keys.includes("periods_gap"));
  assert.equal(prev.canClose, false);
});

test("buildPreview surfaces entries without a period and unbalanced entries as blockers", async () => {
  const responses: Array<{ match: RegExp; rows: any[] }> = [
    { match: /FROM public\.fiscal_years WHERE fiscal_year = \$1$/, rows: [{ status: "OPEN" }] },
    {
      match: /SELECT count\(\*\)::int AS total/,
      rows: [{ total: 12, closed: 0, dec_status: "OPEN" }],
    },
    { match: /FROM \(\s*SELECT fiscal_year AS y/, rows: [] },
    { match: /sum\(jl\.debit\)/, rows: [{ dr: "100", cr: "100" }] },
    { match: /SELECT count\(\*\)::int AS n\s+FROM public\.journal_entries je/, rows: [{ n: 3 }] },
    { match: /round\(je\.total_debit, 2\)/, rows: [{ n: 2 }] },
    { match: /SELECT sum\(end_date - start_date \+ 1\)/, rows: [{ days: 365, overlaps: 0 }] },
    { match: /FROM public\.fiscal_periods WHERE fiscal_year = \$1\s*$/, rows: [{ n: 0 }] },
  ];
  const tx = {
    query: async (sql: string) => {
      const hit = responses.find((r) => r.match.test(sql));
      return { rows: hit?.rows ?? [] };
    },
  } as never;
  const prev = await (service as any).buildPreview(tx, 2026, "NONE");
  const keys = prev.checklist.map((c: any) => c.key);
  assert.ok(keys.includes("entries_without_period"));
  assert.ok(keys.includes("unbalanced_entries"));
  assert.equal(prev.canClose, false);
});
