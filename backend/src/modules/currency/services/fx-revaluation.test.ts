import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { FxService, FX_GAIN_ACCOUNT_CODE, FX_LOSS_ACCOUNT_CODE } from "./fx.service";

const session: ServerSession = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "accountant",
  claims: {},
};

function buildFxService() {
  const captured: { journal?: any; lines: any[]; reval?: any } = { lines: [] };
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string, params?: any[]) => {
          if (sql.includes("INSERT INTO public.fx_revaluations")) {
            captured.reval = params;
            return { rows: [{ id: "rv-1" }] };
          }
          if (sql.includes("SELECT id::text AS id FROM public.accounts")) {
            return { rows: [{ id: `acc-${params?.[0]}` }] };
          }
          return { rows: [] };
        },
      }),
  };
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
  };
  const identityRepo = { hasRole: async () => true };
  const service = new FxService(
    txRunner as never,
    {} as never,
    accountingService as never,
    identityRepo as never,
  );
  return { service, captured };
}

test("postRevaluation posts a balanced gain entry (Dr asset / Cr 4913)", async () => {
  const { service, captured } = buildFxService();

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "1211",
        partner_type: "customer",
        partner_id: "11111111-1111-4111-8111-111111111111",
        currency_code: "USD",
        foreign_balance: 100,
        old_rate: 2600,
        new_rate: 2700,
      },
    ],
  });

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 0);
  const lines = captured.journal.lines as any[];
  const gain = lines.find((l) => l.account_code === FX_GAIN_ACCOUNT_CODE);
  const asset = lines.find((l) => l.account_code === "1211");
  assert.equal(gain?.credit, 10000);
  assert.equal(asset?.debit, 10000);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("postRevaluation posts a balanced loss entry (Dr 5711 / Cr asset)", async () => {
  const { service, captured } = buildFxService();

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "2111",
        currency_code: "USD",
        foreign_balance: 50,
        old_rate: 2700,
        new_rate: 2600,
      },
    ],
  });

  assert.equal(res.totalLoss, 5000);
  const lines = captured.journal.lines as any[];
  const loss = lines.find((l) => l.account_code === FX_LOSS_ACCOUNT_CODE);
  const ap = lines.find((l) => l.account_code === "2111");
  assert.equal(loss?.debit, 5000);
  assert.equal(ap?.credit, 5000);
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
});

test("postRevaluation rejects when all differences are zero", async () => {
  const { service } = buildFxService();
  await assert.rejects(
    () =>
      service.postRevaluation(session, {
        items: [
          {
            account_code: "1211",
            currency_code: "USD",
            foreign_balance: 100,
            old_rate: 2650,
            new_rate: 2650,
          },
        ],
      }),
    /لا توجد فروقات/,
  );
});
