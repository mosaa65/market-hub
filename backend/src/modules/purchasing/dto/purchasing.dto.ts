import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const purchaseLineSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  unitCost: z.number().min(0, { message: "سعر التكلفة لا يمكن أن يكون سالباً" }),
  taxRate: z.number().min(0).max(100).nullable().optional(),
  isService: z.boolean().optional(),
  batchNumber: z.string().nullable().optional(),
  expiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  uomId: z.string().uuid().nullable().optional(),
});

export const purchaseSplitSchema = z.object({
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  amount: z.number().positive({ message: "المبلغ المدفوع يجب أن يكون أكبر من صفر" }),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  reference: z.string().nullable().optional(),
});

export const createPurchaseSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  paid: z.number().min(0).nullable().optional(),
  discount: z.number().min(0).nullable().optional(),
  note: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentSplits: z.array(purchaseSplitSchema).nullable().optional(),
  items: z.array(purchaseLineSchema).min(1, { message: "يجب اختيار صنف واحد على الأقل للفاتورة" }),
});

export class CreatePurchaseDto extends createZodDto(createPurchaseSchema) {}

export const returnPurchaseLineSchema = z.object({
  invoiceItemId: z.string().uuid().nullable().optional(),
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  uomId: z.string().uuid().nullable().optional(),
  unitPrice: z.number().min(0).nullable().optional(),
});

export const createPurchaseReturnSchema = z.object({
  invoiceId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  refundMethod: z.string().min(1, { message: "طريقة استرداد القيمة مطلوبة" }),
  note: z.string().nullable().optional(),
  returnDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  items: z
    .array(returnPurchaseLineSchema)
    .min(1, { message: "يجب اختيار صنف واحد على الأقل للمرتجع" }),
});

export class CreatePurchaseReturnDto extends createZodDto(createPurchaseReturnSchema) {}
