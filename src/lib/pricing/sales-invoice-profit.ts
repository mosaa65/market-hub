import { supabase } from "@/integrations/supabase/client";
import { computeProfit, type ProfitFigures } from "@/lib/pricing/profit";

/**
 * ربح فاتورة بيع محفوظة — من التكلفة الفعلية لا من سعر التكلفة الحالي.
 *
 * المصدر هو نفسه الذي يرحّل منه الخادم قيد تكلفة البضاعة المباعة (COGS):
 * `stock_movements` الفعّالة للفاتورة (`source_type = 'sales_invoice'`)، فيتطابق
 * الربح المعروض مع ما في دفتر الأستاذ. حركات المراجعات السابقة تتحول إلى
 * `sales_invoice_superseded` فلا تُحسب.
 *
 *   • صنف مخزني له حركة صرف  ← تكلفة فعلية (actual)
 *   • خدمة / أجرة               ← بلا تكلفة مخزنية (service)
 *   • صنف بلا حركة (غير متتبع)  ← تقدير بسعر التكلفة الحالي (estimate)
 */

export type LineCostSource = "actual" | "estimate" | "service" | "unknown";

export interface InvoiceProfitLineInput {
  id: string;
  product_id?: string | null;
  /** الكمية بالوحدة الأساسية. */
  quantity: number | string;
  total: number | string;
  tax: number | string;
  line_type?: string | null;
}

export interface InvoiceProfitLine extends ProfitFigures {
  id: string;
  source: LineCostSource;
}

export interface InvoiceProfitAnalysis {
  lines: Record<string, InvoiceProfitLine>;
  /** إجمالي الفاتورة بعد توزيع الخصم: صافي المبيعات − التكلفة. */
  summary: ProfitFigures;
  discount: number;
  hasEstimates: boolean;
  hasUnknown: boolean;
}

const SERVICE_LINE_TYPES = new Set(["SERVICE", "AD_HOC_SERVICE"]);

export async function fetchSalesInvoiceProfit(
  invoiceId: string,
  lines: readonly InvoiceProfitLineInput[],
  invoiceDiscount: number,
): Promise<InvoiceProfitAnalysis> {
  const productIds = [
    ...new Set(lines.map((line) => line.product_id).filter((id): id is string => Boolean(id))),
  ];

  const [movementsRes, productsRes] = await Promise.all([
    (supabase.from("stock_movements") as any)
      .select("product_id, quantity, total_cost")
      .eq("source_type", "sales_invoice")
      .eq("source_id", invoiceId),
    productIds.length
      ? (supabase.from("products") as any).select("id, cost_price").in("id", productIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (movementsRes.error) throw movementsRes.error;

  /* تكلفة الصرف الفعلية وكميته لكل صنف. */
  const issued = new Map<string, { qty: number; cost: number }>();
  for (const row of (movementsRes.data ?? []) as Array<{
    product_id: string;
    quantity: number | string;
    total_cost: number | string | null;
  }>) {
    const qty = Number(row.quantity) || 0;
    const cost = Number(row.total_cost) || 0;
    if (qty >= 0 || !(cost > 0)) continue;
    const entry = issued.get(row.product_id) ?? { qty: 0, cost: 0 };
    entry.qty += Math.abs(qty);
    entry.cost += cost;
    issued.set(row.product_id, entry);
  }

  const currentCost = new Map<string, number>();
  for (const row of (productsRes.data ?? []) as Array<{
    id: string;
    cost_price: number | string | null;
  }>) {
    if (row.cost_price != null) currentCost.set(row.id, Number(row.cost_price));
  }

  /* الصنف المكرر في أكثر من سطر يتقاسم تكلفته الفعلية بنسبة الكمية. */
  const qtyByProduct = new Map<string, number>();
  for (const line of lines) {
    if (!line.product_id) continue;
    qtyByProduct.set(
      line.product_id,
      (qtyByProduct.get(line.product_id) ?? 0) + (Number(line.quantity) || 0),
    );
  }

  const result: Record<string, InvoiceProfitLine> = {};
  let revenue = 0;
  let cost = 0;
  let hasEstimates = false;
  let hasUnknown = false;

  for (const line of lines) {
    const lineRevenue = (Number(line.total) || 0) - (Number(line.tax) || 0);
    const qty = Number(line.quantity) || 0;
    let lineCost = 0;
    let source: LineCostSource;
    const actual = line.product_id ? issued.get(line.product_id) : undefined;

    if (actual && line.product_id) {
      const share =
        (qtyByProduct.get(line.product_id) ?? 0) > 0
          ? qty / (qtyByProduct.get(line.product_id) as number)
          : 0;
      lineCost = actual.cost * share;
      source = "actual";
    } else if (SERVICE_LINE_TYPES.has(line.line_type ?? "")) {
      source = "service";
    } else if (line.product_id && currentCost.has(line.product_id)) {
      lineCost = (currentCost.get(line.product_id) as number) * qty;
      source = "estimate";
      hasEstimates = true;
    } else {
      source = "unknown";
      hasUnknown = true;
    }

    revenue += lineRevenue;
    cost += lineCost;
    result[line.id] = { id: line.id, source, ...computeProfit(lineRevenue, lineCost) };
  }

  const discount = Math.max(0, Number(invoiceDiscount) || 0);
  return {
    lines: result,
    summary: computeProfit(revenue - Math.min(discount, revenue), cost),
    discount,
    hasEstimates,
    hasUnknown,
  };
}
