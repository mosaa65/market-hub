/**
 * حساب الربح الموحّد — مصدر واحد لكل الشاشات (إنشاء فاتورة البيع، تفاصيل
 * الفاتورة، سجل المنتجات وتفاصيل المنتج).
 *
 *   الربح        = الإيراد − التكلفة
 *   هامش الربح   = الربح ÷ الإيراد × 100   (نسبة من سعر البيع)
 *   نسبة الإضافة = الربح ÷ التكلفة × 100   (Markup — نسبة فوق التكلفة)
 *
 * الهامش يُحسب من سعر البيع لا من التكلفة، لأنه ما يقرؤه المالك في قائمة
 * الدخل: «من كل ١٠٠ ريال مبيعات كم بقي ربحًا».
 */

export interface ProfitFigures {
  revenue: number;
  cost: number;
  profit: number;
  /** نسبة من الإيراد؛ `null` حين يكون الإيراد صفرًا. */
  marginPct: number | null;
  /** نسبة فوق التكلفة؛ `null` حين تكون التكلفة صفرًا. */
  markupPct: number | null;
}

const round = (value: number, digits = 6) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function computeProfit(revenue: number, cost: number): ProfitFigures {
  const r = Number.isFinite(revenue) ? revenue : 0;
  const c = Number.isFinite(cost) ? cost : 0;
  const profit = round(r - c);
  return {
    revenue: r,
    cost: c,
    profit,
    marginPct: r > 0 ? (profit / r) * 100 : null,
    markupPct: c > 0 ? (profit / c) * 100 : null,
  };
}

export type ProfitTone = "loss" | "thin" | "healthy" | "none";

/** نفس عتبات محرر وحدات المنتج: خسارة، هامش رقيق (< ٨٪)، هامش صحي. */
export function profitTone(marginPct: number | null): ProfitTone {
  if (marginPct == null) return "none";
  if (marginPct < 0) return "loss";
  if (marginPct < 8) return "thin";
  return "healthy";
}

export const PROFIT_TONE_TEXT: Record<ProfitTone, string> = {
  loss: "text-rose-600 dark:text-rose-400",
  thin: "text-amber-600 dark:text-amber-400",
  healthy: "text-emerald-600 dark:text-emerald-400",
  none: "text-muted-foreground",
};

export const PROFIT_TONE_SURFACE: Record<ProfitTone, string> = {
  loss: "border-rose-500/30 bg-rose-500/[0.06]",
  thin: "border-amber-500/30 bg-amber-500/[0.06]",
  healthy: "border-emerald-500/30 bg-emerald-500/[0.06]",
  none: "border-border/70 bg-card",
};

/** نسبة مختصرة بخانة عشرية واحدة: «12.5%» أو «—». */
export function formatPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded}%`;
}
