/** Transport (NestJS) — تحصيل مجزأ (استبدال record_customer_payment_splits). */
import { nestApi } from "@/lib/api/nest-client";

export const recordCustomerPaymentSplitsFn = async (args: { data: any }) => {
  const { paymentId, receiptNumber } = await nestApi.treasury.recordCustomerPaymentSplits(
    args.data,
  );
  return { ok: true as const, paymentId, receiptNumber };
};
