/**
 * اقتصاديات سطر الفاتورة في التقارير — مصدر واحد لكل تقارير المبيعات والمشتريات.
 *
 * النظام المتفق عليه (يطابق قيود الأستاذ وشاشة ربح الفاتورة وشاشة الأصناف):
 *
 *   المبيعات
 *     إجمالي المبيعات   = الكمية الأساسية × سعر وحدة الأساس (قبل الخصم والضريبة)
 *     صافي المبيعات     = net_amount = total − tax  (بعد نصيب السطر من خصم الرأس، بلا ضريبة)
 *                         وهو بالضبط ما يُرحَّل لحساب الإيراد (subtotal − discount).
 *     الخصومات          = إجمالي المبيعات − صافي المبيعات
 *     تكلفة المبيعات    = line_cost = total_cost لحركة الصرف الفعلية (نفس قيد COGS)
 *     الربح             = صافي المبيعات − التكلفة
 *     هامش الربح %      = الربح ÷ صافي المبيعات × 100   (من سعر البيع، كما في lib/pricing/profit)
 *
 *   التكلفة غير المحسوبة (line_cost = NULL: صنف بلا حركة صرف ولا تكلفة معيارية) لا تُعامل
 *   صفرًا أبدًا؛ تُستبعد مبيعاتها من وعاء الربح حتى لا يظهر هامش 100% مضلل، ويُبلَّغ عددها.
 *
 *   المشتريات
 *     إجمالي المشتريات  = الكمية الأساسية × تكلفة وحدة الأساس
 *     صافي المشتريات    = net_amount = total − tax (بعد الخصم، بلا ضريبة)
 *     الخصومات          = إجمالي المشتريات − صافي المشتريات
 *     التكاليف الإضافية = allocated_additional_cost (شحن/نقل محمّل على السطر)
 *     تكلفة المخزون     = إجمالي المشتريات + التكاليف الإضافية (ما يُرحَّل لحساب المخزون؛
 *                         الخصم يُرحَّل منفصلًا كخصم مكتسب 4911)
 */

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function toNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/* ------------------------------------------------------------------ */
/*  المبيعات                                                          */
/* ------------------------------------------------------------------ */

export interface SalesLineRow {
  quantity?: unknown;
  unit_price?: unknown;
  tax?: unknown;
  total?: unknown;
  net_amount?: unknown;
  line_cost?: unknown;
}

export interface SalesLineFigures {
  quantity: number;
  gross: number;
  net: number;
  discount: number;
  tax: number;
  grandTotal: number;
  /** `null` = تكلفة غير محسوبة (ليست صفرًا). */
  cost: number | null;
}

export function salesLineFigures(row: SalesLineRow): SalesLineFigures {
  const quantity = toNumber(row.quantity);
  const gross = round2(quantity * toNumber(row.unit_price));
  const tax = toNumber(row.tax);
  const grandTotal = toNumber(row.total);
  const net =
    row.net_amount === null || row.net_amount === undefined || row.net_amount === ""
      ? round2(grandTotal - tax)
      : toNumber(row.net_amount);
  const discount = Math.max(0, round2(gross - net));
  const cost =
    row.line_cost === null || row.line_cost === undefined || row.line_cost === ""
      ? null
      : toNumber(row.line_cost);
  return { quantity, gross, net, discount, tax, grandTotal, cost };
}

export interface SalesTotals {
  totalQuantity: number;
  grossSales: number;
  itemDiscounts: number;
  netSales: number;
  totalTax: number;
  grandTotal: number;
  /** مجموع التكلفة المحسوبة؛ `null` إن لم يُحسب أي سطر. */
  totalCost: number | null;
  /** صافي مبيعات الأسطر محسوبة التكلفة — وعاء الربح. */
  costedNetSales: number;
  /** صافي مبيعات الأسطر غير محسوبة التكلفة. */
  uncostedNetSales: number;
  uncostedLines: number;
  costedLines: number;
  grossMargin: number | null;
  marginPercentage: number | null;
}

export class SalesAccumulator {
  private q = 0;
  private gross = 0;
  private discount = 0;
  private net = 0;
  private tax = 0;
  private grand = 0;
  private cost = 0;
  private costedNet = 0;
  private uncostedNet = 0;
  private costed = 0;
  private uncosted = 0;

  add(figures: SalesLineFigures): this {
    this.q += figures.quantity;
    this.gross += figures.gross;
    this.discount += figures.discount;
    this.net += figures.net;
    this.tax += figures.tax;
    this.grand += figures.grandTotal;
    if (figures.cost === null) {
      this.uncosted += 1;
      this.uncostedNet += figures.net;
    } else {
      this.costed += 1;
      this.cost += figures.cost;
      this.costedNet += figures.net;
    }
    return this;
  }

  addRow(row: SalesLineRow): this {
    return this.add(salesLineFigures(row));
  }

  result(): SalesTotals {
    const costedNetSales = round2(this.costedNet);
    const totalCost = this.costed > 0 ? round2(this.cost) : null;
    const grossMargin = totalCost === null ? null : round2(costedNetSales - totalCost);
    const marginPercentage =
      grossMargin === null || costedNetSales <= 0
        ? null
        : round2((grossMargin / costedNetSales) * 100);
    return {
      totalQuantity: round2(this.q),
      grossSales: round2(this.gross),
      itemDiscounts: round2(this.discount),
      netSales: round2(this.net),
      totalTax: round2(this.tax),
      grandTotal: round2(this.grand),
      totalCost,
      costedNetSales,
      uncostedNetSales: round2(this.uncostedNet),
      uncostedLines: this.uncosted,
      costedLines: this.costed,
      grossMargin,
      marginPercentage,
    };
  }
}

/** شارة أساس التكلفة في رأس التقرير. */
export function salesCostBasis(totals: Pick<SalesTotals, "costedLines" | "uncostedLines">) {
  if (totals.uncostedLines === 0) return "ACTUAL" as const;
  if (totals.costedLines === 0) return "REFERENCE_ONLY" as const;
  return "MIXED" as const;
}

/* ------------------------------------------------------------------ */
/*  المشتريات                                                         */
/* ------------------------------------------------------------------ */

export interface PurchaseLineRow {
  quantity?: unknown;
  unit_cost?: unknown;
  tax?: unknown;
  total?: unknown;
  net_amount?: unknown;
  allocated_additional_cost?: unknown;
}

export interface PurchaseLineFigures {
  quantity: number;
  gross: number;
  net: number;
  discount: number;
  tax: number;
  grandTotal: number;
  additionalCosts: number;
  inventoryCost: number;
}

export function purchaseLineFigures(row: PurchaseLineRow): PurchaseLineFigures {
  const quantity = toNumber(row.quantity);
  const gross = round2(quantity * toNumber(row.unit_cost));
  const tax = toNumber(row.tax);
  const grandTotal = toNumber(row.total);
  const net =
    row.net_amount === null || row.net_amount === undefined || row.net_amount === ""
      ? round2(grandTotal - tax)
      : toNumber(row.net_amount);
  const discount = Math.max(0, round2(gross - net));
  const additionalCosts = toNumber(row.allocated_additional_cost);
  return {
    quantity,
    gross,
    net,
    discount,
    tax,
    grandTotal,
    additionalCosts,
    inventoryCost: round2(gross + additionalCosts),
  };
}

export interface PurchaseTotals {
  totalQuantity: number;
  grossPurchases: number;
  itemDiscounts: number;
  netPurchases: number;
  totalTax: number;
  grandTotal: number;
  additionalCosts: number;
  inventoryCost: number;
}

export class PurchaseAccumulator {
  private t = {
    q: 0,
    gross: 0,
    discount: 0,
    net: 0,
    tax: 0,
    grand: 0,
    extra: 0,
    inv: 0,
  };

  add(f: PurchaseLineFigures): this {
    this.t.q += f.quantity;
    this.t.gross += f.gross;
    this.t.discount += f.discount;
    this.t.net += f.net;
    this.t.tax += f.tax;
    this.t.grand += f.grandTotal;
    this.t.extra += f.additionalCosts;
    this.t.inv += f.inventoryCost;
    return this;
  }

  addRow(row: PurchaseLineRow): this {
    return this.add(purchaseLineFigures(row));
  }

  result(): PurchaseTotals {
    return {
      totalQuantity: round2(this.t.q),
      grossPurchases: round2(this.t.gross),
      itemDiscounts: round2(this.t.discount),
      netPurchases: round2(this.t.net),
      totalTax: round2(this.t.tax),
      grandTotal: round2(this.t.grand),
      additionalCosts: round2(this.t.extra),
      inventoryCost: round2(this.t.inv),
    };
  }
}
