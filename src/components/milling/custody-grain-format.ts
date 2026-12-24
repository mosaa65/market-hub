import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";

/** كميات الحبوب (أكياس/كجم): فواصل آلاف، حتى 3 خانات عشرية، وأرقام النظام. */
export function fmtGrainQty(value: number | null | undefined): string {
  return toSystemDigits(formatAmountNumber(Number(value) || 0, { maxDecimals: 3, minDecimals: 0 }));
}

/** الوزن بصيغة مقروءة: «1,250 كجم» أو «12.5 طن» عند تجاوز الطن. */
export function fmtGrainWeight(kg: number): { value: string; unit: string } {
  const v = Number(kg) || 0;
  if (Math.abs(v) >= 1000) return { value: fmtGrainQty(Math.round(v / 10) / 100), unit: "طن" };
  return { value: fmtGrainQty(v), unit: "كجم" };
}

/** صنف خام (حبوب) أم ناتج طحن — يحدد أيقونة الأفاتار ولونه في شاشات الأمانات. */
export function isRawGrainClass(itemClass?: string | null): boolean {
  return !itemClass || itemClass === "RAW_MATERIAL";
}
