/**
 * Treasury Execution Bridge
 *
 * جسر موحد لسندات القبض والصرف في الخزينة.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import {
  nestApi,
  type VoucherDocumentType,
  type EditCustomerPaymentInput,
  type EditSupplierPaymentInput,
  type EditPostedTreasuryVoucherInput,
  type TreasuryTransferInput,
} from "@/lib/api/nest-client";

export async function executeCustomerPayment(data: {
  customerId: string;
  invoiceId?: string | null;
  amount: number;
  method: string;
  /** عملة السند وسعره المجمّد (اختياريان — الافتراضي العملة الأساسية). */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentDate?: string | null;
  note?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paymentReference?: string | null;
  chequeNumber?: string | null;
  chequeBank?: string | null;
  chequeDueDate?: string | null;
  chequeDrawer?: string | null;
}): Promise<{ paymentId: string; receiptNumber?: string; newBalance: number }> {
  const res = await nestApi.treasury.recordCustomerPayment(data);
  return { paymentId: res.paymentId, receiptNumber: res.receiptNumber, newBalance: res.newBalance };
}

async function executeSupplierPayment(data: {
  supplierId: string;
  amount: number;
  /** عملة السند وسعره المجمّد (اختياريان — الافتراضي العملة الأساسية). */
  currencyCode?: string | null;
  exchangeRate?: number | null;
  paymentMethod?: string | null;
  accountCode?: string | null;
  paymentDate?: string | null;
  notes?: string | null;
  dueDate?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
}): Promise<{
  paymentId: string;
  voucherNumber?: string;
  journalEntryId?: string;
  newBalance?: number;
}> {
  return nestApi.treasury.recordSupplierPayment(data);
}

/* ───── تعديل السندات المعتمدة (عكس القيد وإعادة الترحيل) ───── */

export async function fetchVoucherEditContext(
  documentType: VoucherDocumentType,
  documentId: string,
) {
  const res = await nestApi.treasury.getVoucherEditContext({ documentType, documentId });
  return res.context;
}

export async function fetchVoucherRevisions(documentType: VoucherDocumentType, documentId: string) {
  const res = await nestApi.treasury.listVoucherRevisions({ documentType, documentId });
  return res.revisions ?? [];
}

export async function executeEditCustomerPayment(data: EditCustomerPaymentInput) {
  return nestApi.treasury.editCustomerPayment(data);
}

export async function executeEditSupplierPayment(data: EditSupplierPaymentInput) {
  return nestApi.treasury.editSupplierPayment(data);
}

async function executeEditPostedTreasuryVoucher(data: EditPostedTreasuryVoucherInput) {
  return nestApi.treasury.editPostedTreasuryVoucher(data);
}

/** تحويل مالي بين الصناديق والحسابات البنكية والمحافظ (مستند TRF + قيد). */
export async function executeTreasuryTransfer(data: TreasuryTransferInput) {
  return nestApi.treasury.recordTreasuryTransfer(data);
}
