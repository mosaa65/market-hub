import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** المرحلة 7 — المستندات والعهد. */

const uuid = z.string().uuid({ message: "المعرّف يجب أن يكون UUID صالحاً" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ غير صالح (YYYY-MM-DD)" });

/* ------------------------- أنواع المستندات ------------------------- */

export const upsertDocumentTypeSchema = z.object({
  id: uuid.optional(),
  code: z.string().trim().min(1).max(40),
  name_ar: z.string().trim().min(1).max(200),
  name_en: z.string().trim().max(200).nullable().optional(),
  requires_expiry: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(100000).default(100),
});
export class UpsertDocumentTypeDto extends createZodDto(upsertDocumentTypeSchema) { }

/* ------------------------- مستندات الموظفين ------------------------- */

export const upsertEmployeeDocumentSchema = z.object({
  id: uuid.optional(),
  employee_id: uuid,
  document_type_id: uuid,
  document_number: z.string().trim().max(120).nullable().optional(),
  issued_date: isoDate.nullable().optional(),
  expiry_date: isoDate.nullable().optional(),
  file_path: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertEmployeeDocumentDto extends createZodDto(upsertEmployeeDocumentSchema) { }

export const documentListSchema = z.object({
  employee_id: uuid.optional(),
  document_type_id: uuid.optional(),
  /** تنبيهات: المستندات المنتهية أو التي تنتهي خلال N يوماً. */
  expiring_within_days: z.coerce.number().int().min(0).max(365).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
export class DocumentListDto extends createZodDto(documentListSchema) { }

/* ------------------------- عهد الأصول ------------------------- */

export const upsertEmployeeAssetSchema = z.object({
  id: uuid.optional(),
  employee_id: uuid,
  fixed_asset_id: uuid.nullable().optional(),
  asset_name: z.string().trim().min(1).max(200),
  asset_code: z.string().trim().max(80).nullable().optional(),
  assigned_date: isoDate,
  value: z.number().finite().min(0).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class UpsertEmployeeAssetDto extends createZodDto(upsertEmployeeAssetSchema) { }

export const returnAssetSchema = z.object({
  id: uuid,
  returned_date: isoDate,
  status: z.enum(["RETURNED", "LOST", "DAMAGED"]).default("RETURNED"),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export class ReturnAssetDto extends createZodDto(returnAssetSchema) { }

export const assetListSchema = z.object({
  employee_id: uuid.optional(),
  status: z.enum(["ASSIGNED", "RETURNED", "LOST", "DAMAGED"]).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
export class AssetListDto extends createZodDto(assetListSchema) { }
