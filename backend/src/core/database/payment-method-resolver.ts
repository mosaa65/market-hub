import type { PoolClient } from "pg";
import { BusinessRuleError } from "@/core/errors/domain-error";

/**
 * B6 / P1-10: الحارس الموحّد لكتابة طريقة الدفع.
 * كل INSERT في الباكند على جدول فيه مُشغّل `trg_four_payment_methods_*`
 * يجب أن يكتب القيمة التي يعيدها `resolve_writable_payment_method` —
 * المُشغّل يقارن القيمة المخزّنة بنتيجة الحل ويرفض أي عدم تطابق.
 * القيمة المخزنة = القيمة القديمة (legacy enum) بعد حلّ الهوية الكتالوجية.
 *
 * ملاحظة: قيمة 'split' ليست وسيلة صرف حقيقية (حالة مستند مجزأ) وتتجاوز
 * الحارس عمدًا — تمرر كما هي فقط لفواتير البيع/المشتريات حيث allow_split=true.
 */
export async function resolveWritablePaymentMethod(
  tx: PoolClient,
  value: string,
  context: string,
): Promise<string> {
  if (value === "split") return "split";
  const { rows } = await tx.query<{ m: string | null }>(
    "SELECT public.resolve_writable_payment_method($1::text, $2::text, true) AS m",
    [value, context],
  );
  const resolved = rows[0]?.m ?? null;
  if (!resolved) {
    throw new BusinessRuleError(`طريقة دفع غير صالحة: ${value || "(فارغ)"}`);
  }
  return resolved;
}

/**
 * مُشغّلات جداول الدفعات/المرتجعات (customer_payments, supplier_payments,
 * sales_returns, purchase_returns) تقبل `allow_credit=false` — الائتمان
 * ليس وسيلة صرف/استرداد فعلية هناك. فحص مبكر برسالة عربية واضحة بدل
 * خطأ المُشغّل الإنجليزي لاحقًا.
 */
export function assertNotCreditTender(method: string, label: string): void {
  if (method === "credit") {
    throw new BusinessRuleError(`الائتمان ليس وسيلة صرف فعلية في ${label} — اختر وسيلة دفع حقيقية`);
  }
}
