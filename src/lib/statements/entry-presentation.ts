/**
 * دوال عرض وتنقل نقية لنافذة تفاصيل السند والحركة في الكشوفات.
 *
 * مسؤولة عن:
 *  1. تطبيع مفاتيح طرق الدفع (مثل CASH / BANK_TRANSFER / WALLET) قبل البحث في الكتالوج.
 *  2. ترجمة حالات المستندات القادمة من قاعدة البيانات/الخادم إلى العربية والإنجليزية.
 *  3. تسمية نوع المستند بوضوح (سند قبض، رد مبلغ، تحويل مالي، عمولة تحويل، فاتورة...).
 *  4. تحديد مسار الانتقال إلى شاشة السجلات الخاصة بالمستند أو الفاتورة المرتبطة.
 */

export type PresentationLang = "ar" | "en";

export type DocumentStatusTone = "success" | "warning" | "danger" | "info" | "neutral";

export interface DocumentNavLink {
  to:
    | "/sales"
    | "/purchases"
    | "/sales-returns"
    | "/purchase-returns"
    | "/payments"
    | "/payment-vouchers"
    | "/treasury"
    | "/transfers"
    | "/expenses"
    | "/owner-drawings";
  search?: Record<string, string>;
  label: string;
  sectionLabel: string;
}

export interface EntryPresentationInput {
  referenceType?: string | null;
  referenceId?: string | null;
  reference?: string | null;
  meta?: Record<string, unknown>;
  details?: {
    linkedInvoiceId?: string | null;
    linkedInvoiceNumber?: string | null;
    linkedInvoiceType?: "sales" | "purchase" | null;
  } | null;
}

const PAYMENT_METHOD_ALIASES: Record<string, string> = {
  cash: "cash",
  "نقد": "cash",
  "نقدا": "cash",
  "نقداً": "cash",
  "كاش": "cash",
  bank: "bank_transfer",
  bank_transfer: "bank_transfer",
  transfer: "bank_transfer",
  wire: "bank_transfer",
  wallet: "mobile_money",
  e_wallet: "mobile_money",
  ewallet: "mobile_money",
  mobile_money: "mobile_money",
  card: "card",
  pos: "card",
  cheque: "cheque",
  check: "cheque",
  credit: "credit",
  account_credit: "credit",
  customer_credit: "credit",
  supplier_credit: "credit",
  on_account: "credit",
  split: "split",
  multiple: "split",
  "مقسم": "split",
  "مجزأ": "split",
};

/** يطبّع قيمة طريقة الدفع الخام (مثل CASH أو BANK_TRANSFER) لمفتاح كتالوج موحّد. */
export function normalizePaymentMethodKey(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  return PAYMENT_METHOD_ALIASES[lower] ?? lower;
}

/** يرجع ترجمة عربية/إنجليزية موثوقة لطريقة الدفع كاحتياطي عند عدم وجودها في الكتالوج. */
export function fallbackPaymentMethodLabel(
  raw: string | null | undefined,
  lang: PresentationLang,
): string | null {
  const key = normalizePaymentMethodKey(raw);
  if (!key) return null;
  const ar = lang === "ar";
  switch (key) {
    case "cash":
      return ar ? "نقداً (كاش)" : "Cash";
    case "bank_transfer":
      return ar ? "تحويل بنكي" : "Bank transfer";
    case "mobile_money":
      return ar ? "محفظة إلكترونية" : "E-Wallet";
    case "card":
      return ar ? "بطاقة / شبكة" : "Card / POS";
    case "cheque":
      return ar ? "شيك" : "Cheque";
    case "credit":
      return ar ? "آجل (على الحساب)" : "Credit (on account)";
    case "split":
      return ar ? "دفع مجزأ (متعدد الطرق)" : "Split payment";
    default:
      return null;
  }
}

/** ترجمة حالة المستند مع نغمة لونية دلالية موحّدة. */
export function documentStatusMeta(
  status: string | null | undefined,
  lang: PresentationLang,
): { label: string; tone: DocumentStatusTone } | null {
  const key = String(status ?? "")
    .trim()
    .toUpperCase();
  if (!key) return null;
  const ar = lang === "ar";
  switch (key) {
    case "POSTED":
      return { label: ar ? "مرحّل" : "Posted", tone: "success" };
    case "CONFIRMED":
      return { label: ar ? "مؤكد" : "Confirmed", tone: "success" };
    case "COMPLETED":
      return { label: ar ? "مكتمل" : "Completed", tone: "success" };
    case "APPROVED":
      return { label: ar ? "معتمد" : "Approved", tone: "success" };
    case "PAID":
      return { label: ar ? "مسدد بالكامل" : "Paid", tone: "success" };
    case "PARTIAL":
    case "PARTIALLY_PAID":
      return { label: ar ? "مسدد جزئياً" : "Partially paid", tone: "warning" };
    case "UNPAID":
      return { label: ar ? "غير مسدد" : "Unpaid", tone: "danger" };
    case "PENDING":
      return { label: ar ? "قيد الانتظار" : "Pending", tone: "warning" };
    case "DRAFT":
      return { label: ar ? "مسودة" : "Draft", tone: "neutral" };
    case "PARTIALLY_RETURNED":
      return { label: ar ? "مرتجع جزئياً" : "Partially returned", tone: "info" };
    case "RETURNED":
      return { label: ar ? "مرتجع بالكامل" : "Returned", tone: "info" };
    case "CANCELLED":
    case "CANCELED":
      return { label: ar ? "ملغى" : "Cancelled", tone: "danger" };
    case "REVERSED":
      return { label: ar ? "معكوس" : "Reversed", tone: "danger" };
    case "VOID":
    case "VOIDED":
      return { label: ar ? "لاغٍ" : "Voided", tone: "danger" };
    case "OPEN":
      return { label: ar ? "مفتوح" : "Open", tone: "info" };
    case "CLOSED":
      return { label: ar ? "مغلق" : "Closed", tone: "neutral" };
    default:
      return { label: String(status).trim(), tone: "neutral" };
  }
}

/** اسم واضح لنوع المستند الأصلي بالاعتماد على referenceType وبيانات meta. */
export function documentTypeLabel(
  referenceType: string | null | undefined,
  lang: PresentationLang,
  meta?: Record<string, unknown>,
): string {
  const ar = lang === "ar";
  const t = String(referenceType ?? "")
    .trim()
    .toLowerCase();
  if (meta?.isTransferFee && t === "treasury_transfer") {
    return ar ? "عمولة تحويل مالي" : "Transfer fee";
  }
  switch (t) {
    case "sales_invoice":
    case "sales_invoice_payment":
      return meta?.paymentSplit
        ? ar
          ? "دفعة مجزأة — فاتورة مبيعات"
          : "Split payment — sales invoice"
        : ar
          ? "فاتورة مبيعات"
          : "Sales invoice";
    case "purchase_invoice":
    case "purchase_invoice_payment":
      return meta?.paymentSplit
        ? ar
          ? "دفعة مجزأة — فاتورة مشتريات"
          : "Split payment — purchase invoice"
        : ar
          ? "فاتورة مشتريات"
          : "Purchase invoice";
    case "sales_return":
      return ar ? "مرتجع مبيعات" : "Sales return";
    case "purchase_return":
      return ar ? "مرتجع مشتريات" : "Purchase return";
    case "customer_payment":
      if (meta?.isRefund) return ar ? "سند رد مبلغ لعميل" : "Customer refund voucher";
      if (meta?.paymentSplit) return ar ? "حصة مجزأة — سند قبض عميل" : "Split share — receipt voucher";
      return ar ? "سند قبض من عميل" : "Customer receipt voucher";
    case "supplier_payment":
      return ar ? "سند صرف لمورد" : "Supplier payment voucher";
    case "supplier_refund":
      return ar ? "استرداد دفعة مقدمة من مورد" : "Supplier prepayment refund";
    case "treasury_voucher": {
      const vType = String(meta?.voucherType ?? "").toUpperCase();
      if (vType === "RECEIPT") return ar ? "سند قبض خزينة عام" : "General receipt voucher";
      if (vType === "PAYMENT") return ar ? "سند صرف خزينة عام" : "General payment voucher";
      return ar ? "سند خزينة عام" : "Treasury voucher";
    }
    case "treasury_transfer":
      return ar ? "تحويل مالي بين الحسابات" : "Internal treasury transfer";
    case "expense_payment":
      return ar ? "سداد مصروف" : "Expense payment";
    case "expense":
      return ar ? "مصروف" : "Expense";
    case "owner_drawing":
      return ar ? "سند مسحوبات المالك" : "Owner drawing";
    case "opening_balance":
      return ar ? "رصيد افتتاحي" : "Opening balance";
    default:
      return ar ? "حركة / مستند مالي" : "Financial document";
  }
}

/**
 * يحدد مسار الانتقال المباشر إلى شاشة سجلات المستند الأصلي.
 * يستخدم فقط المسارات الفعلية الموجودة في التطبيق، ويمرّر معرّف المستند
 * للشاشات التي تدعم فتح المستند مباشرة عبر query params.
 */
export function resolveEntryDocumentLink(
  entry: EntryPresentationInput | null | undefined,
  lang: PresentationLang,
): DocumentNavLink | null {
  if (!entry) return null;
  const ar = lang === "ar";
  const type = String(entry.referenceType ?? "")
    .trim()
    .toLowerCase();
  const refId = String(entry.referenceId ?? "").trim() || null;

  switch (type) {
    case "sales_invoice":
    case "sales_invoice_payment":
      return {
        to: "/sales",
        search: refId ? { invoiceId: refId } : undefined,
        label: refId
          ? ar
            ? "فتح الفاتورة في المبيعات"
            : "Open in Sales"
          : ar
            ? "الانتقال إلى سجل المبيعات"
            : "Go to Sales register",
        sectionLabel: ar ? "سجل المبيعات" : "Sales register",
      };
    case "purchase_invoice":
    case "purchase_invoice_payment":
      return {
        to: "/purchases",
        search: refId ? { invoiceId: refId } : undefined,
        label: refId
          ? ar
            ? "فتح الفاتورة في المشتريات"
            : "Open in Purchases"
          : ar
            ? "الانتقال إلى سجل المشتريات"
            : "Go to Purchases register",
        sectionLabel: ar ? "سجل المشتريات" : "Purchases register",
      };
    case "sales_return":
      return {
        to: "/sales-returns",
        search: refId ? { returnId: refId } : undefined,
        label: refId
          ? ar
            ? "فتح المرتجع في سجل مرتجعات المبيعات"
            : "Open in Sales returns"
          : ar
            ? "سجل مرتجعات المبيعات"
            : "Sales returns register",
        sectionLabel: ar ? "مرتجعات المبيعات" : "Sales returns",
      };
    case "purchase_return":
      return {
        to: "/purchase-returns",
        search: refId ? { returnId: refId } : undefined,
        label: refId
          ? ar
            ? "فتح المرتجع في سجل مرتجعات المشتريات"
            : "Open in Purchase returns"
          : ar
            ? "سجل مرتجعات المشتريات"
            : "Purchase returns register",
        sectionLabel: ar ? "مرتجعات المشتريات" : "Purchase returns",
      };
    case "customer_payment":
      return {
        to: "/payments",
        label: ar ? "الانتقال إلى سجل سندات القبض" : "Go to Receipt vouchers",
        sectionLabel: ar ? "سندات القبض" : "Receipt vouchers",
      };
    case "supplier_payment":
    case "supplier_refund":
      return {
        to: "/payment-vouchers",
        label: ar ? "الانتقال إلى سجل سندات الصرف" : "Go to Payment vouchers",
        sectionLabel: ar ? "سندات الصرف" : "Payment vouchers",
      };
    case "treasury_voucher":
      return {
        to: "/treasury",
        label: ar ? "الانتقال إلى شاشة الخزينة" : "Go to Treasury",
        sectionLabel: ar ? "الخزينة" : "Treasury",
      };
    case "treasury_transfer":
      return {
        to: "/transfers",
        label: ar ? "الانتقال إلى سجل التحويلات" : "Go to Transfers",
        sectionLabel: ar ? "التحويلات المالية" : "Transfers",
      };
    case "expense_payment":
    case "expense":
      return {
        to: "/expenses",
        label: ar ? "الانتقال إلى سجل المصروفات" : "Go to Expenses",
        sectionLabel: ar ? "المصروفات" : "Expenses",
      };
    case "owner_drawing":
      return {
        to: "/owner-drawings",
        label: ar ? "الانتقال إلى مسحوبات المالك" : "Go to Owner drawings",
        sectionLabel: ar ? "مسحوبات المالك" : "Owner drawings",
      };
    default:
      return null;
  }
}

/** رابط الفاتورة المرتبطة (للمرتجعات وسندات القبض/الصرف المرتبطة بفاتورة). */
export function resolveLinkedInvoiceLink(
  entry: EntryPresentationInput | null | undefined,
  lang: PresentationLang,
): (DocumentNavLink & { invoiceNumber: string }) | null {
  if (!entry) return null;
  const type = String(entry.referenceType ?? "")
    .trim()
    .toLowerCase();
  if (
    type === "sales_invoice" ||
    type === "sales_invoice_payment" ||
    type === "purchase_invoice" ||
    type === "purchase_invoice_payment"
  ) {
    return null;
  }
  const invoiceId = entry.details?.linkedInvoiceId?.trim();
  const invoiceType = entry.details?.linkedInvoiceType;
  if (!invoiceId || (invoiceType !== "sales" && invoiceType !== "purchase")) return null;
  const ar = lang === "ar";
  const invNo = entry.details?.linkedInvoiceNumber?.trim() || invoiceId.slice(0, 8);
  const isSale = invoiceType === "sales";
  return {
    to: isSale ? "/sales" : "/purchases",
    search: { invoiceId },
    invoiceNumber: invNo,
    label: ar ? `فتح الفاتورة المرتبطة ${invNo}` : `Open linked invoice ${invNo}`,
    sectionLabel: isSale
      ? ar
        ? "سجل المبيعات"
        : "Sales register"
      : ar
        ? "سجل المشتريات"
        : "Purchases register",
  };
}
