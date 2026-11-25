/** Transport (NestJS) — تغيير حالة فترة مالية عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const setPeriodStatusFn = async (args: { data: any }) => {
  await nestApi.accounting.setPeriodStatus(args.data);
  return { ok: true as const, changed: true };
};
