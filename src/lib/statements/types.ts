/**
 * Statement Engine — Shared Types
 *
 * هذه الأنواع هي العقد الوحيد بين طبقة القراءة (adapters)، طبقة الحساب (engine)،
 * وطبقة العرض (components / قوالب الطباعة).
 *
 * قيد صارم: لا نوع هنا يعتمد على تغيير في قاعدة البيانات.
 * كل الحقول مُستخرَجة من الجداول الموجودة فعليًا:
 *   customer_ledger · sales_invoices · customer_payments · sales_returns · returns
 *   purchase_invoices · purchase_returns · expenses · customers · suppliers
 */

/** أنواع الحسابات المدعومة حاليًا (قابلة للتوسّع: representative لاحقًا) */
export type StatementEntityType = "customer" | "supplier" | "cash";

/** أنواع الحركات داخل الكشف */
export type StatementEntryKind =
  | "sale" // فاتورة بيع آجل (أو توريد مورد)
  | "payment" // سداد / تحصيل
  | "return" // مرتجع
  | "adjustment" // تسوية يدوية
  | "expense" // مصروف (لكشف الصندوق)
  | "transfer" // تحويل مالي بين الأوعية (صندوق / بنك / محفظة)
  | "opening"; // سطر اصطناعي للرصيد الافتتاحي — لا يُخزَّن ولا يُحسب ضمن المجاميع

/** أسماء الحقول القابلة للإظهار/الإخفاء والترتيب والتسمية */
export type StatementFieldKey =
  | "index"
  | "date"
  | "reference"
  | "kind"
  | "description"
  | "debit"
  | "credit"
  | "balance"
  | "paymentMethod"
  // ── أعمدة تفصيلية (emad-fi-98): تُقرأ من مستند الحركة الأصلي، ولا تغيّر الأرقام ──
  | "documentTotal"
  | "subtotal"
  | "discount"
  | "tax"
  | "paidAmount"
  | "remainingAmount"
  | "settlementStatus"
  | "ageDays"
  | "itemsSummary"
  | "warehouse"
  | "treasury"
  | "counterparty"
  | "paymentReference"
  | "currency"
  | "createdBy"
  | "notes";

/** الأعمدة التفصيلية المضافة — معلومات من المستند الأصلي وليست قيماً دفترية */
export const STATEMENT_DETAIL_FIELD_KEYS = [
  "documentTotal",
  "subtotal",
  "discount",
  "tax",
  "paidAmount",
  "remainingAmount",
  "settlementStatus",
  "ageDays",
  "itemsSummary",
  "warehouse",
  "treasury",
  "counterparty",
  "paymentReference",
  "currency",
  "createdBy",
  "notes",
] as const satisfies readonly StatementFieldKey[];

/** حالة الرصيد النهائي */
export type StatementDirection = "debit" | "credit" | "zero";

/** تصنيف مصدر الحركة — يميّز القيد الدفتري عن المشتق والمعلوماتي وغير المصنف */
export type StatementSourceKind = "ledger" | "derived" | "informational" | "unclassified";

/** تصنيف حالة المطابقة بين الدفتر والرصيد المخزَّن والمستندات */
export type StatementIntegrityStatus =
  | "matched"
  | "cache_mismatch"
  | "ledger_empty"
  | "ledger_only"
  | "orphan_reference"
  | "missing_document_movement"
  | "sign_inversion_suspected"
  | "gl_mismatch"
  | "unclassified";

/**
 * حركة واحدة مُوحَّدة — المخرج من كل adapter.
 * كل adapter مسؤول عن تحويل مصدره إلى هذه البنية دون أي حساب أرصدة.
 */
export interface LedgerEntry {
  /** مفتاح فريد مستقر: `${source}:${id}` — يُستخدم للترتيب الحتمي ولمفاتيح React */
  id: string;
  /** وقت الحدوث بصيغة ISO */
  occurredAt: string;
  /** نوع الحركة */
  kind: Exclude<StatementEntryKind, "opening">;
  /** الجانب المدين (>= 0) — أثر دفتري */
  debit: number;
  /** الجانب الدائن (>= 0) — أثر دفتري */
  credit: number;
  /** رقم الفاتورة / السند / المرتجع */
  reference: string | null;
  /** البيان / الوصف */
  description: string | null;
  /** معرّف المستند الأصلي للربط (فاتورة/دفعة) */
  referenceId: string | null;
  /** نوع المستند الأصلي (sales_invoice / customer_payment / ...) */
  referenceType: string | null;
  /**
   * العملة الأصلية للحركة (بند 14.6): `currencyCode` عملة المستند، `exchangeRate`
   * سعرها المجمّد، و`originalAmount` قيمة الحركة بالعملة الأصلية. `debit`/`credit`
   * تبقى بالأساسي؛ نعرض الأصلية بجانبها («أصلي ≈ أساسي») فقط إن اختلفت العملة.
   */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  originalAmount?: number | null;
  /** مصدر الحركة: دفتري يؤثر على الرصيد، مشتق، معلوماتي فقط، أو غير مصنف */
  sourceKind?: StatementSourceKind;
  /** سبب/مصدر الاشتقاق عند كون الصف مشتقاً أو معلوماتياً */
  derivedFrom?: string | null;
  /** مفتاح منع التكرار للمصدر إن توفّر */
  sourceKey?: string | null;
  /** حالة المستند أو القيد (POSTED / REVERSED / draft / cancelled...) */
  status?: string | null;
  /** مرجع القيد الأصلي إن كانت الحركة عكساً */
  reversalOf?: string | null;
  /** حقول المستند المستقلة عن الأثر الدفتري (لا تُجمع مع المدين/الدائن) */
  documentTotal?: number | null;
  paidAmount?: number | null;
  remainingAmount?: number | null;
  /** معرّفات الوعاء المالي للطرف النقدي (كل على حدة) */
  cashboxId?: string | null;
  bankAccountId?: string | null;
  walletId?: string | null;
  /** بيانات إضافية اختيارية (طريقة الدفع، المستودع...) */
  meta?: Record<string, unknown>;
}

/** بيانات الجهة (عميل / مورد / صندوق) */
export interface StatementEntity {
  id: string;
  type: StatementEntityType;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** الحد الائتماني — للعملاء فقط (null للموردين) */
  creditLimit: number | null;
  /** الرصيد المخزَّن (cache) للمقارنة والتحقق */
  cachedBalance: number | null;
  /** تصنيف الوعاء النقدي لكشوفات الخزينة لتخصيص تسميات الرصيد السالب والاتجاه */
  treasuryKind?: "cashbox" | "bank" | "wallet" | "all" | "unassigned";
}

/** طلب إنشاء كشف */
export interface StatementRequest {
  entityType: StatementEntityType;
  entityId: string;
  /** من تاريخ (YYYY-MM-DD) — شامل */
  from?: string | null;
  /** إلى تاريخ (YYYY-MM-DD) — شامل */
  to?: string | null;
  /** إظهار الفواتير المسددة كليًا — افتراضي false */
  includeZeroRows?: boolean;
}

/** سطر داخل الكشف (حركة + رصيدها التراكمي) */
export interface StatementTransaction extends LedgerEntry {
  /** الرصيد التراكمي بعد هذه الحركة */
  runningBalance: number;
  /** تسلسل العرض داخل الفترة (يبدأ من 1) */
  index: number;
  /** تفاصيل المستند الأصلي (تُحمَّل بعد الكشف للعرض فقط — لا تدخل في أي حساب) */
  details?: import("./details").StatementRowDetails;
}

/** نتائج التحقق بين رصيد الدفتر والرصيد المخزَّن */
export interface StatementIntegrity {
  /** الرصيد المحسوب من الحركات الدفترية الكاملة */
  ledgerBalance: number;
  /** الرصيد المخزَّن في customers/suppliers.balance */
  cachedBalance: number | null;
  /** الفرق الموقَّع = ledgerBalance - cachedBalance */
  difference: number | null;
  /** هل هناك فرق يستدعي التحذير؟ */
  hasGap: boolean;
  /** تصنيف دقيق لسبب الفرق — لا يُعرض سبب عام مضلل */
  status: StatementIntegrityStatus;
  /** هل تتساوى القيمة مقداراً وتختلف إشارةً أو تتعاكس إشارة الرصيدين؟ */
  signInversionSuspected?: boolean;
  /** عناصر الإثبات الدفترية */
  entryCount?: number;
  totalLedgerDebit?: number;
  totalLedgerCredit?: number;
  orphanCount?: number;
  missingDocumentCount?: number;
  glMismatch?: boolean;
}

/** المخرج النهائي المُطبَّع — كل قالب وكل تصدير يستهلك هذا فقط */
export interface StatementResult {
  entityType: StatementEntityType;
  entity: StatementEntity | null;
  period: {
    from: string | null;
    to: string | null;
    /** نص جاهز للطباعة مثل: «01/01/2026 — 31/03/2026» */
    label: string;
  };
  /** رصيد ما قبل بداية الفترة */
  openingBalance: number;
  /** كل حركات الفترة، بما فيها المستندات المعلوماتية؛ المجاميع تستبعد المعلوماتي */
  transactions: StatementTransaction[];
  /** الحركات المعلوماتية داخل الفترة لأغراض التوضيح والتصدير */
  informationalRows?: StatementTransaction[];
  /** عدد الصفوف المعلوماتية داخل الفترة */
  informationalCount?: number;
  /** هل تُعرض الحركات المسددة كليًا؟ (توافق خلفي؛ السجلات الآن كاملة افتراضيًا) */
  includeZeroRows: boolean;
  /** مجموع الحركات الدفترية المُحتسبة داخل الفترة */
  totalDebit: number;
  totalCredit: number;
  /** الرصيد الختامي = opening + totalDebit - totalCredit */
  closingBalance: number;
  direction: StatementDirection;
  /** عدد الحركات الدفترية المُحتسبة في المجاميع (قبل أي pagination للعرض) */
  countedRows: number;
  integrity: StatementIntegrity;
  /** هل تعذّر جلب مصدر إثراء اختياري مع سلامة الأرقام الدفترية؟ */
  partialData?: boolean;
  /** تنبيهات المصادر غير المكتملة أو غير المصنفة */
  warnings?: string[];
  /** وصف الفلاتر النشطة عند تصدير/طباعة عرض مفلتر */
  filterDescription?: string | null;
  generatedAt: string;
}

/**
 * وصف عمود في القالب.
 * القالب لا يحسب شيئًا — يصف فقط.
 */
export interface StatementColumn {
  key: StatementFieldKey;
  /** التسمية النهائية بعد تطبيق تخصيص المستخدم */
  label: string;
  align: "start" | "center" | "end";
  /** صيغة العرض */
  format: "text" | "money" | "number";
  /** عرض تقديري في قالب الطباعة */
  width?: string;
}

export type StatementTemplateId = "detailed" | "compact" | "customer" | "supplier" | "debts";

/** حِزمة القالب الجاهزة للعرض */
export interface StatementLayout {
  templateId: StatementTemplateId;
  title: string;
  subtitle: string;
  columns: StatementColumn[];
  showOpeningRow: boolean;
  showSummaryCards: boolean;
  showSignatures: boolean;
  showTotalsRow: boolean;
  showNotes: boolean;
  showBrandFooter: boolean;
  /** أعمدة الرأس التي تُعرض في ترويسة المنشأة */
  header: {
    showLogo: boolean;
    showLegalName: boolean;
    showTaxNumber: boolean;
    showAddress: boolean;
    showPhone: boolean;
    customLine: string;
  };
  /** نص الملاحظات الافتراضي أسفل الجدول */
  notesText: string;
  /** نص سطر التذييل الافتراضي */
  footerNote: string;
}

/** نطاق تاريخ جاهز */
export interface StatementDateRange {
  from: string | null;
  to: string | null;
}
