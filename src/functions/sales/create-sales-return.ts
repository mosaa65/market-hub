/** Transport — مرتجع مبيعات: فاتورة أصلية اختيارية، أصناف متعددة، تاريخ مرتجع.
 *
 * نسختان في نفس الملف:
 *  - `createSalesReturnFn`: المرتجع مبني على فاتورة أصلية (المسار التاريخي).
 *  - `createCatalogSalesReturnFn`: المرتجع مبني على أصناف الكتالوج مباشرة —
 *    وهو ما تحتاجه شاشة «إنشاء مرتجع» الموحدة التي تسمح بتعبئة أكثر من سطر
 *    دون التقيد بفاتورة، مع تحديد تاريخ المرتجع.
 */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import { createSalesReturn } from "@/server/domains/sales/application/sales.usecases";

const lineSchema = z.object({
  invoiceItemId: z.string().uuid(),
  productId: z.string().uuid(),
  quantity: z.number().positive(),
  uomId: z.string().uuid().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
});

const refundMethodSchema = z.enum([
  "cash",
  "card",
  "bank_transfer",
  "mobile_money",
  "split",
  "credit",
]);

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid return date")
  .nullable()
  .optional();

const invoiceReturnInputSchema = z.object({
  invoiceId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  customerId: z.string().uuid().nullable().optional(),
  refundMethod: refundMethodSchema,
  note: z.string().nullable().optional(),
  returnDate: dateSchema,
  items: z.array(lineSchema).min(1),
});

const catalogInputSchema = z.object({
  invoiceId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid(),
  customerId: z.string().uuid().nullable().optional(),
  refundMethod: refundMethodSchema,
  note: z.string().nullable().optional(),
  returnDate: dateSchema,
  items: z
    .array(
      z.object({
        invoiceItemId: z.string().uuid().nullable().optional(),
        productId: z.string().uuid(),
        quantity: z.number().positive(),
        uomId: z.string().uuid().nullable().optional(),
        unitPrice: z.number().nonnegative().nullable().optional(),
      }),
    )
    .min(1),
});

export const createSalesReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(invoiceReturnInputSchema.parse)
  .handler(async ({ data, context }) => {
    const { returnId } = await createSalesReturn(sessionFromContext(context), data);
    return { ok: true as const, returnId };
  });

/** مرتجع مبيعات من الكتالوج — فاتورة أصلية اختيارية، أصناف متعددة، وتاريخ محدد. */
export const createCatalogSalesReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(catalogInputSchema.parse)
  .handler(async ({ data, context }) => {
    const { returnId } = await createSalesReturn(sessionFromContext(context), {
      ...data,
      invoiceId: data.invoiceId ?? null,
    });
    return { ok: true as const, returnId };
  });
