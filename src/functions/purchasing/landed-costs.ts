/**
 * Server Functions لنطاق تكاليف المشتريات الإضافية (Landed Costs).
 */

import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  createLandedCostVoucher,
  getLandedCostVoucherCandidates,
  postLandedCostVoucher,
  previewLandedCostAllocation,
  type CreateLandedCostInput,
} from "@/server/domains/purchasing";

/** جلب المرشحات لإنشاء مستند تكاليف (فواتير شراء + أنواع تكاليف) */
export const getLandedCostCandidatesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      warehouseId?: string | null;
      supplierId?: string | null;
      includeInvoiceId?: string | null;
    }) => d,
  )
  .handler(async ({ data, context }) => {
    const session = sessionFromContext(context);
    return getLandedCostVoucherCandidates(
      session,
      data.warehouseId,
      data.supplierId,
      data.includeInvoiceId,
    );
  });

/** معاينة التوزيع التفاعلي وحساب نصيب المخزون وCOGS */
const previewSchema = z.object({
  targetInvoiceIds: z.array(z.string().uuid()).min(1),
  splitMethod: z.enum(["BY_VALUE", "BY_QUANTITY", "BY_WEIGHT", "MANUAL"]),
  costItems: z.array(
    z.object({
      amount: z.number().positive(),
    }),
  ),
});

export const previewLandedCostAllocationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(previewSchema.parse)
  .handler(async ({ data, context }) => {
    const session = sessionFromContext(context);
    const result = await previewLandedCostAllocation(session, data);
    return { ok: true as const, result };
  });

/** إنشاء مستند تكاليف المشتريات */
const createLandedCostSchema = z.object({
  voucherDate: z.string().optional(),
  warehouseId: z.string().uuid(),
  splitMethod: z.enum(["BY_VALUE", "BY_QUANTITY", "BY_WEIGHT", "MANUAL"]),
  targetInvoiceIds: z.array(z.string().uuid()).min(1),
  note: z.string().nullable().optional(),
  postImmediately: z.boolean().optional(),
  costItems: z
    .array(
      z.object({
        costTypeId: z.string().uuid().nullable().optional(),
        description: z.string().min(1),
        supplierId: z.string().uuid(),
        amount: z.number().positive(),
        taxRate: z.number().min(0).max(100).optional(),
        paymentMethod: z.string().optional(),
        cashboxId: z.string().uuid().nullable().optional(),
        bankAccountId: z.string().uuid().nullable().optional(),
        paymentReference: z.string().nullable().optional(),
        sourceExpenseId: z.string().uuid().nullable().optional(),
      }),
    )
    .min(1),
}) as z.ZodType<CreateLandedCostInput>;

export const createLandedCostVoucherFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(createLandedCostSchema.parse)
  .handler(async ({ data, context }) => {
    const session = sessionFromContext(context);
    const res = await createLandedCostVoucher(session, data);
    return { ok: true as const, ...res };
  });

/** ترحيل مستند تكاليف مشتريات موجود */
export const postLandedCostVoucherFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { voucherId: string }) => d)
  .handler(async ({ data, context }) => {
    const session = sessionFromContext(context);
    const res = await postLandedCostVoucher(session, data.voucherId);
    return { ok: true as const, ...res };
  });
