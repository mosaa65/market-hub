import { BusinessRuleError } from "../../../core/errors/domain-error";

/**
 * قواعد المورد النقدي للنظام (system_key = CASH_SUPPLIER).
 *
 * المورد النقدي معاملاته نقدية وفورية دائمًا ورصيده صفر، فلا يُسمح معه بأي أثر
 * يجعل له علينا ذمة (شراء آجل) أو يجعل لنا عنده رصيدًا (مرتجع على الحساب).
 */
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const CASH_SUPPLIER_DEFERRED_PURCHASE_MESSAGE =
  "لا يمكن الشراء بالآجل من المورد النقدي؛ يجب سداد كامل قيمة الفاتورة أو اختيار مورد مسجّل";

export const CASH_SUPPLIER_CREDIT_RETURN_MESSAGE =
  "لا يمكن تسجيل مرتجع على حساب المورد النقدي؛ المورد النقدي لا يحمل رصيدًا، فيجب استرداد قيمة المرتجع نقدًا أو بنكيًا";

export const CASH_SUPPLIER_CREDIT_COST_MESSAGE =
  "لا يمكن تسجيل تكلفة شراء إضافية بالآجل على المورد النقدي؛ اختر سدادًا نقديًا أو مورداً مسجّلاً";

/** يرفض فاتورة شراء من المورد النقدي يبقى عليها أي جزء آجل. */
export function assertCashSupplierPurchaseFullyPaid(args: {
  total: number;
  paid: number;
  deferredAllocated?: number | null;
}): void {
  const remaining = r2(Number(args.total) - Number(args.paid));
  const deferred = r2(Number(args.deferredAllocated ?? 0));
  if (remaining > 0 || deferred > 0) {
    throw new BusinessRuleError(CASH_SUPPLIER_DEFERRED_PURCHASE_MESSAGE);
  }
}

/** يرفض تكلفة إضافية آجلة محمّلة على المورد النقدي. */
export function assertNoCreditCostOnCashSupplier(
  costs: ReadonlyArray<{ paymentMethod?: string | null; supplierId?: string | null }>,
  cashSupplierIds: ReadonlySet<string>,
): void {
  for (const cost of costs) {
    if (
      (cost.paymentMethod || "cash") === "credit" &&
      cost.supplierId &&
      cashSupplierIds.has(cost.supplierId)
    ) {
      throw new BusinessRuleError(CASH_SUPPLIER_CREDIT_COST_MESSAGE);
    }
  }
}

/** يرفض مرتجع مشتريات للمورد النقدي يُنشئ رصيدًا لنا عنده أو يسوّى على حسابه. */
export function assertCashSupplierReturnRefunded(args: {
  toSupplierCredit: boolean;
  partySettled: number;
}): void {
  if (args.toSupplierCredit || r2(args.partySettled) > 0) {
    throw new BusinessRuleError(CASH_SUPPLIER_CREDIT_RETURN_MESSAGE);
  }
}

const formatQty = (n: number) => String(Number(n.toFixed(3)));

/**
 * رسالة رفض مرتجع يتجاوز ما تبقى من بضاعة الفاتورة بعد البيع. الكميات تصل
 * بالوحدة الأساسية وتُعرض بوحدة سطر الفاتورة.
 */
export function purchaseReturnSoldQuantityMessage(args: {
  soldQty: number;
  returnableQty: number;
  factor: number;
}): string {
  const factor = args.factor > 0 ? args.factor : 1;
  const sold = formatQty(args.soldQty / factor);
  const returnable = formatQty(Math.max(0, args.returnableQty) / factor);
  if (args.soldQty > 0) {
    return `تم بيع ${sold} من كمية هذا الصنف في الفاتورة؛ لا يمكن إرجاع إلا الكمية المتبقية (${returnable})`;
  }
  return `كمية المرتجع تتجاوز الكمية المتبقية من الفاتورة (${returnable})`;
}
