/** Transport (NestJS) — تحصيل/ارتداد الشيكات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export interface ClearChequeInput {
  chequeId: string;
  clearingBankAccountId: string;
  clearedDate?: string | null;
  notes?: string | null;
}

export const clearChequeFn = async (args: { data: ClearChequeInput }) => {
  const result = await nestApi.treasury.clearCheque(args.data);
  return result;
};

export interface BounceChequeInput {
  chequeId: string;
  reason?: string | null;
}

export const bounceChequeFn = async (args: { data: BounceChequeInput }) => {
  const result = await nestApi.treasury.bounceCheque(args.data);
  return result;
};
