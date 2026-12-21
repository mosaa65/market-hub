import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** رمز ISO 4217: ثلاثة أحرف كبيرة. */
const isoCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, { message: "رمز العملة يجب أن يكون ثلاثة أحرف (ISO 4217)" })
  .transform((v) => v.toUpperCase());

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ يجب أن يكون بصيغة YYYY-MM-DD" });

export const updateCurrencySchema = z.object({
  code: isoCode,
  name_ar: z.string().trim().min(1).max(100).optional(),
  name_en: z.string().trim().min(1).max(100).optional(),
  symbol: z.string().trim().min(1).max(16).optional(),
  decimal_places: z.number().int().min(0).max(6).optional(),
  is_active: z.boolean().optional(),
});
export class UpdateCurrencyDto extends createZodDto(updateCurrencySchema) {}

export const createExchangeRateSchema = z.object({
  from_currency: isoCode,
  to_currency: isoCode,
  rate: z.number().positive({ message: "سعر الصرف يجب أن يكون أكبر من صفر" }),
  effective_date: dateOnly,
  source: z.string().trim().max(40).nullable().optional(),
});
export class CreateExchangeRateDto extends createZodDto(createExchangeRateSchema) {}

export const effectiveRateQuerySchema = z.object({
  from: isoCode,
  to: isoCode,
  date: dateOnly.optional(),
});
export class EffectiveRateQueryDto extends createZodDto(effectiveRateQuerySchema) {}
