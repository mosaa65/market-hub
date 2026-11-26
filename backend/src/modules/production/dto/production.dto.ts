import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const materialLineSchema = z.object({
  product_id: z.string().uuid({ message: "معرف المادة الخام مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  batch_id: z.string().uuid().nullable().optional(),
});

export const outputLineSchema = z.object({
  product_id: z.string().uuid({ message: "معرف المنتج النهائي مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  batch_number: z.string().nullable().optional(),
  expiry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export const createProductionOrderSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  costCenterId: z.string().uuid().nullable().optional(),
  productionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
  materials: z.array(materialLineSchema).min(1, { message: "يجب اختيار مادة خام واحدة على الأقل" }),
  outputs: z.array(outputLineSchema).min(1, { message: "يجب تحديد مخرج إنتاجي واحد على الأقل" }),
});

export class CreateProductionOrderDto extends createZodDto(createProductionOrderSchema) {}

export const reverseProductionOrderSchema = z.object({
  orderId: z.string().uuid({ message: "معرف أمر الإنتاج مطلوب" }),
  reason: z.string().min(1, { message: "سبب عكس أمر الإنتاج مطلوب" }),
});

export class ReverseProductionOrderDto extends createZodDto(reverseProductionOrderSchema) {}

/** B2: التصنيع الذكي — يستبدل RPC المحذوف smart_manufacture. */
export const smartManufactureSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grainItemId: z.string().uuid({ message: "معرف صنف القمح مطلوب" }),
  grainQty: z.number().positive({ message: "كمية القمح يجب أن تكون أكبر من صفر" }),
  /** وحدة كمية القمح — تُغفل فتُستخدم وحدة الأساس. */
  grainUomId: z.string().uuid().nullable().optional(),
  outputs: z
    .array(
      z.object({
        item_id: z.string().uuid({ message: "معرف الناتج مطلوب" }),
        qty: z.number().positive({ message: "كمية الناتج يجب أن تكون أكبر من صفر" }),
        uom_id: z.string().uuid().nullable().optional(),
      }),
    )
    .min(1, { message: "ناتج واحد على الأقل مطلوب" }),
  notes: z.string().nullable().optional(),
});

export class SmartManufactureDto extends createZodDto(smartManufactureSchema) {}
