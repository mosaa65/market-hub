/**
 * Communication Preview Scenarios — سجل سيناريوهات المعاينة.
 *
 * كل حدث له سيناريو معاينة رسمي واحد، يبني سياقًا موحدًا ببيانات وهمية
 * تمر عبر نفس `renderMessage` المستخدم في الإرسال الفعلي — فالمعاينة
 * والرسالة الحقيقية تنتجان النص نفسه لنفس البيانات والنمط واللغة.
 */

import { buildUnifiedContext } from "./context-builder";
import type { UnifiedCommunicationContext } from "./types";
import type { CommunicationEventKey } from "./event-registry";

export interface PreviewScenario {
  event: CommunicationEventKey;
  titleAr: string;
  titleEn: string;
  buildContext: () => UnifiedCommunicationContext;
}

const NOW = new Date("2026-12-13T10:24:00Z").toISOString();

const CUSTOMER = { id: "preview-cust", name: "فيصل الجماعي", phone: "771234567", balance: 4000 };
const SUPPLIER = {
  id: "preview-sup",
  name: "شركة المطاحن الحديثة",
  phone: "771234567",
  balance: 45000,
};
const EMPLOYEE = { id: "preview-emp", name: "أحمد صالح", phone: "771234567", balance: 0 };
const METHOD = "cash";

export const COMMUNICATION_PREVIEW_SCENARIOS: Record<CommunicationEventKey, PreviewScenario> = {
  sales_invoice_created: {
    event: "sales_invoice_created",
    titleAr: "إصدار فاتورة مبيعات",
    titleEn: "Sales invoice issued",
    buildContext: () =>
      buildUnifiedContext({
        event: "sales_invoice_created",
        moduleKey: "pos_sales",
        customer: { ...CUSTOMER, balance: 20000 },
        invoice: {
          id: "inv-preview",
          invoiceNumber: "INV-202612-0012",
          date: NOW,
          total: 50000,
          paid: 30000,
          remaining: 20000,
          status: "partial",
          lines: [
            { name: "طحين فاخر", quantity: 2, unit: "كيس", total: 24000 },
            { name: "زيت دوار الشمس", quantity: 1, unit: "عبوة", total: 26000 },
          ],
        },
        payment: {
          receiptNumber: "INV-202612-0012",
          date: NOW,
          amount: 30000,
          method: METHOD,
          remainingBalance: 20000,
        },
      }),
  },
  sales_invoice_share: {
    event: "sales_invoice_share",
    titleAr: "مشاركة فاتورة مبيعات",
    titleEn: "Sales invoice share",
    buildContext: () =>
      buildUnifiedContext({
        event: "sales_invoice_share",
        moduleKey: "pos_sales",
        customer: { ...CUSTOMER, balance: 20000 },
        invoice: {
          id: "inv-preview",
          invoiceNumber: "INV-202612-0012",
          date: NOW,
          total: 50000,
          paid: 30000,
          remaining: 20000,
          status: "partial",
          lines: [
            { name: "طحين فاخر", quantity: 2, unit: "كيس", total: 24000 },
            { name: "زيت دوار الشمس", quantity: 1, unit: "عبوة", total: 26000 },
          ],
        },
        payment: {
          receiptNumber: "INV-202612-0012",
          date: NOW,
          amount: 30000,
          method: METHOD,
          remainingBalance: 20000,
        },
      }),
  },
  purchase_invoice_share: {
    event: "purchase_invoice_share",
    titleAr: "فاتورة مشتريات",
    titleEn: "Purchase invoice",
    buildContext: () =>
      buildUnifiedContext({
        event: "purchase_invoice_share",
        moduleKey: "purchases",
        customer: { ...SUPPLIER, balance: 45000 },
        invoice: {
          id: "purch-preview",
          invoiceNumber: "PUR-202612-0008",
          date: NOW,
          total: 120000,
          paid: 70000,
          remaining: 50000,
          status: "partial",
          lines: [{ name: "قمح بلدي", quantity: 100, unit: "كيس", total: 120000 }],
        },
        payment: {
          receiptNumber: "PUR-202612-0008",
          date: NOW,
          amount: 70000,
          method: METHOD,
          remainingBalance: 50000,
        },
      }),
  },
  customer_payment_received: {
    event: "customer_payment_received",
    titleAr: "سند قبض عميل",
    titleEn: "Customer payment receipt",
    buildContext: () =>
      buildUnifiedContext({
        event: "customer_payment_received",
        moduleKey: "collections",
        customer: { ...CUSTOMER, balance: 5000 },
        payment: {
          receiptNumber: "REC-202612-0089",
          date: NOW,
          amount: 15000,
          method: METHOD,
          remainingBalance: 5000,
          invoiceNumber: "INV-202612-0012",
          notes: "دفعة نقدية من الحساب",
        },
      }),
  },
  supplier_payment_voucher: {
    event: "supplier_payment_voucher",
    titleAr: "سند صرف مورد",
    titleEn: "Supplier payment voucher",
    buildContext: () =>
      buildUnifiedContext({
        event: "supplier_payment_voucher",
        moduleKey: "purchases",
        customer: SUPPLIER,
        payment: {
          receiptNumber: "PV-202612-0031",
          date: NOW,
          amount: 25000,
          method: METHOD,
          notes: "دفعة من حساب توريد القمح",
        },
      }),
  },
  expense_voucher_share: {
    event: "expense_voucher_share",
    titleAr: "سند مصروف",
    titleEn: "Expense voucher",
    buildContext: () =>
      buildUnifiedContext({
        event: "expense_voucher_share",
        customer: { id: "", name: "", balance: 0 },
        expense: {
          id: "exp-preview",
          reference: "EXP-202612-0014",
          date: NOW,
          payeeName: "ورشة النور للصيانة",
          categoryName: "صيانة ومصاريف تشغيلية",
          total: 45000,
          paid: 30000,
          remaining: 15000,
          method: METHOD,
          description: "صيانة ماكينة الطحن رقم ٢",
        },
      }),
  },
  milling_intake: {
    event: "milling_intake",
    titleAr: "استلام الحبوب والأجور",
    titleEn: "Grain intake & fees",
    buildContext: () =>
      buildUnifiedContext({
        event: "milling_intake",
        moduleKey: "milling_custody",
        customer: CUSTOMER,
        milling: {
          stage: "intake",
          ticketNumber: "REC-202612-0022",
          invoiceNumber: "INV-MIL-0045",
          date: NOW,
          status: "received",
          grainLines: [{ name: "بُر أحمر بلدي", bags: 10, bagSizeKg: 50, weightKg: 500 }],
          serviceLines: [
            { name: "أجور طحن بُر", quantity: 10, unit: "كيس", unitPrice: 800, total: 8000 },
          ],
          subtotal: 8000,
          grandTotal: 8000,
          paidAmount: 4000,
          remainingAmount: 4000,
          paymentMethod: METHOD,
        },
        millingDocumentNumber: "REC-202612-0022",
      }),
  },
  milling_processing: {
    event: "milling_processing",
    titleAr: "تشغيل وطحن الحبوب",
    titleEn: "Milling processing",
    buildContext: () =>
      buildUnifiedContext({
        event: "milling_processing",
        moduleKey: "milling_custody",
        customer: CUSTOMER,
        milling: {
          stage: "milled",
          ticketNumber: "REC-202612-0022",
          date: NOW,
          status: "processed",
          grainLines: [{ name: "بُر أحمر بلدي", bags: 10, bagSizeKg: 50, weightKg: 500 }],
          items: [
            { name: "دقيق بر فاخر", bags: 8, weightKg: 400 },
            { name: "نخالة ناعمة", bags: 2, weightKg: 80 },
          ],
        },
        millingDocumentNumber: "REC-202612-0022",
      }),
  },
  milling_delivery: {
    event: "milling_delivery",
    titleAr: "تسليم الحبوب والنواتج",
    titleEn: "Grain & output delivery",
    buildContext: () =>
      buildUnifiedContext({
        event: "milling_delivery",
        moduleKey: "milling_custody",
        customer: CUSTOMER,
        milling: {
          stage: "delivery",
          ticketNumber: "CD-202612-0011",
          date: NOW,
          status: "delivered",
          items: [{ name: "دقيق بر فاخر", bags: 10, weightKg: 500, remainingBags: 40 }],
          includeCustodyStatement: true,
          fullRemainingBalances: [
            {
              name: "دقيق بر فاخر",
              remainingBags: 40,
              remainingWeightKg: 2000,
              itemClass: "OUTPUT",
            },
            { name: "نخالة ناعمة", remainingBags: -2, remainingWeightKg: -80, itemClass: "OUTPUT" },
          ],
        },
        millingDocumentNumber: "CD-202612-0011",
      }),
  },
  milling_document_share: {
    event: "milling_document_share",
    titleAr: "سندات المطحنة (عام)",
    titleEn: "Milling documents (master)",
    buildContext: () =>
      buildUnifiedContext({
        event: "milling_document_share",
        moduleKey: "milling_custody",
        customer: CUSTOMER,
        milling: {
          stage: "intake",
          ticketNumber: "REC-202612-0022",
          date: NOW,
          status: "received",
          grainLines: [{ name: "بُر أحمر بلدي", bags: 10, bagSizeKg: 50, weightKg: 500 }],
          serviceLines: [
            { name: "أجور طحن بُر", quantity: 10, unit: "كيس", unitPrice: 800, total: 8000 },
          ],
          subtotal: 8000,
          grandTotal: 8000,
          paidAmount: 4000,
          remainingAmount: 4000,
          paymentMethod: METHOD,
        },
        millingDocumentNumber: "REC-202612-0022",
      }),
  },
  payment_request: {
    event: "payment_request",
    titleAr: "طلب سداد",
    titleEn: "Payment request",
    buildContext: () =>
      buildUnifiedContext({
        event: "payment_request",
        customer: { ...CUSTOMER, balance: 12000 },
        invoice: {
          id: "inv-due",
          invoiceNumber: "INV-202611-0003",
          date: NOW,
          total: 12000,
          paid: 0,
          remaining: 12000,
          status: "unpaid",
        },
      }),
  },
  debt_reminder: {
    event: "debt_reminder",
    titleAr: "تذكير بالرصيد",
    titleEn: "Balance reminder",
    buildContext: () =>
      buildUnifiedContext({
        event: "debt_reminder",
        customer: { ...CUSTOMER, balance: 17000 },
        invoice: {
          id: "inv-debt",
          invoiceNumber: "INV-202611-0007",
          date: NOW,
          total: 17000,
          paid: 0,
          remaining: 17000,
          status: "unpaid",
        },
      }),
  },
  payment_due_reminder: {
    event: "payment_due_reminder",
    titleAr: "تذكير موعد استحقاق",
    titleEn: "Due date reminder",
    buildContext: () =>
      buildUnifiedContext({
        event: "payment_due_reminder",
        customer: { ...CUSTOMER, balance: 9000 },
        dueReminder: {
          mode: "full",
          amountDue: 9000,
          promisedAmount: 9000,
          dueDate: NOW,
          daysUntilDue: 5,
          sourceKind: "sales_invoice",
          sourceDocumentNumber: "INV-202611-0009",
        },
        invoice: {
          id: "inv-due2",
          invoiceNumber: "INV-202611-0009",
          date: NOW,
          total: 9000,
          paid: 0,
          remaining: 9000,
          status: "unpaid",
        },
      }),
  },
  customer_statement_share: {
    event: "customer_statement_share",
    titleAr: "كشف حساب",
    titleEn: "Account statement",
    buildContext: () =>
      buildUnifiedContext({
        event: "customer_statement_share",
        customer: { ...CUSTOMER, balance: 9500 },
        statement: {
          periodLabel: "ديسمبر 2026",
          openingBalance: 0,
          totalDebit: 57000,
          totalCredit: 47500,
          closingBalance: 9500,
          transactionsCount: 12,
        },
      }),
  },
  supplier_notice: {
    event: "supplier_notice",
    titleAr: "إشعار حساب المورد",
    titleEn: "Supplier notice",
    buildContext: () =>
      buildUnifiedContext({
        event: "supplier_notice",
        customer: { ...SUPPLIER, balance: 45000 },
      }),
  },
  general_customer_notice: {
    event: "general_customer_notice",
    titleAr: "رسالة عامة للعميل",
    titleEn: "General notice",
    buildContext: () =>
      buildUnifiedContext({
        event: "general_customer_notice",
        customer: { ...CUSTOMER, balance: 4000 },
      }),
  },
  payroll_payment: {
    event: "payroll_payment",
    titleAr: "صرف الرواتب",
    titleEn: "Payroll payment",
    buildContext: () =>
      buildUnifiedContext({
        event: "payroll_payment",
        customer: EMPLOYEE,
        payment: {
          receiptNumber: "PR-202612-0004",
          date: NOW,
          amount: 85000,
          method: METHOD,
          remainingBalance: 0,
          notes: "راتب ديسمبر 2026",
        },
      }),
  },
  employee_payment: {
    event: "employee_payment",
    titleAr: "صرف سلفة موظف",
    titleEn: "Employee advance payment",
    buildContext: () =>
      buildUnifiedContext({
        event: "employee_payment",
        customer: EMPLOYEE,
        payment: {
          receiptNumber: "ADV-202612-0019",
          date: NOW,
          amount: 20000,
          method: METHOD,
          remainingBalance: 0,
          notes: "سلفة على الراتب — تُخصم على ٤ أشهر",
        },
      }),
  },
};

/** تُعيد سيناريو المعاينة لحدث، مع fallback رسالة عامة. */
export function getPreviewScenario(key: CommunicationEventKey): PreviewScenario {
  return COMMUNICATION_PREVIEW_SCENARIOS[key];
}
