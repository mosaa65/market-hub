/**
 * Purchasing Execution Bridge
 *
 * جسر موحد لفواتير ومرتجعات المشتريات.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import { nestApi } from "@/lib/api/nest-client";

export interface CreatePurchaseUnifiedArgs {
  warehouseId: string;
  supplierId: string;
  paymentMethod: string;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  paymentMethodId?: string | null;
  paymentSplits?: Array<{
    method: string;
    amount: number;
    paymentMethodId?: string | null;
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

export async function executePurchase(args: CreatePurchaseUnifiedArgs): Promise<{
  invoiceId: string;
  invoiceNumber?: string;
  total?: number;
  paid?: number;
  remaining?: number;
}> {
  return nestApi.purchasing.createPurchase(args);
}

export async function executePurchaseReturn(args: {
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
  return nestApi.purchasing.createPurchaseReturn(args);
}
