import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { FxService, nextDateKey, FX_GAIN_ACCOUNT_CODE, FX_LOSS_ACCOUNT_CODE } from "./fx.service";

const session: ServerSession = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "accountant",
  claims: {},
};

/**
 * نوع الحساب والأرصدة تُجلب من قاعدة البيانات وسعر الصرف من currencyService
 * (السلوك المحصَّن في C-3 / M-1).
 */
function buildFxService(
  accountTypes: Record<string, string | null> = {},
  opts: {
    dbBalances?: Array<{
      account_code: string;
      account_name?: string;
      account_type?: string | null;
      partner_type?: string | null;
      partner_id?: string | null;
      currency_code: string;
      foreign_balance: string;
      base_balance: string;
    }>;
    rates?: Record<string, number>;
    duplicate?: boolean;
    existingReval?: {
      id: string;
      status: string;
      journal_entry_id: string | null;
      revaluation_date: string;
    } | null;
  } = {},
) {
  const captured: {
    journal?: any;
    lines: any[];
    reval?: any;
    lineInserts: any[];
    reversed?: any;
    updates: Array<{ sql: string; params?: any[] }>;
  } = { lines: [], lineInserts: [], updates: [] };
  const txRunner = {
    withTransaction: (fn: (tx: any) => Promise<any>) =>
      fn({
        query: async (sql: string, params?: any[]) => {
          if (sql.includes("company_settings")) {
            return { rows: [{ currency: "YER" }] };
          }
          if (sql.includes("FROM public.fx_revaluations") && sql.includes("FOR UPDATE")) {
            return { rows: opts.existingReval ? [opts.existingReval] : [] };
          }
          if (sql.includes("FROM public.fx_revaluations")) {
            return { rows: opts.duplicate ? [{ id: "existing-rv" }] : [] };
          }
          if (sql.includes("FROM public.journal_lines")) {
            return { rows: opts.dbBalances ?? [] };
          }
          if (sql.includes("INSERT INTO public.fx_revaluations")) {
            captured.reval = params;
            return { rows: [{ id: "rv-1" }] };
          }
          if (
            sql.includes(
              "SELECT id::text AS id, account_type::text AS account_type FROM public.accounts",
            )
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
          if (sql.includes("UPDATE public.fx_revaluations")) {
            captured.updates.push({ sql, params });
            return { rows: [] };
          }
          return { rows: [] };
        },
      }),
  };
  const currencyService = {
    resolveRateInner: async (_tx: unknown, from: string) => ({
      rate: opts.rates?.[from] ?? 2700,
      via: "DIRECT",
    }),
  };
  const accountingService = {
    createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.journal = input;
      return { entryId: "je-1", entryNumber: "JE-1" };
    },
    reverseJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
      captured.reversed = input;
      return { reversalId: "je-rev-1", entryNumber: "JE-REV-1" };
    },
    assertPeriodOpen: async () => undefined,
  };
  const identityRepo = { hasRole: async () => true };
  const service = new FxService(
    txRunner as never,
    currencyService as never,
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

// ── ASSET: السلوك الحالي محفوظ مع reval_currency_code ──────────────────────────

test("ASSET: rising rate posts a balanced unrealized gain (Dr asset / Cr 4913)", async () => {
  const partnerId = "11111111-1111-4111-8111-111111111111";
  const { service, captured } = buildFxService(
    { "1211": "ASSET" },
    {
      rates: { USD: 2700 },
      dbBalances: [
        {
          account_code: "1211",
          account_name: "ذمم العملاء",
          account_type: "ASSET",
          partner_type: "customer",
          partner_id: partnerId,
          currency_code: "USD",
          foreign_balance: "100.00",
          base_balance: "260000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "1211",
        partner_type: "customer",
        partner_id: partnerId,
        currency_code: "USD",
        foreign_balance: 9999, // يجب أن يتجاهله الخادم ويستخدم 100 من الدفتر
        old_rate: 1,
        new_rate: 9999,
      },
    ],
  });

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 10000);
  const assetLine = lineOf(lines, "1211")[0];
  assert.equal(assetLine?.debit, 10000);
  assert.equal(assetLine?.reval_currency_code, "USD");
  assert.equal(assetLine?.currency_code, "YER");
  assert.equal(assetLine?.original_debit, 0);
  assert.equal(assetLine?.original_credit, 0);
  assertBalanced(lines);
});

test("ASSET: falling rate posts a balanced unrealized loss (Dr 5711 / Cr asset)", async () => {
  const { service, captured } = buildFxService(
    { "1211": "ASSET" },
    {
      rates: { USD: 2600 },
      dbBalances: [
        {
          account_code: "1211",
          account_type: "ASSET",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "50.00",
          base_balance: "135000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [{ account_code: "1211", currency_code: "USD" }],
  });

  assert.equal(res.totalLoss, 5000);
  assert.equal(res.totalGain, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 5000);
  assert.equal(lineOf(lines, "1211")[0]?.credit, 5000);
  assert.equal(lineOf(lines, "1211")[0]?.reval_currency_code, "USD");
  assertBalanced(lines);
});

// ── LIABILITY: اتجاه معاكس ────────────────────────────────────────────────────

test("LIABILITY: rising rate posts an unrealized LOSS (Dr 5711 / Cr liability)", async () => {
  const { service, captured } = buildFxService(
    { "2111": "LIABILITY" },
    {
      rates: { USD: 2700 },
      dbBalances: [
        {
          account_code: "2111",
          account_type: "LIABILITY",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "-100.00",
          base_balance: "-260000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [{ account_code: "2111", currency_code: "USD" }],
  });

  assert.equal(res.totalGain, 0);
  assert.equal(res.totalLoss, 10000);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 10000);
  assert.equal(lineOf(lines, "2111")[0]?.credit, 10000);
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE).length, 0);
  assertBalanced(lines);
  assert.ok(captured.lineInserts[0][10] < 0);
});

test("LIABILITY: falling rate posts an unrealized GAIN (Dr liability / Cr 4913)", async () => {
  const { service, captured } = buildFxService(
    { "2111": "LIABILITY" },
    {
      rates: { USD: 2600 },
      dbBalances: [
        {
          account_code: "2111",
          account_type: "LIABILITY",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "-100.00",
          base_balance: "-270000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [{ account_code: "2111", currency_code: "USD" }],
  });

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, "2111")[0]?.debit, 10000);
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 10000);
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE).length, 0);
  assertBalanced(lines);
  assert.ok(captured.lineInserts[0][10] > 0);
});

// ── فروق صفر ومنع التكرار ─────────────────────────────────────────────────────

test("postRevaluation rejects when all differences are zero", async () => {
  const { service } = buildFxService(
    { "1211": "ASSET" },
    {
      rates: { USD: 2650 },
      dbBalances: [
        {
          account_code: "1211",
          account_type: "ASSET",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "100.00",
          base_balance: "265000.00",
        },
      ],
    },
  );
  await assert.rejects(
    () =>
      service.postRevaluation(session, {
        items: [{ account_code: "1211", currency_code: "USD" }],
      }),
    /لا توجد فروقات/,
  );
});

test("postRevaluation rejects duplicate active revaluation for the same date", async () => {
  const { service } = buildFxService({ "1211": "ASSET" }, { duplicate: true });
  await assert.rejects(
    () =>
      service.postRevaluation(session, {
        revaluationDate: "2026-12-31",
        items: [{ account_code: "1211", currency_code: "USD" }],
      }),
    /إعادة تقييم نشطة مسبقاً/,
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
  const { service, captured } = buildFxService(
    { "9999": "EXPENSE" },
    {
      rates: { USD: 2700 },
      dbBalances: [
        {
          account_code: "9999",
          account_type: "EXPENSE",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "10.00",
          base_balance: "26000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    notes: "test",
    items: [{ account_code: "9999", currency_code: "USD" }],
  });

  assert.deepEqual(res.unclassifiedAccounts, ["9999"]);
  assert.equal(res.totalGain, 1000);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 1000);
  assert.equal(lineOf(lines, "9999")[0]?.debit, 1000);
  assertBalanced(lines);
});

test("mixed asset and liability items net their totalGain/totalLoss independently", async () => {
  const { service, captured } = buildFxService(
    { "1211": "ASSET", "2111": "LIABILITY" },
    {
      rates: { USD: 2700 },
      dbBalances: [
        {
          account_code: "1211",
          account_type: "ASSET",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "100.00",
          base_balance: "260000.00",
        },
        {
          account_code: "2111",
          account_type: "LIABILITY",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "-100.00",
          base_balance: "-260000.00",
        },
      ],
    },
  );

  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      { account_code: "1211", currency_code: "USD" },
      { account_code: "2111", currency_code: "USD" },
    ],
  });

  assert.equal(res.totalGain, 10000);
  assert.equal(res.totalLoss, 10000);
  const lines = captured.journal.lines as any[];
  assertBalanced(lines);
});

test("reverseRevaluation reverses the journal entry and marks revaluation REVERSED", async () => {
  const { service, captured } = buildFxService(
    {},
    {
      existingReval: {
        id: "rv-1",
        status: "POSTED",
        journal_entry_id: "je-1",
        revaluation_date: "2026-12-31",
      },
    },
  );

  const res = await service.reverseRevaluation(session, {
    revaluationId: "rv-1",
    reason: "تصحيح سعر الصرف",
    reversalDate: "2026-12-31",
  });

  assert.equal(res.revaluationId, "rv-1");
  assert.equal(res.reversalEntryId, "je-rev-1");
  assert.equal(captured.reversed.entryId, "je-1");
  assert.ok(captured.updates.some((u) => u.sql.includes("SET status = 'REVERSED'")));
});

// ── A4: الحالات العكسية لطبيعة الحساب ─────────────────────────────────────────

test("A4: overdrawn USD bank (ASSET, credit balance) with rising rate posts a LOSS", async () => {
  const { service, captured } = buildFxService(
    { "1102": "ASSET" },
    {
      rates: { USD: 2600 },
      dbBalances: [
        {
          account_code: "1102",
          account_type: "ASSET",
          currency_code: "USD",
          foreign_balance: "-100.00",
          base_balance: "-250000.00",
        },
      ],
    },
  );
  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [{ account_code: "1102", currency_code: "USD" }],
  });
  assert.equal(res.totalLoss, 10000);
  assert.equal(res.totalGain, 0);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, "1102")[0]?.credit, 10000);
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 10000);
  assertBalanced(lines);
});

test("A4: supplier advance (LIABILITY, debit balance) with rising rate posts a GAIN", async () => {
  const { service, captured } = buildFxService(
    { "2111": "LIABILITY" },
    {
      rates: { USD: 2600 },
      dbBalances: [
        {
          account_code: "2111",
          account_type: "LIABILITY",
          partner_type: "supplier",
          partner_id: "22222222-2222-4222-8222-222222222222",
          currency_code: "USD",
          foreign_balance: "100.00",
          base_balance: "250000.00",
        },
      ],
    },
  );
  const res = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [
      {
        account_code: "2111",
        partner_type: "supplier",
        partner_id: "22222222-2222-4222-8222-222222222222",
        currency_code: "USD",
      },
    ],
  });
  assert.equal(res.totalGain, 10000);
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, "2111")[0]?.debit, 10000);
  assert.equal(lineOf(lines, FX_GAIN_ACCOUNT_CODE)[0]?.credit, 10000);
  assertBalanced(lines);
});

test("A2: a stranded base residual with zero foreign balance is cleared", async () => {
  const { service, captured } = buildFxService(
    { "1211": "ASSET" },
    {
      rates: { USD: 2650 },
      dbBalances: [
        {
          account_code: "1211",
          account_type: "ASSET",
          currency_code: "USD",
          foreign_balance: "0.00",
          base_balance: "10000.00",
        },
      ],
    },
  );
  const preview = await service.previewRevaluation(session, { revaluationDate: "2026-12-31" });
  assert.equal(preview.items.length, 1);
  assert.equal(preview.items[0].residual_only, true);
  assert.equal(preview.items[0].gain_loss, -10000);

  await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: [{ account_code: "1211", currency_code: "USD" }],
  });
  const lines = captured.journal.lines as any[];
  assert.equal(lineOf(lines, "1211")[0]?.credit, 10000);
  assert.equal(lineOf(lines, FX_LOSS_ACCOUNT_CODE)[0]?.debit, 10000);
  assert.ok(captured.lineInserts[0][6] > 0, "old_rate must stay positive for the DB check");
});

test("preview and post return identical figures (single computation path, L3)", async () => {
  const dbBalances = [
    {
      account_code: "1211",
      account_type: "ASSET",
      currency_code: "USD",
      foreign_balance: "100.00",
      base_balance: "250000.00",
    },
    {
      account_code: "2111",
      account_type: "LIABILITY",
      currency_code: "USD",
      foreign_balance: "-40.00",
      base_balance: "-100000.00",
    },
  ];
  const { service } = buildFxService(
    { "1211": "ASSET", "2111": "LIABILITY" },
    { rates: { USD: 2600 }, dbBalances },
  );
  const preview = await service.previewRevaluation(session, { revaluationDate: "2026-12-31" });
  const posted = await service.postRevaluation(session, {
    revaluationDate: "2026-12-31",
    items: preview.items.map((i) => ({
      account_code: i.account_code,
      currency_code: i.currency_code,
    })),
  });
  assert.equal(posted.totalGain, preview.totalGain);
  assert.equal(posted.totalLoss, preview.totalLoss);
  assert.equal(preview.totalGain, 10000);
  assert.equal(preview.totalLoss, 4000);
});

// ── A1: العكس التلقائي في اليوم التالي ─────────────────────────────────────────

test("nextDateKey crosses month, year and leap-day boundaries", () => {
  assert.equal(nextDateKey("2027-03-31"), "2027-04-01");
  assert.equal(nextDateKey("2027-12-31"), "2028-01-01");
  assert.equal(nextDateKey("2028-02-28"), "2028-02-29");
  assert.equal(nextDateKey("2027-02-28"), "2027-03-01");
});

test("A1: postRevaluation auto-reverses the entry on the next day", async () => {
  const { service, captured } = buildFxService(
    { "1211": "ASSET" },
    {
      rates: { USD: 2600 },
      dbBalances: [
        {
          account_code: "1211",
          account_name: "ذمم",
          account_type: "ASSET",
          partner_type: null,
          partner_id: null,
          currency_code: "USD",
          foreign_balance: "100",
          base_balance: "250000",
        },
      ],
    },
  );
  const res = await service.postRevaluation(session, {
    revaluationDate: "2027-03-31",
    items: [{ account_code: "1211", currency_code: "USD" }],
  });
  assert.equal(res.autoReversalDate, "2027-04-01");
  assert.equal(res.autoReversalEntryId, "je-rev-1");
  assert.equal(captured.reversed.entryId, "je-1");
  assert.equal(captured.reversed.reversalDate, "2027-04-01");
  const upd = captured.updates.find((u) => u.sql.includes("auto_reversal_entry_id"));
  assert.deepEqual(upd?.params, ["rv-1", "je-1", "je-rev-1", "2027-04-01"]);
});
