/**
 * أغراض مسحوبات المالك — تصنيف تحليلي فقط.
 *
 * محاسبيًا كل سحب شخصي (إيجار سكن المالك، رسوم مدارس الأبناء، مصروف البيت…)
 * يُرحّل على حساب المسحوبات في حقوق الملكية (3211 أو مسحوبات الشريك)، ولا يُفتح
 * له حساب مصروف في قائمة الدخل. الغرض يُحفظ مع السند للتحليل والتقارير فقط.
 */
export const OWNER_DRAWING_PURPOSES = [
  "HOUSEHOLD",
  "HOUSING",
  "EDUCATION",
  "MEDICAL",
  "TRAVEL",
  "PERSONAL_PURCHASE",
  "PERSONAL_DEBT",
  "CHARITY",
  "FAMILY_SUPPORT",
  "OTHER",
] as const;

export type OwnerDrawingPurpose = (typeof OWNER_DRAWING_PURPOSES)[number];

export const OWNER_DRAWING_PURPOSE_META: Record<
  OwnerDrawingPurpose,
  { ar: string; en: string; hintAr: string; hintEn: string }
> = {
  HOUSEHOLD: {
    ar: "مصروف البيت",
    en: "Household",
    hintAr: "احتياجات المنزل اليومية والتموين",
    hintEn: "Daily home needs and groceries",
  },
  HOUSING: {
    ar: "سكن المالك",
    en: "Owner housing",
    hintAr: "إيجار بيت المالك أو أقساطه وفواتيره",
    hintEn: "Owner's home rent, installments and bills",
  },
  EDUCATION: {
    ar: "تعليم الأبناء",
    en: "Education",
    hintAr: "رسوم المدارس والجامعات والكتب",
    hintEn: "School and university fees",
  },
  MEDICAL: {
    ar: "علاج",
    en: "Medical",
    hintAr: "علاج المالك أو أسرته",
    hintEn: "Owner or family medical costs",
  },
  TRAVEL: {
    ar: "سفر",
    en: "Travel",
    hintAr: "سفر شخصي غير متعلق بالعمل",
    hintEn: "Personal, non-business travel",
  },
  PERSONAL_PURCHASE: {
    ar: "مشتريات شخصية",
    en: "Personal purchase",
    hintAr: "سلع أو بضاعة من المحل للاستخدام الشخصي",
    hintEn: "Goods taken for personal use",
  },
  PERSONAL_DEBT: {
    ar: "سداد دين شخصي",
    en: "Personal debt",
    hintAr: "دين على المالك لا يخص النشاط",
    hintEn: "Owner's own debt, not the business's",
  },
  CHARITY: {
    ar: "صدقات وتبرعات",
    en: "Charity",
    hintAr: "صدقة أو زكاة شخصية للمالك",
    hintEn: "Owner's personal donations",
  },
  FAMILY_SUPPORT: {
    ar: "إعالة الأسرة",
    en: "Family support",
    hintAr: "مبالغ لأقارب المالك",
    hintEn: "Money for the owner's relatives",
  },
  OTHER: {
    ar: "أخرى",
    en: "Other",
    hintAr: "اكتب التفاصيل في البيان أو الملاحظات",
    hintEn: "Describe it in the notes",
  },
};

export function purposeLabel(purpose: string | null | undefined, ar: boolean): string {
  const meta =
    OWNER_DRAWING_PURPOSE_META[(purpose ?? "") as OwnerDrawingPurpose] ??
    OWNER_DRAWING_PURPOSE_META.OTHER;
  return ar ? meta.ar : meta.en;
}

export interface OwnerDrawingRow {
  id: string;
  drawing_number: string;
  drawing_date: string;
  amount: number;
  purpose: OwnerDrawingPurpose;
  description: string;
  beneficiary_name: string | null;
  reference_no: string | null;
  notes: string | null;
  owner_account_id: string;
  owner_account_code: string;
  owner_name: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  settlement_account_code: string;
  vessel_name: string | null;
  status: "POSTED" | "REVERSED";
  journal_entry_id: string | null;
  journal_entry_number: string | null;
  reversal_entry_number: string | null;
  reversal_reason: string | null;
  reversed_at: string | null;
  created_at: string;
}

export interface DrawingsAccount {
  id: string;
  code: string;
  name_ar: string;
}

export const ownerDrawingKeys = {
  all: ["owner-drawings"] as const,
  list: (from: string, to: string) => ["owner-drawings", "list", from, to] as const,
  accounts: () => ["owner-drawings", "accounts"] as const,
};
