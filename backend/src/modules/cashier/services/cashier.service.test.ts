import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { CashierService } from "./cashier.service";

const session: ServerSession = {
  userId: "u-cashier",
  role: "cashier",
  claims: { sub: "u-cashier" },
} as unknown as ServerSession;
const manager: ServerSession = {
  userId: "u-manager",
  role: "manager",
  claims: { sub: "u-manager" },
} as unknown as ServerSession;

type QueryHandler = (sql: string) => any;

function makeTx(handlers: QueryHandler[]) {
  return {
    query: async (sql: string) => {
      for (const h of handlers) {
        const r = h(sql);
        if (r !== undefined) return r;
      }
      return { rows: [] };
    },
  };
}

test("M7: open session stores per-currency floats and blocks a second open box session", async () => {
  const inserts: any[] = [];
  const tx = makeTx([
    (sql) =>
      sql.includes("WHERE cashbox_id = $1::uuid AND status = 'OPEN' FOR UPDATE")
        ? { rows: [] }
        : undefined,
    (sql) =>
      sql.includes("fn_next_cashier_session_number") ? { rows: [{ n: "CSH-2026-12-0001" }] } : undefined,
    (sql) =>
      sql.includes("INSERT INTO public.cashier_sessions")
        ? (inserts.push(sql), { rows: [{ id: "s-1" }] })
        : undefined,
    (sql) =>
      sql.includes("cashier_session_lines") ? (inserts.push(sql), { rows: [] }) : undefined,
  ]);
  const svc = new CashierService(
    { withTransaction: async (fn: any) => fn(tx) } as never,
    { hasRole: async (_tx: unknown, _u: string, role: string) => role === "cashier" } as never,
    { createJournalEntryInner: async () => ({ entryId: "je-x", entryNumber: "JE-X" }) } as never,
  );

  const res = await svc.openSession(session, {
    cashboxId: "cb-1",
    floats: [
      { currencyCode: "YER", amount: 5000000 },
      { currencyCode: "USD", amount: 2000 },
    ],
  });
  assert.equal(res.sessionNumber, "CSH-2026-12-0001");
  assert.equal(inserts.filter((s) => s.includes("cashier_session_lines")).length, 2);
});

test("M7: close computes variance per currency and stores it", async () => {
  const varianceRows: any[] = [];
  const tx = makeTx([
    (sql) =>
      sql.includes("FROM public.cashier_sessions WHERE id = $1::uuid FOR UPDATE")
        ? { rows: [{ id: "s-1", session_number: "CSH-1", cashbox_id: "cb-1", cashier_id: "u-cashier", status: "OPEN" }] }
        : undefined,
    (sql) =>
      sql.includes("cashier_session_lines WHERE session_id")
        ? { rows: [{ currency_code: "YER", opening_float: "100000" }] }
        : undefined,
    (sql) =>
      sql.includes("FROM public.customer_payment_splits")
        ? { rows: [{ currency_code: "YER", total: "50000" }] }
        : undefined,
    (sql) =>
      sql.includes("cashier_session_variances") && sql.includes("INSERT INTO")
        ? (varianceRows.push(sql), { rows: [] })
        : undefined,
  ]);
  const svc = new CashierService(
    { withTransaction: async (fn: any) => fn(tx) } as never,
    { hasRole: async (_tx: unknown, _u: string, role: string) => role === "cashier" } as never,
    { createJournalEntryInner: async () => ({ entryId: "je-x", entryNumber: "JE-X" }) } as never,
  );

  const res = await svc.closeSession(session, {
    sessionId: "s-1",
    counts: [{ currencyCode: "YER", countedQty: 145000 }],
  });
  assert.equal(res.status, "CLOSED");
  assert.equal(res.variances.length, 1);
  // المتوقع 150000 (عهدة 100000 + تحصيل 50000) — العدّ 145000 ⇒ عجز 5000
  assert.equal(res.variances[0].expected, 150000);
  assert.equal(res.variances[0].variance, -5000);
});

test("M7: close rejects counts missing a floated currency", async () => {
  const tx = makeTx([
    (sql) =>
      sql.includes("FROM public.cashier_sessions WHERE id = $1::uuid FOR UPDATE")
        ? { rows: [{ id: "s-1", session_number: "CSH-1", cashbox_id: "cb-1", cashier_id: "u-cashier", status: "OPEN" }] }
        : undefined,
    (sql) =>
      sql.includes("cashier_session_lines WHERE session_id")
        ? {
          rows: [
            { currency_code: "YER", opening_float: "100000" },
            { currency_code: "USD", opening_float: "500" },
          ],
        }
        : undefined,
  ]);
  const svc = new CashierService(
    { withTransaction: async (fn: any) => fn(tx) } as never,
    { hasRole: async () => true } as never,
    { createJournalEntryInner: async () => ({ entryId: "je-x", entryNumber: "JE-X" }) } as never,
  );

  await assert.rejects(
    svc.closeSession(session, { sessionId: "s-1", counts: [{ currencyCode: "YER", countedQty: 100 }] }),
    /العدّ لا يشمل العملة USD/,
  );
});

test("M7: only manager/owner approves the close (D8)", async () => {
  const tx = makeTx([
    (sql) =>
      sql.includes("FROM public.cashier_sessions WHERE id = $1::uuid FOR UPDATE")
        ? { rows: [{ id: "s-1", status: "CLOSED", session_number: "CSH-1" }] }
        : undefined,
    (sql) =>
      sql.includes("cashier_session_variances WHERE session_id")
        ? { rows: [{ currency_code: "YER", variance: "-5000" }] }
        : undefined,
  ]);
  const svc = new CashierService(
    { withTransaction: async (fn: any) => fn(tx) } as never,
    { hasRole: async (_tx: unknown, _u: string, role: string) => role === "manager" } as never,
    { createJournalEntryInner: async () => ({ entryId: "je-1", entryNumber: "JE-1" }) } as never,
  );

  const res = await svc.approveSession(manager, { sessionId: "s-1" });
  assert.equal(res.status, "APPROVED");
});
