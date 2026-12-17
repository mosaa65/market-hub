import assert from "node:assert/strict";
import test from "node:test";
import { AccountingRepository } from "./accounting.repository";

test("rejects a date that is not covered by a fiscal period", async () => {
  const repository = new AccountingRepository();
  const tx = { query: async () => ({ rows: [] }) };

  await assert.rejects(
    repository.assertPeriodOpen(tx as never, "2026-12-16"),
    /لا توجد فترة مالية تغطي التاريخ 2026-12-16/,
  );
});

test("does not bypass the period check when the date is empty", async () => {
  const repository = new AccountingRepository();
  let checkedDate = "";
  const tx = {
    query: async (_sql: string, params: string[]) => {
      checkedDate = params[0];
      return { rows: [] };
    },
  };

  await assert.rejects(
    repository.assertPeriodOpen(tx as never, ""),
    /لا توجد فترة مالية تغطي التاريخ/,
  );
  assert.match(checkedDate, /^\d{4}-\d{2}-\d{2}$/);
});
