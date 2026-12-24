/**
 * Every message the API returns to the user is Arabic.
 *
 * Database functions, framework exceptions and a few legacy services still
 * raise English text. This module translates the known financial messages
 * (keeping their figures) and replaces anything else that has no Arabic with a
 * clear Arabic message for its error code. The original text is kept in the
 * response details as `originalMessage` for support and logs.
 */

const ARABIC = /[\u0600-\u06FF]/;

type Rule = [RegExp, (m: RegExpMatchArray) => string];

const RULES: Rule[] = [
  // ── Split payment / tender integrity ──
  [
    /split tender total \(([-\d.]+)\) must equal document paid amount \(([-\d.]+)\)/i,
    (m) => `مجموع قنوات الدفع (${m[1]}) لا يطابق المبلغ المدفوع فعلياً في المستند (${m[2]})`,
  ],
  [
    /payment split total \(([-\d.]+)\) does not match the paid amount \(([-\d.]+)\)/i,
    (m) => `مجموع قنوات الدفع (${m[1]}) لا يطابق المبلغ المدفوع (${m[2]})`,
  ],
  [
    /payment split total \(([-\d.]+)\) exceeds the document total \(([-\d.]+)\)/i,
    (m) => `مجموع قنوات الدفع (${m[1]}) يتجاوز إجمالي المستند (${m[2]})`,
  ],
  [
    /split payment document requires at least two tender rows/i,
    () => "الدفع المجزأ يتطلب جزأين على الأقل (قنوات دفع أو رصيد دائن أو آجل)",
  ],
  [
    /tender rows require the document payment method to be split/i,
    () => "قنوات الدفع المتعددة تتطلب أن تكون طريقة دفع المستند «مجزأ»",
  ],
  [/record the document before its payment split/i, () => "يجب حفظ المستند قبل تسجيل توزيع الدفع"],
  [
    /split document state cannot use a tender catalogue id/i,
    () => "المستند المجزأ لا يحمل طريقة دفع واحدة؛ الطرق محفوظة في صفوف التوزيع",
  ],
  [/unknown split payment document type/i, () => "نوع مستند غير معروف لفحص الدفع المجزأ"],
  [
    /credit payment method requires zero paid amount/i,
    () => "الدفع الآجل لا يقبل مبلغاً مدفوعاً — اختر طريقة الدفع الفعلية للجزء المدفوع",
  ],
  [
    /credit is not a tender for this transaction type/i,
    () => "الآجل ليس وسيلة دفع لهذا النوع من العمليات",
  ],
  [
    /payment method is missing or inactive:?\s*(.*)$/i,
    (m) => `طريقة الدفع غير موجودة أو موقوفة${m[1] ? `: ${m[1]}` : ""}`,
  ],
  [/payment method identity does not match/i, () => "هوية طريقة الدفع لا تطابق القيمة المحفوظة"],
  [/only (the )?four (approved )?payment methods/i, () => "طريقة الدفع غير معتمدة لهذه العملية"],
  [
    /a catalogue id cannot be supplied without a stored payment method/i,
    () => "معرّف طريقة الدفع يتطلب طريقة دفع محفوظة",
  ],
  // ── Returns ──
  [
    /purchase return exceeds received quantity: received ([-\d.]+), already returned ([-\d.]+), requested ([-\d.]+)/i,
    (m) => `كمية المرتجع تتجاوز المستلم: المستلم ${m[1]}، المرتجع سابقاً ${m[2]}، المطلوب ${m[3]}`,
  ],
  [
    /purchase returns must reference the original purchase invoice|batch-tracked purchase returns must reference/i,
    () => "مرتجع المشتريات يجب أن يرتبط بفاتورة الشراء الأصلية",
  ],
  [
    /purchase return supplier and warehouse must match/i,
    () => "مورد ومستودع المرتجع يجب أن يطابقا الفاتورة الأصلية",
  ],
  [
    /purchase return line requires a product and positive quantity/i,
    () => "سطر المرتجع يتطلب صنفاً وكمية أكبر من صفر",
  ],
  [
    /item (.+) is not on the original purchase invoice/i,
    () => "الصنف غير موجود في فاتورة الشراء الأصلية",
  ],
  [
    /original (purchase )?invoice line does not have enough (remaining lot quantity|unreturned batch allocation) for ([-\d.]+) base units/i,
    (m) => `سطر الفاتورة الأصلية لا يحوي كمية كافية غير مرتجعة (${m[3]} بالوحدة الأساسية)`,
  ],
  [/original purchase invoice does not exist/i, () => "فاتورة الشراء الأصلية غير موجودة"],
  // ── Opening balances & journal ──
  [
    /opening entry must be non-zero and balanced: debits ([-\d.]+) vs credits ([-\d.]+)/i,
    (m) => `قيد الأرصدة الافتتاحية يجب أن يكون متوازناً وغير صفري: مدين ${m[1]} مقابل دائن ${m[2]}`,
  ],
  [
    /opening customer credit has been applied to invoices/i,
    () => "الرصيد الدائن الافتتاحي للعميل طُبّق على فواتير ولا يمكن عكسه",
  ],
  [
    /(payable|supplier payable) (opening )?line requires a supplier/i,
    () => "سطر الذمم الدائنة يتطلب تحديد المورد",
  ],
  [/line amount must be greater than zero/i, () => "مبلغ السطر يجب أن يكون أكبر من صفر"],
  [
    /stock opening lines require a positive debit quantity/i,
    () => "أسطر المخزون الافتتاحي تتطلب كمية موجبة",
  ],
  [
    /posted opening balance has no posted journal entry/i,
    () => "الرصيد الافتتاحي المرحّل لا يملك قيداً مرحّلاً",
  ],
  [
    /only an owner, manager or accountant may (post|edit|reverse) opening balances/i,
    () => "ترحيل أو تعديل أو عكس الأرصدة الافتتاحية متاح للمالك أو المدير أو المحاسب فقط",
  ],
  [/parent journal entry .* does not exist/i, () => "القيد المحاسبي الأصلي غير موجود"],
  [
    /journal entry.*(not balanced|unbalanced)|debits? .* (must equal|do not equal) credits?/i,
    () => "القيد المحاسبي غير متوازن — المدين لا يساوي الدائن",
  ],
  [
    /supplier ledger side must be credit or debit/i,
    () => "جهة حركة دفتر المورد يجب أن تكون مديناً أو دائناً",
  ],
  [
    /only finance roles may read the customer balance reconciliation/i,
    () => "مطابقة أرصدة العملاء متاحة للأدوار المالية فقط",
  ],
  // ── Invoices / items ──
  [
    /invoice number cannot be modified after creation/i,
    () => "لا يمكن تعديل رقم الفاتورة بعد إنشائها",
  ],
  [
    /mill custody item .* cannot be used in a commercial invoice/i,
    () => "صنف الأمانات لا يمكن استخدامه في فاتورة تجارية",
  ],
  [
    /cannot change the conversion of a unit used by an invoice/i,
    () => "لا يمكن تغيير معامل تحويل وحدة مستخدمة في فواتير",
  ],
  [
    /insufficient stock for item .* in warehouse .*: available (-?\d+(?:\.\d+)?), requested (\d+(?:\.\d+)?)/i,
    (m) => `الكمية المتاحة (${m[1]}) أقل من الكمية المطلوب خصمها (${m[2]}) — لم يتم تنفيذ الحذف`,
  ],
  [/^batch .* not found$/i, () => "الدفعة غير موجودة أو سبق حذفها"],
  [
    /insufficient stock|not enough stock|quantity_nonnegative/i,
    () => "الرصيد المخزني غير كافٍ لإتمام العملية",
  ],
  [/period .*(closed|locked)/i, () => "الفترة المحاسبية مغلقة"],
  // ── Framework / transport ──
  [/^unauthorized$/i, () => "انتهت الجلسة أو غير مصرح — سجّل الدخول مجدداً"],
  [/^forbidden( resource)?$/i, () => "غير مصرح لك بهذه العملية"],
  [/^not found$|cannot (get|post|put|patch|delete) /i, () => "المسار المطلوب غير موجود"],
  [/too many requests/i, () => "طلبات كثيرة خلال وقت قصير — انتظر قليلاً ثم أعد المحاولة"],
  [/payload too large|request entity too large/i, () => "حجم البيانات المرسلة كبير جداً"],
];

const ENTITY_AR: Record<string, string> = {
  "sales invoice": "فاتورة المبيعات",
  "purchase invoice": "فاتورة المشتريات",
  customer: "العميل",
  supplier: "المورد",
  product: "الصنف",
  warehouse: "المستودع",
  payment: "السند",
  "sales return": "مرتجع المبيعات",
  "purchase return": "مرتجع المشتريات",
};

function entityAr(raw: string): string {
  const key = raw.trim().toLowerCase();
  return ENTITY_AR[key] ?? raw.trim();
}

const FALLBACK_BY_CODE: Record<string, string> = {
  VALIDATION_ERROR: "البيانات المدخلة غير صحيحة — راجع الحقول وأعد المحاولة",
  BUSINESS_RULE: "رُفضت العملية لمخالفتها قواعد النظام المالية",
  AUTHORIZATION: "غير مصرح لك بهذه العملية",
  NOT_FOUND: "العنصر المطلوب غير موجود",
  CONFLICT: "تعارضت العملية مع بيانات مسجلة — راجع البيانات وأعد المحاولة",
  INTEGRITY: "مرجع غير صالح أو حقل مطلوب ناقص",
  INTERNAL: "حدث خطأ غير متوقع في الخادم",
};

export interface ArabicMessage {
  message: string;
  /** Set when the message was translated or replaced. */
  originalMessage?: string;
}

export function toArabicMessage(message: unknown, code: string): ArabicMessage {
  const text = String(message ?? "").trim();
  // Entity names in NotFoundError are English even though the sentence is Arabic.
  const notFound =
    text.match(/^(.+?) \(([0-9a-f-]{36})\) غير موجود$/i) ?? text.match(/^([A-Za-z ]+) غير موجود$/);
  if (notFound && /[A-Za-z]/.test(notFound[1])) {
    return { message: `${entityAr(notFound[1])} غير موجود`, originalMessage: text };
  }
  if (text && ARABIC.test(text)) return { message: text };
  for (const [pattern, render] of RULES) {
    const m = text.match(pattern);
    if (m) return { message: render(m), originalMessage: text };
  }
  const key = code.startsWith("HTTP_") ? httpCode(code) : code;
  return {
    message: FALLBACK_BY_CODE[key] ?? FALLBACK_BY_CODE.INTERNAL,
    originalMessage: text || undefined,
  };
}

function httpCode(code: string): string {
  const status = Number(code.slice(5));
  if (status === 400 || status === 422) return "VALIDATION_ERROR";
  if (status === 401 || status === 403) return "AUTHORIZATION";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  return "INTERNAL";
}
