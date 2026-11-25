/** Transport (NestJS) — سندات القبض والصرف العامة عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export const saveTreasuryVoucherFn = async (args: { data: any }) => {
  const res = await nestApi.treasury.saveTreasuryVoucher(args.data);
  return { ok: true as const, ...res };
};

export const postTreasuryVoucherFn = async (args: { data: { voucherId: string } }) => {
  const res = await nestApi.treasury.postTreasuryVoucher(args.data);
  return { ok: true as const, ...res };
};

export const reverseTreasuryVoucherFn = async (args: {
  data: { voucherId: string; reason: string };
}) => {
  const res = await nestApi.treasury.reverseTreasuryVoucher(args.data);
  return { ok: true as const, ...res };
};
