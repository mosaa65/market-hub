import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const materialLineSchema = z.object({
  product_id: z.string().uuid({ message: "معرف المادة الخام مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  batch_id: z.string().uuid().nullable().optional(),
  /**
   * نواتج (بمعرف الصنف) تتحمل تكلفة هذه المادة وحدها: حبوب صنف ← مطحونه،
   * أكياس قطمة 25 ← ناتج القطمة. فارغ/غير مرسل = مادة مشتركة تتوزع بالوزن على كل النواتج.
   */
  allocation_target_product_ids: z.array(z.string().uuid()).max(50).nullable().optional(),
});

/** أكياس/عبوات المنشأة المستردة من الحبوب المطحونة: تدخل المخزون بقيمة ثابتة تُخصم من تكلفة الحبوب. */
export const recoveryLineSchema = z.object({
  product_id: z.string().uuid({ message: "صنف العبوة المستردة مطلوب" }),
  quantity: z.number().positive({ message: "كمية العبوات المستردة يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  unit_value: z.number().positive({ message: "قيمة الكيس المسترد يجب أن تكون موجبة" }),
  /**
   * المادة الخام (الحبوب) التي خرجت منها هذه الشوالات. تُخصم قيمتها من تكلفة تلك الحبوب وحدها.
   * غير مرسل = تُخصم من كل الحبوب المطحونة بنسبة أوزانها (عدد الأكياس يتبع الكيلوجرامات لا السعر).
   */
  source_product_id: z.string().uuid().nullable().optional(),
});

export const outputLineSchema = z.object({
  product_id: z.string().uuid({ message: "معرف المنتج النهائي مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  allocation_value_per_base: z.number().min(0).nullable().optional(),
  batch_number: z.string().nullable().optional(),
  expiry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export const expenseLineSchema = z.object({
  expense_line_id: z.string().uuid({ message: "معرف بند المصروف مطلوب" }),
  amount: z.number().positive({ message: "مبلغ المصروف يجب أن يكون موجباً" }),
  basis: z.string().min(1, { message: "أساس التوزيع مطلوب" }),
  note: z.string().nullable().optional(),
});

export const directCostSchema = z.object({
  category_id: z.string().uuid({ message: "معرف تصنيف التكلفة مطلوب" }),
  amount: z.number().positive({ message: "مبلغ التكلفة يجب أن يكون موجباً" }),
  description: z.string().nullable().optional(),
  basis: z.string().nullable().optional(),
  payment_method: z.string().nullable().optional(),
  payment_method_id: z.string().nullable().optional(),
  cashbox_id: z.string().uuid().nullable().optional(),
  bank_account_id: z.string().uuid().nullable().optional(),
  account_id: z.string().uuid().nullable().optional(),
  note: z.string().nullable().optional(),
});

export const lossLineSchema = z.object({
  loss_type: z.enum(["NORMAL", "ABNORMAL"]),
  quantity: z.number().positive({ message: "كمية الفاقد يجب أن تكون موجبة" }),
  uom_id: z.string().uuid().nullable().optional(),
  reason: z.string().min(1, { message: "سبب الفاقد مطلوب" }),
  product_id: z.string().uuid().nullable().optional(),
  mass_kg: z.number().positive().nullable().optional(),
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
  expenses: z.array(expenseLineSchema).optional().default([]),
  directCosts: z.array(directCostSchema).optional().default([]),
  losses: z.array(lossLineSchema).optional().default([]),
  recoveries: z.array(recoveryLineSchema).optional().default([]),
});

export class CreateProductionOrderDto extends createZodDto(createProductionOrderSchema) {}

export const updateProductionOrderSchema = createProductionOrderSchema.extend({
  editReason: z
    .string()
    .trim()
    .min(3, { message: "يجب كتابة سبب واضح للتعديل (٣ أحرف على الأقل)" })
    .max(500, { message: "سبب التعديل طويل جداً" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export class UpdateProductionOrderDto extends createZodDto(updateProductionOrderSchema) {}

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
