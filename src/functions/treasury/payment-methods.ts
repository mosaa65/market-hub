/** Transport (NestJS) — إعدادات طرق الدفع عبر خادم NestJS المستقل.
 *  create/update/remove/set-default/linkage */
import { nestApi } from "@/lib/api/nest-client";

export const paymentMethodLinkageFn = async () => {
  const { linkage } = await nestApi.treasury.paymentMethodLinkage();
  return linkage;
};

export const createPaymentMethodFn = async (args: { data: any }) => {
  return nestApi.treasury.createPaymentMethod(args.data);
};

export const updatePaymentMethodIdentityFn = async (args: { data: any }) => {
  const { res } = await nestApi.treasury.updatePaymentMethodIdentity(args.data);
  return res;
};

export const removePaymentMethodFn = async (args: { data: { id: string } }) => {
  return nestApi.treasury.removePaymentMethod(args.data.id);
};

export const setPaymentMethodDefaultAccountFn = async (args: {
  data: { methodId: string; accountId: string | null };
}) => {
  const { res } = await nestApi.treasury.setPaymentMethodDefaultAccount(args.data);
  return res;
};
