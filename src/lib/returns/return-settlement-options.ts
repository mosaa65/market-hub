/**
 * اشتقاق قسم «التسوية» في شاشة المرتجع من حالة الفاتورة الأصلية.
 *
 * نفس قاعدة الخادم (backend/src/core/database/return-settlement.ts):
 *   open   = إجمالي الفاتورة − المسدد عليها (المسدد يشمل المرتجعات السابقة المسوّاة)
 *   reduce = min(إجمالي المرتجع, open)   ← يُخصم من حساب الطرف أولاً
 *   excess = إجمالي المرتجع − reduce      ← يُصرف نقداً/بنكياً أو يبقى رصيداً دائناً
 *
 * الواجهة تعرض فقط؛ الخادم يعيد الحساب ويعتمد قيمته.
 */
export type ReturnExcessMode = "refund" | "credit";

export interface ReturnSettlementView {
  open: number;
  /** ما يُخصم من ذمة الطرف على الفاتورة. */
  reduce: number;
  /** ما يزيد عن المتبقي على الفاتورة. */
  excess: number;
  /** هل يحتاج المستخدم لاختيار مصير المبلغ الزائد؟ */
  needsExcessChoice: boolean;
  /** ما يمر فعلياً عبر الصندوق/البنك. */
  cashRefund: number;
  /** ما يبقى رصيداً دائناً للطرف (أو لنا عند المورد). */
  partyCredit: number;
  /** هل يلزم اختيار طريقة دفع وصندوق/حساب بنكي؟ */
  requiresPaymentRouting: boolean;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function deriveReturnSettlement(args: {
  returnTotal: number;
  invoiceTotal: number;
  invoicePaid: number;
  excessMode: ReturnExcessMode;
}): ReturnSettlementView {
  const total = Math.max(0, r2(args.returnTotal));
  const open = Math.max(0, r2(args.invoiceTotal - args.invoicePaid));
  const reduce = r2(Math.min(total, open));
  const excess = r2(total - reduce);
  const needsExcessChoice = excess > 0;
  const refund = needsExcessChoice && args.excessMode === "refund";
  return {
    open,
    reduce,
    excess,
    needsExcessChoice,
    cashRefund: refund ? excess : 0,
    partyCredit: needsExcessChoice && !refund ? excess : 0,
    requiresPaymentRouting: refund,
  };
}

/**
 * قيمة `refundMethod` المرسلة للخادم: «credit» كلما لم يكن هناك صرف فعلي،
 * حتى لا يُطلب صندوق لفاتورة آجل غير مسددة ولا يُنشأ أي صرف.
 */
export function refundMethodForRequest(view: ReturnSettlementView, selectedMethod: string): string {
  return view.requiresPaymentRouting ? selectedMethod || "cash" : "credit";
}

/** الافتراضي: صرف نقدي عندما تكون الفاتورة مسددة (كلياً أو جزئياً). */
export function defaultExcessMode(): ReturnExcessMode {
  return "refund";
}
