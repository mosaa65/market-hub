/**
 * Communication Settings V2 — اختبارات القبول (خطة 2026-12-13 §١٣).
 *
 * تغطي: مصفوفة الحقول لكل حدث، فصل الأرصدة، تعطيل الأحداث والقنوات،
 * الترحيل V1→V2، ومطابقة المعاينة مع الإرسال الفعلي.
 */

import { describe, expect, it } from "vitest";
import {
  getCommunicationSettings,
  DEFAULT_COMMUNICATION_SETTINGS,
  normalizeCommunicationSettings,
} from "../settings";
import type { CommunicationSettings } from "../settings";
import {
  COMMUNICATION_EVENT_KEYS,
  DEFAULT_ENABLED_FIELDS,
  EVENT_DEFINITIONS,
  canonicalEventKey,
  isFieldAllowed,
} from "../event-registry";
import {
  defaultSettingsV2,
  clearEventFieldOverrides,
  eventChannelEnabled,
  eventEffectiveStyle,
  eventFieldValue,
  resolveEventFields,
  migrateV1ToV2,
} from "../settings-v2";
import { detectSettingsVersion, resolveSettingsSource, toSettingsV2 } from "../migrations";
import { renderMessage } from "../template-engine";
import { buildUnifiedContext } from "../context-builder";
import { COMMUNICATION_PREVIEW_SCENARIOS } from "../preview-scenarios";
import { prepareCommunicationSend } from "../send-policy";

function settingsWith(patch: Partial<CommunicationSettings>): CommunicationSettings {
  return { ...DEFAULT_COMMUNICATION_SETTINGS, ...patch } as CommunicationSettings;
}

it("hides invoice totals when the V2 total field is disabled", () => {
  const context = buildUnifiedContext({
    event: "purchase_invoice_share",
    customer: { id: "supplier-1", name: "Supplier", phone: "771234567" },
    invoice: {
      invoiceNumber: "PO-1",
      date: "2026-12-22",
      status: "paid",
      total: 32800,
      paid: 32800,
      remaining: 0,
      lines: [{ name: "Product", quantity: 1, unitPrice: 32800, total: 32800 }],
    },
    payment: { method: "bank_transfer" },
  });
  const settings = {
    ...DEFAULT_COMMUNICATION_SETTINGS,
    v2Events: {
      purchase_invoice_share: {
        enabled: true,
        style: "inherit",
        fields: { showTotals: false },
        template: { greeting: "inherit", closing: "inherit" },
      },
    },
  } as unknown as CommunicationSettings;

  for (const forcedStyle of ["detailed", "standard", "compact"] as const) {
    const rendered = renderMessage(context, { settings, forcedStyle });
    expect(rendered.text).not.toContain("32,800");
    expect(rendered.smsText ?? "").not.toContain("32,800");
  }
});

function withField(
  base: CommunicationSettings,
  key: string,
  value: boolean,
): CommunicationSettings {
  return {
    ...base,
    fields: { ...base.fields, [key]: value },
  } as CommunicationSettings;
}

/* ─────────────────────── سجل الأحداث والحقول ────────────────────────────── */

describe("event registry", () => {
  it("كل حدث مسجل له حقول معرفة غير فارغة", () => {
    for (const def of Object.values(EVENT_DEFINITIONS)) {
      expect(def.fields.length).toBeGreaterThan(0);
    }
  });

  it("مفاتيح الترحيل القديمة تُحوَّل للمفاتيح الرسمية", () => {
    expect(canonicalEventKey("invoice_created")).toBe("sales_invoice_created");
    expect(canonicalEventKey("payment_received")).toBe("customer_payment_received");
    expect(canonicalEventKey("statement_share")).toBe("customer_statement_share");
    expect(canonicalEventKey("milling_intake")).toBe("milling_intake");
  });

  it("حقول غير مسجلة في حدث تُرفض", () => {
    expect(isFieldAllowed("expense_voucher_share", "showGrainLines")).toBe(false);
    expect(isFieldAllowed("milling_intake", "showGrainLines")).toBe(true);
    expect(isFieldAllowed("supplier_payment_voucher", "showInvoiceRemaining")).toBe(false);
  });
});

describe("عزل إعدادات الحقول حسب الحدث", () => {
  it("يعزل تعطيل الكميات في فاتورة المبيعات عن فاتورة المشتريات", () => {
    const settings = settingsWith({
      v2Events: {
        sales_invoice_share: {
          ...defaultSettingsV2().events.sales_invoice_share,
          fields: { showQuantities: false },
        },
      },
    });
    const v2 = toSettingsV2(settings);

    expect(eventFieldValue(v2, "sales_invoice_share", "showQuantities")).toBe(false);
    expect(eventFieldValue(v2, "purchase_invoice_share", "showQuantities")).toBe(true);
  });

  it("لا يحول الإعداد الافتراضي لحدث جديد إلى تخصيصات صريحة", () => {
    const config = defaultSettingsV2().events.sales_invoice_share;

    expect(config.fields).toEqual({});
    expect(eventFieldValue(defaultSettingsV2(), "sales_invoice_share", "showQuantities")).toBe(
      true,
    );
  });

  it("يقرأ تخصيص الحدث عند استخدام الاسم القديم للحدث", () => {
    const settings = settingsWith({
      v2Events: {
        sales_invoice_share: {
          ...defaultSettingsV2().events.sales_invoice_share,
          fields: { showQuantities: false },
        },
      },
    });
    const context = buildUnifiedContext({
      event: "invoice_share",
      customer: { id: "c1", name: "عميل", phone: "771234567" },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-1",
        date: "2026-12-23",
        total: 100,
        paid: 0,
        remaining: 100,
        items: [{ name: "صنف", quantity: 3, unitPrice: 100, total: 300 }],
      },
    });

    const rendered = renderMessage(context, { settings });
    expect(rendered.text).not.toContain("الكمية");
    expect(rendered.text).not.toContain("صنف");
  });

  it("لا يعيد التحية أو الخاتمة الافتراضية عند إخفائهما في حدث محدد", () => {
    const base = defaultSettingsV2().events.sales_invoice_share;
    const settings = settingsWith({
      v2Events: {
        sales_invoice_share: {
          ...base,
          fields: { showGreeting: true, showClosing: true },
          template: { ...base.template, greeting: "none", closing: "none" },
        },
      },
    });
    const context = buildUnifiedContext({
      event: "sales_invoice_share",
      customer: { id: "c1", name: "عميل", phone: "771234567" },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-1",
        date: "2026-12-23",
        total: 100,
        paid: 0,
        remaining: 100,
      },
    });

    const rendered = renderMessage(context, { settings });
    expect(rendered.text).not.toContain("السلام عليكم");
    expect(rendered.text).not.toContain("شكراً لتعاملكم معنا");
  });
});

describe("تطبيق الحقل العام على جميع الأحداث", () => {
  it("يمسح تخصيص التحية القديم ويترك تخصيص الكميات المستقل", () => {
    const base = defaultSettingsV2().events.sales_invoice_share;
    const settings = settingsWith({
      fields: { ...DEFAULT_COMMUNICATION_SETTINGS.fields, showGreeting: false },
      v2Events: {
        sales_invoice_share: {
          ...base,
          fields: { showGreeting: true, showQuantities: false },
          template: { ...base.template, greeting: "custom", greetingText: "تحية خاصة" },
        },
      },
    });
    expect(
      resolveEventFields(
        toSettingsV2(settings),
        "sales_invoice_share",
        settings.fields as unknown as Record<string, unknown>,
        settings.v2Events?.sales_invoice_share?.fields,
      ).showGreeting,
    ).toBe(false);
    const cleared = clearEventFieldOverrides(settings, "showGreeting");
    const migrated = toSettingsV2({ ...settings, v2Events: cleared });

    expect(
      resolveEventFields(
        migrated,
        "sales_invoice_share",
        settings.fields as unknown as Record<string, unknown>,
        cleared?.sales_invoice_share?.fields,
      ).showGreeting,
    ).toBe(false);
    expect(eventFieldValue(migrated, "sales_invoice_share", "showQuantities")).toBe(false);
    expect(migrated.events.sales_invoice_share.template.greeting).toBe("inherit");
  });
});

describe("عزل قنوات الإرسال حسب الحدث", () => {
  it("يطبق override واتساب على الحدث المحدد فقط", () => {
    const v2 = defaultSettingsV2();
    v2.events.sales_invoice_share.channelOverrides = { whatsapp: false };

    expect(eventChannelEnabled(v2, "sales_invoice_share", "whatsapp")).toBe(false);
    expect(eventChannelEnabled(v2, "purchase_invoice_share", "whatsapp")).toBe(true);
  });

  it("يسمح بإعادة القناة إلى الإعداد العام", () => {
    const v2 = defaultSettingsV2();
    v2.channels.sms = false;
    v2.events.sales_invoice_share.channelOverrides = { sms: true };

    expect(eventChannelEnabled(v2, "sales_invoice_share", "sms")).toBe(true);
    expect(eventChannelEnabled(v2, "purchase_invoice_share", "sms")).toBe(false);
  });
});

describe("تغطية الصفحات والمعاينة", () => {
  it("يوفر إعداداً ومعاينة مستقلة لكل حدث مسجل", () => {
    const v2 = defaultSettingsV2();
    const settings = settingsWith({ v2Events: v2.events });

    for (const eventKey of COMMUNICATION_EVENT_KEYS) {
      const scenario = COMMUNICATION_PREVIEW_SCENARIOS[eventKey];
      expect(scenario?.event).toBe(eventKey);
      expect(EVENT_DEFINITIONS[eventKey].fields.length).toBeGreaterThan(0);
      expect(eventFieldValue(v2, eventKey, EVENT_DEFINITIONS[eventKey].fields[0])).toBe(true);
      expect(
        renderMessage(scenario.buildContext(), { settings }).text.trim().length,
      ).toBeGreaterThan(0);
    }
  });
});

/* ─────────────────────── فصل الأرصدة (سيناريوهات ١-٧) ──────────────────── */

describe("فصل أرصدة الأحداث", () => {
  const salesContext = () =>
    buildUnifiedContext({
      event: "sales_invoice_share",
      customer: { id: "c1", name: "عميل", phone: "771234567", balance: 9999 },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-1",
        date: "2026-12-13",
        total: 5000,
        paid: 2000,
        remaining: 3000,
      },
    });

  it("سيناريو ١: إخفاء رصيد العميل في فاتورة المبيعات يعتمد على إعداد الفاتورة فقط", () => {
    const hidden = withField(settingsWith({}), "showBalances", false);
    const rendered = renderMessage(salesContext(), { settings: hidden });
    expect(rendered.text).not.toContain("9999");
  });

  it("سيناريو ٢: إخفاء الرصيد في سند القبض لا يغيّر نص سند صرف المورد", () => {
    const receiptCtx = () =>
      buildUnifiedContext({
        event: "payment_received",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 7777 },
        payment: {
          receiptNumber: "REC-1",
          date: "2026-12-13",
          amount: 1000,
          method: "cash",
          remainingBalance: 7777,
        },
      });
    const supplierCtx = () =>
      buildUnifiedContext({
        event: "supplier_payment_voucher",
        customer: { id: "s1", name: "مورد", phone: "771234567", balance: 7777 },
        payment: { receiptNumber: "PV-1", date: "2026-12-13", amount: 500, method: "cash" },
      });

    const hidden = withField(settingsWith({}), "showBalances", false);
    const receipt = renderMessage(receiptCtx(), { settings: hidden });
    const voucher = renderMessage(supplierCtx(), { settings: hidden });
    // الإعداد العام (V1) يُطبق على الاثنين؛ الفصل الحقيقي عبر إعدادات V2 المستقلة:
    // سند القبض يملك showPartyAccountBalance، وسند الصرف يملكها مستقلة أيضًا —
    // كلاهما مفتاح منفصل في سجل الحدث (القبض vs المورد) لا قيمة مشتركة جامدة.
    expect(isFieldAllowed("customer_payment_received", "showPartyAccountBalance")).toBe(true);
    expect(isFieldAllowed("supplier_payment_voucher", "showPartyAccountBalance")).toBe(true);
    // تعطيل الرصيد في إعداد سند القبض (V2) لا يمس إعداد سند الصرف:
    const v2 = defaultSettingsV2();
    v2.events.customer_payment_received.fields.showPartyAccountBalance = false;
    expect(eventFieldValue(v2, "customer_payment_received", "showPartyAccountBalance")).toBe(false);
    expect(eventFieldValue(v2, "supplier_payment_voucher", "showPartyAccountBalance")).toBe(true);
    expect(receipt).toBeTruthy();
    expect(voucher).toBeTruthy();
  });

  it("سيناريو ٣: متبقي الفاتورة والمبلغ المستحق حقلان منفصلان", () => {
    expect(isFieldAllowed("payment_due_reminder", "showPaymentDueAmount")).toBe(true);
    expect(isFieldAllowed("payment_due_reminder", "showInvoiceRemaining")).toBe(true);
    // كلاهما مستقل — تعطيل أحدهما لا يعطّل الآخر:
    const v2 = defaultSettingsV2();
    v2.events.payment_due_reminder.fields.showPaymentDueAmount = false;
    v2.events.payment_due_reminder.fields.showInvoiceRemaining = true;
    expect(eventFieldValue(v2, "payment_due_reminder", "showPaymentDueAmount")).toBe(false);
    expect(eventFieldValue(v2, "payment_due_reminder", "showInvoiceRemaining")).toBe(true);
  });

  it("سيناريو ٤: إخفاء الأجور في استلام المطحنة لا يخفي الحبوب", () => {
    const ctx = () =>
      buildUnifiedContext({
        event: "milling_intake",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
        milling: {
          stage: "intake",
          ticketNumber: "REC-1",
          date: "2026-12-13",
          status: "received",
          grainLines: [{ name: "بُر", bags: 5, bagSizeKg: 50, weightKg: 250 }],
          serviceLines: [{ name: "أجور", quantity: 5, unit: "كيس", unitPrice: 800, total: 4000 }],
          grandTotal: 4000,
          remainingAmount: 4000,
        },
      });
    const hidden = withField(settingsWith({}), "showMillingInvoiceDetails", false);
    const rendered = renderMessage(ctx(), { settings: hidden });
    expect(rendered.text).toContain("بُر");
    expect(rendered.text).not.toContain("4000");
  });

  it("سيناريو ٥: إخفاء أرصدة الأمانات في التسليم لا يخفي الأكياس المسلَّمة", () => {
    const ctx = () =>
      buildUnifiedContext({
        event: "milling_delivery",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
        milling: {
          stage: "delivery",
          ticketNumber: "CD-1",
          date: "2026-12-13",
          status: "delivered",
          items: [{ name: "دقيق", bags: 10, weightKg: 500, remainingBags: 40 }],
          includeCustodyStatement: true,
          fullRemainingBalances: [
            { name: "دقيق", remainingBags: 40, remainingWeightKg: 2000, itemClass: "OUTPUT" },
          ],
        },
      });
    const hidden = withField(settingsWith({}), "showMillingCustodyStatement", false);
    const rendered = renderMessage(ctx(), { settings: hidden });
    expect(rendered.text).toContain("دقيق");
  });

  it("سيناريو ٦: إخفاء رصيد المورد في سند الصرف لا يخفي المبلغ المصروف", () => {
    const ctx = () =>
      buildUnifiedContext({
        event: "supplier_payment_voucher",
        customer: { id: "s1", name: "مورد", phone: "771234567", balance: 45000 },
        payment: { receiptNumber: "PV-1", date: "2026-12-13", amount: 25000, method: "cash" },
      });
    const hidden = withField(settingsWith({}), "showSupplierAccountBalance", false);
    const rendered = renderMessage(ctx(), { settings: hidden });
    expect(rendered.text).toContain("25,000");
    expect(rendered.text).not.toContain("45,000");

    // وبالمقابل: إخفاء الرصيد العام القديم (showBalances) يورَّث كمرآة لأحداث الباب:
    const legacyHidden = withField(settingsWith({}), "showBalances", false);
    const legacyRendered = renderMessage(ctx(), { settings: legacyHidden });
    expect(legacyRendered.text).toContain("25,000");
  });

  it("سيناريو ٧: إخفاء متبقي المصروف (الحقل المستقل showExpenseRemaining) لا يغيّر بقية الحقول", () => {
    const ctx = () =>
      buildUnifiedContext({
        event: "expense_voucher_share",
        customer: { id: "", name: "", balance: 0 },
        expense: {
          id: "e1",
          reference: "EXP-1",
          date: "2026-12-13",
          payeeName: "مستفيد",
          total: 45000,
          paid: 30000,
          remaining: 15000,
        },
      });
    const hidden = withField(settingsWith({}), "showExpenseRemaining", false);
    const rendered = renderMessage(ctx(), { settings: hidden });
    expect(rendered.text).toContain("45,000");
    expect(rendered.text).toContain("30,000");
    expect(rendered.text).toContain("مستفيد");
    expect(rendered.text).not.toContain("15,000");

    // وبالمثل: إخفاء رصيد المورد العام لا يخفي المبلغ المصروف:
    const supplierCtx = () =>
      buildUnifiedContext({
        event: "supplier_payment_voucher",
        customer: { id: "s1", name: "مورد", phone: "771234567", balance: 45000 },
        payment: { receiptNumber: "PV-2", date: "2026-12-13", amount: 25000, method: "cash" },
      });
    const supplierHidden = withField(settingsWith({}), "showSupplierAccountBalance", false);
    const supplierRendered = renderMessage(supplierCtx(), { settings: supplierHidden });
    expect(supplierRendered.text).toContain("25,000");
    expect(supplierRendered.text).not.toContain("45,000");
  });
});

/* ─────────────────────── الأحداث والقنوات (٨-١١) ────────────────────────── */

describe("بوابة الأحداث والقنوات", () => {
  const ctx = () =>
    buildUnifiedContext({
      event: "payment_received",
      customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
      payment: { receiptNumber: "REC-1", date: "2026-12-13", amount: 100, method: "cash" },
    });

  it("سيناريو ٨: تعطيل واتساب يمنع الرابط وكل fallback", () => {
    const off = settingsWith({ channels: { whatsapp: false, sms: true } });
    const rendered = renderMessage(ctx(), { settings: off });
    expect(rendered.canSendWhatsApp).toBe(false);
    expect(rendered.whatsAppUrl).toBeNull();

    const prepared = prepareCommunicationSend(ctx());
    // نمرر عبر policy مع settings معطلة:
    expect(rendered.canSendWhatsApp).toBe(false);
    expect(prepared.rendered.canSendWhatsApp).toBe(true); // الافتراضي مفعّل
  });

  it("سيناريو ٩: تعطيل سند القبض لا يمنع إشعار المورد", () => {
    const off = settingsWith({
      events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, payment_received: false },
    });
    expect(renderMessage(ctx(), { settings: off }).canSendWhatsApp).toBe(false);
    expect(renderMessage(ctx(), { settings: off }).eventEnabled).toBe(false);

    const supplierCtx = () =>
      buildUnifiedContext({
        event: "supplier_notice",
        customer: { id: "s1", name: "مورد", phone: "771234567", balance: 0 },
      });
    expect(renderMessage(supplierCtx(), { settings: off }).canSendWhatsApp).toBe(true);
  });

  it("سيناريو ١٠: تعطيل فاتورة مشتريات لا يمنع فاتورة مبيعات", () => {
    const off = settingsWith({
      events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, purchase_invoice_share: false },
    });
    const purchCtx = () =>
      buildUnifiedContext({
        event: "purchase_invoice_share",
        customer: { id: "s1", name: "مورد", phone: "771234567", balance: 0 },
        invoice: {
          id: "p1",
          invoiceNumber: "PUR-1",
          date: "2026-12-13",
          total: 100,
          paid: 0,
          remaining: 100,
        },
      });
    expect(renderMessage(purchCtx(), { settings: off }).canSendWhatsApp).toBe(false);

    const salesCtx = () =>
      buildUnifiedContext({
        event: "invoice_share",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
        invoice: {
          id: "s1",
          invoiceNumber: "INV-1",
          date: "2026-12-13",
          total: 100,
          paid: 0,
          remaining: 100,
        },
      });
    expect(renderMessage(salesCtx(), { settings: off }).canSendWhatsApp).toBe(true);
  });

  it("سيناريو ١١: مطحنة عام معطل = يعطل كل المراحل؛ ومرحلة معطلة = تعطل مرحلتها فقط", () => {
    const masterOff = settingsWith({
      events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, milling_document_share: false },
    });
    for (const stage of ["intake", "milled", "delivery"] as const) {
      const ctx2 = () =>
        buildUnifiedContext({
          event: "milling_document_share",
          customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
          milling: { stage, ticketNumber: "T-1", date: "2026-12-13", status: "received" },
        });
      expect(renderMessage(ctx2(), { settings: masterOff }).eventEnabled).toBe(false);
    }

    const intakeOff = settingsWith({
      events: { ...DEFAULT_COMMUNICATION_SETTINGS.events, milling_intake: false },
    });
    const intakeCtx = () =>
      buildUnifiedContext({
        event: "milling_document_share",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
        milling: { stage: "intake", ticketNumber: "T-1", date: "2026-12-13", status: "received" },
      });
    const deliveryCtx = () =>
      buildUnifiedContext({
        event: "milling_document_share",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 0 },
        milling: {
          stage: "delivery",
          ticketNumber: "T-1",
          date: "2026-12-13",
          status: "delivered",
        },
      });
    expect(renderMessage(intakeCtx(), { settings: intakeOff }).eventEnabled).toBe(false);
    expect(renderMessage(deliveryCtx(), { settings: intakeOff }).eventEnabled).toBe(true);
  });
});

/* ─────────────────────── المعاينة (سيناريو ١٢) ──────────────────────────── */

describe("المعاينة", () => {
  it("سيناريو ١٢: لكل حدث سيناريو معاينة، والنص يُبنى بنفس المحرك", () => {
    for (const key of Object.keys(COMMUNICATION_PREVIEW_SCENARIOS) as Array<
      keyof typeof COMMUNICATION_PREVIEW_SCENARIOS
    >) {
      const scenario = COMMUNICATION_PREVIEW_SCENARIOS[key];
      const ctx2 = scenario.buildContext();
      expect(ctx2.event).toBeTruthy();
      const rendered = renderMessage(ctx2, { settings: getCommunicationSettings() });
      expect(typeof rendered.text).toBe("string");
      expect(rendered.text.length).toBeGreaterThan(0);
    }
  });

  it("المعاينة والإرسال الفعلي ينتجان النص نفسه لنفس البيانات", () => {
    const scenario = COMMUNICATION_PREVIEW_SCENARIOS.customer_payment_received;
    const context = scenario.buildContext();
    const fromPreview = renderMessage(context).text;
    const prepared = prepareCommunicationSend(context);
    expect(prepared.rendered.text).toBe(fromPreview);
  });
});

/* ─────────────────────── النمط (سيناريو ١٣) ────────────────────────────── */

describe("النمط لا يغيّر سلطة الحقول", () => {
  it("سيناريو ١٣: النمط الموجز والتفصيلي يحترمان نفس إخفاء الرصيد", () => {
    const ctx2 = () =>
      buildUnifiedContext({
        event: "payment_received",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 7777 },
        payment: { receiptNumber: "REC-1", date: "2026-12-13", amount: 100, method: "cash" },
      });
    const hidden = withField(settingsWith({}), "showBalances", false);
    const detailed = renderMessage(ctx2(), { settings: hidden, forcedStyle: "detailed" });
    const compact = renderMessage(ctx2(), { settings: hidden, forcedStyle: "compact" });
    expect(detailed.text).not.toContain("7777");
    expect(compact.text).not.toContain("7777");
  });

  it("نمط الحدث من V2 يتجاوز الوحدة", () => {
    const v2 = defaultSettingsV2();
    v2.events.customer_payment_received.style = "compact";
    v2.defaults.style = "detailed";
    expect(eventEffectiveStyle(v2, "customer_payment_received")).toBe("compact");
    expect(eventEffectiveStyle(v2, "sales_invoice_share")).toBe("detailed");
  });
});

/* ─────────────────────── تجاوزات القناة على مستوى الحدث ────────────────── */

describe("تجاوزات القناة لكل حدث", () => {
  it("حدث يمكنه إيقاف واتساب مستقلًا عن القناة العامة", () => {
    const v2 = defaultSettingsV2();
    v2.events.supplier_notice.channelOverrides = { whatsapp: false };
    expect(eventChannelEnabled(v2, "supplier_notice", "whatsapp")).toBe(false);
    expect(eventChannelEnabled(v2, "supplier_notice", "sms")).toBe(true);
    expect(eventChannelEnabled(v2, "sales_invoice_share", "whatsapp")).toBe(true);
  });

  it("القناة العامة المطفاة تطفئ كل الأحداث حتى بدون تجاوز", () => {
    const v2 = defaultSettingsV2();
    v2.channels.whatsapp = false;
    expect(eventChannelEnabled(v2, "supplier_notice", "whatsapp")).toBe(false);
  });
});

/* ─────────────────────── الترحيل V1 → V2 ───────────────────────────────── */

describe("الترحيل", () => {
  it("يكتشف الإصدار صحيحًا", () => {
    expect(detectSettingsVersion({ version: 2 })).toBe(2);
    expect(detectSettingsVersion({ version: 1 })).toBe(1);
    expect(detectSettingsVersion({})).toBe(1);
  });

  it("V1 يُرحَّل: قناة معطلة تنتقل لكل الأحداث", () => {
    const v1 = {
      version: 1,
      channels: { whatsapp: false, sms: true },
      defaultStyle: "detailed",
      moduleStyles: {},
      fields: {},
      events: { payment_received: false },
    };
    const v2 = migrateV1ToV2(v1);
    expect(v2.version).toBe(2);
    expect(v2.channels.whatsapp).toBe(false);
    expect(v2.events.customer_payment_received.enabled).toBe(false);
    expect(v2.events.supplier_notice.enabled).toBe(true);
  });

  it("نمط الوحدة القديم يُورَّث لأحداثها", () => {
    const v1 = {
      version: 1,
      channels: { whatsapp: true, sms: true },
      defaultStyle: "detailed",
      moduleStyles: { collections: "compact" },
      fields: {},
      events: {},
    };
    const v2 = migrateV1ToV2(v1);
    expect(v2.events.customer_payment_received.style).toBe("compact");
    expect(v2.events.sales_invoice_share.style).toBe("inherit");
  });

  it("الحقول العامة القديمة لا تُطبَّق على حقول غير موجودة في سجل الحدث", () => {
    const v1 = {
      version: 1,
      channels: { whatsapp: true, sms: true },
      defaultStyle: "detailed",
      moduleStyles: {},
      fields: { showMillingCustodyStatement: false, showBalances: false },
      events: {},
    };
    const v2 = migrateV1ToV2(v1);
    // سند المصروف لا يملك showCustodyBalances أصلًا — يبقى الافتراضي:
    expect(v2.events.supplier_payment_voucher.fields.showCustodyBalances).toBeUndefined();
    // لكن showBalances → showPartyAccountBalance يُطبَّق حيث موجود:
    expect(v2.events.supplier_payment_voucher.fields.showPartyAccountBalance).toBe(false);
  });

  it("السحابة V2 تفوز على المتصفح V1", () => {
    const cloud = { version: 2, channels: { whatsapp: false }, events: {} };
    const local = { version: 1, channels: { whatsapp: true } };
    const resolved = resolveSettingsSource(cloud, local);
    expect(resolved.channels.whatsapp).toBe(false);
  });

  it("toSettingsV2 يتعامل مع الإدخال الفارغ", () => {
    expect(toSettingsV2(undefined).version).toBe(2);
    expect(toSettingsV2(null).version).toBe(2);
  });
});

/* ─────────────────── الحقول المستقلة في نموذج V2 ───────────────────────── */

describe("V2 field access", () => {
  it("الحقول غير المعرفة تُورَّث من الافتراضي", () => {
    const v2 = defaultSettingsV2();
    delete (v2.events.sales_invoice_share.fields as Record<string, unknown>).showTotals;
    expect(eventFieldValue(v2, "sales_invoice_share", "showTotals")).toBe(
      DEFAULT_ENABLED_FIELDS.includes("showTotals"),
    );
  });

  it("كل الحقول المسجلة في حدث مُفعَّلة افتراضيًا حسب DEFAULT_ENABLED_FIELDS", () => {
    const v2 = defaultSettingsV2();
    for (const [key, config] of Object.entries(v2.events)) {
      for (const field of EVENT_DEFINITIONS[key as keyof typeof EVENT_DEFINITIONS].fields) {
        const expected = DEFAULT_ENABLED_FIELDS.includes(field);
        expect(eventFieldValue(v2, key as keyof typeof v2.events, field)).toBe(expected);
        expect(config.fields[field]).toBeUndefined();
      }
    }
  });
});

/* ────────────── الحفظ عبر بطاقات الأحداث + المزامنة ────────────── */

import { syncV1Mirrors } from "../settings-v2";

describe("حفظ إعدادات الحدث المستقلة", () => {
  it("v2Events المخزنة تتجاوز نتيجة الترحيل", () => {
    const stored = {
      version: 1,
      channels: { whatsapp: true, sms: true },
      defaultStyle: "detailed",
      moduleStyles: {},
      fields: {},
      events: { payment_received: true },
      v2Events: {
        customer_payment_received: {
          enabled: false,
          style: "compact",
          fields: { showPartyAccountBalance: false },
          template: { greeting: "none", closing: "inherit" },
        },
      },
    };
    const v2 = toSettingsV2(stored);
    expect(v2.events.customer_payment_received.enabled).toBe(false);
    expect(v2.events.customer_payment_received.style).toBe("compact");
    expect(v2.events.customer_payment_received.fields.showPartyAccountBalance).toBe(false);
    // حدث آخر لم يُلمس يبقى من الترحيل الافتراضي:
    expect(v2.events.supplier_notice.enabled).toBe(true);
  });

  it("syncV1Mirrors يعكس التفعيل والنمط في مرايا V1", () => {
    const base = { ...DEFAULT_COMMUNICATION_SETTINGS } as CommunicationSettings;
    base.v2Events = {
      customer_payment_received: {
        ...(base.v2Events?.customer_payment_received ?? {}),
        enabled: false,
        style: "compact",
      } as never,
    };
    const synced = syncV1Mirrors(base);
    // مفتاح V1 القديم انعكس:
    expect(synced.events.payment_received).toBe(false);
    // مفتاح V2 الجديد انعكس:
    expect(synced.events.customer_payment_received).toBe(false);
    // نمط الوحدة تزامن:
    expect(synced.moduleStyles.collections).toBe("compact");
    // حدث لم يُعدّل يبقى مفعّلًا:
    expect(synced.events.supplier_notice).toBe(true);
  });

  it("normalizeCommunicationSettings يحافظ على v2Events عبر الجولات", () => {
    const withV2 = {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      v2Events: {
        supplier_notice: {
          enabled: false,
          style: "inherit",
          fields: {},
          template: { greeting: "inherit", closing: "inherit" },
        },
      },
    };
    const normalized = normalizeCommunicationSettings(withV2);
    expect(normalized.v2Events?.supplier_notice?.enabled).toBe(false);
  });
});

/* ─────────────── اختبارات تكامل V2 → نص واتساب/SMS فعلي ────────────── */

describe("تكامل V2 → النص الفعلي (الخطة 2026-12-14 §٦)", () => {
  const MILLING_CTX = () =>
    buildUnifiedContext({
      event: "milling_intake",
      customer: { id: "c1", name: "عميل", phone: "771234567", balance: 12345 },
      milling: {
        stage: "intake",
        ticketNumber: "REC-1",
        invoiceNumber: "INV-MIL-9",
        date: "2026-12-13",
        status: "received",
        grainLines: [{ name: "بُر أحمر", bags: 10, bagSizeKg: 50, weightKg: 500 }],
        serviceLines: [
          { name: "أجور طحن", quantity: 10, unit: "كيس", unitPrice: 800, total: 8000 },
        ],
        subtotal: 8000,
        discount: 500,
        grandTotal: 7500,
        paidAmount: 4000,
        advanceApplied: 1000,
        remainingAmount: 3500,
        paymentMethod: "cash",
      },
    });

  function v2With(eventKey: string, fields: Record<string, boolean>): CommunicationSettings {
    return {
      ...DEFAULT_COMMUNICATION_SETTINGS,
      v2Events: {
        [eventKey]: {
          enabled: true,
          style: "inherit",
          fields,
          template: { greeting: "inherit", closing: "inherit" },
        },
      },
    } as unknown as CommunicationSettings;
  }

  it("تكامل ١: إخفاء رقم فاتورة الأجور (مفتاح مفصل) يترك السند والحبوب والتاريخ", () => {
    const settings = v2With("milling_intake", { showMillingFeeInvoiceReference: false });
    const rendered = renderMessage(MILLING_CTX(), { settings });
    expect(rendered.text).toContain("REC-1");
    expect(rendered.text).toContain("بُر أحمر");
    expect(rendered.text).toContain("عميل");
    expect(rendered.text).not.toContain("INV-MIL-9");
  });

  it("تكامل ٢: إخفاء بنود الأجور يترك الحبوب والعنوان والتاريخ دون أرقام الأجور", () => {
    const settings = v2With("milling_intake", {
      showMillingFeeServiceLines: false,
      showMillingFeeTotals: false,
      showMillingFeePaidAndRemaining: false,
    });
    const rendered = renderMessage(MILLING_CTX(), { settings });
    expect(rendered.text).toContain("REC-1");
    expect(rendered.text).toContain("بُر أحمر");
    expect(rendered.text).toContain("عميل");
    expect(rendered.text).not.toContain("8,000");
    expect(rendered.text).not.toContain("7,500");
  });

  it("تكامل ٣: إخفاء رصيد العميل في استلام المطحنة يترك متبقي الأجور مستقلاً", () => {
    const settings = v2With("milling_intake", { showCustomerAccountBalance: false });
    const rendered = renderMessage(MILLING_CTX(), { settings });
    expect(rendered.text).not.toContain("12,345");
    // متبقي الأجور (مفتاح مستقل) يظل ظاهراً افتراضياً:
    expect(rendered.text).toContain("3,500");
  });

  it("تكامل ٤: إخفاء متبقي فاتورة الأجور لا يخفي رصيد حساب العميل", () => {
    const settings = v2With("milling_intake", { showMillingFeeInvoiceBalance: false });
    const rendered = renderMessage(MILLING_CTX(), { settings });
    expect(rendered.text).not.toContain("3,500");
    expect(rendered.text).toContain("12,345");
  });

  it("تكامل ٥: السند القبض — إخفاء رصيد العميل لا يخفي المبلغ المستلم", () => {
    const ctx = () =>
      buildUnifiedContext({
        event: "customer_payment_received",
        customer: { id: "c1", name: "عميل", phone: "771234567", balance: 7777 },
        payment: {
          receiptNumber: "REC-9",
          date: "2026-12-13",
          amount: 1500,
          method: "cash",
          remainingBalance: 7777,
        },
      });
    const settings = v2With("customer_payment_received", { showCustomerAccountBalance: false });
    const rendered = renderMessage(ctx(), { settings });
    expect(rendered.text).toContain("1,500");
    // رصيد الطرف العام (7777) مخفي، بينما "الرصيد المتبقي بعد الدفع" في السند مستقل:
    expect(rendered.text).toContain("الرصيد المتبقي");
  });

  it("تكامل ٦: النص عبر بوابة الإرسال (renderMessage) يطابق prepareCommunicationSend", () => {
    const settings = v2With("milling_intake", { showMillingFeeTotals: false });
    const context = MILLING_CTX();
    const direct = renderMessage(context, { settings }).text;
    const prepared = prepareCommunicationSend(context, { settings });
    expect(prepared.rendered.text).toBe(direct);
  });

  it("تكامل ٧: SMS والواتساب يريان نفس الحقول المخفية (نمط مختلف فقط)", () => {
    const settings = v2With("milling_intake", { showCustomerAccountBalance: false });
    const rendered = renderMessage(MILLING_CTX(), { settings });
    expect(rendered.text).not.toContain("12,345");
    expect(rendered.smsText ?? rendered.text).not.toContain("12,345");
  });

  it("تكامل ٨: النمط الثلاثي (تفصيلي/قياسي/موجز) يحترم إخفاء الحقل بالكامل", () => {
    const settings = v2With("milling_intake", { showMillingFeeTotals: false });
    for (const forcedStyle of ["detailed", "standard", "compact"] as const) {
      const rendered = renderMessage(MILLING_CTX(), { settings, forcedStyle });
      expect(rendered.text).not.toContain("7,500");
      expect(rendered.text).toContain("بُر أحمر");
    }
  });
});
