/** Transport (NestJS) — سند قبض من عميل عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const recordCustomerPaymentFn = async (args: { data: any }) => {
  const { paymentId, receiptNumber, newBalance } = await nestApi.treasury.recordCustomerPayment(
    args.data,
  );
  return { ok: true as const, paymentId, receiptNumber, newBalance };
};
