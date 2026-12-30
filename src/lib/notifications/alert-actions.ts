/**
 * دوال مساعدة نقية لإجراءات التنبيهات السريعة والمجمّعة:
 * - بناء نص تذكير واتساب للعملاء المتأخرين
 * - ترميز/فك ترميز قائمة الأصناف الناقصة لإنشاء مسودة فاتورة شراء مجمّعة
 */

import type { AlertKind } from "./alert-filters";

export interface CustomerReminderInput {
  customerName: string;
  balanceText: string;
  creditLimitText?: string;
  overLimit?: boolean;
  isAr: boolean;
}

export function buildCustomerReminderMessage(input: CustomerReminderInput): string {
  const name = input.customerName.trim() || (input.isAr ? "العميل الكريم" : "Valued Customer");
  if (input.isAr) {
    const limitNote =
      input.overLimit && input.creditLimitText
        ? ` كما نود التنويه بأن الرصيد تجاوز الحد الائتماني المسموح (${input.creditLimitText}).`
        : "";
    return `السلام عليكم ${name}،
نذكّركم بلطف بوجود رصيد مستحق بقيمة ${input.balanceText}.${limitNote}
نأمل التنسيق للسداد في أقرب وقت ممكن. شكراً لتعاونكم.`;
  }
  const limitNote =
    input.overLimit && input.creditLimitText
      ? ` Please note the balance exceeds your credit limit (${input.creditLimitText}).`
      : "";
  return `Hello ${name},
This is a friendly reminder regarding your outstanding balance of ${input.balanceText}.${limitNote}
Please arrange payment at your earliest convenience. Thank you.`;
}

export function parseProductIdsParam(raw?: string | string[] | null): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw.flatMap((v) => v.split(",")) : String(raw).split(",");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function serializeProductIdsParam(ids: readonly string[]): string {
  return parseProductIdsParam(ids.join(",")).join(",");
}

export function isSelectableStockAlert(alert: { kind: AlertKind; productId?: string }): boolean {
  return Boolean(
    alert.productId &&
      (alert.kind === "negative" || alert.kind === "out" || alert.kind === "low"),
  );
}
