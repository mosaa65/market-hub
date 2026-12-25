import { currencyDisplayPlaces, readNumberFormatFromForm } from "@/lib/number-format-settings";

/** منازل المعاينة بالإعداد «قيد التعديل» قبل الحفظ. */
export function pendingDisplayDecimals(form: Record<string, unknown>, currencyCode: string) {
  const pending = readNumberFormatFromForm(form);
  return pending.source === "currency" ? currencyDisplayPlaces(currencyCode) : pending.maxDecimals;
}

export function parseTaxRate(value: unknown) {
  const num = Number(value ?? 0);
  return Number.isFinite(num) && num >= 0 && num <= 100 ? num : 0;
}
