/** Transport (NestJS) — مرتجع مبيعات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const createSalesReturnFn = async (args: { data: any }) => {
  const { returnId, returnNumber, total } = await nestApi.sales.createSalesReturn(args.data);
  return { ok: true as const, returnId, returnNumber, total };
};

export const createCatalogSalesReturnFn = async (args: { data: any }) => {
  const { returnId, returnNumber, total } = await nestApi.sales.createSalesReturn({
    ...args.data,
    invoiceId: args.data.invoiceId ?? null,
  });
  return { ok: true as const, returnId, returnNumber, total };
};
