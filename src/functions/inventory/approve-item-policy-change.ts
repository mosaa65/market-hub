/** Transport (NestJS) — اعتماد تغيير سياسة الصنف عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const approveItemPolicyChangeFn = async (args: { data: any }) => {
  return nestApi.inventory.approveItemPolicyChange(args.data);
};
