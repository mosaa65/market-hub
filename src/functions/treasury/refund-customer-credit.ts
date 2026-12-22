/**
 * Transport (NestJS) — سند صرف عميل من رصيده الدائن.
 *
 * العكس المحاسبي لسند القبض: مدين ذمم العملاء 1211 / دائن الصندوق أو البنك،
 * ويُسجَّل في دفتر العميل كحركة مدينة ترجع رصيده الدائن نحو الصفر.
 */
import { nestApi } from "@/lib/api/nest-client";

export interface RefundCustomerCreditInput {
  customerId: string;
  amount: number;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentMethod?: string | null;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentDate?: string | null;
  reference?: string | null;
  notes?: string | null;
}

export const refundCustomerCreditFn = async (args: { data: RefundCustomerCreditInput }) => {
  const result = await nestApi.treasury.refundCustomerCredit(args.data);
  return { ...result, ok: true as const };
};
