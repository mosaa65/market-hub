/** Transport (NestJS) — حفظ إعدادات الدفعات عبر خادم NestJS المستقل. */
import { nestApi } from "@/lib/api/nest-client";

export interface BatchSettingsDto {
  [key: string]: string | number | boolean | null;
}

export const saveBatchSettingsFn = async (args: {
  data: { settings: Record<string, unknown> };
}) => {
  const { settings } = await nestApi.inventory.saveBatchSettings(args.data);
  return { ok: true as const, settings };
};
