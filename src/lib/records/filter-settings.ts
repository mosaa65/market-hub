/**
 * إعدادات الفلترة المحفوظة لكل شاشة سجلات (المبيعات، المشتريات، الكشوفات…).
 *
 * تُحفظ في localStorage على الجهاز، فتبقى بعد الخروج والدخول إلى التطبيق.
 * الإعداد الحالي: الفترة الافتراضية التي تُطبَّق تلقائيًا عند فتح الشاشة.
 */
import { useCallback, useEffect, useState } from "react";
import { isDatePreset, resolveDatePreset, type DatePreset } from "@/lib/records/date-presets";

const STORAGE_PREFIX = "market_hub_records_filter_settings_v1:";
const EVENT_NAME = "market_hub_records_filter_settings_changed";

export interface RecordsFilterSettings {
  /** الفترة الافتراضية عند فتح الشاشة؛ null = بدون فلترة تاريخ (كل السجلات). */
  defaultDatePreset: DatePreset | null;
}

export const DEFAULT_RECORDS_FILTER_SETTINGS: RecordsFilterSettings = {
  defaultDatePreset: null,
};

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${scope}`;
}

function normalize(raw: unknown): RecordsFilterSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_RECORDS_FILTER_SETTINGS;
  const value = raw as Partial<RecordsFilterSettings>;
  return {
    defaultDatePreset: isDatePreset(value.defaultDatePreset) ? value.defaultDatePreset : null,
  };
}

export function getRecordsFilterSettings(scope: string): RecordsFilterSettings {
  if (typeof window === "undefined") return DEFAULT_RECORDS_FILTER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    return raw ? normalize(JSON.parse(raw)) : DEFAULT_RECORDS_FILTER_SETTINGS;
  } catch {
    return DEFAULT_RECORDS_FILTER_SETTINGS;
  }
}

export function saveRecordsFilterSettings(
  scope: string,
  next: RecordsFilterSettings,
): RecordsFilterSettings {
  const value = normalize(next);
  if (typeof window === "undefined") return value;
  try {
    window.localStorage.setItem(storageKey(scope), JSON.stringify(value));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { scope, value } }));
  } catch (error) {
    console.error("Failed to save records filter settings:", error);
  }
  return value;
}

/**
 * فلترة التاريخ الافتراضية لشاشة ما، جاهزة لتكون القيمة الأولية لحالة الفلاتر.
 * مثال: `useState(() => defaultDateFilterValues("sales", "created_at"))`.
 */
export function defaultDateFilterValues(
  scope: string,
  dateKey: string,
): Record<string, { from?: string; to?: string; preset?: string }> {
  const { defaultDatePreset } = getRecordsFilterSettings(scope);
  if (!defaultDatePreset) return {};
  return { [dateKey]: resolveDatePreset(defaultDatePreset) };
}

export function useRecordsFilterSettings(scope: string | undefined) {
  const [settings, setSettings] = useState<RecordsFilterSettings>(() =>
    scope ? getRecordsFilterSettings(scope) : DEFAULT_RECORDS_FILTER_SETTINGS,
  );

  useEffect(() => {
    if (!scope) return;
    setSettings(getRecordsFilterSettings(scope));
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: string; value: RecordsFilterSettings }>).detail;
      if (detail?.scope === scope) setSettings(detail.value);
    };
    window.addEventListener(EVENT_NAME, onChange);
    return () => window.removeEventListener(EVENT_NAME, onChange);
  }, [scope]);

  const save = useCallback(
    (next: RecordsFilterSettings) => {
      if (!scope) return;
      setSettings(saveRecordsFilterSettings(scope, next));
    },
    [scope],
  );

  return { settings, save };
}
