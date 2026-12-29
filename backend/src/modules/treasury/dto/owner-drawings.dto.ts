import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/**
 * أغراض المسحوبات الشخصية — تصنيف تحليلي فقط. لا يقابل أي منها حساب مصروف؛
 * كل السحوبات تُرحّل على حساب مسحوبات المالك/الشريك في حقوق الملكية.
 */
export const OWNER_DRAWING_PURPOSES = [
  "HOUSEHOLD",
  "HOUSING",
  "EDUCATION",
  "MEDICAL",
  "TRAVEL",
  "PERSONAL_PURCHASE",
  "PERSONAL_DEBT",
  "CHARITY",
  "FAMILY_SUPPORT",
  "OTHER",
] as const;

const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ يجب أن يكون بتنسيق YYYY-MM-DD" });

export const createOwnerDrawingSchema = z
  .object({
    drawingDate: dateKey.nullable().optional(),
    amount: z.number().positive({ message: "مبلغ السحب يجب أن يكون أكبر من الصفر" }),
    purpose: z.enum(OWNER_DRAWING_PURPOSES).default("OTHER"),
    ownerAccountId: z.string().uuid({ message: "اختر حساب المسحوبات" }),
    description: z.string().trim().min(1, { message: "اكتب بيان السحب" }).max(500),
    beneficiaryName: z.string().trim().max(200).nullable().optional(),
    referenceNo: z.string().trim().max(100).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    cashboxId: z.string().uuid().nullable().optional(),
    bankAccountId: z.string().uuid().nullable().optional(),
    paymentMethodId: z.string().max(100).nullable().optional(),
    paymentMethod: z.string().max(50).nullable().optional(),
    currencyCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/, { message: "رمز العملة يجب أن يكون 3 أحرف (ISO 4217)" })
      .transform((v) => v.toUpperCase())
      .nullable()
      .optional(),
    exchangeRate: z
      .number()
      .positive({ message: "سعر الصرف يجب أن يكون موجباً" })
      .nullable()
      .optional(),
    requestKey: z.string().max(100).nullable().optional(),
  })
  // بدون صندوق ولا بنك يُصرف من الصندوق الافتراضي (كفاتورة المشتريات والرصيد الافتتاحي).
  .refine((v) => !(v.cashboxId && v.bankAccountId), {
    message: "حدد مصدر السحب: صندوقًا واحدًا أو حسابًا بنكيًا واحدًا",
    path: ["cashboxId"],
  });

export class CreateOwnerDrawingDto extends createZodDto(createOwnerDrawingSchema) {}

export const reverseOwnerDrawingSchema = z.object({
  drawingId: z.string().uuid(),
  reason: z.string().trim().min(3, { message: "اكتب سبب الإلغاء" }).max(500),
  reversalDate: dateKey.nullable().optional(),
});

export class ReverseOwnerDrawingDto extends createZodDto(reverseOwnerDrawingSchema) {}

export type CreateOwnerDrawingInput = z.infer<typeof createOwnerDrawingSchema>;
export type ReverseOwnerDrawingInput = z.infer<typeof reverseOwnerDrawingSchema>;
