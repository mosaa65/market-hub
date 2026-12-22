import type { UnifiedDocumentData } from "@/lib/templates";

export interface VoucherPartyData {
  name: string;
  phone?: string | null;
  balance?: number | null;
}

export interface CustomerReceiptVoucherData {
  id: string;
  receiptNumber: string;
  date: string;
  amount: number;
  currency?: string;
  method: string;
  customer: VoucherPartyData;
  cashboxName?: string | null;
  bankAccountName?: string | null;
  invoiceNumber?: string | null;
  notes?: string | null;
  remainingBalance?: number | null;
  /** رقم المرجع / الحوالة (اختياري). */
  reference?: string | null;
  /** رقم النسخة — يُطبع بجوار رقم السند عندما يكون أكبر من 1. */
  revision?: number | null;
}

export interface SupplierPaymentVoucherData {
  id: string;
  voucherNumber: string;
  date: string;
  amount: number;
  currency?: string;
  method: string;
  supplier: VoucherPartyData;
  cashboxName?: string | null;
  bankAccountName?: string | null;
  accountCode?: string | null;
  notes?: string | null;
  remainingBalance?: number | null;
  /** رقم المرجع / الحوالة (اختياري). */
  reference?: string | null;
  /** رقم النسخة — يُطبع بجوار رقم السند عندما يكون أكبر من 1. */
  revision?: number | null;
}

/**
 * Builds a UnifiedDocumentData structure for customer receipt vouchers (سندات القبض).
 */
export function buildReceiptVoucherDocument(
  data: CustomerReceiptVoucherData,
  companyName = "Vortex ERP",
  currency = "ر.ي",
): UnifiedDocumentData {
  const methodDesc = data.bankAccountName
    ? `${data.method} (${data.bankAccountName})`
    : data.cashboxName
      ? `${data.method} (${data.cashboxName})`
      : data.method;

  const memo =
    data.notes?.trim() ||
    (data.invoiceNumber
      ? `تحصيل فاتورة مبيعات ${data.invoiceNumber}`
      : "تحصيل دفعة مالية على الحساب");

  return {
    docType: "payment_receipt",
    title: "سند قبض مالي (Receipt Voucher)",
    number: data.receiptNumber,
    revision: data.revision ?? null,
    relatedRef: data.invoiceNumber ? `فاتورة ${data.invoiceNumber}` : undefined,
    date: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
    partyLabel: "استلمنا من العميل:",
    partyName: data.customer.name,
    partyPhone: data.customer.phone || undefined,
    warehouse: data.cashboxName || data.bankAccountName || "الخزينة الرئيسية",
    payment: methodDesc,
    status: "معتمد ومسدد",
    subtotal: data.amount,
    tax: 0,
    discount: 0,
    total: data.amount,
    paid: data.amount,
    balance: data.remainingBalance ?? 0,
    currency: data.currency || currency,
    notes: memo,
    lines: [
      {
        product: memo,
        qty: 1,
        unit: "سند",
        price: data.amount,
        total: data.amount,
        code: data.receiptNumber,
      },
    ],
    company: {
      name: companyName,
    },
  };
}

/**
 * Builds a UnifiedDocumentData structure for supplier payment vouchers (سندات الصرف).
 */
export function buildSupplierVoucherDocument(
  data: SupplierPaymentVoucherData,
  companyName = "Vortex ERP",
  currency = "ر.ي",
): UnifiedDocumentData {
  const methodDesc = data.bankAccountName
    ? `${data.method} (${data.bankAccountName})`
    : data.cashboxName
      ? `${data.method} (${data.cashboxName})`
      : data.method;

  const memo = data.notes?.trim() || "سداد دفعة مالية لحساب المورد";

  return {
    docType: "payment_receipt",
    title: "سند صرف مالي (Payment Voucher)",
    number: data.voucherNumber,
    revision: data.revision ?? null,
    date: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
    partyLabel: "صرفنا إلى الأخ / المورد:",
    partyName: data.supplier.name,
    partyPhone: data.supplier.phone || undefined,
    warehouse: data.cashboxName || data.bankAccountName || "الخزينة الرئيسية",
    payment: methodDesc,
    status: "معتمد ومرحل",
    subtotal: data.amount,
    tax: 0,
    discount: 0,
    total: data.amount,
    paid: data.amount,
    balance: data.remainingBalance ?? 0,
    currency: data.currency || currency,
    notes: memo,
    lines: [
      {
        product: memo,
        qty: 1,
        unit: "سند",
        price: data.amount,
        total: data.amount,
        code: data.voucherNumber,
      },
    ],
    company: {
      name: companyName,
    },
  };
}

export interface SupplierRefundVoucherData {
  id: string;
  voucherNumber: string;
  date: string;
  amount: number;
  currency?: string;
  method: string;
  supplier: VoucherPartyData;
  cashboxName?: string | null;
  bankAccountName?: string | null;
  notes?: string | null;
  /** رصيد المورد بعد الاسترداد (سالب = ما بقي مدفوعًا مقدمًا لدينا عنده). */
  remainingBalance?: number | null;
  reference?: string | null;
}

/**
 * سند قبض من مورد — استرداد رصيد مدفوع له مقدمًا.
 * قبض فعلي يدخل الخزينة، فيُطبع كسند قبض برقم سلسلة سندات القبض.
 */
export function buildSupplierRefundVoucherDocument(
  data: SupplierRefundVoucherData,
  companyName = "Vortex ERP",
  currency = "ر.ي",
): UnifiedDocumentData {
  const methodDesc = data.bankAccountName
    ? `${data.method} (${data.bankAccountName})`
    : data.cashboxName
      ? `${data.method} (${data.cashboxName})`
      : data.method;

  const memo = data.notes?.trim() || "استرداد دفعة مقدمة من المورد";
  const remainingAdvance = Math.max(0, -(Number(data.remainingBalance) || 0));

  return {
    docType: "payment_receipt",
    title: "سند قبض — استرداد من مورد (Supplier Refund Receipt)",
    number: data.voucherNumber,
    relatedRef: data.reference ? `مرجع ${data.reference}` : undefined,
    date: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
    partyLabel: "استلمنا من المورد:",
    partyName: data.supplier.name,
    partyPhone: data.supplier.phone || undefined,
    warehouse: data.cashboxName || data.bankAccountName || "الخزينة الرئيسية",
    payment: methodDesc,
    status: "معتمد ومرحل",
    subtotal: data.amount,
    tax: 0,
    discount: 0,
    total: data.amount,
    paid: data.amount,
    balance: remainingAdvance,
    currency: data.currency || currency,
    notes: memo,
    lines: [
      {
        product: memo,
        qty: 1,
        unit: "سند",
        price: data.amount,
        total: data.amount,
        code: data.voucherNumber,
      },
    ],
    company: {
      name: companyName,
    },
  };
}
