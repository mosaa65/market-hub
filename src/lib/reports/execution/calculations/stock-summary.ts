/**
 * حسابات المخزون في الخادم (R6): ملخص الحركة والركود وحالة الرصيد.
 *
 * الكميات بإشارتها كما في `stock_movements` (الوارد موجب والصادر سالب)، وتُجمع
 * بالألف (ثلاث خانات) فلا يتراكم خطأ الكسور. المعادلة محققة بالبناء:
 *   أول المدة + مجموع أعمدة الحركة = آخر المدة
 */

export interface StockMovementInput {
  product_id: string;
  warehouse_id?: string | null;
  movement_type: string;
  quantity: unknown;
  created_at: string;
}

export const STOCK_SUMMARY_COLUMNS = [
  "purchases",
  "purchase_returns",
  "sales",
  "sale_returns",
  "production",
  "transfer_in",
  "transfer_out",
  "adjustments",
] as const;
export type StockSummaryColumn = (typeof STOCK_SUMMARY_COLUMNS)[number];

/** عمود الملخص لنوع الحركة. الافتتاحي داخل الفترة تسوية حتى تبقى المعادلة مغلقة. */
export function stockSummaryColumn(movementType: string): StockSummaryColumn {
  switch (movementType) {
    case "purchase":
      return "purchases";
    case "purchase_return":
      return "purchase_returns";
    case "sale":
      return "sales";
    case "sale_return":
      return "sale_returns";
    case "production_in":
    case "production_out":
      return "production";
    case "transfer_in":
      return "transfer_in";
    case "transfer_out":
      return "transfer_out";
    default:
      return "adjustments";
  }
}

const toMilli = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
};
const fromMilli = (milli: number): number => milli / 1000;

export type StockSummaryRow = {
  key: string;
  product_id: string;
  warehouse_id: string | null;
  opening: number;
  closing: number;
  movements: number;
} & Record<StockSummaryColumn, number>;

/**
 * يجمع الحركات حتى `endIso` لكل صنف (أو صنف ومستودع إذا `byWarehouse`).
 * ما قبل `startIso` يكوّن أول المدة.
 */
export function summarizeStockMovements(
  movements: Iterable<StockMovementInput>,
  period: { startIso?: string | null; endIso?: string | null },
  options: { byWarehouse?: boolean } = {},
): Map<string, StockSummaryRow> {
  const startMs = period.startIso ? Date.parse(period.startIso) : -Infinity;
  const endMs = period.endIso ? Date.parse(period.endIso) : Infinity;
  const accs = new Map<string, { row: StockSummaryRow; milli: Record<string, number> }>();
  for (const movement of movements) {
    if (!movement.product_id) continue;
    const at = Date.parse(movement.created_at);
    if (at > endMs) continue;
    const warehouseId = options.byWarehouse ? (movement.warehouse_id ?? null) : null;
    const key = options.byWarehouse
      ? `${movement.product_id}:${warehouseId ?? ""}`
      : movement.product_id;
    let acc = accs.get(key);
    if (!acc) {
      const milli: Record<string, number> = { opening: 0 };
      for (const column of STOCK_SUMMARY_COLUMNS) milli[column] = 0;
      acc = {
        row: {
          key,
          product_id: movement.product_id,
          warehouse_id: warehouseId,
          movements: 0,
        } as StockSummaryRow,
        milli,
      };
      accs.set(key, acc);
    }
    const qty = toMilli(movement.quantity);
    if (at < startMs) {
      acc.milli.opening += qty;
      continue;
    }
    acc.milli[stockSummaryColumn(movement.movement_type)] += qty;
    acc.row.movements += 1;
  }
  const out = new Map<string, StockSummaryRow>();
  for (const [key, { row, milli }] of accs) {
    let closing = milli.opening;
    for (const column of STOCK_SUMMARY_COLUMNS) {
      closing += milli[column];
      row[column] = fromMilli(milli[column]);
    }
    row.opening = fromMilli(milli.opening);
    row.closing = fromMilli(closing);
    out.set(key, row);
  }
  return out;
}

/** آخر حركة صادر (كمية سالبة) لكل صنف ومستودع: المفتاح `product:warehouse`. */
export function lastIssueByPosition(movements: Iterable<StockMovementInput>): Map<string, string> {
  const out = new Map<string, string>();
  const outMs = new Map<string, number>();
  for (const movement of movements) {
    if (!movement.product_id || toMilli(movement.quantity) >= 0) continue;
    const key = `${movement.product_id}:${movement.warehouse_id ?? ""}`;
    const at = Date.parse(movement.created_at);
    if (!(at <= (outMs.get(key) ?? -Infinity))) {
      outMs.set(key, at);
      out.set(key, movement.created_at);
    }
  }
  return out;
}

export type StockStatus = "out_of_stock" | "low_stock" | "available";

/** حالة الرصيد مقابل الحد الأدنى. */
export function stockStatus(quantity: number, minStock: number | null | undefined): StockStatus {
  if (quantity <= 0) return "out_of_stock";
  if (minStock !== null && minStock !== undefined && minStock > 0 && quantity <= minStock)
    return "low_stock";
  return "available";
}
