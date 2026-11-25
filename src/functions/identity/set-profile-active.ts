/**
 * Transport (NestJS) — تنشيط أو تعطيل حساب المستخدم عبر خادم NestJS المستقل.
 */
import { nestApi } from "@/lib/api/nest-client";

export const activateProfile = async (args: { data: { userId: string; isActive: boolean } }) => {
  const res = await nestApi.identity.setProfileActive(args.data);
  return { ok: true as const, message: res.message };
};
