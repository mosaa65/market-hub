/**
 * Transport (NestJS) — استرداد رصيد دائن لعميل عبر خادم NestJS المستقل.
 *
 * العكس المحاسبي للسداد: مدين ذمة العميل 2121 / دائن الصندوق أو البنك.
 * يُنفّذ عبر سند صرف موجّه للعميل في وحدة الخزينة بنفس العقد السابق.
 */
import { nestApi } from "@/lib/api/nest-client";

export interface RefundCustomerCreditInput {
  customerId: string;
  amount: number;
  paymentMethod?: string | null;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentDate?: string | null;
  notes?: string | null;
}

export const refundCustomerCreditFn = async (args: { data: RefundCustomerCreditInput }) => {
  const result = await nestApi.treasury.refundCustomerCredit(args.data);
  return { ok: true as const, ...result };
};
