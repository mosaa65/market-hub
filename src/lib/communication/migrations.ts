/**
 * ترحيل إعدادات المراسلات V1 → V2.
 *
 * القواعد:
 * - السحابة هي المصدر الأعلى؛ localStorage نسخة cache فقط.
 * - لا تُستبدل إعدادات سحابية جديدة (version 2) بإعدادات متصفح قديمة.
 * - V1 يبقى مقروءًا للتوافق طوال فترة التحقق.
 */

import type { CommunicationSettings } from "./settings";
import {
  migrateV1ToV2,
  normalizeEventConfig,
  normalizeSettingsV2,
  type CommunicationSettingsV2,
} from "./settings-v2";

/** يكتشف إصدار الإعدادات المخزّنة. */
export function detectSettingsVersion(value: unknown): 1 | 2 {
  if (value && typeof value === "object" && (value as Record<string, unknown>).version === 2) {
    return 2;
  }
  return 1;
}

/**
 * يحوّل أي إعدادات مخزّنة (V1 أو V2) إلى نموذج V2 صالح.
 * V1 يُرحَّل عبر migrateV1ToV2، وV2 يُطبَّع فقط.
 */
export function toSettingsV2(value: unknown): CommunicationSettingsV2 {
  if (detectSettingsVersion(value) === 2) return normalizeSettingsV2(value);
  if (!value || typeof value !== "object") return normalizeSettingsV2(undefined);
  const v1 = value as Record<string, unknown>;
  const migrated = migrateV1ToV2(v1);
  // إعدادات V2 المحفوظة صراحةً تُدمج فوق نتيجة الترحيل (تُغلب لأنها أحدث).
  const storedV2 = v1.v2Events as Record<string, unknown> | undefined;
  if (storedV2 && typeof storedV2 === "object") {
    for (const [key, config] of Object.entries(storedV2)) {
      if (key in migrated.events && config && typeof config === "object") {
        migrated.events[key as keyof typeof migrated.events] = normalizeEventConfig(
          config,
          key as keyof typeof migrated.events,
        );
      }
    }
  }
  return migrated;
}

/**
 * يقرأ مصدر التخزين (سحابة أو متصفح) ويقرر الأعلى:
 * - إذا احتوت السحابة إعداد V2 فهو المصدر بلا نقاش.
 * - إذا احتوت السحابة V1 والمتصفح V2 (مستخدم حدّث محليًا قبل المزامنة) يُرحَّل V1
 *   ثم يُدمج مع V2 المحلي (المتصفح يفوز في الحقول لأنه أحدث).
 */
export function resolveSettingsSource(cloud: unknown, local: unknown): CommunicationSettingsV2 {
  const cloudVersion = detectSettingsVersion(cloud);
  const localVersion = detectSettingsVersion(local);

  if (cloudVersion === 2) return normalizeSettingsV2(cloud);
  if (localVersion === 2 && cloud == null) return normalizeSettingsV2(local);

  // كلاهما V1 أو السحابة فارغة: رحّل السحابة (أو المحلي إن كانت السحابة فارغة).
  const migrated = toSettingsV2(cloud ?? local);
  if (cloud == null) return migrated;

  // السحابة V1 والمتصفح V1: الترحيل من السحابة هو المعتمد (المصدر الأعلى).
  return migrated;
}

/** نوع مساعد للمستدعين الذين ما زالوا على واجهة V1. */
export function v2FromV1Settings(settings: CommunicationSettings): CommunicationSettingsV2 {
  return migrateV1ToV2(settings as unknown as Record<string, unknown>);
}
