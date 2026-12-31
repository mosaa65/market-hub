import assert from "node:assert/strict";
import { test } from "node:test";
import { TreasuryService } from "../services/treasury.service";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import type { ServerSession } from "../../../core/auth/session-context";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SUPP_ID = "33333333-3333-4333-8333-333333333333";
const CASHBOX_ID = "66666666-6666-4666-8666-666666666666";
const REFUND_ID = "44444444-4444-4444-8444-444444444444";
const JE_ID = "99999999-9999-4999-8999-999999999999";

const session: ServerSession = { userId: USER_ID, role: "accountant", claims: {} };

function build(opts: { balance: number; isSystem?: boolean; roles?: string[] }) {
  const calls: Array<{ op: string; args?: any }> = [];
  const journals: any[] = [];
  let balance = opts.balance;
  const tx = {
    query: async (sql: string, params: any[]) => {
      if (sql.includes("resolve_writable_payment_method")) return { rows: [{ m: params[0] }] };
      // Y5: العملة الأساسية مضبوطة صراحةً.
      if (sql.includes("FROM public.company_settings")) return { rows: [{ currency: "YER" }] };
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
  const txRunner = { withTransaction: async (fn: any) => fn(tx) };
  const identityRepo = {
    hasRole: async (_tx: any, _u: string, r: string) => (opts.roles ?? ["accountant"]).includes(r),
  };
  const treasuryRepo = {
    getSupplierForPayment: async () => ({
      id: SUPP_ID,
      name: "مورد تجريبي",
      is_system: Boolean(opts.isSystem),
      system_key: opts.isSystem ? "CASH_SUPPLIER" : null,
      balance: String(balance),
    }),
    supplierLedgerBalance: async () => balance,
    nextTreasuryReceiptVoucherNumber: async () => "RV-2026-0007",
    insertSupplierRefund: async (_tx: any, r: any) => {
      calls.push({ op: "insertRefund", args: r });
      return REFUND_ID;
    },
    insertSupplierLedgerRefund: async (_tx: any, r: any) => {
      calls.push({ op: "ledger", args: r });
      balance = Math.round((balance + r.amount) * 100) / 100;
    },
    recalculateSupplierBalance: async () => balance,
    setSupplierRefundJournal: async (_tx: any, id: string, je: string) => {
      calls.push({ op: "setJournal", args: { id, je } });
    },
  };
  const accountingService = {
    createJournalEntryInner: async (_tx: any, _s: any, input: any) => {
      journals.push(input);
      return { entryId: JE_ID };
    },
  };
  const cacheService = { delete: () => undefined };
  const service = new TreasuryService(
    txRunner as any,
    {} as any,
    treasuryRepo as any,
    identityRepo as any,
    accountingService as any,
    cacheService as any,
  );
  (service as any).resolveVesselAccount = async () => "1101";
  return { service, calls, journals, getBalance: () => balance };
}

test("استرداد جزئي: قيد مدين الصندوق دائن 2111 وحركة دائنة في دفتر المورد", async () => {
  const f = build({ balance: -500 });
  const res = await f.service.refundSupplierAdvance(session, {
    supplierId: SUPP_ID,
    amount: 200,
    paymentMethod: "cash",
    currencyCode: "YER",
    cashboxId: CASHBOX_ID,
    refundDate: "2026-12-20",
  } as any);

  assert.equal(res.voucherNumber, "RV-2026-0007");
  assert.equal(res.journalEntryId, JE_ID);
  assert.equal(res.newBalance, -300);

  const refund = f.calls.find((c) => c.op === "insertRefund")!.args;
  assert.equal(refund.amount, 200);
  assert.equal(refund.balanceBefore, -500);
  assert.equal(refund.balanceAfter, -300);
  assert.equal(refund.refundDate, "2026-12-20");

  const ledger = f.calls.find((c) => c.op === "ledger")!.args;
  assert.equal(ledger.amount, 200);
  assert.equal(ledger.refundId, REFUND_ID);

  assert.equal(f.journals.length, 1);
  const je = f.journals[0];
  assert.equal(je.sourceType, "supplier_refund");
  assert.equal(je.sourceId, REFUND_ID);
  assert.equal(je.entryDate, "2026-12-20");
  const dr = je.lines.find((l: any) => l.debit);
  const cr = je.lines.find((l: any) => l.credit);
  assert.deepEqual([dr.account_code, dr.debit], ["1101", 200]);
  assert.deepEqual(
    [cr.account_code, cr.credit, cr.partner_type, cr.partner_id],
    ["2111", 200, "supplier", SUPP_ID],
  );
  assert.ok(f.calls.some((c) => c.op === "setJournal" && c.args.je === JE_ID));
});

test("استرداد كامل الرصيد يعيد الرصيد إلى صفر", async () => {
  const f = build({ balance: -150.25 });
  const res = await f.service.refundSupplierAdvance(session, {
    supplierId: SUPP_ID,
    amount: 150.25,
    paymentMethod: "cash",
    currencyCode: "YER",
  } as any);
  assert.equal(res.newBalance, 0);
});

test("يرفض مبلغًا يتجاوز الدفعة المقدمة دون أي كتابة", async () => {
  const f = build({ balance: -100 });
  await assert.rejects(
    f.service.refundSupplierAdvance(session, {
      supplierId: SUPP_ID,
      amount: 100.01,
      paymentMethod: "cash",
      currencyCode: "YER",
    } as any),
    (err: unknown) => err instanceof BusinessRuleError && /يتجاوز/.test((err as Error).message),
  );
  assert.equal(f.calls.length, 0);
  assert.equal(f.journals.length, 0);
});

test("يرفض الاسترداد عندما لا توجد دفعة مقدمة (رصيد مستحق للمورد)", async () => {
  const f = build({ balance: 250 });
  await assert.rejects(
    f.service.refundSupplierAdvance(session, {
      supplierId: SUPP_ID,
      amount: 10,
      paymentMethod: "cash",
      currencyCode: "YER",
    } as any),
    (err: unknown) =>
      err instanceof BusinessRuleError && /لا يوجد رصيد/.test((err as Error).message),
  );
  assert.equal(f.calls.length, 0);
});

test("يرفض المورد النقدي", async () => {
  const f = build({ balance: -100, isSystem: true });
  await assert.rejects(
    f.service.refundSupplierAdvance(session, {
      supplierId: SUPP_ID,
      amount: 10,
      paymentMethod: "cash",
      currencyCode: "YER",
    } as any),
    (err: unknown) =>
      err instanceof BusinessRuleError && /المورد النقدي/.test((err as Error).message),
  );
});

test("يرفض الآجل والشيك كوسيلة استرداد", async () => {
  for (const method of ["credit", "cheque"]) {
    const f = build({ balance: -100 });
    await assert.rejects(
      f.service.refundSupplierAdvance(session, {
        supplierId: SUPP_ID,
        amount: 10,
        paymentMethod: method,
      } as any),
      (err: unknown) => err instanceof BusinessRuleError,
    );
    assert.equal(f.calls.length, 0);
  }
});

test("يرفض من لا يملك صلاحية الخزينة", async () => {
  const f = build({ balance: -100, roles: [] });
  await assert.rejects(
    f.service.refundSupplierAdvance(session, {
      supplierId: SUPP_ID,
      amount: 10,
      paymentMethod: "cash",
      currencyCode: "YER",
    } as any),
  );
  assert.equal(f.calls.length, 0);
});
