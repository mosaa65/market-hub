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

export const createCurrencySchema = z.object({
  code: isoCode,
  name_ar: z.string().trim().min(1).max(100),
  name_en: z.string().trim().min(1).max(100),
  symbol: z.string().trim().min(1).max(16),
  decimal_places: z.number().int().min(0).max(6).default(2),
});
export class CreateCurrencyDto extends createZodDto(createCurrencySchema) {}

export const setBaseCurrencySchema = z.object({ code: isoCode });
export class SetBaseCurrencyDto extends createZodDto(setBaseCurrencySchema) {}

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

export const fxRevaluationItemSchema = z.object({
  account_code: z.string().min(1),
  partner_type: z.string().nullable().optional(),
  partner_id: z.string().uuid().nullable().optional(),
  currency_code: isoCode,
  foreign_balance: z.number().optional(),
  old_rate: z.number().positive().optional(),
  new_rate: z.number().positive().optional(),
});

export const postRevaluationSchema = z.object({
  revaluationDate: dateOnly.nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  items: z.array(fxRevaluationItemSchema).min(1, { message: "يجب توفير بند واحد على الأقل" }),
});
export class PostRevaluationDto extends createZodDto(postRevaluationSchema) {}

export const reverseRevaluationSchema = z.object({
  revaluationId: z.string().uuid({ message: "معرّف إعادة التقييم غير صالح" }),
  reason: z.string().trim().min(3, { message: "سبب العكس مطلوب (3 أحرف على الأقل)" }).max(500),
  reversalDate: dateOnly.nullable().optional(),
});
export class ReverseRevaluationDto extends createZodDto(reverseRevaluationSchema) {}
