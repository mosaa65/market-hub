import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const directStockInSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  unitCost: z
    .number()
    .min(0, { message: "سعر التكلفة لا يمكن أن يكون سالباً" })
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
});

export class DirectStockInDto extends createZodDto(directStockInSchema) {}

export const transferItemSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  unitCost: z.number().min(0).nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  note: z.string().nullable().optional(),
});

export const stockTransferSchema = z.object({
  fromWarehouseId: z.string().uuid({ message: "مستودع المصدر مطلوب" }),
  toWarehouseId: z.string().uuid({ message: "مستودع الوجهة مطلوب" }),
  transferDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
  items: z.array(transferItemSchema).min(1, { message: "يجب اختيار صنف واحد على الأقل للتحويل" }),
});

export class StockTransferDto extends createZodDto(stockTransferSchema) {}

export const adjustmentItemSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  quantity: z.number({ message: "الكمية الموقعة مطلوبة" }),
  unitCost: z.number().min(0).optional().default(0),
  note: z.string().nullable().optional(),
});

export const stockAdjustmentSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  reason: z.string().min(1, { message: "سبب التسوية مطلوب" }),
  note: z.string().nullable().optional(),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  items: z.array(adjustmentItemSchema).min(1, { message: "يجب إدراج سطر تسوية واحد على الأقل" }),
});

export class StockAdjustmentDto extends createZodDto(stockAdjustmentSchema) {}

export const costingMethodSchema = z.object({
  method: z.literal("MOVING_AVERAGE", {
    errorMap: () => ({ message: "طريقة التكلفة المدعومة حالياً هي MOVING_AVERAGE فقط" }),
  }),
});

export class CostingMethodDto extends createZodDto(costingMethodSchema) {}

/** B2: تحويل مخزني بعدّ المنتجات — يستبدل RPC المحذوف convert_stock. */
export const convertStockSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  sourceItemId: z.string().uuid({ message: "معرف صنف المصدر مطلوب" }),
  sourceQty: z.number().positive({ message: "كمية المصدر يجب أن تكون أكبر من صفر" }),
  outputs: z
    .array(
      z.object({
        itemId: z.string().uuid({ message: "معرف المنتج مطلوب" }),
        qty: z.number().positive({ message: "كمية الناتج يجب أن تكون أكبر من صفر" }),
      }),
    )
    .min(1, { message: "ناتج واحد على الأقل مطلوب" }),
  lossQty: z.number().min(0).default(0),
  notes: z.string().nullable().optional(),
});

export class ConvertStockDto extends createZodDto(convertStockSchema) {}
