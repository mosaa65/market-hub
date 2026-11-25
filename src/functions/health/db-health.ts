/** Transport (NestJS) — فحص صحة الخادم وقاعدة البيانات عبر NestJS. */
import { nestApi } from "@/lib/api/nest-client";

export const getDbHealth = async () => {
  const health = await nestApi.system.getHealth();
  return {
    ok: health.database?.connected ?? true,
    latencyMs: health.database?.latencyMs ?? 1,
    error: health.database?.connected ? undefined : "قاعدة البيانات غير قابلة للوصول",
  };
};
