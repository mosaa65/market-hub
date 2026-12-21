import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const supplierStatementSchema = z.object({
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export class SupplierStatementDto extends createZodDto(supplierStatementSchema) {}

export const fxGainLossQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export class FxGainLossQueryDto extends createZodDto(fxGainLossQuerySchema) {}
