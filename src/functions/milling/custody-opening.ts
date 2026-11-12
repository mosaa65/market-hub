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
  itemId: z.string().uuid(),
  stage: z.enum(["RAW_PENDING", "IN_PROCESS", "OUTPUT_READY"]),
  bags: z.number().min(0),
  kg: z.number().min(0),
  legacyReference: z.string().max(100).nullable().optional(),
  notes: z.string().nullable().optional(),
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
