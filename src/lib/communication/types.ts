/**
 * Unified Communication Engine — Types & Contracts
 * Market-Hub ERP
 */

import type { CompanyProfile } from "@/lib/printing/company-profile";
import type { PaymentMethodOverrides } from "@/lib/payments/payment-methods";

export type MessageLanguage = "ar" | "en";

export type MessageStyle = "detailed" | "standard" | "compact";

export type CommunicationChannel = "whatsapp" | "sms" | "native_share" | "clipboard" | "print";

export const COMMUNICATION_EVENT_TYPES = [
  "payment_received",
  "payment_request",
  "debt_reminder",
  "payment_due_reminder",
  "invoice_created",
  "invoice_share",
  "purchase_invoice_share",
  "statement_share",
  "supplier_notice",
  "supplier_payment_voucher",
  "expense_voucher_share",
  "general_customer_notice",
  "milling_document_share",
  "milling_intake",
  "milling_processing",
  "milling_delivery",
  // مفاتيح V2 الرسمية (ترحيل مباشر من المفاتيح القديمة عبر EVENT_KEY_MIGRATION).
  "sales_invoice_created",
  "sales_invoice_share",
  "customer_payment_received",
  "customer_statement_share",
  "payroll_payment",
  "employee_payment",
] as const;

export type CommunicationEventType = (typeof COMMUNICATION_EVENT_TYPES)[number];

export type DeliveryStatus =
  "idle" | "preparing" | "ready" | "opened" | "shared" | "copied" | "failed";

export interface CustomerContext {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  /**
   * رصيد حساب الطرف (موجب = مستحق عليه، سالب = رصيد دائن له).
   * null = غير معروف لدى الشاشة المرسِلة؛ لا يُطبع في الرسالة بدل أن يظهر «0» مضللاً.
   */
  balance: number | null;
  creditLimit?: number;
  preferredLanguage?: MessageLanguage;
  hasLedgerActivity?: boolean;
}

export interface InvoiceContext {
  id: string;
  invoiceNumber: string;
  date: string;
  subtotal: number;
  tax?: number;
  discount?: number;
  total: number;
  paid: number;
  remaining: number;
  /**
   * هل وصلت مبالغ السداد (المدفوع/المتبقي) فعلاً من الشاشة؟
   * false = لا نعرف كم دُفع، فلا تُطبع «حالة السداد» ولا «المدفوع/المتبقي»
   * بدل أن تُستنتج «مسددة بالكامل» من أصفار افتراضية.
   */
  paymentKnown?: boolean;
  dueDate?: string | null;
  status?: string;
  linesCount?: number;
  lines?: InvoiceLineContext[];
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
  /**
   * أرجل الدفع: `amount` بعملة الفاتورة، و`originalAmount` بعملة الرِّجل الفعلية
   * `currencyCode`، و`exchangeRate` = كم وحدة أساسية لكل وحدة من عملة الرِّجل.
   */
  payments?: InvoicePaymentLegContext[];
}

export interface InvoicePaymentLegContext {
  method: string;
  methodId?: string | null;
  amount: number;
  currencyCode?: string | null;
  originalAmount?: number | null;
  exchangeRate?: number | null;
}

export interface InvoiceLineContext {
  name: string;
  quantity: number;
  unit?: string | null;
  total?: number | null;
}

export interface PaymentContext {
  id?: string;
  receiptNumber: string;
  date: string;
  amount: number;
  method: string;
  methodId?: string | null;
  remainingBalance?: number;
  notes?: string | null;
  invoiceNumber?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
}

export interface StatementContext {
  periodLabel: string;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  transactionsCount: number;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
}

export interface MillingOutputContext {
  name: string;
  itemClass?: string;
  bags?: number | null;
  weightKg?: number | null;
  remainingBags?: number | null;
  remainingWeightKg?: number | null;
}

export interface MillingGrainLineContext {
  name: string;
  bags?: number | null;
  bagSizeKg?: number | null;
  weightKg?: number | null;
}

/** بند أجور خدمة (طحن/تشغيل) كما فُوتر للعميل. */
export interface MillingServiceLineContext {
  name: string;
  quantity?: number | null;
  /** وحدة الفوترة كما تُقرأ: «كيس» أو «كجم». */
  unit?: string | null;
  unitPrice?: number | null;
  total?: number | null;
}

export interface MillingCommunicationContext {
  stage: "intake" | "milled" | "delivery";
  ticketNumber?: string | null;
  invoiceNumber?: string | null;
  date?: string | null;
  status?: string | null;
  grainType?: string | null;
  grainLines?: MillingGrainLineContext[];
  bagCount?: number | null;
  bagSizeKg?: number | null;
  totalWeightKg?: number | null;
  /** بنود الأجور: تُعرض حسب «عرض الأصناف» و«أسعار الأصناف» في إعدادات الرسائل. */
  serviceLines?: MillingServiceLineContext[];
  /** مواد التعبئة المفوترة (أكياس/شوالات) كبنود مستقلة في الفاتورة. */
  packagingLines?: MillingServiceLineContext[];
  /** قيمة أكياس العميل المستلمة مقايضةً — تُخصم من الفاتورة وليست دفعاً نقدياً. */
  inKindCredit?: number | null;
  /** وصف أكياس العميل المستلمة، مثل «100 كيس 25 كجم». */
  inKindLines?: MillingServiceLineContext[];
  subtotal?: number | null;
  discount?: number | null;
  grandTotal?: number | null;
  /** المدفوع الفعلي (نقد + ما سُوّي من الرصيد الدائن). */
  paidAmount?: number | null;
  /** ما سُوّي تلقائياً من الرصيد الدائن المسبق للعميل. */
  advanceApplied?: number | null;
  remainingAmount?: number | null;
  paymentMethod?: string | null;
  paymentMethodId?: string | null;
  items?: MillingOutputContext[];
  includeCustodyStatement?: boolean;
  fullRemainingBalances?: Array<{
    name: string;
    remainingBags: number;
    remainingWeightKg: number;
    itemClass?: string;
  }>;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
}

export interface ExpenseContext {
  id?: string;
  reference: string;
  date: string;
  payeeName?: string | null;
  payeePhone?: string | null;
  categoryName?: string | null;
  total: number;
  paid: number;
  remaining: number;
  method?: string | null;
  methodId?: string | null;
  description?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
}

/**
 * سياق سندات الموظفين (سحب من الراتب، صرف راتب، مكافأة، خصم).
 * يغذّي رسالة واتساب/SMS المخصّصة للرواتب بدل رسالة العميل العامة.
 */
export interface PayrollCommunicationContext {
  kind: "advance" | "salary_payment" | "bonus" | "deduction" | "payroll_payment";
  voucherNumber?: string | null;
  date: string;
  amount: number;
  /** الشهر/الفترة التي يُحتسب عليها السند (مثل 2026-12). */
  periodLabel?: string | null;
  employeeName: string;
  positionName?: string | null;
  method?: string | null;
  methodId?: string | null;
  /** المصدر الفعلي للصرف: اسم الصندوق أو البنك أو المحفظة. */
  sourceName?: string | null;
  reason?: string | null;
  /** صافي المستحق المتبقي من راتب الشهر بعد هذا السند. */
  remainingSalary?: number | null;
  /** جزء مرحّل على الشهر التالي عند تجاوز المتبقي. */
  carriedAmount?: number | null;
  carriedPeriodLabel?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
}

/** موعد سداد متفق عليه لمتبقي فاتورة (تذكير الاستحقاق). */
export interface DueReminderContext {
  /** تاريخ الاستحقاق YYYY-MM-DD. */
  dueDate: string;
  /** المبلغ المستحق الآن من هذا الوعد (بعد خصم ما حُصّل منذ إنشائه). */
  amountDue: number;
  /** المبلغ الأصلي المتفق عليه. */
  promisedAmount: number;
  /** كامل المتبقي أم جزء منه. */
  mode: "full" | "partial";
  /** الأيام حتى الاستحقاق؛ سالب = متأخر. */
  daysUntilDue: number;
  /** مصدر الفاتورة لعنوان أوضح (أجور الطحن مثلاً). */
  sourceKind?: "sales_invoice" | "pos" | "milling";
  sourceDocumentNumber?: string | null;
}

/**
 * مستند عام يُشارك من معاينة الطباعة وليس فاتورة بيع/شراء
 * (سند صرف راتب، مرتجع، عرض سعر، سند قبض، تشغيلة إنتاج...).
 * يُعرض بعنوانه الحقيقي وقيمته فقط، بلا «حالة سداد» مستنتجة.
 */
export interface DocumentShareContext {
  title: string;
  number?: string | null;
  date?: string | null;
  amount?: number | null;
  amountLabel?: string | null;
  /** طريقة الدفع/التسوية كما طُبعت على المستند. */
  method?: string | null;
  /** حالة المستند كما طُبعت عليه (معتمد، ملغي...). */
  status?: string | null;
  partyLabel?: string | null;
  notes?: string | null;
  lines?: InvoiceLineContext[];
  currencyCode?: string | null;
  exchangeRate?: number | null;
}

export interface UnifiedCommunicationContext {
  customer?: CustomerContext | null;
  company?: CompanyProfile | null;
  invoice?: InvoiceContext | null;
  payment?: PaymentContext | null;
  expense?: ExpenseContext | null;
  payroll?: PayrollCommunicationContext | null;
  paymentMethodOverrides?: PaymentMethodOverrides;
  statement?: StatementContext | null;
  milling?: MillingCommunicationContext | null;
  millingDocumentNumber?: string | null;
  millingStatus?: string | null;
  dueReminder?: DueReminderContext | null;
  document?: DocumentShareContext | null;
  event: CommunicationEventType;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
  language?: MessageLanguage;
  style?: MessageStyle;
  moduleKey?:
    | "pos_sales"
    | "collections"
    | "milling_custody"
    | "debts_statements"
    | "purchases"
    | "general_notices"
    | string;
}

export type ActionKey =
  | "payment_request"
  | "debt_reminder"
  | "invoice_share"
  | "payment_receipt"
  | "statement_share"
  | "statement_export_pdf"
  | "statement_export_excel"
  | "customer_general_message";

export interface ActionDescriptor {
  key: ActionKey;
  labelAr: string;
  labelEn: string;
  descriptionAr?: string;
  descriptionEn?: string;
  enabled: boolean;
  disabledReasonAr?: string;
  disabledReasonEn?: string;
  category: "finance" | "invoice" | "statement" | "general";
  isPrimary?: boolean;
}

export interface RenderedMessage {
  text: string;
  smsText?: string;
  event: CommunicationEventType;
  language: MessageLanguage;
  recipientPhone?: string | null;
  normalizedPhone?: string | null;
  isValidRecipient: boolean;
  eventEnabled: boolean;
  canSendWhatsApp: boolean;
  canSendSms: boolean;
  whatsAppUrl: string | null;
  smsUrl: string | null;
}

export interface DocumentExportResult {
  filename: string;
  format: "pdf" | "xlsx" | "csv" | "html";
  blob?: Blob;
  url?: string;
}
