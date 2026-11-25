/** Transport (NestJS) — مؤشرات الدفعات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const getBatchKpisFn = async (args: { data: { warningDays?: number } }) => {
  const { kpis } = await nestApi.inventory.getBatchKpis(args.data);
  return { kpis };
};
