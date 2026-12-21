/** منطق مدى التاريخ المشترك لفلاتر السجلات (قيم YYYY-MM-DD شاملة الطرفين). */
import { toSystemDigits } from "@/lib/format-preferences";
import {
  type DashboardPeriodMode,
  formatPeriodLabel,
  getDashboardPeriod,
  startOfDay,
} from "@/components/dashboard/dashboard-period";

export interface DateRangeValue {
  from?: string;
  to?: string;
}

const MODES: DashboardPeriodMode[] = ["day", "week", "month", "year"];

export function parseDay(value?: string): Date | null {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Which whole period (if any) the range covers exactly. */
export function matchPeriod(
  value: DateRangeValue,
): { mode: DashboardPeriodMode; anchor: Date } | null {
  const from = parseDay(value.from);
  if (!from || !value.to) return null;
  for (const mode of MODES) {
    const range = getDashboardPeriod(mode, from);
    if (range.startDay === value.from && range.endDay === value.to) return { mode, anchor: from };
  }
  return null;
}

export function inclusiveDays(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000) + 1;
}

function shortDate(value: string, isAr: boolean): string {
  const date = parseDay(value);
  if (!date) return value;
  try {
    return toSystemDigits(
      new Intl.DateTimeFormat(isAr ? "ar" : "en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date),
    );
  } catch {
    return value;
  }
}

/** Human summary of a range value, shared by the sheet and active-filter chips. */
export function describeDateRange(value: DateRangeValue | undefined, lang: string): string {
  const isAr = lang.startsWith("ar");
  if (!value || (!value.from && !value.to)) return isAr ? "كل التواريخ" : "All dates";
  const period = matchPeriod(value);
  if (period)
    return formatPeriodLabel(getDashboardPeriod(period.mode, period.anchor), isAr, new Date());
  if (value.from && value.to) {
    return value.from === value.to
      ? shortDate(value.from, isAr)
      : `${shortDate(value.from, isAr)} ← ${shortDate(value.to, isAr)}`;
  }
  if (value.from) return `${isAr ? "منذ" : "Since"} ${shortDate(value.from, isAr)}`;
  return `${isAr ? "حتى" : "Until"} ${shortDate(value.to!, isAr)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// تثبيت فلتر التاريخ لكل واجهة
//
// يُحفظ التثبيت **نسبيًا** لا كتاريخ ثابت: «اليوم» يبقى اليوم غدًا، و«هذا الأسبوع»
// يتبع الأسبوع الجاري. المدى المخصّص (من — إلى) يُحفظ كما هو، والمدد الجاهزة
// (آخر 7 أيام…) تُحفظ بمفتاحها فتتحرك مع الأيام.
// ─────────────────────────────────────────────────────────────────────────────

export type PinnedDateFilter =
  | { kind: "all" }
  | { kind: "period"; mode: DashboardPeriodMode; offset: number }
  | { kind: "preset"; key: RangePresetKey }
  | { kind: "range"; from?: string; to?: string };

export type RangePresetKey = "7" | "30" | "90" | "ytd" | "last-year";

const PIN_PREFIX = "vortex.records.date-pin:";
const PIN_EVENT = "vortex:date-pin";

/** مفتاح التثبيت: مسار الواجهة + مفتاح الفلتر (مثل `/sales::created_at`). */
export function dateFilterPinScope(filterKey: string, pathname?: string): string {
  const path = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "") ?? "";
  return `${path.replace(/\/+$/, "") || "/"}::${filterKey}`;
}

export function rangePresets(today: Date, isAr: boolean) {
  const key = (d: Date) => dateKeyLocal(d);
  const shift = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + n);
    return d;
  };
  const y = today.getFullYear();
  return [
    {
      key: "7" as const,
      label: isAr ? "آخر 7 أيام" : "Last 7 days",
      from: key(shift(-6)),
      to: key(today),
    },
    {
      key: "30" as const,
      label: isAr ? "آخر 30 يومًا" : "Last 30 days",
      from: key(shift(-29)),
      to: key(today),
    },
    {
      key: "90" as const,
      label: isAr ? "آخر 90 يومًا" : "Last 90 days",
      from: key(shift(-89)),
      to: key(today),
    },
    {
      key: "ytd" as const,
      label: isAr ? "من بداية السنة" : "Year to date",
      from: `${y}-01-01`,
      to: key(today),
    },
    {
      key: "last-year" as const,
      label: isAr ? "السنة الماضية" : "Last year",
      from: `${y - 1}-01-01`,
      to: `${y - 1}-12-31`,
    },
  ];
}

function dateKeyLocal(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function periodOffset(mode: DashboardPeriodMode, from: Date, today: Date): number {
  const current = getDashboardPeriod(mode, today).start;
  const start = getDashboardPeriod(mode, from).start;
  if (mode === "year") return start.getFullYear() - current.getFullYear();
  if (mode === "month")
    return (
      (start.getFullYear() - current.getFullYear()) * 12 + (start.getMonth() - current.getMonth())
    );
  const days = Math.round(
    (startOfDay(start).getTime() - startOfDay(current).getTime()) / 86_400_000,
  );
  return mode === "week" ? Math.round(days / 7) : days;
}

/** يحوّل قيمة الفلتر الحالية إلى تثبيت نسبي. */
export function describePin(
  value: DateRangeValue | undefined,
  today = new Date(),
): PinnedDateFilter {
  if (!value || (!value.from && !value.to)) return { kind: "all" };
  const period = matchPeriod(value);
  if (period) {
    return {
      kind: "period",
      mode: period.mode,
      offset: periodOffset(period.mode, period.anchor, today),
    };
  }
  const preset = rangePresets(today, true).find((p) => p.from === value.from && p.to === value.to);
  if (preset) return { kind: "preset", key: preset.key };
  return { kind: "range", from: value.from, to: value.to };
}

/** يحسب قيمة التثبيت بتاريخ اليوم. */
export function resolvePin(pin: PinnedDateFilter, today = new Date()): DateRangeValue | undefined {
  if (pin.kind === "all") return undefined;
  if (pin.kind === "range") return pin.from || pin.to ? { from: pin.from, to: pin.to } : undefined;
  if (pin.kind === "preset") {
    const preset = rangePresets(today, true).find((p) => p.key === pin.key);
    return preset ? { from: preset.from, to: preset.to } : undefined;
  }
  const base = startOfDay(today);
  let anchor = base;
  if (pin.mode === "day")
    anchor = new Date(base.getFullYear(), base.getMonth(), base.getDate() + pin.offset);
  else if (pin.mode === "week")
    anchor = new Date(base.getFullYear(), base.getMonth(), base.getDate() + pin.offset * 7);
  else if (pin.mode === "month")
    anchor = new Date(base.getFullYear(), base.getMonth() + pin.offset, 1);
  else anchor = new Date(base.getFullYear() + pin.offset, 0, 1);
  const range = getDashboardPeriod(pin.mode, anchor);
  return { from: range.startDay, to: range.endDay };
}

export function readDatePin(scope: string): PinnedDateFilter | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PIN_PREFIX + scope);
    if (!raw) return null;
    const pin = JSON.parse(raw) as PinnedDateFilter;
    return pin && typeof pin === "object" && "kind" in pin ? pin : null;
  } catch {
    return null;
  }
}

export function writeDatePin(scope: string, pin: PinnedDateFilter | null): void {
  if (typeof window === "undefined") return;
  try {
    if (pin) window.localStorage.setItem(PIN_PREFIX + scope, JSON.stringify(pin));
    else window.localStorage.removeItem(PIN_PREFIX + scope);
    window.dispatchEvent(new CustomEvent(PIN_EVENT, { detail: scope }));
  } catch {
    /* التخزين غير متاح — يبقى الفلتر لهذه الجلسة فقط */
  }
}

export function subscribeDatePins(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(PIN_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PIN_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function sameDateRange(a: DateRangeValue | undefined, b: DateRangeValue | undefined) {
  return (a?.from || "") === (b?.from || "") && (a?.to || "") === (b?.to || "");
}

export function describePinLabel(pin: PinnedDateFilter, lang: string): string {
  return describeDateRange(resolvePin(pin), lang);
}
