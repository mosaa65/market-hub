import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const editReason = z
  .string()
  .trim()
  .min(3, { message: "سبب التعديل مطلوب (3 أحرف على الأقل)" })
  .max(500);

export const voucherDocumentTypeSchema = z.enum([
  "customer_payment",
  "supplier_payment",
  "treasury_voucher",
]);
export type VoucherDocumentType = z.infer<typeof voucherDocumentTypeSchema>;

export const voucherEditContextSchema = z.object({
  documentType: voucherDocumentTypeSchema,
  documentId: z.string().uuid(),
});
export class VoucherEditContextDto extends createZodDto(voucherEditContextSchema) {}

/** تعديل سند قبض عميل — الحقول غير المرسلة تبقى كما هي */
export const editCustomerPaymentSchema = z.object({
  paymentId: z.string().uuid(),
  expectedRevision: z.number().int().positive().nullable().optional(),
  editReason,
  customerId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().nullable().optional(),
  amount: z.number().positive({ message: "مبلغ السند يجب أن يكون أكبر من صفر" }).optional(),
  paymentDate: dateKey.optional(),
  method: z.string().min(1).optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  chequeNumber: z.string().nullable().optional(),
  chequeBank: z.string().nullable().optional(),
  chequeDueDate: dateKey.nullable().optional(),
  chequeDrawer: z.string().nullable().optional(),
});
export class EditCustomerPaymentDto extends createZodDto(editCustomerPaymentSchema) {}

/** تعديل سند صرف مورد */
export const editSupplierPaymentSchema = z.object({
  paymentId: z.string().uuid(),
  expectedRevision: z.number().int().positive().nullable().optional(),
  editReason,
  supplierId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().nullable().optional(),
  amount: z.number().positive({ message: "مبلغ الصرف يجب أن يكون أكبر من صفر" }).optional(),
  paymentDate: dateKey.optional(),
  paymentMethod: z.string().min(1).optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export class EditSupplierPaymentDto extends createZodDto(editSupplierPaymentSchema) {}

/** تعديل سند قبض/صرف عام مرحّل */
export const editPostedTreasuryVoucherSchema = z.object({
  voucherId: z.string().uuid(),
  expectedRevision: z.number().int().positive().nullable().optional(),
  editReason,
  voucherDate: dateKey.optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethod: z.string().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  counterAccountId: z.string().uuid().optional(),
  counterAccountCode: z.string().nullable().optional(),
  partyName: z.string().trim().min(1).optional(),
  amount: z.number().positive().optional(),
  description: z.string().trim().min(1).optional(),
  attachmentUrl: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});
export class EditPostedTreasuryVoucherDto extends createZodDto(editPostedTreasuryVoucherSchema) {}
