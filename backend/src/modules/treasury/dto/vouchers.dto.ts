import { createZodDto } from "nestjs-zod";
import { z } from "zod";

/** سند القبض/الصرف العام — نفس عقد الواجهة السابق (treasury-vouchers) */
export const treasuryVoucherInputSchema = z.object({
  id: z.string().uuid().optional(),
  voucherNumber: z.string().optional(),
  voucherType: z.enum(["RECEIPT", "PAYMENT"]),
  voucherDate: z.string().optional(),
  vesselType: z.enum(["cashbox", "bank", "wallet"]).optional(),
  cashboxId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentMethod: z.string().optional(),
  paymentReference: z.string().nullable().optional(),
  counterAccountId: z.string().uuid(),
  counterAccountCode: z.string().nullable().optional(),
  partyName: z.string().min(1),
  amount: z.number().positive(),
  currencyCode: z.string().trim().length(3).nullable().optional(),
  exchangeRate: z.number().positive().nullable().optional(),
  description: z.string().min(1),
  attachmentUrl: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export type TreasuryVoucherInput = z.infer<typeof treasuryVoucherInputSchema>;

export class SaveTreasuryVoucherDto extends createZodDto(treasuryVoucherInputSchema) {}

export const postTreasuryVoucherSchema = z.object({
  voucherId: z.string().uuid({ message: "معرف السند مطلوب" }),
});

export class PostTreasuryVoucherDto extends createZodDto(postTreasuryVoucherSchema) {}

export const reverseTreasuryVoucherSchema = z.object({
  voucherId: z.string().uuid({ message: "معرف السند مطلوب" }),
  reason: z.string().min(1, { message: "سبب الإلغاء مطلوب" }),
});

export class ReverseTreasuryVoucherDto extends createZodDto(reverseTreasuryVoucherSchema) {}
