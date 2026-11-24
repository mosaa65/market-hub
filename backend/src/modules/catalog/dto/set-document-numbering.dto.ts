import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const setDocumentNumberingSchema = z.object({
  documentType: z.string().min(1, { message: "نوع المستند مطلوب" }),
  prefix: z.string().nullable().optional(),
  formatTokens: z.string().nullable().optional(),
  padding: z.number().int().min(0).max(20).nullable().optional(),
  datePart: z.string().nullable().optional(),
  separator: z.string().nullable().optional(),
  resetPolicy: z.string().nullable().optional(),
  nextValue: z.number().int().min(0).nullable().optional(),
});

export class SetDocumentNumberingDto extends createZodDto(setDocumentNumberingSchema) {}

export const documentNumberingRowSchema = z.object({
  id: z.string(),
  document_type: z.string(),
  section: z.string(),
  scope: z.string(),
  prefix: z.string().nullable().optional(),
  format_tokens: z.string().nullable().optional(),
  padding: z.number().nullable().optional(),
  date_part: z.string().nullable().optional(),
  separator: z.string().nullable().optional(),
  reset_policy: z.string().nullable().optional(),
  current_value: z.union([z.string(), z.number()]),
  sequence_name: z.string(),
  updated_at: z.string(),
});

export const setDocumentNumberingResponseSchema = z.object({
  ok: z.literal(true),
  numbering: documentNumberingRowSchema,
});

export class SetDocumentNumberingResponseDto extends createZodDto(
  setDocumentNumberingResponseSchema,
) {}
