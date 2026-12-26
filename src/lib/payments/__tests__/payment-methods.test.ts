import assert from "node:assert/strict";
import type { BankAccountKind, ChequeStatus, PaymentSettlementSelection } from "../treasury-types";
import {
  LEGACY_PAYMENT_VALUES,
  PAYMENT_METHOD_CATALOG,
  CORE_PAYMENT_METHOD_IDS,
  comparePaymentMethodOrder,
  PAYMENT_METHOD_ICON_ASSETS,
  RETIRED_PAYMENT_METHOD_LABELS,
  SHIPPED_PAYMENT_METHOD_ORDER,
  TENANT_SELECTABLE_LEGACY_VALUES,
  getPaymentMethodDefinition,
  getShippedPaymentMethod,
  isLegacyPaymentValue,
  isSelectableTender,
  isSplitPaymentValue,
  paymentMethodIcon,
  paymentMethodIconAsset,
  paymentMethodLabel,
  requiresPaymentReference,
  toCatalogId,
  toLegacyPaymentValue,
  toStorablePaymentValue,
} from "../payment-methods";
import { isSplitTender } from "../split-tenders";

const methodIds = PAYMENT_METHOD_CATALOG.map((method) => method.id);
assert.equal(new Set(methodIds).size, methodIds.length, "catalogue method ids must be unique");

// كل قيمة يستطيع مستند جديد أن يحملها لها صف يقابلها. `card` و`cheque` ليستا
// هنا: التعداد يعرفهما للقراءة التاريخية، لكن لا شيء يستطيع أن يكتبهما الآن.
const legacyValues = new Set(PAYMENT_METHOD_CATALOG.map((method) => method.legacyValue));
for (const legacy of ["cash", "bank_transfer", "credit", "mobile_money", "split"]) {
  assert.ok(legacyValues.has(legacy as (typeof PAYMENT_METHOD_CATALOG)[number]["legacyValue"]));
}

for (const method of PAYMENT_METHOD_CATALOG) {
  assert.ok(method.nameAr.trim(), `${method.id} must have an Arabic name`);
  assert.ok(method.legacyValue, `${method.id} must map to a stored legacy value`);
  assert.equal(toLegacyPaymentValue(method.id), method.legacyValue);
  assert.ok(paymentMethodIcon(method.iconKey, method.ledgerKind));
  assert.ok(method.allowedContexts.length > 0, `${method.id} must have an explicit context`);
}

for (const id of TENANT_SELECTABLE_LEGACY_VALUES) {
  assert.ok(legacyValues.has(id), `${id} must map to a known stored value`);
}

assert.equal(toCatalogId("bank_transfer"), "bank_transfer");
assert.equal(toCatalogId("mobile_money"), "mobile_money");
assert.equal(toCatalogId("cheque"), undefined);
assert.ok(paymentMethodIcon("unknown", "WALLET"));
assert.equal(paymentMethodLabel("bank_transfer", "ar"), "تحويل بنكي");
assert.equal(paymentMethodLabel("split", "en"), "Split payment");
assert.ok(!TENANT_SELECTABLE_LEGACY_VALUES.includes("split"));
assert.equal(isSplitTender("cash"), true);
assert.equal(isSplitTender("bank_transfer"), true);
assert.equal(isSplitTender("mobile_money"), true);
assert.equal(isSplitTender("card"), false);
assert.equal(isSplitTender("cheque"), false);
assert.ok(!TENANT_SELECTABLE_LEGACY_VALUES.includes("credit"));

// The two collecting methods must reach the return screens, otherwise a bank or
// wallet refund can only be recorded as cash from the till.
for (const id of ["bank_transfer", "mobile_money"]) {
  const contexts = getPaymentMethodDefinition(id)?.allowedContexts ?? [];
  assert.ok(contexts.includes("sales_returns"), `${id} must be offered on sales returns`);
  assert.ok(contexts.includes("purchase_returns"), `${id} must be offered on purchase returns`);
}
// آجل is not a refund channel: `create_sales_return` refuses it.
assert.ok(
  !(getPaymentMethodDefinition("credit")?.allowedContexts ?? []).includes("customer_collection"),
);

assert.deepEqual(Object.keys(PAYMENT_METHOD_ICON_ASSETS).sort(), [
  "floosak",
  "jaib",
  "mobile_money",
  "one_cash",
]);
assert.equal(paymentMethodIconAsset("floosak")?.src, "/yemeni_wallet_icons_svg/floosak.svg");
assert.equal(paymentMethodIconAsset("one_cash")?.src, "/yemeni_wallet_icons_svg/one-cash.svg");
assert.equal(paymentMethodIconAsset("jaib")?.src, "/yemeni_wallet_icons_svg/jaib-round.svg");
assert.equal(paymentMethodIconAsset("jaib")?.round, true);
// «محفظة إلكترونية» العامة ترتدي شعار جيب لأنها المحفظة الافتراضية (1131).
assert.equal(
  paymentMethodIconAsset("mobile_money")?.src,
  "/yemeni_wallet_icons_svg/jaib-round.svg",
);
assert.equal(paymentMethodIconAsset("toString"), undefined);
assert.equal(paymentMethodIconAsset("unknown"), undefined);
assert.equal(paymentMethodIconAsset("purple-wallet"), undefined);

/* ==========================================================================
   Regression coverage for the defects this change fixed.
   Each block names the bug it locks down.
   ========================================================================== */

// ── 1. A catalogue id NEVER silently becomes cash ──────────────────────────
//
// `toLegacyPaymentValue` returned 'cash' for an id it did not know, so a bank
// or a wallet the catalogue had not loaded was recorded as a till payment with
// no error anywhere. An unknown id must now survive unchanged so the database
// guard (`resolve_writable_payment_method`) can reject it.
assert.equal(toLegacyPaymentValue("not_a_real_method"), "not_a_real_method");
assert.notEqual(toLegacyPaymentValue("not_a_real_method"), "cash");
assert.equal(toLegacyPaymentValue(""), "");

// The honest converter returns null instead of guessing.
assert.equal(toStorablePaymentValue("kuraimi_bank"), null);
assert.equal(toStorablePaymentValue("jawali"), null);
assert.equal(toStorablePaymentValue("cheque"), null);
assert.equal(toStorablePaymentValue("card"), null);
assert.equal(toStorablePaymentValue("cash"), "cash");
assert.equal(toStorablePaymentValue("not_a_real_method"), null);
assert.equal(toStorablePaymentValue(null), null);
assert.equal(toStorablePaymentValue(undefined), null);
// A raw ENUM value is already storable and passes through.
assert.equal(toStorablePaymentValue("credit"), "credit");

// ── 2. Every catalogue method converts to a value the ENUM actually holds ──
//
// The ENUM is `cash | card | bank_transfer | credit | mobile_money | split |
// cheque`. A catalogue row whose stored value fell outside it would raise at
// write time; this asserts that cannot happen for the shipped catalogue.
for (const method of PAYMENT_METHOD_CATALOG) {
  assert.ok(
    isLegacyPaymentValue(method.legacyValue),
    `${method.id} stores '${method.legacyValue}', which the ENUM cannot hold`,
  );
  assert.ok(
    isLegacyPaymentValue(toLegacyPaymentValue(method.id)),
    `${method.id} converts to a value the ENUM cannot hold`,
  );
}
for (const value of LEGACY_PAYMENT_VALUES) {
  assert.ok(isLegacyPaymentValue(value), `${value} must be a storable ENUM value`);
}
assert.ok(!isLegacyPaymentValue("transfer"), "'transfer' is not a real ENUM value");
assert.ok(!isLegacyPaymentValue("bank"), "'bank' is not a real ENUM value");
assert.ok(!isLegacyPaymentValue("online"), "'online' is not a real ENUM value");

// ── 3. المتقاعد لا يعود ────────────────────────────────────────────────────
//
// ثماني طرق حُذفت من الكتالوج نهائيًا (الترحيل 9910). القيم المخزّنة تبقى في
// التعداد للقراءة التاريخية، لكن معرّفاتها لم تعد وسائل: لا تُختار، ولا تشير
// إليها أي طريقة، ويُطبع اسمها العربي من سجل الأسماء التاريخية.
const RETIRED_IDS = [
  "kuraimi_bank",
  "yemen_kuwait_bank",
  "jawali",
  "jaib",
  "floosak",
  "one_cash",
  "card",
  "cheque",
] as const;

for (const id of RETIRED_IDS) {
  assert.equal(
    getPaymentMethodDefinition(id),
    undefined,
    `${id} must be gone from the catalogue — it was deleted in migration 9910`,
  );
  assert.ok(
    Object.prototype.hasOwnProperty.call(RETIRED_PAYMENT_METHOD_LABELS, id),
    `${id} must keep an Arabic label for historic documents`,
  );
  assert.equal(
    requiresPaymentReference(id),
    true,
    `${id} is retired but a historic document that stored it still needs a reference`,
  );
}

// وكل صف باقٍ ينتمي إلى الخيارات الأربعة أو إلى حالة `split`.
for (const method of PAYMENT_METHOD_CATALOG) {
  assert.ok(
    [...CORE_PAYMENT_METHOD_IDS, "split"].includes(method.id as never),
    `${method.id} survived the cleanup and must be an approved method`,
  );
}
assert.deepEqual(
  PAYMENT_METHOD_CATALOG.map((method) => method.id).sort(),
  ["bank_transfer", "cash", "credit", "mobile_money", "split"],
  "the catalogue is exactly the four approved methods plus the split state",
);

// والأسماء التاريخية ما تزال تُطبع بالعربية لا بالمعرّف اللاتيني.
assert.equal(paymentMethodLabel("cheque", "ar"), "شيك");
assert.equal(paymentMethodLabel("card", "ar"), "بطاقة / شبكة");
assert.equal(paymentMethodLabel("kuraimi_bank", "ar"), "بنك الكريمي");
assert.equal(paymentMethodLabel("mobile_money", "ar"), "محفظة إلكترونية");

// The generic wallet is the only row carrying the stored `mobile_money` value.
assert.equal(toCatalogId("mobile_money"), "mobile_money");

// ── 4. `split` is never offered as a single tender ────────────────────────
//
// It is what an invoice RECORDS when paid by several methods, not a method an
// operator picks; offering it would let a single-tender invoice claim a split.
const splitDef = getPaymentMethodDefinition("split");
assert.ok(splitDef, "split must stay in the catalogue so historic invoices render");
assert.equal(isSelectableTender(splitDef), false);
assert.deepEqual(
  PAYMENT_METHOD_CATALOG.filter((method) => method.isActive && isSelectableTender(method))
    .map((method) => method.id)
    .sort(),
  [...CORE_PAYMENT_METHOD_IDS].sort(),
  "only cash, credit, bank transfer and mobile wallet may be selected for new transactions",
);
for (const method of PAYMENT_METHOD_CATALOG) {
  assert.equal(
    isSelectableTender(method),
    CORE_PAYMENT_METHOD_IDS.includes(method.id as (typeof CORE_PAYMENT_METHOD_IDS)[number]),
    `${method.id} must match the four-method policy`,
  );
}
assert.ok(!TENANT_SELECTABLE_LEGACY_VALUES.includes("split"));

// ── 5. Split detection covers the English marker too ──────────────────────
//
// The chip used to test only `[دفع مجزأ:` and so rendered the raw note marker
// on an invoice written in English mode.
assert.equal(isSplitPaymentValue("split"), true);
assert.equal(isSplitPaymentValue("cash", "[دفع مجزأ: نقدًا: 100]"), true);
assert.equal(isSplitPaymentValue("cash", "[Split: Cash: 100 | Card: 50]"), true);
assert.equal(isSplitPaymentValue("cash", "عميل دفع نقدًا"), false);
assert.equal(isSplitPaymentValue("cash", null), false);
assert.equal(isSplitPaymentValue(null, null), false);

// ── 6. Reference requirement comes from the catalogue, not a literal list ──
//
// The POS used to test two hard-coded ids, so بنك الكريمي silently dropped the
// transfer number the cashier typed.
assert.equal(requiresPaymentReference("bank_transfer"), true);
assert.equal(requiresPaymentReference("mobile_money"), true);
assert.equal(requiresPaymentReference("cash"), false);
assert.equal(requiresPaymentReference("credit"), false);
assert.equal(requiresPaymentReference(null), false);
assert.equal(requiresPaymentReference(undefined), false);

// ── 7. Historic records still read correctly ──────────────────────────────
//
// A stored ENUM value from an old document must keep its generic name; it must
// NOT be relabelled with a named institution that merely shares the value.
assert.equal(paymentMethodLabel("bank_transfer", "ar"), "تحويل بنكي");
assert.equal(paymentMethodLabel("bank_transfer", "en"), "Bank transfer");
assert.equal(paymentMethodLabel("mobile_money", "ar"), "محفظة إلكترونية");
assert.equal(paymentMethodLabel("cash", "ar"), "نقدًا");
assert.equal(paymentMethodLabel("cheque", "ar"), "شيك");
assert.equal(paymentMethodLabel("split", "ar"), "دفع بأكثر من طريقة");
assert.notEqual(paymentMethodLabel("bank_transfer", "ar"), "بنك الكريمي");
assert.notEqual(paymentMethodLabel("mobile_money", "ar"), "جوالي");

// A catalogue id is labelled from the catalogue, including a named institution.
assert.equal(paymentMethodLabel("kuraimi_bank", "ar"), "بنك الكريمي");
assert.equal(paymentMethodLabel("jawali", "en"), "Jawali");

// An unknown value is returned verbatim: a method we do not know about is
// information, not an error to be swallowed.
assert.equal(paymentMethodLabel("some_future_method", "ar"), "some_future_method");
assert.equal(paymentMethodLabel(null, "ar"), "—");
assert.equal(paymentMethodLabel(undefined, "ar"), "—");

// The business's own naming wins for the method it renamed, and only for it.
const overrides = { kuraimi_bank: { nameAr: "حوالات صنعاء", iconKey: "bank-transfer" } };
assert.equal(paymentMethodLabel("kuraimi_bank", "ar", overrides), "حوالات صنعاء");
assert.equal(paymentMethodLabel("bank_transfer", "ar", overrides), "تحويل بنكي");

// ── 8. The shipped order list is not a whitelist ──────────────────────────
//
// It orders the settings screen. Every id in it must exist in the catalogue —
// a stale id would render a row with no definition — and the catalogue must not
// contain a method the order list has forgotten.
const shippedIds = new Set(PAYMENT_METHOD_CATALOG.map((m) => m.id));
for (const id of SHIPPED_PAYMENT_METHOD_ORDER) {
  assert.ok(shippedIds.has(id), `order list names '${id}', which is not in the catalogue`);
}
assert.equal(new Set(SHIPPED_PAYMENT_METHOD_ORDER).size, SHIPPED_PAYMENT_METHOD_ORDER.length);

// Only the approved operator choices and the non-selectable split state are
// in the order list. Other catalogue identities remain for historical labels.
assert.deepEqual(SHIPPED_PAYMENT_METHOD_ORDER, [
  "cash",
  "credit",
  "bank_transfer",
  "mobile_money",
  "split",
]);

const tenantReorderedMethods = [
  { id: "bank_transfer", effectiveSortOrder: 1 },
  { id: "credit", effectiveSortOrder: 90 },
  { id: "cash", effectiveSortOrder: 100 },
  { id: "mobile_money", effectiveSortOrder: 2 },
].sort(comparePaymentMethodOrder);
assert.deepEqual(
  tenantReorderedMethods.map((method) => method.id),
  ["cash", "credit", "bank_transfer", "mobile_money"],
  "cash and credit stay first even when tenant sorting puts them later",
);

// ── 9. Named institutions keep their own identity for display ────────────
//
// Two different banks share `bank_transfer`; a screen that only has the stored
// value must show the GENERIC name, and one that has the catalogue id must show
// the institution's. That is the whole reason `methodId` exists on the chip.
assert.notEqual(
  paymentMethodLabel("bank_transfer", "ar"),
  paymentMethodLabel("kuraimi_bank", "ar"),
  "a generic bank value must not be shown as a named bank",
);
// المتقاعد لا يُرجع تعريفًا من الكتالوج، لكن اسمه العربي باقٍ للعرض التاريخي.
assert.equal(getShippedPaymentMethod("kuraimi_bank"), undefined);
assert.equal(paymentMethodLabel("kuraimi_bank", "ar"), "بنك الكريمي");
assert.equal(getShippedPaymentMethod("nonexistent_method"), undefined);

// ── 10. Treasury Hierarchy & Cheque Types Integrity ──────────────────────
const validKinds: BankAccountKind[] = ["BANK", "WALLET", "POS_TERMINAL"];
assert.equal(validKinds.length, 3);
const validStatuses: ChequeStatus[] = ["UNDER_COLLECTION", "CLEARED", "BOUNCED", "RETURNED"];
assert.equal(validStatuses.length, 4);

const sampleSettlement: PaymentSettlementSelection = {
  method: "cash",
  paymentMethodId: "cash",
  cashboxId: "cb-123",
  cashboxName: "الصندوق الرئيسي",
};
assert.equal(sampleSettlement.method, "cash");
assert.equal(sampleSettlement.cashboxName, "الصندوق الرئيسي");

console.log("payment-methods: all checks passed");
