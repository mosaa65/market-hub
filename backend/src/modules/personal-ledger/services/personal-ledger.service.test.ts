import assert from "node:assert/strict";
import test from "node:test";
import type { ServerSession } from "../../../core/auth/session-context";
import {
  createPersonalPartySchema,
  createPersonalVoucherSchema,
  updatePersonalPartySchema,
} from "../dto/personal-ledger.dto";
import {
  buildPersonalOpeningBalanceEntry,
  legacyPersonalMethod,
  PersonalLedgerService,
} from "./personal-ledger.service";

const OWNER = "33333333-3333-4333-8333-333333333333";
const PARTY = "11111111-1111-4111-8111-111111111111";
const session: ServerSession = { userId: OWNER, role: "owner", claims: {} } as ServerSession;

type Method = {
  id: string;
  name_ar: string;
  ledger_kind: string;
  is_credit_term: boolean;
  is_active: boolean;
  enabled: boolean;
  requires_reference: boolean;
  effective_contexts: string[];
};

const METHODS: Record<string, Method> = {
  cash: {
    id: "cash",
    name_ar: "نقدًا",
    ledger_kind: "CASH",
    is_credit_term: false,
    is_active: true,
    enabled: true,
    requires_reference: false,
    effective_contexts: ["customer_collection", "purchases"],
  },
  bank_transfer: {
    id: "bank_transfer",
    name_ar: "حوالة بنكية",
    ledger_kind: "BANK",
    is_credit_term: false,
    is_active: true,
    enabled: true,
    requires_reference: true,
    effective_contexts: ["customer_collection", "purchases"],
  },
  credit: {
    id: "credit",
    name_ar: "آجل",
    ledger_kind: "CREDIT",
    is_credit_term: true,
    is_active: true,
    enabled: true,
    requires_reference: false,
    effective_contexts: ["customer_collection", "purchases"],
  },
  pos_only: {
    id: "pos_only",
    name_ar: "شبكة",
    ledger_kind: "CARD",
    is_credit_term: false,
    is_active: true,
    enabled: true,
    requires_reference: false,
    effective_contexts: ["pos"],
  },
};

function harness(opts: { isOwner?: boolean; partyActive?: boolean } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tx = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("personal_ledger_vouchers") && sql.includes("request_key = $2"))
        return { rows: [] };
      if (sql.includes("FROM public.personal_ledger_parties")) {
        return { rows: [{ id: PARTY, is_active: opts.partyActive ?? true }] };
      }
      if (sql.includes("payment_method_catalog_view")) {
        const m = METHODS[String(params[0])];
        return { rows: m ? [m] : [] };
      }
      if (sql.includes("personal_ledger_number_counters")) return { rows: [{ sequence_value: 7 }] };
      if (sql.includes("INSERT INTO public.personal_ledger_vouchers"))
        return { rows: [{ id: "v-1" }] };
      return { rows: [] };
    },
  };
  const txRunner = { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) };
  const identityRepo = { hasRole: async () => opts.isOwner ?? true };
  const service = new PersonalLedgerService(txRunner as any, identityRepo as any);
  return { service, queries };
}

const baseInput = (over: Record<string, unknown> = {}) =>
  createPersonalVoucherSchema.parse({
    partyId: PARTY,
    voucherType: "RECEIPT",
    voucherDate: "2026-12-30",
    amount: 250,
    currencyCode: "yer",
    paymentMethodId: "cash",
    requestKey: "44444444-4444-4444-8444-444444444444",
    ...over,
  });

test("DTO: voucher needs no relation type and strips any legacy one", () => {
  const parsed = baseInput({ relationType: "LOAN_GIVEN" }) as Record<string, unknown>;
  assert.equal(parsed.relationType, undefined);
  assert.equal(parsed.currencyCode, "YER");
  assert.equal(parsed.paymentMethodId, "cash");
});

test("receipt is saved without a classification, with the catalog method snapshot", async () => {
  const { service, queries } = harness();
  const result = await service.createVoucher(session, baseInput());
  assert.equal(result.voucherNumber, "PLR-202612-0007");
  const insert = queries.find((q) =>
    q.sql.includes("INSERT INTO public.personal_ledger_vouchers"),
  )!;
  assert.match(insert.sql, /\$4, NULL, \$5::date/);
  assert.deepEqual(insert.params.slice(3, 10), [
    "RECEIPT",
    "2026-12-30",
    250,
    "YER",
    "CASH",
    "cash",
    "نقدًا",
  ]);
});

test("voucher never touches company cashboxes, ledger, customers or suppliers", async () => {
  const { service, queries } = harness();
  await service.createVoucher(session, baseInput({ voucherType: "PAYMENT" }));
  const forbidden =
    /cashbox|bank_accounts|journal|customer_payments|supplier_payments|customers|suppliers|treasury|owner_drawings/i;
  for (const q of queries) assert.doesNotMatch(q.sql, forbidden, q.sql);
});

test("a non-owner is refused", async () => {
  const { service } = harness({ isOwner: false });
  await assert.rejects(service.createVoucher(session, baseInput()), /لصاحب المنشأة فقط/);
});

test("credit terms and methods not enabled for the voucher context are refused", async () => {
  const { service } = harness();
  await assert.rejects(
    service.createVoucher(session, baseInput({ paymentMethodId: "credit" })),
    /الآجل/,
  );
  await assert.rejects(
    service.createVoucher(session, baseInput({ paymentMethodId: "pos_only" })),
    /غير مفعّلة لسندات القبض/,
  );
  await assert.rejects(
    service.createVoucher(
      session,
      baseInput({ voucherType: "PAYMENT", paymentMethodId: "pos_only" }),
    ),
    /غير مفعّلة لسندات الصرف/,
  );
  await assert.rejects(
    service.createVoucher(session, baseInput({ paymentMethodId: "missing" })),
    /غير متاحة/,
  );
});

test("a method that requires a reference needs one", async () => {
  const { service, queries } = harness();
  await assert.rejects(
    service.createVoucher(session, baseInput({ paymentMethodId: "bank_transfer" })),
    /رقمًا مرجعيًا/,
  );
  await service.createVoucher(
    session,
    baseInput({ paymentMethodId: "bank_transfer", referenceNo: " TRX-9 " }),
  );
  const insert = queries.find((q) =>
    q.sql.includes("INSERT INTO public.personal_ledger_vouchers"),
  )!;
  assert.equal(insert.params[7], "BANK");
  assert.equal(insert.params[10], "TRX-9");
});

test("an inactive party is refused", async () => {
  const { service } = harness({ partyActive: false });
  await assert.rejects(service.createVoucher(session, baseInput()), /موقوف/);
});

test("balances: net per currency derived from the voucher type", async () => {
  const { service, queries } = harness();
  await service.listParties(session);
  const balanceSql = queries.find((q) => q.sql.includes("GROUP BY party_id, currency_code"))!.sql;
  assert.match(balanceSql, /voucher_type = 'PAYMENT' THEN amount/);
  assert.match(balanceSql, /voucher_type = 'RECEIPT' THEN -amount/);
  assert.match(balanceSql, /OPENING_RECEIVABLE' THEN amount/);
  assert.match(balanceSql, /OPENING_PAYABLE' THEN -amount/);
});

test("legacy payment_method column mapping", () => {
  assert.equal(legacyPersonalMethod("CASH"), "CASH");
  assert.equal(legacyPersonalMethod("CARD"), "BANK");
  assert.equal(legacyPersonalMethod("WALLET"), "WALLET");
  assert.equal(legacyPersonalMethod("OTHER"), "OTHER");
});

test("buildPersonalOpeningBalanceEntry balances party line against personal capital line", () => {
  const rec = buildPersonalOpeningBalanceEntry({
    amount: 1250.5,
    currencyCode: "sar",
    side: "RECEIVABLE",
    date: "2027-01-01",
  });
  assert.equal(rec.relationType, "OPENING_RECEIVABLE");
  assert.equal(rec.currencyCode, "SAR");
  assert.equal(rec.totalDebit, 1250.5);
  assert.equal(rec.totalCredit, 1250.5);
  assert.equal(rec.difference, 0);
  assert.equal(rec.lines[0].role, "PARTY");
  assert.equal(rec.lines[0].side, "DEBIT");
  assert.equal(rec.lines[1].role, "CAPITAL");
  assert.equal(rec.lines[1].side, "CREDIT");

  const pay = buildPersonalOpeningBalanceEntry({
    amount: 300,
    currencyCode: "USD",
    side: "PAYABLE",
    date: "2027-01-01",
  });
  assert.equal(pay.relationType, "OPENING_PAYABLE");
  assert.equal(pay.totalDebit, 300);
  assert.equal(pay.totalCredit, 300);
  assert.equal(pay.difference, 0);
  assert.equal(pay.lines[0].side, "CREDIT");
  assert.equal(pay.lines[1].side, "DEBIT");

  assert.throws(() =>
    buildPersonalOpeningBalanceEntry({
      amount: 0,
      currencyCode: "YER",
      side: "RECEIVABLE",
      date: "2027-01-01",
    }),
  );
});

function partyHarness(
  existingOpenings: Array<{
    id: string;
    relation_type: string;
    voucher_date: string;
    amount: number;
    currency_code: string;
  }> = [],
) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tx = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM public.personal_ledger_parties") && sql.includes("request_key")) {
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO public.personal_ledger_parties")) {
        return { rows: [{ id: PARTY }] };
      }
      if (sql.includes("UPDATE public.personal_ledger_parties")) {
        return { rows: [{ id: PARTY }] };
      }
      if (sql.includes("FROM public.personal_ledger_vouchers") && sql.includes("request_key")) {
        return { rows: [] };
      }
      if (
        sql.includes("FROM public.personal_ledger_vouchers") &&
        sql.includes("voucher_type = 'OPENING'")
      ) {
        return { rows: existingOpenings };
      }
      if (sql.includes("personal_ledger_number_counters")) {
        return { rows: [{ sequence_value: 3 }] };
      }
      return { rows: [] };
    },
  };
  const txRunner = { withTransaction: (fn: (t: any) => Promise<any>) => fn(tx) };
  const identityRepo = { hasRole: async () => true };
  const service = new PersonalLedgerService(txRunner as any, identityRepo as any);
  return { service, queries };
}

test("createParty creates balanced opening voucher without touching company GL", async () => {
  const { service, queries } = partyHarness();
  const parsed = createPersonalPartySchema.parse({
    name: "خالد",
    requestKey: "55555555-5555-4555-8555-555555555555",
    openingBalance: {
      amount: 500,
      currencyCode: "sar",
      side: "RECEIVABLE",
      date: "2027-01-01",
    },
  });
  const res = await service.createParty(session, parsed);
  assert.equal(res.openingVoucherNumber, "PLO-202701-0003");
  const insert = queries.find((q) =>
    q.sql.includes("INSERT INTO public.personal_ledger_vouchers"),
  )!;
  assert.equal(insert.params[3], "OPENING_RECEIVABLE");
  assert.equal(insert.params[5], 500);
  assert.equal(insert.params[6], "SAR");
  const forbidden = /cashbox|bank_accounts|journal|customers|suppliers|treasury|owner_drawings/i;
  for (const q of queries) assert.doesNotMatch(q.sql, forbidden, q.sql);
});

test("updateParty leaves opening voucher untouched when openingBalance is omitted", async () => {
  const { service, queries } = partyHarness([
    { id: "o-1", relation_type: "OPENING_RECEIVABLE", voucher_date: "2027-01-01", amount: 500, currency_code: "SAR" },
  ]);
  const res = await service.updateParty(
    session,
    updatePersonalPartySchema.parse({ partyId: PARTY, name: "خالد", isActive: true }),
  );
  assert.equal(res.openingUpdated, false);
  assert.equal(queries.filter((q) => q.sql.includes("personal_ledger_vouchers")).length, 0);
});

test("updateParty skips reversal when openingBalance is unchanged", async () => {
  const { service, queries } = partyHarness([
    { id: "o-1", relation_type: "OPENING_RECEIVABLE", voucher_date: "2027-01-01", amount: 500, currency_code: "SAR" },
  ]);
  const res = await service.updateParty(
    session,
    updatePersonalPartySchema.parse({
      partyId: PARTY,
      name: "خالد",
      isActive: true,
      openingBalance: { amount: 500, currencyCode: "SAR", side: "RECEIVABLE", date: "2027-01-01" },
    }),
  );
  assert.equal(res.openingUpdated, false);
  assert.equal(queries.filter((q) => q.sql.includes("UPDATE public.personal_ledger_vouchers")).length, 0);
  assert.equal(queries.filter((q) => q.sql.includes("INSERT INTO public.personal_ledger_vouchers")).length, 0);
});

test("updateParty reverses previous opening and inserts new balanced opening when changed", async () => {
  const { service, queries } = partyHarness([
    { id: "o-1", relation_type: "OPENING_RECEIVABLE", voucher_date: "2027-01-01", amount: 500, currency_code: "SAR" },
  ]);
  const res = await service.updateParty(
    session,
    updatePersonalPartySchema.parse({
      partyId: PARTY,
      name: "خالد",
      isActive: true,
      openingBalance: { amount: 750, currencyCode: "USD", side: "PAYABLE", date: "2027-01-02" },
    }),
  );
  assert.equal(res.openingUpdated, true);
  assert.equal(res.openingVoucherNumber, "PLO-202701-0003");
  assert.ok(queries.some((q) => q.sql.includes("UPDATE public.personal_ledger_vouchers") && q.sql.includes("REVERSED")));
  const insert = queries.find((q) => q.sql.includes("INSERT INTO public.personal_ledger_vouchers"))!;
  assert.equal(insert.params[3], "OPENING_PAYABLE");
  assert.equal(insert.params[5], 750);
  assert.equal(insert.params[6], "USD");
});

test("updateParty reverses existing opening when openingBalance is cleared (null)", async () => {
  const { service, queries } = partyHarness([
    { id: "o-1", relation_type: "OPENING_RECEIVABLE", voucher_date: "2027-01-01", amount: 500, currency_code: "SAR" },
  ]);
  const res = await service.updateParty(
    session,
    updatePersonalPartySchema.parse({
      partyId: PARTY,
      name: "خالد",
      isActive: true,
      openingBalance: null,
    }),
  );
  assert.equal(res.openingUpdated, true);
  assert.equal(res.openingVoucherNumber, null);
  assert.ok(queries.some((q) => q.sql.includes("UPDATE public.personal_ledger_vouchers") && q.sql.includes("REVERSED")));
  assert.equal(queries.filter((q) => q.sql.includes("INSERT INTO public.personal_ledger_vouchers")).length, 0);
});
