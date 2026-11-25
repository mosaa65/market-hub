/** Transport (NestJS) — إنشاء مستند مصروف عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createExpenseFn = async (args: { data: any }) => {
  const res = await nestApi.expenses.createExpense(args.data);
  return { ok: true as const, entry: res };
};
