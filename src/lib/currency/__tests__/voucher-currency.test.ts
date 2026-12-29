import assert from "node:assert/strict";
import test from "node:test";
import {
  computeVoucherSettlementInBase,
  convertBaseToVoucherCurrency,
  convertVoucherAmountToBase,
  isAmountExceedingBaseLimit,
  resolveVoucherCurrencyContext,
} from "../voucher-currency";

test("نفس العملة الأساسية: التحويل متطابق تماماً 1:1", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "YER",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });
  assert.equal(ctx.isForeign, false);
  assert.equal(ctx.rate, 1);
  assert.equal(convertBaseToVoucherCurrency(105_000, ctx), 105_000);
  assert.equal(convertVoucherAmountToBase(10_000, ctx), 10_000);
});

test("عملة أجنبية فارغة أو غير جاهزة: لا تُحوّل بسعر وهمي 1", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: null,
    rateReady: false,
  });
  assert.equal(ctx.isForeign, true);
  assert.equal(ctx.rateReady, false);
  assert.equal(convertBaseToVoucherCurrency(105_000, ctx), null);
  assert.equal(convertVoucherAmountToBase(100, ctx), null);
  assert.equal(isAmountExceedingBaseLimit(5000, 1000, ctx), false);
});

test("مثال المستخدم: مستحق 105,000 ر.ي بسعر 1 ر.س = 140 ر.ي", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });

  // المستحق المحوّل إلى السعودي = 750 ر.س
  const dueSar = convertBaseToVoucherCurrency(105_000, ctx);
  assert.equal(dueSar, 750);

  // إدخال 100 ر.س => يعادل 14,000 ر.ي
  const paidYer = computeVoucherSettlementInBase({
    enteredAmount: 100,
    ctx,
    referenceBaseAmount: 105_000,
  });
  assert.equal(paidYer, 14_000);

  // المتبقي باليمني وبالسعودي
  const remYer = 105_000 - (paidYer ?? 0);
  assert.equal(remYer, 91_000);
  assert.equal(convertBaseToVoucherCurrency(remYer, ctx), 650);
});

test("مثال الدولار: مستحق 105,000 ر.ي بسعر 1 USD = 525 ر.ي ودفع 50 USD", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "USD",
    baseCurrency: "YER",
    exchangeRate: 525,
    rateReady: true,
  });

  assert.equal(convertBaseToVoucherCurrency(105_000, ctx), 200);
  const paidYer = computeVoucherSettlementInBase({
    enteredAmount: 50,
    ctx,
    referenceBaseAmount: 105_000,
  });
  assert.equal(paidYer, 26_250);
  const remYer = 105_000 - (paidYer ?? 0);
  assert.equal(remYer, 78_750);
  assert.equal(convertBaseToVoucherCurrency(remYer, ctx), 150);
});

test("دفع كامل محوّل بتقريب قرشين يُقفل بالكامل دون متبقٍ وهمي", () => {
  // 100,000 / 140 = 714.29 SAR => 714.29 * 140 = 100,000.60 YER (within tolerance 0.70)
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });
  const fullSar = convertBaseToVoucherCurrency(100_000, ctx);
  assert.equal(fullSar, 714.29);

  const settledYer = computeVoucherSettlementInBase({
    enteredAmount: fullSar!,
    ctx,
    referenceBaseAmount: 100_000,
  });
  assert.equal(settledYer, 100_000);
  assert.equal(isAmountExceedingBaseLimit(fullSar!, 100_000, ctx), false);
});

test("التحقق من تجاوز سقف الفاتورة أو الرصيد الدائن بالعملة الأجنبية", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });
  // سقف 105,000 ر.ي = 750 ر.س
  assert.equal(isAmountExceedingBaseLimit(750, 105_000, ctx), false);
  assert.equal(isAmountExceedingBaseLimit(751, 105_000, ctx), true);
  // 800 SAR = 112,000 YER > 105,000 YER
  assert.equal(isAmountExceedingBaseLimit(800, 105_000, ctx), true);
});

test("الدفع بالزيادة على الرصيد العام لا يُقصّ ولا يُطابَق قسراً", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });
  const paidYer = computeVoucherSettlementInBase({
    enteredAmount: 1000,
    ctx,
    referenceBaseAmount: 105_000,
  });
  assert.equal(paidYer, 140_000);
  const remYer = 105_000 - (paidYer ?? 0);
  assert.equal(remYer, -35_000);
  assert.equal(convertBaseToVoucherCurrency(remYer, ctx), -250);
});

test("السندات بالسالب (رصيد دائن للعميل أو دفعة مقدمة للمورد) تُحوّل بشكل صحيح", () => {
  const ctx = resolveVoucherCurrencyContext({
    selectedCurrencyCode: "SAR",
    baseCurrency: "YER",
    exchangeRate: 140,
    rateReady: true,
  });
  assert.equal(convertBaseToVoucherCurrency(-28_000, ctx), -200);
});
