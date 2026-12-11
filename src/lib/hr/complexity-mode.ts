/**
 * HR Complexity Mode — وضع الموارد البشرية (أساسي / متقدم).
 *
 * المنشآت الصغيرة تعمل "كل يوم براتب شهري" — لا تحتاج حضور/انصراف أو
 * إجازات أو عُهداً أو مكوّنات رواتب. في الوضع "أساسي" (الافتراضي) تُخفى
 * كل هذه الواجهات من القائمة والبحث، وتبقى متاحة بالكامل في الوضع
 * "متقدم" للمنشآت الكبيرة.
 *
 * الوضع مخزّن محلياً (localStorage) الآن؛ يمكن لاحقاً رفعه إلى إعدادات
 * المنشأة في القاعدة بدون تغيير واجهة هذا الموديول.
 */

import { useCallback, useEffect, useState } from "react";

export type HrComplexityMode = "basic" | "advanced";

const STORAGE_KEY = "hr_complexity_mode";

/** معرّفات الواجهات المتقدمة — تُخفى في الوضع الأساسي. */
export const HR_ADVANCED_ROUTE_IDS = new Set<string>([
  "hr-departments",
  "hr-positions",
  "hr-attendance",
  "hr-attendance-import",
  "hr-shifts",
  "hr-holidays",
  "hr-leaves",
  "hr-overtime",
  "hr-payroll-adjustments",
  "hr-components",
  "hr-ledger-mappings",
  "hr-payslips",
  "hr-terminations",
  "hr-documents",
  "hr-assets",
]);

function readStoredMode(): HrComplexityMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === "advanced" ? "advanced" : "basic";
  } catch {
    return "basic";
  }
}

export function useHrComplexityMode() {
  const [mode, setMode] = useState<HrComplexityMode>(readStoredMode);

  useEffect(() => {
    /** مزامنة بين التبويبات المفتوحة. */
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setMode(readStoredMode());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const set = useCallback((next: HrComplexityMode) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* تجاهل — البيئة قد تمنع التخزين */
    }
    setMode(next);
  }, []);

  const isAdvanced = mode === "advanced";
  return { mode, isAdvanced, setAdvanced: () => set("advanced"), setBasic: () => set("basic") };
}

/** هل تظهر هذه الواجهة في وضع الموارد البشرية الحالي؟ */
export function isHrRouteVisible(id: string | undefined, isAdvanced: boolean): boolean {
  if (isAdvanced) return true;
  return !HR_ADVANCED_ROUTE_IDS.has(id ?? "");
}
