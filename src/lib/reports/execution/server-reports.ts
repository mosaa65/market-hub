/**
 * جدول تقارير الخادم العامة: كل تقرير جديد يُعرّف هنا بمعالج واحد يعيد
 * `{ rows, metrics }` قبل الترقيم، ويمر عبر `executeServerReport`.
 *
 * هذا الملف لا يُستورد في الواجهة؛ الواجهة تعرف المعرّف فقط.
 */
import type { CostBasisNotice } from "./contract";
import {
  computeDiscountsReport,
  computeOperationsLog,
  computePostingStatus,
} from "./control-reports";
import {
  computeActiveCustomers,
  computeInactiveCustomers,
  computeLateCustomers,
  computeMostProfitableCustomers,
  computeTopCustomersBySales,
} from "./customer-analytics";
import {
  computeLossMakingItemsReport,
  computePurchasePriceAnalysisReport,
  computeSalesByCashierReport,
  computeSalesHourlyReport,
  computeSalesReturnsAnalysisReport,
} from "./analytics-reports";
import { computeInventoryValuationReport, computeStockMovementSummary } from "./inventory-reports";
import {
  computeDueInvoices,
  computePartyAgingReport,
  computePartyBalancesReport,
  computeVoucherRegister,
} from "./party-reports";

export interface ServerReportContext {
  supabase: any;
  userId?: string;
  canViewCost: boolean;
}

export interface ServerReportResult {
  rows: Record<string, any>[];
  metrics: Record<string, number | null>;
  costBasisNotice?: CostBasisNotice;
  uncostedLines?: number;
  openingRow?: Record<string, any>;
  closingRow?: Record<string, any>;
  meta?: Record<string, any>;
}

export type ServerReportHandler = (
  ctx: ServerReportContext,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
) => Promise<ServerReportResult>;

export const SERVER_REPORT_HANDLERS: Record<string, ServerReportHandler> = {
  // ── العملاء والتحصيل (R4) ──
  "rep-customers-balances": (ctx, filters, sort) =>
    computePartyBalancesReport(ctx.supabase, "customer", filters, sort),
  "rep-customers-aging": async (ctx, filters, sort) => {
    const result = await computePartyAgingReport(ctx.supabase, "customer", filters, sort);
    return { ...result, meta: { asOfDate: result.asOfDate } };
  },
  "rep-customers-receipts": (ctx, filters, sort) =>
    computeVoucherRegister(ctx.supabase, "customer", filters, sort),
  "rep-customers-due-invoices": async (ctx, filters, sort) => {
    const result = await computeDueInvoices(ctx.supabase, "customer", filters, sort);
    return { ...result, meta: { asOfDate: result.asOfDate } };
  },

  // ── تحليلات العملاء ──
  "rep-customers-top-sales": (ctx, filters, sort) =>
    computeTopCustomersBySales(ctx.supabase, filters, sort),
  "rep-customers-most-profitable": (ctx, filters, sort) =>
    computeMostProfitableCustomers(ctx.supabase, filters, sort, ctx.canViewCost),
  "rep-customers-active": (ctx, filters, sort) =>
    computeActiveCustomers(ctx.supabase, filters, sort),
  "rep-customers-inactive": (ctx, filters, sort) =>
    computeInactiveCustomers(ctx.supabase, filters, sort),
  "rep-customers-late-payers": async (ctx, filters, sort) => {
    const result = await computeLateCustomers(ctx.supabase, filters, sort);
    return { ...result, meta: { asOfDate: result.asOfDate } };
  },

  // ── الموردون والمدفوعات (R5) ──
  "rep-suppliers-balances": (ctx, filters, sort) =>
    computePartyBalancesReport(ctx.supabase, "supplier", filters, sort),
  "rep-suppliers-aging": async (ctx, filters, sort) => {
    const result = await computePartyAgingReport(ctx.supabase, "supplier", filters, sort);
    return { ...result, meta: { asOfDate: result.asOfDate } };
  },
  "rep-suppliers-payments": (ctx, filters, sort) =>
    computeVoucherRegister(ctx.supabase, "supplier", filters, sort),
  "rep-suppliers-due-invoices": async (ctx, filters, sort) => {
    const result = await computeDueInvoices(ctx.supabase, "supplier", filters, sort);
    return { ...result, meta: { asOfDate: result.asOfDate } };
  },

  // ── المخزون (R6) ──
  "rep-inventory-valuation": (ctx, filters, sort) =>
    computeInventoryValuationReport(ctx.supabase, filters, sort),
  "rep-inventory-movement-summary": (ctx, filters, sort) =>
    computeStockMovementSummary(ctx.supabase, filters, sort),

  // ── التحليلات الإضافية (الخادم) ──
  "rep-sales-cashier": (ctx, filters, sort) =>
    computeSalesByCashierReport(ctx.supabase, filters, sort),
  "rep-sales-returns-analysis": (ctx, filters, sort) =>
    computeSalesReturnsAnalysisReport(ctx.supabase, filters, sort),
  "rep-sales-loss-items": (ctx, filters, sort) =>
    computeLossMakingItemsReport(ctx.supabase, filters, sort),
  "rep-sales-hourly": (ctx, filters, sort) =>
    computeSalesHourlyReport(ctx.supabase, filters, sort),
  "rep-purchases-price-analysis": (ctx, filters, sort) =>
    computePurchasePriceAnalysisReport(ctx.supabase, filters, sort),

  // ── الرقابة (R7) ──
  "rep-operations-daily-audit": (ctx, filters, sort) =>
    computeOperationsLog(ctx.supabase, filters, sort),
  "rep-operations-posting-status": (ctx, filters, sort) =>
    computePostingStatus(ctx.supabase, filters, sort),
  "rep-operations-discounts": (ctx, filters, sort) =>
    computeDiscountsReport(ctx.supabase, filters, sort),
};
