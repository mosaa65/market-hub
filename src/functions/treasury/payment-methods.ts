/** Transport — المرحلة 13.2 (جزء 2-ب): إعدادات طرق الدفع.
 *  استبدال: create_tenant_payment_method، update_payment_method_identity،
 *  remove_tenant_payment_method، payment_method_account_linkage،
 *  set_payment_method_default_account. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  createPaymentMethodAction,
  readPaymentMethodAccountLinkage,
  removePaymentMethodAction,
  setPaymentMethodDefaultAccountAction,
  updatePaymentMethodIdentityAction,
} from "@/server/domains/treasury/application/payment-methods.usecases";

export const paymentMethodLinkageFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => readPaymentMethodAccountLinkage(sessionFromContext(context)));

export const createPaymentMethodFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      nameAr: z.string().min(1),
      nameEn: z.string().nullable().optional(),
      iconKey: z.string().nullable().optional(),
      legacyId: z.enum(["cash", "bank_transfer", "mobile_money"]),
      contexts: z.array(z.string()).nullable().optional(),
      requiresReference: z.boolean().nullable().optional(),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    createPaymentMethodAction(sessionFromContext(context), data),
  );

export const updatePaymentMethodIdentityFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      id: z.string().min(1),
      nameAr: z.string().nullable().optional(),
      nameEn: z.string().nullable().optional(),
      iconKey: z.string().nullable().optional(),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    updatePaymentMethodIdentityAction(sessionFromContext(context), data),
  );

export const removePaymentMethodFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.string().min(1) }).parse)
  .handler(async ({ data, context }) =>
    removePaymentMethodAction(sessionFromContext(context), data.id),
  );

export const setPaymentMethodDefaultAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({ methodId: z.string().min(1), accountId: z.string().uuid().nullable() }).parse,
  )
  .handler(async ({ data, context }) =>
    setPaymentMethodDefaultAccountAction(
      sessionFromContext(context),
      data.methodId,
      data.accountId,
    ),
  );
