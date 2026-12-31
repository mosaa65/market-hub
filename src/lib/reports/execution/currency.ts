/**
 * قراءة رمز العملة الأساسية ديناميكيًا من إعدادات المنشأة في الخادم
 * بدل الاعتماد على رمز ثابت داخل دوال التقارير.
 */
import { getCurrencySymbol } from "@/lib/currencies";
import { BASE_CURRENCY_SYMBOL } from "./contract";

const CACHE_TTL_MS = 5 * 60_000;
let cached: { code: string; symbol: string; expiresAt: number } | null = null;

export async function resolveCompanyBaseCurrency(
  supabase: any,
): Promise<{ code: string; symbol: string }> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return { code: cached.code, symbol: cached.symbol };
  }
  try {
    const { data, error } = await supabase
      .from("company_settings")
      .select("currency")
      .eq("id", 1)
      .maybeSingle();
    if (!error && data?.currency && typeof data.currency === "string") {
      const code = data.currency.trim().toUpperCase();
      const symbol = getCurrencySymbol(code) || BASE_CURRENCY_SYMBOL;
      cached = { code, symbol, expiresAt: now + CACHE_TTL_MS };
      return { code, symbol };
    }
  } catch {
    // نرجع للافتراضي عند تعذر القراءة المؤقت دون كسر التقرير.
  }
  return { code: "YER", symbol: BASE_CURRENCY_SYMBOL };
}

export async function resolveCompanyCurrencySymbol(supabase: any): Promise<string> {
  return (await resolveCompanyBaseCurrency(supabase)).symbol;
}
