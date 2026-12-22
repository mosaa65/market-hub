import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { FxService, FX_GAIN_ACCOUNT_CODE, FX_LOSS_ACCOUNT_CODE } from "./fx.service";

const session: ServerSession = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "accountant",
  claims: {},
};

/**
 * نوع الحساب يُجلب من دليل الحسابات عبر نفس استعلام postRevaluation
 * (SELECT id, account_type FROM accounts WHERE code = $1).
 */
function buildFxService(accountTypes: Record<string, string | null> = {}) {
  const captured: {
    journal?: any;
    lines: any[];
    reval?: any;
    lineInserts: any[];
  } = { lines: [], lineInserts: [] };
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string, params?: any[]) => {
          if (sql.includes("INSERT INTO public.fx_revaluations")) {
            captured.reval = params;
            return { rows: [{ id: "rv-1" }] };
          }
          if (
            sql.includes("SELECT id::text AS id, account_type::text AS account_type FROM public.accounts")
          ) {
            const code = params?.[0];
            return { rows: [{ id: `acc-${code}`, account_type: accountTypes[code] ?? "ASSET" }] };
          }
          if (sql.includes("SELECT id::text AS id FROM public.accounts")) {
            return { rows: [{ id: `acc-${params?.[0]}` }] };
          }
          if (sql.includes("INSERT INTO public.fx_revaluation_lines")) {
            captured.lineInserts.push(params);
            return { rows: [] };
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

/** معاملة سطر قيد: مدين/دائن. */
function lineOf(lines: any[], accountCode: string) {
  return lines.filter((l) => l.account_code === accountCode);
}

function assertBalanced(lines: any[]) {
  const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  assert.equal(debit, credit);
}

// ── ASSET: السلوك الحالي محفوظ ────────────────────────────────────────────────

test("ASSET: rising rate posts a balanced unrealized gain (Dr asset / Cr 4913)", async () => {
  const { service, captured } = buildFxService({ "1211": "ASSET" });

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
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 10000);
  assert.equal(lineOf(lines, "1211")[0]?.debit, 10000);
  assertBalanced(lines);
});

test("ASSET: falling rate posts a balanced unrealized loss (Dr 5711 / Cr asset)", async () => {
  const { service, captured } = buildFxService({ "1211": "ASSET" });

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "1211",
        currency_code: "USD",
        foreign_balance: 50,
        old_rate: 2700,
        new_rate: 2600,
      },
    ],
  });

  assert.equal(res.totalLoss, 5000);
  assert.equal(res.totalGain, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 5000);
  assert.equal(lineOf(lines, "1211")[0]?.credit, 5000);
  assertBalanced(lines);
});

// ── LIABILITY: اتجاه معاكس ────────────────────────────────────────────────────

test("LIABILITY: rising rate posts an unrealized LOSS (Dr 5711 / Cr liability)", async () => {
  const { service, captured } = buildFxService({ "2111": "LIABILITY" });

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "2111",
        currency_code: "USD",
        foreign_balance: 100,
        old_rate: 2600,
        new_rate: 2700,
      },
    ],
  });

  // صعود السعر على التزام = زيادة الالتزام = خسارة غير محققة.
  assert.equal(res.totalGain, 0);
  assert.equal(res.totalLoss, 10000);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 10000);
  assert.equal(lineOf(lines, "2111")[0]?.credit, 10000);
  // لا ربح وهمي ولا تخفيض للالتزام.
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE).length, 0);
  assertBalanced(lines);
  // إشارة gain_loss المخزنة سالبة (خسارة).
  assert.ok(captured.lineInserts[0][10] < 0);
});

test("LIABILITY: falling rate posts an unrealized GAIN (Dr liability / Cr 4913)", async () => {
  const { service, captured } = buildFxService({ "2111": "LIABILITY" });

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "2111",
        currency_code: "USD",
        foreign_balance: 100,
        old_rate: 2700,
        new_rate: 2600,
      },
    ],
  });

  // هبوط السعر على التزام = انخفاض الالتزام = ربح غير محقق.
  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, "2111")[0]?.debit, 10000);
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 10000);
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE).length, 0);
  assertBalanced(lines);
  assert.ok(captured.lineInserts[0][10] > 0);
});

// ── فروق صفر ──────────────────────────────────────────────────────────────────

test("postRevaluation rejects when all differences are zero", async () => {
  const { service } = buildFxService({ "1211": "ASSET" });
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

// ── تصنيف الحساب ──────────────────────────────────────────────────────────────

test("resolveRevaluationSide uses account_type only (ASSET/LIABILITY, default ASSET + warn flag)", () => {
  assert.deepEqual(FxService.resolveRevaluationSide("ASSET"), {
    side: "ASSET",
    unclassified: false,
  });
  assert.deepEqual(FxService.resolveRevaluationSide("LIABILITY"), {
    side: "LIABILITY",
    unclassified: false,
  });
  assert.deepEqual(FxService.resolveRevaluationSide("EXPENSE"), {
    side: "ASSET",
    unclassified: true,
  });
  assert.deepEqual(FxService.resolveRevaluationSide(null), {
    side: "ASSET",
    unclassified: true,
  });
});

test("unclassified account is treated as ASSET and reported in unclassifiedAccounts", async () => {
  const { service, captured } = buildFxService({ "9999": "EXPENSE" });

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    notes: "test",
    items: [
      {
        account_code: "9999",
        currency_code: "USD",
        foreign_balance: 10,
        old_rate: 2600,
        new_rate: 2700,
      },
    ],
  });

  assert.deepEqual(res.unclassifiedAccounts, ["9999"]);
  // يُعامل كأصل: ربح غير محقق.
  assert.equal(res.totalGain, 1000);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 1000);
  assert.equal(lineOf(lines, "9999")[0]?.debit, 1000);
  assertBalanced(lines);
});

test("mixed asset and liability items net their totalGain/totalLoss independently", async () => {
  const { service, captured } = buildFxService({ "1211": "ASSET", "2111": "LIABILITY" });

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      // أصل: صعود السعر ⇒ ربح 10,000
      {
        account_code: "1211",
        currency_code: "USD",
        foreign_balance: 100,
        old_rate: 2600,
        new_rate: 2700,
      },
      // التزام: صعود السعر ⇒ خسارة 10,000
      {
        account_code: "2111",
        currency_code: "USD",
        foreign_balance: 100,
        old_rate: 2600,
        new_rate: 2700,
      },
    ],
  });

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 10000);
  const lines = captured.journal.lines as any[];
  assertBalanced(lines);
});
