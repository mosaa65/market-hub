/**
 * Transport (NestJS) — سند قبض من مورد لاسترداد رصيد مدفوع له مقدمًا.
 *
 * العكس المحاسبي لسند الصرف: مدين الصندوق أو البنك / دائن ذمم الموردين 2111،
 * ويُسجَّل في دفتر المورد كحركة دائنة ترجع رصيده المدين نحو الصفر.
 */
import { nestApi } from "@/lib/api/nest-client";

export interface RefundSupplierAdvanceInput {
  supplierId: string;
  amount: number;
  paymentMethod?: string | null;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  refundDate?: string | null;
  reference?: string | null;
  notes?: string | null;
}

export const refundSupplierAdvanceFn = async (args: { data: RefundSupplierAdvanceInput }) => {
  const result = await nestApi.treasury.refundSupplierAdvance(args.data);
  return { ...result, ok: true as const };
};
