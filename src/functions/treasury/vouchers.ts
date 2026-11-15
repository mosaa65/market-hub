/** Transport — المرحلة الثالثة: سندات القبض والصرف العامة */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  saveTreasuryVoucherDraft,
  postTreasuryVoucher,
  reverseTreasuryVoucher,
} from "@/server/domains/treasury/application/treasury-vouchers.usecases";

const voucherInputSchema = z.object({
  id: z.string().uuid().optional(),
  voucherNumber: z.string().optional(),
  voucherType: z.enum(["RECEIPT", "PAYMENT"]),
  voucherDate: z.string().optional(),
  vesselType: z.enum(["cashbox", "bank", "wallet"]).optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethod: z.string().optional(),
  paymentReference: z.string().nullable().optional(),
  counterAccountId: z.string().uuid(),
  counterAccountCode: z.string().nullable().optional(),
  partyName: z.string().min(1),
  amount: z.number().positive(),
  description: z.string().min(1),
  attachmentUrl: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const saveTreasuryVoucherFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(voucherInputSchema.parse)
  .handler(async ({ data, context }) => {
    const res = await saveTreasuryVoucherDraft(sessionFromContext(context), data);
    return { ok: true as const, ...res };
  });

export const postTreasuryVoucherFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ voucherId: z.string().uuid() }).parse)
  .handler(async ({ data, context }) => {
    const res = await postTreasuryVoucher(sessionFromContext(context), data);
    return { ok: true as const, ...res };
  });

export const reverseTreasuryVoucherFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ voucherId: z.string().uuid(), reason: z.string().min(1) }).parse)
  .handler(async ({ data, context }) => {
    const res = await reverseTreasuryVoucher(sessionFromContext(context), data);
    return { ok: true as const, ...res };
  });
