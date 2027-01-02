/**
 * اختبار تكامل إعادة تقييم فروق العملة على PostgreSQL حقيقي (الترحيلات كاملة + البذور النظامية).
 *
 * يُشغَّل فقط عند ضبط FX_IT_DATABASE_URL على قاعدة اختبار قابلة للكتابة، مثلاً:
 *   FX_IT_DATABASE_URL="postgresql://postgres@/erp_it?host=/tmp&port=5544" \
 *     node --import tsx --test src/modules/currency/services/fx-revaluation.integration.test.ts
 * كل اختبار يعمل داخل معاملة واحدة تُلغى (ROLLBACK) في نهايته، فلا يترك أثراً في القاعدة.
 *
 * يغطي سيناريوهات تقرير المراجعة docs/audits/2027-01-02_fx-revaluation-deep-review-ar.md:
 * الإشارة من الرصيد (A4)، أهلية البنود النقدية فقط (A3)، عكس التقييم ثم إعادته (A5)،
 * وتصفية الرصيد الأساسي المتبقي (A2).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { Pool, type PoolClient } from "pg";

const URL = process.env.FX_IT_DATABASE_URL?.trim();

describe("إعادة تقييم فروق العملة — تكامل PostgreSQL", { skip: !URL }, () => {
  let pool: Pool;
  let client: PoolClient;
  let fx: any;
  let accounting: any;
  const userId = randomUUID();
  const session = { userId, role: "accountant", claims: {} } as any;

  /** مشغّل معاملات يعيد استخدام اتصال الاختبار داخل معاملته المفتوحة. */
  const txRunner = {
    withTransaction: async (optsOrFn: any, maybeFn?: any) => {
      const fn = typeof optsOrFn === "function" ? optsOrFn : maybeFn;
      await client.query("SAVEPOINT fx_it");
      try {
        const res = await fn(client);
        await client.query("RELEASE SAVEPOINT fx_it");
        return res;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT fx_it");
        throw err;
      }
    },
  };

  before(async () => {
    pool = new Pool({ connectionString: URL });
    const { IdentityRepository } =
      await import("../../identity/infrastructure/identity.repository");
    const { AccountingRepository } =
      await import("../../accounting/infrastructure/accounting.repository");
    const { AccountingService } = await import("../../accounting/services/accounting.service");
    const { CurrencyRepository } = await import("../infrastructure/currency.repository");
    const { CurrencyService } = await import("./currency.service");
    const { FxService } = await import("./fx.service");
    const identity = new IdentityRepository();
    accounting = new AccountingService(txRunner as never, new AccountingRepository(), identity);
    const currency = new CurrencyService(txRunner as never, new CurrencyRepository(), identity);
    fx = new FxService(txRunner as never, currency, accounting, identity);
  });

  after(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("INSERT INTO auth.users (id) VALUES ($1)", [userId]);
    await client.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'FX IT', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [userId],
    );
    await client.query("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'accountant')", [
      userId,
    ]);
    await client.query(
      `INSERT INTO public.company_settings (id, currency) VALUES (1, 'YER')
       ON CONFLICT (id) DO UPDATE SET currency = 'YER'`,
    );
    await client.query(
      "UPDATE public.fiscal_periods SET status = 'OPEN' WHERE start_date >= '2027-01-01'",
    );
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  async function setRate(ccy: string, rate: number, date: string) {
    await client.query(
      `INSERT INTO public.exchange_rates (from_currency, to_currency, rate, effective_date, source)
       VALUES ($1, 'YER', $2, $3::date, 'it')`,
      [ccy, rate, date],
    );
  }

  /** سطر بعملة أجنبية: المبلغ الأساسي = الأجنبي × السعر. */
  function fxLine(
    account: string,
    side: "D" | "C",
    foreign: number,
    rate: number,
    partner?: { type: string; id: string },
  ) {
    const base = Math.round(foreign * rate * 100) / 100;
    return {
      account_code: account,
      debit: side === "D" ? base : 0,
      credit: side === "C" ? base : 0,
      currency_code: "USD",
      exchange_rate: rate,
      original_debit: side === "D" ? foreign : 0,
      original_credit: side === "C" ? foreign : 0,
      partner_type: partner?.type ?? null,
      partner_id: partner?.id ?? null,
    };
  }

  function baseLine(account: string, side: "D" | "C", amount: number) {
    return {
      account_code: account,
      debit: side === "D" ? amount : 0,
      credit: side === "C" ? amount : 0,
      currency_code: "YER",
      exchange_rate: 1,
    };
  }

  async function post(date: string, lines: any[], memo = "IT") {
    return txRunner.withTransaction((tx: PoolClient) =>
      accounting.createJournalEntryInner(tx, session, {
        memo,
        entryDate: date,
        sourceType: "manual",
        isSystem: false,
        currencyCode: "YER",
        exchangeRate: 1,
        lines,
      }),
    );
  }

  async function balance(account: string, partnerId?: string, asOf?: string): Promise<number> {
    const { rows } = await client.query(
      `SELECT coalesce(sum(jl.debit - jl.credit), 0)::numeric AS b
         FROM public.journal_lines jl
         JOIN public.journal_entries je ON je.id = jl.entry_id
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE a.code = $1 AND je.status IN ('POSTED', 'REVERSED')
          AND ($2::uuid IS NULL OR jl.partner_id = $2::uuid)
          AND ($3::date IS NULL OR je.entry_date <= $3::date)`,
      [account, partnerId ?? null, asOf ?? null],
    );
    return Number(rows[0].b);
  }

  test("A3: revenue lines of a USD sale are not revalued; only the receivable is", async () => {
    const customer = { type: "customer", id: randomUUID() };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-31");
    const preview = await fx.previewRevaluation(session, { revaluationDate: "2027-03-31" });
    const codes = preview.items.map((i: any) => i.account_code);
    assert.deepEqual(codes, ["1211"]);
    assert.equal(preview.items[0].gain_loss, 10000);
  });

  test("A4: overdrawn USD bank with rising rate is a loss (credit the bank)", async () => {
    await post("2027-03-10", [fxLine("5111", "D", 100, 2500), fxLine("1101", "C", 100, 2500)]);
    await setRate("USD", 2600, "2027-03-31");
    const preview = await fx.previewRevaluation(session, { revaluationDate: "2027-03-31" });
    const bank = preview.items.find((i: any) => i.account_code === "1101");
    assert.equal(bank.foreign_balance, -100);
    assert.equal(bank.gain_loss, -10000);
    const res = await fx.postRevaluation(session, {
      revaluationDate: "2027-03-31",
      items: [{ account_code: "1101", currency_code: "USD" }],
    });
    assert.equal(res.totalLoss, 10000);
    assert.equal(await balance("1101", undefined, "2027-03-31"), -260000);
    assert.equal(await balance("5711", undefined, "2027-03-31"), 10000);
    // A1: يُعكس تلقائياً في اليوم التالي.
    assert.equal(res.autoReversalDate, "2027-04-01");
    assert.equal(await balance("1101"), -250000);
    assert.equal(await balance("5711"), 0);
  });

  test("A5: reversing a revaluation then re-running it reproduces the same difference", async () => {
    const customer = { type: "customer", id: randomUUID() };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-31");
    const item = {
      account_code: "1211",
      partner_type: "customer",
      partner_id: customer.id,
      currency_code: "USD",
    };
    const first = await fx.postRevaluation(session, {
      revaluationDate: "2027-03-31",
      items: [item],
    });
    assert.equal(first.totalGain, 10000);
    await fx.reverseRevaluation(session, {
      revaluationId: first.revaluationId,
      reason: "IT",
      reversalDate: "2027-03-31",
    });
    // الإلغاء يزيل الأثر في تاريخ التقييم وما بعده.
    assert.equal(await balance("1211", customer.id, "2027-03-31"), 250000);
    assert.equal(await balance("1211", customer.id), 250000);
    assert.equal(await balance("4913"), 0);
    const history = await fx.listRevaluations(session);
    const row = history.items.find((r: any) => r.id === first.revaluationId);
    assert.equal(row.status, "REVERSED");
    assert.equal(row.auto_reversal_date, "2027-04-01");
    const { rows: audits } = await client.query(
      "SELECT action FROM public.audit_logs WHERE entity_id = $1::uuid ORDER BY created_at",
      [first.revaluationId],
    );
    assert.deepEqual(
      audits.map((a: any) => a.action),
      ["fx.revaluation.posted", "fx.revaluation.reversed"],
    );
    const again = await fx.previewRevaluation(session, { revaluationDate: "2027-03-31" });
    assert.equal(again.items.find((i: any) => i.partner_id === customer.id)?.gain_loss, 10000);
  });

  test("A2: a base residual left after full settlement is cleared to zero", async () => {
    const customer = { type: "customer", id: randomUUID() };
    // رصيد أساسي متبقٍ بلا رصيد أجنبي (مثل أثر تقييم قديم لم يُعكس).
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await post("2027-03-20", [
      fxLine("1101", "D", 100, 2400),
      fxLine("1211", "C", 100, 2400, customer),
    ]);
    await setRate("USD", 2650, "2027-03-31");
    const preview = await fx.previewRevaluation(session, { revaluationDate: "2027-03-31" });
    const ar = preview.items.find((i: any) => i.partner_id === customer.id);
    assert.equal(ar.residual_only, true);
    assert.equal(ar.gain_loss, -10000);
  });

  test("A1: invoice → revaluation → settlement leaves no stranded balance and no double gain", async () => {
    const customer = { type: "customer", id: randomUUID() };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-31");
    await fx.postRevaluation(session, {
      revaluationDate: "2027-03-31",
      items: [
        {
          account_code: "1211",
          partner_type: "customer",
          partner_id: customer.id,
          currency_code: "USD",
        },
      ],
    });
    assert.equal(await balance("1211", customer.id, "2027-03-31"), 260000);
    // سند قبض بسعر 2650 والفرق المحقق من سعر الفاتورة (كما تفعل الخزينة).
    await post("2027-04-15", [
      fxLine("1101", "D", 100, 2650),
      fxLine("1211", "C", 100, 2500, customer),
      baseLine("4913", "C", 15000),
    ]);
    assert.equal(await balance("1211", customer.id), 0);
    // إجمالي الربح = 100 × (2650 − 2500) = 15,000 مرة واحدة فقط.
    assert.equal(-(await balance("4913")), 15000);
    await setRate("USD", 2700, "2027-04-30");
    const preview = await fx.previewRevaluation(session, { revaluationDate: "2027-04-30" });
    assert.equal(
      preview.items.find((i: any) => i.partner_id === customer.id),
      undefined,
    );
  });

  test("A6: a revaluation dated before the latest posted one is rejected", async () => {
    const customer = { type: "customer", id: randomUUID() };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-20");
    await setRate("USD", 2650, "2027-03-31");
    const item = {
      account_code: "1211",
      partner_type: "customer",
      partner_id: customer.id,
      currency_code: "USD",
    };
    await fx.postRevaluation(session, { revaluationDate: "2027-03-31", items: [item] });
    await assert.rejects(
      fx.postRevaluation(session, { revaluationDate: "2027-03-20", items: [item] }),
      /بتاريخ لاحق/,
    );
  });

  test("A1: posting needs the next-day period open for the auto-reversal", async () => {
    const customer = { type: "customer", id: randomUUID() };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-31");
    await client.query(
      "UPDATE public.fiscal_periods SET status = 'CLOSED' WHERE '2027-04-01'::date BETWEEN start_date AND end_date",
    );
    await assert.rejects(
      fx.postRevaluation(session, {
        revaluationDate: "2027-03-31",
        items: [
          {
            account_code: "1211",
            partner_type: "customer",
            partner_id: customer.id,
            currency_code: "USD",
          },
        ],
      }),
      /مقفلة/,
    );
  });
  test("U3: preview and history lines carry the customer name", async () => {
    const id = randomUUID();
    await client.query("INSERT INTO public.customers (id, name) VALUES ($1::uuid, 'شركة الأمل')", [
      id,
    ]);
    const customer = { type: "customer", id };
    await post("2027-03-10", [
      fxLine("1211", "D", 100, 2500, customer),
      fxLine("4111", "C", 100, 2500),
    ]);
    await setRate("USD", 2600, "2027-03-31");
    const preview = await fx.previewRevaluation(session, { revaluationDate: "2027-03-31" });
    const row = preview.items.find((i: any) => i.partner_id === id);
    assert.equal(row?.partner_name, "شركة الأمل");
    const res = await fx.postRevaluation(session, {
      revaluationDate: "2027-03-31",
      items: [
        { account_code: "1211", partner_type: "customer", partner_id: id, currency_code: "USD" },
      ],
    });
    const lines = await fx.getRevaluationLines(session, res.revaluationId);
    assert.equal(lines.items.length, 1);
    assert.equal(lines.items[0].partner_name, "شركة الأمل");
    assert.equal(lines.items[0].gain_loss, 10000);
  });
});
