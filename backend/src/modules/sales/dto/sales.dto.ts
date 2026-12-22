import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const saleLineSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  quantity: z.number().positive({ message: "كمية الصنف يجب أن تكون موجبة" }),
  unitPrice: z.number().positive({ message: "لا يمكن البيع بسعر صفر — أدخل سعر بيع أكبر من صفر" }),
  taxRate: z.number().min(0).max(100).nullable().optional(),
  isService: z.boolean().optional(),
  name: z.string().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  batchNumber: z.string().nullable().optional(),
  uomId: z.string().uuid().nullable().optional(),
});

export const paymentSplitSchema = z.object({
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  amount: z.number().positive({ message: "المبلغ المدفوع يجب أن يكون أكبر من صفر" }),
  paymentMethodId: z.string().nullable().optional(),
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  originalAmount: z.number().positive().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  reference: z.string().nullable().optional(),
});

export const createSaleSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  customerId: z.string().uuid().nullable().optional(),
  /** اسم عابر مكتوب على فاتورة العميل النقدي (بدون حساب ولا رصيد). */
  walkInName: z
    .string()
    .trim()
    .max(80, { message: "الاسم العابر طويل جداً" })
    .nullable()
    .optional(),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  /** عملة الفاتورة (ISO 4217) — اختيارية (افتراضي: عملة العميل ثم العملة الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد للفاتورة مقابل العملة الأساسية — اختياري. */
  exchangeRate: z.number().positive().nullable().optional(),
  paymentCurrencyCode: z.string().trim().length(3).nullable().optional(),
  paymentExchangeRate: z.number().positive().nullable().optional(),
  paymentOriginalAmount: z.number().positive().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paid: z.number().min(0).nullable().optional(),
  discount: z.number().min(0).nullable().optional(),
  note: z.string().nullable().optional(),
  saleDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  paymentSplits: z.array(paymentSplitSchema).nullable().optional(),
  items: z.array(saleLineSchema).min(1, { message: "يجب اختيار صنف واحد على الأقل للفاتورة" }),
});

export class CreateSaleDto extends createZodDto(createSaleSchema) {}

export const updateSaleSchema = createSaleSchema.extend({
  editReason: z
    .string()
    .trim()
    .min(3, { message: "يجب كتابة سبب التعديل (3 أحرف على الأقل)" })
    .max(500, { message: "سبب التعديل طويل جداً" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export class UpdateSaleDto extends createZodDto(updateSaleSchema) {}

export const returnLineSchema = z.object({
  invoiceItemId: z.string().uuid().nullable().optional(),
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  quantity: z.number().positive({ message: "كمية المرتجع يجب أن تكون موجبة" }),
  uomId: z.string().uuid().nullable().optional(),
  /** متروك للتوافق فقط — الخادم يسعّر من سطر الفاتورة الأصلي ويتجاهله. */
  unitPrice: z.number().min(0).nullable().optional(),
  /** متروك للتوافق فقط — الضريبة تُحتسب نسبياً من ضريبة السطر الأصلي. */
  taxAmount: z.number().min(0).optional(),
});

export const createSalesReturnSchema = z.object({
  invoiceId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  customerId: z.string().uuid().nullable().optional(),
  refundMethod: z.enum(["cash", "card", "bank_transfer", "mobile_money", "split", "credit"]),
  /** توجيه الجزء النقدي (يُحفظ داخل نفس معاملة الترحيل). */
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().max(200).nullable().optional(),
  note: z.string().nullable().optional(),
  returnDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  items: z.array(returnLineSchema).min(1, { message: "يجب اختيار صنف واحد على الأقل للمرتجع" }),
});

export class CreateSalesReturnDto extends createZodDto(createSalesReturnSchema) {}

export const adjustLoyaltySchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  points: z.number({ message: "عدد النقاط مطلوب" }),
  kind: z.enum(["earn", "redeem", "adjust"]),
  note: z.string().nullable().optional(),
});

export class AdjustLoyaltyDto extends createZodDto(adjustLoyaltySchema) {}
