import { money } from "@/lib/format";
import { getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { paymentMethodLabel, toCatalogId } from "@/lib/payments/payment-methods";
import type { PaymentMethodOverrides } from "@/lib/payments/payment-methods";
import type {
  CommunicationEventType,
  MessageLanguage,
  MessageStyle,
  UnifiedCommunicationContext,
} from "./types";
import type { CommunicationSettings } from "./settings";
import { resolveEventStyle } from "./template-engine";
import { resolveEventFields } from "./settings-v2";
import { toSettingsV2 } from "./migrations";
import { canonicalEventKey } from "./event-registry";

/**
 * نوع الحقول الممتد: كل مفتاح مسجل في سجل الحدث + مرايا V1.
 * يُستخدم في جسر الحقول داخل هذا الملف فقط.
 */
type ExtendedMessageFields = Record<string, boolean>;

/**
 * Keep the formatter's legacy field names synchronized with the V2 names.
 * The settings UI uses `showTotals`, while older formatter branches still
 * read `showPrices`; without this bridge a disabled V2 total could reappear.
 */
function applyCanonicalFieldAliases(fields: ExtendedMessageFields): ExtendedMessageFields {
  const aliases: Record<string, string> = {
    showPartyName: "showCustomerName",
    showReference: "showReferences",
    showDate: "showDates",
    showCompanyHeader: "showCompanyName",
    showPaymentMethod: "showPaymentMethods",
    showTotals: "showPrices",
    showItems: "showInvoiceItems",
    showInvoiceRemaining: "showInvoiceRemainingBalance",
    showPaymentRemaining: "showPaymentRemaining",
  };

  for (const [canonical, legacy] of Object.entries(aliases)) {
    if (typeof fields[canonical] === "boolean") fields[legacy] = fields[canonical];
  }
  return fields;
}

const SEPARATOR_LINE = "━━━━━━━━━━━━━━━";

const safeLine = (value: unknown): string =>
  String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();

function localizedCustomText(value: string, language: MessageLanguage, fallback: string): string {
  const text = value.trim();
  if (!text) return fallback;
  const containsArabic = /[\u0600-\u06ff]/.test(text);
  const containsLatin = /[A-Za-z]/.test(text);
  if (
    (language === "en" && containsArabic) ||
    (language === "ar" && containsLatin && !containsArabic)
  ) {
    return fallback;
  }
  return text;
}

function localizedTemplateText(
  value: string,
  mode: "inherit" | "none" | "custom" | undefined,
  language: MessageLanguage,
  fallback: string,
): string {
  if (mode === "none") return "";
  return localizedCustomText(value, language, fallback);
}

/**
 * نصوص حالة السداد الموحّدة لكل الرسائل (مبيعات، مشتريات، أجور الطحن…).
 * عبارات تُفهم من أول قراءة بدل «جزئي» أو «تم الاستلام».
 */
const PAYMENT_STATUS_TEXT = {
  ar: {
    paid: "✅ مسددة بالكامل",
    paidFromCredit: "✅ مسددة بالكامل من رصيدكم الدائن",
    partial: "🟡 سُدِّد جزء منها والباقي آجل",
    unpaid: "🔴 آجلة — لم يُسدَّد منها شيء بعد",
  },
  en: {
    paid: "✅ Fully paid",
    paidFromCredit: "✅ Fully settled from your credit balance",
    partial: "🟡 Partly paid, the rest is on credit",
    unpaid: "🔴 On credit — nothing paid yet",
  },
} as const;

/** عنوان سطر الحالة في الرسائل. */
const PAYMENT_STATUS_LABEL = { ar: "حالة السداد", en: "Payment status" } as const;

/**
 * يستنتج حالة السداد من المبالغ نفسها (الإجمالي/المدفوع/المتبقي) لا من حقل
 * الحالة المخزّن، فتطابق الرسالة الأرقام المعروضة فيها دائماً.
 * يرجع null إن لم تكن هناك مبالغ يُبنى عليها (يُستخدم حقل الحالة عندها).
 */
export function describePaymentStatus(
  input: {
    total?: number | null;
    paid?: number | null;
    remaining?: number | null;
    advanceApplied?: number | null;
  },
  language: MessageLanguage,
): string | null {
  const total = Number(input.total ?? 0);
  if (!(total > 0)) return null;
  const paidKnown = input.paid != null && Number.isFinite(Number(input.paid));
  const remainingKnown = input.remaining != null && Number.isFinite(Number(input.remaining));
  // لا مبالغ سداد إطلاقاً = الحالة غير معروفة؛ لا نستنتج «مسددة» من صفر افتراضي.
  if (!paidKnown && !remainingKnown) return null;
  const paid = paidKnown ? Number(input.paid) : Math.max(0, total - Number(input.remaining));
  let remaining = remainingKnown ? Number(input.remaining) : Math.max(0, total - paid);
  // المتبقي لا يقل أبداً عمّا لم يغطه المدفوع: «المدفوع 0 + المتبقي 0» من إجمالي 5,000
  // تناقض في البيانات الممرّرة، والحكم للمدفوع الفعلي لا لصفر افتراضي في المتبقي.
  if (paidKnown) remaining = Math.max(remaining, total - paid);
  const advance = Number(input.advanceApplied ?? 0);
  const t = PAYMENT_STATUS_TEXT[language === "en" ? "en" : "ar"];
  if (remaining <= 0.005) {
    return advance > 0 && paid - advance <= 0.005 ? t.paidFromCredit : t.paid;
  }
  return paid > 0.005 ? t.partial : t.unpaid;
}

export function translateStatusToArabic(status: unknown): string {
  if (!status) return "";
  const s = String(status).trim().toLowerCase();
  const map: Record<string, string> = {
    paid: PAYMENT_STATUS_TEXT.ar.paid,
    completed: PAYMENT_STATUS_TEXT.ar.paid,
    full: PAYMENT_STATUS_TEXT.ar.paid,
    fully_paid: PAYMENT_STATUS_TEXT.ar.paid,
    partial: PAYMENT_STATUS_TEXT.ar.partial,
    partially_paid: PAYMENT_STATUS_TEXT.ar.partial,
    partially: PAYMENT_STATUS_TEXT.ar.partial,
    unpaid: PAYMENT_STATUS_TEXT.ar.unpaid,
    credit: PAYMENT_STATUS_TEXT.ar.unpaid,
    pending: "بانتظار السداد",
    due: "مستحق السداد",
    overdue: "متأخر السداد",
    cancelled: "ملغي",
    void: "ملغي",
    draft: "مسودة",
    received: "تم الاستلام",
    processed: "تم الطحن والمعالجة",
    delivered: "تم التسليم",
    intake: "استلام الحبوب",
    milled: "تم الطحن",
  };
  return map[s] || String(status);
}

function translateStatusToEnglish(status: unknown): string {
  if (!status) return "";
  const raw = String(status).trim();
  const code = raw.toLowerCase();
  if (["paid", "completed", "full", "fully_paid"].includes(code))
    return PAYMENT_STATUS_TEXT.en.paid;
  if (["partial", "partially_paid", "partially"].includes(code))
    return PAYMENT_STATUS_TEXT.en.partial;
  if (["unpaid", "credit"].includes(code)) return PAYMENT_STATUS_TEXT.en.unpaid;
  const statusMap: Record<string, string> = {
    [PAYMENT_STATUS_TEXT.ar.paid]: PAYMENT_STATUS_TEXT.en.paid,
    [PAYMENT_STATUS_TEXT.ar.paidFromCredit]: PAYMENT_STATUS_TEXT.en.paidFromCredit,
    [PAYMENT_STATUS_TEXT.ar.partial]: PAYMENT_STATUS_TEXT.en.partial,
    [PAYMENT_STATUS_TEXT.ar.unpaid]: PAYMENT_STATUS_TEXT.en.unpaid,
    "مدفوع بالكامل": "Paid in full",
    "مدفوع جزئياً": "Partially paid",
    "مدفوع جزئيًا": "Partially paid",
    "غير مدفوع (آجل)": "Unpaid (credit)",
    "آجل / غير مدفوع": "Unpaid (credit)",
    آجل: "Unpaid (credit)",
    "معلق / غير مدفوع": "Pending / unpaid",
    "مستحق السداد": "Due",
    "متأخر السداد": "Overdue",
    ملغي: "Cancelled",
    مسودة: "Draft",
    "تم الاستلام": "Received",
    "تم الطحن والمعالجة": "Milled and processed",
    "تم التسليم": "Delivered",
    "استلام الحبوب": "Grain intake",
    "تم الطحن": "Milled",
    جزئي: "Partial",
    مكتمل: "Paid",
    مدفوع: "Paid",
  };
  return statusMap[raw] || raw;
}

export function translatePaymentMethodToArabic(
  method: unknown,
  overrides?: PaymentMethodOverrides,
): string {
  if (!method) return "";
  const raw = String(method).trim();
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, "_");
  const aliases: Record<string, string> = {
    cash: "cash",
    cash_on_hand: "cash",
    نقداً: "cash",
    نقدا: "cash",
    نقدًا: "cash",
    نقدي: "cash",
    "بنك الكريمي": "kuraimi_bank",
    "بنك اليمن الدولي": "yemen_kuwait_bank",
    جوالي: "jawali",
    جيب: "jaib",
    فلوسك: "floosak",
    "ون كاش": "one_cash",
    bank: "bank_transfer",
    transfer: "bank_transfer",
    bank_transfer: "bank_transfer",
    تحويل: "bank_transfer",
    حوالة: "bank_transfer",
    "تحويل بنكي": "bank_transfer",
    card: "card",
    network: "card",
    شبكة: "card",
    بطاقة: "card",
    "شبكة / بطاقة": "card",
    cheque: "cheque",
    check: "cheque",
    شيك: "cheque",
    credit: "credit",
    receivable: "credit",
    آجل: "credit",
    اجل: "credit",
    "آجل على الحساب": "credit",
    mobile_money: "mobile_money",
    wallet: "mobile_money",
    "محفظة إلكترونية": "mobile_money",
    split: "split",
    "دفع بأكثر من طريقة": "split",
  };
  const canonicalValue = aliases[raw] || aliases[normalized] || normalized;
  const label = paymentMethodLabel(canonicalValue, "ar", overrides);
  return label === canonicalValue && /^[a-z0-9_]+$/i.test(label) ? "طريقة دفع أخرى" : label;
}

export function translatePaymentMethodForLanguage(
  method: unknown,
  language: MessageLanguage,
  overrides?: PaymentMethodOverrides,
  methodId?: string | null,
): string {
  if (!method) return "";
  const raw = String(method).trim();
  if (methodId) return paymentMethodLabel(methodId, language, overrides);
  if (language === "ar") return translatePaymentMethodToArabic(raw, overrides);

  const aliases: Record<string, string> = {
    نقداً: "cash",
    نقدا: "cash",
    نقدًا: "cash",
    نقدي: "cash",
    "بنك الكريمي": "kuraimi_bank",
    "بنك اليمن الدولي": "yemen_kuwait_bank",
    جوالي: "jawali",
    جيب: "jaib",
    فلوسك: "floosak",
    "ون كاش": "one_cash",
    bank: "bank_transfer",
    transfer: "bank_transfer",
    network: "card",
    check: "cheque",
    wallet: "mobile_money",
    تحويل: "bank_transfer",
    حوالة: "bank_transfer",
    "تحويل بنكي": "bank_transfer",
    شبكة: "card",
    بطاقة: "card",
    "شبكة / بطاقة": "card",
    شيك: "cheque",
    آجل: "credit",
    اجل: "credit",
    "آجل على الحساب": "credit",
    "محفظة إلكترونية": "mobile_money",
    "دفع بأكثر من طريقة": "split",
  };
  const rawCode = raw.toLowerCase().replace(/[\s-]+/g, "_");
  const canonical = aliases[raw] || toCatalogId(rawCode) || rawCode;
  const label = paymentMethodLabel(canonical, "en", overrides);
  return label === canonical && /^[a-z0-9_]+$/i.test(label) ? "Other payment method" : label;
}

function formatNumericDate(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const yyyy = d.getFullYear();
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  return toSystemDigits(`${yyyy}/${mm}/${dd}`);
}

export function safeFormatDate(value: unknown, _language?: MessageLanguage): string {
  if (!value || String(value).trim() === "Invalid Date" || String(value).trim() === "") {
    return formatNumericDate(new Date());
  }

  const str = String(value).trim();
  const match = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) {
    const yyyy = match[1];
    const mm = match[2].padStart(2, "0");
    const dd = match[3].padStart(2, "0");
    return toSystemDigits(`${yyyy}/${mm}/${dd}`);
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    return str.length > 2 && !str.includes("Invalid") ? str : formatNumericDate(new Date());
  }

  return formatNumericDate(parsed);
}

function number(value: unknown, _language: MessageLanguage): string {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "";
  const formatted = formatAmountNumber(parsed);
  return toSystemDigits(formatted);
}

function amount(value: unknown, currencyCode?: string | null): string {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? money(parsed, currencyCode || undefined) : "";
}

/**
 * مفتاح رصيد الطرف الفعّال للحدث: عميل ← showCustomerAccountBalance،
 * مورد ← showSupplierAccountBalance، وإلا المفتاح العام.
 */
/**
 * بوابة الإخفاء المتسلسل: أي مفتاح في السلسلة = false يُخفي العنصر.
 * تُستخدم لربط حقول الأجور المفصولة بمفاتيحها العامة (الإخفاء الصريح يفوز).
 */
/**
 * مفتاح الحدث الذي تُقرأ منه حقول الرسالة.
 * سندات المطحنة تُشارك عبر الحدث العام «milling_document_share» مع مرحلة السند،
 * فتُقرأ الحقول من إعداد المرحلة (استلام/طحن/تسليم) — كما يفعل محرّك التفعيل —
 * حتى ينعكس إيقاف أي حقل في إعدادات «استلام الحبوب» مثلًا على رسالة الاستلام فعلًا.
 */
function millingStageEventKey(context: UnifiedCommunicationContext): string {
  if (context.event !== "milling_document_share") return context.event;
  const stage = context.milling?.stage;
  if (stage === "intake") return "milling_intake";
  if (stage === "milled") return "milling_processing";
  if (stage === "delivery") return "milling_delivery";
  return context.event;
}

/**
 * الحقول المحفوظة صراحةً للحدث. لمراحل المطحنة: إعداد «سندات المطحنة (عام)»
 * يعمل افتراضيًا، وإعداد المرحلة نفسها يعلوه عند ضبطه.
 */
function storedEventFields(
  settings: CommunicationSettings,
  eventKey: string,
): Partial<Record<string, boolean>> {
  const events = (settings.v2Events ?? {}) as Record<
    string,
    { fields?: Partial<Record<string, boolean>> } | undefined
  >;
  const own = events[eventKey]?.fields ?? {};
  if (
    eventKey === "milling_intake" ||
    eventKey === "milling_processing" ||
    eventKey === "milling_delivery"
  ) {
    return { ...(events.milling_document_share?.fields ?? {}), ...own };
  }
  return own;
}

function gateOn(...keys: Array<boolean | undefined>): boolean {
  for (const k of keys) if (k === false) return false;
  return true;
}

function partyBalanceOn(fields: Record<string, boolean>, event: string): boolean {
  if (event === "supplier_notice" || event === "supplier_payment_voucher") {
    return fields.showSupplierAccountBalance ?? fields.showPartyAccountBalance;
  }
  return fields.showCustomerAccountBalance ?? fields.showPartyAccountBalance;
}

function companyName(context: UnifiedCommunicationContext, language: MessageLanguage): string {
  const name =
    language === "ar"
      ? context.company?.arabicName || context.company?.name
      : context.company?.name;
  const normalized = safeLine(name);
  return language === "en" && /[\u0600-\u06ff]/.test(normalized) ? "" : normalized;
}

function companyPhone(context: UnifiedCommunicationContext): string {
  return safeLine(context.company?.contacts?.find((contact) => Boolean(contact?.trim())));
}

function resolveEffectiveStyle(
  context: UnifiedCommunicationContext,
  settings: CommunicationSettings,
  forcedStyle?: MessageStyle,
): MessageStyle {
  if (forcedStyle) return forcedStyle;
  if (context.style) return context.style;

  if (context.moduleKey) {
    const key = context.moduleKey as keyof CommunicationSettings["moduleStyles"];
    if (settings.moduleStyles[key]) {
      return settings.moduleStyles[key];
    }
  }

  switch (context.event) {
    case "invoice_created":
    case "invoice_share":
      return settings.moduleStyles.pos_sales || settings.defaultStyle;
    case "payment_received":
    case "payment_request":
      return settings.moduleStyles.collections || settings.defaultStyle;
    case "milling_document_share":
    case "milling_intake":
    case "milling_processing":
    case "milling_delivery":
      return settings.moduleStyles.milling_custody || settings.defaultStyle;
    case "debt_reminder":
    case "payment_due_reminder":
    case "statement_share":
      return settings.moduleStyles.debts_statements || settings.defaultStyle;
    case "general_customer_notice":
      return settings.moduleStyles.general_notices || settings.defaultStyle;
    case "purchase_invoice_share":
    case "supplier_notice":
    case "supplier_payment_voucher":
    case "expense_voucher_share":
      return settings.moduleStyles.purchases || settings.defaultStyle;
    case "payroll_payment":
    case "employee_payment":
      return settings.moduleStyles.general_notices || settings.defaultStyle;
    default:
      return settings.defaultStyle || "detailed";
  }
}

interface ResolvedMessageData {
  title: string;
  icon: string;
  documentTypeLabel: string;
  referenceNumber?: string | null;
  /** عنوان سطر المرجع؛ الافتراضي «رقم السند». */
  referenceLabel?: string | null;
  /** عنوان سطر التاريخ؛ الافتراضي «التاريخ». */
  dateLabel?: string | null;
  secondaryReferenceLabel?: string | null;
  secondaryReferenceNumber?: string | null;
  partyLabel?: string | null;
  partyName?: string | null;
  dateStr?: string | null;
  statusStr?: string | null;
  /** عنوان سطر الحالة؛ الافتراضي «حالة السداد». */
  statusLabel?: string | null;
  methodStr?: string | null;
  introduction?: string;
  contentSections: Array<{ title: string; lines: string[] }>;
  financialSummary?: Array<{ label: string; value: string }>;
  accountBalance?: string | null;
  /** عنوان قسم الملخص المالي (نص فقط دون رموز)؛ يُستنتج من الحدث إن غاب. */
  financialTitle?: string | null;
  /** عنوان سطر رصيد الحساب (نص فقط)؛ يُستنتج من الحدث إن غاب. */
  accountBalanceLabel?: string | null;
  compactSummary: string;
}

/**
 * الأحداث القانونية (V2) التي لها مُولّد مكافئ باسمه القديم. بدون هذا الربط
 * كانت معاينة الإعدادات لفاتورة المبيعات وكشف الحساب تسقط إلى «إشعار للعميل» العام.
 */
const RENDER_EVENT_ALIASES: Record<string, string> = {
  sales_invoice_created: "invoice_created",
  sales_invoice_share: "invoice_share",
  customer_statement_share: "statement_share",
};

function withRenderEventAlias(context: UnifiedCommunicationContext): UnifiedCommunicationContext {
  const alias = RENDER_EVENT_ALIASES[context.event];
  return alias ? ({ ...context, event: alias } as UnifiedCommunicationContext) : context;
}

const isSupplierAccountEvent = (event: string) =>
  event === "supplier_notice" ||
  event === "supplier_payment_voucher" ||
  event === "purchase_invoice_share";

/** رصيد المورد مع اتجاهه: موجب = مستحق للمورد لدينا، سالب = مستحق على المورد لنا. */
function describeSupplierBalance(
  value: number,
  formatted: (n: number) => string,
  language: MessageLanguage,
): string {
  const ar = language === "ar";
  if (Math.abs(value) < 0.005) return `${formatted(0)} ${ar ? "(الحساب مسدد)" : "(settled)"}`;
  return value > 0
    ? `${formatted(value)} ${ar ? "(مستحق لكم لدينا)" : "(payable to you)"}`
    : `${formatted(Math.abs(value))} ${ar ? "(مستحق عليكم لنا)" : "(due from you)"}`;
}

function formatCountWithoutBagUnit(
  bags: number | null | undefined,
  weightKg: number | null | undefined,
  language: MessageLanguage,
): string | null {
  return formatCustodyBalanceCount(bags, weightKg, language);
}

function formatCustodyBalanceCount(
  bags: number | null | undefined,
  weightKg: number | null | undefined,
  language: MessageLanguage,
): string | null {
  const ar = language === "ar";
  const b = bags != null ? Number(bags) : 0;
  const kg = weightKg != null ? Number(weightKg) : 0;
  const hasBags = Number.isFinite(b) && Math.abs(b) > 0.000001;
  const hasKg = Number.isFinite(kg) && Math.abs(kg) > 0.000001;
  if (hasBags && hasKg) {
    return `${number(b, language)} (${number(kg, language)} ${ar ? "كجم" : "kg"})`;
  }
  if (hasBags) {
    return number(b, language);
  }
  if (hasKg) {
    return `${number(kg, language)} ${ar ? "كجم" : "kg"}`;
  }
  return null;
}

function balancesMatch(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return false;
  const numA = Number(a);
  const numB = Number(b);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return false;
  return Math.abs(numA - numB) <= 0.01;
}

function extractMessageData(
  context: UnifiedCommunicationContext,
  language: MessageLanguage,
  settings: CommunicationSettings,
): ResolvedMessageData {
  const ar = language === "ar";
  /*
   * الحقول الفعلية: إعداد الحدث V2 هو مصدر القرار، والمرايا القديمة
   * تُرَث فقط للحقول غير المعرفة في حدث V2 (الجسر V2 → المولّد).
   */
  const storedV2 = toSettingsV2(settings as unknown);
  const eventKey = canonicalEventKey(millingStageEventKey(context));
  const storedRawFields = storedEventFields(settings, eventKey);
  const fields = applyCanonicalFieldAliases({
    ...settings.fields,
    ...resolveEventFields(
      storedV2,
      eventKey,
      settings.fields as unknown as Record<string, unknown>,
      storedRawFields,
    ),
  } as unknown as ExtendedMessageFields);
  const customer = context.customer;
  const invoice = context.invoice;
  const payment = context.payment;
  const expense = context.expense;
  const statement = context.statement;
  const milling = context.milling;
  const payroll = context.payroll;

  // بند 2.7: تحديد عملة المستند النشط وسعر صرفه (مع السقوط الهادئ للعملة الأساسية للشركة).
  const isPaymentEvent =
    context.event === "payment_received" || context.event === "customer_payment_received";
  const isExpenseEvent = context.event === "expense_voucher_share";
  const isStatementEvent =
    context.event === "statement_share" || context.event === "customer_statement_share";
  const isPayrollEvent =
    context.event === "payroll_payment" || context.event === "employee_payment";
  const isMillingEvent = context.event.startsWith("milling_");

  const baseCurrency = (
    context.baseCurrencyCode ||
    (isPaymentEvent ? payment?.baseCurrencyCode : null) ||
    (isExpenseEvent ? expense?.baseCurrencyCode : null) ||
    (isStatementEvent ? statement?.baseCurrencyCode : null) ||
    (isPayrollEvent ? payroll?.baseCurrencyCode : null) ||
    (isMillingEvent ? milling?.baseCurrencyCode : null) ||
    invoice?.baseCurrencyCode ||
    payment?.baseCurrencyCode ||
    expense?.baseCurrencyCode ||
    statement?.baseCurrencyCode ||
    payroll?.baseCurrencyCode ||
    milling?.baseCurrencyCode ||
    context.company?.currency ||
    getCachedCompanyProfile().currency ||
    "YER"
  )
    .trim()
    .toUpperCase();

  const docCurrency = (
    context.currencyCode ||
    (isPaymentEvent ? payment?.currencyCode : null) ||
    (isExpenseEvent ? expense?.currencyCode : null) ||
    (isStatementEvent ? statement?.currencyCode : null) ||
    (isPayrollEvent ? payroll?.currencyCode : null) ||
    (isMillingEvent ? milling?.currencyCode : null) ||
    invoice?.currencyCode ||
    payment?.currencyCode ||
    expense?.currencyCode ||
    statement?.currencyCode ||
    payroll?.currencyCode ||
    milling?.currencyCode ||
    baseCurrency
  )
    .trim()
    .toUpperCase();

  const docFxRate = Number(
    context.exchangeRate ??
      (isPaymentEvent ? payment?.exchangeRate : null) ??
      (isExpenseEvent ? expense?.exchangeRate : null) ??
      (isStatementEvent ? statement?.exchangeRate : null) ??
      (isPayrollEvent ? payroll?.exchangeRate : null) ??
      (isMillingEvent ? milling?.exchangeRate : null) ??
      invoice?.exchangeRate ??
      payment?.exchangeRate ??
      expense?.exchangeRate ??
      statement?.exchangeRate ??
      payroll?.exchangeRate ??
      milling?.exchangeRate ??
      0,
  );

  const amount = (value: unknown, currencyOverride?: string | null): string => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "";
    const ccy = (currencyOverride ?? docCurrency).trim().toUpperCase() || baseCurrency;
    return money(parsed, ccy);
  };
  const baseAmount = (value: unknown): string => amount(value, baseCurrency);
  /*
   * رصيد حساب العميل: الموجب مستحق عليه، والسالب رصيد دائن له.
   * «-500 ر.ي» في رسالة العميل تُقرأ كأنها دين أو خطأ؛ فتُكتب صراحة «رصيد دائن لكم».
   * أرصدة الموردين تبقى كما هي (إشارتها مختلفة الدلالة).
   */
  const isSupplierSide =
    context.event === "purchase_invoice_share" ||
    context.event === "supplier_notice" ||
    context.event === "supplier_payment_voucher";
  const partyBalance = (value: unknown): string => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "";
    if (isSupplierSide) return describeSupplierBalance(parsed, (n) => baseAmount(n), language);
    if (parsed < -0.005) {
      return `${baseAmount(Math.abs(parsed))} ${ar ? "(رصيد دائن لكم)" : "(credit in your favor)"}`;
    }
    return baseAmount(parsed);
  };
  const amountWithBase = (value: unknown): string => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "";
    const primary = money(parsed, docCurrency);
    if (
      docCurrency !== baseCurrency &&
      Number.isFinite(docFxRate) &&
      docFxRate > 0 &&
      docFxRate !== 1
    ) {
      const converted = Math.round(parsed * docFxRate * 100) / 100;
      return `${primary} (≈ ${money(converted, baseCurrency)})`;
    }
    return primary;
  };
  const amountWithExchangeRate = (
    value: unknown,
    currencyOverride?: string | null,
    exchangeRateOverride?: number | null,
  ): string => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "";
    const currency = (currencyOverride ?? docCurrency).trim().toUpperCase() || baseCurrency;
    const primary = money(parsed, currency);
    const rate = Number(exchangeRateOverride);
    if (currency !== baseCurrency && Number.isFinite(rate) && rate > 0 && rate !== 1) {
      const converted = Math.round(parsed * rate * 100) / 100;
      return `${primary} (≈ ${money(converted, baseCurrency)})`;
    }
    return primary;
  };

  switch (context.event) {
    case "milling_document_share":
    case "milling_intake":
    case "milling_processing":
    case "milling_delivery": {
      const isDelivery = context.event === "milling_delivery" || milling?.stage === "delivery";
      const isMilled = context.event === "milling_processing" || milling?.stage === "milled";
      /* الأجور انتقلت إلى الطحن: لا يُذكر «الأجور» في عنوان سند الاستلام إلا لسند قديم يحمل أجورًا فعلًا. */
      const intakeHasFees = Number(milling?.grandTotal ?? 0) > 0;

      const title = ar
        ? isDelivery
          ? "سند تسليم الحبوب ونواتج الطحن"
          : isMilled
            ? "سند تشغيل وطحن الحبوب"
            : intakeHasFees
              ? "سند استلام الحبوب وأجور الطحن"
              : "سند استلام الحبوب"
        : isDelivery
          ? "Delivery voucher"
          : isMilled
            ? "Milling processing voucher"
            : intakeHasFees
              ? "Grain intake & milling fees"
              : "Grain intake voucher";

      const icon = isDelivery ? "📄" : isMilled ? "🌾" : "📥";
      const ref = milling?.ticketNumber ?? context.millingDocumentNumber;
      /* الأجور مفصولة: مفتاح جامد يُورِّث، والمفتاح المفصل هو الحاسم عند ضبطه. */
      const showFeeInvoiceRef =
        fields.showMillingFeeInvoiceReference ?? fields.showMillingInvoiceDetails;
      const millingInvoiceNumber =
        !isDelivery &&
        gateOn(fields.showMillingFeeInvoiceReference, fields.showMillingInvoiceDetails)
          ? (milling?.invoiceNumber ??
            (invoice?.invoiceNumber && invoice.invoiceNumber !== ref
              ? invoice.invoiceNumber
              : null))
          : null;
      const secondaryReferenceLabel =
        millingInvoiceNumber && millingInvoiceNumber !== ref
          ? ar
            ? "رقم فاتورة الأجور"
            : "Fee invoice no."
          : null;
      const secondaryReferenceNumber =
        millingInvoiceNumber && millingInvoiceNumber !== ref ? millingInvoiceNumber : null;
      const dateVal = safeFormatDate(milling?.date ?? invoice?.date, language);
      /* «حالة الدفع» في الرسالة تعني حالة سداد الأجور، لا مرحلة المستند.
         الأجور مفصولة: إخفاؤها لا يمس الحبوب ولا عنوان السند ولا التاريخ. */
      const showFeeTotals = gateOn(
        fields.showMillingFeeTotals,
        fields.showTotals ?? fields.showPrices,
        fields.showMillingInvoiceDetails,
      );
      const showFeeLines = gateOn(
        fields.showMillingFeeServiceLines,
        fields.showItems ?? fields.showInvoiceItems,
        fields.showMillingInvoiceDetails,
      );
      const hasFeeData = !isDelivery && Number(milling?.grandTotal ?? 0) > 0;
      const hasFees = hasFeeData;
      /* المدفوع/المتبقي يُوفّقان مع الإجمالي: غياب المتبقي لا يعني صفراً (أي «مسددة»)،
         ومتبقٍ صفري مع مدفوع لا يغطي الإجمالي تناقض يُصحَّح من المدفوع الفعلي. */
      const feeTotal = Number(milling?.grandTotal ?? 0);
      const feePaidKnown =
        milling?.paidAmount != null && Number.isFinite(Number(milling.paidAmount));
      const feeRemainingKnown =
        milling?.remainingAmount != null && Number.isFinite(Number(milling.remainingAmount));
      const feePaid = feePaidKnown
        ? Number(milling?.paidAmount)
        : feeRemainingKnown
          ? Math.max(0, feeTotal - Number(milling?.remainingAmount))
          : 0;
      const feeRemaining = feeRemainingKnown
        ? Math.max(Number(milling?.remainingAmount), feePaidKnown ? feeTotal - feePaid : 0, 0)
        : Math.max(0, Math.round((feeTotal - feePaid) * 100) / 100);
      const feeSettlementKnown = feePaidKnown || feeRemainingKnown;
      const lifecycleStatus = milling?.status ?? context.millingStatus;
      const showFeeStatus = gateOn(fields.showMillingFeeStatus, showFeeTotals);
      const statusStr =
        hasFeeData && showFeeStatus && feeSettlementKnown
          ? describePaymentStatus(
              {
                total: milling?.grandTotal,
                paid: feePaid,
                remaining: feeRemaining,
                advanceApplied: milling?.advanceApplied,
              },
              language,
            )
          : !hasFeeData && lifecycleStatus
            ? ar
              ? translateStatusToArabic(lifecycleStatus)
              : translateStatusToEnglish(lifecycleStatus)
            : null;
      // بلا أجور (سند تسليم) تكون الحالة حالة المستند لا حالة السداد.
      const statusLabel = hasFees ? null : ar ? "حالة المستند" : "Document status";
      const showFeeMethod = gateOn(fields.showMillingFeePaymentMethod, showFeeTotals);
      const methodStr =
        hasFeeData && showFeeMethod && milling?.paymentMethod
          ? translatePaymentMethodForLanguage(
              milling.paymentMethod,
              language,
              context.paymentMethodOverrides,
              milling.paymentMethodId,
            )
          : null;

      const itemsLines: string[] = [];
      if (fields.showQuantities) {
        if (isDelivery) {
          (milling?.items ?? []).forEach((item) => {
            const countText = formatCountWithoutBagUnit(item.bags, item.weightKg, language);
            const name = safeLine(item.name) || (ar ? "الناتج المسلّم" : "Delivered output");
            itemsLines.push(`• ${name}: ${countText || (ar ? "تم التسليم" : "Delivered")}`);
          });
        } else {
          if (milling?.grainLines?.length) {
            milling.grainLines.forEach((g) => {
              const countText = formatCountWithoutBagUnit(g.bags, g.weightKg, language);
              itemsLines.push(
                `• ${safeLine(g.name) || (ar ? "حبوب" : "Grain")}: ${countText || (ar ? "تم الاستلام" : "Received")}`,
              );
            });
          } else if (milling?.grainType || milling?.bagCount != null) {
            const countText = formatCountWithoutBagUnit(
              milling.bagCount,
              milling.totalWeightKg,
              language,
            );
            itemsLines.push(
              `• ${safeLine(milling.grainType) || (ar ? "حبوب" : "Grain")}: ${countText || (ar ? "تم الاستلام" : "Received")}`,
            );
          } else if (milling?.items?.length) {
            milling.items.forEach((item) => {
              const countText = formatCountWithoutBagUnit(item.bags, item.weightKg, language);
              itemsLines.push(
                `• ${safeLine(item.name) || (ar ? "حبوب" : "Grain")}: ${countText || (ar ? "تم الاستلام" : "Received")}`,
              );
            });
          }
        }
      }

      const contentSections: Array<{ title: string; lines: string[] }> = [];
      if (itemsLines.length) {
        contentSections.push({
          title: isDelivery
            ? ar
              ? "📦 *النواتج المسلمة:*"
              : "📦 *Delivered outputs:*"
            : isMilled
              ? ar
                ? "🌾 *نواتج الطحن الجاهزة:*"
                : "🌾 *Milled outputs:*"
              : ar
                ? "🌾 *الحبوب المستلمة:*"
                : "🌾 *Received grain:*",
          lines: itemsLines,
        });
      }

      // بنود الأجور — نفس منطق أصناف فاتورة المبيعات: الكمية حسب «عرض الكميات»،
      // وسعر الوحدة وإجمالي البند حسب «أسعار الأصناف» (منفصل عن إجمالي الفاتورة).
      if (hasFeeData && showFeeLines && milling?.serviceLines?.length) {
        const serviceLines = milling.serviceLines.map((line) => {
          const name = safeLine(line.name) || (ar ? "أجور الطحن" : "Milling fee");
          const isMillingFee = /أجور\s*(?:الطحن|طحن(?:\s*وتجهيز)?)|milling\s*fee/i.test(name);
          const rawUnit = safeLine(line.unit);
          const unit = isMillingFee
            ? /\bkg\b|كجم|كغ|كيلو|kilogram/i.test(rawUnit)
              ? ar
                ? "كجم"
                : "kg"
              : ""
            : rawUnit;
          const qty =
            fields.showQuantities && line.quantity != null && Number(line.quantity) > 0
              ? `${number(line.quantity, language)}${unit ? ` ${unit}` : ""}`
              : "";
          const unitPrice =
            fields.showItemPrices && line.unitPrice != null && Number(line.unitPrice) > 0
              ? amount(line.unitPrice)
              : "";
          const lineTotal = fields.showItemPrices && line.total != null ? amount(line.total) : "";
          const qtyPrice = qty && unitPrice ? `${qty} × ${unitPrice}` : qty || unitPrice;
          const details = [qtyPrice, lineTotal && qtyPrice ? `= ${lineTotal}` : lineTotal]
            .filter(Boolean)
            .join(" ");
          return `• ${name}${details ? `: ${details}` : ""}`;
        });
        contentSections.push({
          title: ar ? "🧾 *بنود الأجور:*" : "🧾 *Service charges:*",
          lines: serviceLines,
        });
      }

      // مواد التعبئة المفوترة: بنود أصناف حقيقية في الفاتورة (كمية × سعر = إجمالي).
      const fmtLine = (
        line: {
          name: string;
          quantity?: number | null;
          unit?: string | null;
          unitPrice?: number | null;
          total?: number | null;
        },
        fallback: string,
      ) => {
        const name = safeLine(line.name) || fallback;
        const unit = safeLine(line.unit);
        const qty =
          fields.showQuantities && line.quantity != null && Number(line.quantity) > 0
            ? `${number(line.quantity, language)}${unit ? ` ${unit}` : ""}`
            : "";
        const unitPrice =
          fields.showItemPrices && line.unitPrice != null && Number(line.unitPrice) > 0
            ? amount(line.unitPrice)
            : "";
        const lineTotal = fields.showItemPrices && line.total != null ? amount(line.total) : "";
        const qtyPrice = qty && unitPrice ? `${qty} × ${unitPrice}` : qty || unitPrice;
        const details = [qtyPrice, lineTotal && qtyPrice ? `= ${lineTotal}` : lineTotal]
          .filter(Boolean)
          .join(" ");
        return `• ${name}${details ? `: ${details}` : ""}`;
      };
      if (hasFeeData && showFeeLines && milling?.packagingLines?.length) {
        contentSections.push({
          title: ar ? "🛍️ *مواد التعبئة:*" : "🛍️ *Packaging materials:*",
          lines: milling.packagingLines.map((l) => fmtLine(l, ar ? "أكياس" : "Bags")),
        });
      }
      if (hasFeeData && showFeeLines && milling?.inKindLines?.length) {
        contentSections.push({
          title: ar
            ? "🔁 *أكياس مستلمة منكم (تُخصم من الفاتورة):*"
            : "🔁 *Bags received from you (credited):*",
          lines: milling.inKindLines.map((l) => fmtLine(l, ar ? "أكياس" : "Bags")),
        });
      }

      const shouldIncludeCustodyStatement =
        (milling?.includeCustodyStatement ?? true) &&
        fields.showCustodyBalances &&
        milling?.fullRemainingBalances &&
        fields.showQuantities;

      if (shouldIncludeCustodyStatement && milling?.fullRemainingBalances) {
        const visibleBalances = fields.showNegativeCustodyBalances
          ? milling.fullRemainingBalances
          : milling.fullRemainingBalances.filter(
              (b) =>
                Number(b.remainingBags) >= -0.000001 && Number(b.remainingWeightKg) >= -0.000001,
            );

        const custodyLines: string[] = [];
        if (visibleBalances.length === 0) {
          custodyLines.push(
            ar
              ? "• لا توجد أي حبوب أو مطحونات متبقية طرفنا (تم تسليم كامل الرصيد بنجاح)."
              : "• No remaining grains or milled products with us (fully delivered).",
          );
        } else {
          let posBags = 0;
          let posKg = 0;
          let negBags = 0;
          let negKg = 0;
          visibleBalances.forEach((b) => {
            const bags = Number(b.remainingBags) || 0;
            const kg = Number(b.remainingWeightKg) || 0;
            const isNegative = bags < -0.000001 || kg < -0.000001;
            if (isNegative) {
              negBags += bags;
              negKg += kg;
            } else {
              posBags += bags;
              posKg += kg;
            }
            const countText = formatCustodyBalanceCount(bags, kg, language) || "0";
            const negTag = isNegative ? (ar ? " ⚠️ (رصيد بالسالب)" : " ⚠️ (Negative balance)") : "";
            custodyLines.push(`• ${safeLine(b.name)}: ${countText}${negTag}`);
          });
          if (visibleBalances.length > 1) {
            const summaryParts: string[] = [];
            if (posBags > 0.000001 || posKg > 0.000001) {
              const posText = formatCustodyBalanceCount(posBags, posKg, language);
              if (posText) {
                summaryParts.push(`${ar ? "إجمالي المتاح" : "Total available"}: ${posText}`);
              }
            }
            if (negBags < -0.000001 || negKg < -0.000001) {
              const negText = formatCustodyBalanceCount(negBags, negKg, language);
              if (negText) {
                summaryParts.push(`${ar ? "إجمالي السالب" : "Total negative"}: ${negText}`);
              }
            }
            if (summaryParts.length > 0) {
              custodyLines.push(`───────────────\n${summaryParts.join("\n")}`);
            }
          }
        }

        contentSections.push({
          title: ar
            ? "📋 *كشف رصيد الحبوب والمطحونات المتبقي طرفنا:*"
            : "📋 *Remaining stock statement with us:*",
          lines: custodyLines,
        });
      }

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (showFeeTotals && hasFeeData && milling?.grandTotal) {
        const discount = Number(milling.discount ?? 0);
        if (discount > 0 && milling.subtotal != null) {
          financialSummary.push({
            label: ar ? "الأجور قبل الخصم" : "Fees before discount",
            value: amount(milling.subtotal),
          });
          financialSummary.push({
            label: ar ? "الخصم" : "Discount",
            value: `−${amount(discount)}`,
          });
        }
        const hasPackaging = (milling.packagingLines?.length ?? 0) > 0;
        financialSummary.push({
          label: hasPackaging
            ? ar
              ? "إجمالي الفاتورة (أجور + تعبئة)"
              : "Invoice total (fees + packaging)"
            : ar
              ? "إجمالي الأجور"
              : "Total service fees",
          value: amount(milling.grandTotal),
        });
        const inKind = Math.max(0, Number(milling.inKindCredit ?? 0));
        if (inKind > 0) {
          financialSummary.push({
            label: ar ? "قيمة أكياسكم المستلمة" : "Value of your bags",
            value: `−${amount(inKind)}`,
          });
        }
        const showFeePaid = gateOn(fields.showMillingFeePaidAndRemaining, showFeeTotals);
        const showAdvance = fields.showMillingAdvanceApplied ?? fields.showMillingInvoiceDetails;
        const advance = Number(milling.advanceApplied ?? 0);
        if (feeSettlementKnown && showFeePaid) {
          const cash = Math.max(0, Math.round((feePaid - advance - inKind) * 100) / 100);
          if (cash > 0 || (advance <= 0 && inKind <= 0)) {
            financialSummary.push({
              label: ar ? "المدفوع" : "Paid",
              value: amount(cash),
            });
          }
        }
        if (advance > 0 && showAdvance) {
          financialSummary.push({
            label: ar ? "المخصوم من رصيدكم الدائن" : "Applied from your credit",
            value: amount(advance),
          });
        }
        if (gateOn(fields.showMillingFeeInvoiceBalance, showFeePaid) && feeSettlementKnown) {
          financialSummary.push({
            label: ar ? "المتبقي على هذه الفاتورة" : "Invoice balance due",
            value: amount(feeRemaining),
          });
        }
      }

      const customerBalanceMatchesDue = balancesMatch(customer?.balance, feeRemaining);
      const accountBalance =
        gateOn(
          fields.showCustomerAccountBalance,
          fields.showPartyAccountBalance,
          fields.showBalances,
        ) && customer?.balance != null
          ? partyBalance(customer.balance)
          : null;

      const compactSummary = isDelivery
        ? ar
          ? `سند تسليم ${ref ? `رقم ${ref}` : ""} للعميل ${customer?.name || "الكريم"}.${itemsLines.length ? ` ${itemsLines[0].replace(/\n\s+/g, " ")}` : ""}`
          : `Delivery ${ref || ""} for ${customer?.name || "Customer"}.${itemsLines.length ? ` ${itemsLines[0].replace(/\n\s+/g, " ")}` : ""}`
        : ar
          ? `سند استلام ${ref ? `رقم ${ref}` : ""} للعميل ${customer?.name || "الكريم"}.${itemsLines.length ? ` ${itemsLines[0].replace(/\n\s+/g, " ")}` : ""}`
          : `Intake ${ref || ""} for ${customer?.name || "Customer"}.${itemsLines.length ? ` ${itemsLines[0].replace(/\n\s+/g, " ")}` : ""}`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        secondaryReferenceLabel,
        secondaryReferenceNumber,
        dateStr: dateVal,
        statusStr,
        statusLabel,
        methodStr,
        contentSections,
        financialSummary: financialSummary.length ? financialSummary : undefined,
        accountBalance,
        compactSummary,
      };
    }

    case "invoice_created":
    case "invoice_share":
    case "purchase_invoice_share": {
      const isPurchase = context.event === "purchase_invoice_share";
      const title = isPurchase
        ? ar
          ? "فاتورة مشتريات"
          : "Purchase invoice"
        : ar
          ? "فاتورة مبيعات"
          : "Sales invoice";
      const icon = isPurchase ? "📑" : "🧾";
      const ref = invoice?.invoiceNumber;
      const dateVal = safeFormatDate(invoice?.date, language);
      const rawStatus = invoice?.status;
      // لا مبالغ سداد من الشاشة = لا «حالة سداد» ولا «مدفوع/متبقٍ» مستنتجة من أصفار.
      const settlementKnown = invoice?.paymentKnown !== false;
      const statusStr =
        (settlementKnown
          ? describePaymentStatus(
              { total: invoice?.total, paid: invoice?.paid, remaining: invoice?.remaining },
              language,
            )
          : null) ??
        (rawStatus
          ? ar
            ? translateStatusToArabic(rawStatus)
            : translateStatusToEnglish(rawStatus)
          : null);
      const rawMethod = payment?.method;
      const legCount = (invoice?.payments ?? []).filter(
        (leg) => Math.abs(Number(leg.amount)) > 0.005,
      ).length;
      const methodStr =
        legCount > 1
          ? ar
            ? "دفع متعدد"
            : "Split payment"
          : rawMethod
            ? translatePaymentMethodForLanguage(
                rawMethod,
                language,
                context.paymentMethodOverrides,
                payment?.methodId,
              )
            : null;

      const financialSummary: Array<{ label: string; value: string }> = [];
      /*
       * أرجل الدفع بعملاتها الفعلية: `amount` بعملة الفاتورة، و`originalAmount` بعملة
       * الرِّجل. عند وجودها لا يُطبع «المدفوع» بعملة الفاتورة وحدها لدفعة تمت بالدولار.
       */
      const legs = (invoice?.payments ?? []).filter(
        (leg) =>
          Math.abs(Number(leg.amount)) > 0.005 || Math.abs(Number(leg.originalAmount)) > 0.005,
      );
      const legCode = (leg: { currencyCode?: string | null }) =>
        (leg.currencyCode || docCurrency).trim().toUpperCase() || docCurrency;
      const foreignLegs = legs.filter(
        (leg) => legCode(leg) !== docCurrency && Number(leg.originalAmount) > 0,
      );
      const legText = (leg: (typeof legs)[number]): string => {
        const code = legCode(leg);
        if (code === docCurrency) return amountWithBase(leg.amount);
        const rate = Number(leg.exchangeRate);
        const original = money(Number(leg.originalAmount), code);
        const rateStr =
          code !== baseCurrency && Number.isFinite(rate) && rate > 0
            ? ` — ${ar ? "سعر الصرف" : "rate"} 1 ${code} = ${money(rate, baseCurrency)}`
            : "";
        // عند فاتورة بالأساسية يكفي سطر «المدفوع» للمعادل؛ لا يُكرَّر.
        const baseEq =
          (legs.length > 1 || docCurrency !== baseCurrency) &&
          code !== baseCurrency &&
          Number.isFinite(rate) &&
          rate > 0
            ? ` (≈ ${money(Math.round(Number(leg.originalAmount) * rate * 100) / 100, baseCurrency)})`
            : "";
        return `${original}${baseEq}${rateStr}`;
      };
      const paidSummary =
        invoice?.payments !== undefined
          ? amountWithBase(invoice?.paid)
          : isPurchase && payment?.amount != null
            ? amountWithExchangeRate(payment.amount, payment.currencyCode, payment.exchangeRate)
            : amountWithBase(invoice?.paid);
      if (fields.showPrices) {
        if (invoice?.total != null) {
          financialSummary.push({
            label: ar ? "الإجمالي" : "Total",
            value: amountWithBase(invoice.total),
          });
        }
        if (settlementKnown && invoice?.paid != null) {
          financialSummary.push({
            label: ar ? "المدفوع" : "Paid",
            value: paidSummary,
          });
          if (legs.length === 1 && foreignLegs.length === 1) {
            financialSummary.push({
              label: ar ? "دُفع بعملة" : "Paid in",
              value: legText(foreignLegs[0]),
            });
          }
        }
        if (
          settlementKnown &&
          gateOn(fields.showInvoiceRemainingBalance, fields.showBalances) &&
          invoice?.remaining != null
        ) {
          financialSummary.push({
            label: ar ? "المتبقي" : "Balance due",
            value: amountWithBase(invoice.remaining),
          });
        }
      }

      const customerBalanceMatchesDue = balancesMatch(customer?.balance, invoice?.remaining);
      const accountBalance =
        gateOn(
          fields.showCustomerAccountBalance,
          fields.showPartyAccountBalance,
          fields.showBalances,
        ) &&
        customer?.balance != null &&
        !customerBalanceMatchesDue
          ? partyBalance(customer.balance)
          : null;

      const invoiceItems =
        !isPurchase && fields.showInvoiceItems
          ? (invoice?.lines ?? []).map((line) => {
              const quantity = number(line.quantity, language);
              const unit = safeLine(line.unit);
              const lineTotal =
                fields.showItemPrices && line.total != null ? amount(line.total) : "";
              const quantityText = fields.showQuantities
                ? `${quantity}${unit ? ` ${unit}` : ""}`
                : "";
              const details = [quantityText, lineTotal].filter(Boolean).join(" — ");
              return `• ${safeLine(line.name)}${details ? `: ${details}` : ""}`;
            })
          : [];
      const contentSections: Array<{ title: string; lines: string[] }> = invoiceItems.length
        ? [{ title: ar ? "🛒 *الأصناف:*" : "🛒 *Items:*", lines: invoiceItems }]
        : [];
      if (fields.showPrices && settlementKnown && legs.length > 1) {
        contentSections.push({
          title: ar ? "💳 *تفاصيل الدفع:*" : "💳 *Payment details:*",
          lines: legs.map((leg) => {
            const name = translatePaymentMethodForLanguage(
              leg.method,
              language,
              context.paymentMethodOverrides,
              leg.methodId ?? undefined,
            );
            return `• ${safeLine(name)}: ${legText(leg)}`;
          }),
        });
      }

      const compactSummary = ar
        ? `${title} ${ref ? `رقم ${ref}` : ""} ${isPurchase ? "للمورد" : "للعميل"} ${customer?.name || "الكريم"} بقيمة ${amountWithBase(invoice?.total)}${settlementKnown ? ` (المدفوع: ${paidSummary} - المتبقي: ${amountWithBase(invoice?.remaining)}${statusStr ? ` - ${statusStr}` : ""})` : ""}.`
        : `${title} ${ref || ""} for ${isPurchase ? "supplier" : "customer"} ${customer?.name || ""}: Total ${amountWithBase(invoice?.total)}${settlementKnown ? `, Paid ${paidSummary}, Remaining ${amountWithBase(invoice?.remaining)}` : ""}.`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        referenceLabel: ar ? "رقم الفاتورة" : "Invoice no.",
        dateStr: dateVal,
        statusStr,
        methodStr,
        contentSections,
        financialSummary,
        accountBalance,
        partyLabel: isPurchase ? (ar ? "المورد" : "Supplier") : null,
        accountBalanceLabel: isPurchase
          ? ar
            ? "رصيد حسابكم لدينا"
            : "Your account balance with us"
          : null,
        compactSummary,
      };
    }

    case "payment_received":
    case "customer_payment_received": {
      const title = ar ? "سند استلام دفعة (قبض)" : "Payment receipt";
      const icon = "💵";
      const ref = payment?.receiptNumber;
      const dateVal = safeFormatDate(payment?.date, language);
      const rawMethod = payment?.method;
      const methodStr = rawMethod
        ? translatePaymentMethodForLanguage(
            rawMethod,
            language,
            context.paymentMethodOverrides,
            payment?.methodId,
          )
        : null;

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showTotals ?? fields.showPrices) {
        if (payment?.amount != null && (fields.showPaymentRemaining ?? true)) {
          financialSummary.push({
            label: ar ? "المبلغ المستلم" : "Amount received",
            value: amountWithBase(payment.amount),
          });
        }
        if (payment?.invoiceNumber) {
          financialSummary.push({
            label: ar ? "رقم الفاتورة" : "Invoice no.",
            value: payment.invoiceNumber,
          });
        }
        if (
          gateOn(fields.showPaymentRemainingBalance, fields.showBalances) &&
          payment?.remainingBalance != null
        ) {
          financialSummary.push({
            // «الرصيد المتبقي» هنا رصيد السند المستقل — لا يُخفى مع رصيد حساب العميل العام.
            label: ar ? "الرصيد المتبقي على حسابكم" : "Remaining account balance",
            value: partyBalance(payment.remainingBalance),
          });
        }
        if (payment?.notes) {
          financialSummary.push({
            label: ar ? "ملاحظات" : "Notes",
            value: safeLine(payment.notes),
          });
        }
      }

      const paymentBalanceIsDisplayed =
        fields.showPrices &&
        gateOn(fields.showPaymentRemainingBalance, fields.showBalances) &&
        payment?.remainingBalance != null;
      const customerBalanceMatchesDue = balancesMatch(customer?.balance, payment?.remainingBalance);
      const accountBalance =
        gateOn(
          fields.showCustomerAccountBalance,
          fields.showPartyAccountBalance,
          fields.showBalances,
        ) &&
        customer?.balance != null &&
        (!customerBalanceMatchesDue || !paymentBalanceIsDisplayed)
          ? partyBalance(customer.balance)
          : null;

      const compactSummary = ar
        ? `تم استلام دفعة بقيمة ${amountWithBase(payment?.amount)} ${ref ? `(سند: ${ref})` : ""} من ${customer?.name || "العميل"}.${payment?.remainingBalance != null ? ` الرصيد المتبقي على حسابكم: ${partyBalance(payment.remainingBalance)}.` : ""}`
        : `Payment received: ${amountWithBase(payment?.amount)} (Receipt ${ref || ""}) from ${customer?.name || "Customer"}.${payment?.remainingBalance != null ? ` Remaining account balance: ${partyBalance(payment.remainingBalance)}.` : ""}`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        dateStr: dateVal,
        methodStr,
        contentSections: [],
        financialSummary,
        accountBalance,
        compactSummary,
      };
    }

    case "payment_due_reminder": {
      const due = context.dueReminder;
      const days = Number(due?.daysUntilDue ?? 0);
      const isOverdue = days < 0;
      const isToday = days === 0;
      const isMilling = due?.sourceKind === "milling";
      const title = ar
        ? isOverdue
          ? "تذكير بموعد سداد فات أوانه"
          : isToday
            ? "تذكير بموعد السداد اليوم"
            : "تذكير بموعد سداد قريب"
        : isOverdue
          ? "Overdue payment reminder"
          : isToday
            ? "Payment due today"
            : "Upcoming payment reminder";
      const icon = isOverdue ? "⏰" : "🔔";
      const ref = invoice?.invoiceNumber;
      const dueDateText = due?.dueDate ? safeFormatDate(due.dueDate, language) : null;
      const amountDue = Number(due?.amountDue ?? invoice?.remaining ?? 0);
      const docLabel = ar
        ? isMilling
          ? "أجور الطحن"
          : "الفاتورة"
        : isMilling
          ? "milling fees"
          : "invoice";

      const relative = ar
        ? isOverdue
          ? `متأخر ${Math.abs(days)} ${Math.abs(days) === 1 ? "يوم" : Math.abs(days) === 2 ? "يومان" : Math.abs(days) <= 10 ? "أيام" : "يوماً"}`
          : isToday
            ? "اليوم"
            : days === 1
              ? "غداً"
              : `بعد ${days} ${days === 2 ? "يومين" : days <= 10 ? "أيام" : "يوماً"}`
        : isOverdue
          ? `${Math.abs(days)} day(s) overdue`
          : isToday
            ? "today"
            : `in ${days} day(s)`;

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showPrices) {
        financialSummary.push({
          label: ar ? "المبلغ المستحق في الموعد" : "Amount due",
          value: amount(amountDue),
        });
        if (invoice?.total != null) {
          financialSummary.push({
            label: ar ? `إجمالي ${docLabel}` : "Invoice total",
            value: amount(invoice.total),
          });
        }
        if (invoice?.paid != null && Number(invoice.paid) > 0) {
          financialSummary.push({ label: ar ? "المدفوع" : "Paid", value: amount(invoice.paid) });
        }
        if (
          gateOn(fields.showInvoiceRemainingBalance, fields.showBalances) &&
          invoice?.remaining != null &&
          !balancesMatch(invoice.remaining, amountDue)
        ) {
          financialSummary.push({
            label: ar ? "إجمالي المتبقي على الفاتورة" : "Invoice balance",
            value: amount(invoice.remaining),
          });
        }
      }
      if (dueDateText) {
        financialSummary.push({
          label: ar ? "تاريخ الاستحقاق" : "Due date",
          value: `${dueDateText} (${relative})`,
        });
      }

      const accountBalance =
        gateOn(
          fields.showCustomerAccountBalance,
          fields.showPartyAccountBalance,
          fields.showBalances,
        ) &&
        customer?.balance != null &&
        Number(customer.balance) > 0 &&
        !balancesMatch(customer.balance, amountDue) &&
        !balancesMatch(customer.balance, invoice?.remaining)
          ? amount(customer.balance)
          : null;

      const invoiceItems = fields.showInvoiceItems
        ? (invoice?.lines ?? []).map((line) => {
            const quantity = number(line.quantity, language);
            const unit = safeLine(line.unit);
            const lineTotal = fields.showItemPrices && line.total != null ? amount(line.total) : "";
            const quantityText = fields.showQuantities
              ? `${quantity}${unit ? ` ${unit}` : ""}`
              : "";
            const details = [quantityText, lineTotal].filter(Boolean).join(" — ");
            return `• ${safeLine(line.name)}${details ? `: ${details}` : ""}`;
          })
        : [];
      const contentSections = invoiceItems.length
        ? [
            {
              title: ar ? `🧾 *تفاصيل ${docLabel}:*` : "🧾 *Invoice details:*",
              lines: invoiceItems,
            },
          ]
        : [];

      const refText = ref ? (ar ? ` رقم ${ref}` : ` ${ref}`) : "";
      const isFull = due?.mode !== "partial";
      const whatAr = fields.showPrices
        ? isFull
          ? `المبلغ المتبقي ${amount(amountDue)} على ${docLabel}${refText}`
          : `مبلغ ${amount(amountDue)} من المتبقي على ${docLabel}${refText}`
        : `المتبقي على ${docLabel}${refText}`;
      const whatEn = fields.showPrices
        ? `${amount(amountDue)} on ${docLabel}${refText}`
        : `the balance on ${docLabel}${refText}`;
      const introduction = ar
        ? isOverdue
          ? `نذكّركم بلطف أن موعد سداد ${whatAr} كان بتاريخ ${dueDateText ?? "—"}، نرجو التكرم بالسداد أو التواصل معنا لترتيب موعد مناسب.`
          : isToday
            ? `نذكّركم بأن اليوم هو الموعد المتفق عليه لسداد ${whatAr}. شاكرين لكم التزامكم.`
            : `نذكّركم بالموعد المتفق عليه لسداد ${whatAr} بتاريخ ${dueDateText ?? "—"} (${relative}).`
        : isOverdue
          ? `A friendly reminder that ${whatEn} was due on ${dueDateText ?? "—"}. Please settle it or contact us.`
          : isToday
            ? `Today is the agreed date to settle ${whatEn}. Thank you.`
            : `A reminder that ${whatEn} is due on ${dueDateText ?? "—"} (${relative}).`;

      const compactSummary = introduction;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        referenceLabel: ar ? (isMilling ? "رقم فاتورة الأجور" : "رقم الفاتورة") : "Invoice no.",
        dateStr: safeFormatDate(invoice?.date, language),
        dateLabel: ar ? "تاريخ الفاتورة" : "Invoice date",
        introduction,
        contentSections,
        financialSummary,
        accountBalance,
        compactSummary,
      };
    }

    case "payment_request":
    case "debt_reminder": {
      const isRequest = context.event === "payment_request";
      const title = isRequest
        ? ar
          ? "إشعار رصيد مستحق"
          : "Outstanding balance notice"
        : ar
          ? "تذكير بسداد رصيد مستحق"
          : "Balance settlement reminder";
      const icon = isRequest ? "⚠️" : "🔔";
      const dateVal = safeFormatDate(new Date().toISOString(), language);
      const rawDue = Number(customer?.balance ?? invoice?.remaining ?? 0);
      const due = Number.isFinite(rawDue) ? rawDue : 0;
      const hasDue = due > 0.005;
      const hasCredit = due < -0.005;
      const dueText = amount(Math.abs(due));

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showPrices && (fields.showPartyAccountBalance ?? true)) {
        financialSummary.push({
          label: hasCredit
            ? ar
              ? "رصيد دائن لكم"
              : "Credit in your favor"
            : ar
              ? "الرصيد المستحق على حسابكم"
              : "Balance due on your account",
          value: dueText,
        });
      }
      if (
        fields.showInvoiceRemaining &&
        invoice?.invoiceNumber &&
        invoice.remaining != null &&
        !balancesMatch(invoice.remaining, due)
      ) {
        financialSummary.push({
          label: ar
            ? `المتبقي من الفاتورة ${safeLine(invoice.invoiceNumber)}`
            : `Remaining on invoice ${safeLine(invoice.invoiceNumber)}`,
          value: amount(invoice.remaining),
        });
      }

      const introduction = !hasDue
        ? hasCredit
          ? ar
            ? "نفيدكم بأن حسابكم لدينا لا يتضمن أي مبالغ مستحقة، وله رصيد دائن لصالحكم."
            : "Your account has no outstanding amount and carries a credit in your favor."
          : ar
            ? "نفيدكم بأن حسابكم لدينا مسدد بالكامل ولا توجد مبالغ مستحقة."
            : "Your account is fully settled with no outstanding amount."
        : isRequest
          ? ar
            ? "نفيدكم بوجود رصيد مستحق على حسابكم لدينا، ونرجو التكرم بالتنسيق للسداد في أقرب وقت."
            : "There is an outstanding balance on your account. Please arrange payment at your earliest convenience."
          : ar
            ? "نود تذكيركم بلطف بوجود رصيد مستحق على حسابكم لدينا، ويسعدنا التنسيق معكم لتسويته."
            : "This is a friendly reminder that your account has an outstanding balance. We are happy to help you settle it.";

      const compactSummary = !hasDue
        ? introduction
        : isRequest
          ? ar
            ? `نفيدكم بوجود رصيد مستحق على حسابكم بقيمة ${dueText}، ونرجو التنسيق للسداد.`
            : `You have an outstanding balance of ${dueText}. Please arrange settlement.`
          : ar
            ? `نذكّركم بوجود رصيد مستحق على حسابكم بقيمة ${dueText}، ويسعدنا التنسيق لتسويته.`
            : `Reminder: your outstanding balance is ${dueText}. Please contact us to settle it.`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        dateStr: dateVal,
        introduction,
        contentSections: [],
        financialSummary,
        financialTitle: ar ? "ملخص الحساب" : "Account summary",
        accountBalance: dueText,
        compactSummary,
      };
    }

    case "statement_share": {
      const title = ar ? "ملخص كشف الحساب" : "Account statement summary";
      const icon = "📊";
      const dateVal = statement?.periodLabel || safeFormatDate(new Date().toISOString(), language);

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showPrices) {
        financialSummary.push({
          label: ar ? "الرصيد الافتتاحي" : "Opening balance",
          value: amount(statement?.openingBalance),
        });
        financialSummary.push({
          label: ar ? "إجمالي المدين (+)" : "Total debit (+)",
          value: amount(statement?.totalDebit),
        });
        financialSummary.push({
          label: ar ? "إجمالي الدائن (-)" : "Total credit (-)",
          value: amount(statement?.totalCredit),
        });
        if (gateOn(fields.showStatementClosingBalance, fields.showBalances)) {
          financialSummary.push({
            label: ar ? "الرصيد الختامي" : "Closing balance",
            value: amount(statement?.closingBalance),
          });
        }
        if (fields.showReferences && statement?.transactionsCount != null) {
          financialSummary.push({
            label: ar ? "عدد الحركات" : "Transactions count",
            value: number(statement.transactionsCount, language),
          });
        }
      }

      const compactSummary = ar
        ? `كشف حساب للفترة (${statement?.periodLabel}): الرصيد الختامي ${amount(statement?.closingBalance)} (${number(statement?.transactionsCount, language)} حركة).`
        : `Statement (${statement?.periodLabel}): Closing balance ${amount(statement?.closingBalance)} (${number(statement?.transactionsCount, language)} txns).`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        dateStr: dateVal,
        contentSections: [],
        financialSummary,
        financialTitle: ar ? "ملخص كشف الحساب" : "Statement summary",
        accountBalance: null,
        compactSummary,
      };
    }

    case "supplier_notice":
    case "supplier_payment_voucher": {
      const isPaymentVoucher = context.event === "supplier_payment_voucher";
      const title = isPaymentVoucher
        ? ar
          ? "سند صرف للمورد"
          : "Supplier payment voucher"
        : ar
          ? "إشعار حساب المورد"
          : "Supplier account notice";
      const icon = isPaymentVoucher ? "💸" : "🏢";
      const ref = isPaymentVoucher ? payment?.receiptNumber : undefined;
      const dateVal = safeFormatDate(
        (isPaymentVoucher ? payment?.date : undefined) ?? new Date().toISOString(),
        language,
      );
      const supplierBal = customer?.balance != null ? Number(customer.balance) : null;
      const bal =
        supplierBal != null && Number.isFinite(supplierBal)
          ? describeSupplierBalance(supplierBal, (n) => baseAmount(n), language)
          : "";
      const methodStr =
        isPaymentVoucher && payment?.method
          ? translatePaymentMethodForLanguage(
              payment.method,
              language,
              context.paymentMethodOverrides,
              payment.methodId,
            )
          : null;

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (isPaymentVoucher && fields.showPrices && payment?.amount != null) {
        financialSummary.push({
          label: ar ? "المبلغ المصروف" : "Amount paid",
          value: amountWithBase(payment.amount),
        });
      }
      const compactSummary = isPaymentVoucher
        ? ar
          ? `تم صرف ${amountWithBase(payment?.amount)} للمورد ${customer?.name || ""}${ref ? ` بموجب السند ${ref}` : ""}.`
          : `Paid ${amountWithBase(payment?.amount)} to supplier ${customer?.name || ""}${ref ? ` under voucher ${ref}` : ""}.`
        : ar
          ? `إشعار حساب المورد ${customer?.name || ""}${bal ? `: رصيد حسابكم لدينا ${bal}` : ""}.`
          : `Supplier account notice for ${customer?.name || ""}${bal ? `: your balance with us ${bal}` : ""}.`;
      const supplierIntro =
        !isPaymentVoucher && supplierBal != null && Number.isFinite(supplierBal)
          ? Math.abs(supplierBal) < 0.005
            ? ar
              ? "نفيدكم بأن حسابكم لدينا مسدد بالكامل حتى تاريخه."
              : "Your account with us is fully settled to date."
            : supplierBal > 0
              ? ar
                ? "نفيدكم بآخر رصيد لحسابكم لدينا، وهو مبلغ مستحق لكم."
                : "Here is your latest account balance with us; this amount is payable to you."
              : ar
                ? "نفيدكم بآخر رصيد لحسابكم لدينا، وهو مبلغ مستحق عليكم، ونرجو التنسيق لتسويته."
                : "Here is your latest account balance with us; this amount is due from you. Please arrange settlement."
          : undefined;
      const contentSections =
        isPaymentVoucher && payment?.notes
          ? [
              {
                title: ar ? "📝 *ملاحظات:*" : "📝 *Notes:*",
                lines: [safeLine(payment.notes)],
              },
            ]
          : [];

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        partyLabel: ar ? "المورد" : "Supplier",
        partyName: customer?.name || null,
        dateStr: dateVal,
        methodStr,
        contentSections,
        financialSummary,
        accountBalance: partyBalanceOn(fields, context.event) && bal ? bal : null,
        introduction: supplierIntro,
        accountBalanceLabel: ar ? "رصيد حسابكم لدينا" : "Your account balance with us",
        compactSummary,
      };
    }

    case "expense_voucher_share": {
      const title = ar ? "سند صرف / مصروف" : "Expense voucher";
      const icon = "🧾";
      const ref = expense?.reference;
      const dateVal = safeFormatDate(expense?.date ?? new Date().toISOString(), language);
      const payee = safeLine(expense?.payeeName || customer?.name);
      const methodStr = expense?.method
        ? translatePaymentMethodForLanguage(
            expense.method,
            language,
            context.paymentMethodOverrides,
            expense.methodId,
          )
        : null;

      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showPrices && expense) {
        financialSummary.push({
          label: ar ? "الإجمالي" : "Total",
          value: amountWithBase(expense.total),
        });
        financialSummary.push({
          label: ar ? "المدفوع" : "Paid",
          value: amountWithBase(expense.paid),
        });
        if (
          gateOn(fields.showExpenseRemaining, fields.showBalances) &&
          Number(expense.remaining) > 0.005
        ) {
          financialSummary.push({
            label: ar ? "المتبقي" : "Remaining",
            value: amountWithBase(expense.remaining),
          });
        }
      }

      const contentSections: Array<{ title: string; lines: string[] }> = [];
      if (expense?.categoryName || expense?.description) {
        const detailLines: string[] = [];
        if (expense.categoryName) {
          detailLines.push(`• ${ar ? "التصنيف" : "Category"}: ${safeLine(expense.categoryName)}`);
        }
        if (expense.description) {
          detailLines.push(`• ${ar ? "البيان" : "Description"}: ${safeLine(expense.description)}`);
        }
        contentSections.push({
          title: ar ? "📝 *تفاصيل المصروف:*" : "📝 *Expense details:*",
          lines: detailLines,
        });
      }

      const compactSummary = ar
        ? `سند مصروف ${ref ? `رقم ${ref}` : ""}${payee ? ` للجهة ${payee}` : ""} بقيمة ${amountWithBase(expense?.total)} (المدفوع: ${amountWithBase(expense?.paid)}).`
        : `Expense ${ref || ""}${payee ? ` for ${payee}` : ""}: Total ${amountWithBase(expense?.total)}, Paid ${amountWithBase(expense?.paid)}.`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        financialTitle: ar ? "المبالغ" : "Amounts",
        partyLabel: ar ? "الجهة / المستفيد" : "Payee",
        partyName: payee || null,
        dateStr: dateVal,
        methodStr,
        contentSections,
        financialSummary,
        accountBalance: null,
        compactSummary,
      };
    }

    case "payroll_payment":
    case "employee_payment": {
      const pr = context.payroll;
      const kind = pr?.kind ?? (context.event === "payroll_payment" ? "salary_payment" : "advance");
      const TITLES: Record<string, [string, string, string]> = {
        advance: ["سند سحب من الراتب", "Salary advance voucher", "💵"],
        salary_payment: ["سند صرف راتب", "Salary payment voucher", "💰"],
        payroll_payment: ["سند صرف راتب", "Salary payment voucher", "💰"],
        bonus: ["إشعار مكافأة", "Bonus notice", "🎁"],
        deduction: ["إشعار خصم من الراتب", "Salary deduction notice", "📉"],
      };
      const [titleAr, titleEn, icon] = TITLES[kind] ?? TITLES.advance;
      const title = ar ? titleAr : titleEn;
      const employeeName = safeLine(pr?.employeeName || customer?.name);
      const ref = pr?.voucherNumber || payment?.receiptNumber || null;
      const value = Number(pr?.amount ?? payment?.amount ?? 0);
      const dateVal = safeFormatDate(
        pr?.date ?? payment?.date ?? new Date().toISOString(),
        language,
      );
      const isCash = kind === "advance" || kind === "salary_payment" || kind === "payroll_payment";
      const rawMethod = pr?.method ?? payment?.method ?? null;
      const methodName =
        isCash && rawMethod
          ? translatePaymentMethodForLanguage(
              rawMethod,
              language,
              context.paymentMethodOverrides,
              pr?.methodId ?? payment?.methodId,
            )
          : null;
      const methodStr = methodName
        ? pr?.sourceName && pr.sourceName !== methodName
          ? `${methodName} — ${safeLine(pr.sourceName)}`
          : methodName
        : null;

      const AMOUNT_LABELS: Record<string, [string, string]> = {
        advance: ["المبلغ المسحوب", "Amount withdrawn"],
        salary_payment: ["الراتب المصروف", "Salary paid"],
        payroll_payment: ["الراتب المصروف", "Salary paid"],
        bonus: ["قيمة المكافأة", "Bonus amount"],
        deduction: ["قيمة الخصم", "Deduction amount"],
      };
      const [amountAr, amountEn] = AMOUNT_LABELS[kind] ?? AMOUNT_LABELS.advance;
      const financialSummary: Array<{ label: string; value: string }> = [];
      if (fields.showPrices) {
        financialSummary.push({ label: ar ? amountAr : amountEn, value: amount(value) });
        if (pr?.carriedAmount && pr.carriedAmount > 0.005) {
          financialSummary.push({
            label: ar
              ? `منها سلفة على ${safeLine(pr.carriedPeriodLabel) || "الشهر القادم"}`
              : `Carried to ${safeLine(pr.carriedPeriodLabel) || "next month"}`,
            value: amount(pr.carriedAmount),
          });
        }
        if (pr?.remainingSalary != null && Number.isFinite(pr.remainingSalary)) {
          financialSummary.push({
            label: ar ? "صافي المتبقي من راتب الشهر" : "Remaining salary this month",
            value: amount(Math.max(0, pr.remainingSalary)),
          });
        }
      }

      const detailLines: string[] = [];
      if (pr?.periodLabel) {
        detailLines.push(`• ${ar ? "الشهر" : "Month"}: ${safeLine(pr.periodLabel)}`);
      }
      if (pr?.positionName) {
        detailLines.push(`• ${ar ? "الوظيفة" : "Position"}: ${safeLine(pr.positionName)}`);
      }
      const reason = pr?.reason || payment?.notes;
      if (reason) {
        detailLines.push(`• ${ar ? "البيان" : "Description"}: ${safeLine(reason)}`);
      }
      const contentSections = detailLines.length
        ? [{ title: ar ? "📝 *التفاصيل:*" : "📝 *Details:*", lines: detailLines }]
        : [];

      const introduction =
        kind === "bonus"
          ? ar
            ? `يسعدنا إبلاغك بإضافة مكافأة إلى راتبك تقديراً لجهودك.`
            : `We are pleased to inform you that a bonus has been added to your salary.`
          : kind === "deduction"
            ? ar
              ? `نحيطك علماً بتسجيل خصم على راتبك، ويُحتسب عند صرف راتب الشهر.`
              : `Please note a deduction has been recorded and will apply to this month's salary.`
            : undefined;

      const compactSummary = ar
        ? kind === "bonus"
          ? `أُضيفت مكافأة ${amount(value)} إلى راتب ${employeeName}${ref ? ` (سند ${ref})` : ""}.`
          : kind === "deduction"
            ? `سُجّل خصم ${amount(value)} من راتب ${employeeName}${ref ? ` (سند ${ref})` : ""}.`
            : `تم صرف ${amount(value)} للموظف ${employeeName}${ref ? ` بموجب السند ${ref}` : ""}.`
        : kind === "bonus"
          ? `Bonus of ${amount(value)} added for ${employeeName}${ref ? ` (${ref})` : ""}.`
          : kind === "deduction"
            ? `Deduction of ${amount(value)} recorded for ${employeeName}${ref ? ` (${ref})` : ""}.`
            : `Paid ${amount(value)} to ${employeeName}${ref ? ` under voucher ${ref}` : ""}.`;

      return {
        title,
        icon,
        documentTypeLabel: title,
        referenceNumber: ref,
        financialTitle: ar ? "تفاصيل المبلغ" : "Amount details",
        partyLabel: ar ? "الموظف" : "Employee",
        partyName: employeeName || null,
        dateStr: dateVal,
        methodStr,
        introduction,
        contentSections,
        financialSummary,
        accountBalance: null,
        compactSummary,
      };
    }

    case "general_customer_notice":
    default: {
      const doc = context.document;
      if (doc && doc.title) {
        /* مستند عام من معاينة الطباعة (سند راتب، مرتجع، عرض سعر، سند قبض...):
           يُرسل بعنوانه الحقيقي وقيمته فقط، دون «حالة سداد» أو «مدفوع/متبقٍ» لا تخصه. */
        const docAmount = (value: unknown) =>
          amountWithExchangeRate(value, doc.currencyCode ?? null, doc.exchangeRate ?? null);
        const financialSummary: Array<{ label: string; value: string }> = [];
        if (doc.amount != null && Number.isFinite(Number(doc.amount)) && Number(doc.amount) !== 0) {
          financialSummary.push({
            label: doc.amountLabel || (ar ? "القيمة" : "Amount"),
            value: docAmount(doc.amount),
          });
        }
        if (doc.notes) {
          financialSummary.push({ label: ar ? "ملاحظات" : "Notes", value: safeLine(doc.notes) });
        }
        const docLines = fields.showInvoiceItems
          ? (doc.lines ?? [])
              .filter((line) => safeLine(line.name))
              .map((line) => {
                const quantity = number(line.quantity, language);
                const unit = safeLine(line.unit);
                const lineTotal =
                  fields.showItemPrices && line.total != null && Number(line.total) !== 0
                    ? docAmount(line.total)
                    : "";
                const quantityText = fields.showQuantities
                  ? `${quantity}${unit ? ` ${unit}` : ""}`
                  : "";
                const details = [quantityText, lineTotal].filter(Boolean).join(" — ");
                return `• ${safeLine(line.name)}${details ? `: ${details}` : ""}`;
              })
          : [];
        const methodStr = doc.method
          ? translatePaymentMethodForLanguage(doc.method, language, context.paymentMethodOverrides)
          : null;
        const statusStr = doc.status
          ? ar
            ? translateStatusToArabic(doc.status)
            : translateStatusToEnglish(doc.status)
          : null;
        const amountText = financialSummary.length
          ? ` ${ar ? "بقيمة" : "for"} ${financialSummary[0].value}`
          : "";
        return {
          title: doc.title,
          icon: "📄",
          documentTypeLabel: doc.title,
          referenceNumber: doc.number ?? null,
          dateStr: safeFormatDate(doc.date ?? new Date().toISOString(), language),
          statusStr,
          statusLabel: ar ? "حالة المستند" : "Document status",
          methodStr,
          partyLabel: doc.partyLabel ?? null,
          contentSections: docLines.length
            ? [{ title: ar ? "📋 *التفاصيل:*" : "📋 *Details:*", lines: docLines }]
            : [],
          financialSummary,
          accountBalance: null,
          compactSummary: ar
            ? `${doc.title}${doc.number ? ` رقم ${doc.number}` : ""}${amountText}.`
            : `${doc.title}${doc.number ? ` ${doc.number}` : ""}${amountText}.`,
        };
      }
      const title = ar ? "إشعار للعميل" : "Customer notice";
      const icon = "📢";
      const dateVal = safeFormatDate(new Date().toISOString(), language);

      return {
        title,
        icon,
        documentTypeLabel: title,
        dateStr: dateVal,
        introduction: ar
          ? "نتواصل معكم بخصوص حسابكم. يرجى التواصل معنا عند الحاجة إلى أي توضيح."
          : "We are contacting you regarding your account. Please reach out if you need any clarification.",
        contentSections: [],
        compactSummary: ar
          ? `نتواصل معكم من ${companyName(context, language)}. يسعدنا خدمتكم دائماً.`
          : `Notice from ${companyName(context, language)}. We are happy to assist you.`,
      };
    }
  }
}

function cleanMessageLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/\r/g, ""))
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

export function formatConfiguredMessage(
  context: UnifiedCommunicationContext,
  language: MessageLanguage,
  settings: CommunicationSettings,
  forcedStyle?: MessageStyle,
): string {
  context = withRenderEventAlias(context);
  const ar = language === "ar";
  /* الحقول الفعلية — نفس الجسر المستخدم في استخراج البيانات. */
  const storedV2Shared = toSettingsV2(settings as unknown);
  const eventKey = canonicalEventKey(millingStageEventKey(context));
  const storedRawShared = storedEventFields(settings, eventKey);
  const eventTemplate = storedV2Shared.events[eventKey]?.template;
  const greetingText =
    eventTemplate?.greeting === "custom" && eventTemplate.greetingText != null
      ? eventTemplate.greetingText
      : eventTemplate?.greeting === "none"
        ? ""
        : settings.customGreeting;
  const closingText =
    eventTemplate?.closing === "custom" && eventTemplate.closingText != null
      ? eventTemplate.closingText
      : eventTemplate?.closing === "none"
        ? ""
        : settings.customClosing;
  const fields = applyCanonicalFieldAliases({
    ...settings.fields,
    ...resolveEventFields(
      storedV2Shared,
      eventKey,
      settings.fields as unknown as Record<string, unknown>,
      storedRawShared,
    ),
  } as unknown as ExtendedMessageFields);
  // النمط الفعلي: إعداد الحدث V2 أولاً ثم fallback القديم.
  const style = resolveEventStyle(context, settings, forcedStyle);
  const data = extractMessageData(context, language, settings);
  const company = fields.showCompanyName ? companyName(context, language) : "";
  const phone = fields.showCompanyPhone ? companyPhone(context) : "";

  // ─────────────────────────────────────────────────────────────
  // 1. Compact Style (موجزة ومختصرة — ملائمة لـ SMS والرسائل السريعة)
  // ─────────────────────────────────────────────────────────────
  if (style === "compact") {
    const parts: string[] = [];
    if (company) parts.push(`*${company}*:`);
    if (fields.showGreeting) {
      parts.push(
        localizedTemplateText(
          greetingText,
          eventTemplate?.greeting,
          language,
          ar ? "السلام عليكم ورحمة الله وبركاته،" : "Hello, and warm regards.",
        ),
      );
    }
    parts.push(`${data.icon} ${data.title}`);
    if (fields.showReferences && data.referenceNumber) {
      parts.push(`${ar ? "رقم" : "Ref"} ${data.referenceNumber}`);
    }
    if (fields.showReferences && data.secondaryReferenceNumber) {
      parts.push(
        `${data.secondaryReferenceLabel || (ar ? "فاتورة" : "Inv")} ${data.secondaryReferenceNumber}`,
      );
    }
    const compactParty = safeLine(data.partyName ?? context.customer?.name);
    if (fields.showCustomerName && compactParty) {
      parts.push(`${data.partyLabel || (ar ? "العميل" : "Customer")}: ${compactParty}`);
    }
    if (fields.showDates && data.dateStr) {
      parts.push(`${data.dateLabel || (ar ? "التاريخ" : "Date")}: ${data.dateStr}`);
    }
    if (data.statusStr && gateOn(fields.showPaymentStatus, fields.showBalances)) {
      parts.push(
        `${data.statusLabel || PAYMENT_STATUS_LABEL[ar ? "ar" : "en"]}: ${data.statusStr}`,
      );
    }
    if (fields.showPaymentMethods && data.methodStr) {
      parts.push(`${ar ? "طريقة الدفع" : "Payment"}: ${data.methodStr}`);
    }
    if (data.introduction) parts.push(safeLine(data.introduction));
    for (const section of data.contentSections) {
      parts.push(section.title.replace(/\*/g, ""));
      parts.push(...section.lines);
    }
    if (fields.showPrices && data.financialSummary?.length) {
      parts.push(...data.financialSummary.map((entry) => `${entry.label}: ${entry.value}`));
    }
    if (
      data.accountBalance != null &&
      partyBalanceOn(fields, context.event) &&
      context.event !== "payment_request" &&
      context.event !== "debt_reminder" &&
      context.event !== "statement_share" &&
      context.event !== "expense_voucher_share"
    ) {
      parts.push(`${ar ? "الرصيد" : "Balance"}: ${data.accountBalance}`);
    }
    if (fields.showClosing) {
      parts.push(
        localizedTemplateText(
          closingText,
          eventTemplate?.closing,
          language,
          ar ? "نسعد بخدمتكم دائماً ✨" : "Happy to serve you ✨",
        ),
      );
      if (phone) parts.push(`(${phone})`);
    }
    return parts
      .join(" ")
      .replace(/\s*\n+\s*/g, " ")
      .replace(/ {2,}/g, " ")
      .trim();
  }

  // ─────────────────────────────────────────────────────────────
  // 2. Standard Style (قياسية ومتوازنة — أسطر متتالية دون أسطر فارغة)
  // ─────────────────────────────────────────────────────────────
  if (style === "standard") {
    const blocks: string[] = [];

    if (company) {
      blocks.push(`*${company}*`);
    }

    if (fields.showGreeting) {
      const greeting = localizedTemplateText(
        greetingText,
        eventTemplate?.greeting,
        language,
        ar ? "السلام عليكم ورحمة الله وبركاته،" : "Hello, and warm regards.",
      );
      blocks.push(greeting);
    }

    blocks.push(`${data.icon} *${data.title}*`);

    const metaLines: string[] = [];
    if (fields.showReferences && data.referenceNumber) {
      metaLines.push(
        `${data.referenceLabel || (ar ? "رقم المرجع" : "Ref no.")}: ${data.referenceNumber}`,
      );
    }
    if (fields.showReferences && data.secondaryReferenceNumber) {
      metaLines.push(
        `${data.secondaryReferenceLabel || (ar ? "رقم فاتورة" : "Invoice no.")}: ${data.secondaryReferenceNumber}`,
      );
    }
    const standardParty = safeLine(data.partyName ?? context.customer?.name);
    if (fields.showCustomerName && standardParty) {
      metaLines.push(`${data.partyLabel || (ar ? "العميل" : "Customer")}: ${standardParty}`);
    }
    if (fields.showDates && data.dateStr) {
      metaLines.push(`${data.dateLabel || (ar ? "التاريخ" : "Date")}: ${data.dateStr}`);
    }
    if (data.statusStr && gateOn(fields.showPaymentStatus, fields.showBalances)) {
      metaLines.push(
        `${data.statusLabel || PAYMENT_STATUS_LABEL[ar ? "ar" : "en"]}: ${data.statusStr}`,
      );
    }
    if (fields.showPaymentMethods && data.methodStr) {
      metaLines.push(`${ar ? "طريقة الدفع" : "Payment"}: ${data.methodStr}`);
    }
    if (metaLines.length) {
      blocks.push(metaLines.join(" | "));
    }

    if (data.introduction) {
      blocks.push(safeLine(data.introduction));
    }

    for (const section of data.contentSections) {
      blocks.push(section.title);
      for (const line of section.lines) {
        blocks.push(line);
      }
    }

    if (data.financialSummary?.length) {
      blocks.push(
        data.financialTitle
          ? `*${data.financialTitle}*`
          : context.event === "supplier_notice" || context.event === "supplier_payment_voucher"
            ? `*${ar ? "تفاصيل سند المورد" : "Supplier details"}*`
            : context.event === "expense_voucher_share"
              ? `*${ar ? "تفاصيل المصروف" : "Expense details"}*`
              : context.event === "payment_due_reminder"
                ? `*${ar ? "تفاصيل الاستحقاق" : "Due details"}*`
                : `*${ar ? "البيانات المالية" : "Financial summary"}*`,
      );
      for (const f of data.financialSummary) {
        blocks.push(`• ${f.label}: ${f.value}`);
      }
    }

    if (
      data.accountBalance != null &&
      partyBalanceOn(fields, context.event) &&
      context.event !== "payment_request" &&
      context.event !== "debt_reminder" &&
      context.event !== "statement_share" &&
      context.event !== "expense_voucher_share"
    ) {
      blocks.push(
        `${data.accountBalanceLabel || (isSupplierAccountEvent(context.event) ? (ar ? "رصيد حسابكم لدينا" : "Your account balance with us") : ar ? "الرصيد الإجمالي على حسابكم" : "Total account balance")}: ${data.accountBalance}`,
      );
    }

    if (fields.showClosing) {
      const closing = localizedTemplateText(
        closingText,
        eventTemplate?.closing,
        language,
        ar ? "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨" : "Thank you for your business ✨",
      );
      blocks.push(closing);
      if (phone) {
        blocks.push(`${ar ? "للتواصل" : "Contact"}: ${phone}`);
      }
    }

    return cleanMessageLines(blocks.join("\n"));
  }

  // ─────────────────────────────────────────────────────────────
  // 3. Detailed Style (مفصلة واحترافية — أسطر متتالية دون هوامش فارغة)
  // ─────────────────────────────────────────────────────────────
  const sections: string[] = [];

  // Top header (Company name)
  if (company) {
    sections.push(`*${company}*`);
  }

  // Top Greeting (if enabled)
  if (fields.showGreeting) {
    const greeting = localizedTemplateText(
      greetingText,
      eventTemplate?.greeting,
      language,
      ar ? "السلام عليكم ورحمة الله وبركاته،" : "Hello, and warm regards.",
    );
    sections.push(greeting);
  }

  // Separator after header
  if (settings.showSeparators) {
    sections.push(SEPARATOR_LINE);
  }

  // Document Title with Icon
  const titleBlock = `${data.icon} *${data.title}*`;
  sections.push(titleBlock);

  // Key Header Fields with distinct Emojis
  if (fields.showReferences && data.referenceNumber) {
    sections.push(
      `🔢 ${data.referenceLabel || (ar ? "رقم السند" : "Ref no.")}: ${data.referenceNumber}`,
    );
  }
  if (fields.showReferences && data.secondaryReferenceNumber) {
    sections.push(
      `🧾 ${data.secondaryReferenceLabel || (ar ? "رقم فاتورة الأجور" : "Fee invoice no.")}: ${data.secondaryReferenceNumber}`,
    );
  }
  const detailedParty = safeLine(data.partyName ?? context.customer?.name);
  if (fields.showCustomerName && detailedParty) {
    sections.push(`👤 ${data.partyLabel || (ar ? "العميل" : "Customer")}: ${detailedParty}`);
  }
  if (fields.showDates && data.dateStr) {
    sections.push(`📅 ${data.dateLabel || (ar ? "التاريخ" : "Date")}: ${data.dateStr}`);
  }
  if (data.statusStr && gateOn(fields.showPaymentStatus, fields.showBalances)) {
    // حالة السداد تحمل رمزها (✅/🟡/🔴) فيصير هو رمز السطر بدل تكرار رمزين.
    const statusMatch = /^(✅|🟡|🔴)\s+(.+)$/u.exec(data.statusStr);
    const statusIcon = statusMatch ? statusMatch[1] : "🏷️";
    const statusText = statusMatch ? statusMatch[2] : data.statusStr;
    sections.push(
      `${statusIcon} ${data.statusLabel || PAYMENT_STATUS_LABEL[ar ? "ar" : "en"]}: ${statusText}`,
    );
  }
  if (fields.showPaymentMethods && data.methodStr) {
    sections.push(`💵 ${ar ? "طريقة الدفع" : "Payment method"}: ${data.methodStr}`);
  }

  if (data.introduction) {
    sections.push(safeLine(data.introduction));
  }

  // Items or detailed content sections
  for (const section of data.contentSections) {
    sections.push(section.title);
    for (const line of section.lines) {
      sections.push(line);
    }
  }

  // Financial Summary Section
  const isMillingEvent =
    context.event === "milling_document_share" ||
    context.event === "milling_intake" ||
    context.event === "milling_processing" ||
    context.event === "milling_delivery";
  if (data.financialSummary?.length && !isMillingEvent) {
    const finTitle = data.financialTitle
      ? `💳 *${data.financialTitle}:*`
      : context.event === "payment_received" || context.event === "customer_payment_received"
        ? ar
          ? "💳 *تفاصيل العملية:*"
          : "💳 *Transaction details:*"
        : context.event === "supplier_notice" || context.event === "supplier_payment_voucher"
          ? ar
            ? "💳 *تفاصيل سند المورد:*"
            : "💳 *Supplier voucher details:*"
          : context.event === "expense_voucher_share"
            ? ar
              ? "💳 *تفاصيل المصروف:*"
              : "💳 *Expense details:*"
            : context.event === "payment_due_reminder"
              ? ar
                ? "📌 *تفاصيل الاستحقاق:*"
                : "📌 *Due details:*"
              : ar
                ? "💳 *بيانات الفاتورة:*"
                : "💳 *Invoice details:*";
    sections.push(finTitle);
    for (const f of data.financialSummary) {
      sections.push(`• ${f.label}: ${f.value}`);
    }
  } else if (data.financialSummary?.length && isMillingEvent) {
    sections.push(`💳 *${ar ? "تفاصيل أجور الطحن:" : "Service fees:"}*`);
    for (const f of data.financialSummary) {
      sections.push(`• ${f.label}: ${f.value}`);
    }
  }

  // Account Balance
  if (
    data.accountBalance != null &&
    partyBalanceOn(fields, context.event) &&
    context.event !== "payment_request" &&
    context.event !== "debt_reminder" &&
    context.event !== "statement_share" &&
    context.event !== "expense_voucher_share"
  ) {
    sections.push(
      `⚖️ *${data.accountBalanceLabel || (isSupplierAccountEvent(context.event) ? (ar ? "رصيد حسابكم لدينا" : "Your account balance with us") : ar ? "الرصيد الإجمالي على حسابكم" : "Total account balance")}:* ${data.accountBalance}`,
    );
  }

  // Separator before closing
  if (settings.showSeparators) {
    sections.push(SEPARATOR_LINE);
  }

  // Closing & Signature
  if (fields.showClosing) {
    const closing = localizedTemplateText(
      closingText,
      eventTemplate?.closing,
      language,
      ar
        ? "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨"
        : "Thank you for your business — we are always pleased to serve you ✨",
    );
    sections.push(closing);
    if (phone) {
      sections.push(`📞 ${ar ? "للتواصل" : "Contact"}: ${phone}`);
    }
  }

  return cleanMessageLines(sections.join("\n"));
}
