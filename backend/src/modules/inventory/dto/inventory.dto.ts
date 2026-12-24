import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const saveBatchSettingsSchema = z.object({
  settings: z.record(z.string(), z.unknown()),
});

export class SaveBatchSettingsDto extends createZodDto(saveBatchSettingsSchema) {}

export const saveBatchSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  batchNumber: z.string().min(1, { message: "رقم الدفعة مطلوب" }),
  expiryDate: z.string().nullable().optional(),
  quantity: z.number().min(0, { message: "الكمية لا يمكن أن تكون سالبة" }).optional().default(0),
  unitCost: z
    .number()
    .min(0, { message: "سعر التكلفة لا يمكن أن يكون سالباً" })
    .optional()
    .default(0),
  note: z.string().nullable().optional(),
  syncInventory: z.boolean().optional().default(true),
  batchId: z.string().uuid().nullable().optional(),
});

export class SaveBatchDto extends createZodDto(saveBatchSchema) {}

export const deleteBatchSchema = z.object({
  batchId: z.string().uuid({ message: "معرف الدفعة مطلوب" }),
  syncInventory: z.boolean().optional().default(true),
});

export class DeleteBatchDto extends createZodDto(deleteBatchSchema) {}

export const deleteProductGuardSchema = z.object({
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
});

export class DeleteProductGuardDto extends createZodDto(deleteProductGuardSchema) {}

const productUomSchema = z.object({
  unitId: z.string().uuid(),
  factorToBase: z.number().positive(),
  conversionBasis: z.enum(["STANDARD", "FIXED_PACKAGE", "ITEM_SPECIFIC"]).nullable().optional(),
  conversionNote: z.string().nullable().optional(),
  quantityIncrement: z.number().positive(),
  canSell: z.boolean(),
  canPurchase: z.boolean(),
  defaultSale: z.boolean(),
  defaultPurchase: z.boolean(),
  isBase: z.boolean(),
  salePrice: z.number().nonnegative().nullable(),
  purchasePrice: z.number().nonnegative().nullable(),
});

export const saveProductUomSettingsSchema = z.object({
  productId: z.string().uuid(),
  companyId: z.number().int().positive().optional().default(1),
  units: z.array(productUomSchema).min(1),
  barcodes: z
    .array(
      z.object({
        unitId: z.string().uuid(),
        barcode: z.string().trim().min(1),
        isPrimary: z.boolean(),
      }),
    )
    .optional()
    .default([]),
});

export class SaveProductUomSettingsDto extends createZodDto(saveProductUomSettingsSchema) {}
