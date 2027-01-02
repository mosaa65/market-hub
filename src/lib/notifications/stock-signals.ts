/**
 * إشارات المخزون لمركز الإشعارات.
 *
 * المصدر الأساسي دالة قاعدة البيانات `get_notification_stock_signals` التي
 * تحسب النواقص والرصيد السالب والنفاد والركود على الخادم وتعيد الأعداد
 * الحقيقية مع أهم الأصناف فقط. عند عدم توفرها (قاعدة لم تُرحَّل بعد) يُستخدم
 * مسار احتياطي خفيف. التحويل إلى تنبيهات دوال نقية قابلة للاختبار.
 */

import type { AlertItem } from "./notification-model";

export interface StockSignalRow {
  id: string;
  name?: string | null;
  name_ar?: string | null;
  sku?: string | null;
  qty: number | string;
  min_stock?: number | string | null;
  kind?: "negative" | "out" | "low";
  last_activity?: string | null;
  idle_days?: number | string | null;
}

export interface StockSignalCounts {
  negative: number;
  out: number;
  low: number;
  stagnant: number;
  tracked: number;
}

export interface StockSignalsPayload {
  counts: StockSignalCounts;
  limit: number;
  items: StockSignalRow[];
  stagnant: StockSignalRow[];
}

export interface StockSignalsResult {
  alerts: AlertItem[];
  /** الأعداد الحقيقية في قاعدة البيانات (قد تتجاوز المعروض). */
  counts: StockSignalCounts;
  /** المصدر المستخدم: الخادم أو المسار الاحتياطي. */
  source: "rpc" | "fallback";
}

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function parseStockSignalsPayload(raw: unknown): StockSignalsPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const counts = (obj.counts ?? {}) as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;
  return {
    counts: {
      negative: toNum(counts.negative),
      out: toNum(counts.out),
      low: toNum(counts.low),
      stagnant: toNum(counts.stagnant),
      tracked: toNum(counts.tracked),
    },
    limit: toNum(obj.limit) || 150,
    items: obj.items as StockSignalRow[],
    stagnant: Array.isArray(obj.stagnant) ? (obj.stagnant as StockSignalRow[]) : [],
  };
}

export interface StockAlertOptions {
  isAr: boolean;
  formatNum: (n: number) => string;
  toDay: (value: string | null | undefined) => string | undefined;
}

function productName(row: StockSignalRow, isAr: boolean): string {
  const ar = row.name_ar?.trim();
  const en = row.name?.trim();
  return (isAr ? ar || en : en || ar) || "—";
}

export function buildStockSignalAlerts(
  rows: readonly StockSignalRow[],
  { isAr, formatNum: num, toDay }: StockAlertOptions,
): AlertItem[] {
  const out: AlertItem[] = [];
  for (const row of rows) {
    const q = toNum(row.qty);
    const min = toNum(row.min_stock);
    const title = productName(row, isAr);
    const date = toDay(row.last_activity);
    const base = {
      productId: row.id,
      sku: row.sku ?? null,
      title,
      date,
      quantity: q,
      minStock: min,
    };
    if (row.kind === "negative" || q < 0) {
      out.push({
        ...base,
        id: `neg-${row.id}`,
        kind: "negative",
        sub: isAr
          ? `تم البيع برصيد سالب — الرصيد الحالي (${num(q)})، يلزم شراء ${num(Math.abs(q))} على الأقل لتسويته`
          : `Sold below zero — current balance (${q}); buy at least ${Math.abs(q)} to settle it`,
        meta: num(q),
        numericValue: Math.abs(q),
        severity: "danger",
        actionUrl: "/purchase-invoice",
        actionSearch: { productId: row.id },
        actionLabel: isAr ? "شراء" : "Purchase",
      });
    } else if (row.kind === "out" || q === 0) {
      out.push({
        ...base,
        id: `out-${row.id}`,
        kind: "out",
        sub: isAr ? "نفد رصيد المخزون تماماً (0 متوفر)" : "Completely out of stock (0 on hand)",
        meta: min > 0 ? (isAr ? `الحد ${num(min)}` : `Min ${min}`) : undefined,
        numericValue: min,
        severity: "danger",
        actionUrl: "/purchase-invoice",
        actionSearch: { productId: row.id },
        actionLabel: isAr ? "شراء" : "Purchase",
      });
    } else if (min > 0 && q <= min) {
      out.push({
        ...base,
        id: `low-${row.id}`,
        kind: "low",
        sub: isAr
          ? `الكمية الحالية (${num(q)}) أقل من أو تساوي حد الأمان (${num(min)})`
          : `Quantity (${q}) ≤ safety limit (${min})`,
        meta: `${num(q)} / ${num(min)}`,
        numericValue: Math.max(0, min - q),
        severity: "warn",
        actionUrl: "/inventory",
        actionSearch: { productId: row.id },
        actionLabel: isAr ? "معاينة المخزون" : "Check stock",
      });
    }
  }
  return out;
}

export function buildStagnantSignalAlerts(
  rows: readonly StockSignalRow[],
  { isAr, formatNum: num, toDay }: StockAlertOptions,
): AlertItem[] {
  return rows.map((row) => {
    const qty = toNum(row.qty);
    const idleDays = Math.max(0, Math.round(toNum(row.idle_days)));
    return {
      id: `stagnant-${row.id}`,
      kind: "stagnant",
      productId: row.id,
      sku: row.sku ?? null,
      title: productName(row, isAr),
      sub: isAr
        ? `صنف راكد دون حركة صرف/بيع منذ ${num(idleDays)} يوماً — رصيد متوفر (${num(qty)})`
        : `No movement for ${idleDays} day(s) — stock on hand (${qty})`,
      meta: isAr ? `${num(idleDays)} يوم` : `${idleDays}d`,
      severity: idleDays >= 90 ? "warn" : "info",
      date: toDay(row.last_activity),
      quantity: qty,
      days: idleDays,
      numericValue: idleDays,
      actionUrl: "/inventory",
      actionSearch: { productId: row.id },
      actionLabel: isAr ? "مراجعة المخزون" : "Review stock",
    } satisfies AlertItem;
  });
}

/**
 * المسار الاحتياطي: تصنيف الأصناف على المتصفح من أرصدة مجمّعة.
 * يُستخدم فقط إن لم تكن دالة الخادم مرحّلة بعد.
 */
export function classifyStockRows(
  products: ReadonlyArray<{
    id: string;
    name?: string | null;
    name_ar?: string | null;
    sku?: string | null;
    min_stock?: number | string | null;
    updated_at?: string | null;
    created_at?: string | null;
  }>,
  stock: ReadonlyMap<string, { qty: number; updatedAt?: string }>,
  limitPerKind: number,
): { rows: StockSignalRow[]; counts: Omit<StockSignalCounts, "stagnant"> } {
  const buckets: Record<"negative" | "out" | "low", StockSignalRow[]> = {
    negative: [],
    out: [],
    low: [],
  };
  for (const p of products) {
    const s = stock.get(p.id);
    const qty = s?.qty ?? 0;
    const min = toNum(p.min_stock);
    const kind = qty < 0 ? "negative" : qty === 0 ? "out" : min > 0 && qty <= min ? "low" : null;
    if (!kind) continue;
    buckets[kind].push({
      id: p.id,
      name: p.name,
      name_ar: p.name_ar,
      sku: p.sku,
      qty,
      min_stock: min,
      kind,
      last_activity: s?.updatedAt ?? p.updated_at ?? p.created_at ?? null,
    });
  }
  buckets.negative.sort((a, b) => toNum(a.qty) - toNum(b.qty));
  buckets.low.sort(
    (a, b) =>
      toNum(a.qty) / Math.max(1e-9, toNum(a.min_stock)) -
      toNum(b.qty) / Math.max(1e-9, toNum(b.min_stock)),
  );
  buckets.out.sort((a, b) => toNum(b.min_stock) - toNum(a.min_stock));
  return {
    rows: [
      ...buckets.negative.slice(0, limitPerKind),
      ...buckets.out.slice(0, limitPerKind),
      ...buckets.low.slice(0, limitPerKind),
    ],
    counts: {
      negative: buckets.negative.length,
      out: buckets.out.length,
      low: buckets.low.length,
      tracked: products.length,
    },
  };
}
