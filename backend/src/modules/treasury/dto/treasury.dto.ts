import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const recordCustomerPaymentSchema = z.object({
  customerId: z.string().uuid({ message: "معرف العميل مطلوب" }),
  invoiceId: z.string().uuid().nullable().optional(),
  amount: z.number().positive({ message: "مبلغ السند يجب أن يكون أكبر من صفر" }),
  method: z.string().min(1, { message: "طريقة الدفع مطلوبة" }),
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
  amount: z.number().positive({ message: "مبلغ الصرف يجب أن يكون أكبر من صفر" }),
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
