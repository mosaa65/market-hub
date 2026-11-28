/** Transport (NestJS) — سند صرف لمورد عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const recordSupplierPaymentFn = async (args: { data: any }) => {
  const result = await nestApi.treasury.recordSupplierPayment(args.data);
  return {
    ok: true as const,
    paymentId: result.paymentId,
    voucherId: result.paymentId,
    voucherNumber: result.voucherNumber,
    journalEntryId: result.journalEntryId,
    newBalance: result.newBalance,
  };
};
