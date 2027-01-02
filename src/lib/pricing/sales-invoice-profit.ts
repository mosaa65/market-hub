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
 *   • أجور طحن (فاتورة مرتبطة بعملية/سند طحن) ← تكلفة تشغيل الطحن الفعلية (milling):
 *     الديزل المصروف + أجور العمالة المباشرة + مواد التعبئة «ضمن الخدمة» — نفس مبالغ
 *     قيود 5351/5354 وصرف الوقود، لا صفر كما كانت تُعامل الخدمة من قبل.
 */

export type LineCostSource = "actual" | "estimate" | "service" | "milling" | "unknown";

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

/** تكلفة تشغيل الطحن المحمّلة على فاتورة أجور الطحن. */
export interface MillingServiceCost {
  /** «operation»: فاتورة أجور عملية الطحن، «intake»: فاتورة أجور مسبقة في سند الاستلام. */
  stage: "operation" | "intake";
  operationNumbers: string[];
  /** المبالغ بعد التحميل (حصة الفاتورة من تكلفة العملية). */
  diesel: number;
  labor: number;
  packaging: number;
  total: number;
  /** الكميات المطحونة كاملة مقابل ما تتحمله الفاتورة منها (أكياس أو كجم حسب أساس الأجور). */
  milledQuantity: number;
  billedQuantity: number;
}

export interface MillingOperationCostRow {
  operation_id: string;
  operation_number: string;
  diesel_total_cost: number | string | null;
  direct_labor_cost: number | string | null;
}

export interface MillingOperationInvoiceRow {
  operation_id: string;
  sales_invoice_id: string | null;
  milled_quantity: number | string | null;
  prepaid_quantity_applied: number | string | null;
  fee_quantity: number | string | null;
}

export interface MillingIncludedPackagingRow {
  operation_id: string;
  total_cost: number | string | null;
}

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * حصة الفاتورة من تكلفة تشغيل كل عملية طحن.
 *
 * فاتورة العملية تتحمل نسبة الكمية المفوترة فيها (fee_quantity ÷ milled_quantity)،
 * وفاتورة السند المسبقة تتحمل ما سُدّد مسبقاً (prepaid_quantity_applied ÷ milled_quantity)
 * أو العملية كاملة حين لا تصدر للعملية فاتورة أجور. هكذا لا تُحمَّل التكلفة مرتين حين
 * تُوزَّع أجور العملية بين فاتورة مسبقة وفاتورة طحن.
 */
export function allocateMillingServiceCost(args: {
  stage: "operation" | "intake";
  costs: readonly MillingOperationCostRow[];
  operationInvoices: readonly MillingOperationInvoiceRow[];
  includedPackaging: readonly MillingIncludedPackagingRow[];
}): MillingServiceCost | null {
  if (args.costs.length === 0) return null;
  const invoiceByOp = new Map(args.operationInvoices.map((row) => [row.operation_id, row]));
  const packagingByOp = new Map<string, number>();
  for (const row of args.includedPackaging) {
    packagingByOp.set(
      row.operation_id,
      (packagingByOp.get(row.operation_id) ?? 0) + num(row.total_cost),
    );
  }

  let diesel = 0;
  let labor = 0;
  let packaging = 0;
  let milledQuantity = 0;
  let billedQuantity = 0;
  const operationNumbers: string[] = [];
  for (const op of args.costs) {
    const inv = invoiceByOp.get(op.operation_id);
    const milled = num(inv?.milled_quantity);
    const billed =
      args.stage === "operation"
        ? num(inv?.fee_quantity)
        : inv
          ? num(inv.prepaid_quantity_applied)
          : milled;
    const share = !inv
      ? 1
      : milled > 0
        ? Math.max(0, Math.min(1, billed / milled))
        : args.stage === "operation"
          ? 1
          : 0;
    if (share <= 0) continue;
    operationNumbers.push(op.operation_number);
    diesel += num(op.diesel_total_cost) * share;
    labor += num(op.direct_labor_cost) * share;
    packaging += (packagingByOp.get(op.operation_id) ?? 0) * share;
    milledQuantity += milled;
    billedQuantity += inv ? billed : milled;
  }
  if (operationNumbers.length === 0) return null;
  diesel = round2(diesel);
  labor = round2(labor);
  packaging = round2(packaging);
  return {
    stage: args.stage,
    operationNumbers,
    diesel,
    labor,
    packaging,
    total: round2(diesel + labor + packaging),
    milledQuantity,
    billedQuantity,
  };
}

/** يقرأ تكلفة تشغيل الطحن المرتبطة بالفاتورة؛ null لفاتورة بيع عادية أو بلا صلاحية المطحنة. */
async function fetchMillingServiceCost(invoiceId: string): Promise<MillingServiceCost | null> {
  const db = supabase as any;
  try {
    const opInvRes = await db
      .from("milling_operation_invoices")
      .select(
        "operation_id, sales_invoice_id, milled_quantity, prepaid_quantity_applied, fee_quantity",
      )
      .eq("sales_invoice_id", invoiceId)
      .is("reversed_at", null);
    let stage: "operation" | "intake" = "operation";
    let operationInvoices = (opInvRes.data ?? []) as MillingOperationInvoiceRow[];
    let costRows: MillingOperationCostRow[] = [];

    if (!opInvRes.error && operationInvoices.length > 0) {
      const costsRes = await db
        .from("milling_operation_costs")
        .select("operation_id, operation_number, diesel_total_cost, direct_labor_cost")
        .in(
          "operation_id",
          operationInvoices.map((row) => row.operation_id),
        )
        .is("reversed_at", null);
      if (costsRes.error) return null;
      costRows = costsRes.data ?? [];
    } else {
      /* فاتورة أجور مسبقة في سند استلام: التكلفة من عمليات الطحن التي استهلكت السند. */
      const docsRes = await db
        .from("milling_service_documents")
        .select("id")
        .eq("sales_invoice_id", invoiceId);
      const docIds = ((docsRes.data ?? []) as Array<{ id: string }>).map((row) => row.id);
      if (docsRes.error || docIds.length === 0) return null;
      stage = "intake";
      const costsRes = await db
        .from("milling_operation_costs")
        .select("operation_id, operation_number, diesel_total_cost, direct_labor_cost")
        .in("milling_document_id", docIds)
        .is("reversed_at", null);
      if (costsRes.error) return null;
      costRows = costsRes.data ?? [];
      if (costRows.length === 0) return null;
      const opsRes = await db
        .from("milling_operation_invoices")
        .select(
          "operation_id, sales_invoice_id, milled_quantity, prepaid_quantity_applied, fee_quantity",
        )
        .in(
          "operation_id",
          costRows.map((row) => row.operation_id),
        )
        .is("reversed_at", null);
      operationInvoices = opsRes.error ? [] : (opsRes.data ?? []);
    }
    if (costRows.length === 0) return null;

    const packagingRes = await db
      .from("milling_operation_packaging")
      .select("operation_id, total_cost")
      .in(
        "operation_id",
        costRows.map((row) => row.operation_id),
      )
      .eq("billing", "INCLUDED")
      .is("reversed_at", null);

    return allocateMillingServiceCost({
      stage,
      costs: costRows,
      operationInvoices,
      includedPackaging: packagingRes.error ? [] : (packagingRes.data ?? []),
    });
  } catch {
    return null;
  }
}

export interface InvoiceProfitAnalysis {
  lines: Record<string, InvoiceProfitLine>;
  /** إجمالي الربح المؤكد فقط (يستبعد البنود التقديرية ومجهولة التكلفة — M4). */
  summary: ProfitFigures;
  /** نسخة صريحة من ملخص البنود المؤكدة (actual / service / milling). */
  confirmedSummary: ProfitFigures;
  /** ملخص البنود ذات التكلفة التقديرية مفصولاً عن الإجمالي المؤكد (null إن لم توجد). */
  estimatedSummary: ProfitFigures | null;
  /** إيراد البنود مجهولة التكلفة بعد خصم الفاتورة النسبي (مستبعد من الربح المؤكد). */
  unknownRevenue: number;
  discount: number;
  hasEstimates: boolean;
  hasUnknown: boolean;
  /** تكلفة تشغيل الطحن حين تكون الفاتورة فاتورة أجور طحن. */
  milling: MillingServiceCost | null;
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

  const [movementsRes, productsRes, milling] = await Promise.all([
    (supabase.from("stock_movements") as any)
      .select("product_id, quantity, total_cost")
      .eq("source_type", "sales_invoice")
      .eq("source_id", invoiceId),
    productIds.length
      ? (supabase.from("products") as any).select("id, cost_price").in("id", productIds)
      : Promise.resolve({ data: [], error: null }),
    fetchMillingServiceCost(invoiceId),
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

  return buildInvoiceProfitAnalysis(lines, invoiceDiscount, issued, currentCost, milling);
}

/**
 * الحساب الصافي (بلا شبكة) — منفصل لاختباره: يوزّع التكلفة الفعلية على السطور، ويحمّل
 * تكلفة تشغيل الطحن على سطور الخدمة بنسبة إيرادها.
 */
export function buildInvoiceProfitAnalysis(
  lines: readonly InvoiceProfitLineInput[],
  invoiceDiscount: number,
  issued: ReadonlyMap<string, { qty: number; cost: number }>,
  currentCost: ReadonlyMap<string, number>,
  milling: MillingServiceCost | null = null,
): InvoiceProfitAnalysis {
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

  /* أجور الطحن: تكلفة الديزل والعمالة ومواد التعبئة ضمن الخدمة تُحمَّل على سطور الخدمة. */
  if (milling && milling.total > 0) {
    const targets = lines.filter((line) => result[line.id]?.source === "service");
    const targetRevenue = targets.reduce((sum, line) => sum + result[line.id].revenue, 0);
    let remaining = milling.total;
    targets.forEach((line, index) => {
      const row = result[line.id];
      const portion =
        index === targets.length - 1
          ? remaining
          : targetRevenue > 0
            ? round2((milling.total * row.revenue) / targetRevenue)
            : round2(milling.total / targets.length);
      remaining = round2(remaining - portion);
      result[line.id] = {
        id: line.id,
        source: "milling",
        ...computeProfit(row.revenue, row.cost + portion),
      };
    });
    cost += milling.total;
  }

  const discount = Math.max(0, Number(invoiceDiscount) || 0);
  const effectiveTotalDiscount = Math.min(discount, revenue);

  let confirmedRevenue = 0;
  let confirmedCost = 0;
  let estimatedRevenue = 0;
  let estimatedCost = 0;
  let unknownRawRevenue = 0;

  for (const row of Object.values(result)) {
    if (row.source === "estimate") {
      estimatedRevenue += row.revenue;
      estimatedCost += row.cost;
    } else if (row.source === "unknown") {
      unknownRawRevenue += row.revenue;
    } else {
      confirmedRevenue += row.revenue;
      confirmedCost += row.cost;
    }
  }

  const ratio = revenue > 0 ? Math.max(0, 1 - effectiveTotalDiscount / revenue) : 1;
  const confirmedSummary = computeProfit(round2(confirmedRevenue * ratio), round2(confirmedCost));
  const estimatedSummary = hasEstimates
    ? computeProfit(round2(estimatedRevenue * ratio), round2(estimatedCost))
    : null;
  const unknownRevenue = hasUnknown ? round2(unknownRawRevenue * ratio) : 0;

  return {
    lines: result,
    summary: confirmedSummary,
    confirmedSummary,
    estimatedSummary,
    unknownRevenue,
    discount,
    hasEstimates,
    hasUnknown,
    milling: milling && milling.total > 0 ? milling : null,
  };
}
