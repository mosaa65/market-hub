/**
 * Sales Execution Bridge
 *
 * جسر موحد لتنفيذ فواتير المبيعات والمرتجعات ونقاط الولاء.
 * بعد اكتمال مرحلة Decommissioning، أصبح خادم NestJS Fastify المستقل هو
 * مسار التنفيذ الوحيد والرسمي — لم يعد هناك أي احتياطي داخلي (Fallback).
 */
import { nestApi } from "@/lib/api/nest-client";

export interface CreateSaleUnifiedArgs {
  warehouseId: string;
  customerId?: string | null;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  saleDate?: string | null;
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
