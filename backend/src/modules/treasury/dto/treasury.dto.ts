import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const recordCustomerPaymentSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  invoiceId: z.string().uuid().nullable().optional(),
  /** المبلغ بعملة السند (افتراضي: العملة الأساسية إن لم تُحدد عملة). */
  amount: z.number().positive({ message: "مبلغ السند يجب أن يكون أكبر من صفر" }),
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  /** عملة السند (ISO 4217) — اختيارية (افتراضي الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد مقابل العملة الأساسية — اختياري. */
  exchangeRate: z.number().positive().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  chequeNumber: z.string().nullable().optional(),
  chequeBank: z.string().nullable().optional(),
  chequeDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  chequeDrawer: z.string().nullable().optional(),
});

export class RecordCustomerPaymentDto extends createZodDto(recordCustomerPaymentSchema) {}

export const recordSupplierPaymentSchema = z.object({
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  invoiceId: z.string().uuid().nullable().optional(),
  /** المبلغ بعملة الصرف (افتراضي: العملة الأساسية إن لم تُحدد عملة). */
  amount: z.number().positive({ message: "مبلغ الصرف يجب أن يكون أكبر من صفر" }),
  /** عملة السند (ISO 4217) — اختيارية (افتراضي الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  /** سعر الصرف المجمّد مقابل العملة الأساسية — اختياري. */
  exchangeRate: z.number().positive().nullable().optional(),
  paymentMethod: z.string().nullable().optional(),
  accountCode: z.string().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
});

export class RecordSupplierPaymentDto extends createZodDto(recordSupplierPaymentSchema) {}

export const clearChequeSchema = z.object({
  chequeId: z.string().uuid({ message: "معرف الشيك مطلوب" }),
  clearingBankAccountId: z.string().uuid({ message: "معرف الحساب البنكي للتسوية مطلوب" }),
  clearedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().nullable().optional(),
});

export class ClearChequeDto extends createZodDto(clearChequeSchema) {}

export const bounceChequeSchema = z.object({
  chequeId: z.string().uuid({ message: "معرف الشيك مطلوب" }),
  reason: z.string().nullable().optional(),
});

export class BounceChequeDto extends createZodDto(bounceChequeSchema) {}

export const recalcCustomerBalanceSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  reason: z.string().optional(),
});

export class RecalcCustomerBalanceDto extends createZodDto(recalcCustomerBalanceSchema) {}

export const refundCustomerCreditSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  amount: z.number().positive({ message: "مبلغ الاسترداد يجب أن يكون أكبر من صفر" }),
  /** عملة السند وسعر الصرف (اختياريان — افتراضي العملة الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  paymentMethod: z.string().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  reference: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export class RefundCustomerCreditDto extends createZodDto(refundCustomerCreditSchema) {}

/** سند قبض من مورد: استرداد رصيد مدفوع له مقدمًا (رصيده المدين لدينا). */
export const refundSupplierAdvanceSchema = z.object({
  supplierId: z.string().uuid({ message: "معرف المورد مطلوب" }),
  amount: z
    .number()
    .positive({ message: "مبلغ الاسترداد يجب أن يكون أكبر من صفر" })
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, {
      message: "مبلغ الاسترداد يقبل خانتين عشريتين كحد أقصى",
    }),
  /** عملة السند وسعر الصرف (اختياريان — افتراضي العملة الأساسية). */
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  paymentMethod: z.string().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  refundDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  reference: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export class RefundSupplierAdvanceDto extends createZodDto(refundSupplierAdvanceSchema) {}

export const recordCustomerAdvancePaymentSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  amount: z.number().positive({ message: "مبلغ الدفعة المقدمة يجب أن يكون أكبر من صفر" }),
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentReference: z.string().nullable().optional(),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
});

export class RecordCustomerAdvancePaymentDto extends createZodDto(
  recordCustomerAdvancePaymentSchema,
) {}

export const recordCustomerPaymentSplitsSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  invoiceId: z.string().uuid().nullable().optional(),
  amount: z.number().positive({ message: "مبلغ التحصيل يجب أن يكون أكبر من صفر" }),
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  note: z.string().nullable().optional(),
  splits: z
    .array(
      z.object({
        methodId: z.string().nullable().optional(),
        method: z.string().nullable().optional(),
        amount: z.number().positive(),
        currencyCode: z.string().trim().length(3).nullable().optional(),
        exchangeRate: z.number().positive().nullable().optional(),
        reference: z.string().nullable().optional(),
        cashboxId: z.string().uuid().nullable().optional(),
        bankAccountId: z.string().uuid().nullable().optional(),
        paymentMethodId: z.string().nullable().optional(),
      }),
    )
    .min(2, { message: "التحصيل المجزأ يتطلب وسيطين على الأقل" }),
});

export class RecordCustomerPaymentSplitsDto extends createZodDto(
  recordCustomerPaymentSplitsSchema,
) {}

export const recordTreasuryTransferSchema = z
  .object({
    amount: z.number().min(0, { message: "مبلغ التحويل لا يمكن أن يكون سالباً" }),
    /** عملة الرصيد الذي يخرج/يدخل؛ مطلوبة صراحةً للصندوق متعدد العملات عند التحويل. */
    fromCurrencyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    toCurrencyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    /** حقول تحويل الصرافة (عند اختلاف عملة المصدر والوجهة). */
    fromAmount: z.number().positive().nullable().optional(),
    toAmount: z.number().positive().nullable().optional(),
    exchangeRate: z.number().positive().nullable().optional(),
    fromCashboxId: z.string().uuid().nullable().optional(),
    fromBankAccountId: z.string().uuid().nullable().optional(),
    toCashboxId: z.string().uuid().nullable().optional(),
    toBankAccountId: z.string().uuid().nullable().optional(),
    transferDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    reference: z.string().max(120).nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
    /** Y9: عمولة التحويل بالمبلغ الأصلي لعملتها (اختيارية). */
    feeAmount: z
      .number()
      .min(0, { message: "عمولة التحويل لا يمكن أن تكون سالبة" })
      .nullable()
      .optional(),
    /** عملة العمولة؛ الافتراضي عملة طرف من يتحملها. */
    feeCurrencyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    /** من يتحمل العمولة: المرسل (من المصدر) / المستلم (من الوجهة) / طرف ثالث (بلا أثر محاسبي). */
    feeBorneBy: z.enum(["sender", "receiver", "third_party"]).nullable().optional(),
    /** حساب مصروف العمولة (افتراضي 5411)؛ يجب أن يكون حساب مصروف قابلاً للترحيل. */
    feeAccountCode: z.string().trim().max(20).nullable().optional(),
  })
  .refine((v) => Boolean(v.fromCashboxId) !== Boolean(v.fromBankAccountId), {
    message: "حدد وعاءً مصدرًا واحدًا (صندوق أو حساب بنكي / محفظة)",
    path: ["fromCashboxId"],
  })
  .refine((v) => Boolean(v.toCashboxId) !== Boolean(v.toBankAccountId), {
    message: "حدد وعاءً وجهةً واحدًا (صندوق أو حساب بنكي / محفظة)",
    path: ["toCashboxId"],
  })
  .refine(
    // Y2: الوعاء نفسه مسموح فقط لتحويل صرافة (عملتان مختلفتان) — الصندوق متعدد العملات.
    (v) =>
      (v.fromCashboxId ?? v.fromBankAccountId) !== (v.toCashboxId ?? v.toBankAccountId) ||
      (Boolean(v.fromCurrencyCode) &&
        Boolean(v.toCurrencyCode) &&
        v.fromCurrencyCode !== v.toCurrencyCode),
    { message: "لا يمكن التحويل إلى نفس الوعاء المالي بنفس العملة", path: ["toCashboxId"] },
  );

export class RecordTreasuryTransferDto extends createZodDto(recordTreasuryTransferSchema) {}
