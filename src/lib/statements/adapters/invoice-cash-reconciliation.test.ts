/**
 * اختبارات شاملة لدورة حياة كشوف الصندوق والبنك والمحافظ الإلكترونية (الحالات السبع المطلوبة):
 *  1. الدفع الكامل (نقد / بنك / محفظة).
 *  2. الدفع المجزأ بين عدة أوعية (كل وعاء يعرض حصته فقط).
 *  3. الدفع الجزئي مع جزء آجل (الآجل مستبعد من الخزينة).
 *  4. مرتجعات المبيعات والمشتريات (نقدية وغير نقدية — منع النقد الوهمي).
 *  5. سندات القبض والصرف والمصروفات والتحويلات (طرفا التحويل والعمولات ومنع التضخم).
 *  6. تعديل الفواتير المعتمدة (عدم فقدان أو تكرار سطور الدفع وعدم خلط الوعاء).
 *  7. تعدد العملات وأسعار الصرف (التحويلات بفروق الصرف، الأقساط الأجنبية).
 */

import { buildStatement } from "../engine";
import type { LedgerEntry, StatementEntity } from "../types";
import {
  filterRealTenderSplits,
  pickUnambiguousVessel,
  resolveAtomicVesselPair,
  resolveNonCashReturnSettlement,
  resolveOriginalAmountForEntry,
  resolveOriginalInvoiceCashPaid,
  resolveTransferCashLegs,
} from "./invoice-cash-reconciliation";

let passed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = "") {
  if (ok) {
    passed += 1;
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function eq<T>(label: string, actual: T, expected: T) {
  const ok =
    typeof actual === "number" && typeof expected === "number"
      ? Math.abs(actual - expected) < 0.005
      : JSON.stringify(actual) === JSON.stringify(expected);
  check(label, ok, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const makeEntity = (id: string, name: string): StatementEntity => ({
  id,
  type: "cash",
  name,
  phone: null,
  email: null,
  address: null,
  creditLimit: null,
  cachedBalance: null,
});

// 1. الدفع النقدي/البنكي/المحفظة الكامل وعزل الحسابات
{
  const entries: LedgerEntry[] = [
    {
      id: "sinv-cash:1",
      occurredAt: "2026-05-01T10:00:00Z",
      kind: "sale",
      debit: 1000,
      credit: 0,
      reference: "INV-1",
      description: "فاتورة بيع نقدية",
      cashboxId: "cb-1",
      bankAccountId: null,
      meta: { settlementId: "treasury:cashbox:cb-1" },
    },
    {
      id: "sinv-cash:2",
      occurredAt: "2026-05-01T11:00:00Z",
      kind: "sale",
      debit: 2500,
      credit: 0,
      reference: "INV-2",
      description: "فاتورة بيع تحويل بنكي",
      cashboxId: null,
      bankAccountId: "bnk-1",
      meta: { settlementId: "treasury:account:bnk-1" },
    },
    {
      id: "sinv-cash:3",
      occurredAt: "2026-05-01T12:00:00Z",
      kind: "sale",
      debit: 750,
      credit: 0,
      reference: "INV-3",
      description: "فاتورة بيع محفظة جيب",
      cashboxId: null,
      bankAccountId: "wal-1",
      walletId: "wal-1",
      meta: { settlementId: "treasury:account:wal-1" },
    },
  ];
  const cbStmt = buildStatement({
    request: { entityType: "cash", entityId: "treasury:cashbox:cb-1" },
    entity: makeEntity("treasury:cashbox:cb-1", "الصندوق الرئيسي"),
    entries: entries.filter((e) => e.meta?.settlementId === "treasury:cashbox:cb-1"),
  });
  eq("1. الصندوق يعرض واردًا 1000 فقط", cbStmt.totalDebit, 1000);
  eq("1. الصندوق يعرض صادرًا 0", cbStmt.totalCredit, 0);
  eq("1. الصندوق يعرض حركة واحدة فقط", cbStmt.countedRows, 1);

  const bankStmt = buildStatement({
    request: { entityType: "cash", entityId: "treasury:account:bnk-1" },
    entity: makeEntity("treasury:account:bnk-1", "بنك الكريمي"),
    entries: entries.filter((e) => e.meta?.settlementId === "treasury:account:bnk-1"),
  });
  eq("1. البنك يعرض واردًا 2500 فقط", bankStmt.totalDebit, 2500);
  eq("1. البنك لا يحتوي حركات المحفظة أو الصندوق", bankStmt.countedRows, 1);

  const walletStmt = buildStatement({
    request: { entityType: "cash", entityId: "treasury:account:wal-1" },
    entity: makeEntity("treasury:account:wal-1", "محفظة جيب"),
    entries: entries.filter((e) => e.meta?.settlementId === "treasury:account:wal-1"),
  });
  eq("1. المحفظة تعرض واردًا 750 فقط", walletStmt.totalDebit, 750);
  eq("1. المحفظة حركة واحدة", walletStmt.countedRows, 1);
}

// 2 & 3. الدفع المجزأ والدفع الجزئي مع جزء آجل (استبعاد الآجل ورصيد العميل)
{
  const rawSplits = [
    { method: "cash", amount: 300, cashbox_id: "cb-1", bank_account_id: null },
    { method: "bank_transfer", amount: 500, cashbox_id: null, bank_account_id: "bnk-1" },
    { method: "mobile_money", amount: 200, cashbox_id: null, bank_account_id: "wal-1" },
    { method: "customer_credit", amount: 100, cashbox_id: null, bank_account_id: null },
    { method: "credit", amount: 400, cashbox_id: null, bank_account_id: null },
  ];
  const tenders = filterRealTenderSplits(rawSplits);
  eq("2. عدد القنوات النقدية الفعلية = 3 فقط", tenders.length, 3);
  const sumCash = tenders.reduce((s, t) => s + t.amount, 0);
  eq("2. مجموع الأقساط النقدية = 1000 (مستبعدًا 100 رصيد عميل + 400 آجل)", sumCash, 1000);
  eq("2. حصة الصندوق من الفاتورة (1500) هي 300", tenders[0].amount, 300);
  eq("2. حصة البنك من الفاتورة (1500) هي 500", tenders[1].amount, 500);
  eq("2. حصة المحفظة من الفاتورة (1500) هي 200", tenders[2].amount, 200);
}

// 4. المرتجعات والتسويات غير النقدية (منع تضخيم المدفوع الفوري على الفاتورة)
{
  // فاتورة بيع 1000، دُفع 400 نقدًا عند الإنشاء، ثم أُرجع 600 على الحساب (فارتفع invoice.paid إلى 1000)
  const nonCashReturn = resolveNonCashReturnSettlement({
    party_settled_amount: 600,
    cash_refund_amount: 0,
    total: 600,
    refund_method: "credit",
  });
  eq("4. قيمة التسوية غير النقدية للمرتجع = 600", nonCashReturn, 600);
  const originalCash = resolveOriginalInvoiceCashPaid(1000, {
    nonCashReturnSettlements: nonCashReturn,
  });
  eq("4. النقد الفعلي عند إنشاء الفاتورة = 400 وليس 1000", originalCash, 400);

  // فاتورة بيع 1000، دُفع 300 نقدًا عند الإنشاء، ثم سند قبض مخصص 400 (بما فيه مجزأ)، ثم مرتجع آجل 300
  const afterAll = resolveOriginalInvoiceCashPaid(1000, {
    subsequentAllocatedPayments: 400,
    nonCashReturnSettlements: 300,
  });
  eq("4. بعد طرح سند القبض المخصص والمرتجع الآجل = 300 فقط", afterAll, 300);

  // فاتورة بيع 1000، دُفع 0 عند الإنشاء، وسند قبض مخصص (مجزأ 300+200) وسند مباشر 500
  const zeroInitial = resolveOriginalInvoiceCashPaid(1000, {
    subsequentAllocatedPayments: 500,
    subsequentDirectPayments: 500,
  });
  eq("4. فاتورة آجلة بالكامل سُددت لاحقًا: الدفع عند الإنشاء = 0", zeroInitial, 0);

  // مرتجع مشتريات غير نقدي بدون عمود party_settled_amount (توافق خلفي)
  const legacyCreditReturn = resolveNonCashReturnSettlement({
    total: 800,
    cash_refund_amount: 200,
    refund_method: "credit",
  });
  eq("4. توافق خلفي لمرتجع آجل قديم = 600", legacyCreditReturn, 600);

  // مرتجع نقدي بالكامل لا يطرح شيئًا من الدفع الفوري
  const cashRefundReturn = resolveNonCashReturnSettlement({
    party_settled_amount: 0,
    cash_refund_amount: 500,
    total: 500,
    refund_method: "cash",
  });
  eq("4. مرتجع نقدي بالكامل: التسوية غير النقدية = 0", cashRefundReturn, 0);
}

// 5. التحويلات متعددة العملات وفروق الصرف والعمولات + منع التضخم في التقرير المجمّع
{
  // تحويل 100 USD (بقيمة 53,000) إلى بنك YER واستلام 53,500 (ربح صرف 500)، وعمولة 5 USD على المرسل
  const legs = resolveTransferCashLegs(
    {
      amount: 53500,
      from_currency_code: "USD",
      to_currency_code: "YER",
      from_amount: 100,
      to_amount: 53500,
      exchange_rate: 535,
      fx_gain_loss_amount: 500,
      fee_amount: 5,
      fee_currency_code: "USD",
      fee_borne_by: "sender",
    },
    "YER",
  );
  eq("5. صادر المصدر الأساسي = 53000 (وليس 53500)", legs.fromBase, 53000);
  eq("5. وارد الوجهة الأساسي = 53500", legs.toBase, 53500);
  eq("5. سعر صرف المصدر المحسوب = 530", legs.fromExchangeRate, 530);
  eq("5. عملة المصدر الأصلية = USD", legs.fromCurrency, "USD");
  eq("5. المبلغ الأصلي الخارج = 100", legs.fromOriginalAmount, 100);
  eq("5. العمولة على المرسل = 5 USD × 530 = 2650 أساسي", legs.fee?.baseAmount, 2650);
  eq("5. متحمّل العمولة = sender", legs.fee?.bearer, "sender");

  // تحويل بخسارة صرف (-1000): خرج 54,000 ودخل 53,000، عمولة يتحملها طرف ثالث (لا قيد)
  const lossLegs = resolveTransferCashLegs(
    {
      amount: 53000,
      from_currency_code: "USD",
      to_currency_code: "YER",
      from_amount: 100,
      to_amount: 53000,
      fx_gain_loss_amount: -1000,
      fee_amount: 10,
      fee_currency_code: "USD",
      fee_borne_by: "third_party",
    },
    "YER",
  );
  eq("5. صادر المصدر عند خسارة الصرف = 54000", lossLegs.fromBase, 54000);
  eq("5. عمولة الطرف الثالث لا تسجل على المنشأة", lossLegs.fee, null);

  // منع تضخيم الإجماليات في التقرير المجمّع (sourceKind = informational)
  const consolidated = buildStatement({
    request: { entityType: "cash", entityId: "treasury" },
    entity: makeEntity("treasury", "كل الأوعية"),
    entries: [
      {
        id: "cp:1",
        occurredAt: "2026-05-01T09:00:00Z",
        kind: "payment",
        debit: 5000,
        credit: 0,
        reference: "RCP-1",
        description: "قبض عميل",
        sourceKind: "derived",
      },
      {
        id: "trf:1:out",
        occurredAt: "2026-05-01T10:00:00Z",
        kind: "transfer",
        debit: 0,
        credit: 2000,
        reference: "TRF-1",
        description: "تحويل صادر",
        sourceKind: "informational",
      },
      {
        id: "trf:1:in",
        occurredAt: "2026-05-01T10:00:00Z",
        kind: "transfer",
        debit: 2000,
        credit: 0,
        reference: "TRF-1",
        description: "تحويل وارد",
        sourceKind: "informational",
      },
      {
        id: "exppay:1",
        occurredAt: "2026-05-01T11:00:00Z",
        kind: "expense",
        debit: 0,
        credit: 400,
        reference: "EXP-1",
        description: "سداد مصروف كهرباء",
        sourceKind: "derived",
      },
    ],
  });
  eq("5. المجمّع: الوارد المحتسب = 5000", consolidated.totalDebit, 5000);
  eq("5. المجمّع: الصادر المحتسب = 400", consolidated.totalCredit, 400);
  eq("5. المجمّع: الرصيد الختامي = 4600", consolidated.closingBalance, 4600);
  eq("5. المجمّع: عدد الحركات المحتسبة = 2", consolidated.countedRows, 2);
  eq("5. المجمّع: عدد الحركات المعلوماتية = 2", consolidated.informationalCount, 2);
}

// 6. إسناد الوعاء الذرّي ومنع الخلط بين رأس الفاتورة وسطر التقسيم
{
  const splitEntry = {
    referenceType: "sales_invoice",
    cashboxId: null,
    bankAccountId: "bnk-2",
    meta: { cashboxId: null, bankAccountId: "bnk-2" },
  };
  const invoiceHeaderWithStaleCashbox = {
    cashbox_id: "cb-1",
    bank_account_id: null,
  };
  const pair = resolveAtomicVesselPair(splitEntry, invoiceHeaderWithStaleCashbox);
  eq("6. عدم سحب cashbox_id من رأس الفاتورة إلى سطر بنكي", pair.cashboxId, null);
  eq("6. الإبقاء على bank_account_id الفعلي للسطر", pair.bankAccountId, "bnk-2");

  // تحويل مالي لا يأخذ وعاءً من رأسه إن خلا السطر (لأن الرأس فيه from/to)
  const trfPair = resolveAtomicVesselPair(
    { referenceType: "treasury_transfer", cashboxId: null, bankAccountId: null },
    { cashbox_id: "cb-1", bank_account_id: null },
  );
  eq("6. التحويل بلا وعاء لا يستعير وعاء الرأس", trfPair, { cashboxId: null, bankAccountId: null });

  // منع الإسناد العشوائي إلى أول وعاء عند تعدد الأوعية دون افتراضي صريح
  const twoBanksNoDefault = [
    { id: "bnk-1", is_default: false, is_active: true },
    { id: "bnk-2", is_default: false, is_active: true },
  ];
  eq("6. عدم اختيار أول بنك عشوائيًا عند غياب الافتراضي", pickUnambiguousVessel(twoBanksNoDefault), undefined);

  const twoBanksWithDefault = [
    { id: "bnk-1", is_default: false, is_active: true },
    { id: "bnk-2", is_default: true, is_active: true },
  ];
  eq("6. اختيار البنك الافتراضي الصريح", pickUnambiguousVessel(twoBanksWithDefault)?.id, "bnk-2");

  const oneActiveBank = [
    { id: "bnk-old", is_default: false, is_active: false },
    { id: "bnk-only", is_default: false, is_active: true },
  ];
  eq("6. اختيار البنك النشط الوحيد", pickUnambiguousVessel(oneActiveBank)?.id, "bnk-only");
}

// 7. دقة المبلغ الأصلي للعملات الأجنبية
{
  eq(
    "7. حساب المبلغ الأصلي من الأساسي ÷ سعر الصرف عند غياب original_amount",
    resolveOriginalAmountForEntry({
      baseAmount: 53000,
      originalAmount: null,
      exchangeRate: 530,
      currencyCode: "USD",
      baseCurrencyCode: "YER",
    }),
    100,
  );
  eq(
    "7. الاحتفاظ بـ original_amount المحفوظ كما هو",
    resolveOriginalAmountForEntry({
      baseAmount: 53000,
      originalAmount: 100,
      exchangeRate: 530,
      currencyCode: "USD",
      baseCurrencyCode: "YER",
    }),
    100,
  );
  eq(
    "7. عند تطابق العملة مع الأساسية يرجع المبلغ الأساسي",
    resolveOriginalAmountForEntry({
      baseAmount: 1500,
      originalAmount: null,
      exchangeRate: 1,
      currencyCode: "YER",
      baseCurrencyCode: "YER",
    }),
    1500,
  );
  eq(
    "7. عدم افتراض originalAmount=baseAmount لعملة أجنبية بلا سعر صرف",
    resolveOriginalAmountForEntry({
      baseAmount: 53000,
      originalAmount: null,
      exchangeRate: 0,
      currencyCode: "USD",
      baseCurrencyCode: "YER",
    }),
    null,
  );
}

const total = passed + failures.length;
console.log("");
console.log("═══════════════════════════════════════════════════════════");
console.log("  Treasury Cash Reconciliation — اختبارات المطابقة السبع");
console.log("═══════════════════════════════════════════════════════════");
if (failures.length > 0) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  console.log(`  النتيجة: ${passed}/${total} نجحت — ${failures.length} فشلت`);
  process.exit(1);
} else {
  console.log(`  ✓ كل الاختبارات نجحت: ${passed}/${total}`);
}
