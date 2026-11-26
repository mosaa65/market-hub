import {
  DomainError,
  BusinessRuleError,
  ConflictError,
  IntegrityError,
  ValidationError,
} from "./domain-error";

interface PgErrorLike {
  code?: string;
  constraint?: string;
  detail?: string;
  table?: string;
  column?: string;
  message?: string;
}

/**
 * B7: خريطة تعريب رسائل القيود المالية — اسم القيد/المشغّل → رسالة عربية واضحة
 * تُعرض للمستخدم بدل النص الإنجليزي التقني الخام من PostgreSQL.
 */
const CONSTRAINT_MESSAGES_AR: Record<string, string> = {
  // ── فواتير المبيعات ──
  sales_invoice_item_batch_allocations_quantity_check: "كمية تخصيص الدفعة يجب أن تكون أكبر من صفر",
  sales_invoice_items_base_unit_price_nonnegative: "سعر الوحدة الأساسي لا يمكن أن يكون سالباً",
  sales_invoice_items_uom_snapshot_check:
    "بيانات وحدة القياس غير مكتملة/غير متوافقة — أدخل الكمية والسعر بوحدة أساسية صحيحة",
  sales_invoice_items_line_type_valid: "نوع سطر البيع غير صالح",
  sales_invoice_items_stock_effect_valid: "أثر المخزون للسطر غير صالح",
  sales_invoices_totals_add_up: "الإجمالي لا يطابق المجموع الفرعي + الضريبة − الخصم",
  sales_invoices_paid_not_negative: "المبلغ المدفوع لا يمكن أن يكون سالباً",
  sales_invoices_status_check: "حالة فاتورة البيع غير صالحة",
  reject_paid_credit_sale_creation: "فاتورة بائتمان لا تقبل مبلغاً مدفوعاً — اترك المبلغ صفراً",
  guard_split_tender_approved:
    "قسط بطريقة دفع غير معتمدة — القنوات المسموحة: نقدية / تحويل بنكي / محفظة",
  trg_split_balance: "الدفع المجزأ يتطلب صفين على الأقل ومجموعها = المدفوع",
  customer_payments_amount_check: "مبلغ سند القبض يجب أن يكون أكبر من صفر",
  customer_ledger_check1: "حركة دفتر العميل يجب أن تحمل مبلغاً (مدين أو دائن)",
  customer_ledger_check: "حركة دفتر العميل لا يمكن أن تكون مدينة ودائنة معاً",
  customer_ledger_entry_type_check: "نوع حركة دفتر العميل غير صالح",
  customers_credit_limit_nonnegative: "حد الائتمان لا يمكن أن يكون سالباً",
  // ── المشتريات ──
  purchase_invoice_items_quantity_check: "كمية سطر الشراء يجب أن تكون أكبر من صفر",
  purchase_invoice_items_unit_cost_check: "سعر التكلفة لا يمكن أن يكون سالباً",
  purchase_invoices_totals_add_up: "الإجمالي لا يطابق المجموع الفرعي + الضريبة − الخصم",
  suppliers_system_flag_shape: "بيانات المورد النظامي غير متسقة",
  supplier_ledger_check1: "حركة دفتر المورد يجب أن تحمل مبلغاً (مدين أو دائن)",
  supplier_ledger_check: "حركة دفتر المورد لا يمكن أن تكون مدينة ودائنة معاً",
  supplier_payments_amount_check: "مبلغ سند الصرف يجب أن يكون أكبر من صفر",
  // ── المخزون ──
  stock_movements_adjustment_reason_required:
    "التسوية المخزنية تتطلب سبباً واضحاً — أدخل ملاحظة للتعديل",
  stock_movements_quantity_check: "كمية حركة المخزون يجب أن تكون أكبر من صفر",
  inventory_quantity_nonnegative: "الرصيد المخزني لا يمكن أن يصبح سالباً — الرصيد المتاح لا يكفي",
  item_cost_transactions_direction_check: "اتجاه حركة التكلفة غير صالح",
  stock_transfer_items_quantity_check: "كمية التحويل يجب أن تكون أكبر من صفر",
  stock_transfers_check: "مستودع المصدر والمستودع الهدف متطابقان",
  // ── المصروفات ──
  expense_lines_amount_check: "مبلغ بند المصروف يجب أن يكون أكبر من صفر",
  expense_entries_paid_requires_post: "لا يمكن سداد مصروف غير مرحل — اعتمده ورحّله أولاً",
  expense_entries_status_check: "حالة المصروف غير صالحة",
  expense_payments_amount_check: "مبلغ السداد يجب أن يكون أكبر من صفر",
  // ── الإنتاج ──
  production_orders_posted_has_completion: "أمر الإنتاج المرحل يتطلب تاريخ إكمال",
  production_order_items_quantity_check: "كمية أمر الإنتاج يجب أن تكون أكبر من صفر",
  uom_snapshot_check: "بيانات وحدة القياس غير مكتملة للأمر الإنتاجي",
  // ── الأمانات والمطحنة ──
  custody_ledger_invoice_only_money_check: "صف أمانة مرتبط بفاتورة خدمة يجب أن يحمل السعر والمبلغ",
  custody_entry_type_check: "نوع حركة الأمانة غير صالح",
  custody_bags_nonnegative: "عدد الأكياس لا يمكن أن يكون سالباً",
  custody_kg_nonnegative: "الوزن لا يمكن أن يكون سالباً",
  // ── الشيكات والخزينة ──
  cheques_register_amount_check: "قيمة الشيك يجب أن تكون أكبر من صفر",
  cheques_register_status_check: "حالة الشيك غير صالحة",
  treasury_voucher_number_unique: "رقم السند مكرر — أعد المحاولة",
  // ── عامة ──
  fiscal_year_not_null: "السنة المالية مطلوبة للأرصدة الافتتاحية",
};

/** قيد/مُشغّل مُشفّر جزئياً في الرسالة — يُطابق بالاحتواء لا التساوي. */
const CONSTRAINT_PATTERN_MESSAGES: Array<[RegExp, string]> = [
  [/unique/i, "قيمة مكررة — هذه البيانات مسجلة بالفعل"],
  [/_fkey$/, "مرجع غير صالح — العنصر المرتبط غير موجود أو محذوف"],
  [/_check$/, "قيمة غير مطابقة لقواعد البيانات — تحقق من الحقول المدخلة"],
  [/amount.*check|.*_amount/i, "مبلغ غير صالح — يجب أن يكون موجباً ومتطابقاً"],
  [/paid|payment/i, "بيانات السداد غير صالحة"],
  [/credit_limit/i, "تجاوز حد الائتمان للعميل"],
  [/insufficient|balance/i, "الرصيد غير كافٍ لإتمام العملية"],
  [/four_payment_methods/i, "طريقة الدفع غير معتمدة لهذه العملية"],
];

/** استخراج رسالة عربية من اسم القيد إن وُجدت، وإلا null. */
function translateConstraint(constraint: string | undefined): string | null {
  if (!constraint) return null;
  const exact = CONSTRAINT_MESSAGES_AR[constraint];
  if (exact) return exact;
  for (const [pattern, message] of CONSTRAINT_PATTERN_MESSAGES) {
    if (pattern.test(constraint)) return message;
  }
  return null;
}

export function mapPgError(err: unknown): DomainError {
  const e = err as PgErrorLike;
  if (!e || typeof e.code !== "string") {
    return new DomainError(
      "INTERNAL",
      (err as Error)?.message ?? "خطأ غير معروف",
      undefined,
      false,
    );
  }
  switch (e.code) {
    case "23505": // unique_violation
    case "23514": // check_violation
    case "23000": // integrity_constraint_violation
    case "23001": // restrict_violation
      // B7: الرسالة المعربّة من خريطة القيود تُفضّل على النص الخام
      return new ConflictError(
        translateConstraint(e.constraint) ?? e.message ?? "قيمة مكررة أو مخالفة لقيد",
        {
          constraint: e.constraint,
          table: e.table,
          detail: e.detail,
        },
      );
    case "23503": // foreign_key_violation
    case "23502": // not_null_violation
      return new IntegrityError(
        translateConstraint(e.constraint) ?? e.message ?? "مخالفة تكامل مرجعي",
        {
          constraint: e.constraint,
          column: e.column,
          table: e.table,
        },
      );
    case "23508":
    case "23P01": // exclusion_violation
      return new ConflictError(
        translateConstraint(e.constraint) ?? e.message ?? "مخالفة قيد استبعاد",
        { constraint: e.constraint },
      );
    case "P0001": // raise_exception
      return new BusinessRuleError(e.message ?? "رُفضت العملية بقاعدة عمل");
    case "40001": // serialization_failure
    case "40P01": // deadlock_detected
      return new DomainError("CONFLICT", "تعارض تزامن — أعد المحاولة", { pgCode: e.code });
    case "22P02":
    case "22001":
    case "22003":
    case "22007":
      return new ValidationError(e.message ?? "قيمة غير صحيحة", { column: e.column });
    case "28P01":
      return new DomainError("INTERNAL", "فشل مصادقة قاعدة البيانات", undefined, false);
    case "57014": // query_canceled (statement_timeout)
      return new DomainError("CONFLICT", "انتهت مهلة العملية — أعد المحاولة");
    default:
      return new DomainError(
        "INTERNAL",
        e.message ?? "خطأ في قاعدة البيانات",
        { pgCode: e.code, detail: e.detail },
        false,
      );
  }
}
