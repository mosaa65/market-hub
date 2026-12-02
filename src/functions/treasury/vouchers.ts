/** Transport (NestJS) — سندات القبض والصرف العامة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const saveTreasuryVoucherFn = async (args: { data: any }) => {
  const res = await nestApi.treasury.saveTreasuryVoucher(args.data);
  return { ...res, ok: true as const };
};

export const postTreasuryVoucherFn = async (args: { data: { voucherId: string } }) => {
  const res = await nestApi.treasury.postTreasuryVoucher(args.data);
  return { ...res, ok: true as const };
};

export const reverseTreasuryVoucherFn = async (args: {
  data: { voucherId: string; reason: string };
}) => {
  const res = await nestApi.treasury.reverseTreasuryVoucher(args.data);
  return { ...res, ok: true as const };
};
