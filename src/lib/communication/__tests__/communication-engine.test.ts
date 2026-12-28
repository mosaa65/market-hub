import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeWhatsAppPhone, buildWhatsAppLink, buildSmsLink, toAsciiDigits } from "../phone";
import { DEFAULT_COMMUNICATION_SETTINGS, normalizeCommunicationSettings } from "../settings";
import { getAvailableCustomerActions } from "../action-resolver";
import { renderMessage } from "../template-engine";
import { buildUnifiedContext } from "../context-builder";
import {
  safeFormatDate,
  translateStatusToArabic,
  translatePaymentMethodForLanguage,
  translatePaymentMethodToArabic,
  describePaymentStatus,
} from "../message-formatter";

/** يزيل رمز العملة وعلامات عزل الاتجاه التي يضيفها `money()` لمقارنة المبالغ كنص. */
const plainAmounts = (text: string) =>
  text.replace(/[\u2066-\u2069]/g, "").replace(/ر\.ي\s*|YER\s*/g, "");

describe("Communication Engine — Phone Normalization", () => {
  it("converts Eastern Arabic and Persian digits to ASCII", () => {
    assert.equal(toAsciiDigits("٠١٢٣٤٥٦٧٨٩"), "0123456789");
    assert.equal(toAsciiDigits("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
  });

  it("normalizes Yemeni local number with leading 0", () => {
    assert.equal(normalizeWhatsAppPhone("0771234567"), "967771234567");
    assert.equal(normalizeWhatsAppPhone("0731234567"), "967731234567");
    assert.equal(normalizeWhatsAppPhone("0711234567"), "967711234567");
  });

  it("normalizes Yemeni local number without 0", () => {
    assert.equal(normalizeWhatsAppPhone("771234567"), "967771234567");
    assert.equal(normalizeWhatsAppPhone("731234567"), "967731234567");
  });

  it("normalizes international Yemeni numbers with + and 00", () => {
    assert.equal(normalizeWhatsAppPhone("+967771234567"), "967771234567");
    assert.equal(normalizeWhatsAppPhone("00967771234567"), "967771234567");
    assert.equal(normalizeWhatsAppPhone("967771234567"), "967771234567");
  });

  it("handles other international numbers correctly", () => {
    assert.equal(normalizeWhatsAppPhone("+966501234567"), "966501234567");
    assert.equal(normalizeWhatsAppPhone("00966501234567"), "966501234567");
    assert.equal(normalizeWhatsAppPhone("+201012345678"), "201012345678");
  });

  it("strips spaces, dashes and brackets", () => {
    assert.equal(normalizeWhatsAppPhone("+967 77-123 4567"), "967771234567");
    assert.equal(normalizeWhatsAppPhone("(077) 123-4567"), "967771234567");
  });

  it("returns null for invalid or empty inputs", () => {
    assert.equal(normalizeWhatsAppPhone(null), null);
    assert.equal(normalizeWhatsAppPhone(""), null);
    assert.equal(normalizeWhatsAppPhone("abc"), null);
    assert.equal(normalizeWhatsAppPhone("12345"), null);
  });

  it("never creates wa.me link without recipient", () => {
    assert.equal(buildWhatsAppLink(null, "Test message"), null);
    assert.equal(buildWhatsAppLink("", "Test message"), null);
    assert.equal(buildWhatsAppLink("invalid", "Test message"), null);

    const validLink = buildWhatsAppLink("771234567", "مرحبا");
    assert.ok(validLink?.startsWith("https://wa.me/967771234567?text="));
    assert.ok(validLink?.includes(encodeURIComponent("مرحبا")));
  });
});

describe("Communication Engine — Available Customer Actions Resolver", () => {
  it("enables payment request and debt reminder ONLY when customer has debt", () => {
    const actionsWithDebt = getAvailableCustomerActions({
      customer: {
        id: "c1",
        name: "محمد",
        phone: "771234567",
        balance: 15000,
        hasLedgerActivity: true,
      },
    });

    const paymentRequest = actionsWithDebt.find((a) => a.key === "payment_request");
    const debtReminder = actionsWithDebt.find((a) => a.key === "debt_reminder");

    assert.ok(paymentRequest, "Payment request must be available when balance > 0");
    assert.equal(paymentRequest?.enabled, true);
    assert.ok(debtReminder, "Debt reminder must be available when balance > 0");
    assert.equal(debtReminder?.enabled, true);

    const actionsZeroDebt = getAvailableCustomerActions({
      customer: {
        id: "c2",
        name: "علي",
        phone: "771234567",
        balance: 0,
        hasLedgerActivity: true,
      },
    });

    assert.equal(
      actionsZeroDebt.find((a) => a.key === "payment_request"),
      undefined,
      "Payment request must NEVER appear when balance is 0",
    );
    assert.equal(
      actionsZeroDebt.find((a) => a.key === "debt_reminder"),
      undefined,
      "Debt reminder must NEVER appear when balance is 0",
    );
  });

  it("disables statement actions when customer is new and has no ledger activity", () => {
    const actionsNewCustomer = getAvailableCustomerActions({
      customer: {
        id: "c3",
        name: "عميل جديد",
        phone: "771234567",
        balance: 0,
        hasLedgerActivity: false,
      },
    });

    const statementShare = actionsNewCustomer.find((a) => a.key === "statement_share");
    const statementPdf = actionsNewCustomer.find((a) => a.key === "statement_export_pdf");

    assert.ok(statementShare);
    assert.equal(statementShare.enabled, false);
    assert.ok(statementShare.disabledReasonAr?.includes("لا توجد أي حركات"));

    assert.ok(statementPdf);
    assert.equal(statementPdf.enabled, false);
  });

  it("keeps the general customer message action available for valid phone contacts", () => {
    const actions = getAvailableCustomerActions({
      customer: {
        id: "c4",
        name: "عميل به هاتف",
        phone: "771234567",
        balance: 0,
        hasLedgerActivity: true,
      },
    });

    const generalMessage = actions.find((a) => a.key === "customer_general_message");
    assert.ok(generalMessage);
    assert.equal(generalMessage.enabled, true);
    assert.equal(generalMessage.labelAr, "مراسلة عامة");
  });

  it("disables messaging when customer has no phone number and gives clear warning", () => {
    const actionsNoPhone = getAvailableCustomerActions({
      customer: {
        id: "c5",
        name: "عميل بدون هاتف",
        phone: null,
        balance: 5000,
        hasLedgerActivity: true,
      },
    });

    const paymentRequest = actionsNoPhone.find((a) => a.key === "payment_request");
    assert.ok(paymentRequest);
    assert.equal(paymentRequest.enabled, false);
    assert.equal(
      paymentRequest.disabledReasonAr,
      "هذا العميل لا يوجد لديه رقم هاتف مسجل في النظام",
    );
  });
});

describe("Communication Engine — SMS Links", () => {
  it("creates SMS links only for valid recipients", () => {
    assert.equal(buildSmsLink(null, "Test message"), null);
    assert.equal(buildSmsLink("invalid", "Test message"), null);
    assert.ok(buildSmsLink("771234567", "مرحبا")?.startsWith("sms:+967771234567?body="));
  });
});

describe("Communication Engine — Safe Date & Arabic Translations", () => {
  it("defaults newly added supplier-voucher events on for existing saved settings", () => {
    const settings = normalizeCommunicationSettings({
      events: { supplier_notice: false },
    });
    assert.equal(settings.events.supplier_notice, false);
    assert.equal(settings.events.supplier_payment_voucher, true);
  });

  it("defaults invoice item prices on for existing saved communication settings", () => {
    const settings = normalizeCommunicationSettings({
      fields: { showPrices: false, showInvoiceItems: true },
    });
    assert.equal(settings.fields.showPrices, false);
    assert.equal(settings.fields.showItemPrices, true);
  });

  it("never outputs 'Invalid Date' even with undefined, null, empty or invalid strings", () => {
    assert.ok(!safeFormatDate(undefined, "ar").includes("Invalid"));
    assert.ok(!safeFormatDate(null, "ar").includes("Invalid"));
    assert.ok(!safeFormatDate("Invalid Date", "ar").includes("Invalid"));
    assert.ok(!safeFormatDate("not-a-date", "ar").includes("Invalid"));
    assert.ok(!safeFormatDate("", "ar").includes("Invalid"));
  });

  it("translates payment status and methods to proper Arabic", () => {
    assert.equal(translateStatusToArabic("paid"), "✅ مسددة بالكامل");
    assert.equal(translateStatusToArabic("partial"), "🟡 سُدِّد جزء منها والباقي آجل");
    assert.equal(translateStatusToArabic("unpaid"), "🔴 آجلة — لم يُسدَّد منها شيء بعد");
    assert.equal(translatePaymentMethodToArabic("cash"), "نقدًا");
    assert.equal(translatePaymentMethodToArabic("bank"), "تحويل بنكي");
    assert.equal(translatePaymentMethodToArabic("mobile_money"), "محفظة إلكترونية");
    assert.equal(translatePaymentMethodToArabic("split"), "دفع بأكثر من طريقة");
    assert.equal(translatePaymentMethodToArabic("نقدًا"), "نقدًا");
    assert.equal(translatePaymentMethodForLanguage("bank", "en"), "Bank transfer");
    assert.equal(translatePaymentMethodForLanguage("بنك الكريمي", "en"), "Al-Kuraimi Bank");
  });
});

describe("Communication Engine — Template Engine & Styles", () => {
  it("renders real company name from profile, never hardcoded brand", () => {
    const ctx = buildUnifiedContext({
      event: "payment_request",
      company: {
        name: "شركة الأمل للتجارة",
        arabicName: "شركة الأمل للتجارة",
        contacts: ["771111111"],
      },
      customer: {
        id: "c1",
        name: "أحمد علي",
        phone: "771234567",
        balance: 25000,
      },
    });

    const rendered = renderMessage(ctx);
    assert.ok(rendered.text.includes("شركة الأمل للتجارة"));
    assert.ok(!rendered.text.includes("فورتكس ERP"));
    assert.ok(rendered.canSendWhatsApp);
    assert.ok(rendered.whatsAppUrl?.startsWith("https://wa.me/967771234567"));
  });

  it("hides prices and respects disabled SMS and event settings", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      customer: { id: "c9", name: "ليلى", phone: "771234567", balance: 900 },
      payment: {
        receiptNumber: "R-9",
        date: "2026-11-07",
        amount: 1200,
        method: "نقداً",
        remainingBalance: 900,
      },
    });
    const settings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      channels: { ...DEFAULT_COMMUNICATION_SETTINGS.channels, sms: false },
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showPrices: false },
    };
    const rendered = renderMessage(ctx, { settings });

    assert.ok(!rendered.text.includes("المبلغ المستلم"));
    assert.ok(!rendered.text.includes("الرصيد المتبقي"));
    assert.equal(rendered.canSendSms, false);
    assert.equal(rendered.canSendWhatsApp, true);

    const disabledEvent = renderMessage(ctx, {
      settings: { ...settings, events: { ...settings.events, payment_received: false } },
    });
    assert.equal(disabledEvent.eventEnabled, false);
    assert.equal(disabledEvent.canSendWhatsApp, false);
  });

  it("renders payment receipt with amount and remaining balance", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      company: {
        name: "مؤسسة النور",
        arabicName: "مؤسسة النور",
        contacts: ["772222222"],
      },
      customer: {
        id: "c2",
        name: "سالم",
        phone: "779999999",
        balance: 5000,
      },
      payment: {
        receiptNumber: "RC-1001",
        date: "2026-10-05",
        amount: 10000,
        method: "cash",
        remainingBalance: 5000,
      },
    });

    const rendered = renderMessage(ctx);
    assert.ok(rendered.text.includes("RC-1001"));
    assert.ok(rendered.text.includes("سند استلام دفعة (قبض)"));
    assert.ok(rendered.text.includes("مؤسسة النور"));
    assert.ok(rendered.text.includes("نقدًا"));
    assert.ok(rendered.text.includes("الرصيد المتبقي على حسابكم"));
    assert.equal(rendered.text.split("الرصيد المتبقي على حسابكم").length - 1, 1);
    assert.equal(rendered.text.split("نقدًا").length - 1, 1);

    const withoutPriceSummary = renderMessage(ctx, {
      settings: normalizeCommunicationSettings({
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: {
          ...DEFAULT_COMMUNICATION_SETTINGS.fields,
          showPrices: false,
          showCustomerAccountBalance: true,
        },
      }),
    });
    assert.ok(withoutPriceSummary.text.includes("الرصيد الإجمالي على حسابكم"));
  });

  it("renders custody delivery matching the user's requested template", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      company: {
        name: "البركة",
        arabicName: "البركة",
        contacts: [],
      },
      language: "ar",
      customer: { id: "c-delivery", name: "فيصل الجماعي", phone: "771234567", balance: 0 },
      milling: {
        stage: "delivery",
        ticketNumber: "CD-202611-0011",
        date: "2026-11-10",
        status: "delivered",
        items: [
          {
            name: "حبوب بُر سمراء كيس 50 كيلوجرام",
            bags: 10,
            weightKg: 500,
            remainingBags: 40,
          },
        ],
        includeCustodyStatement: true,
        fullRemainingBalances: [
          {
            name: "دقيق بر فاخر",
            remainingBags: 40,
            remainingWeightKg: 2000,
            itemClass: "OUTPUT",
          },
        ],
      },
    });

    // Detailed style with default settings
    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("*البركة*"));
    assert.ok(rendered.text.includes("━━━━━━━━━━━━━━━"));
    assert.ok(rendered.text.includes("📄 *سند تسليم الحبوب ونواتج الطحن*"));
    assert.ok(rendered.text.includes("CD-202611-0011"));
    assert.ok(rendered.text.includes("فيصل الجماعي"));
    assert.ok(!rendered.text.includes("Invalid Date"));
    assert.ok(rendered.text.includes("📦 *النواتج المسلمة:*"));
    assert.ok(rendered.text.includes("حبوب بُر سمراء كيس 50 كيلوجرام: 10 (500 كجم)"));
    assert.ok(!rendered.text.includes("المتبقي طرفنا: 40"));
    assert.ok(rendered.text.includes("كشف رصيد الحبوب والمطحونات المتبقي طرفنا"));
    assert.ok(rendered.text.includes("دقيق بر فاخر: 40 (2,000 كجم)"));
    assert.ok(rendered.text.includes("شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨"));
    assert.ok(rendered.canSendWhatsApp);
  });

  it("renders custody grain intake displaying the grain type, count, and weight without a bag unit", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      company: {
        name: "مطاحن البركة",
        arabicName: "مطاحن البركة",
      },
      language: "ar",
      customer: { id: "c-intake", name: "علي محمد", phone: "770000000", balance: 0 },
      milling: {
        stage: "intake",
        ticketNumber: "REC-202611-0022",
        date: "2026-11-10",
        status: "received",
        grainType: "بُر أحمر بلدي",
        grainLines: [
          {
            name: "بُر أحمر بلدي",
            bags: 10,
            bagSizeKg: 50,
            weightKg: 500,
          },
        ],
        grandTotal: 15000,
        paidAmount: 15000,
        remainingAmount: 0,
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("📥 *سند استلام الحبوب وأجور الطحن*"));
    assert.ok(rendered.text.includes("REC-202611-0022"));
    assert.ok(rendered.text.includes("علي محمد"));
    assert.ok(rendered.text.includes("🌾 *الحبوب المستلمة:*"));
    assert.ok(rendered.text.includes("بُر أحمر بلدي: 10 (500 كجم)"));
    assert.ok(!rendered.text.includes("بُر أحمر بلدي: 10 كيس"));
    assert.ok(!rendered.text.includes("50 كجم للكيس"));
    assert.ok(!rendered.text.includes("نوفمبر"));
    assert.ok(rendered.text.includes("2026/11/10"));
    assert.ok(rendered.text.includes("💳 *تفاصيل أجور الطحن:*"));
    assert.ok(rendered.canSendWhatsApp);

    // Also test compact SMS format
    const compact = renderMessage(ctx, { forcedStyle: "compact" });
    assert.ok(compact.text.includes("سند استلام الحبوب وأجور الطحن"));
    assert.ok(compact.text.includes("REC-202611-0022"));
    assert.ok(compact.text.includes("بُر أحمر بلدي"));
  });

  it("renders custody delivery quantities without assuming a bag unit", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      company: { name: "البركة", arabicName: "البركة" },
      language: "ar",
      customer: { id: "c-delivery", name: "فيصل الجماعي", phone: "771234567" },
      milling: {
        stage: "delivery",
        ticketNumber: "DEL-202611-0033",
        date: "2026-11-10",
        status: "delivered",
        items: [
          {
            name: "دقيق بر فاخر",
            bags: 5,
            weightKg: 250,
            remainingBags: 15,
            remainingWeightKg: 750,
          },
        ],
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("📦 *النواتج المسلمة:*"));
    assert.ok(rendered.text.includes("دقيق بر فاخر: 5 (250 كجم)"));
    assert.ok(!rendered.text.includes("المتبقي طرفنا: 15"));
    assert.ok(!rendered.text.includes(": 5 كيس"));
    assert.ok(!rendered.text.includes("المتبقي طرفنا: 15 كيس"));
    assert.ok(!rendered.text.includes("750 كجم"));
    assert.ok(!rendered.text.includes("نوفمبر"));
    assert.ok(rendered.text.includes("2026/11/10"));
  });

  it("includes sales invoice items only when enabled and respects quantity and price visibility", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      language: "ar",
      customer: { id: "c-items", name: "عميل الأصناف" },
      invoice: {
        id: "inv-items",
        invoiceNumber: "INV-ITEMS-1",
        date: "2026-11-10",
        subtotal: 1200,
        total: 1200,
        paid: 0,
        remaining: 1200,
        lines: [
          { name: "دقيق بر", quantity: 2, unit: "كيس", total: 800 },
          { name: "زيت", quantity: 1, unit: "عبوة", total: 400 },
        ],
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("دقيق بر: 2 كيس"));
    assert.ok(rendered.text.includes("زيت: 1 عبوة"));
    assert.ok(rendered.text.includes("800"));

    const namesOnlySettings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: {
        ...DEFAULT_COMMUNICATION_SETTINGS.fields,
        showQuantities: false,
        showPrices: false,
        showItemPrices: false,
        showBalances: false,
      },
    };
    const namesOnly = renderMessage(ctx, {
      settings: namesOnlySettings,
      forcedStyle: "compact",
    });
    assert.ok(namesOnly.smsText?.includes("دقيق بر"));
    assert.ok(!namesOnly.smsText?.includes("2 كيس"));
    assert.ok(!namesOnly.smsText?.includes("800"));
    assert.ok(!namesOnly.smsText?.includes("1,200"));

    const noItemPricesSettings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: {
        ...DEFAULT_COMMUNICATION_SETTINGS.fields,
        showItemPrices: false,
        showPrices: true,
      },
    };
    const noItemPrices = renderMessage(ctx, {
      settings: noItemPricesSettings,
      forcedStyle: "detailed",
    });
    assert.ok(plainAmounts(noItemPrices.text).includes("الإجمالي: 1,200"));
    assert.ok(noItemPrices.text.includes("دقيق بر: 2 كيس"));
    assert.ok(!noItemPrices.text.includes("دقيق بر: 2 كيس — 800"));

    const onlyItemPrices = renderMessage(ctx, {
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: {
          ...DEFAULT_COMMUNICATION_SETTINGS.fields,
          showPrices: false,
          showItemPrices: true,
        },
      },
      forcedStyle: "detailed",
    });
    assert.ok(plainAmounts(onlyItemPrices.text).includes("دقيق بر: 2 كيس — 800"));
    assert.ok(!plainAmounts(onlyItemPrices.text).includes("الإجمالي: 1,200"));

    const noItems = renderMessage(ctx, {
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showInvoiceItems: false },
      },
      forcedStyle: "detailed",
    });
    assert.ok(!noItems.text.includes("دقيق بر"));

    const noBalances = renderMessage(ctx, {
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showBalances: false },
      },
      forcedStyle: "detailed",
    });
    assert.ok(noBalances.text.includes("الإجمالي"));
    assert.ok(!noBalances.text.includes("المتبقي:"));
  });

  it("compact messages respect hidden identity, reference, payment and greeting fields", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      company: { name: "شركة سرية", arabicName: "شركة سرية" },
      customer: { id: "c-hidden", name: "عميل سري", phone: "771234567", balance: 500 },
      payment: {
        receiptNumber: "REC-SECRET",
        date: "2026-11-10",
        amount: 500,
        method: "bank_transfer",
        remainingBalance: 100,
      },
    });
    const settings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: {
        ...DEFAULT_COMMUNICATION_SETTINGS.fields,
        showCompanyName: false,
        showCustomerName: false,
        showReferences: false,
        showDates: false,
        showPrices: false,
        showBalances: false,
        showPaymentMethods: false,
        showGreeting: false,
        showClosing: false,
      },
    };

    const rendered = renderMessage(ctx, { settings, forcedStyle: "compact" });
    assert.ok(!rendered.smsText?.includes("شركة سرية"));
    assert.ok(!rendered.smsText?.includes("عميل سري"));
    assert.ok(!rendered.smsText?.includes("REC-SECRET"));
    assert.ok(!rendered.smsText?.includes("500"));
    assert.ok(!rendered.smsText?.includes("تحويل"));
    assert.ok(!rendered.smsText?.includes("السلام عليكم"));
  });

  it("renders supplier payment vouchers as payments to suppliers, not receipts from customers", () => {
    const ctx = buildUnifiedContext({
      event: "supplier_payment_voucher",
      language: "ar",
      customer: { id: "s1", name: "المورد الأول", balance: 3000 },
      payment: {
        receiptNumber: "PV-101",
        date: "2026-11-10",
        amount: 2000,
        method: "mobile_money",
        remainingBalance: 3000,
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("سند صرف للمورد"));
    assert.ok(rendered.text.includes("محفظة إلكترونية"));
    assert.ok(plainAmounts(rendered.text).includes("المبلغ المصروف: 2,000"));
    assert.ok(rendered.text.includes("رصيد حسابكم لدينا"));
    assert.ok(!rendered.text.includes("سند استلام دفعة"));

    const disabledVoucher = renderMessage(ctx, {
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, supplier_payment_voucher: false },
      },
    });
    const accountNotice = renderMessage(
      buildUnifiedContext({
        event: "supplier_notice",
        language: "ar",
        customer: { id: "s1", name: "المورد الأول", balance: 3000 },
      }),
      {
        settings: {
          ...DEFAULT_COMMUNICATION_SETTINGS,
          events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, supplier_payment_voucher: false },
        },
      },
    );
    assert.equal(
      disabledVoucher.eventEnabled,
      false,
      "disabling voucher must disable only vouchers",
    );
    assert.equal(
      accountNotice.eventEnabled,
      true,
      "account notices remain enabled when vouchers are disabled",
    );

    const disabledAccountNotice = renderMessage(
      buildUnifiedContext({
        event: "supplier_notice",
        language: "ar",
        customer: { id: "s1", name: "المورد الأول", balance: 3000 },
      }),
      {
        settings: {
          ...DEFAULT_COMMUNICATION_SETTINGS,
          events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, supplier_notice: false },
        },
      },
    );
    assert.equal(
      disabledAccountNotice.eventEnabled,
      false,
      "disabling account notices must disable that event",
    );
  });

  it("localizes Arabic legacy payment methods and statuses for English messages", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      language: "en",
      customer: { id: "c-en", name: "Customer" },
      invoice: {
        id: "inv-en",
        invoiceNumber: "INV-EN",
        date: "2026-11-10",
        total: 100,
        paid: 0,
        remaining: 100,
        status: "آجل / غير مدفوع",
      },
      payment: {
        receiptNumber: "INV-EN",
        date: "2026-11-10",
        amount: 0,
        method: "بنك الكريمي",
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("Al-Kuraimi Bank"));
    assert.ok(rendered.text.includes("On credit — nothing paid yet"));
    assert.ok(!rendered.text.includes("بنك الكريمي"));
    assert.ok(!rendered.text.includes("آجل"));
    assert.ok(!rendered.text.includes("السلام عليكم"));
    assert.ok(!rendered.text.includes("undefined"));
  });

  it("uses tenant-specific payment method names in Arabic and English messages", () => {
    const overrides = {
      kuraimi_bank: {
        nameAr: "حوالات صنعاء",
        nameEn: "Sana'a transfers",
        iconKey: "bank-transfer",
      },
    };
    const arContext = buildUnifiedContext({
      event: "payment_received",
      language: "ar",
      customer: { id: "c-custom-method", name: "عميل" },
      payment: {
        receiptNumber: "REC-CUSTOM",
        date: "2026-11-10",
        amount: 1000,
        method: "bank_transfer",
        methodId: "kuraimi_bank",
      },
      paymentMethodOverrides: overrides,
    });
    const enContext = buildUnifiedContext({
      ...arContext,
      event: "payment_received",
      language: "en",
      paymentMethodOverrides: overrides,
    });

    assert.ok(renderMessage(arContext, { forcedStyle: "detailed" }).text.includes("حوالات صنعاء"));
    assert.ok(
      renderMessage(enContext, { forcedStyle: "detailed" }).text.includes("Sana'a transfers"),
    );
  });

  it("does not attach custody balances when their visibility setting is disabled", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      language: "ar",
      milling: {
        stage: "delivery",
        includeCustodyStatement: true,
        fullRemainingBalances: [
          { name: "دقيق", remainingBags: 5, remainingWeightKg: 250, itemClass: "OUTPUT" },
        ],
      },
    });
    const settings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showCustodyBalances: false },
    };

    const rendered = renderMessage(ctx, { settings, forcedStyle: "detailed" });
    assert.ok(!rendered.text.includes("كشف رصيد الحبوب والمطحونات"));
    assert.ok(!rendered.text.includes("250 كجم"));
  });

  it("omits the bag unit from raw-grain custody deliveries", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      language: "ar",
      customer: { id: "c-grain", name: "عميل الحبوب" },
      milling: {
        stage: "delivery",
        items: [
          {
            name: "قمح بلدي",
            itemClass: "RAW_MATERIAL",
            bags: 2,
            remainingBags: 1,
          },
        ],
      },
    });

    const rendered = renderMessage(ctx, { forcedStyle: "detailed" });
    assert.ok(rendered.text.includes("قمح بلدي: 2"));
    assert.ok(!rendered.text.includes("قمح بلدي: 2 كيس"));
    assert.ok(!rendered.text.includes("المتبقي طرفنا: 1"));
  });

  it("supports turning off greeting or closing completely", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      customer: { id: "c1", name: "فيصل", phone: "771234567" },
      payment: { receiptNumber: "REC-1", date: "2026-11-10", amount: 5000, method: "cash" },
    });

    const settingsNoGreetingNoClosing = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: {
        ...DEFAULT_COMMUNICATION_SETTINGS.fields,
        showGreeting: false,
        showClosing: false,
      },
    };

    const rendered = renderMessage(ctx, { settings: settingsNoGreetingNoClosing });
    assert.ok(!rendered.text.includes("السلام عليكم"));
    assert.ok(!rendered.text.includes("شكراً لتعاملكم"));
    assert.ok(rendered.text.includes("REC-1"));
  });

  it("supports 3 distinct message styles: detailed, standard, and compact", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      customer: { id: "c1", name: "فيصل", phone: "771234567" },
      invoice: {
        id: "inv-1",
        invoiceNumber: "INV-100",
        date: "2026-11-10",
        total: 50000,
        paid: 30000,
        remaining: 20000,
        status: "partial",
      },
    });

    const detailed = renderMessage(ctx, { forcedStyle: "detailed" });
    const standard = renderMessage(ctx, { forcedStyle: "standard" });
    const compact = renderMessage(ctx, { forcedStyle: "compact" });

    // Detailed has decorative separators and emoji blocks
    assert.ok(detailed.text.includes("━━━━━━━━━━━━━━━"));
    assert.ok(detailed.text.includes("🧾 *فاتورة مبيعات*"));
    assert.ok(detailed.text.includes("سُدِّد جزء منها والباقي آجل"));

    // Standard is clean without decorative borders
    assert.ok(!standard.text.includes("━━━━━━━━━━━━━━━"));
    assert.ok(standard.text.includes("فاتورة مبيعات"));

    // Compact is short, suitable for SMS
    assert.ok(compact.text.length < detailed.text.length);
    assert.ok(compact.text.includes("INV-100"));
    assert.ok(compact.text.includes("مدفوع:"));
  });

  it("ensures no blank/empty lines between consecutive lines in messages", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      customer: { id: "c1", name: "فيصل الجماعي", phone: "771234567" },
      milling: {
        stage: "delivery",
        ticketNumber: "CD-202611-0011",
        date: "2026-11-10",
        items: [
          { name: "حبوب بُر سمراء كيس 50 كيلوجرام", bags: 10, weightKg: 500, remainingBags: 40 },
        ],
      },
    });

    const detailed = renderMessage(ctx, { forcedStyle: "detailed" });
    const standard = renderMessage(ctx, { forcedStyle: "standard" });

    assert.ok(!detailed.text.includes("\n\n"), "Detailed message must not contain double newlines");
    assert.ok(!standard.text.includes("\n\n"), "Standard message must not contain double newlines");

    // Every line when split by \n must be non-empty
    const lines = detailed.text.split("\n");
    for (const line of lines) {
      assert.ok(line.trim().length > 0, "Line must not be blank: " + JSON.stringify(line));
    }
  });
});

describe("Communication Engine — Grain intake message honours settings", () => {
  const intakeCtx = () =>
    buildUnifiedContext({
      event: "milling_document_share",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      language: "ar",
      customer: { id: "c-intake", name: "سالم", phone: "771234567", balance: 0 },
      milling: {
        stage: "intake",
        ticketNumber: "MD-1",
        date: "2026-12-07",
        grainLines: [{ name: "بر", bags: 10, weightKg: 500 }],
        serviceLines: [
          { name: "أجور الطحن", quantity: 10, unit: "كيس", unitPrice: 500, total: 5000 },
        ],
        subtotal: 5000,
        discount: 0,
        grandTotal: 5000,
        paidAmount: 5000,
        advanceApplied: 3000,
        remainingAmount: 0,
        paymentMethod: "credit",
      },
    });

  it("shows the service line with quantity × unit price and the applied credit", () => {
    const text = renderMessage(intakeCtx(), { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("بنود الأجور"));
    assert.ok(/أجور الطحن: 10 × .*500.* = .*5,000/.test(text), text);
    assert.ok(text.includes("المخصوم من رصيدكم الدائن"));
    assert.ok(text.includes("إجمالي الأجور"));
  });

  const receiptOnlyCtx = () =>
    buildUnifiedContext({
      event: "milling_document_share",
      language: "ar",
      customer: { id: "c-ro", name: "سالم", phone: "771234567", balance: 12000 },
      milling: {
        stage: "intake",
        ticketNumber: "MD-9",
        date: "2026-12-07",
        grainLines: [{ name: "بر", bags: 10, weightKg: 500 }],
      },
    });

  it("titles a receipt-only intake without the word fees", () => {
    const text = renderMessage(receiptOnlyCtx(), { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("سند استلام الحبوب"), text);
    assert.ok(!text.includes("وأجور الطحن"), text);
  });

  it("hides the customer balance when it is turned off in the grain intake settings", () => {
    const shown = renderMessage(receiptOnlyCtx(), { forcedStyle: "detailed" }).text;
    assert.ok(shown.includes("الرصيد الإجمالي على حسابكم"), shown);
    const settings = normalizeCommunicationSettings({
      ...DEFAULT_COMMUNICATION_SETTINGS,
      v2Events: {
        milling_intake: { fields: { showCustomerAccountBalance: false } },
      },
    } as never);
    const text = renderMessage(receiptOnlyCtx(), { forcedStyle: "detailed", settings }).text;
    assert.ok(!text.includes("الرصيد الإجمالي على حسابكم") && !text.includes("12,000"), text);
  });

  it("shows kg for milling fees billed by weight", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      language: "ar",
      customer: { id: "c-intake-kg", name: "سالم", phone: "771234567", balance: 0 },
      milling: {
        stage: "intake",
        ticketNumber: "MD-2",
        date: "2026-12-07",
        serviceLines: [
          { name: "أجور طحن وتجهيز", quantity: 10, unit: "كيلو", unitPrice: 50, total: 500 },
        ],
        subtotal: 500,
        grandTotal: 500,
        paidAmount: 500,
        remainingAmount: 0,
      },
    });

    const text = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("أجور طحن وتجهيز: 10 كجم ×"), text);
  });

  it("hides item prices but keeps the total when only item prices are off", () => {
    const settings = normalizeCommunicationSettings({
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showItemPrices: false },
    });
    const text = renderMessage(intakeCtx(), { forcedStyle: "detailed", settings }).text;
    assert.ok(text.includes("أجور الطحن: 10"));
    assert.ok(!text.includes("أجور الطحن: 10 كيس"));
    assert.ok(!text.includes("× "));
    assert.ok(text.includes("إجمالي الأجور"));
  });

  it("hides the totals but keeps item prices when only totals are off", () => {
    const settings = normalizeCommunicationSettings({
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showPrices: false },
    });
    const text = renderMessage(intakeCtx(), { forcedStyle: "detailed", settings }).text;
    assert.ok(text.includes("× "));
    assert.ok(!text.includes("إجمالي الأجور"));
  });

  it("drops the service section when invoice items are off", () => {
    const settings = normalizeCommunicationSettings({
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showInvoiceItems: false },
    });
    const text = renderMessage(intakeCtx(), { forcedStyle: "detailed", settings }).text;
    assert.ok(!text.includes("بنود الأجور"));
  });
});

describe("Communication Engine — Clear payment status for every document", () => {
  it("derives the status from the amounts", () => {
    assert.equal(
      describePaymentStatus({ total: 100, paid: 100, remaining: 0 }, "ar"),
      "✅ مسددة بالكامل",
    );
    assert.equal(
      describePaymentStatus({ total: 100, paid: 40, remaining: 60 }, "ar"),
      "🟡 سُدِّد جزء منها والباقي آجل",
    );
    assert.equal(
      describePaymentStatus({ total: 100, paid: 0, remaining: 100 }, "ar"),
      "🔴 آجلة — لم يُسدَّد منها شيء بعد",
    );
    assert.equal(
      describePaymentStatus({ total: 100, paid: 100, remaining: 0, advanceApplied: 100 }, "ar"),
      "✅ مسددة بالكامل من رصيدكم الدائن",
    );
    assert.equal(describePaymentStatus({ total: 0 }, "ar"), null);
    assert.equal(
      describePaymentStatus({ total: 100, paid: 40, remaining: 60 }, "en"),
      "🟡 Partly paid, the rest is on credit",
    );
  });

  it("sales invoice shows «حالة السداد» from amounts, even if stored status is stale", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      language: "ar",
      customer: { id: "c1", name: "سالم", phone: "771234567", balance: 60 },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-1",
        date: "2026-12-07",
        total: 100,
        paid: 40,
        remaining: 60,
        status: "received",
      },
    });
    const text = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("🟡 حالة السداد: سُدِّد جزء منها والباقي آجل"), text);
    assert.ok(!text.includes("تم الاستلام"));
  });

  it("grain delivery without fees labels the status as document status", () => {
    const ctx = buildUnifiedContext({
      event: "milling_document_share",
      company: { name: "البركة", arabicName: "البركة", contacts: [] },
      language: "ar",
      customer: { id: "c2", name: "سالم", phone: "771234567", balance: 0 },
      milling: {
        stage: "delivery",
        ticketNumber: "CD-1",
        date: "2026-12-07",
        status: "delivered",
        items: [],
      },
    });
    const text = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("حالة المستند: تم التسليم"), text);
    assert.ok(!text.includes("حالة السداد"));
  });
});

describe("Communication Engine — Audit Fixes & Milling Granular Settings", () => {
  it("does not duplicate the closing balance in statement_share messages", () => {
    const ctx = buildUnifiedContext({
      event: "statement_share",
      language: "ar",
      customer: { id: "c-stmt", name: "عميل الكشف", phone: "771234567", balance: 12500 },
      statement: {
        periodLabel: "2026/11/01 - 2026/11/30",
        openingBalance: 5000,
        totalDebit: 10000,
        totalCredit: 2500,
        closingBalance: 12500,
        transactionsCount: 4,
      },
    });

    const text = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("الرصيد الختامي"));
    assert.ok(!text.includes("الرصيد الإجمالي على حسابكم"));
  });

  it("shows both ticket number and fee invoice number in milling intake and respects showMillingInvoiceDetails", () => {
    const ctx = buildUnifiedContext({
      event: "milling_intake",
      language: "ar",
      customer: { id: "c-in", name: "أحمد", phone: "771234567", balance: 3000 },
      milling: {
        stage: "intake",
        ticketNumber: "REC-001",
        invoiceNumber: "INV-MIL-009",
        date: "2026-12-08",
        grainLines: [{ name: "قمح بلدي", bags: 6, weightKg: 300 }],
        serviceLines: [{ name: "أجور طحن", quantity: 6, unit: "كيس", unitPrice: 500, total: 3000 }],
        subtotal: 3000,
        grandTotal: 3000,
        paidAmount: 0,
        remainingAmount: 3000,
      },
    });

    const withInvoice = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(withInvoice.includes("REC-001"));
    assert.ok(withInvoice.includes("INV-MIL-009"));
    assert.ok(withInvoice.includes("تفاصيل أجور الطحن"));
    assert.ok(withInvoice.includes("الرصيد الإجمالي على حسابكم"));

    const withoutInvoice = renderMessage(ctx, {
      forcedStyle: "detailed",
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showMillingInvoiceDetails: false },
      },
    }).text;
    assert.ok(withoutInvoice.includes("REC-001"));
    assert.ok(!withoutInvoice.includes("INV-MIL-009"));
    assert.ok(!withoutInvoice.includes("تفاصيل أجور الطحن"));
  });

  it("highlights negative custody balances separately and respects custody statement settings", () => {
    const ctx = buildUnifiedContext({
      event: "milling_delivery",
      language: "ar",
      customer: { id: "c-del", name: "خالد", phone: "771234567" },
      milling: {
        stage: "delivery",
        ticketNumber: "DEL-005",
        date: "2026-12-08",
        status: "delivered",
        items: [{ name: "دقيق بر", bags: 5, weightKg: 250 }],
        includeCustodyStatement: true,
        fullRemainingBalances: [
          { name: "دقيق بر", remainingBags: 10, remainingWeightKg: 500, itemClass: "OUTPUT" },
          { name: "نخالة", remainingBags: -2, remainingWeightKg: -80, itemClass: "OUTPUT" },
        ],
      },
    });

    const full = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(full.includes("⚠️ (رصيد بالسالب)"), full);
    assert.ok(full.includes("إجمالي المتاح: 10 (500 كجم)"), full);
    assert.ok(full.includes("إجمالي السالب: -2 (-80 كجم)"), full);

    const noNegative = renderMessage(ctx, {
      forcedStyle: "detailed",
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showNegativeCustodyBalances: false },
      },
    }).text;
    assert.ok(!noNegative.includes("رصيد بالسالب"));
    assert.ok(!noNegative.includes("نخالة"));
    assert.ok(noNegative.includes("دقيق بر: 10 (500 كجم)"));

    const noStatement = renderMessage(ctx, {
      forcedStyle: "detailed",
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showMillingCustodyStatement: false },
      },
    }).text;
    assert.ok(!noStatement.includes("كشف رصيد الحبوب والمطحونات"));
  });

  it("formats expense_voucher_share cleanly without customer balance duplication", () => {
    const ctx = buildUnifiedContext({
      event: "expense_voucher_share",
      language: "ar",
      expense: {
        reference: "EXP-2026-014",
        date: "2026-12-08",
        payeeName: "شركة الكهرباء",
        categoryName: "كهرباء وطاقة",
        total: 12000,
        paid: 12000,
        remaining: 0,
        method: "cash",
        description: "فاتورة شهر نوفمبر",
      },
    });

    const text = renderMessage(ctx, { forcedStyle: "detailed" }).text;
    assert.ok(text.includes("EXP-2026-014"));
    assert.ok(text.includes("شركة الكهرباء"));
    assert.ok(text.includes("كهرباء وطاقة"));
    assert.ok(text.includes("فاتورة شهر نوفمبر"));
    assert.ok(!text.includes("الرصيد الإجمالي على حسابكم"));
  });
});

describe("Communication Engine — Payment due reminders", () => {
  const base = {
    event: "payment_due_reminder" as const,
    company: { name: "متجر النور", arabicName: "متجر النور", contacts: ["771111111"] },
    customer: { id: "c1", name: "سالم", phone: "771234567", balance: 5000 },
    invoice: {
      id: "i1",
      invoiceNumber: "INV-120",
      date: "2026-12-01",
      total: 8000,
      paid: 3000,
      remaining: 5000,
      lines: [{ name: "دقيق أبيض", quantity: 2, unit: "كيس", total: 8000 }],
    },
  };

  it("renders an upcoming promise with amount, due date and items", () => {
    const ctx = buildUnifiedContext({
      ...base,
      dueReminder: {
        dueDate: "2026-12-20",
        amountDue: 2000,
        promisedAmount: 2000,
        mode: "partial",
        daysUntilDue: 5,
      },
    });
    const rendered = renderMessage(ctx, { settings: DEFAULT_COMMUNICATION_SETTINGS });
    assert.ok(rendered.text.includes("تذكير بموعد سداد قريب"));
    assert.ok(rendered.text.includes("INV-120"));
    assert.ok(rendered.text.includes("المبلغ المستحق في الموعد"));
    assert.ok(rendered.text.includes("إجمالي المتبقي على الفاتورة"));
    assert.ok(rendered.text.includes("بعد 5 أيام"));
    assert.ok(rendered.text.includes("دقيق أبيض"));
    assert.ok(rendered.canSendWhatsApp);
  });

  it("uses overdue wording and hides amounts when prices are disabled", () => {
    const ctx = buildUnifiedContext({
      ...base,
      dueReminder: {
        dueDate: "2026-12-05",
        amountDue: 5000,
        promisedAmount: 5000,
        mode: "full",
        daysUntilDue: -3,
        sourceKind: "milling",
      },
    });
    const settings = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showPrices: false },
    };
    const rendered = renderMessage(ctx, { settings });
    assert.ok(rendered.text.includes("فات أوانه"));
    assert.ok(rendered.text.includes("أجور الطحن"));
    assert.ok(!rendered.text.includes("المبلغ المستحق في الموعد"));
    assert.equal(
      renderMessage(ctx, {
        settings: { ...settings, events: { ...settings.events, payment_due_reminder: false } },
      }).canSendWhatsApp,
      false,
    );
  });
});

describe("Communication Engine — Document Currency & Base Equivalent (item 2.7)", () => {
  it("formats foreign USD invoice with USD symbol and ≈ YER base equivalent instead of YER alone", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      language: "ar",
      company: { name: "Vortex", arabicName: "فورتكس", currency: "YER" },
      customer: {
        id: "c-usd",
        name: "شركة النخبة",
        phone: "771234567",
        balance: 530000,
      },
      invoice: {
        id: "inv-usd-1",
        invoiceNumber: "INV-USD-001",
        date: "2026-12-20",
        subtotal: 100,
        total: 100,
        paid: 40,
        remaining: 60,
        currencyCode: "USD",
        exchangeRate: 2650,
        baseCurrencyCode: "YER",
        lines: [{ name: "بند مستورد", quantity: 1, total: 100 }],
      },
    });
    const rendered = renderMessage(ctx, { settings: DEFAULT_COMMUNICATION_SETTINGS });
    assert.ok(rendered.text.includes("$"), `expected USD symbol in message: ${rendered.text}`);
    assert.ok(
      rendered.text.includes("≈"),
      `expected approximate base marker in message: ${rendered.text}`,
    );
    assert.ok(
      rendered.text.includes("265,000"),
      `expected converted total 265,000 in message: ${rendered.text}`,
    );
    assert.ok(
      rendered.text.includes("ر.ي"),
      `expected base currency symbol in equivalent: ${rendered.text}`,
    );
    assert.ok(!rendered.text.includes("100.00 ر.ي") && !rendered.text.includes("100 ر.ي"));
  });

  it("formats payment receipt in SAR separately from company base currency YER", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      language: "ar",
      style: "compact",
      company: { name: "Vortex", arabicName: "فورتكس", currency: "YER" },
      customer: {
        id: "c-sar",
        name: "مؤسسة الأمل",
        phone: "771234567",
        balance: 140000,
      },
      payment: {
        receiptNumber: "RCV-SAR-09",
        date: "2026-12-21",
        amount: 200,
        method: "cash",
        remainingBalance: 140000,
        currencyCode: "SAR",
        exchangeRate: 700,
        baseCurrencyCode: "YER",
      },
    });
    const rendered = renderMessage(ctx, { settings: DEFAULT_COMMUNICATION_SETTINGS });
    // Converted SAR payment: 200 * 700 = 140,000 YER
    assert.ok(
      rendered.text.includes("140,000"),
      `expected base equivalent 140,000: ${rendered.text}`,
    );
    assert.ok(rendered.text.includes("≈"), `expected ≈ marker: ${rendered.text}`);
    // Ensure payment amount itself is not labelled as 200 YER
    assert.ok(!rendered.text.includes("200.00 ر.ي") && !rendered.text.includes("200 ر.ي"));
  });
});

describe("Communication Engine — Contradictory settlement amounts (v266)", () => {
  const customer = { id: "c1", name: "أحمد", phone: "0771234567" };

  it("never says fully paid when total is 5,000 and paid is 0 (remaining wrongly 0)", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        language: "ar",
        customer,
        invoice: { id: "i1", invoiceNumber: "INV-1", total: 5000, paid: 0, remaining: 0 },
      }),
    );
    for (const text of [rendered.text, rendered.smsText]) {
      assert.ok(!text.includes("مسددة بالكامل"), text);
      assert.ok(text.includes("آجلة"), text);
      assert.ok(text.includes("5,000"), text);
    }
    assert.ok(plainAmounts(rendered.text).includes("المتبقي: 5,000"), rendered.text);
  });

  it("derives remaining from total − paid when the caller omits remaining", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      language: "ar",
      customer,
      invoice: { id: "i2", invoiceNumber: "INV-2", total: 5000, paid: 2000 },
    });
    assert.equal(ctx.invoice?.remaining, 3000);
    const rendered = renderMessage(ctx);
    assert.ok(rendered.text.includes("سُدِّد جزء منها"), rendered.text);
    assert.ok(!rendered.text.includes("مسددة بالكامل"));
  });

  it("derives paid from total − remaining when the caller omits paid", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_share",
      language: "ar",
      customer,
      invoice: { id: "i3", invoiceNumber: "INV-3", total: 5000, remaining: 0 },
    });
    assert.equal(ctx.invoice?.paid, 5000);
    assert.ok(renderMessage(ctx).text.includes("مسددة بالكامل"));
  });

  it("omits payment status and paid/remaining when no settlement figures are known", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        language: "ar",
        customer,
        invoice: { id: "i4", invoiceNumber: "INV-4", total: 5000 },
      }),
    );
    for (const text of [rendered.text, rendered.smsText]) {
      assert.ok(!text.includes("حالة السداد"), text);
      assert.ok(!text.includes("المدفوع"), text);
      assert.ok(!text.includes("المتبقي"), text);
      assert.ok(text.includes("5,000"), text);
    }
  });

  it("keeps a genuinely settled invoice as fully paid", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        language: "ar",
        customer,
        invoice: { id: "i5", invoiceNumber: "INV-5", total: 5000, paid: 5000, remaining: 0 },
      }),
    );
    assert.ok(rendered.text.includes("مسددة بالكامل"));
  });

  it("describePaymentStatus trusts paid over a contradictory zero remaining", () => {
    assert.ok(
      describePaymentStatus({ total: 5000, paid: 0, remaining: 0 }, "ar")?.includes("آجلة"),
    );
    assert.ok(
      describePaymentStatus({ total: 5000, paid: 1000, remaining: 0 }, "ar")?.includes(
        "سُدِّد جزء",
      ),
    );
    assert.equal(describePaymentStatus({ total: 5000 }, "ar"), null);
  });

  it("does not print an unknown customer balance as 0", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        language: "ar",
        customer: { ...customer, balance: null },
        invoice: { id: "i6", invoiceNumber: "INV-6", total: 5000, paid: 5000, remaining: 0 },
      }),
    );
    assert.ok(!rendered.text.includes("الرصيد الإجمالي على حسابكم"), rendered.text);
  });

  it("milling fees: missing remaining is not treated as settled", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "milling_document_share",
        language: "ar",
        customer,
        milling: { stage: "intake", ticketNumber: "M-1", grandTotal: 5000, paidAmount: 0 },
      }),
    );
    for (const text of [rendered.text, rendered.smsText]) {
      assert.ok(!text.includes("مسددة بالكامل"), text);
      assert.ok(text.includes("آجلة"), text);
    }
    assert.ok(
      plainAmounts(rendered.text).includes("المتبقي على هذه الفاتورة: 5,000"),
      rendered.text,
    );
  });

  it("milling fees: zero remaining with zero paid is corrected", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "milling_document_share",
        language: "ar",
        customer,
        milling: {
          stage: "intake",
          ticketNumber: "M-2",
          grandTotal: 5000,
          paidAmount: 0,
          remainingAmount: 0,
        },
      }),
    );
    assert.ok(!rendered.text.includes("مسددة بالكامل"), rendered.text);
  });

  it("negative customer balance is worded as a credit, not '-500'", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "payment_received",
        language: "ar",
        customer: { ...customer, balance: -500 },
        payment: {
          id: "p1",
          receiptNumber: "R-1",
          date: "2026-12-20",
          amount: 1000,
          method: "cash",
          remainingBalance: -500,
        },
      }),
    );
    for (const text of [rendered.text, rendered.smsText]) {
      assert.ok(!text.includes("-500"), text);
      assert.ok(text.includes("رصيد دائن لكم"), text);
    }
  });

  it("generic documents (payroll, returns…) are not labelled as a sales invoice with a payment status", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "general_customer_notice",
        language: "ar",
        customer,
        document: {
          title: "سند صرف راتب",
          number: "PV-1",
          date: "2026-12-20",
          amount: 5000,
          amountLabel: "المبلغ",
          method: "bank",
        },
      }),
    );
    for (const text of [rendered.text, rendered.smsText]) {
      assert.ok(text.includes("سند صرف راتب"), text);
      assert.ok(text.includes("PV-1"), text);
      assert.ok(text.includes("5,000"), text);
      assert.ok(!text.includes("فاتورة مبيعات"), text);
      assert.ok(!text.includes("حالة السداد"), text);
      assert.ok(!text.includes("مسددة"), text);
    }
  });

  it("English messages follow the same settlement rules", () => {
    const rendered = renderMessage(
      buildUnifiedContext({
        event: "invoice_share",
        language: "en",
        customer,
        invoice: { id: "i7", invoiceNumber: "INV-7", total: 5000, paid: 0, remaining: 0 },
      }),
    );
    assert.ok(!/fully paid/i.test(rendered.text), rendered.text);
  });
});
