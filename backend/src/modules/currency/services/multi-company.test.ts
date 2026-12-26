import assert from "node:assert/strict";
import test from "node:test";
import type { PoolClient } from "pg";
import {
  extractCompanyId,
  resolveCompanyContext,
  sessionFromContext,
  type ServerSession,
} from "../../../core/auth/session-context";
import { getFxRateSharingPolicy, isFxRateIsolated } from "../../../core/company/company-policy";
import { CurrencyService } from "./currency.service";
import { CurrencyRepository } from "../infrastructure/currency.repository";

const COMPANY_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COMPANY_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** tx وهمي: يميّز استعلام الإعدادات (السياسة) عن استعلام الأسعار ويسجّل الطلبات. */
function makeTx(opts: { policy?: string | null; rates?: Record<string, string> } = {}) {
  const calls: Array<{ sql: string; params: any[] }> = [];
  const rates = opts.rates ?? {};
  const tx = {
    query: async (sql: string, params: any[] = []) => {
      calls.push({ sql, params });
      if (sql.includes("fx_rate_sharing")) {
        return { rows: [{ fx_rate_sharing: opts.policy ?? null }] };
      }
      if (sql.includes("company_settings")) {
        return { rows: [{ currency: "YER" }] };
      }
      if (sql.includes("exchange_rates")) {
        const [from, to, , companyId, isolated] = params;
        // الأسعار الخاصة بالشركة مفاتيحها `A:USD>YER`/`B:USD>YER`، المشتركة `*:USD>YER`.
        const own = companyId ? rates[`${companyId}:${from}>${to}`] : undefined;
        const shared = rates[`*:${from}>${to}`];
        const value = own ?? (isolated ? undefined : shared);
        return { rows: value ? [{ rate: value }] : [] };
      }
      return { rows: [] };
    },
  };
  return { tx: tx as unknown as PoolClient, calls };
}

function makeService() {
  // مستودع حقيقي يستخدم نفس استعلامات CurrencyRepository على tx الوهمي.
  return new CurrencyService(undefined as never, new CurrencyRepository(), undefined as never);
}

/* ───── سياق الشركة من الجلسة ───── */

test("extractCompanyId accepts a valid UUID from root or app_metadata and rejects junk", () => {
  assert.equal(extractCompanyId({ company_id: COMPANY_A }), COMPANY_A);
  assert.equal(extractCompanyId({ app_metadata: { company_id: COMPANY_B } }), COMPANY_B);
  assert.equal(extractCompanyId({ company_id: "not-a-uuid" }), undefined);
  assert.equal(extractCompanyId({}), undefined);
  assert.equal(extractCompanyId(undefined), undefined);
});

test("sessionFromContext resolves the companyId and resolveCompanyContext marks it scoped", () => {
  const session = sessionFromContext({
    userId: "u1",
    role: "owner",
    claims: { sub: "u1", app_metadata: { company_id: COMPANY_A } },
  });
  assert.equal(session.companyId, COMPANY_A);
  assert.deepEqual(resolveCompanyContext(session), { companyId: COMPANY_A, scoped: true });

  // بلا company_id → المنشأة الحالية الأحادية (غير مقيّد).
  const single = sessionFromContext({ userId: "u2", claims: { sub: "u2" } });
  assert.equal(single.companyId, undefined);
  assert.deepEqual(resolveCompanyContext(single), { companyId: null, scoped: false });
});

/* ───── سياسة تشارك أسعار الصرف ───── */

test("fx rate sharing policy defaults to SHARED and reads ISOLATED from company_settings", async () => {
  const { tx: sharedTx } = makeTx({ policy: null });
  assert.equal(await getFxRateSharingPolicy(sharedTx), "SHARED");
  assert.equal(await isFxRateIsolated(sharedTx), false);

  const { tx: isolatedTx } = makeTx({ policy: "ISOLATED" });
  assert.equal(await getFxRateSharingPolicy(isolatedTx), "ISOLATED");
  assert.equal(await isFxRateIsolated(isolatedTx), true);
});

test("fx rate sharing policy tolerates a missing query function (partial mocks)", async () => {
  assert.equal(await getFxRateSharingPolicy({} as never), "SHARED");
});

/* ───── حل السعر مع عزل الشركة (سيناريو §14.9) ───── */

test("SHARED policy: a company-specific rate is preferred over the shared rate", async () => {
  const { tx } = makeTx({
    policy: "SHARED",
    rates: { "*:USD>YER": "2650", [`${COMPANY_A}:USD>YER`]: "2700" },
  });
  const r = await makeService().resolveRateInner(tx, "USD", "YER", "2026-12-21", COMPANY_A);
  assert.equal(r.rate, 2700);

  // الشركة B لا تملك سعراً خاصاً → ترى المشترك.
  const rB = await makeService().resolveRateInner(tx, "USD", "YER", "2026-12-21", COMPANY_B);
  assert.equal(rB.rate, 2650);
});

test("SHARED policy: without a company scope the shared rate is used (single-company behavior)", async () => {
  const { tx } = makeTx({ policy: "SHARED", rates: { "*:USD>YER": "2650" } });
  const r = await makeService().resolveRateInner(tx, "USD", "YER", "2026-12-21", null);
  assert.equal(r.rate, 2650);
});

test("ISOLATED policy: a company only sees its own rate, never the shared rate", async () => {
  const { tx } = makeTx({
    policy: "ISOLATED",
    rates: { "*:USD>YER": "2650", [`${COMPANY_A}:USD>YER`]: "2700" },
  });
  const rA = await makeService().resolveRateInner(tx, "USD", "YER", "2026-12-21", COMPANY_A);
  assert.equal(rA.rate, 2700);

  // الشركة B لا تحمل سعراً خاصاً → لا ترى المشترك في وضع العزل.
  await assert.rejects(
    () => makeService().resolveRateInner(tx, "USD", "YER", "2026-12-21", COMPANY_B),
    /لا يوجد سعر صرف فعّال/,
  );
});

test("ISOLATED policy: adding a rate without a company scope is rejected", async () => {
  const { tx, calls } = makeTx({ policy: "ISOLATED" });
  const txRunner = {
    withTransaction: async (fn: (c: PoolClient) => Promise<unknown>) => fn(tx),
  };
  const identityRepo = { hasRole: async () => true };
  const service = new CurrencyService(
    txRunner as never,
    new CurrencyRepository(),
    identityRepo as never,
  );

  const session: ServerSession = { userId: "u1", role: "owner", claims: {} };
  await assert.rejects(
    () =>
      service.createRate(session, {
        from_currency: "USD",
        to_currency: "YER",
        rate: 2650,
        effective_date: "2026-12-21",
      } as never),
    /تتطلب سياق شركة/,
  );
  // لم تُنفَّذ أي كتابة في exchange_rates.
  assert.equal(
    calls.some((c) => c.sql.includes("INSERT INTO public.exchange_rates")),
    false,
  );
});

/* ───── وسم المستندات بمعرّف الشركة (المرحلة 10) ───── */

test("AccountingService stamps journal entries with the session company_id (NULL when unscoped)", async () => {
  const { AccountingService } = await import("../../accounting/services/accounting.service");
  const inserted: Array<Record<string, unknown>> = [];
  const txRunner = {
    withTransaction: async (fn: (tx: PoolClient) => Promise<unknown>) => fn({} as PoolClient),
  };
  const accountingRepo = {
    getBaseCurrency: async () => "YER",
    assertPeriodOpen: async () => undefined,
    nextJournalNumber: async () => "JE-2026-0001",
    insertJournalEntry: async (_tx: unknown, row: Record<string, unknown>) => {
      inserted.push(row);
      return `entry-${inserted.length}`;
    },
    insertJournalLines: async () => 2,
    finalizeEntry: async () => undefined,
    insertAudit: async () => undefined,
  };
  const identityRepo = { hasRole: async () => true };
  const service = new AccountingService(
    txRunner as never,
    accountingRepo as never,
    identityRepo as never,
  );
  const lines = [
    { account_code: "1101", debit: 100, credit: 0 },
    { account_code: "4111", debit: 0, credit: 100 },
  ];

  // جلسة مقيّدة بشركة → القيد يأخذ معرّف الشركة.
  await service.createJournalEntry(
    { userId: "u1", role: "owner", claims: {}, companyId: COMPANY_A } as ServerSession,
    { memo: "قيد شركة A", entryDate: "2026-12-01", currencyCode: null, lines },
  );
  // جلسة أحادية بلا شركة → NULL (مشترك).
  await service.createJournalEntry({ userId: "u1", role: "owner", claims: {} } as ServerSession, {
    memo: "قيد مشترك",
    entryDate: "2026-12-01",
    currencyCode: null,
    lines,
  });

  assert.equal(inserted[0].companyId, COMPANY_A);
  assert.equal(inserted[1].companyId, null);
});

test("SalesRepository.insertSalesInvoice writes and binds company_id", async () => {
  // نفحص نص SQL والمعاملات بمعاملة وهمية بلا قاعدة.
  const queries: Array<{ sql: string; params: any[] }> = [];
  const tx = {
    query: async (sql: string, params: any[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("resolve_writable_payment_method")) {
        return { rows: [{ m: "cash" }] };
      }
      return { rows: [{ id: "inv-1" }] };
    },
  };
  const { SalesRepository } = await import("../../sales/infrastructure/sales.repository");
  const repo = new SalesRepository({} as never);

  await repo.insertSalesInvoice(tx as never, {
    invoiceNumber: "INV-1",
    customerId: null,
    warehouseId: "wh-1",
    paymentMethod: "cash",
    cashboxId: null,
    bankAccountId: null,
    paymentMethodId: null,
    subtotal: 100,
    tax: 0,
    discount: 0,
    total: 100,
    paid: 100,
    status: "confirmed",
    note: null,
    createdBy: "u1",
    currencyCode: "YER",
    exchangeRate: 1,
    baseCurrencyCode: "YER",
    companyId: COMPANY_A,
  });

  const insert = queries.find((q) => q.sql.includes("INSERT INTO public.sales_invoices"));
  assert.ok(insert, "insertSalesInvoice should issue an INSERT");
  assert.match(insert!.sql, /company_id/);
  assert.ok(insert!.params.includes(COMPANY_A), "companyId must be bound as a parameter");
});
