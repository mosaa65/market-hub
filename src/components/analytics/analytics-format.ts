/** ثوابت ألوان الرسوم وتنسيقات الأرقام المختصرة لشاشة التحليلات. */
import { toSystemDigits } from "@/lib/format-preferences";

export const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "oklch(0.66 0.17 35)",
  "oklch(0.62 0.12 230)",
  "oklch(0.7 0.1 110)",
];
export const colorAt = (i: number) => CHART_COLORS[i % CHART_COLORS.length];

export const CHART_ANIMATION = { animationDuration: 1100, animationEasing: "ease-out" as const };

export function compactNumber(v: number): string {
  if (!Number.isFinite(v)) return "0";
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v),
  );
}

export function percentText(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const fixed = Math.abs(v) >= 100 ? Math.round(v).toString() : v.toFixed(digits);
  return `${toSystemDigits(fixed.replace(/\.0+$/, ""))}%`;
}

export function countText(v: number): string {
  return toSystemDigits(new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v));
}
