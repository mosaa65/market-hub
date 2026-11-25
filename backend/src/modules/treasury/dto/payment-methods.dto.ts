import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const createPaymentMethodSchema = z.object({
  nameAr: z.string().min(1),
  nameEn: z.string().nullable().optional(),
  iconKey: z.string().nullable().optional(),
  legacyId: z.enum(["cash", "bank_transfer", "mobile_money"]),
  contexts: z.array(z.string()).nullable().optional(),
  requiresReference: z.boolean().nullable().optional(),
});

export class CreatePaymentMethodDto extends createZodDto(createPaymentMethodSchema) { }

export const updatePaymentMethodIdentitySchema = z.object({
  id: z.string().min(1),
  nameAr: z.string().nullable().optional(),
  nameEn: z.string().nullable().optional(),
  iconKey: z.string().nullable().optional(),
});

export class UpdatePaymentMethodIdentityDto extends createZodDto(
  updatePaymentMethodIdentitySchema,
) { }

export const removePaymentMethodSchema = z.object({
  id: z.string().min(1),
});

export class RemovePaymentMethodDto extends createZodDto(removePaymentMethodSchema) { }

export const setPaymentMethodDefaultAccountSchema = z.object({
  methodId: z.string().min(1),
  accountId: z.string().uuid().nullable(),
});

export class SetPaymentMethodDefaultAccountDto extends createZodDto(
  setPaymentMethodDefaultAccountSchema,
) { }
