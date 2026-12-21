/** Transport (NestJS) — إعادة احتساب رصيد العميل عبر خادم NestJS المستقل.
 *  نفس العقد السابق (customerId/reason/type) والاستجابة (ok/result). */
import { nestApi } from "@/lib/api/nest-client";

export interface RecalcCustomerBalanceInput {
  customerId: string;
  reason?: string | null;
  type?: string | null;
}

export const recalcCustomerBalanceFn = async (args: { data: RecalcCustomerBalanceInput }) => {
  const res = await nestApi.treasury.recalcCustomerBalance({
    customerId: args.data.customerId,
    reason: args.data.reason ?? undefined,
  });
  return { ok: true as const, result: res as unknown };
};
