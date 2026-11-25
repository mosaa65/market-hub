/** Transport (NestJS) — حفظ سياسة الصنف عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const saveItemPolicyFn = async (args: { data: any }) => {
  return nestApi.inventory.saveItemPolicy(args.data);
};
