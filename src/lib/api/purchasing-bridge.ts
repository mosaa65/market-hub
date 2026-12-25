/**
 * Purchasing Execution Bridge
 *
 * جسر موحد لفواتير ومرتجعات المشتريات:
 *  1. يحاول إرسال الطلب إلى خادم NestJS Fastify المستقل أولاً عبر `nestApi.purchasing`.
 *  2. إذا تعذر الوصول لخادم NestJS المستقل في الإنشاء/المرتجع فقط، يعود إلى الدوال المدمجة.
 *  3. تعديل الفاتورة المعتمدة يتم حصرياً عبر NestJS Atomic Transaction لضمان عكس القيود والمخزون والمراجعة.
 */
import { nestApi } from "@/lib/api/nest-client";
import type { InvoiceRevisionRecord } from "@/lib/api/sales-bridge";
import { createPurchaseFn } from "@/functions/purchasing/create-purchase";
import { createPurchaseReturnFn } from "@/functions/purchasing/create-purchase-return";

export interface CreatePurchaseUnifiedArgs {
  warehouseId: string;
  supplierId: string;
  /** اسم عابر على فاتورة المورد النقدي — بلا حساب ولا رصيد. */
  walkInName?: string | null;
  paymentMethod: string;
  /** عملة الفاتورة (ISO 4217) وسعر الصرف المجمّد مقابل العملة الأساسية. */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentCurrencyCode?: string | null;
  paymentExchangeRate?: number | null;
  paymentOriginalAmount?: number | null;
  /** B5: تاريخ الفاتورة — يُمرر إلى created_at في الباكند. */
  invoiceDate?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  paymentMethodId?: string | null;
  taxRecoverable?: boolean;
  inlineLandedCosts?: {
    splitMethod: "BY_VALUE" | "BY_QUANTITY" | "MANUAL";
    costItems: Array<{
      costTypeId?: string | null;
      description: string;
      /** Optional: a landed cost may be charged to the invoice supplier. */
      supplierId?: string | null;
      amount: number;
      taxRate?: number | null;
      paymentMethod?: string | null;
      paymentMethodId?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      sourceExpenseId?: string | null;
      /** عملة دفع بند التكلفة وسعر صرفه ومبلغه الأصلي (بند 2.6). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
      /** سطر الفاتورة (من 0) الذي تخصه التكلفة؛ بدونه تُوزَّع على كل الأسطر. */
      targetLineIndex?: number | null;
    }>;
  } | null;
  paymentSplits?: Array<{
    method: string;
    /** المبلغ بالعملة الأساسية. */
    amount: number;
    paymentMethodId?: string | null;
    /** عملة السطر وسعره المجمّد ومبلغه الأصلي بعملته. */
    currencyCode?: string | null;
    exchangeRate?: number | null;
    originalAmount?: number | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    reference?: string | null;
  }> | null;
  items: Array<{
    productId?: string | null;
    quantity: number;
    unitCost: number;
    taxRate?: number | null;
    isService?: boolean;
    batchNumber?: string | null;
    expiryDate?: string | null;
    uomId?: string | null;
  }>;
}

export type PurchaseEditContext = Awaited<ReturnType<typeof nestApi.purchasing.getEditContext>>;

export interface UpdatePurchaseUnifiedArgs extends CreatePurchaseUnifiedArgs {
  editReason: string;
  expectedRevision?: number;
}

export interface UpdatePurchaseUnifiedResult {
  invoiceId: string;
  invoiceNumber: string;
  revisionNumber: number;
  total: number;
  paid: number;
  remaining: number;
  reversedJournalEntryId: string | null;
  newJournalEntryId: string | null;
}

export async function executePurchase(args: CreatePurchaseUnifiedArgs): Promise<{
  invoiceId: string;
  invoiceNumber?: string;
  total?: number;
  paid?: number;
  remaining?: number;
}> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.purchasing.createPurchase(args);
      return res;
    } catch (err: any) {
      console.warn(
        "[Bridge] NestJS purchase failed, falling back to internal runner:",
        err.message,
      );
    }
  }

  const res = await createPurchaseFn({ data: args as any });
  return { invoiceId: res.invoiceId };
}

export async function getPurchaseEditContext(invoiceId: string): Promise<PurchaseEditContext> {
  return nestApi.purchasing.getEditContext(invoiceId);
}

export async function getPurchaseRevisions(invoiceId: string): Promise<InvoiceRevisionRecord[]> {
  const res = await nestApi.purchasing.getRevisions(invoiceId);
  return res.revisions ?? [];
}

export async function executeUpdatePurchase(
  invoiceId: string,
  args: UpdatePurchaseUnifiedArgs,
): Promise<UpdatePurchaseUnifiedResult> {
  const normalizedInlineCosts = args.inlineLandedCosts?.costItems?.length
    ? {
        splitMethod: args.inlineLandedCosts.splitMethod,
        costItems: args.inlineLandedCosts.costItems.map((c) => ({
          costTypeId: c.costTypeId ?? null,
          description: c.description,
          supplierId: c.supplierId ?? null,
          amount: Number(c.amount),
          taxRate: c.taxRate ?? 0,
          paymentMethod: c.paymentMethod ?? "cash",
          paymentMethodId: c.paymentMethodId ?? null,
          cashboxId: c.cashboxId ?? null,
          bankAccountId: c.bankAccountId ?? null,
          paymentReference: c.paymentReference ?? null,
          sourceExpenseId: c.sourceExpenseId ?? null,
          currencyCode: c.currencyCode ?? null,
          exchangeRate: c.exchangeRate ?? null,
          originalAmount: c.originalAmount ?? null,
          targetLineIndex: c.targetLineIndex ?? null,
        })),
      }
    : null;

  const res = await nestApi.purchasing.updatePurchase(invoiceId, {
    ...args,
    inlineLandedCosts: normalizedInlineCosts,
  });
  return {
    invoiceId: res.invoiceId,
    invoiceNumber: res.invoiceNumber,
    revisionNumber: res.revisionNumber,
    total: res.total,
    paid: res.paid,
    remaining: res.remaining,
    reversedJournalEntryId: res.reversedJournalEntryId,
    newJournalEntryId: res.newJournalEntryId,
  };
}

async function executePurchaseReturn(args: {
  invoiceId: string;
  warehouseId: string;
  supplierId: string;
  refundMethod: string;
  note?: string | null;
  returnDate?: string | null;
  items: Array<{
    invoiceItemId: string;
    productId: string;
    quantity: number;
    uomId?: string | null;
    unitPrice?: number | null;
  }>;
}): Promise<{ returnId: string; returnNumber?: string; total?: number }> {
  const isNestConfigured =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL);

  if (isNestConfigured) {
    try {
      const res = await nestApi.purchasing.createPurchaseReturn(args);
      return res;
    } catch (err: any) {
      console.warn(
        "[Bridge] NestJS purchase return failed, falling back to internal runner:",
        err.message,
      );
    }
  }

  const res = await createPurchaseReturnFn({ data: args as any });
  return { returnId: res.returnId };
}
