import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const expenseLineSchema = z.object({
  description: z.string().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
  quantity: z.number().positive().optional().default(1),
  unit_price: z.number().min(0).optional().default(0),
  tax_rate: z.number().min(0).max(100).optional().default(0),
  cost_center_id: z.string().uuid().nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  note: z.string().nullable().optional(),
});

export const createExpenseSchema = z.object({
  lines: z.array(expenseLineSchema).min(1, { message: "يجب إدراج سطر مصروف واحد على الأقل" }),
  expenseDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  entryType: z.string().nullable().optional(),
  payeeType: z.string().nullable().optional(),
  payeeName: z.string().nullable().optional(),
  supplierId: z.string().uuid().nullable().optional(),
  employeeId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  description: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  taxMode: z.string().nullable().optional(),
  submit: z.boolean().optional(),
  supplierInvoiceNumber: z.string().nullable().optional(),
  taxRecoverable: z.boolean().optional(),
  idempotencyKey: z.string().nullable().optional(),
  currencyCode: z
    .string()
    .regex(/^[A-Za-z]{3}$/, { message: "رمز العملة يجب أن يكون 3 أحرف (ISO 4217)" })
    .nullable()
    .optional(),
  exchangeRate: z
    .number()
    .positive({ message: "سعر الصرف يجب أن يكون موجباً" })
    .nullable()
    .optional(),
});

export class CreateExpenseDto extends createZodDto(createExpenseSchema) {}

export const submitExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
});

export class SubmitExpenseDto extends createZodDto(submitExpenseSchema) {}

export const decideExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  approve: z.boolean({ message: "قرار الاعتماد أو الرفض مطلوب" }),
  reason: z.string().nullable().optional(),
});

export class DecideExpenseDto extends createZodDto(decideExpenseSchema) {}

export const postExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  payNow: z.boolean().optional().default(false),
  paymentMethod: z.string().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  referenceNo: z.string().nullable().optional(),
  /** Y8: عملة السداد الفوري (إلزامية عند payNow) — الصندوق متعدد العملات. */
  currencyCode: z
    .string()
    .regex(/^[A-Za-z]{3}$/, { message: "عملة السداد يجب أن تكون 3 أحرف" })
    .nullable()
    .optional(),
  exchangeRate: z
    .number()
    .positive({ message: "سعر الصرف يجب أن يكون موجباً" })
    .nullable()
    .optional(),
});

export class PostExpenseDto extends createZodDto(postExpenseSchema) {}

/** الصرف المباشر الذري: بيانات الإنشاء + بيانات السداد في طلب واحد. */
export const createAndPostExpenseSchema = createExpenseSchema.omit({ submit: true }).extend({
  approvalReason: z.string().nullable().optional(),
  payment: postExpenseSchema.omit({ entryId: true }),
});

export class CreateAndPostExpenseDto extends createZodDto(createAndPostExpenseSchema) {}

export const recordExpensePaymentSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  amount: z.number().positive({ message: "مبلغ السداد يجب أن يكون موجباً" }),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  referenceNo: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  currencyCode: z
    .string()
    .regex(/^[A-Za-z]{3}$/, { message: "عملة السداد يجب أن تكون 3 أحرف" })
    .nullable()
    .optional(),
  exchangeRate: z
    .number()
    .positive({ message: "سعر الصرف يجب أن يكون موجباً" })
    .nullable()
    .optional(),
});

export class RecordExpensePaymentDto extends createZodDto(recordExpensePaymentSchema) {}

export const reverseExpensePaymentSchema = z.object({
  paymentId: z.string().uuid({ message: "معرف حركة السداد مطلوب" }),
  reason: z.string().nullable().optional(),
});

export class ReverseExpensePaymentDto extends createZodDto(reverseExpensePaymentSchema) {}

/* ────────────────────────────────────────────────────────────────────
 * انتقالات لم تكن موجودة على الخادم قط. الواجهة كانت تعرض أزرارها
 * وتُحفظ محليًا فقط (update/close/cancel/reverse)، وهو السبب المباشر
 * لكل «الترحيلات التي تبدو سليمة منطقيًا وخطأ عمليًا».
 * ──────────────────────────────────────────────────────────────────── */

export const updateExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  expectedVersion: z.number().int().nullable().optional(),
  lines: z.array(expenseLineSchema).min(1, { message: "يجب إدراج سطر مصروف واحد على الأقل" }),
  expenseDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  entryType: z.string().nullable().optional(),
  payeeType: z.string().nullable().optional(),
  payeeName: z.string().nullable().optional(),
  supplierId: z.string().uuid().nullable().optional(),
  employeeId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  description: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  supplierInvoiceNumber: z.string().nullable().optional(),
  currencyCode: z
    .string()
    .regex(/^[A-Za-z]{3}$/, { message: "رمز العملة يجب أن يكون 3 أحرف (ISO 4217)" })
    .nullable()
    .optional(),
  exchangeRate: z
    .number()
    .positive({ message: "سعر الصرف يجب أن يكون موجباً" })
    .nullable()
    .optional(),
});

export class UpdateExpenseDto extends createZodDto(updateExpenseSchema) {}

export const closeExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
});

export class CloseExpenseDto extends createZodDto(closeExpenseSchema) {}

export const cancelExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  reason: z.string().min(1, { message: "سبب الإلغاء مطلوب" }),
  expectedVersion: z.number().int().nullable().optional(),
});

export class CancelExpenseDto extends createZodDto(cancelExpenseSchema) {}

export const reverseExpenseSchema = z.object({
  entryId: z.string().uuid({ message: "معرف المصروف مطلوب" }),
  reason: z.string().nullable().optional(),
});

export class ReverseExpenseDto extends createZodDto(reverseExpenseSchema) {}
