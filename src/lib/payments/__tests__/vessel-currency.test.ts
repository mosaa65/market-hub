import assert from "node:assert/strict";
import {
  findVesselForCurrency,
  isVesselCurrencyMismatch,
  normalizeCurrencyCode,
  vesselCurrencyMismatchMessage,
  vesselCurrencyOf,
} from "../vessel-currency";

const yerBank = {
  id: "b1",
  name_ar: "1111",
  currency_code: "YER",
  currency: "YER",
  is_default: true,
};
const sarBank = { id: "b2", name_ar: "الراجحي", currency_code: "sar ", currency: "SAR" };
const legacyBank = { id: "b3", name_ar: "قديم", currency_code: null, currency: "USD" };
const openBox = { id: "c1", name_ar: "صندوق", currency_code: null };

// جميع الأوعية (صناديق، بنوك، ومحافظ مثل جيب) متعددة العملات فلا يوجد منع بسبب اختلاف العملة
assert.equal(isVesselCurrencyMismatch("SAR", yerBank), false);
assert.equal(isVesselCurrencyMismatch("YER", yerBank), false);
assert.equal(isVesselCurrencyMismatch("sar", sarBank), false, "مقارنة غير حساسة للحالة والمسافات");
// وعاء بلا عملة أو دفعة بلا عملة ⇒ الخادم يتسامح
assert.equal(isVesselCurrencyMismatch("SAR", openBox), false);
assert.equal(isVesselCurrencyMismatch(null, yerBank), false);
assert.equal(isVesselCurrencyMismatch("SAR", null), false);

assert.equal(vesselCurrencyOf(sarBank), "SAR");
assert.equal(vesselCurrencyOf(legacyBank), "USD", "يرجع للحقل القديم currency");
assert.equal(vesselCurrencyOf(openBox), null);
assert.equal(normalizeCurrencyCode("  "), null);

// اختيار وعاء بنفس العملة
assert.equal(findVesselForCurrency([yerBank, sarBank], "SAR")?.id, "b2");
assert.equal(findVesselForCurrency([sarBank, yerBank], "YER")?.id, "b1");
assert.equal(
  findVesselForCurrency([yerBank, openBox], "SAR"),
  undefined,
  "لا يخمّن وعاءً بلا عملة",
);
assert.equal(
  findVesselForCurrency(
    [
      { ...sarBank, id: "x" },
      { ...sarBank, id: "y", is_default: true },
    ],
    "SAR",
  )?.id,
  "y",
  "يفضّل الافتراضي",
);

assert.match(vesselCurrencyMismatchMessage("ar", yerBank, "SAR"), /YER.*SAR/);

console.log("vessel-currency: all assertions passed");
