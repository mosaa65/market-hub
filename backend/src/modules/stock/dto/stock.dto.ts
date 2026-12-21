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

/** أقصى كمية يقبلها عمود numeric(14,3) في حركات المخزون وبنود التسوية. */
export const STOCK_QTY_MAX = 99_999_999_999.999;

/** الكميات المخزنية تُحفظ بثلاث منازل عشرية؛ ما زاد يُرفض قبل الوصول للمحرك. */
export function hasAtMostThreeDecimals(value: number): boolean {
  const scaled = value * 1000;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

const stockQuantity = (label: string) =>
  z
    .number({
      required_error: `${label} مطلوبة`,
      invalid_type_error: `${label} يجب أن تكون رقماً`,
    })
    .finite({ message: `${label} يجب أن تكون رقماً صحيحاً محدوداً` })
    .min(-STOCK_QTY_MAX, { message: `${label} خارج الحد المسموح` })
    .max(STOCK_QTY_MAX, { message: `${label} خارج الحد المسموح` })
    .refine(hasAtMostThreeDecimals, {
      message: `${label} تقبل ثلاث منازل عشرية كحد أقصى (مثال: 1.250)`,
    });

/**
 * سطر تسوية جردية: يرسل العميل الكمية المعدودة ورصيد النظام الذي رآه وقت الجرد،
 * ولا يرسل الفرق ولا التكلفة. الخادم يحسب الفرق تحت قفل صف المخزون، ويقيّم السطر
 * من طبقة التكلفة. التكلفة اليدوية مسموحة للمالك/المحاسب فقط ولزيادة صنف لا تكلفة له.
 */
export const adjustmentItemSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  countedQty: stockQuantity("الكمية المعدودة").refine((v) => v >= 0, {
    message: "الكمية المعدودة لا يمكن أن تكون سالبة",
  }),
  expectedQty: stockQuantity("رصيد النظام وقت الجرد"),
  manualUnitCost: z
    .number({ invalid_type_error: "التكلفة اليدوية يجب أن تكون رقماً" })
    .finite()
    .positive({ message: "التكلفة اليدوية يجب أن تكون أكبر من صفر" })
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
});

export const stockAdjustmentSchema = z
  .object({
    warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
    reason: z.string().trim().min(1, { message: "سبب التسوية مطلوب" }),
    note: z.string().nullable().optional(),
    effectiveDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "صيغة تاريخ التسوية غير صحيحة" })
      .nullable()
      .optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(8, { message: "مفتاح منع التكرار قصير جداً" })
      .max(120, { message: "مفتاح منع التكرار طويل جداً" })
      .nullable()
      .optional(),
    items: z
      .array(adjustmentItemSchema)
      .min(1, { message: "يجب إدراج سطر تسوية واحد على الأقل" })
      .max(1000, { message: "الحد الأقصى 1000 سطر في مستند التسوية الواحد" }),
  })
  .superRefine((value, ctx) => {
    const firstLine = new Map<string, number>();
    value.items.forEach((item, index) => {
      const previous = firstLine.get(item.productId);
      if (previous !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "productId"],
          message: `الصنف مكرر في التسوية (السطران ${previous + 1} و${index + 1}). اجمع الكمية المعدودة في سطر واحد.`,
        });
      } else {
        firstLine.set(item.productId, index);
      }
    });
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
