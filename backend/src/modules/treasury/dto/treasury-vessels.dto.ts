/**
 * Y10/Y11 — عقد إدارة الأوعية (صندوق، بنك، محفظة) وأرصدتها من الأستاذ.
 * يحل محل الكتابة المباشرة من المتصفح على cashboxes / company_bank_accounts (ADR-002).
 * العقد موجّه لعماد (E4، E2-ب، E9) ولموسى (M7: المتوقع في إغلاق الكاشير).
 */
import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const iso = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, { message: "رمز العملة يجب أن يكون 3 أحرف" });
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ بتنسيق YYYY-MM-DD" });
const text = (max: number) => z.string().trim().max(max);

export const listVesselsSchema = z.object({
  includeInactive: z.boolean().optional().default(false),
  branchId: z.string().uuid().nullable().optional(),
});
export class ListVesselsDto extends createZodDto(listVesselsSchema) {}

export const createCashboxSchema = z.object({
  nameAr: text(120).min(1, { message: "اسم الصندوق مطلوب" }),
  nameEn: text(120).nullable().optional(),
  code: text(30).min(1, { message: "رمز الصندوق مطلوب" }),
  warehouseId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  /**
   * حساب الأستاذ: إن لم يُمرَّر يُنشأ حساب فرعي مستقل تحت 1101 (M6) بدل
   * مشاركة 1101 مع بقية الصناديق.
   */
  accountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean().optional().default(false),
  currencyCode: iso.nullable().optional(),
  notes: text(1000).nullable().optional(),
});
export class CreateCashboxDto extends createZodDto(createCashboxSchema) {}

export const updateCashboxSchema = z.object({
  id: z.string().uuid(),
  nameAr: text(120).min(1).optional(),
  nameEn: text(120).nullable().optional(),
  code: text(30).min(1).optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  /** يُرفض لوعاء له حركات (trigger الحماية + فحص مسبق برسالة واضحة). */
  accountId: z.string().uuid().optional(),
  currencyCode: iso.nullable().optional(),
  notes: text(1000).nullable().optional(),
});
export class UpdateCashboxDto extends createZodDto(updateCashboxSchema) {}

export const bankKind = z.enum(["BANK", "WALLET", "POS_TERMINAL"]);

export const createBankAccountSchema = z.object({
  nameAr: text(120).min(1, { message: "اسم الحساب مطلوب" }),
  nameEn: text(120).nullable().optional(),
  kind: bankKind.optional().default("BANK"),
  bankName: text(120).min(1, { message: "اسم البنك / مزود المحفظة مطلوب" }),
  accountNumber: text(60).nullable().optional(),
  iban: text(60).nullable().optional(),
  /** Y8: عملة الحساب البنكي/المحفظة إلزامية وثابتة بعد أول حركة. */
  currencyCode: iso,
  branchId: z.string().uuid().nullable().optional(),
  /** إن لم يُمرَّر يُنشأ حساب فرعي مستقل تحت 1111 (بنك/نقاط بيع) أو 1131 (محفظة). */
  accountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean().optional().default(false),
  brandKey: text(60).nullable().optional(),
  notes: text(1000).nullable().optional(),
});
export class CreateBankAccountDto extends createZodDto(createBankAccountSchema) {}

export const updateBankAccountSchema = z.object({
  id: z.string().uuid(),
  nameAr: text(120).min(1).optional(),
  nameEn: text(120).nullable().optional(),
  bankName: text(120).min(1).optional(),
  accountNumber: text(60).nullable().optional(),
  iban: text(60).nullable().optional(),
  /** يُرفض لحساب له حركات. */
  currencyCode: iso.optional(),
  branchId: z.string().uuid().nullable().optional(),
  /** يُرفض لحساب له حركات. */
  accountId: z.string().uuid().optional(),
  brandKey: text(60).nullable().optional(),
  notes: text(1000).nullable().optional(),
});
export class UpdateBankAccountDto extends createZodDto(updateBankAccountSchema) {}

export const vesselRefSchema = z.object({
  type: z.enum(["cashbox", "bank_account"]),
  id: z.string().uuid(),
});
export class VesselRefDto extends createZodDto(vesselRefSchema) {}

export const setVesselActiveSchema = vesselRefSchema.extend({ isActive: z.boolean() });
export class SetVesselActiveDto extends createZodDto(setVesselActiveSchema) {}

export const vesselBalancesSchema = z.object({
  /** تاريخ الرصيد (شامل)؛ الافتراضي اليوم. */
  asOf: dateKey.nullable().optional(),
  type: z.enum(["cashbox", "bank_account"]).nullable().optional(),
  vesselId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  includeInactive: z.boolean().optional().default(false),
});
export class VesselBalancesDto extends createZodDto(vesselBalancesSchema) {}
