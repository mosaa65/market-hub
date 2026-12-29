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
  /** عملة السطر (ISO 4217) — اختياري (افتراضي عملة القيد ثم العملة الأساسية). */
  currency_code: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد للسطر — اختياري (افتراضي سعر القيد). */
  exchange_rate: z.number().positive().nullable().optional(),
  /** المبلغ الأصلي (بالعملة الأجنبية) — اختياري. */
  original_debit: z.number().min(0).nullable().optional(),
  original_credit: z.number().min(0).nullable().optional(),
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
  /** عملة القيد (ISO 4217) — اختياري (افتراضي العملة الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد للقيد — اختياري (افتراضي 1). */
  exchangeRate: z.number().positive().nullable().optional(),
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
  /** عملة القيد (ISO 4217). إن غابت: العملة الأساسية. */
  currencyCode?: string | null;
  /** سعر الصرف المجمّد للقيد. إن غاب: 1. */
  exchangeRate?: number | null;
  /** معرّف الشركة (المرحلة 10) — يُشتق من الجلسة إن غاب (NULL = مشترك). */
  companyId?: string | null;
  /**
   * سطور القيد. `z.input` (لا `z.infer`) لأن `debit`/`credit` لهما `.default(0)`:
   * في Zod 4 يصبح الناتج المطبَّع إلزامياً، بينما مُستدعو `createJournalEntryInner`
   * (المستندات/الخزينة/المخزون) يمرّرون سطوراً بمبلغ واحد فقط (مدين أو دائن).
   */
  lines: Array<
    z.input<typeof journalLineSchema> & {
      /** عملة إعادة التقييم (للقيود النظامية فقط — FX revaluation). */
      reval_currency_code?: string | null;
    }
  >;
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
