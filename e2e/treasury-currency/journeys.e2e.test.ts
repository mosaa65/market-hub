/**
 * E10 — رحلات طرف لطرف لخطة معالجة الخزينة والعملات (المهندس عماد).
 *
 * كل رحلة تبدأ من دوال الواجهة النقية التي تبني الطلب كما تبنيه الشاشة
 * (E5 تحويل، E6 نقطة البيع، E7 الأرصدة الافتتاحية، E2 مطابقة الأستاذ)، ثم
 * ترسله إلى خدمات الخادم الحقيقية فوق PostgreSQL حقيقي مُرحَّل بكل الهجرات،
 * ثم تقرأ النتيجة من التقرير (أرصدة الأوعية Y11) وتطابقها بدوال الواجهة.
 *
 * التشغيل (قاعدة اختبار قابلة للكتابة فقط — يُنشئ بيانات تجريبية):
 *   E2E_DATABASE_URL="postgresql://…/erp_e2e" npm run test:e2e:treasury
 * بلا E2E_DATABASE_URL تُتخطّى الرحلات. لتجهيز قاعدة محلية: e2e/README.md.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";

import { resolveTenderCurrency } from "@/lib/payments/tender-currency";
import { recomputeTreasuryLine, treasuryLinesIssue } from "@/lib/opening-balances/treasury-lines";
import { planTransfer } from "@/lib/treasury/transfer-plan";
import { groupLedgerByVessel, reconcileVessel } from "@/lib/treasury/ledger-reconciliation";

const URL = process.env.E2E_DATABASE_URL?.trim();
const BASE = "YER";
const USD_RATE = 530;
const SAR_RATE = 140;
const today = new Date().toISOString().slice(0, 10);
const entityId = (kind: "cashbox" | "account", id: string) => `${kind}:${id}`;
const B = "../../backend/src";

describe("E10 — رحلات الخزينة والعملات طرفاً لطرف", { skip: !URL }, () => {
  let pool: Pool;
  let pg: { onModuleDestroy(): Promise<void> };
  let vessels: any, treasury: any, sales: any, cashier: any, stock: any;

  const userId = randomUUID();
  const session = { userId, role: "owner", claims: { sub: userId } } as any;
  const tag = userId.slice(0, 6);
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const supplierId = randomUUID();
  let cashboxId = "",
    usdBankId = "",
    yerWalletId = "",
    sarBankId = "";
  /** رمز حساب الأستاذ المستقل لكل وعاء — تُرسله شاشة الأرصدة الافتتاحية مع السطر. */
  const accountCodeOf = new Map<string, string>();
  let closedSessionId = "";

  /** أرصدة وعاء من التقرير (Y11) كما تعرضها الشاشة بعد التجميع. */
  async function vesselLedger(type: "cashbox" | "bank_account", id: string) {
    const report = await vessels.getVesselBalances(session, { type, vesselId: id });
    const grouped = groupLedgerByVessel(report.balances, report.baseCurrency, entityId);
    const summary = grouped.get(entityId(type === "cashbox" ? "cashbox" : "account", id));
    const byCcy = new Map((summary?.currencies ?? []).map((c) => [c.currencyCode, c]));
    return { report, summary, byCcy };
  }

  before(async () => {
    process.env.DATABASE_URL = URL;
    const { PgService } = await import(`${B}/core/database/pg.service`);
    const { TransactionRunner } = await import(`${B}/core/database/transaction-runner`);
    const { CacheService } = await import(`${B}/core/cache/cache.service`);
    const { IdentityRepository } = await import(
      `${B}/modules/identity/infrastructure/identity.repository`
    );
    const { AccountingRepository } = await import(
      `${B}/modules/accounting/infrastructure/accounting.repository`
    );
    const { AccountingService } = await import(
      `${B}/modules/accounting/services/accounting.service`
    );
    const { CurrencyRepository } = await import(
      `${B}/modules/currency/infrastructure/currency.repository`
    );
    const { CurrencyService } = await import(`${B}/modules/currency/services/currency.service`);
    const { TreasuryRepository } = await import(
      `${B}/modules/treasury/infrastructure/treasury.repository`
    );
    const { TreasuryService } = await import(`${B}/modules/treasury/services/treasury.service`);
    const { TreasuryVesselsService } = await import(
      `${B}/modules/treasury/services/treasury-vessels.service`
    );
    const { SalesRepository } = await import(`${B}/modules/sales/infrastructure/sales.repository`);
    const { SalesService } = await import(`${B}/modules/sales/services/sales.service`);
    const { StockRepository } = await import(`${B}/modules/stock/infrastructure/stock.repository`);
    const { StockEngine } = await import(`${B}/modules/stock/domain/stock-engine`);
    const { StockService } = await import(`${B}/modules/stock/services/stock.service`);
    const { CashierService } = await import(`${B}/modules/cashier/services/cashier.service`);

    pg = new PgService();
    const tx = new TransactionRunner(pg as any);
    const identity = new IdentityRepository();
    const cache = new CacheService() as any;
    const accounting = new AccountingService(tx, new AccountingRepository(), identity);
    const currency = new CurrencyService(tx, new CurrencyRepository(), identity) as any;
    const stockRepo = new StockRepository();
    const engine = new StockEngine(stockRepo);
    vessels = new TreasuryVesselsService(tx, identity, cache, currency);
    treasury = new TreasuryService(
      tx,
      pg as any,
      new TreasuryRepository(),
      identity,
      accounting,
      cache,
      currency,
    );
    sales = new SalesService(
      tx,
      new SalesRepository(pg as any),
      engine,
      identity,
      accounting,
      cache,
      currency,
    );
    stock = new StockService(tx, stockRepo, engine, identity, accounting);
    cashier = new CashierService(tx, identity, accounting);

    pool = new Pool({ connectionString: URL });
    await pool.query(
      `INSERT INTO public.company_settings (id, currency) VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET currency = EXCLUDED.currency`,
      [BASE],
    );
    for (const [ccy, rate] of [
      ["USD", USD_RATE],
      ["SAR", SAR_RATE],
    ] as const) {
      await pool.query(
        `INSERT INTO public.exchange_rates (from_currency, to_currency, rate, effective_date, source)
         SELECT $1::char(3), $2::char(3), $3, $4::date, 'e2e'
          WHERE NOT EXISTS (SELECT 1 FROM public.exchange_rates
                             WHERE from_currency = $1::char(3) AND to_currency = $2::char(3) AND effective_date = $4::date)`,
        [ccy, BASE, rate, today],
      );
    }
    await pool.query(`INSERT INTO auth.users (id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
    await pool.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'E2E', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [userId],
    );
    await pool.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'owner') ON CONFLICT DO NOTHING`,
      [userId],
    );
    await pool.query(`INSERT INTO public.warehouses (id, name) VALUES ($1, $2)`, [
      warehouseId,
      `E2E ${tag}`,
    ]);
    await pool.query(`INSERT INTO public.suppliers (id, name, is_active) VALUES ($1, $2, true)`, [
      supplierId,
      `E2E supplier ${tag}`,
    ]);
    await pool.query(
      `INSERT INTO public.products (id, name, name_ar, sku, sale_price, cost_price, is_sellable,
         is_purchasable, item_nature, inventory_policy, costing_method)
       VALUES ($1, 'E2E item', 'صنف E2E', $2, 159000, 90000, true, true, 'GOOD', 'TRACKED', 'MOVING_AVERAGE')`,
      [productId, `E2E-${tag}`],
    );
    await pool.query(
      `INSERT INTO public.inventory (product_id, warehouse_id, quantity, owner_type) VALUES ($1, $2, 10, 'COMPANY')`,
      [productId, warehouseId],
    );
    await pool.query(
      `INSERT INTO public.item_cost_layers
         (product_id, warehouse_id, owner_type, quantity, total_value, valuation_method, last_unit_cost)
       VALUES ($1, $2, 'COMPANY', 10, 900000, 'MOVING_AVERAGE', 90000)`,
      [productId, warehouseId],
    );

    // Y10/E4: الأوعية تُنشأ من خدمة الأوعية — كل وعاء بحساب أستاذ مستقل.
    cashboxId = (
      await vessels.createCashbox(session, { nameAr: `صندوق متعدد ${tag}`, code: `E2E-CB-${tag}` })
    ).id;
    usdBankId = (
      await vessels.createBankAccount(session, {
        nameAr: `بنك دولار ${tag}`,
        bankName: "E2E Bank",
        kind: "BANK",
        currencyCode: "USD",
      })
    ).id;
    sarBankId = (
      await vessels.createBankAccount(session, {
        nameAr: `بنك ريال سعودي ${tag}`,
        bankName: "E2E Bank",
        kind: "BANK",
        currencyCode: "SAR",
      })
    ).id;
    yerWalletId = (
      await vessels.createBankAccount(session, {
        nameAr: `محفظة ريال ${tag}`,
        bankName: "E2E Wallet",
        kind: "WALLET",
        currencyCode: BASE,
      })
    ).id;
    const { rows: codes } = await pool.query(
      `SELECT c.id::text AS id, a.code FROM public.cashboxes c JOIN public.accounts a ON a.id = c.account_id WHERE c.id = $1::uuid
       UNION ALL
       SELECT b.id::text, a.code FROM public.company_bank_accounts b JOIN public.accounts a ON a.id = b.account_id WHERE b.id = ANY($2::uuid[])`,
      [cashboxId, [usdBankId, sarBankId, yerWalletId]],
    );
    for (const r of codes) accountCodeOf.set(r.id, r.code);
  });

  after(async () => {
    await pool?.end();
    await pg?.onModuleDestroy();
  });

  test("رحلة 1: رصيد افتتاحي متعدد العملات لصندوق وبنك يظهر بعملاته في التقرير", async () => {
    // كما تبنيه شاشة الأرصدة الافتتاحية (E7): سطر لكل (وعاء، عملة).
    const drafts = [
      {
        section: "CASH",
        amount: 0,
        cashbox_id: cashboxId,
        bank_account_id: null,
        currency_code: BASE,
        exchange_rate: null,
        original_amount: 5_000_000,
        description: "صندوق — ريال",
      },
      {
        section: "CASH",
        amount: 0,
        cashbox_id: cashboxId,
        bank_account_id: null,
        currency_code: "USD",
        exchange_rate: USD_RATE,
        original_amount: 2_000,
        description: "صندوق — دولار",
      },
      {
        section: "BANK",
        amount: 0,
        cashbox_id: null,
        bank_account_id: usdBankId,
        currency_code: "USD",
        exchange_rate: USD_RATE,
        original_amount: 3_000,
        description: "بنك دولار",
      },
    ].map((l) => recomputeTreasuryLine(l as any, BASE));
    assert.equal(treasuryLinesIssue(drafts, { baseCurrency: BASE }), null);
    assert.deepEqual(
      drafts.map((l) => l.amount),
      [5_000_000, 1_060_000, 1_590_000],
    );

    const { documentId } = await stock.createOpeningBalance(session, {
      effectiveDate: today,
      lines: drafts.map((l) => ({
        ...l,
        side: "DEBIT",
        ref_type: l.cashbox_id ? "cashbox" : "bank_account",
        ref_id: l.cashbox_id ?? l.bank_account_id,
        ledger_account_code: accountCodeOf.get((l.cashbox_id ?? l.bank_account_id)!),
      })),
      notes: "E2E E10",
    });
    await stock.postOpeningBalance(session, documentId);

    const box = await vesselLedger("cashbox", cashboxId);
    assert.equal(box.byCcy.get(BASE)?.originalBalance, 5_000_000);
    assert.equal(box.byCcy.get("USD")?.originalBalance, 2_000);
    assert.equal(box.byCcy.get("USD")?.bookValueBase, 1_060_000);
    assert.equal(box.summary?.sharedAccount, false, "الصندوق الجديد بحساب أستاذ مستقل");
    assert.equal(reconcileVessel(6_060_000, box.summary, true).status, "match");

    const bank = await vesselLedger("bank_account", usdBankId);
    assert.equal(bank.byCcy.get("USD")?.originalBalance, 3_000);
    assert.equal(bank.byCcy.size, 1, "البنك بعملة ثابتة واحدة");
  });

  test("رحلة 2: بيع مقسّم بثلاث طرق وعملتين ثم إقفال جلسة الكاشير بعجز بالدولار", async () => {
    const opened = await cashier.openSession(session, {
      cashboxId,
      floats: [
        { currencyCode: BASE, amount: 0 },
        { currencyCode: "USD", amount: 0 },
      ],
    });
    const sessionId = opened.sessionId ?? opened.id;
    assert.ok(sessionId, "فُتحت جلسة الكاشير");

    // كما تبنيه نقطة البيع (E6): المبلغ الأساسي من عملة السطر وسعره.
    const tenders = [
      { method: "cash", currencyCode: "USD", exchangeRate: USD_RATE, amount: 100, cashboxId },
      {
        method: "bank_transfer",
        currencyCode: "USD",
        exchangeRate: USD_RATE,
        amount: 100,
        bankAccountId: usdBankId,
        reference: `E2E-${tag}`,
      },
      {
        method: "mobile_money",
        currencyCode: BASE,
        exchangeRate: null,
        amount: 53_000,
        bankAccountId: yerWalletId,
        reference: `W-${tag}`,
      },
    ];
    const paymentSplits = tenders.map((t) => {
      const r = resolveTenderCurrency(t, BASE);
      assert.ok(r.ok, `سطر ${t.method} مكتمل العملة والسعر`);
      return {
        method: t.method,
        amount: r.baseAmount,
        currencyCode: r.currencyCode,
        exchangeRate: r.exchangeRate,
        originalAmount: r.originalAmount,
        cashboxId: t.cashboxId ?? null,
        bankAccountId: t.bankAccountId ?? null,
        reference: t.reference ?? null,
      };
    });
    const paid = paymentSplits.reduce((s, p) => s + p.amount, 0);
    assert.equal(paid, 159_000);

    await sales.createSale(session, {
      warehouseId,
      paymentMethod: "split",
      paid,
      saleDate: today,
      paymentSplits,
      items: [{ productId, quantity: 1, unitPrice: 159_000 }],
    });

    const box = await vesselLedger("cashbox", cashboxId);
    assert.equal(box.byCcy.get("USD")?.originalBalance, 2_100, "الدولار النقدي دخل الصندوق بعملته");
    assert.equal(box.byCcy.get(BASE)?.originalBalance, 5_000_000, "لم يُخلط الدولار بالريال");
    assert.equal(
      (await vesselLedger("bank_account", usdBankId)).byCcy.get("USD")?.originalBalance,
      3_100,
    );
    assert.equal(
      (await vesselLedger("bank_account", yerWalletId)).byCcy.get(BASE)?.originalBalance,
      53_000,
    );

    // العدّ الفعلي ناقص 10$ عن المتوقع.
    const closed = await cashier.closeSession(session, {
      sessionId,
      counts: [
        { currencyCode: BASE, countedQty: 0 },
        { currencyCode: "USD", countedQty: 90 },
      ],
    });
    const usd = closed.variances.find((l: any) => l.currencyCode === "USD");
    assert.ok(usd, "سطر الدولار ضمن نتيجة الإقفال");
    assert.equal(usd.expected, 100, "المتوقع = النقد الدولاري المحصّل خلال الجلسة بعملته");
    assert.equal(usd.counted, 90);
    assert.equal(usd.variance, -10);

    closedSessionId = sessionId;
  });

  // معلّق (todo) حتى يُصلح M7: اعتماد العجز اليوم يرحّل على 1101 العام بالأساسية بلا
  // عملة وعلى 1212 غير الموجود في دليل الحسابات، فيفشل الاعتماد؛ ولو نجح لخصم
  // العجز الدولاري من رصيد الريال. يتحول لاختبار ناجح تلقائياً متى أُصلح.
  test(
    "رحلة 2ب: اعتماد العجز يُخرجه من رصيد الدولار في حساب الصندوق نفسه",
    {
      todo: "M7: approveSession يرحّل على 1101 العام بلا عملة وعلى 1212 غير الموجود",
    },
    async () => {
      assert.ok(closedSessionId, "تعتمد على إقفال رحلة 2");
      await cashier.approveSession(session, { sessionId: closedSessionId });
      const after = await vesselLedger("cashbox", cashboxId);
      assert.equal(after.byCcy.get("USD")?.originalBalance, 2_090, "العجز خرج من الدولار بعملته");
      assert.equal(after.byCcy.get(BASE)?.originalBalance, 5_000_000, "العجز لم يُخصم من الريال");
    },
  );

  test("رحلة 3: تحويل صرافة دولار→ريال سعودي مع عمولة على المرسل", async () => {
    const before = await vesselLedger("bank_account", usdBankId);
    const sourceAvailable = new Map([["USD", before.byCcy.get("USD")!.originalBalance]]);
    const plan = planTransfer({
      fromKey: entityId("account", usdBankId),
      toKey: entityId("account", sarBankId),
      fromCurrency: "USD",
      toCurrency: "SAR",
      amount: 1_000,
      toAmount: 3_750,
      feeAmount: 5,
      feeBorneBy: "sender",
      sourceAvailable,
    });
    assert.equal(plan.valid, true);
    assert.equal(plan.isExchange, true);
    assert.equal(plan.sourceOutflow.get("USD"), 1_005);
    assert.deepEqual(plan.shortfalls, []);

    const res = await treasury.recordTreasuryTransfer(session, {
      amount: 1_000,
      fromAmount: 1_000,
      toAmount: 3_750,
      fromCurrencyCode: "USD",
      toCurrencyCode: "SAR",
      exchangeRate: 3.75,
      fromBankAccountId: usdBankId,
      toBankAccountId: sarBankId,
      transferDate: today,
      feeAmount: 5,
      feeCurrencyCode: "USD",
      feeBorneBy: "sender",
    });
    assert.ok(res.journalEntryId);

    const src = await vesselLedger("bank_account", usdBankId);
    const dst = await vesselLedger("bank_account", sarBankId);
    assert.equal(
      src.byCcy.get("USD")?.originalBalance,
      before.byCcy.get("USD")!.originalBalance - 1_005,
    );
    assert.equal(dst.byCcy.get("SAR")?.originalBalance, 3_750);

    const { rows } = await pool.query(
      `SELECT round(sum(debit),2)::float AS d, round(sum(credit),2)::float AS c
         FROM public.journal_lines WHERE entry_id = $1::uuid`,
      [res.journalEntryId],
    );
    assert.equal(rows[0].d, rows[0].c, "قيد التحويل متوازن بالأساسية");
  });

  test("رحلة 4: رفض صرف يتجاوز رصيد الصندوق بعملة السند", async () => {
    const box = await vesselLedger("cashbox", cashboxId);
    const available = box.byCcy.get("USD")!.originalBalance;
    // تنبيه الواجهة (E5) قبل الإرسال…
    const plan = planTransfer({
      fromKey: entityId("cashbox", cashboxId),
      toKey: entityId("account", usdBankId),
      fromCurrency: "USD",
      toCurrency: "USD",
      amount: available + 1,
      toAmount: null,
      feeAmount: null,
      feeBorneBy: "third_party",
      sourceAvailable: new Map([["USD", available]]),
    });
    assert.equal(plan.shortfalls.length, 1);
    // …والخادم هو الحكم (Y7 — منع للصناديق).
    await assert.rejects(
      treasury.recordSupplierPayment(session, {
        supplierId,
        amount: available + 1,
        currencyCode: "USD",
        exchangeRate: USD_RATE,
        paymentMethod: "cash",
        cashboxId,
        paymentDate: today,
      }),
      /رصيد|balance/i,
    );
    const afterBox = await vesselLedger("cashbox", cashboxId);
    assert.equal(
      afterBox.byCcy.get("USD")?.originalBalance,
      available,
      "لم يتغير الرصيد بعد الرفض",
    );
  });
});
