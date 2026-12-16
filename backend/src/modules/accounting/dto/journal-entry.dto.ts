import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const journalLineSchema = z.object({
  account_code: z.string().min(1, { message: "رمز الحساب مطلوب" }),
  debit: z.number().min(0).optional().default(0),
  credit: z.number().min(0).optional().default(0),
  partner_type: z.string().nullable().optional(),
  partner_id: z.string().uuid().nullable().optional(),
  memo: z.string().nullable().optional(),
  /** بُعد مركز التكلفة — اختياري (رواتب، مصروفات إدارية) */
  cost_center_id: z.string().uuid().nullable().optional(),
  /** بُعد المشروع — اختياري */
  project_id: z.string().uuid().nullable().optional(),
});

export const createJournalEntrySchema = z.object({
  memo: z.string().min(1, { message: "بيان القيد مطلوب" }),
  entryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "تاريخ القيد يجب أن يكون بتنسيق YYYY-MM-DD" })
    .nullable()
    .optional(),
  sourceType: z.string().nullable().optional(),
  sourceId: z.string().uuid().nullable().optional(),
  lines: z
    .array(journalLineSchema)
    .min(2, { message: "القيد المحاسبي يتطلب على الأقل سطرين متوازنين" }),
});

export class CreateJournalEntryDto extends createZodDto(createJournalEntrySchema) {}

export interface CreateJournalEntryInnerInput {
  memo: string;
  entryDate?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  isSystem?: boolean;
  isReversal?: boolean;
  lines: Array<z.infer<typeof journalLineSchema>>;
}

export const reverseJournalEntrySchema = z.object({
  entryId: z.string().uuid({ message: "معرف القيد مطلوب" }),
  reason: z.string().min(1, { message: "سبب عكس القيد مطلوب" }),
  reversalDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export class ReverseJournalEntryDto extends createZodDto(reverseJournalEntrySchema) {}

export const setPeriodStatusSchema = z.object({
  periodId: z.string().uuid({ message: "معرف الفترة المالية مطلوب" }),
  status: z.enum(["OPEN", "CLOSED"], { message: "الحالة يجب أن تكون إما OPEN أو CLOSED" }),
});

export class SetPeriodStatusDto extends createZodDto(setPeriodStatusSchema) {}
