/** Transport (NestJS) — دفعة مقدمة من عميل عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export interface RecordCustomerAdvancePaymentInput {
  customerId: string;
  amount: number;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  method: string;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  paymentDate?: string | null;
  note?: string | null;
}

export const recordCustomerAdvancePaymentFn = async (args: {
  data: RecordCustomerAdvancePaymentInput;
}) => {
  const { paymentId } = await nestApi.treasury.recordCustomerAdvancePayment(args.data);
  return { ok: true as const, paymentId };
};
