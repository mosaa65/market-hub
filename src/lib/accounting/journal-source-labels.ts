/**
 * أسماء مصادر القيود المحاسبية (source_type) — مصدر واحد لكل الشاشات.
 *
 * كل قيد يُعرض باسم العملية التي أنشأته (رصيد افتتاحي، فاتورة مبيعات، سند
 * خدمة طحن...). لا يوجد تصنيف «قيد يدوي»: إن ظهر مصدر غير معروف يُشتق اسمه
 * من بادئته، ثم من بيان القيد، وأخيرًا «قيد محاسبي».
 */

export type JournalSourceTone = "success" | "info" | "warning" | "primary" | "danger" | "neutral";

type Label = readonly [ar: string, en: string];

export const JOURNAL_SOURCE_LABELS: Record<string, Label> = {
  // المبيعات والعملاء
  sales_invoice: ["فاتورة مبيعات", "Sales invoice"],
  sale: ["فاتورة مبيعات", "Sales invoice"],
  sales: ["فاتورة مبيعات", "Sales invoice"],
  sales_invoice_edit_reversal: ["تعديل فاتورة مبيعات", "Sales invoice edit"],
  sales_return: ["مرتجع مبيعات", "Sales return"],
  customer_payment: ["تحصيل عميل", "Customer receipt"],
  customer_payment_split: ["تحصيل عميل", "Customer receipt"],
  customer_advance_payment: ["دفعة مقدمة من عميل", "Customer advance"],
  customer_refund: ["رد مبلغ لعميل", "Customer refund"],
  cashier_session: ["جلسة كاشير", "Cashier session"],

  // المشتريات والموردون
  purchase_invoice: ["فاتورة مشتريات", "Purchase invoice"],
  purchase: ["فاتورة مشتريات", "Purchase invoice"],
  purchases: ["فاتورة مشتريات", "Purchase invoice"],
  purchase_invoice_edit_reversal: ["تعديل فاتورة مشتريات", "Purchase invoice edit"],
  purchase_return: ["مرتجع مشتريات", "Purchase return"],
  purchase_landed_cost: ["تكاليف مشتريات إضافية", "Purchase landed cost"],
  supplier_payment: ["سداد مورد", "Supplier payment"],
  supplier_refund: ["استرداد من مورد", "Supplier refund"],

  // المصروفات
  expense: ["مصروف", "Expense"],
  expense_entry: ["مصروف", "Expense"],
  expense_payment: ["سداد مصروف", "Expense payment"],
  expense_reversal: ["عكس مصروف", "Expense reversal"],

  // الخزينة
  treasury_transfer: ["تحويل مالي", "Treasury transfer"],
  treasury_voucher: ["سند خزينة", "Treasury voucher"],
  cheque_clear: ["تحصيل شيك", "Cheque cleared"],
  cheque_bounce: ["شيك مرتجع", "Cheque bounced"],
  owner_drawing: ["مسحوبات المالك", "Owner drawing"],
  fx_revaluation: ["إعادة تقييم العملات", "FX revaluation"],

  // المخزون
  stock_adjustment: ["تسوية مخزون", "Stock adjustment"],
  stock_conversion: ["تحويل مخزني", "Stock conversion"],
  stock_transfer: ["نقل مخزون", "Stock transfer"],
  direct_stock_in: ["إدخال مخزون مباشر", "Direct stock in"],
  batch_adjustment: ["تسوية دفعة مخزون", "Batch adjustment"],
  batch_deletion: ["حذف دفعة مخزون", "Batch deletion"],
  custody_intake: ["استلام أمانة", "Custody intake"],
  custody_delivery: ["تسليم أمانة", "Custody delivery"],

  // الأرصدة الافتتاحية
  opening_balance: ["رصيد افتتاحي", "Opening balance"],
  opening_balance_reversal: ["عكس رصيد افتتاحي", "Opening balance reversal"],
  opening_cutover: ["رصيد افتتاحي", "Opening balance"],
  it_opening: ["رصيد افتتاحي", "Opening balance"],

  // الإنتاج
  production_order: ["أمر إنتاج", "Production order"],
  production_material: ["صرف مواد للإنتاج", "Production material issue"],
  production_material_issue: ["صرف مواد للإنتاج", "Production material issue"],
  production_expense_allocation: ["تكلفة مباشرة للإنتاج", "Direct production cost"],
  production_direct_cost_payment: ["سداد تكلفة إنتاج مباشرة", "Production direct cost payment"],
  production_output: ["ناتج الإنتاج", "Production output"],
  production_completion: ["إقفال تشغيلة الإنتاج", "Production completion"],
  production_reversal: ["عكس تشغيلة إنتاج", "Production reversal"],
  production_reversal_output: ["عكس ناتج الإنتاج", "Production output reversal"],
  production_reversal_material: ["عكس صرف مواد الإنتاج", "Production material reversal"],
  production_order_edit_reversal: ["تعديل أمر إنتاج", "Production order edit"],
  production_legacy_repair: ["تصحيح قيود إنتاج سابقة", "Production posting repair"],
  production_legacy_reclass: ["إعادة تبويب قيود إنتاج", "Production reclassification"],
  smart_manufacture: ["أمر تصنيع ذكي", "Smart manufacture"],

  // المطحنة
  milling_service_document: ["سند خدمة طحن", "Milling service"],
  milling_fuel: ["وقود المطحنة", "Milling fuel"],
  milling_fuel_cost: ["تكلفة وقود المطحنة", "Milling fuel cost"],
  milling_fee_overpayment: ["رصيد دائن من فرق أجور الطحن", "Milling fee overpayment credit"],
  milling_fuel_reversal: ["عكس وقود المطحنة", "Milling fuel reversal"],
  milling_direct_labor: ["عمالة مباشرة — المطحنة", "Milling direct labor"],
  milling_packaging: ["تعبئة المطحنة", "Milling packaging"],
  milling_packaging_cost: ["تكلفة تعبئة المطحنة", "Milling packaging cost"],
  milling_packaging_exchange: ["تبادل أكياس المطحنة", "Milling bag exchange"],
  milling_packaging_reversal: ["عكس تعبئة المطحنة", "Milling packaging reversal"],
  milling_consumed: ["استهلاك رسوم طحن مقدمة", "Prepaid milling fee used"],
  milling_reversed: ["عكس طحن", "Milling reversal"],
  intake_invoiced: ["فوترة استلام حبوب", "Grain intake invoiced"],
  intake_edit: ["تعديل استلام حبوب", "Grain intake edit"],

  // الموارد البشرية
  hr_payroll_run: ["مسير رواتب", "Payroll run"],
  hr_payroll_payment: ["صرف رواتب", "Payroll payment"],
  payroll_payment: ["صرف رواتب", "Payroll payment"],
  salary_payment: ["صرف رواتب", "Payroll payment"],
  hr_loan_disbursement: ["صرف سلفة موظف", "Employee loan"],
  hr_eos_provision: ["مخصص نهاية الخدمة", "End-of-service provision"],
  hr_eos_settlement: ["تسوية نهاية الخدمة", "End-of-service settlement"],
  hr_eos_payment: ["صرف نهاية الخدمة", "End-of-service payment"],
  hr_statutory_remittance: ["توريد استقطاعات نظامية", "Statutory remittance"],

  // المحاسبة العامة
  journal_entry: ["عكس قيد", "Journal reversal"],
  journal_reversal: ["عكس قيد", "Journal reversal"],
  reversal: ["عكس قيد", "Journal reversal"],
  fiscal_year_close: ["إقفال السنة المالية", "Fiscal year close"],
  fiscal_year_close_reversal: ["عكس إقفال السنة المالية", "Fiscal year close reversal"],
};

/** عائلات المصادر لاشتقاق اسم مفهوم لأي مصدر جديد لم يُضف بعد. */
const PREFIX_LABELS: Array<[prefix: string, label: Label]> = [
  ["opening", ["رصيد افتتاحي", "Opening balance"]],
  ["milling_", ["عملية مطحنة", "Milling operation"]],
  ["intake_", ["عملية مطحنة", "Milling operation"]],
  ["production_", ["عملية إنتاج", "Production operation"]],
  ["hr_", ["عملية موارد بشرية", "HR operation"]],
  ["payroll", ["صرف رواتب", "Payroll payment"]],
  ["sales_", ["عملية مبيعات", "Sales operation"]],
  ["customer_", ["عملية عميل", "Customer operation"]],
  ["purchase", ["عملية مشتريات", "Purchase operation"]],
  ["supplier_", ["عملية مورد", "Supplier operation"]],
  ["expense", ["مصروف", "Expense"]],
  ["stock_", ["عملية مخزون", "Stock operation"]],
  ["batch_", ["عملية مخزون", "Stock operation"]],
  ["treasury_", ["عملية خزينة", "Treasury operation"]],
  ["cheque_", ["عملية شيك", "Cheque operation"]],
  ["fiscal_", ["إقفال السنة المالية", "Fiscal year close"]],
];

const normalizeSource = (source: string | null | undefined) => (source ?? "").toLowerCase().trim();

/** يستخرج اسم العملية من بيان القيد، مثل «رصيد افتتاحي OB-0001» → «رصيد افتتاحي OB-0001». */
function labelFromMemo(memo: string | null | undefined): string | null {
  const text = (memo ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const head = text.split(/ — | - |:|\n/)[0].trim();
  if (!head) return null;
  return head.length > 40 ? `${head.slice(0, 40).trim()}…` : head;
}

export function journalSourceLabel(
  source: string | null | undefined,
  lang: string,
  memo?: string | null,
): string {
  const ar = lang === "ar";
  const key = normalizeSource(source);
  if (key) {
    const exact = JOURNAL_SOURCE_LABELS[key];
    if (exact) return exact[ar ? 0 : 1];
    if (key.endsWith("_reversal")) {
      const base = JOURNAL_SOURCE_LABELS[key.slice(0, -"_reversal".length)];
      if (base) return ar ? `عكس ${base[0]}` : `${base[1]} reversal`;
    }
    const family = PREFIX_LABELS.find(([prefix]) => key.startsWith(prefix));
    if (family) return family[1][ar ? 0 : 1];
  }
  return labelFromMemo(memo) ?? (ar ? "قيد محاسبي" : "Journal entry");
}

export function journalSourceTone(source: string | null | undefined): JournalSourceTone {
  const key = normalizeSource(source);
  if (key.endsWith("_reversal") || key.endsWith("_return") || key === "journal_entry")
    return "danger";
  if (key === "reversal" || key === "cheque_bounce" || key === "milling_reversed") return "danger";
  if (
    key.startsWith("sales") ||
    key === "sale" ||
    key.startsWith("customer_") ||
    key === "cashier_session" ||
    key === "milling_service_document"
  )
    return "success";
  if (key.startsWith("purchase") || key.startsWith("supplier_")) return "info";
  if (key.startsWith("expense") || key.startsWith("hr_") || key.includes("payroll"))
    return "warning";
  if (
    key.startsWith("production_") ||
    key.startsWith("milling_") ||
    key.startsWith("intake_") ||
    key === "smart_manufacture" ||
    key.startsWith("stock_")
  )
    return "primary";
  return "neutral";
}
