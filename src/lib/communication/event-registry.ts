/**
 * Event & Field Registry — Market-Hub ERP Communication V2
 *
 * مصدر الحقيقة الوحيد لأنواع أحداث الرسائل والحقول المسموح بها لكل حدث.
 * لا يجوز لأي شاشة استخدام مفتاح حدث غير مسجّل هنا.
 *
 * يعتمد عليه:
 * - نموذج الإعدادات V2 (settings.ts)
 * - محرك القوالب (template-engine.ts)
 * - واجهة الإعدادات (communication-section.tsx)
 * - سجل سيناريوهات المعاينة (preview-scenarios.ts)
 */

import type { MessageLanguage, MessageStyle } from "./types";

/* ─────────────────────────────── Event keys ─────────────────────────────── */

/** مفاتيح أحداث الرسائل الرسمية (نفس مفاتيح V1 — لا ترحيل مفتاح مطلوب). */
export const COMMUNICATION_EVENT_KEYS = [
  "sales_invoice_created",
  "sales_invoice_share",
  "purchase_invoice_share",
  "customer_payment_received",
  "supplier_payment_voucher",
  "expense_voucher_share",
  "milling_intake",
  "milling_processing",
  "milling_delivery",
  "milling_document_share",
  "payment_request",
  "debt_reminder",
  "payment_due_reminder",
  "customer_statement_share",
  "supplier_notice",
  "general_customer_notice",
  "payroll_payment",
  "employee_payment",
] as const;

export type CommunicationEventKey = (typeof COMMUNICATION_EVENT_KEYS)[number];

/** عائلة القالب البصرية التي تشترك فيها الأحداث المتشابهة. */
export type CommunicationTemplateKey =
  | "sales_invoice"
  | "purchase_invoice"
  | "customer_payment"
  | "supplier_payment"
  | "expense_voucher"
  | "customer_account"
  | "milling_document"
  | "general_notice"
  | "payroll_payment"
  | "employee_payment";

/**
 * يثبت أن الصفحات المتشابهة تستخدم عائلة قالب واحدة، مع بقاء إعدادات الحدث
 * وحقوله وقنواته مستقلة.
 */
export const EVENT_TEMPLATE_KEYS: Record<CommunicationEventKey, CommunicationTemplateKey> = {
  sales_invoice_created: "sales_invoice",
  sales_invoice_share: "sales_invoice",
  purchase_invoice_share: "purchase_invoice",
  customer_payment_received: "customer_payment",
  supplier_payment_voucher: "supplier_payment",
  expense_voucher_share: "expense_voucher",
  milling_intake: "milling_document",
  milling_processing: "milling_document",
  milling_delivery: "milling_document",
  milling_document_share: "milling_document",
  payment_request: "customer_account",
  debt_reminder: "customer_account",
  payment_due_reminder: "customer_account",
  customer_statement_share: "customer_account",
  supplier_notice: "customer_account",
  general_customer_notice: "general_notice",
  payroll_payment: "payroll_payment",
  employee_payment: "employee_payment",
};

export function getCommunicationTemplateKey(eventKey: string): CommunicationTemplateKey {
  return EVENT_TEMPLATE_KEYS[canonicalEventKey(eventKey)] ?? "general_notice";
}

/** خريطة المفاتيح القديمة (V1) إلى المفاتيح الرسمية (V2). */
export const EVENT_KEY_MIGRATION: Record<string, CommunicationEventKey> = {
  invoice_created: "sales_invoice_created",
  invoice_share: "sales_invoice_share",
  payment_received: "customer_payment_received",
  statement_share: "customer_statement_share",
};

/** تُعيد مفتاح الحدث الرسمي لأي مفتاح قديم أو جديد. */
export function canonicalEventKey(key: string): CommunicationEventKey {
  return EVENT_KEY_MIGRATION[key] ?? (key as CommunicationEventKey);
}

/* ─────────────────────────────── Field keys ─────────────────────────────── */

/** مفاتيح الحقول الممكنة داخل إعداد حدث. كل رصيد له مفتاح مستقل. */
export const COMMUNICATION_FIELD_KEYS = [
  // الهوية
  "showPartyName",
  "showReference",
  "showDate",
  "showCompanyHeader",
  "showCompanyPhone",
  "showGreeting",
  "showClosing",
  // الحالة وطريقة الدفع
  "showPaymentStatus",
  "showPaymentMethod",
  // المبالغ العامة
  "showTotals",
  "showPaidAmount",
  // أرصدة مستقلة — لا مفاتيح جامدة
  "showInvoiceRemaining", // متبقي الفاتورة
  "showPartyAccountBalance", // رصيد العميل أو المورد العام (حسب الحدث)
  "showPaymentRemainingBalance", // الرصيد المتبقي بعد الدفع في سند القبض
  "showPaymentDueAmount", // المبلغ المستحق في تذكير الاستحقاق
  "showStatementClosingBalance", // الرصيد الختامي في الكشف
  "showExpenseRemaining", // متبقي المصروف
  "showMillingFeesDue", // مستحق أجور المطحنة
  "showCustodyBalances", // أرصدة الأمانات (أكياس/كجم)
  "showNegativeCustodyBalances",
  "showCustomerAccountBalance", // رصيد حساب العميل العام
  "showSupplierAccountBalance", // رصيد حساب المورد العام
  "showInvoiceRemainingBalance", // متبقي الفاتورة (مرادف مقسم)
  "showPaymentRemaining", // المدفوع في السند
  // أجور المطحنة — مفصولة إلى عناصر مستقلة (خطة 2026-12-14 §٢.١)
  "showMillingFeeInvoiceReference",
  "showMillingFeeServiceLines",
  "showMillingFeeTotals",
  "showMillingFeePaidAndRemaining",
  "showMillingFeePaymentMethod",
  "showMillingFeeStatus",
  "showMillingAdvanceApplied",
  "showMillingFeeInvoiceBalance",
  // الأصناف والكميات
  "showItems",
  "showQuantities",
  "showItemPrices",
  // خاصة بالمطحنة
  "showMillingInvoiceDetails",
  "showGrainLines",
] as const;

export type CommunicationFieldKey = (typeof COMMUNICATION_FIELD_KEYS)[number];

/** أسماء الحقول كما تظهر للمستخدم. */
export const FIELD_LABELS: Record<CommunicationFieldKey, { ar: string; en: string }> = {
  showPartyName: { ar: "اسم الجهة", en: "Party name" },
  showReference: { ar: "رقم المرجع", en: "Reference no." },
  showDate: { ar: "التاريخ", en: "Date" },
  showCompanyHeader: { ar: "ترويسة المنشأة", en: "Company header" },
  showCompanyPhone: { ar: "هاتف المنشأة", en: "Company phone" },
  showGreeting: { ar: "التحية", en: "Greeting" },
  showClosing: { ar: "الخاتمة", en: "Closing" },
  showPaymentStatus: { ar: "حالة السداد", en: "Payment status" },
  showPaymentMethod: { ar: "طريقة الدفع", en: "Payment method" },
  showTotals: { ar: "الإجمالي", en: "Total" },
  showPaidAmount: { ar: "المبلغ المدفوع", en: "Paid amount" },
  showInvoiceRemaining: { ar: "المتبقي على الفاتورة", en: "Invoice remaining" },
  showPartyAccountBalance: { ar: "رصيد الطرف العام", en: "Party account balance" },
  showPaymentRemainingBalance: { ar: "الرصيد المتبقي بعد الدفع", en: "Balance after payment" },
  showPaymentDueAmount: { ar: "المبلغ المستحق الآن", en: "Amount due now" },
  showStatementClosingBalance: { ar: "الرصيد الختامي", en: "Closing balance" },
  showExpenseRemaining: { ar: "المتبقي على المصروف", en: "Expense remaining" },
  showMillingFeesDue: { ar: "مستحق أجور المطحنة", en: "Milling fees due" },
  showCustodyBalances: { ar: "أرصدة الأمانات", en: "Custody balances" },
  showNegativeCustodyBalances: { ar: "إظهار الأرصدة السالبة", en: "Negative balances" },
  showItems: { ar: "الأصناف", en: "Items" },
  showQuantities: { ar: "الكميات", en: "Quantities" },
  showItemPrices: { ar: "أسعار الأصناف", en: "Item prices" },
  showMillingInvoiceDetails: { ar: "تفاصيل فاتورة الأجور (كلها)", en: "Fee invoice details (all)" },
  showGrainLines: { ar: "بنود الحبوب", en: "Grain lines" },
  // مفصولة
  showMillingFeeInvoiceReference: { ar: "رقم فاتورة الأجور", en: "Fee invoice ref" },
  showMillingFeeServiceLines: { ar: "بنود الأجور", en: "Fee service lines" },
  showMillingFeeTotals: { ar: "إجمالي الأجور والخصم", en: "Fee totals & discount" },
  showMillingFeePaidAndRemaining: { ar: "مدفوع/متبقي الأجور", en: "Fee paid & remaining" },
  showMillingFeePaymentMethod: { ar: "طريقة دفع الأجور", en: "Fee payment method" },
  showMillingFeeStatus: { ar: "حالة سداد الأجور", en: "Fee payment status" },
  showMillingAdvanceApplied: { ar: "المخصوم من الرصيد الدائن", en: "Advance applied" },
  showMillingFeeInvoiceBalance: { ar: "متبقي فاتورة الأجور", en: "Fee invoice balance" },
  showCustomerAccountBalance: { ar: "رصيد حساب العميل العام", en: "Customer account balance" },
  showSupplierAccountBalance: { ar: "رصيد حساب المورد العام", en: "Supplier account balance" },
  showInvoiceRemainingBalance: { ar: "متبقي الفاتورة", en: "Invoice remaining balance" },
  showPaymentRemaining: { ar: "المدفوع في السند", en: "Paid in receipt" },
};

/* ──────────────────────── Event × Field matrix ──────────────────────────── */

export interface EventDefinition {
  key: CommunicationEventKey;
  ar: string;
  en: string;
  /** الوحدة الافتراضية (نمط توريث). */
  defaultStyle: MessageStyle | "inherit";
  /** الحقول المتاحة في هذا الحدث فقط — لا تُعرض حقول أخرى في واجهته ولا تُقرأ في مولّده. */
  fields: readonly CommunicationFieldKey[];
}

const IDENTITY_FIELDS = [
  "showPartyName",
  "showReference",
  "showDate",
  "showCompanyHeader",
  "showCompanyPhone",
  "showGreeting",
  "showClosing",
] as const;

const MONEY_FIELDS = ["showTotals", "showPaidAmount"] as const;

/** كل الحقول الافتراضية المفعّلة عند الترحيل من V1. */
export const DEFAULT_ENABLED_FIELDS: readonly CommunicationFieldKey[] = [
  ...IDENTITY_FIELDS,
  ...MONEY_FIELDS,
  "showPaymentStatus",
  "showPaymentMethod",
  "showInvoiceRemaining",
  "showPartyAccountBalance",
  "showPaymentRemainingBalance",
  "showPaymentDueAmount",
  "showStatementClosingBalance",
  "showExpenseRemaining",
  "showMillingFeesDue",
  "showCustodyBalances",
  "showNegativeCustodyBalances",
  "showMillingFeeInvoiceReference",
  "showMillingFeeServiceLines",
  "showMillingFeeTotals",
  "showMillingFeePaidAndRemaining",
  "showMillingFeePaymentMethod",
  "showMillingFeeStatus",
  "showMillingAdvanceApplied",
  "showMillingFeeInvoiceBalance",
  "showCustomerAccountBalance",
  "showSupplierAccountBalance",
  "showInvoiceRemainingBalance",
  "showPaymentRemaining",
  "showItems",
  "showQuantities",
  "showItemPrices",
  "showMillingInvoiceDetails",
  "showGrainLines",
] as const;

export const EVENT_DEFINITIONS: Record<CommunicationEventKey, EventDefinition> = {
  sales_invoice_created: {
    key: "sales_invoice_created",
    ar: "إصدار فاتورة مبيعات",
    en: "Sales invoice issued",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentStatus",
      "showPaymentMethod",
      "showInvoiceRemaining",
      "showPartyAccountBalance",
      "showItems",
      "showQuantities",
      "showItemPrices",
    ],
  },
  sales_invoice_share: {
    key: "sales_invoice_share",
    ar: "مشاركة فاتورة مبيعات",
    en: "Sales invoice share",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentStatus",
      "showPaymentMethod",
      "showInvoiceRemaining",
      "showPartyAccountBalance",
      "showItems",
      "showQuantities",
      "showItemPrices",
    ],
  },
  purchase_invoice_share: {
    key: "purchase_invoice_share",
    ar: "فاتورة مشتريات",
    en: "Purchase invoice",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentStatus",
      "showPaymentMethod",
      "showInvoiceRemaining",
      "showPartyAccountBalance",
      "showItems",
      "showQuantities",
      "showItemPrices",
    ],
  },
  customer_payment_received: {
    key: "customer_payment_received",
    ar: "سند قبض عميل",
    en: "Customer payment receipt",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentMethod",
      "showPaymentRemainingBalance",
      "showPaymentRemaining",
      "showPartyAccountBalance",
      "showCustomerAccountBalance",
    ],
  },
  supplier_payment_voucher: {
    key: "supplier_payment_voucher",
    ar: "سند صرف مورد",
    en: "Supplier payment voucher",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentMethod",
      "showPartyAccountBalance",
      "showSupplierAccountBalance",
    ],
  },
  expense_voucher_share: {
    key: "expense_voucher_share",
    ar: "سند مصروف",
    en: "Expense voucher",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, ...MONEY_FIELDS, "showPaymentMethod", "showExpenseRemaining"],
  },
  milling_intake: {
    key: "milling_intake",
    ar: "استلام الحبوب والأجور",
    en: "Grain intake & fees",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentMethod",
      "showMillingFeesDue",
      "showPartyAccountBalance",
      "showCustomerAccountBalance",
      "showGrainLines",
      "showQuantities",
      "showItemPrices",
      // حقول الأجور المفصولة (خطة 2026-12-14 §٢.١ + §٣):
      "showMillingInvoiceDetails", // مفتاح جامد للتوافق — يفعل/يعطل كل أجزاء الأجور معًا
      "showMillingFeeInvoiceReference",
      "showMillingFeeServiceLines",
      "showMillingFeeTotals",
      "showMillingFeePaidAndRemaining",
      "showMillingFeePaymentMethod",
      "showMillingFeeStatus",
      "showMillingAdvanceApplied",
      "showMillingFeeInvoiceBalance",
      "showItems",
    ],
  },
  milling_processing: {
    key: "milling_processing",
    ar: "تشغيل وطحن الحبوب",
    en: "Milling processing",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPartyAccountBalance",
      "showGrainLines",
      "showQuantities",
    ],
  },
  milling_delivery: {
    key: "milling_delivery",
    ar: "تسليم الحبوب والنواتج",
    en: "Grain & output delivery",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      "showPartyAccountBalance",
      "showCustodyBalances",
      "showNegativeCustodyBalances",
      "showQuantities",
    ],
  },
  milling_document_share: {
    key: "milling_document_share",
    ar: "سندات المطحنة (عام)",
    en: "Milling documents (master)",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentMethod",
      "showMillingFeesDue",
      "showPartyAccountBalance",
      "showCustomerAccountBalance",
      "showGrainLines",
      "showQuantities",
      "showItemPrices",
      "showMillingInvoiceDetails",
      "showMillingFeeInvoiceReference",
      "showMillingFeeServiceLines",
      "showMillingFeeTotals",
      "showMillingFeePaidAndRemaining",
      "showMillingFeePaymentMethod",
      "showMillingFeeStatus",
      "showMillingAdvanceApplied",
      "showMillingFeeInvoiceBalance",
      "showCustodyBalances",
      "showNegativeCustodyBalances",
      "showCustomerAccountBalance",
      "showItems",
    ],
  },
  payment_request: {
    key: "payment_request",
    ar: "طلب سداد",
    en: "Payment request",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, ...MONEY_FIELDS, "showInvoiceRemaining"],
  },
  debt_reminder: {
    key: "debt_reminder",
    ar: "تذكير بالرصيد",
    en: "Balance reminder",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showInvoiceRemaining",
      "showPartyAccountBalance",
    ],
  },
  payment_due_reminder: {
    key: "payment_due_reminder",
    ar: "تذكير موعد استحقاق",
    en: "Due date reminder",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      ...MONEY_FIELDS,
      "showPaymentDueAmount",
      "showInvoiceRemaining",
      "showPartyAccountBalance",
    ],
  },
  customer_statement_share: {
    key: "customer_statement_share",
    ar: "كشف حساب",
    en: "Account statement",
    defaultStyle: "inherit",
    fields: [
      ...IDENTITY_FIELDS,
      "showStatementClosingBalance",
      "showPartyAccountBalance",
      "showItems",
    ],
  },
  supplier_notice: {
    key: "supplier_notice",
    ar: "إشعار حساب المورد",
    en: "Supplier notice",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, "showPartyAccountBalance"],
  },
  general_customer_notice: {
    key: "general_customer_notice",
    ar: "رسالة عامة للعميل",
    en: "General notice",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, "showPartyAccountBalance"],
  },
  payroll_payment: {
    key: "payroll_payment",
    ar: "صرف الرواتب",
    en: "Payroll payment",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, ...MONEY_FIELDS, "showPaymentMethod"],
  },
  employee_payment: {
    key: "employee_payment",
    ar: "سندات الموظفين (سحب · مكافأة · خصم)",
    en: "Employee vouchers (advance · bonus · deduction)",
    defaultStyle: "inherit",
    fields: [...IDENTITY_FIELDS, ...MONEY_FIELDS, "showPaymentMethod"],
  },
};

/** تُعيد الحقول المتاحة لحدث معيّن. */
function eventFields(key: CommunicationEventKey): readonly CommunicationFieldKey[] {
  return EVENT_DEFINITIONS[key]?.fields ?? [];
}

/** هل الحقل متاح قانونيًا في هذا الحدث؟ */
export function isFieldAllowed(key: CommunicationEventKey, field: CommunicationFieldKey): boolean {
  return eventFields(key).includes(field);
}

/** تسمية الحدث باللغة المطلوبة. */
function eventLabel(key: CommunicationEventKey, language: MessageLanguage): string {
  const def = EVENT_DEFINITIONS[key];
  if (!def) return key;
  return language === "ar" ? def.ar : def.en;
}
