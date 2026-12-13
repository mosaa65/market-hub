import { supabase } from "@/integrations/supabase/client";
import {
  computeInvoiceReturnQuantitiesSummary,
  type InvoiceReturnQuantitiesSummary,
  type LinkedReturnSummaryRow,
  type ReturnSummaryReturnItem,
  type ReturnSummarySourceLine,
} from "@/lib/invoices/invoice-status";

export type ReturnDomainKind = "sales" | "purchase";

export interface FetchedInvoiceReturnsResult {
  returns: LinkedReturnSummaryRow[];
  returnSummary: InvoiceReturnQuantitiesSummary | null;
}

/**
 * Fetches linked return headers and their line items for a single invoice,
 * then computes a strict non-guessing return quantities summary.
 */
export async function fetchInvoiceReturnsAndSummary(
  kind: ReturnDomainKind,
  invoiceId: string,
  invoiceLines: readonly ReturnSummarySourceLine[],
): Promise<FetchedInvoiceReturnsResult> {
  const returnTable = kind === "sales" ? "sales_returns" : "purchase_returns";
  const itemTable = kind === "sales" ? "sales_return_items" : "purchase_return_items";
  const itemSelect =
    kind === "sales"
      ? "return_id,invoice_item_id,product_id,quantity,entered_quantity,uom_conversion_factor,total,line_type"
      : "return_id,invoice_item_id,product_id,quantity,entered_quantity,uom_conversion_factor,total";

  const { data: returnsData, error: retError } = await (supabase.from(returnTable) as any)
    .select("id,return_number,total,refund_method,created_at")
    .eq("invoice_id", invoiceId)
    .order("created_at", { ascending: false });

  if (retError) {
    console.warn(`[fetchInvoiceReturnsAndSummary] failed to fetch ${returnTable}:`, retError);
    return { returns: [], returnSummary: null };
  }

  const returns = (returnsData ?? []) as LinkedReturnSummaryRow[];
  if (returns.length === 0) {
    return {
      returns: [],
      returnSummary: computeInvoiceReturnQuantitiesSummary({
        invoiceItems: invoiceLines,
        returns: [],
        returnItems: [],
      }),
    };
  }

  const returnIds = returns.map((r) => r.id).filter(Boolean);
  const { data: itemsData, error: itemsError } = returnIds.length
    ? await (supabase.from(itemTable) as any).select(itemSelect).in("return_id", returnIds)
    : { data: [], error: null };

  if (itemsError) {
    console.warn(`[fetchInvoiceReturnsAndSummary] failed to fetch ${itemTable}:`, itemsError);
    // Keep linked return headers, mark quantities incomplete (do not guess!)
    return {
      returns,
      returnSummary: computeInvoiceReturnQuantitiesSummary({
        invoiceItems: invoiceLines,
        returns,
        returnItems: [],
      }),
    };
  }

  const returnItems = (itemsData ?? []) as ReturnSummaryReturnItem[];
  const returnSummary = computeInvoiceReturnQuantitiesSummary({
    invoiceItems: invoiceLines,
    returns,
    returnItems,
  });

  return { returns, returnSummary };
}
