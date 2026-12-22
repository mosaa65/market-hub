import { toSystemDigits } from "@/lib/format-preferences";

/** يعرض سعر الصرف بأرقام النظام حتى 4 خانات كسرية. */
export function formatFxRate(rate: number): string {
  return toSystemDigits(rate.toLocaleString("en-US", { maximumFractionDigits: 4 }));
}
