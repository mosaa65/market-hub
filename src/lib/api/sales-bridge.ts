/**
 * Sales Execution Bridge
 *
 * جسر موحد لتنفيذ وتعديل فواتير المبيعات والمرتجعات ونقاط الولاء.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import { nestApi } from "@/lib/api/nest-client";

export interface CreateSaleUnifiedArgs {
  warehouseId: string;
  customerId?: string | null;
  /** اسم عابر على فاتورة العميل النقدي — بلا حساب ولا رصيد. */
  walkInName?: string | null;
  paymentMethod: string;
  /** عملة الفاتورة (ISO 4217) وسعر الصرف المجمّد مقابل العملة الأساسية. */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentCurrencyCode?: string | null;
  paymentExchangeRate?: number | null;
  paymentOriginalAmount?: number | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  saleDate?: string | null;
  paymentSplits?: Array<{
    method: string;
    amount: number;
    currencyCode?: string | null;
    exchangeRate?: number | null;
    originalAmount?: number | null;
    paymentMethodId?: string | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    reference?: string | null;
  }> | null;
  items: Array<{
    productId?: string | null;
    quantity: number;
    unitPrice: number;
    taxRate?: number | null;
    isService?: boolean;
    name?: string | null;
    batchId?: string | null;
    batchNumber?: string | null;
    uomId?: string | null;
  }>;
}

export interface CreateSaleUnifiedResult {
  invoiceId: string;
  invoiceNumber?: string;
  paid?: number;
  remaining?: number;
  total?: number;
}

export interface InvoiceRevisionRecord {
  id: string;
  document_type: string;
  document_id: string;
  document_number: string;
  revision_number: number;
  edit_reason: string;
  edited_by: string | null;
  edited_by_name: string | null;
  edited_at: string;
  before_snapshot: Record<string, any>;
  after_snapshot: Record<string, any>;
  reversed_journal_entry_id: string | null;
  new_journal_entry_id: string | null;
}

export type SaleEditContext = Awaited<ReturnType<typeof nestApi.sales.getEditContext>>;

export interface UpdateSaleUnifiedArgs extends CreateSaleUnifiedArgs {
  editReason: string;
  expectedRevision?: number;
}

export interface UpdateSaleUnifiedResult {
  invoiceId: string;
  invoiceNumber: string;
  revisionNumber: number;
  total: number;
  paid: number;
  remaining: number;
  reversedJournalEntryId: string | null;
  newJournalEntryId: string | null;
}

export async function executeSale(args: CreateSaleUnifiedArgs): Promise<CreateSaleUnifiedResult> {
  const res = await nestApi.sales.createSale(args);
  return {
    invoiceId: res.invoiceId,
    invoiceNumber: res.invoiceNumber,
    paid: res.paid,
    remaining: res.remaining,
    total: res.total,
  };
}

export async function getSaleEditContext(invoiceId: string): Promise<SaleEditContext> {
  return nestApi.sales.getEditContext(invoiceId);
}

export async function getSaleRevisions(invoiceId: string): Promise<InvoiceRevisionRecord[]> {
  const res = await nestApi.sales.getRevisions(invoiceId);
  return res.revisions ?? [];
}

export async function executeUpdateSale(
  invoiceId: string,
  args: UpdateSaleUnifiedArgs,
): Promise<UpdateSaleUnifiedResult> {
  const res = await nestApi.sales.updateSale(invoiceId, args);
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
