/** Transport — دليل الحسابات وكشف المورد عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const chartOfAccountsFn = async () => {
  const { tree } = await nestApi.reports.getChartOfAccountsTree();
  return tree as Array<Record<string, unknown>>;
};

export const supplierStatementFn = async (args: {
  data: { supplierId: string; startDate?: string | null; endDate?: string | null };
}) => {
  const { statement } = await nestApi.reports.getSupplierStatement({
    supplierId: args.data.supplierId,
    startDate: args.data.startDate ?? null,
    endDate: args.data.endDate ?? null,
  });
  return statement as Array<Record<string, unknown>>;
};
