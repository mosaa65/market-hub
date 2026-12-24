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
      balance: Number(options.customer.balance ?? 0),
      creditLimit: Number(options.customer.creditLimit ?? 0),
      preferredLanguage: options.customer.preferredLanguage,
      hasLedgerActivity: options.customer.hasLedgerActivity,
    };
  }

  let invoiceCtx: InvoiceContext | null = null;
  if (options.invoice) {
    invoiceCtx = {
      id: options.invoice.id || "",
      invoiceNumber: options.invoice.invoiceNumber || "",
      date: options.invoice.date || todayKey(),
      subtotal: Number(options.invoice.subtotal ?? 0),
      tax: Number(options.invoice.tax ?? 0),
      discount: Number(options.invoice.discount ?? 0),
      total: Number(options.invoice.total ?? 0),
      paid: Number(options.invoice.paid ?? 0),
      remaining: Number(options.invoice.remaining ?? 0),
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
    expenseCtx = {
      id: options.expense.id,
      reference: options.expense.reference || "",
      date: options.expense.date || todayKey(),
      payeeName: options.expense.payeeName ?? null,
      payeePhone: options.expense.payeePhone ?? null,
      categoryName: options.expense.categoryName ?? null,
      total: Number(options.expense.total ?? 0),
      paid: Number(options.expense.paid ?? 0),
      remaining: Number(options.expense.remaining ?? 0),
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
