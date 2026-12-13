/**
 * Unified Invoice & Return Status, Financial Breakdown, and Exact Return-Quantity Engine.
 *
 * Enforces strict separation between:
 *  1. Document / Return lifecycle (`مؤكدة`, `مرتجع جزئي`, `مرتجعة بالكامل`, `ملغاة`, `مسودة`)
 *  2. Payment / Settlement status (`غير مسددة (آجلة)`, `دفع جزئي`, `مدفوعة بالكامل`, `مغلقة بالمرتجع`)
 *
 * Also enforces the strict "do not guess" rule: return unit counts and breakdowns
 * are only surfaced when complete, unambiguous item-level data is available.
 */

export type InvoiceDocumentStatus =
  "draft" | "cancelled" | "confirmed" | "partial_return" | "fully_returned";

export type InvoicePaymentStatus =
  "draft" | "cancelled" | "closed_by_return" | "paid" | "partial" | "unpaid";

export interface LinkedReturnSummaryRow {
  id: string;
  return_number?: string | null;
  total: number | string | null;
  refund_method?: string | null;
  created_at?: string | null;
}

export interface ReturnSummarySourceLine {
  id: string;
  product_id?: string | null;
  quantity: number | string;
  entered_quantity?: number | string | null;
  uom_conversion_factor?: number | string | null;
  line_type?: string | null;
}

export interface ReturnSummaryReturnItem {
  return_id?: string | null;
  invoice_item_id?: string | null;
  product_id?: string | null;
  quantity: number | string;
  entered_quantity?: number | string | null;
  uom_conversion_factor?: number | string | null;
  total?: number | string | null;
  line_type?: string | null;
}

export interface InvoiceReturnQuantitiesSummary {
  /** True only when all linked return items match source invoice lines cleanly without ambiguity. */
  hasExactQuantities: boolean;
  inexactReason?:
    | "no_returns"
    | "missing_invoice_items"
    | "missing_return_items"
    | "unmatched_return_items"
    | "quantity_mismatch"
    | "zero_invoice_quantity";
  returnsCount: number;
  returnsTotal: number;
  originalQuantity: number;
  returnedQuantity: number;
  remainingReturnableQuantity: number;
  isFullyReturned: boolean;
}

export interface InvoiceFinancialBreakdown {
  /** إجمالي الفاتورة الأصلي */
  originalTotal: number;
  /** إجمالي المرتجعات المرتبطة */
  returnsTotal: number;
  hasReturns: boolean;
  returnsCount: number;
  /** الصافي بعد المرتجع = max(0, originalTotal - returnsTotal) */
  netAfterReturn: number;
  /** إجمالي التسوية المسجل في حقل paid بالقاعدة (نقدي + تخفيض ذمة بالمرتجع) */
  grossSettled: number;
  /** الصافي المسدد نحو قيمة الفاتورة بعد خصم المرتجعات = max(0, grossSettled - returnsTotal) */
  netSettled: number;
  /** المبلغ المستحق المتبقي = max(0, originalTotal - grossSettled) */
  remainingDue: number;
  /** فائض السداد أو المبلغ الزائد */
  excessSettled: number;
}

export interface InvoiceStatusInput {
  status?: string | null;
  payment_status?: string | null;
  total?: number | string | null;
  paid?: number | string | null;
  returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  returnsTotal?: number | null;
  returnsCount?: number | null;
  exactQuantities?: InvoiceReturnQuantitiesSummary | null;
}

export interface InvoiceStatusBreakdown {
  documentStatus: InvoiceDocumentStatus;
  paymentStatus: InvoicePaymentStatus;
  hasReturns: boolean;
  returnsCount: number;
  returnsTotal: number;
  /** Compat status key mapped cleanly when single-key code is still used */
  legacyDisplayStatus: "draft" | "cancelled" | "returned" | "paid" | "partial" | "unpaid";
  canCollect: boolean;
  canEdit: boolean;
  canReturn: boolean;
  financials: InvoiceFinancialBreakdown;
}

const EPSILON = 0.005;
const QTY_EPSILON = 0.0001;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function roundQty(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export function normalizeLinkedReturns(
  returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null,
): LinkedReturnSummaryRow[] {
  if (!returns) return [];
  if (Array.isArray(returns)) {
    return [...(returns as readonly LinkedReturnSummaryRow[])];
  }
  return [returns as LinkedReturnSummaryRow];
}

/**
 * Computes strict return quantity metrics for an invoice and its linked returns.
 * Never guesses when return items are missing, unmatched, or exceed source lines.
 */
export function computeInvoiceReturnQuantitiesSummary(args: {
  invoiceItems: readonly ReturnSummarySourceLine[];
  returns: readonly LinkedReturnSummaryRow[];
  returnItems: readonly ReturnSummaryReturnItem[];
}): InvoiceReturnQuantitiesSummary {
  const { invoiceItems, returns, returnItems } = args;
  const returnsCount = returns.length;
  const returnsTotal = round2(returns.reduce((sum, r) => sum + (Number(r.total) || 0), 0));

  if (returnsCount === 0) {
    return {
      hasExactQuantities: false,
      inexactReason: "no_returns",
      returnsCount: 0,
      returnsTotal: 0,
      originalQuantity: 0,
      returnedQuantity: 0,
      remainingReturnableQuantity: 0,
      isFullyReturned: false,
    };
  }

  const productLines = invoiceItems.filter((line) => (line.line_type ?? "GOOD") !== "SERVICE");
  if (productLines.length === 0) {
    return {
      hasExactQuantities: false,
      inexactReason: "missing_invoice_items",
      returnsCount,
      returnsTotal,
      originalQuantity: 0,
      returnedQuantity: 0,
      remainingReturnableQuantity: 0,
      isFullyReturned: false,
    };
  }

  // Every linked return document must have return items loaded; otherwise item-level math is incomplete.
  const returnIdsWithItems = new Set<string>();
  const activeReturnItems = returnItems.filter((ri) => (ri.line_type ?? "GOOD") !== "SERVICE");
  for (const ri of activeReturnItems) {
    if (ri.return_id) returnIdsWithItems.add(ri.return_id);
  }
  const missingItemsForAnyReturn =
    activeReturnItems.length === 0 ||
    returns.some((ret) => ret.id && !returnIdsWithItems.has(ret.id));

  if (missingItemsForAnyReturn) {
    return {
      hasExactQuantities: false,
      inexactReason: "missing_return_items",
      returnsCount,
      returnsTotal,
      originalQuantity: 0,
      returnedQuantity: 0,
      remainingReturnableQuantity: 0,
      isFullyReturned: false,
    };
  }

  const lineById = new Map<string, ReturnSummarySourceLine>();
  const linesByProduct = new Map<string, ReturnSummarySourceLine[]>();
  for (const line of productLines) {
    lineById.set(line.id, line);
    if (line.product_id) {
      const list = linesByProduct.get(line.product_id) ?? [];
      list.push(line);
      linesByProduct.set(line.product_id, list);
    }
  }

  // Track returned base quantity per invoice line strictly
  const returnedBaseByLine = new Map<string, number>();

  for (const ri of activeReturnItems) {
    const baseQty = Number(ri.quantity) || 0;
    if (baseQty <= 0) continue;

    if (ri.invoice_item_id) {
      const targetLine = lineById.get(ri.invoice_item_id);
      if (!targetLine) {
        return {
          hasExactQuantities: false,
          inexactReason: "unmatched_return_items",
          returnsCount,
          returnsTotal,
          originalQuantity: 0,
          returnedQuantity: 0,
          remainingReturnableQuantity: 0,
          isFullyReturned: false,
        };
      }
      returnedBaseByLine.set(targetLine.id, (returnedBaseByLine.get(targetLine.id) ?? 0) + baseQty);
      continue;
    }

    // Legacy item without invoice_item_id: allow match ONLY when single unique product line exists
    if (ri.product_id) {
      const matchingLines = linesByProduct.get(ri.product_id) ?? [];
      if (matchingLines.length === 1) {
        const targetLine = matchingLines[0];
        returnedBaseByLine.set(
          targetLine.id,
          (returnedBaseByLine.get(targetLine.id) ?? 0) + baseQty,
        );
        continue;
      }
    }

    return {
      hasExactQuantities: false,
      inexactReason: "unmatched_return_items",
      returnsCount,
      returnsTotal,
      originalQuantity: 0,
      returnedQuantity: 0,
      remainingReturnableQuantity: 0,
      isFullyReturned: false,
    };
  }

  let originalQuantity = 0;
  let returnedQuantity = 0;
  let remainingReturnableQuantity = 0;

  for (const line of productLines) {
    const factor = Number(line.uom_conversion_factor) || 1;
    const baseOriginal = Number(line.quantity) || 0;
    const enteredOriginal = Number(line.entered_quantity ?? line.quantity) || 0;
    const returnedBase = returnedBaseByLine.get(line.id) ?? 0;

    if (returnedBase > baseOriginal + QTY_EPSILON) {
      return {
        hasExactQuantities: false,
        inexactReason: "quantity_mismatch",
        returnsCount,
        returnsTotal,
        originalQuantity: 0,
        returnedQuantity: 0,
        remainingReturnableQuantity: 0,
        isFullyReturned: false,
      };
    }

    const lineReturnedInEnteredUnit = Math.min(enteredOriginal, returnedBase / factor);
    const lineRemainingInEnteredUnit = Math.max(0, enteredOriginal - lineReturnedInEnteredUnit);

    originalQuantity += enteredOriginal;
    returnedQuantity += lineReturnedInEnteredUnit;
    remainingReturnableQuantity += lineRemainingInEnteredUnit;
  }

  originalQuantity = roundQty(originalQuantity);
  returnedQuantity = roundQty(returnedQuantity);
  remainingReturnableQuantity = roundQty(remainingReturnableQuantity);

  if (originalQuantity <= QTY_EPSILON) {
    return {
      hasExactQuantities: false,
      inexactReason: "zero_invoice_quantity",
      returnsCount,
      returnsTotal,
      originalQuantity: 0,
      returnedQuantity: 0,
      remainingReturnableQuantity: 0,
      isFullyReturned: false,
    };
  }

  return {
    hasExactQuantities: true,
    returnsCount,
    returnsTotal,
    originalQuantity,
    returnedQuantity,
    remainingReturnableQuantity,
    isFullyReturned: remainingReturnableQuantity <= QTY_EPSILON,
  };
}

/**
 * Computes unified financial figures under a single accounting definition:
 * - originalTotal = invoice total before returns
 * - returnsTotal = total of linked returns
 * - netAfterReturn = max(0, originalTotal - returnsTotal)
 * - grossSettled = DB `paid` column (cash paid + debt offset applied by returns)
 * - netSettled = max(0, grossSettled - returnsTotal) (true net payment retained)
 * - remainingDue = max(0, originalTotal - grossSettled) (0 for draft/cancelled)
 */
export function computeInvoiceFinancialBreakdown(
  inv: InvoiceStatusInput,
): InvoiceFinancialBreakdown {
  const returnsList = normalizeLinkedReturns(inv.returns);
  const returnsCount = inv.returnsCount ?? returnsList.length;
  const computedReturnsTotal = returnsList.reduce((sum, r) => sum + (Number(r.total) || 0), 0);
  const returnsTotal = round2(inv.returnsTotal ?? computedReturnsTotal);
  const hasReturns =
    returnsCount > 0 ||
    returnsTotal > EPSILON ||
    (inv.exactQuantities?.returnedQuantity ?? 0) > QTY_EPSILON;

  const originalTotal = round2(Number(inv.total) || 0);
  const grossSettled = round2(Number(inv.paid) || 0);
  const rawStatus = (inv.status || "").toLowerCase();
  const isInactive = rawStatus === "cancelled" || rawStatus === "draft" || rawStatus === "drafted";

  const netAfterReturn = round2(Math.max(0, originalTotal - returnsTotal));
  const netSettled = round2(Math.max(0, grossSettled - returnsTotal));
  const remainingDue = isInactive ? 0 : round2(Math.max(0, originalTotal - grossSettled));
  const excessSettled = isInactive ? 0 : round2(Math.max(0, grossSettled - originalTotal));

  return {
    originalTotal,
    returnsTotal,
    hasReturns,
    returnsCount,
    netAfterReturn,
    grossSettled,
    netSettled,
    remainingDue,
    excessSettled,
  };
}

/**
 * Resolves independent Document/Return status and Payment/Settlement status.
 */
export function resolveInvoiceStatusBreakdown(inv: InvoiceStatusInput): InvoiceStatusBreakdown {
  const rawStatus = (inv.status || "").toLowerCase();
  const rawPaymentStatus = (inv.payment_status || "").toLowerCase();
  const financials = computeInvoiceFinancialBreakdown(inv);
  const { returnsCount, returnsTotal, hasReturns, remainingDue, netSettled, originalTotal } =
    financials;

  if (rawStatus === "cancelled") {
    return {
      documentStatus: "cancelled",
      paymentStatus: "cancelled",
      hasReturns,
      returnsCount,
      returnsTotal,
      legacyDisplayStatus: "cancelled",
      canCollect: false,
      canEdit: false,
      canReturn: false,
      financials,
    };
  }

  if (rawStatus === "draft" || rawStatus === "drafted") {
    return {
      documentStatus: "draft",
      paymentStatus: "draft",
      hasReturns: false,
      returnsCount: 0,
      returnsTotal: 0,
      legacyDisplayStatus: "draft",
      canCollect: false,
      canEdit: false,
      canReturn: false,
      financials,
    };
  }

  const isFullyReturned = rawStatus === "returned" || Boolean(inv.exactQuantities?.isFullyReturned);

  if (isFullyReturned) {
    return {
      documentStatus: "fully_returned",
      paymentStatus: "closed_by_return",
      hasReturns: true,
      returnsCount: Math.max(returnsCount, inv.exactQuantities?.returnsCount ?? 0),
      returnsTotal,
      legacyDisplayStatus: "returned",
      canCollect: false,
      canEdit: false,
      canReturn: false,
      financials,
    };
  }

  const documentStatus: InvoiceDocumentStatus = hasReturns ? "partial_return" : "confirmed";

  let paymentStatus: InvoicePaymentStatus;
  if (originalTotal > 0 && remainingDue <= EPSILON) {
    paymentStatus = "paid";
  } else if (netSettled > EPSILON) {
    paymentStatus = "partial";
  } else if (
    !hasReturns &&
    (rawStatus === "paid" || rawPaymentStatus === "paid" || rawPaymentStatus === "overpaid")
  ) {
    paymentStatus = "paid";
  } else if (!hasReturns && (rawStatus === "partial" || rawPaymentStatus === "partial")) {
    paymentStatus = "partial";
  } else {
    paymentStatus = "unpaid";
  }

  const canReturnByQuantities = inv.exactQuantities?.hasExactQuantities
    ? inv.exactQuantities.remainingReturnableQuantity > QTY_EPSILON
    : true;

  return {
    documentStatus,
    paymentStatus,
    hasReturns,
    returnsCount,
    returnsTotal,
    legacyDisplayStatus: paymentStatus,
    canCollect: remainingDue > EPSILON,
    canEdit: true,
    canReturn: canReturnByQuantities,
    financials,
  };
}

export interface StatusVisualMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
  barClass: string;
}

export function getDocumentStatusMeta(
  status: InvoiceDocumentStatus,
  lang: "ar" | "en",
): StatusVisualMeta {
  const isRtl = lang === "ar";
  switch (status) {
    case "partial_return":
      return {
        label: isRtl ? "مرتجع جزئي" : "Partial Return",
        badgeClass: "border-orange-500/35 bg-orange-500/10 text-orange-700 dark:text-orange-300",
        dotClass: "bg-orange-500",
        barClass: "bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.45)]",
      };
    case "fully_returned":
      return {
        label: isRtl ? "مرتجعة بالكامل" : "Fully Returned",
        badgeClass: "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300",
        dotClass: "bg-violet-500",
        barClass: "bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.45)]",
      };
    case "cancelled":
      return {
        label: isRtl ? "ملغاة" : "Cancelled",
        badgeClass: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
        dotClass: "bg-red-500",
        barClass: "bg-red-500",
      };
    case "draft":
      return {
        label: isRtl ? "مسودة" : "Draft",
        badgeClass: "border-border bg-surface-2 text-muted-foreground",
        dotClass: "bg-slate-400",
        barClass: "bg-slate-400",
      };
    case "confirmed":
    default:
      return {
        label: isRtl ? "مؤكدة" : "Confirmed",
        badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
        dotClass: "bg-sky-500",
        barClass: "bg-sky-500",
      };
  }
}

export function getPaymentStatusMeta(
  status: InvoicePaymentStatus,
  lang: "ar" | "en",
): StatusVisualMeta {
  const isRtl = lang === "ar";
  switch (status) {
    case "paid":
      return {
        label: isRtl ? "مدفوعة بالكامل" : "Paid",
        badgeClass:
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        dotClass: "bg-emerald-500",
        barClass: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]",
      };
    case "partial":
      return {
        label: isRtl ? "دفع جزئي" : "Partial",
        badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
        dotClass: "bg-amber-500",
        barClass: "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]",
      };
    case "unpaid":
      return {
        label: isRtl ? "غير مسددة (آجلة)" : "Unpaid",
        badgeClass: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
        dotClass: "bg-rose-500",
        barClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]",
      };
    case "closed_by_return":
      return {
        label: isRtl ? "مغلقة بالمرتجع" : "Closed by Return",
        badgeClass: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
        dotClass: "bg-violet-500",
        barClass: "bg-violet-500",
      };
    case "cancelled":
      return {
        label: isRtl ? "ملغاة" : "Cancelled",
        badgeClass: "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400",
        dotClass: "bg-red-500",
        barClass: "bg-red-500",
      };
    case "draft":
    default:
      return {
        label: isRtl ? "مسودة" : "Draft",
        badgeClass: "border-border bg-surface-2 text-muted-foreground",
        dotClass: "bg-slate-400",
        barClass: "bg-slate-400",
      };
  }
}

function arabicUnitWord(count: number): string {
  const abs = Math.abs(count);
  if (Number.isInteger(abs)) {
    if (abs >= 3 && abs <= 10) return "وحدات";
  }
  return "وحدة";
}

/**
 * Formats the return summary banner string.
 * Enforces strict non-guessing: when `hasExactQuantities` is false, returns ONLY
 * the status label ("مرتجع جزئي" / "مرتجعة بالكامل") without fabricating numbers.
 */
export function formatReturnSummaryLine(args: {
  documentStatus: InvoiceDocumentStatus;
  summary?: InvoiceReturnQuantitiesSummary | null;
  lang: "ar" | "en";
  formatNumber: (n: number) => string;
  formatAmount: (n: number) => string;
}): string | null {
  const { documentStatus, summary, lang, formatNumber, formatAmount } = args;
  if (documentStatus !== "partial_return" && documentStatus !== "fully_returned") {
    return null;
  }

  const statusLabel = getDocumentStatusMeta(documentStatus, lang).label;
  if (!summary || !summary.hasExactQuantities) {
    return statusLabel;
  }

  const returnedStr = formatNumber(summary.returnedQuantity);
  const originalStr = formatNumber(summary.originalQuantity);
  const remainingStr = formatNumber(summary.remainingReturnableQuantity);
  const valueStr = formatAmount(summary.returnsTotal);

  if (lang === "ar") {
    const origWord = arabicUnitWord(summary.originalQuantity);
    const remWord = arabicUnitWord(summary.remainingReturnableQuantity);
    return `${statusLabel} — أُعيد ${returnedStr} من ${originalStr} ${origWord} — قيمة المرتجعات ${valueStr} — المتبقي القابل للمرتجع ${remainingStr} ${remWord}`;
  }

  return `${statusLabel} — Returned ${returnedStr} of ${originalStr} units — Returns value ${valueStr} — Remaining returnable ${remainingStr} units`;
}
