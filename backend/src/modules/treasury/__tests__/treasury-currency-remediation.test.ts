/**
 * اختبارات جزء يونس من خطة معالجة العملات (Y1–Y9):
 * تحويل بنفس العملة الأجنبية، الصرافة داخل الصندوق، إلزامية العملة، فحص الرصيد، والعمولة.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import { TreasuryService } from "../services/treasury.service";
import { BusinessRuleError } from "../../../core/errors/domain-error";

const USER_ID = "33333333-3333-4333-8333-333333333333";
const CASHBOX_A = "44444444-4444-4444-8444-444444444444";
const CASHBOX_B = "55555555-5555-4555-8555-555555555555";
const session: ServerSession = { userId: USER_ID, role: "accountant", claims: {} };

const RATES: Record<string, number> = { USD: 2650, SAR: 705 };

function build(opts: { balance?: string; sameAccount?: boolean; feeAccountType?: string } = {}) {
  const captured: { journal?: any; balanceChecks: any[][]; inserted?: any[] } = {
    balanceChecks: [],
  };
  const tx = {
    query: async (sql: string, params: any[] = []) => {
      if (sql.includes("FROM public.company_settings")) return { rows: [{ currency: "YER" }] };
      if (sql.includes("sum(jl.original_debit - jl.original_credit)")) {
        captured.balanceChecks.push(params);
        return { rows: [{ balance: opts.balance ?? "100000000" }] };
      }
      if (sql.includes("JOIN public.accounts a ON a.id = c.account_id")) {
        if (opts.sameAccount) return { rows: [{ code: "1101" }] };
        return { rows: [{ code: params[0] === CASHBOX_A ? "1101" : "1102" }] };
      }
      if (sql.includes("FROM public.cashboxes")) {
        // الصندوق متعدد العملات: لا عملة ثابتة.
        if (sql.includes("currency_code")) return { rows: [{ c: null }] };
        return { rows: [{ ok: true }] };
      }
      if (sql.includes("FROM public.accounts") && sql.includes("is_postable")) {
        return { rows: [{ code: params[0], account_type: opts.feeAccountType ?? "EXPENSE" }] };
      }
      if (sql.includes("fn_next_treasury_transfer_number")) return { rows: [{ n: "TRF-9" }] };
      if (sql.includes("INSERT INTO public.treasury_transfers")) {
        captured.inserted = params;
        return { rows: [{ id: "trf-9" }] };
      }
      return { rows: [] };
    },
  };
  const service = new TreasuryService(
    { withTransaction: (fn: any) => fn(tx) } as never,
    {} as never,
    {} as never,
    { hasRole: async () => true } as never,
    {
      createJournalEntryInner: async (_tx: unknown, _s: unknown, input: any) => {
        captured.journal = input;
        return { entryId: "je-9", entryNumber: "JE-9" };
      },
    } as never,
    { delete: () => undefined } as never,
    {
      resolveRateInner: async (_tx: unknown, from: string) => ({
        rate: RATES[from] ?? 1,
        via: "DIRECT",
      }),
    } as never,
  );
  return { service: service as any, captured };
}

const sum = (lines: any[], k: "debit" | "credit") =>
  Math.round(lines.reduce((s, l) => s + Number(l[k] ?? 0), 0) * 100) / 100;

test("Y1: same-currency USD transfer posts the USD rate and original amounts on both lines", async () => {
  const { service, captured } = build();
  await service.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "USD",
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_B,
  });
  const lines = captured.journal.lines as any[];
  const from = lines.find((l) => l.account_code === "1101");
  const to = lines.find((l) => l.account_code === "1102");
  assert.equal(from.currency_code, "USD");
  assert.equal(from.exchange_rate, 2650);
  assert.equal(from.original_credit, 100);
  assert.equal(from.credit, 265000);
  assert.equal(to.currency_code, "USD");
  assert.equal(to.original_debit, 100);
  assert.equal(to.debit, 265000);
  assert.equal(
    lines.some((l) => l.account_code === "4913" || l.account_code === "5711"),
    false,
  );
  assert.equal(sum(lines, "debit"), sum(lines, "credit"));
});

test("Y2: exchange inside the same multi-currency cashbox posts two lines on one account + FX", async () => {
  const { service, captured } = build({ sameAccount: true });
  await service.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "YER",
    fromAmount: 100,
    toAmount: 270000,
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_A,
  });
  const lines = captured.journal.lines as any[];
  const usd = lines.find((l) => l.account_code === "1101" && l.currency_code === "USD");
  const yer = lines.find((l) => l.account_code === "1101" && l.currency_code === "YER");
  assert.ok(usd && yer, "both currency legs on the same cashbox account");
  assert.equal(usd.original_credit, 100);
  assert.equal(yer.debit, 270000);
  const gain = lines.find((l) => l.account_code === "4913");
  assert.equal(gain?.credit, 5000);
  assert.equal(sum(lines, "debit"), sum(lines, "credit"));
});

test("Y2: same cashbox with the same currency is rejected", async () => {
  const { service } = build({ sameAccount: true });
  await assert.rejects(
    service.recordTreasuryTransfer(session, {
      amount: 10,
      fromCurrencyCode: "USD",
      toCurrencyCode: "USD",
      fromCashboxId: CASHBOX_A,
      toCashboxId: CASHBOX_A,
    }),
    (e: unknown) => e instanceof BusinessRuleError && /نفس الوعاء/.test((e as Error).message),
  );
});

test("Y8: a transfer without explicit currencies is rejected (no silent base default)", async () => {
  const { service, captured } = build();
  await assert.rejects(
    service.recordTreasuryTransfer(session, {
      amount: 10,
      fromCashboxId: CASHBOX_A,
      toCashboxId: CASHBOX_B,
    }),
    (e: unknown) => e instanceof BusinessRuleError && /ISO 4217/.test((e as Error).message),
  );
  assert.equal(captured.journal, undefined);
});

test("Y7: transfer exceeding the cashbox balance in that currency is allowed (overdraft)", async () => {
  const { service, captured } = build({ balance: "50" });
  await service.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "USD",
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_B,
  });
  assert.ok(captured.journal, "overdraft transfer posts journal entry");
  const from = (captured.journal.lines as any[]).find((l) => l.account_code === "1101");
  assert.equal(from.currency_code, "USD");
  assert.equal(from.original_credit, 100);
});

test("Y9: sender-borne fee is expensed, credited from source, and allows overdraft when balance is low", async () => {
  const { service, captured } = build();
  await service.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "USD",
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_B,
    feeAmount: 2,
    feeBorneBy: "sender",
  });
  const lines = captured.journal.lines as any[];
  const fee = lines.find((l) => l.account_code === "5411");
  assert.equal(fee?.debit, 5300);
  const credits = lines.filter((l) => l.account_code === "1101" && Number(l.credit) > 0);
  assert.equal(
    Math.round(credits.reduce((s, l) => s + Number(l.original_credit ?? 0), 0) * 100) / 100,
    102,
  );
  assert.equal(sum(lines, "debit"), sum(lines, "credit"));
  // يُسمح بالسحب بالسالب حتى لو كان الرصيد أقل من (المبلغ + العمولة).
  const { service: s2, captured: c2 } = build({ balance: "101" });
  await s2.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "USD",
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_B,
    feeAmount: 2,
    feeBorneBy: "sender",
  });
  assert.ok(c2.journal, "overdraft transfer with sender fee posts journal entry");
});

test("Y9: third-party fee has no accounting effect but is stored on the transfer", async () => {
  const { service, captured } = build();
  await service.recordTreasuryTransfer(session, {
    amount: 100,
    fromCurrencyCode: "USD",
    toCurrencyCode: "USD",
    fromCashboxId: CASHBOX_A,
    toCashboxId: CASHBOX_B,
    feeAmount: 3,
    feeBorneBy: "third_party",
  });
  const lines = captured.journal.lines as any[];
  assert.equal(
    lines.some((l) => l.account_code === "5411"),
    false,
  );
  assert.equal(captured.inserted?.[16], 3);
  assert.equal(captured.inserted?.[18], "third_party");
});

test("Y9: fee account must be an expense account", async () => {
  const { service } = build({ feeAccountType: "ASSET" });
  await assert.rejects(
    service.recordTreasuryTransfer(session, {
      amount: 100,
      fromCurrencyCode: "USD",
      toCurrencyCode: "USD",
      fromCashboxId: CASHBOX_A,
      toCashboxId: CASHBOX_B,
      feeAmount: 1,
      feeAccountCode: "1101",
    }),
    /حساب مصروف/,
  );
});
