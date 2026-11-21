/**
 * Transport — استرداد رصيد دائن لعميل (سحب العميل لماله المدفوع مقدماً).
 *
 * كان العميل يستطيع تكوين رصيد دائن ولا توجد أي وسيلة لإخراجه: «تحصيل» يزيده
 * بدل أن ينقصه، و«دفعة مقدمة» كذلك. هذا المسار هو العكس المحاسبي للسداد:
 * مدين ذمة العميل 2121 / دائن الصندوق أو البنك.
 */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import { refundCustomerCredit } from "@/server/domains/treasury/application/treasury.usecases";

const inputSchema = z.object({
  customerId: z.string().uuid(),
  amount: z.number().positive(),
  paymentMethod: z.string().min(1).nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  accountCode: z.string().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
});

export const refundCustomerCreditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(inputSchema.parse)
  .handler(async ({ data, context }) => {
    const result = await refundCustomerCredit(sessionFromContext(context), data);
    return { ok: true as const, ...result };
  });
