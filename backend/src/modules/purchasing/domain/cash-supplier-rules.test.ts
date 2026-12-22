import assert from "node:assert/strict";
import test from "node:test";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import {
  assertCashSupplierPurchaseFullyPaid,
  assertCashSupplierReturnRefunded,
  assertNoCreditCostOnCashSupplier,
  purchaseReturnSoldQuantityMessage,
} from "./cash-supplier-rules";

test("المورد النقدي: يقبل الشراء المسدد بالكامل", () => {
  assert.doesNotThrow(() => assertCashSupplierPurchaseFullyPaid({ total: 100, paid: 100 }));
});

test("المورد النقدي: يرفض الشراء الآجل الكامل أو الجزئي", () => {
  assert.throws(
    () => assertCashSupplierPurchaseFullyPaid({ total: 100, paid: 0 }),
    BusinessRuleError,
  );
  assert.throws(
    () => assertCashSupplierPurchaseFullyPaid({ total: 100, paid: 60 }),
    BusinessRuleError,
  );
});

test("المورد النقدي: يرفض جزءًا آجلًا صريحًا في الدفع المجزأ", () => {
  assert.throws(
    () => assertCashSupplierPurchaseFullyPaid({ total: 100, paid: 100, deferredAllocated: 20 }),
    BusinessRuleError,
  );
});

test("المورد النقدي: يرفض تكلفة إضافية آجلة عليه فقط", () => {
  const cash = new Set(["cash-id"]);
  assert.throws(
    () =>
      assertNoCreditCostOnCashSupplier([{ paymentMethod: "credit", supplierId: "cash-id" }], cash),
    BusinessRuleError,
  );
  assert.doesNotThrow(() =>
    assertNoCreditCostOnCashSupplier(
      [
        { paymentMethod: "cash", supplierId: "cash-id" },
        { paymentMethod: "credit", supplierId: "other" },
      ],
      cash,
    ),
  );
});

test("المورد النقدي: المرتجع يُسترد نقدًا ولا يُسجّل على الحساب", () => {
  assert.doesNotThrow(() =>
    assertCashSupplierReturnRefunded({ toSupplierCredit: false, partySettled: 0 }),
  );
  assert.throws(
    () => assertCashSupplierReturnRefunded({ toSupplierCredit: true, partySettled: 50 }),
    BusinessRuleError,
  );
  assert.throws(
    () => assertCashSupplierReturnRefunded({ toSupplierCredit: false, partySettled: 10 }),
    BusinessRuleError,
  );
});

test("مرتجع المشتريات: رسالة المباع تعرض الكميات بوحدة الفاتورة", () => {
  const message = purchaseReturnSoldQuantityMessage({ soldQty: 48, returnableQty: 72, factor: 12 });
  assert.match(message, /تم بيع 4 /);
  assert.match(message, /\(6\)/);
});
