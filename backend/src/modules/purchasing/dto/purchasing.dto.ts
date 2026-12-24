import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const purchaseLineSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  unitCost: z.number().positive({ message: "لا يمكن الشراء بسعر صفر — أدخل سعر شراء أكبر من صفر" }),
  taxRate: z.number().min(0).max(100).nullable().optional(),
  isService: z.boolean().optional(),
  batchNumber: z.string().nullable().optional(),
  expiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  uomId: z.string().uuid().nullable().optional(),
});

export const purchaseSplitSchema = z.object({
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  amount: z.number().positive({ message: "المبلغ المدفوع يجب أن يكون أكبر من صفر" }),
  paymentMethodId: z.string().nullable().optional(),
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  originalAmount: z.number().positive().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  reference: z.string().nullable().optional(),
});

export const inlineLandedCostItemSchema = z.object({
  costTypeId: z.string().uuid().nullable().optional(),
  description: z.string().min(1, { message: "وصف التكلفة مطلوب" }),
  supplierId: z.string().uuid().nullable().optional(),
  amount: z.number().positive({ message: "مبلغ التكلفة يجب أن يكون أكبر من صفر" }),
  taxRate: z.number().min(0).max(100).optional(),
  paymentMethod: z.string().optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  sourceExpenseId: z.string().uuid().nullable().optional(),
  /** عملة دفع بند التكلفة (ISO 4217) — اختيارية (افتراضي: عملة الفاتورة). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف لبند التكلفة مقابل العملة الأساسية — اختياري. */
  exchangeRate: z.number().positive().nullable().optional(),
  /** مبلغ بند التكلفة بعملة الدفع الأصلية — اختياري (يُستخدم amount كبديل). */
  originalAmount: z.number().positive().nullable().optional(),
  /** رقم سطر الفاتورة (من 0) الذي تخصه التكلفة؛ بدونه تُوزَّع على كل الأسطر. */
  targetLineIndex: z.number().int().min(0).nullable().optional(),
});

export const inlineLandedCostsSchema = z.object({
  splitMethod: z.enum(["BY_VALUE", "BY_QUANTITY", "MANUAL"]),
  costItems: z
    .array(inlineLandedCostItemSchema)
    .min(1, { message: "يجب إضافة بند تكلفة واحد على الأقل" }),
});

export const createPurchaseSchema = z.object({
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  /** اسم عابر مكتوب على فاتورة المورد النقدي (بدون حساب ولا رصيد). */
  walkInName: z
    .string()
    .trim()
    .max(80, { message: "الاسم العابر طويل جداً" })
    .nullable()
    .optional(),
  paymentMethod: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  /** عملة الفاتورة (ISO 4217) — اختيارية (افتراضي: عملة المورد ثم العملة الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد للفاتورة مقابل العملة الأساسية — اختياري. */
  exchangeRate: z.number().positive().nullable().optional(),
  /** B5: تاريخ الفاتورة — يُكتب في created_at لتحسب مُشغّل دفتر المورد occurred_at منه. */
  invoiceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  paymentCurrencyCode: z.string().trim().length(3).nullable().optional(),
  paymentExchangeRate: z.number().positive().nullable().optional(),
  paymentOriginalAmount: z.number().positive().nullable().optional(),
  paid: z.number().min(0).nullable().optional(),
  discount: z.number().min(0).nullable().optional(),
  note: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentSplits: z.array(purchaseSplitSchema).nullable().optional(),
  inlineLandedCosts: inlineLandedCostsSchema.nullable().optional(),
  /**
   * هل ضريبة المدخلات قابلة للاسترداد؟ (افتراضي: نعم = السلوك الحالي).
   * عند false تُرسمل الضريبة في تكلفة المخزون/المصروف بدل قيدها على 1316،
   * وفق IAS 2 (الضريبة غير القابلة للاسترداد جزء من تكلفة الأصل).
   */
  taxRecoverable: z.boolean().optional(),
  items: z.array(purchaseLineSchema).min(1, { message: "يجب اختيار صنف واحد على الأقل للفاتورة" }),
});

export class CreatePurchaseDto extends createZodDto(createPurchaseSchema) {}

export const updatePurchaseSchema = createPurchaseSchema.extend({
  editReason: z
    .string()
    .trim()
    .min(3, { message: "يجب كتابة سبب التعديل (3 أحرف على الأقل)" })
    .max(500, { message: "سبب التعديل طويل جداً" }),
  expectedRevision: z.number().int().min(1).optional(),
});

export class UpdatePurchaseDto extends createZodDto(updatePurchaseSchema) {}

export const returnPurchaseLineSchema = z.object({
  invoiceItemId: z.string().uuid().nullable().optional(),
  productId: z.string().uuid({ message: "معرف الصنف مطلوب" }),
  quantity: z.number().positive({ message: "الكمية يجب أن تكون أكبر من صفر" }),
  uomId: z.string().uuid().nullable().optional(),
  /** متروك للتوافق فقط — الخادم يسعّر من سطر الفاتورة الأصلي ويتجاهله. */
  unitPrice: z.number().min(0).nullable().optional(),
  /** متروك للتوافق فقط — الضريبة تُحتسب نسبياً من ضريبة السطر الأصلي. */
  taxAmount: z.number().min(0).optional(),
});

export const createPurchaseReturnSchema = z.object({
  invoiceId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid({ message: "معرف المستودع مطلوب" }),
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  refundMethod: z.string().min(1, { message: "طريقة استرداد القيمة مطلوبة" }),
  /** توجيه الجزء النقدي (يُحفظ داخل نفس معاملة الترحيل). */
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().max(200).nullable().optional(),
  note: z.string().nullable().optional(),
  returnDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  /**
   * من يتحمل نصيب البضاعة المرتجعة من التكاليف الإضافية المرسملة (شحن، جمارك...):
   * COMPANY_LOSS = خسارة علينا (مصروف 5113)، SUPPLIER = تُضاف إلى مطالبة المورد.
   * إلزامي عندما تحمل سطور الفاتورة المرتجعة تكاليف إضافية.
   */
  landedCostTreatment: z.enum(["COMPANY_LOSS", "SUPPLIER"]).nullable().optional(),
  items: z
    .array(returnPurchaseLineSchema)
    .min(1, { message: "يجب اختيار صنف واحد على الأقل للمرتجع" }),
});

export class CreatePurchaseReturnDto extends createZodDto(createPurchaseReturnSchema) {}
