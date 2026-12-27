/**
 * قراءة العملة الأساسية من إعدادات الشركة عند الكتابة (بند E3).
 * منفصلة عن `base-currency.ts` حتى تبقى الثوابت خالية من الاعتماد على Supabase.
 */
import { supabase } from "@/integrations/supabase/client";
import { normalizeCurrencyCode, pickCurrencyForWrite } from "@/lib/currency/base-currency";

export class MissingBaseCurrencyError extends Error {
  constructor() {
    super(
      "العملة الأساسية للشركة غير محددة في الإعدادات. حدّدها من الإعدادات ← بيانات المنشأة قبل الحفظ.",
    );
    this.name = "MissingBaseCurrencyError";
  }
}

/**
 * يقرأ العملة الأساسية من إعدادات الشركة للكتابة. يرمي خطأً صريحاً عند
 * غيابها بدل افتراض YER بصمت.
 */
export async function fetchBaseCurrencyCode(): Promise<string> {
  const { data, error } = await (supabase as any)
    .from("company_settings")
    .select("currency")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  const code = normalizeCurrencyCode((data as { currency?: string | null } | null)?.currency);
  if (!code) throw new MissingBaseCurrencyError();
  return code;
}

/**
 * عملة السجل عند الحفظ: العملة المُدخلة إن وُجدت، وإلا العملة الأساسية من
 * الإعدادات (وليس حرفاً ثابتاً).
 */
export function resolveCurrencyForWrite(input: string | null | undefined): Promise<string> {
  return pickCurrencyForWrite(input, fetchBaseCurrencyCode);
}
