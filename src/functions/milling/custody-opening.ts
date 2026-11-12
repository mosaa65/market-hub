/** Transport لأرصدة أول المدة التشغيلية لأمانات عملاء المطحنة. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  createCustodyOpeningBalance,
  postCustodyOpeningBalance,
  reverseCustodyOpeningBalance,
} from "@/server/domains/milling/application/custody-opening.usecases";

const lineSchema = z.object({
  customerId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid().optional().nullable(),
  stage: z.enum(["RAW_PENDING", "IN_PROCESS", "OUTPUT_READY", "COMPOSITE"]).optional(),
  bags: z.number().min(0).optional(),
  kg: z.number().min(0).optional(),
  legacyReference: z.string().max(100).nullable().optional(),
  notes: z.string().nullable().optional(),

  // الحقول المركبة
  grainItemId: z.string().uuid().optional().nullable(),
  outputItemId: z.string().uuid().optional().nullable(),
  bagCapacityKg: z.number().min(0).optional(),
  receivedBags: z.number().min(0).optional(),
  receivedKg: z.number().min(0).optional(),
  milledBags: z.number().min(0).optional(),
  milledKg: z.number().min(0).optional(),
  deliveredBags: z.number().min(0).optional(),
  deliveredKg: z.number().min(0).optional(),
  remainingRawBags: z.number().min(0).optional(),
  remainingRawKg: z.number().min(0).optional(),
  remainingOutputBags: z.number().min(0).optional(),
  remainingOutputKg: z.number().min(0).optional(),
  millingFeePerBag: z.number().min(0).optional(),
  totalMillingFee: z.number().min(0).optional(),
  paidAmount: z.number().min(0).optional(),
  remainingAmount: z.number().optional(),
});

export const createCustodyOpeningBalanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      notes: z.string().nullable().optional(),
      lines: z.array(lineSchema).min(1),
    }).parse,
  )
  .handler(({ data, context }) =>
    createCustodyOpeningBalance(sessionFromContext(context), {
      effectiveDate: data.effectiveDate,
      notes: data.notes ?? null,
      lines: data.lines,
    }),
  );

export const postCustodyOpeningBalanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ documentId: z.string().uuid() }).parse)
  .handler(({ data, context }) =>
    postCustodyOpeningBalance(sessionFromContext(context), data.documentId),
  );

export const reverseCustodyOpeningBalanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ documentId: z.string().uuid(), reason: z.string().min(1) }).parse)
  .handler(({ data, context }) =>
    reverseCustodyOpeningBalance(sessionFromContext(context), {
      documentId: data.documentId,
      reason: data.reason,
    }),
  );
