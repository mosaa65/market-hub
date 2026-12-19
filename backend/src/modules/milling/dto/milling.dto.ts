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

export class CustodyIntakeDto extends createZodDto(custodyIntakeSchema) {}

export const custodyMillingSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grainItemId: z.string().uuid({ message: "معرف صنف الحبوب مطلوب" }),
  outputItemId: z.string().uuid({ message: "معرف صنف الناتج (دقيق/ردة) مطلوب" }),
  bagsIn: z.number().min(0).default(0),
  kgIn: z.number().positive({ message: "وزن الحبوب المطحونة يجب أن يكون موجباً" }),
  bagsOut: z.number().min(0).default(0),
  kgOut: z.number().positive({ message: "وزن النواتج يجب أن يكون موجباً" }),
  dieselProductId: z.string().uuid({ message: "صنف الديزل مطلوب لكل عملية طحن" }),
  dieselQuantity: z.number().positive({ message: "كمية الديزل يجب أن تكون أكبر من صفر" }),
  directLaborCost: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
  /** مفتاح تكرار اختياري من الواجهة: يعيد العملية الأصلية بدل إنشاء عملية ثانية. */
  requestId: z.string().min(8).max(120).nullable().optional(),
});
export class CustodyMillingDto extends createZodDto(custodyMillingSchema) {}

export const custodyDeliverySchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  itemId: z.string().uuid({ message: "معرف الصنف المسلم مطلوب" }),
  bags: z.number().min(0).default(0),
  kg: z.number().positive({ message: "الوزن المسلم يجب أن يكون موجباً" }),
  notes: z.string().nullable().optional(),
});

export class CustodyDeliveryDto extends createZodDto(custodyDeliverySchema) {}

/* ── B1: نقاط نهاية العمليات متعددة الأصناف والتعديل والربط ── */

const custodyLineSchema = z.object({
  itemId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  bags: z.number().min(0).default(0),
  kg: z.number().min(0).default(0),
});

const custodyMultiLineSchema = z
  .object({
    itemId: z.string().uuid(),
    bags: z.number().min(0),
    kg: z.number().min(0),
  })
  .refine((l) => l.bags > 0 || l.kg > 0, { message: "كل سطر يحتاج كمية (أكياس أو كجم)" });

export const custodyDeliveryBatchSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  lines: z.array(custodyMultiLineSchema).min(1, { message: "سطر تسليم واحد على الأقل مطلوب" }),
  notes: z.string().nullable().optional(),
  documentDate: z.string().nullable().optional(),
});

export class CustodyDeliveryBatchDto extends createZodDto(custodyDeliveryBatchSchema) {}

export const custodyIntakeMultiSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  lines: z.array(custodyMultiLineSchema).min(1, { message: "سطر استلام واحد على الأقل مطلوب" }),
  notes: z.string().nullable().optional(),
});

export class CustodyIntakeMultiDto extends createZodDto(custodyIntakeMultiSchema) {}

export const custodyMillingMultiSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grains: z.array(custodyMultiLineSchema).min(1, { message: "صنف حبوب واحد على الأقل مطلوب" }),
  outputs: z.array(custodyMultiLineSchema).min(1, { message: "ناتج واحد على الأقل مطلوب" }),
  dieselProductId: z.string().uuid({ message: "صنف الديزل مطلوب لكل عملية طحن" }),
  dieselQuantity: z.number().positive({ message: "كمية الديزل يجب أن تكون أكبر من صفر" }),
  directLaborCost: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
  /** مفتاح تكرار اختياري من الواجهة: يعيد رقم العملية الأصلية بدل إنشاء عملية ثانية. */
  requestId: z.string().min(8).max(120).nullable().optional(),
});

export class CustodyMillingMultiDto extends createZodDto(custodyMillingMultiSchema) {}

export const custodyDeliveryMultiSchema = z.object({
  documentId: z.string().uuid({ message: "معرف المستند مطلوب" }),
  lines: z.array(custodyMultiLineSchema).min(1, { message: "سطر تسليم واحد على الأقل مطلوب" }),
  notes: z.string().nullable().optional(),
});

export class CustodyDeliveryMultiDto extends createZodDto(custodyDeliveryMultiSchema) {}

export const custodyAdjustmentSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  itemId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  bagsDelta: z.number().int().default(0),
  kgDelta: z.number().default(0),
  reason: z.string().min(1, { message: "سبب التعديل إلزامي" }),
});

export class CustodyAdjustmentDto extends createZodDto(custodyAdjustmentSchema) {}

export const reverseMillingOperationSchema = z.object({
  operationNumber: z.string().min(1, { message: "رقم عملية الطحن مطلوب" }),
  reason: z.string().min(3, { message: "سبب العكس إلزامي" }),
});

export type ReverseMillingOperationInput = z.infer<typeof reverseMillingOperationSchema>;

export class ReverseMillingOperationDto extends createZodDto(reverseMillingOperationSchema) {}

export const custodyLinkInvoiceSchema = z.object({
  documentId: z.string().uuid({ message: "معرف المستند مطلوب" }),
  invoiceId: z.string().uuid({ message: "معرف الفاتورة مطلوب" }),
  serviceUnitPrice: z.number().min(0).nullable().optional(),
  serviceAmount: z.number().min(0).nullable().optional(),
});

export class CustodyLinkInvoiceDto extends createZodDto(custodyLinkInvoiceSchema) {}

export const millingDocumentProcessSchema = z.object({
  documentId: z.string().uuid({ message: "معرف المستند مطلوب" }),
  grainItemId: z.string().uuid({ message: "معرف صنف الحبوب مطلوب" }),
  bagsOut: z.number().min(0).default(0),
  kgOut: z.number().min(0).default(0),
  outputs: z.array(custodyMultiLineSchema).min(1, { message: "ناتج واحد على الأقل مطلوب" }),
  dieselProductId: z.string().uuid({ message: "صنف الديزل مطلوب لكل عملية طحن" }),
  dieselQuantity: z.number().positive({ message: "كمية الديزل يجب أن تكون أكبر من صفر" }),
  directLaborCost: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
  requestId: z.string().min(8).max(120).nullable().optional(),
});

export class MillingDocumentProcessDto extends createZodDto(millingDocumentProcessSchema) {}

export const millingServiceDocumentSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grains: z.array(custodyMultiLineSchema).min(1, { message: "صنف حبوب واحد على الأقل مطلوب" }),
  serviceItemId: z.string().uuid({ message: "معرف صنف خدمة الطحن مطلوب" }),
  serviceTotal: z.number().min(0).default(0),
  discount: z.number().min(0).default(0),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paid: z.number().min(0).default(0),
  paymentSplits: z
    .array(
      z.object({
        method: z.string().min(1),
        amount: z.number().positive(),
        payment_method_id: z.string().nullable().optional(),
        paymentMethodId: z.string().nullable().optional(),
        cashboxId: z.string().uuid().nullable().optional(),
        bankAccountId: z.string().uuid().nullable().optional(),
        reference: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
  billingBasis: z.enum(["PER_BAG", "PER_KG"]).default("PER_KG"),
  feeQuantity: z.number().min(0).default(0),
  documentDate: z.string().nullable().optional(),
});

export class MillingServiceDocumentDto extends createZodDto(millingServiceDocumentSchema) {}

export const updateMillingIntakeSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  grains: z.array(custodyMultiLineSchema).min(1, { message: "صنف حبوب واحد على الأقل مطلوب" }),
  serviceItemId: z.string().uuid({ message: "معرف صنف خدمة الطحن مطلوب" }),
  serviceTotal: z.number().min(0).default(0),
  discount: z.number().min(0).default(0),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paid: z.number().min(0).default(0),
  paymentSplits: z
    .array(
      z.object({
        method: z.string().min(1),
        amount: z.number().positive(),
        payment_method_id: z.string().nullable().optional(),
        paymentMethodId: z.string().nullable().optional(),
        cashboxId: z.string().uuid().nullable().optional(),
        bankAccountId: z.string().uuid().nullable().optional(),
        reference: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
  billingBasis: z.enum(["PER_BAG", "PER_KG"]).default("PER_KG"),
  feeQuantity: z.number().min(0).default(0),
  documentDate: z.string().nullable().optional(),
  editReason: z.string().trim().min(3, { message: "سبب التعديل إلزامي (3 أحرف على الأقل)" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export class UpdateMillingIntakeDto extends createZodDto(updateMillingIntakeSchema) {}

export const updateMillingDeliverySchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  lines: z.array(custodyMultiLineSchema).min(1, { message: "سطر تسليم واحد على الأقل مطلوب" }),
  notes: z.string().nullable().optional(),
  documentDate: z.string().nullable().optional(),
  editReason: z.string().trim().min(3, { message: "سبب التعديل إلزامي (3 أحرف على الأقل)" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export class UpdateMillingDeliveryDto extends createZodDto(updateMillingDeliverySchema) {}

/** تعديل عملية طحن من سجلات الطحن: الحبوب والنواتج والوقود والعمالة مع سبب إلزامي. */
export const updateMillingOperationSchema = z.object({
  grains: z.array(custodyMultiLineSchema).min(1, { message: "صنف حبوب واحد على الأقل مطلوب" }),
  outputs: z.array(custodyMultiLineSchema).min(1, { message: "ناتج واحد على الأقل مطلوب" }),
  dieselProductId: z.string().uuid({ message: "صنف الديزل مطلوب لكل عملية طحن" }),
  dieselQuantity: z.number().positive({ message: "كمية الديزل يجب أن تكون أكبر من صفر" }),
  directLaborCost: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
  editReason: z.string().trim().min(3, { message: "سبب التعديل إلزامي (3 أحرف على الأقل)" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export type UpdateMillingOperationInput = z.infer<typeof updateMillingOperationSchema>;

export class UpdateMillingOperationDto extends createZodDto(updateMillingOperationSchema) {}
