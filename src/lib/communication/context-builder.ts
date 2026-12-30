/**
 * Unified Communication Context Builder
 * Market-Hub ERP
 *
 * Assembles unified context from real database records and the active Company Profile.
 */

import { getCachedCompanyProfile, type CompanyProfile } from "@/lib/printing/company-profile";
import type { StatementResult } from "@/lib/statements/types";
import type { PaymentMethodOverrides } from "@/lib/payments/payment-methods";
import { todayKey } from "@/lib/time/business-date";
import type {
  CommunicationEventType,
  CustomerContext,
  DocumentShareContext,
  DueReminderContext,
  ExpenseContext,
  InvoiceContext,
  MessageLanguage,
  MessageStyle,
  PaymentContext,
  PayrollCommunicationContext,
  StatementContext,
  MillingCommunicationContext,
  UnifiedCommunicationContext,
} from "./types";

export interface BuildContextOptions {
  event: CommunicationEventType;
  customer?: Partial<CustomerContext> | null;
  invoice?: Partial<InvoiceContext> | null;
  payment?: Partial<PaymentContext> | null;
  expense?: Partial<ExpenseContext> | null;
  payroll?: PayrollCommunicationContext | null;
  paymentMethodOverrides?: PaymentMethodOverrides;
  statement?: Partial<StatementContext> | null;
  milling?: Partial<MillingCommunicationContext> | null;
  millingDocumentNumber?: string | null;
  millingStatus?: string | null;
  dueReminder?: DueReminderContext | null;
  document?: DocumentShareContext | null;
  company?: Partial<CompanyProfile> | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  baseCurrencyCode?: string | null;
  language?: MessageLanguage;
  style?: MessageStyle;
  moduleKey?:
    | "pos_sales"
    | "collections"
    | "milling_custody"
    | "debts_statements"
    | "purchases"
    | "general_notices"
    | string;
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * يوفّق بين الإجمالي والمدفوع والمتبقي قبل بناء أي رسالة، حتى لا تخرج رسالة
 * متناقضة مثل «الإجمالي 5,000 — المدفوع 0 — المتبقي 0 — مسددة بالكامل».
 *
 * - إن غاب المتبقي يُحسب من (الإجمالي − المدفوع) بدل اعتباره صفراً.
 * - إن غاب المدفوع ووُجد المتبقي يُحسب المدفوع من (الإجمالي − المتبقي).
 * - إن وصل الاثنان والمتبقي أقل مما يغطيه المدفوع فعلاً (المدفوع + المتبقي < الإجمالي)
 *   فالمتبقي الممرَّر غير صحيح (غالباً صفر افتراضي)، فيُعاد حسابه من المدفوع.
 * - إن لم يصل أيٌّ منهما تكون حالة السداد «غير معروفة» ولا تُطبع.
 */
export function reconcileSettlementAmounts(input: {
  total: unknown;
  paid: unknown;
  remaining: unknown;
}): { total: number; paid: number; remaining: number; known: boolean } {
  const total = finiteOrNull(input.total) ?? 0;
  const paidGiven = finiteOrNull(input.paid);
  const remainingGiven = finiteOrNull(input.remaining);
  const known = paidGiven != null || remainingGiven != null;
  const paid =
    paidGiven != null
      ? paidGiven
      : remainingGiven != null
        ? round2(Math.max(0, total - remainingGiven))
        : 0;
  let remaining = remainingGiven != null ? remainingGiven : round2(Math.max(0, total - paid));
  if (paidGiven != null && total > 0 && remaining + paid < total - 0.005) {
    remaining = round2(Math.max(0, total - paid));
  }
  return { total, paid, remaining: Math.max(0, remaining), known };
}

export function buildUnifiedContext(options: BuildContextOptions): UnifiedCommunicationContext {
  const company = options.company
    ? ({ contacts: [], ...options.company } as CompanyProfile)
    : getCachedCompanyProfile();

  let customerCtx: CustomerContext | null = null;
  if (options.customer) {
    customerCtx = {
      id: options.customer.id || "",
      name: options.customer.name || "",
      phone: options.customer.phone || null,
      email: options.customer.email || null,
      balance: finiteOrNull(options.customer.balance),
      creditLimit: Number(options.customer.creditLimit ?? 0),
      preferredLanguage: options.customer.preferredLanguage,
      hasLedgerActivity: options.customer.hasLedgerActivity,
    };
  }

  let invoiceCtx: InvoiceContext | null = null;
  if (options.invoice) {
    const settlement = reconcileSettlementAmounts({
      total: options.invoice.total,
      paid: options.invoice.paid,
      remaining: options.invoice.remaining,
    });
    invoiceCtx = {
      id: options.invoice.id || "",
      invoiceNumber: options.invoice.invoiceNumber || "",
      date: options.invoice.date || todayKey(),
      subtotal: Number(options.invoice.subtotal ?? 0),
      tax: Number(options.invoice.tax ?? 0),
      discount: Number(options.invoice.discount ?? 0),
      total: settlement.total,
      paid: settlement.paid,
      remaining: settlement.remaining,
      paymentKnown: options.invoice.paymentKnown ?? settlement.known,
      dueDate: options.invoice.dueDate,
      status: options.invoice.status,
      linesCount: options.invoice.linesCount,
      lines: options.invoice.lines?.map((line) => ({
        name: line.name || "",
        quantity: Number(line.quantity ?? 0),
        unit: line.unit,
        total: line.total == null ? null : Number(line.total),
      })),
      currencyCode: options.invoice.currencyCode ?? options.currencyCode ?? null,
      exchangeRate: options.invoice.exchangeRate ?? options.exchangeRate ?? null,
      baseCurrencyCode: options.invoice.baseCurrencyCode ?? options.baseCurrencyCode ?? null,
      payments: options.invoice.payments?.map((leg) => ({
        method: leg.method || "",
        methodId: leg.methodId ?? null,
        amount: Number(leg.amount ?? 0),
        currencyCode: leg.currencyCode ?? null,
        originalAmount: finiteOrNull(leg.originalAmount),
        exchangeRate: finiteOrNull(leg.exchangeRate),
      })),
    };
  }

  let paymentCtx: PaymentContext | null = null;
  if (options.payment) {
    paymentCtx = {
      id: options.payment.id,
      receiptNumber: options.payment.receiptNumber || "",
      date: options.payment.date || todayKey(),
      amount: Number(options.payment.amount ?? 0),
      method: options.payment.method || "—",
      methodId: options.payment.methodId,
      remainingBalance: options.payment.remainingBalance,
      notes: options.payment.notes,
      invoiceNumber: options.payment.invoiceNumber,
      currencyCode: options.payment.currencyCode ?? options.currencyCode ?? null,
      exchangeRate: options.payment.exchangeRate ?? options.exchangeRate ?? null,
      baseCurrencyCode: options.payment.baseCurrencyCode ?? options.baseCurrencyCode ?? null,
    };
  }

  let statementCtx: StatementContext | null = null;
  if (options.statement) {
    statementCtx = {
      periodLabel: options.statement.periodLabel || "كامل الفترة",
      openingBalance: Number(options.statement.openingBalance ?? 0),
      totalDebit: Number(options.statement.totalDebit ?? 0),
      totalCredit: Number(options.statement.totalCredit ?? 0),
      closingBalance: Number(options.statement.closingBalance ?? 0),
      transactionsCount: Number(options.statement.transactionsCount ?? 0),
      currencyCode: options.statement.currencyCode ?? options.currencyCode ?? null,
      exchangeRate: options.statement.exchangeRate ?? options.exchangeRate ?? null,
      baseCurrencyCode: options.statement.baseCurrencyCode ?? options.baseCurrencyCode ?? null,
    };
  }

  let millingCtx: MillingCommunicationContext | null = null;
  if (options.milling) {
    millingCtx = {
      stage: options.milling.stage ?? "intake",
      ticketNumber: options.milling.ticketNumber,
      invoiceNumber: options.milling.invoiceNumber,
      date: options.milling.date,
      status: options.milling.status,
      grainType: options.milling.grainType,
      grainLines: options.milling.grainLines?.map((line) => ({
        name: line.name || "",
        bags: line.bags == null ? null : Number(line.bags),
        bagSizeKg: line.bagSizeKg == null ? null : Number(line.bagSizeKg),
        weightKg: line.weightKg == null ? null : Number(line.weightKg),
      })),
      bagCount: options.milling.bagCount == null ? null : Number(options.milling.bagCount),
      bagSizeKg: options.milling.bagSizeKg == null ? null : Number(options.milling.bagSizeKg),
      totalWeightKg:
        options.milling.totalWeightKg == null ? null : Number(options.milling.totalWeightKg),
      serviceLines: options.milling.serviceLines?.map((line) => ({
        name: line.name || "",
        quantity: line.quantity == null ? null : Number(line.quantity),
        unit: line.unit ?? null,
        unitPrice: line.unitPrice == null ? null : Number(line.unitPrice),
        total: line.total == null ? null : Number(line.total),
      })),
      packagingLines: options.milling.packagingLines?.map((line) => ({
        name: line.name || "",
        quantity: line.quantity == null ? null : Number(line.quantity),
        unit: line.unit ?? null,
        unitPrice: line.unitPrice == null ? null : Number(line.unitPrice),
        total: line.total == null ? null : Number(line.total),
      })),
      inKindLines: options.milling.inKindLines?.map((line) => ({
        name: line.name || "",
        quantity: line.quantity == null ? null : Number(line.quantity),
        unit: line.unit ?? null,
        unitPrice: line.unitPrice == null ? null : Number(line.unitPrice),
        total: line.total == null ? null : Number(line.total),
      })),
      inKindCredit:
        options.milling.inKindCredit == null ? null : Number(options.milling.inKindCredit),
      subtotal: options.milling.subtotal == null ? null : Number(options.milling.subtotal),
      discount: options.milling.discount == null ? null : Number(options.milling.discount),
      advanceApplied:
        options.milling.advanceApplied == null ? null : Number(options.milling.advanceApplied),
      paymentMethod: options.milling.paymentMethod ?? null,
      paymentMethodId: options.milling.paymentMethodId ?? null,
      grandTotal: options.milling.grandTotal == null ? null : Number(options.milling.grandTotal),
      paidAmount: options.milling.paidAmount == null ? null : Number(options.milling.paidAmount),
      remainingAmount:
        options.milling.remainingAmount == null ? null : Number(options.milling.remainingAmount),
      items: options.milling.items?.map((item) => ({
        name: item.name || "",
        itemClass: item.itemClass,
        bags: item.bags == null ? null : Number(item.bags),
        weightKg: item.weightKg == null ? null : Number(item.weightKg),
        remainingBags: item.remainingBags == null ? null : Number(item.remainingBags),
        remainingWeightKg: item.remainingWeightKg == null ? null : Number(item.remainingWeightKg),
      })),
      includeCustodyStatement: options.milling.includeCustodyStatement,
      fullRemainingBalances: options.milling.fullRemainingBalances?.map((b) => ({
        name: b.name || "",
        remainingBags: Number(b.remainingBags) || 0,
        remainingWeightKg: Number(b.remainingWeightKg) || 0,
        itemClass: b.itemClass,
      })),
      currencyCode: options.milling.currencyCode ?? options.currencyCode ?? null,
      exchangeRate: options.milling.exchangeRate ?? options.exchangeRate ?? null,
      baseCurrencyCode: options.milling.baseCurrencyCode ?? options.baseCurrencyCode ?? null,
    };
  }

  let expenseCtx: ExpenseContext | null = null;
  if (options.expense) {
    const expenseSettlement = reconcileSettlementAmounts({
      total: options.expense.total,
      paid: options.expense.paid,
      remaining: options.expense.remaining,
    });
    expenseCtx = {
      id: options.expense.id,
      reference: options.expense.reference || "",
      date: options.expense.date || todayKey(),
      payeeName: options.expense.payeeName ?? null,
      payeePhone: options.expense.payeePhone ?? null,
      categoryName: options.expense.categoryName ?? null,
      total: expenseSettlement.total,
      paid: expenseSettlement.paid,
      remaining: expenseSettlement.remaining,
      method: options.expense.method ?? null,
      methodId: options.expense.methodId ?? null,
      description: options.expense.description ?? null,
      currencyCode: options.expense.currencyCode ?? options.currencyCode ?? null,
      exchangeRate: options.expense.exchangeRate ?? options.exchangeRate ?? null,
      baseCurrencyCode: options.expense.baseCurrencyCode ?? options.baseCurrencyCode ?? null,
    };
  }

  return {
    event: options.event,
    customer: customerCtx,
    company,
    invoice: invoiceCtx,
    payment: paymentCtx,
    expense: expenseCtx,
    payroll: options.payroll
      ? {
          ...options.payroll,
          amount: Number(options.payroll.amount ?? 0),
          date: options.payroll.date || todayKey(),
        }
      : null,
    paymentMethodOverrides: options.paymentMethodOverrides,
    statement: statementCtx,
    milling: millingCtx,
    millingDocumentNumber: options.millingDocumentNumber,
    millingStatus: options.millingStatus,
    dueReminder: options.dueReminder ?? null,
    document: options.document ?? null,
    currencyCode: options.currencyCode ?? null,
    exchangeRate: options.exchangeRate ?? null,
    baseCurrencyCode: options.baseCurrencyCode ?? null,
    language: options.language,
    style: options.style,
    moduleKey: options.moduleKey,
  };
}

export function statementToContext(result: StatementResult): StatementContext {
  return {
    periodLabel: result.period.label,
    openingBalance: result.openingBalance,
    totalDebit: result.totalDebit,
    totalCredit: result.totalCredit,
    closingBalance: result.closingBalance,
    transactionsCount: result.transactions.length,
  };
}
