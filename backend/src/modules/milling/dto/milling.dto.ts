import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const custodyIntakeSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  itemId: z.string().uuid({ message: "معرف الصنف (الحبوب) مطلوب" }),
  bags: z.number().min(0).default(0),
  kg: z.number().positive({ message: "الوزن بالكيلوجرام يجب أن يكون أكبر من صفر" }),
  notes: z.string().nullable().optional(),
});

export class CustodyIntakeDto extends createZodDto(custodyIntakeSchema) { }

export const custodyMillingSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grainItemId: z.string().uuid({ message: "معرف صنف الحبوب مطلوب" }),
  outputItemId: z.string().uuid({ message: "معرف صنف الناتج (دقيق/ردة) مطلوب" }),
  bagsIn: z.number().min(0).default(0),
  kgIn: z.number().positive({ message: "وزن الحبوب المطحونة يجب أن يكون موجباً" }),
  bagsOut: z.number().min(0).default(0),
  kgOut: z.number().positive({ message: "وزن النواتج يجب أن يكون موجباً" }),
  notes: z.string().nullable().optional(),
});

export class CustodyMillingDto extends createZodDto(custodyMillingSchema) { }

export const custodyDeliverySchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  itemId: z.string().uuid({ message: "معرف الصنف المسلم مطلوب" }),
  bags: z.number().min(0).default(0),
  kg: z.number().positive({ message: "الوزن المسلم يجب أن يكون موجباً" }),
  notes: z.string().nullable().optional(),
});

export class CustodyDeliveryDto extends createZodDto(custodyDeliverySchema) { }
