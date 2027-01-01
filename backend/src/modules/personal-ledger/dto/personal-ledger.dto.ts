import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currencyCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/)
  .transform((value) => value.toUpperCase());

export const personalOpeningBalanceSchema = z.object({
  amount: z.number().positive(),
  currencyCode,
  side: z.enum(["RECEIVABLE", "PAYABLE"]),
  date: dateKey,
});

export const createPersonalPartySchema = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  requestKey: z.string().uuid(),
  openingBalance: personalOpeningBalanceSchema.nullable().optional(),
});

export class CreatePersonalPartyDto extends createZodDto(createPersonalPartySchema) {}

export const updatePersonalPartySchema = z.object({
  partyId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  isActive: z.boolean(),
  /**
   * الرصيد الافتتاحي عند التعديل:
   * - غير مُمرَّر (undefined): يُترك كما هو دون مساس.
   * - null: يُعكس الرصيد الافتتاحي القائم إن وُجد.
   * - كائن: يُحدَّث بعكس السابق (إن اختلف) وإنشاء سند افتتاحي متوازن جديد.
   */
  openingBalance: personalOpeningBalanceSchema.nullable().optional(),
  openingRequestKey: z.string().uuid().nullable().optional(),
});

export class UpdatePersonalPartyDto extends createZodDto(updatePersonalPartySchema) {}

export const listPersonalVouchersSchema = z.object({
  fromDate: dateKey.nullable().optional(),
  toDate: dateKey.nullable().optional(),
  partyId: z.string().uuid().nullable().optional(),
  voucherType: z.enum(["RECEIPT", "PAYMENT", "OPENING"]).nullable().optional(),
  limit: z.number().int().min(1).max(5000).optional(),
});

export class ListPersonalVouchersDto extends createZodDto(listPersonalVouchersSchema) {}

/**
 * سند قبض/صرف شخصي. نوع العملية يحدده السند نفسه؛ لا يُطلب تصنيف
 * «طبيعة الحركة». طريقة الدفع معرّف من كتالوج طرق الدفع الموحّد
 * (public.payment_methods) ولا تختار صندوقًا أو حسابًا للمنشأة.
 */
export const createPersonalVoucherSchema = z.object({
  partyId: z.string().uuid(),
  voucherType: z.enum(["RECEIPT", "PAYMENT"]),
  voucherDate: dateKey,
  amount: z.number().positive(),
  currencyCode,
  paymentMethodId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .transform((value) => value.toLowerCase()),
  referenceNo: z.string().trim().max(100).nullable().optional(),
  description: z.string().trim().max(500).default(""),
  notes: z.string().trim().max(2000).nullable().optional(),
  requestKey: z.string().uuid(),
});

export class CreatePersonalVoucherDto extends createZodDto(createPersonalVoucherSchema) {}

export const reversePersonalVoucherSchema = z.object({
  voucherId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

export class ReversePersonalVoucherDto extends createZodDto(reversePersonalVoucherSchema) {}

export type CreatePersonalPartyInput = z.infer<typeof createPersonalPartySchema>;
export type UpdatePersonalPartyInput = z.infer<typeof updatePersonalPartySchema>;
export type ListPersonalVouchersInput = z.infer<typeof listPersonalVouchersSchema>;
export type CreatePersonalVoucherInput = z.infer<typeof createPersonalVoucherSchema>;
export type ReversePersonalVoucherInput = z.infer<typeof reversePersonalVoucherSchema>;

export type PersonalOpeningBalanceInput = z.infer<typeof personalOpeningBalanceSchema>;
