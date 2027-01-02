/**
 * حسابات التقارير التحليلية الإضافية في الخادم (منطق صِرف بلا I/O ولا SQL):
 *  - المبيعات حسب الكاشير
 *  - تحليل مرتجعات المبيعات
 *  - الأصناف المباعة بخسارة
 *  - توزيع المبيعات حسب الساعة (بتوقيت المنشأة)
 *  - تحليل أسعار الشراء لكل صنف
 */
import {
  SalesAccumulator,
  SalesReturnAccumulator,
  round2,
  salesAfterReturns,
  salesLineFigures,
  salesReturnFigures,
  toNumber,
} from "../../line-economics";
import { BUSINESS_UTC_OFFSET_MINUTES } from "../../rules";

/** ساعة اليوم (0..23) بتوقيت المنشأة. */
export function businessHourOf(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 0;
  return new Date(ms + BUSINESS_UTC_OFFSET_MINUTES * 60_000).getUTCHours();
}

export function computeSalesByCashierRows(
  lines: Array<Record<string, any>>,
  returns: Array<Record<string, any>>,
  userNames: Map<string, string>,
) {
  type Acc = {
    cashierId: string | null;
    cashierName: string;
    invoices: Set<string>;
    sales: SalesAccumulator;
    returns: SalesReturnAccumulator;
  };
  const map = new Map<string, Acc>();
  const getAcc = (id: string | null) => {
    const key = id || "unknown";
    let acc = map.get(key);
    if (!acc) {
      acc = {
        cashierId: id,
        cashierName: id ? (userNames.get(id) ?? "مستخدم غير معروف") : "غير محدد",
        invoices: new Set(),
        sales: new SalesAccumulator(),
        returns: new SalesReturnAccumulator(),
      };
      map.set(key, acc);
    }
    return acc;
  };

  const totalSales = new SalesAccumulator();
  const totalReturns = new SalesReturnAccumulator();
  const totalInvoices = new Set<string>();

  for (const row of lines) {
    const acc = getAcc(row.created_by ?? null);
    const fig = salesLineFigures(row);
    acc.sales.add(fig);
    totalSales.add(fig);
    if (row.invoice_id) {
      acc.invoices.add(row.invoice_id);
      totalInvoices.add(row.invoice_id);
    }
  }
  for (const row of returns) {
    const acc = getAcc(row.created_by ?? null);
    const fig = salesReturnFigures(row, row.original ?? null);
    acc.returns.add(fig);
    totalReturns.add(fig);
  }

  const rows = Array.from(map.entries()).map(([id, acc]) => {
    const t = acc.sales.result();
    const r = acc.returns.result();
    const after = salesAfterReturns(t, acc.returns);
    return {
      id,
      cashier_id: acc.cashierId,
      cashier_name: acc.cashierName,
      invoice_count: acc.invoices.size,
      quantity: t.totalQuantity,
      gross_sales: t.grossSales,
      net_sales: t.netSales,
      sales_returns: r.salesReturns,
      net_after_returns: after.netSalesAfterReturns,
      total_cost: after.costAfterReturns,
      gross_margin: after.grossMarginAfterReturns,
      margin_percentage: after.marginPercentageAfterReturns,
    };
  });

  const s = totalSales.result();
  const r = totalReturns.result();
  const after = salesAfterReturns(s, totalReturns);
  return {
    rows,
    metrics: {
      invoiceCount: totalInvoices.size,
      ...s,
      ...r,
      ...after,
    } as Record<string, number | null>,
  };
}

export function computeSalesReturnsAnalysisRows(
  returns: Array<Record<string, any>>,
  grossSalesNet: number,
) {
  type Acc = {
    productId: string | null;
    sku: string;
    productName: string;
    returnIds: Set<string>;
    qty: number;
    net: number;
    tax: number;
    total: number;
  };
  const map = new Map<string, Acc>();
  const allReturnIds = new Set<string>();
  let totalQty = 0;
  let totalNet = 0;
  let totalTax = 0;
  let totalGross = 0;

  for (const row of returns) {
    const key = row.product_id || row.item_name_ar || row.item_name || "unknown";
    let acc = map.get(key);
    if (!acc) {
      acc = {
        productId: row.product_id ?? null,
        sku: row.sku || "—",
        productName: row.item_name_ar || row.item_name || "صنف غير محدد",
        returnIds: new Set(),
        qty: 0,
        net: 0,
        tax: 0,
        total: 0,
      };
      map.set(key, acc);
    }
    const fig = salesReturnFigures(row, row.original ?? null);
    acc.qty += fig.quantity;
    acc.net += fig.net;
    acc.tax += fig.tax;
    acc.total += fig.total;
    totalQty += fig.quantity;
    totalNet += fig.net;
    totalTax += fig.tax;
    totalGross += fig.total;
    if (row.return_id) {
      acc.returnIds.add(row.return_id);
      allReturnIds.add(row.return_id);
    }
  }

  const rows = Array.from(map.entries()).map(([id, acc]) => ({
    id,
    product_id: acc.productId,
    sku: acc.sku,
    product_name: acc.productName,
    return_count: acc.returnIds.size,
    quantity: round2(acc.qty),
    net_returns: round2(acc.net),
    tax: round2(acc.tax),
    total: round2(acc.total),
    share_pct: totalNet > 0 ? round2((acc.net / totalNet) * 100) : 0,
  }));

  return {
    rows,
    metrics: {
      returnCount: allReturnIds.size,
      returnedQuantity: round2(totalQty),
      salesReturns: round2(totalNet),
      returnsTax: round2(totalTax),
      returnsTotal: round2(totalGross),
      returnRatePct: grossSalesNet > 0 ? round2((totalNet / grossSalesNet) * 100) : null,
    } as Record<string, number | null>,
  };
}

export function computeLossMakingItemsRows(
  lines: Array<Record<string, any>>,
  returns: Array<Record<string, any>>,
) {
  type Acc = {
    productId: string | null;
    sku: string;
    productName: string;
    sales: SalesAccumulator;
    returns: SalesReturnAccumulator;
  };
  const map = new Map<string, Acc>();
  const getAcc = (row: Record<string, any>) => {
    const key = row.product_id || row.item_name_ar || row.item_name || "unknown";
    let acc = map.get(key);
    if (!acc) {
      acc = {
        productId: row.product_id ?? null,
        sku: row.sku || "—",
        productName: row.item_name_ar || row.item_name || "صنف غير محدد",
        sales: new SalesAccumulator(),
        returns: new SalesReturnAccumulator(),
      };
      map.set(key, acc);
    }
    return acc;
  };

  for (const row of lines) getAcc(row).sales.add(salesLineFigures(row));
  for (const row of returns) getAcc(row).returns.add(salesReturnFigures(row, row.original ?? null));

  const rows: Record<string, any>[] = [];
  let totalLoss = 0;
  let totalNet = 0;
  let totalCost = 0;

  for (const [id, acc] of map.entries()) {
    const t = acc.sales.result();
    const after = salesAfterReturns(t, acc.returns);
    if (after.grossMarginAfterReturns === null || after.grossMarginAfterReturns >= 0) continue;
    totalLoss += after.grossMarginAfterReturns;
    totalNet += after.netSalesAfterReturns;
    totalCost += after.costAfterReturns ?? 0;
    rows.push({
      id,
      product_id: acc.productId,
      sku: acc.sku,
      product_name: acc.productName,
      quantity: t.totalQuantity,
      net_after_returns: after.netSalesAfterReturns,
      total_cost: after.costAfterReturns,
      gross_margin: after.grossMarginAfterReturns,
      margin_percentage: after.marginPercentageAfterReturns,
    });
  }

  return {
    rows,
    metrics: {
      lossItemsCount: rows.length,
      netSalesAfterReturns: round2(totalNet),
      costAfterReturns: round2(totalCost),
      grossMarginAfterReturns: round2(totalLoss),
    } as Record<string, number | null>,
  };
}

export function computeSalesHourlyRows(lines: Array<Record<string, any>>) {
  type Acc = {
    hour: number;
    invoices: Set<string>;
    sales: SalesAccumulator;
  };
  const buckets = new Map<number, Acc>();
  const totalSales = new SalesAccumulator();
  const totalInvoices = new Set<string>();

  for (const row of lines) {
    const hour = businessHourOf(row.created_at);
    let acc = buckets.get(hour);
    if (!acc) {
      acc = { hour, invoices: new Set(), sales: new SalesAccumulator() };
      buckets.set(hour, acc);
    }
    const fig = salesLineFigures(row);
    acc.sales.add(fig);
    totalSales.add(fig);
    if (row.invoice_id) {
      acc.invoices.add(row.invoice_id);
      totalInvoices.add(row.invoice_id);
    }
  }

  const grandNet = totalSales.result().netSales;
  const rows = Array.from(buckets.values())
    .sort((a, b) => a.hour - b.hour)
    .map((acc) => {
      const t = acc.sales.result();
      const pad = String(acc.hour).padStart(2, "0");
      return {
        id: `hour-${pad}`,
        hour_number: acc.hour,
        hour_label: `${pad}:00 - ${pad}:59`,
        invoice_count: acc.invoices.size,
        quantity: t.totalQuantity,
        net_sales: t.netSales,
        share_pct: grandNet > 0 ? round2((t.netSales / grandNet) * 100) : 0,
      };
    });

  return {
    rows,
    metrics: {
      activeHoursCount: rows.length,
      invoiceCount: totalInvoices.size,
      ...totalSales.result(),
    } as Record<string, number | null>,
  };
}

export function computePurchasePriceAnalysisRows(lines: Array<Record<string, any>>) {
  type Acc = {
    productId: string | null;
    sku: string;
    productName: string;
    count: number;
    qty: number;
    totalSpend: number;
    minCost: number;
    maxCost: number;
    firstTime: number;
    firstCost: number;
    lastTime: number;
    lastCost: number;
  };
  const map = new Map<string, Acc>();

  for (const row of lines) {
    const qty = toNumber(row.quantity);
    const unitCost = toNumber(row.unit_cost);
    if (qty <= 0 || unitCost <= 0) continue;
    const key = row.product_id || row.item_name_ar || row.item_name || "unknown";
    const time = Date.parse(row.created_at ?? "") || 0;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        productId: row.product_id ?? null,
        sku: row.sku || "—",
        productName: row.item_name_ar || row.item_name || "صنف غير محدد",
        count: 0,
        qty: 0,
        totalSpend: 0,
        minCost: unitCost,
        maxCost: unitCost,
        firstTime: time,
        firstCost: unitCost,
        lastTime: time,
        lastCost: unitCost,
      };
      map.set(key, acc);
    }
    acc.count += 1;
    acc.qty += qty;
    acc.totalSpend += qty * unitCost;
    if (unitCost < acc.minCost) acc.minCost = unitCost;
    if (unitCost > acc.maxCost) acc.maxCost = unitCost;
    if (time <= acc.firstTime) {
      acc.firstTime = time;
      acc.firstCost = unitCost;
    }
    if (time >= acc.lastTime) {
      acc.lastTime = time;
      acc.lastCost = unitCost;
    }
  }

  let increasedCount = 0;
  let decreasedCount = 0;
  const rows = Array.from(map.entries()).map(([id, acc]) => {
    const avgCost = acc.qty > 0 ? round2(acc.totalSpend / acc.qty) : 0;
    const deltaPct =
      acc.firstCost > 0 ? round2(((acc.lastCost - acc.firstCost) / acc.firstCost) * 100) : 0;
    if (deltaPct > 0.01) increasedCount += 1;
    else if (deltaPct < -0.01) decreasedCount += 1;
    return {
      id,
      product_id: acc.productId,
      sku: acc.sku,
      product_name: acc.productName,
      purchase_count: acc.count,
      quantity: round2(acc.qty),
      min_unit_cost: round2(acc.minCost),
      max_unit_cost: round2(acc.maxCost),
      avg_unit_cost: avgCost,
      last_unit_cost: round2(acc.lastCost),
      price_change_pct: deltaPct,
    };
  });

  return {
    rows,
    metrics: {
      productsCount: rows.length,
      increasedCount,
      decreasedCount,
    } as Record<string, number | null>,
  };
}
