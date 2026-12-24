import { useSyncExternalStore } from "react";
import {
  getNumberFormatSettings,
  NUMBER_FORMAT_EVENT,
  type NumberFormatSettings,
} from "@/lib/number-format-settings";

const DIGIT_EVENT = "vortex_digit_preference_changed";

function subscribe(onChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(NUMBER_FORMAT_EVENT, onChange);
  window.addEventListener(DIGIT_EVENT, onChange);
  return () => {
    window.removeEventListener(NUMBER_FORMAT_EVENT, onChange);
    window.removeEventListener(DIGIT_EVENT, onChange);
  };
}

/**
 * يعيد رسم المكوّن عند تغيير دقة العرض أو نمط الأرقام. يُستدعى في غلاف التطبيق
 * حتى تتحدث كل الشاشات فور الحفظ دون إعادة تحميل.
 */
export function useNumberFormatSettings(): NumberFormatSettings {
  return useSyncExternalStore(subscribe, getNumberFormatSettings, getNumberFormatSettings);
}
