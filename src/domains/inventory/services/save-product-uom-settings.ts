import { nestApi } from "@/lib/api/nest-client";

export const saveProductUomSettingsFn = async (args: { data: any }) => {
  return nestApi.inventory.saveProductUomSettings({
    ...args.data,
    companyId: args.data.companyId ?? 1,
    barcodes: args.data.barcodes ?? [],
  });
};
