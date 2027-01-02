/**
 * إعدادات وتخصيص التنبيهات لكل مستخدم حسب الدور (دوال نقية قابلة للاختبار).
 */

import type { AlertKind, FilterableAlert } from "./alert-filters";
import type { StorageLike } from "./alert-state";

export const ALERT_CATEGORY_KEYS = [
  "stock",
  "expiry",
  "stagnant",
  "debts",
  "cash",
  "audit",
  "backup",
] as const;

export type AlertCategoryKey = (typeof ALERT_CATEGORY_KEYS)[number];

export interface AlertPreferences {
  enabledCategories: Record<AlertCategoryKey, boolean>;
  /** عدد أيام التنبيه قبل انتهاء صلاحية الدفعة (1..365). */
  batchWarningDays: number;
  /** عدد أيام عدم الحركة لاعتبار الصنف راكداً (7..365). */
  stagnantDays: number;
  /** الحد التنبيهي لانخفاض رصيد الصندوق (>= 0). */
  cashLowThreshold: number;
  /** عرض التنبيهات الحرجة فقط عند التفعيل. */
  onlyCritical: boolean;
}

export const DEFAULT_STAGNANT_DAYS = 60;
export const DEFAULT_CASH_LOW_THRESHOLD = 500;
export const DEFAULT_BATCH_WARNING_DAYS = 30;

function allCategories(value: boolean): Record<AlertCategoryKey, boolean> {
  return {
    stock: value,
    expiry: value,
    stagnant: value,
    debts: value,
    cash: value,
    audit: value,
    backup: value,
  };
}

const ROLE_DEFAULT_CATEGORIES: Record<string, readonly AlertCategoryKey[]> = {
  owner: ALERT_CATEGORY_KEYS,
  manager: ALERT_CATEGORY_KEYS,
  accountant: ["debts", "cash", "audit", "backup"],
  cashier: ["cash", "debts"],
  warehouse: ["stock", "expiry", "stagnant"],
};

export function clampAlertThresholds(
  input: Pick<AlertPreferences, "batchWarningDays" | "stagnantDays" | "cashLowThreshold">,
): Pick<AlertPreferences, "batchWarningDays" | "stagnantDays" | "cashLowThreshold"> {
  const safeNum = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const batchWarningDays = Math.min(
    365,
    Math.max(1, Math.round(safeNum(input.batchWarningDays, DEFAULT_BATCH_WARNING_DAYS))),
  );
  const stagnantDays = Math.min(
    365,
    Math.max(7, Math.round(safeNum(input.stagnantDays, DEFAULT_STAGNANT_DAYS))),
  );
  const cashLowThreshold = Math.max(
    0,
    Math.round(safeNum(input.cashLowThreshold, DEFAULT_CASH_LOW_THRESHOLD) * 100) / 100,
  );
  return { batchWarningDays, stagnantDays, cashLowThreshold };
}

export function defaultPreferencesForRoles(
  roles: readonly string[] = [],
  batchDefaultDays: number = DEFAULT_BATCH_WARNING_DAYS,
): AlertPreferences {
  const normalized = roles.map((r) => String(r).trim().toLowerCase()).filter(Boolean);
  let enabled: Record<AlertCategoryKey, boolean>;

  if (normalized.length === 0) {
    enabled = allCategories(true);
  } else {
    let matchedAny = false;
    enabled = allCategories(false);
    for (const role of normalized) {
      const cats = ROLE_DEFAULT_CATEGORIES[role];
      if (!cats) continue;
      matchedAny = true;
      for (const cat of cats) {
        enabled[cat] = true;
      }
    }
    if (!matchedAny) {
      enabled = allCategories(true);
    }
  }

  return {
    enabledCategories: enabled,
    ...clampAlertThresholds({
      batchWarningDays: batchDefaultDays || DEFAULT_BATCH_WARNING_DAYS,
      stagnantDays: DEFAULT_STAGNANT_DAYS,
      cashLowThreshold: DEFAULT_CASH_LOW_THRESHOLD,
    }),
    onlyCritical: false,
  };
}

export function alertCategoryForKind(kind: AlertKind): AlertCategoryKey {
  switch (kind) {
    case "negative":
    case "out":
    case "low":
      return "stock";
    case "expiry":
      return "expiry";
    case "stagnant":
      return "stagnant";
    case "debt_c":
    case "debt_s":
      return "debts";
    case "cash_variance":
    case "cash_low":
      return "cash";
    case "invoice_audit":
      return "audit";
    case "backup_due":
      return "backup";
  }
}

export function matchesAlertPreferences(
  alert: Pick<FilterableAlert, "kind" | "severity">,
  prefs: AlertPreferences,
): boolean {
  const cat = alertCategoryForKind(alert.kind);
  if (!prefs.enabledCategories[cat]) return false;
  if (prefs.onlyCritical && alert.severity !== "danger") return false;
  return true;
}

export function alertPreferencesStorageKey(userId?: string | null): string {
  const safeId = userId && userId.trim() ? userId.trim() : "anon";
  return `vortex.notifications.prefs.v1:${safeId}`;
}

export function loadAlertPreferences(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  roles: readonly string[] = [],
  batchDefaultDays: number = DEFAULT_BATCH_WARNING_DAYS,
): AlertPreferences {
  const fallback = defaultPreferencesForRoles(roles, batchDefaultDays);
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(alertPreferencesStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AlertPreferences> | null;
    if (!parsed || typeof parsed !== "object") return fallback;

    const enabledCategories = { ...fallback.enabledCategories };
    if (parsed.enabledCategories && typeof parsed.enabledCategories === "object") {
      for (const key of ALERT_CATEGORY_KEYS) {
        if (typeof parsed.enabledCategories[key] === "boolean") {
          enabledCategories[key] = parsed.enabledCategories[key];
        }
      }
    }

    return {
      enabledCategories,
      ...clampAlertThresholds({
        batchWarningDays: parsed.batchWarningDays ?? fallback.batchWarningDays,
        stagnantDays: parsed.stagnantDays ?? fallback.stagnantDays,
        cashLowThreshold: parsed.cashLowThreshold ?? fallback.cashLowThreshold,
      }),
      onlyCritical:
        typeof parsed.onlyCritical === "boolean" ? parsed.onlyCritical : fallback.onlyCritical,
    };
  } catch {
    return fallback;
  }
}

export function saveAlertPreferences(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  prefs: AlertPreferences,
): void {
  if (!storage) return;
  try {
    storage.setItem(alertPreferencesStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // تجاهل أخطاء امتلاء التخزين أو التصفح الخاص.
  }
}
